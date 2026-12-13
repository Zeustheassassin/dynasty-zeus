// ============================================================
// Does a practice room draft like a real one? (practice draft plan P1,
// 2026-12-12). Offline.
// ============================================================
//   npx jiti scripts/model/practice-room-check.ts [--plays 20] [--write]
//
// The practice room (lib/helpers/practiceDraft.ts) plays the other teams of a
// practice startup with the room model the Startup Board forecasts with
// (startupRoom.ts). That model was scored one pick ahead: at each real pick,
// from the real draft so far. A practice draft is played forward from pick 1
// on its own picks, so anything the model gets a little wrong can add up.
// This plays whole startups and compares them with the user's real ones
// (startupRoomData.ts: the Superflex dynasty startups startup-picks-measure.ts
// keeps; run that first). Nothing is written to the database or to Sleeper.
//
//   1. a reach          the picks real rooms made further down the board than
//                       the window the model is fitted over: how far, which
//                       positions. Fits lib/helpers/models/practiceRoom.json
//                       (--write saves it).
//   2. the same model   the room model fitted again here on every startup must
//                       give the numbers the app ships (startupRoom.json): the
//                       check that this file reads the startups as the fit did.
//   3. whole drafts     every startup is played forward --plays times on its
//                       own board, order and teams, every seat by the room,
//                       with a model (and a reach) fitted on the other four
//                       fifths of the startups. Then real against played:
//                       positions by round, where kicker N goes, how far a
//                       pick strays from the board, how far players slide,
//                       what teams look like, runs, and where the real room
//                       took each player against the range the played rooms
//                       took him in.
//   4. the settings     the same for a tight room (the user's numbers as a hard
//                       limit) and a loose one.
//
// The report: .model-data/backtest/practice-room.md (git-ignored: it names
// leagues).
// ============================================================
import fs from "node:fs";
import path from "node:path";
import {
  PRACTICE_REACH_MODEL, practiceRoom, tightTop, type PracticePool, type PracticeReachModel, type PracticeVariance,
} from "../../lib/helpers/practiceDraft";
import {
  PICK_CODE, ROOM_POSITIONS, STARTUP_ROOM_MODEL, roomFeatureNames, roomModelFromVector, roomReach, roomTeamUtility, roomVector,
  type StartupRoomModel,
} from "../../lib/helpers/startupRoom";
import { BACKTEST_DIR } from "./history";
import { loadRoomDrafts, type RoomDraft } from "./startupRoomData";
import {
  NUISANCE, NUISANCE_BOARD, buildRows, candidates, effective, fairBoard, fitChoice, mixedRanks, playBack,
  type BoardKind, type Cand, type Row, type Step,
} from "./startupRoomFit";

const args = process.argv.slice(2);
const WRITE = args.includes("--write");
const flag = (name: string): number | null => { const at = args.indexOf(name); const v = at >= 0 ? Number(args[at + 1]) : NaN; return Number.isFinite(v) ? v : null; };
const PLAYS = Math.max(2, flag("--plays") ?? 20);
/** The pull on a rookie pick that has slid past its usual pick (2026-12-13): the number the app ships unless given.
 *  Sized by hand, with the taste below, on practice rooms of 28 rounds with the 2026 kicker startups left out of the
 *  kicker room (his word 12/13: a weak class, the picks went late). At slide 3 and taste 1.5 no room leaves a rookie
 *  pick untaken (7% did at slide 0, taste 1) and the last one of four rounds is gone by the end of round 22 / 23 / 24
 *  in about 43% / 73% / 91% of rooms (his 8 real startups of 2024 and 2025: 5 by the end of round 23, all by 24.3). */
const SLIDE = flag("--slide") ?? PRACTICE_REACH_MODEL.pickSlide ?? 0;
/** Rooms' taste for rookie picks: the number given; else, with a slide on, the number the app ships; else sized here.
 *  The table in part 2 measures rooms against every season's startups at once, and a weak class (2026) moves a whole
 *  season's rookie picks later, which reads there as rooms differing more than rooms of one class do. Within a season
 *  his 12-team startups land ±7 / ±6 / ±10 / ±21 / ±18 / ±24 / ±19 picks from the season's middle at kickers
 *  3 / 6 / 12 / 18 / 24 / 36 / 48; practice rooms at slide 3: taste 1 ±4 / ±5 / ±8 / ±11 / ±13 / ±14 / ±18 (too alike),
 *  1.5 ±5 / ±7 / ±11 / ±14 / ±18 / ±20 / ±23 (kept), 2 ±6 / ±8 / ±14 / ±18 / ±23 / ±26 / ±29. Before the slide
 *  (taste 1): ±10 / ±18 / ±26 / ±29 / ±31 / ±30 / ±29. Size both again at the January refit. */
const TASTE_GIVEN = flag("--taste") ?? (SLIDE > 0 ? PRACTICE_REACH_MODEL.pickTaste : null);
const TASTE_FLAG = flag("--taste") != null;
const REACH_FILE = path.resolve(__dirname, "../../lib/helpers/models/practiceRoom.json");
const FOLDS = 5;
const M = STARTUP_ROOM_MODEL;

const quantile = (xs: readonly number[], q: number): number => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : NaN; };
const mean = (xs: readonly number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const sd = (xs: readonly number[]): number => { const m = mean(xs); return Math.sqrt(mean(xs.map((x) => (x - m) ** 2))); };
const pct = (x: number, digits = 0) => (Number.isFinite(x) ? `${(100 * x).toFixed(digits)}%` : "–");
const num = (x: number, digits = 1) => (Number.isFinite(x) ? x.toFixed(digits) : "–");

// ── A reach: the fit ─────────────────────────────────────────

const REACH_COLS = ["ln e", "(ln e)²", "QB", "RB", "TE", "team"] as const;

/** One real reach as a choice among every player past the window: the fit's row. Rookie picks are left out on both
 *  sides (a practice room never reaches for one: see practiceDraft.ts). */
function reachRow(step: Step, model: StartupRoomModel): Row | null {
  if (step.mine || step.place == null) return null;
  const window = roomReach(model, step.pickNo);
  if (step.place <= window) return null;
  const idx: number[] = [], val: number[] = [], start: number[] = [0];
  let chosen = -1, n = 0;
  for (const { c, place } of step.cands) {
    if (place <= window || c.pos === PICK_CODE) continue;
    if (place === step.place) chosen = n;
    const a = Math.log((place - window) / window);
    const f = [a, a * a, c.pos === 0 ? 1 : 0, c.pos === 1 ? 1 : 0, c.pos === 3 ? 1 : 0, roomTeamUtility(model, step.ctx, c)];
    for (let j = 0; j < f.length; j++) if (f[j] !== 0) { idx.push(j); val.push(f[j]); }
    start.push(idx.length);
    n++;
  }
  return chosen < 0 || n < 2 ? null : { idx: Int32Array.from(idx), val: Float64Array.from(val), start: Int32Array.from(start), chosen, n };
}

const DEPTH_BANDS: readonly (readonly [number, number])[] = [[1, 24], [25, 72], [73, 144], [145, 240], [241, 400]];

/** The reach: how far and which position from the reaches themselves; how often by depth from every pick read
 *  (`picks`: the pick number and whether it was a reach), each band's share over the share of them all. */
function fitReach(rows: readonly Row[], picks: readonly { pickNo: number; reach: boolean }[], drafts: number, pickTaste: number): PracticeReachModel {
  const t = fitChoice(rows, REACH_COLS.length, REACH_COLS.map((_, j) => j), 0.01);
  const r = (x: number) => Math.round(x * 10000) / 10000;
  const overall = picks.filter((p) => p.reach).length / Math.max(1, picks.length);
  const byDepth: [number, number][] = [];
  for (const [lo, hi] of DEPTH_BANDS) {
    const xs = picks.filter((p) => p.pickNo >= lo && p.pickNo <= hi);
    if (xs.length < 200 || !(overall > 0)) continue;
    byDepth.push([Math.round(mean(xs.map((p) => p.pickNo))), Math.round(100 * xs.filter((p) => p.reach).length / xs.length / overall) / 100]);
  }
  return {
    far: [r(t[0]), r(t[1])], pos: { QB: r(t[2]), RB: r(t[3]), WR: 0, TE: r(t[4]) }, team: r(t[5]), byDepth, pickTaste, pickSlide: SLIDE,
    fitted: { at: new Date().toISOString().slice(0, 10), drafts, picks: rows.length },
  };
}

// ── A draft as a list of picks, real or played ───────────────

interface Rec {
  pickNo: number;
  round: number;
  rosterId: number;
  id: string;
  /** Position code (PICK_CODE: a rookie pick). */
  pos: number;
  /** Place among those left on the room's board. */
  place: number;
  /** The pick where the board has him go. */
  usual: number;
  /** Made by the user's roster in the real draft (the same seat in a played one). */
  mine: boolean;
  kicker: number;
}
interface Played { draft: number; recs: Rec[] }

const poolOf = (cs: Map<string, Cand>): PracticePool => ({
  players: [...cs.values()].filter((c) => !c.kicker).map((c) => ({ key: c.id, playerId: c.id, name: c.name, pos: ROOM_POSITIONS[c.pos] ?? "", team: null, age: c.age, usual: c.usual })),
  kickers: [...cs.values()].filter((c) => c.kicker).map((c) => ({ key: c.id, n: c.kicker, name: c.name, usual: c.usual })),
});

/** One startup played forward by the practice room: the real draft's picks in order, each by the roster that made it,
 *  a pick the real room spent on somebody the board doesn't list left out (the fit never saw those either). */
function playForward(d: RoomDraft, cs: Map<string, Cand>, model: StartupRoomModel, reach: PracticeReachModel, variance: PracticeVariance, seed: number): Rec[] {
  const room = practiceRoom({ seed, pool: poolOf(cs), teams: d.teams, slots: { QB: d.slots.QB, RB: d.slots.RB, WR: d.slots.WR, TE: d.slots.TE }, variance, model, reach });
  const out: Rec[] = [];
  for (const p of d.picks) {
    if (!p.id || !cs.has(p.id)) continue;
    const c = room.draw(p.pickNo, p.rosterId);
    if (!c) break;
    room.apply(p.rosterId, c.key);
    const cand = cs.get(c.key)!;
    out.push({ pickNo: p.pickNo, round: Math.ceil(p.pickNo / d.teams), rosterId: p.rosterId, id: c.key, pos: cand.pos, place: c.place, usual: cand.usual, mine: p.mine, kicker: cand.kicker });
  }
  return out;
}

async function main() {
  const lines: string[] = [];
  const say = (...text: string[]) => { for (const t of text) { lines.push(t); console.log(t); } };
  const { drafts } = await loadRoomDrafts();
  const all = drafts.map((_, i) => i);
  const boards = drafts.map((d) => fairBoard(d, M.adpShare));
  const cands = drafts.map((d, i) => candidates(d, mixedRanks(d, boards[i].w), M.posAge));
  const full = drafts.map((d, i) => playBack(d, cands[i], M, { reachAll: true }));
  const kinds = boards.map((b) => b.kind);
  const kindName = (k: BoardKind) => (k === "adp" ? "a summer ADP with KeepTradeCut" : k === "rooms" ? "the user's other rooms with a value site" : "a value site alone");
  say("# Does a practice room draft like a real one?", "",
    `Run ${new Date().toISOString()}. Superflex dynasty snake startups: ${drafts.length} (${drafts.filter((d) => d.kickers).length} take kicker picks), ${drafts[0] ? new Date(drafts[0].start).toISOString().slice(0, 10) : ""} to ${drafts.length ? new Date(drafts[drafts.length - 1].start).toISOString().slice(0, 10) : ""}. Each is read on the fairest board of the app's kind its day allows: ${(["adp", "rooms", "value"] as const).map((k) => `${kinds.filter((x) => x === k).length} on ${kindName(k)}`).join(", ")}. The room is every team but the user's.`, "");

  // The real drafts as picks.
  const real: Played[] = drafts.map((d, i) => ({
    draft: i,
    recs: full[i].flatMap((s, j): Rec[] => {
      const p = d.picks[j];
      const c = p.id ? cands[i].get(p.id) : undefined;
      return c && s.place != null ? [{ pickNo: s.pickNo, round: Math.ceil(s.pickNo / d.teams), rosterId: s.rosterId, id: c.id, pos: c.pos, place: s.place, usual: c.usual, mine: s.mine, kicker: c.kicker }] : [];
    }),
  }));
  const others = drafts.reduce((s, d) => s + d.picks.filter((p) => !p.mine).length, 0);
  const onBoard = real.reduce((s, r) => s + r.recs.filter((x) => !x.mine).length, 0);
  say(`Picks by other teams: ${others.toLocaleString("en-US")}; ${onBoard.toLocaleString("en-US")} took a player (or kicker pick) the board lists. The other ${(others - onBoard).toLocaleString("en-US")} (${pct((others - onBoard) / others, 1)}; a real kicker, a defense, a player no source listed that day, most of them after pick 240) are left out on both sides: a practice room can only take what its pool lists.`, "");

  // ── 1. A reach ──────────────────────────────────────────────
  say("## 1. A reach: a pick past the model's window", "");
  const windowOf = (pickNo: number) => roomReach(M, pickNo);
  const roomRecs = real.flatMap((r) => r.recs.filter((x) => !x.mine).map((x) => ({ ...x, kind: kinds[r.draft] })));
  const reaches = roomRecs.filter((x) => x.place > windowOf(x.pickNo));
  say(`The room model is fitted over a window of the best left on the room's board (${M.reach[0]} + ${M.reach[1]} × √pick, never under 8: 8 at pick 1, ${windowOf(50)} at pick 50, ${windowOf(150)} at 150, ${windowOf(300)} at 300). Real picks past it: ${reaches.length} of ${roomRecs.length.toLocaleString("en-US")} (${pct(reaches.length / roomRecs.length, 1)}; the model's \`outside\` is ${pct(M.outside, 1)}). The Startup Board's forecast gives those picks to nobody; a practice room makes them.`, "",
    "| Picks | Picks read | Reaches | How far past the window, as a share of the window: 25th | middle | 75th | 90th | In picks: middle | 90th |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const [lo, hi] of DEPTH_BANDS) {
    const xs = roomRecs.filter((x) => x.pickNo >= lo && x.pickNo <= hi), o = xs.filter((x) => x.place > windowOf(x.pickNo));
    const e = o.map((x) => (x.place - windowOf(x.pickNo)) / windowOf(x.pickNo)), ab = o.map((x) => x.place - windowOf(x.pickNo));
    say(`| ${lo}–${hi} | ${xs.length} | ${pct(o.length / xs.length, 1)} | ${num(quantile(e, 0.25), 2)} | ${num(quantile(e, 0.5), 2)} | ${num(quantile(e, 0.75), 2)} | ${num(quantile(e, 0.9), 2)} | ${quantile(ab, 0.5)} | ${quantile(ab, 0.9)} |`);
  }
  const inWindow = roomRecs.filter((x) => x.place <= windowOf(x.pickNo));
  say("", `By the board the startup is read on: ${(["adp", "rooms", "value"] as const).map((k) => { const xs = roomRecs.filter((x) => x.kind === k); return `${kindName(k)} ${pct(xs.filter((x) => x.place > windowOf(x.pickNo)).length / xs.length, 1)}`; }).join("; ")}. (The rougher the board, the more picks land past its window: on a board of the app's kind it is about half the ${pct(M.outside, 1)} the app plays.) By depth on each: ${(["adp", "rooms", "value"] as const).map((k) => `${kindName(k)} ${DEPTH_BANDS.map(([lo, hi]) => { const xs = roomRecs.filter((x) => x.kind === k && x.pickNo >= lo && x.pickNo <= hi); return pct(xs.filter((x) => x.place > windowOf(x.pickNo)).length / Math.max(1, xs.length), 1); }).join(" / ")}`).join("; ")}.`, "",
    "What a reach takes, against a pick inside the window:", "", "| | QB | RB | WR | TE | Rookie pick |", "| --- | --- | --- | --- | --- | --- |",
    `| Inside the window | ${[0, 1, 2, 3, 4].map((p) => pct(inWindow.filter((x) => x.pos === p).length / inWindow.length)).join(" | ")} |`,
    `| A reach | ${[0, 1, 2, 3, 4].map((p) => pct(reaches.filter((x) => x.pos === p).length / reaches.length)).join(" | ")} |`, "");

  // ── 2. The room model, fitted again ─────────────────────────
  const names = roomFeatureNames();
  const P = names.length + NUISANCE.length;
  const refs = new Set(ROOM_POSITIONS.map((p) => `need:${p}:0`));
  // Every family the fit kept (all but the slide), and what the other kinds of board take up.
  const kept = [...names.map((n, j) => (n !== "late" && !refs.has(n) ? j : -1)).filter((j) => j >= 0), ...NUISANCE.slice(0, NUISANCE_BOARD).map((_, j) => names.length + j)];
  const rowsOf = drafts.map((d, i) => buildRows(playBack(d, cands[i], M), M.depthPower, kinds[i]));
  const rest = (outside: number) => ({ adpShare: M.adpShare, reach: M.reach, outside, depthPower: M.depthPower, posAge: M.posAge, fitted: M.fitted });
  const thetaAll = fitChoice(all.flatMap((i) => rowsOf[i]), P, kept);
  const shipped = roomVector(M), again = effective(thetaAll, "adp");
  const worst = names.reduce((m, n, j) => (n === "late" ? m : Math.max(m, Math.abs(shipped[j] - again[j]))), 0);
  say("## 2. The same model", "", `The room model fitted again here on all ${drafts.length} startups (${all.reduce((s, i) => s + rowsOf[i].length, 0).toLocaleString("en-US")} picks; the app's file says ${M.fitted.picks.toLocaleString("en-US")}) against the numbers the app ships: the largest difference is ${worst.toFixed(4)}${worst < 0.002 ? " (the same model)" : " (**not the same: the cached startups have changed since the fit; run fit-startup-room.ts again**)"}.`, "");

  const modelOf = (theta: readonly number[], kind: BoardKind, outside: number) => roomModelFromVector(effective(theta, kind), rest(outside));
  // The reach on every startup: what --write saves. Each startup's team numbers are the ones of its own kind of board.
  const reachRowsAll = all.flatMap((i) => { const m = modelOf(thetaAll, kinds[i], M.outside); return full[i].map((s) => reachRow(s, m)).filter((r): r is Row => !!r); });
  const reachPicks = (set: readonly number[]) => set.flatMap((i) => real[i].recs.filter((x) => !x.mine).map((x) => ({ pickNo: x.pickNo, reach: x.place > windowOf(x.pickNo) })));
  const reachFit = fitReach(reachRowsAll, reachPicks(all), drafts.length, 0);

  // Rooms' taste for rookie picks: how far one room's kickers land from the kicker room's pick, real against played.
  const ks = all.filter((i) => drafts[i].kickers);
  const kickerAt = (p: Played, n: number): number | null => p.recs.find((x) => x.kicker === n)?.pickNo ?? null;
  const usualOf = (n: number) => (i: number) => cands[i].get(`K${n}`)?.usual;
  const rms = (xs: readonly number[]) => Math.sqrt(mean(xs.map((x) => x * x)));
  /** How far kicker n lands from the kicker room's pick, over a set of drafts (the usual distance). */
  const kickerOff = (set: readonly Played[], n: number): number => rms(set.map((p) => { const at = kickerAt(p, n), u = usualOf(n)(p.draft); return at != null && u != null ? at - u : NaN; }).filter(Number.isFinite));
  const playApp = (reach: PracticeReachModel, set: readonly number[]): Played[] =>
    set.flatMap((i) => Array.from({ length: PLAYS }, (_, k) => ({ draft: i, recs: playForward(drafts[i], cands[i], M, reach, "real", 1000 * i + k + 1) })));
  const TASTE_NS = [3, 6, 12, 18, 24, 36];
  const TASTES = [0, 0.5, 0.75, 1, 1.25, 1.5, 2];
  const realKickers = ks.map((i) => real[i]);
  const tasteRows = TASTES.map((taste) => {
    const set = playApp({ ...reachFit, pickTaste: taste }, ks);
    const off = TASTE_NS.map((n) => kickerOff(set, n));
    return { taste, off, miss: mean(off.map((x, j) => Math.abs(Math.log(x / kickerOff(realKickers, TASTE_NS[j]))))) };
  });
  const pickTaste = TASTE_GIVEN ?? tasteRows.reduce((best, r) => (r.miss < best.miss ? r : best)).taste;
  const reachAll: PracticeReachModel = { ...reachFit, pickTaste };
  const sigma = reachAll.far[1] < 0 ? Math.sqrt(-1 / (2 * reachAll.far[1])) : NaN;
  const middle = Number.isFinite(sigma) ? Math.exp((reachAll.far[0] + 1) * sigma * sigma) : NaN;
  say(`**The reach, fitted** (${reachRowsAll.length} reaches, each a choice among everyone past the window): how far, ${reachAll.far[0]} × ln e + ${reachAll.far[1]} × (ln e)² with e = places past the window ÷ the window${Number.isFinite(middle) ? ` (the middle reach lands ${pct(middle)} of a window past it)` : " (**the curve does not fall off: not usable**)"}; by position against a receiver, × odds: ${(["QB", "RB", "TE"] as const).map((p) => `${p} ${Math.exp(reachAll.pos[p]).toFixed(2)}`).join(", ")}; the team's own pull (need, lean, a run) counts ${reachAll.team} of what it does inside the window. How often by depth, × the model's share: ${reachAll.byDepth.map(([at, k]) => `pick ${at} × ${k}`).join(", ")}.`, "");
  say(`**A rookie pick is never a reach.** ${reaches.filter((x) => x.kicker).length} of the ${reaches.length} real reaches took the next kicker, nearly all of them the first kickers of a draft at picks 7 to 12, where the window is 8 wide. Fitted as any other reach (tried 12/12) the first kicker was gone by pick 6 in a third of practice rooms; in the ${drafts.filter((d) => d.kickers).length} real startups of kicker picks he never was. So a practice room takes a rookie pick only from inside the window.`, "");
  say(`**A room's taste for rookie picks, sized.** One model played many times takes kicker N at nearly the same pick every time; real rooms don't (some take rookie picks a round or more earlier than others all draft long). So each practice room gets its own offset on a rookie pick's pull, a bell of this size drawn from its seed. Below: how far kicker N lands from the kicker room's pick (the usual distance, in picks) in the ${ks.length} real startups of kicker picks, and in ${PLAYS} plays of each with the app's numbers at each size. ${TASTE_GIVEN == null ? `The size kept is the one nearest the real rooms over these kickers: **${pickTaste}**. It is sized on the same ${ks.length} startups part 3 plays (one number).` : TASTE_FLAG ? `The size kept is **${pickTaste}** (given on the command line).` : `The size kept is the one the app ships, **${pickTaste}**: sized 12/13 together with the slide (${SLIDE}, the pull on a rookie pick that has gone past its usual pick) against how far his startups of one class land from each other. This table measures against every season at once, a weak class and all, so its nearest size runs high (see the note in the script).`}`, "",
    `| Size | ${TASTE_NS.map((n) => `Kicker ${n}`).join(" | ")} | Off the real rooms (mean, in logs) |`, `| --- | ${TASTE_NS.map(() => "---").join(" | ")} | --- |`,
    `| real rooms | ${TASTE_NS.map((n) => num(kickerOff(realKickers, n), 0)).join(" | ")} | |`,
    ...tasteRows.map((r) => `| ${r.taste}${r.taste === pickTaste ? " (kept)" : ""} | ${r.off.map((x) => num(x, 0)).join(" | ")} | ${num(r.miss, 2)} |`), "");

  // ── 3. Whole drafts ─────────────────────────────────────────
  say("## 3. Whole startups played forward", "",
    `Every startup is played ${PLAYS} times from its first pick: the real draft's board, order (each pick by the roster that made it, trades and all) and lineup, every seat by the practice room. The room model and the reach are fitted on the other four fifths of the startups (every fifth by date held out in turn), with the share of reaches its own kind of board showed on them. ${(drafts.length * PLAYS).toLocaleString("en-US")} played drafts against ${drafts.length} real ones; both sides are read on the picks of the teams that were not the user's.`, "");
  const played: Record<PracticeVariance, Played[]> = { tight: [], real: [], loose: [] };
  for (let f = 0; f < FOLDS; f++) {
    const train = all.filter((i) => i % FOLDS !== f);
    const theta = fitChoice(train.flatMap((i) => rowsOf[i]), P, kept);
    const outsideOf = (kind: BoardKind): number => {
      const xs = train.filter((i) => kinds[i] === kind).flatMap((i) => real[i].recs.filter((x) => !x.mine));
      return xs.length ? xs.filter((x) => x.place > windowOf(x.pickNo)).length / xs.length : M.outside;
    };
    const reach = fitReach(train.flatMap((i) => { const m = modelOf(theta, kinds[i], M.outside); return full[i].map((s) => reachRow(s, m)).filter((r): r is Row => !!r); }), reachPicks(train), train.length, pickTaste);
    for (const i of all.filter((x) => x % FOLDS === f)) {
      const model = modelOf(theta, kinds[i], outsideOf(kinds[i]));
      for (const variance of ["tight", "real", "loose"] as const) {
        for (let k = 0; k < PLAYS; k++) played[variance].push({ draft: i, recs: playForward(drafts[i], cands[i], model, reach, variance, 1000 * i + k + 1) });
      }
    }
    console.log(`  fold ${f + 1} of ${FOLDS} played`);
  }
  // And as the app plays it: the numbers it ships (fitted on all of these startups), whatever board the startup is on.
  const asApp = playApp(reachAll, all);

  const room = (set: readonly Played[]) => set.flatMap((p) => p.recs.filter((x) => !x.mine).map((x) => ({ ...x, draft: p.draft })));
  const realRoom = room(real);
  type RoomRec = (typeof realRoom)[number];

  // 3a. Positions by round.
  const ROUND_GROUPS: [number, number][] = [[1, 2], [3, 4], [5, 6], [7, 9], [10, 12], [13, 16], [17, 20], [21, 40]];
  const posTable = (title: string, a: readonly RoomRec[], b: readonly RoomRec[]) => {
    say(title, "", "| Rounds | QB real | played | RB real | played | WR real | played | TE real | played | Rookie pick real | played |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
    let worstGap = 0;
    for (const [lo, hi] of ROUND_GROUPS) {
      const ra = a.filter((x) => x.round >= lo && x.round <= hi), rb = b.filter((x) => x.round >= lo && x.round <= hi);
      if (!ra.length || !rb.length) continue;
      const cells = [0, 1, 2, 3, 4].map((p) => { const x = ra.filter((r) => r.pos === p).length / ra.length, y = rb.filter((r) => r.pos === p).length / rb.length; worstGap = Math.max(worstGap, Math.abs(x - y)); return `${pct(x)} | ${pct(y)}`; });
      say(`| ${lo}${hi > lo ? `–${hi >= 40 ? "end" : hi}` : ""} | ${cells.join(" | ")} |`);
    }
    say("", `The widest gap in any cell: ${pct(worstGap, 1)}.`, "");
  };
  const playedRoom = room(played.real);
  posTable("### Positions by round, every startup", realRoom, playedRoom);
  const isKicker = (r: { draft: number }) => drafts[r.draft].kickers;
  posTable(`### Positions by round, the ${drafts.filter((d) => d.kickers).length} startups of kicker picks`, realRoom.filter(isKicker), playedRoom.filter(isKicker));

  // 3b. Where kicker N goes.
  const signed = (x: number) => (Number.isFinite(x) ? `${x >= 0 ? "+" : ""}${num(x)}` : "–");
  /** Each kicker startup's played middle for kicker n less `ref` for that startup, averaged. */
  const kickerGap = (set: readonly Played[], n: number, ref: (i: number) => number | null | undefined): number => mean(ks.map((i) => {
    const r = ref(i);
    const mine = set.filter((p) => p.draft === i).map((p) => kickerAt(p, n)).filter((x): x is number => x != null);
    return r != null && mine.length ? quantile(mine, 0.5) - r : NaN;
  }).filter(Number.isFinite));
  const realOf = (n: number) => (i: number) => kickerAt(real[i], n);
  say("### Where kicker N goes (startups of kicker picks)", "", `The startup pick at which the Nth kicker was taken, on the ${ks.length} startups of kicker picks. "The kicker room's pick" is the number the app shows for kicker N: the middle of the user's other kicker startups. Real rooms differ a great deal from each other ("off it": the usual distance of one room's pick from the kicker room's pick, real and played). Played, two ways: with a model fitted without the startup on its own kind of board (as everything else in this part), and with the numbers the app ships. A plus: practice rooms take that kicker later.`, "",
    "| Kicker | Real: middle | range | off it | Played, held out: middle | 8 in 10 | less real | less the kicker room's pick | Played, the app's numbers: middle | 8 in 10 | less real | less the kicker room's pick | off it |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const n of [1, 3, 6, 12, 18, 24, 36, 48]) {
    const r = ks.map((i) => kickerAt(real[i], n)).filter((x): x is number => x != null);
    if (r.length < 3) continue;
    const cols = (set: readonly Played[]) => {
      const xs = set.filter((p) => drafts[p.draft].kickers).map((p) => kickerAt(p, n)).filter((x): x is number => x != null);
      return `${quantile(xs, 0.5)} | ${quantile(xs, 0.1)}–${quantile(xs, 0.9)} | ${signed(kickerGap(set, n, realOf(n)))} | ${signed(kickerGap(set, n, usualOf(n)))}`;
    };
    say(`| ${n} | ${quantile(r, 0.5)} | ${Math.min(...r)}–${Math.max(...r)} | ±${num(kickerOff(realKickers, n), 0)} | ${cols(played.real)} | ${cols(asApp)} | ±${num(kickerOff(asApp.filter((p) => drafts[p.draft].kickers), n), 0)} |`);
  }
  const goneBy = (set: readonly Played[], n: number, by: number) => { const xs = set.filter((p) => drafts[p.draft].kickers); return xs.filter((p) => (kickerAt(p, n) ?? Infinity) <= by).length / xs.length; };
  say("", "The first kicker (rookie pick 1.01), the share of rooms where he is gone by a pick:", "", "| Gone by pick | 3 | 6 | 8 | 12 | 18 | 24 | 36 |", "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...([["Real", real], ["Played, held out", played.real], ["Played, the app's numbers", asApp]] as const).map(([label, set]) => `| ${label} | ${[3, 6, 8, 12, 18, 24, 36].map((by) => pct(goneBy(set, 1, by))).join(" | ")} |`), "");

  // 3c. How far a pick strays from the board.
  const BANDS: [number, number][] = [[1, 24], [25, 72], [73, 144], [145, 240], [241, 400]];
  const strayTable = (sets: [string, readonly RoomRec[]][]) => {
    say(`| Picks | ${sets.map(([l]) => `${l}: middle | 75th | 90th | 95th | 99th`).join(" | ")} |`, `| --- | ${sets.map(() => "--- | --- | --- | --- | ---").join(" | ")} |`);
    for (const [lo, hi] of BANDS) say(`| ${lo}–${hi} | ${sets.map(([, xs]) => { const ps = xs.filter((x) => x.pickNo >= lo && x.pickNo <= hi).map((x) => x.place); return [0.5, 0.75, 0.9, 0.95, 0.99].map((q) => quantile(ps, q)).join(" | "); }).join(" | ")} |`);
    say("");
  };
  say("### How far a pick strays from the room's board", "", "The taken player's place among those left on the room's board (1 = the best left).", "");
  strayTable([["Real", realRoom], ["Played", playedRoom]]);
  const USER_GROUPS: [string, number, number][] = [["1–3", 1, 3], ["4–6", 4, 6], ["7–9", 7, 9], ["10–12", 10, 12], ["13 on", 13, 99]];
  const insideTop = (xs: readonly RoomRec[], lo: number, hi: number) => { const ps = xs.filter((x) => x.round >= lo && x.round <= hi); return ps.filter((x) => x.place <= tightTop(lo)).length / ps.length; };
  const topName = (xs: readonly RoomRec[], lo: number, hi: number) => { const ps = xs.filter((x) => x.round >= lo && x.round <= hi); return ps.filter((x) => x.place === 1).length / ps.length; };
  say("The user's numbers (12/12: the top 3 left in rounds 1 to 3, then 4, 5, 7 and about 11): the share of picks inside them, and how often the top name on the board goes.", "",
    "| Rounds | His number | Inside it: real | played | The top name goes: real | played |", "| --- | --- | --- | --- | --- | --- |",
    ...USER_GROUPS.map(([label, lo, hi]) => `| ${label} | ${tightTop(lo)} | ${pct(insideTop(realRoom, lo, hi))} | ${pct(insideTop(playedRoom, lo, hi))} | ${pct(topName(realRoom, lo, hi))} | ${pct(topName(playedRoom, lo, hi))} |`), "");

  // 3d. Slides: where a player goes against where the board has him.
  const USUAL_BANDS: [number, number][] = [[1, 12], [13, 36], [37, 72], [73, 144], [145, 240]];
  /** Every player the board has in the band, in every draft of the set: the pick he went at less the board's, ÷ √ the
   *  board's (Infinity: not taken at all). */
  const slides = (set: readonly Played[], lo: number, hi: number): number[] => set.flatMap((p) => {
    const at = new Map(p.recs.map((x) => [x.id, x.pickNo]));
    return [...cands[p.draft].values()].filter((c) => !c.kicker && c.usual >= lo && c.usual <= hi).map((c) => { const t = at.get(c.id); return t == null ? Infinity : (t - c.usual) / Math.sqrt(c.usual); });
  });
  const slideTable = (sets: [string, readonly Played[]][]) => {
    say(`| The board has him at | ${sets.map(([l]) => `${l}: 10th | 25th | middle | 75th | 90th | never taken`).join(" | ")} |`, `| --- | ${sets.map(() => "--- | --- | --- | --- | --- | ---").join(" | ")} |`);
    for (const [lo, hi] of USUAL_BANDS) say(`| ${lo}–${hi} | ${sets.map(([, set]) => { const xs = slides(set, lo, hi), fin = xs.filter(Number.isFinite); return `${[0.1, 0.25, 0.5, 0.75, 0.9].map((q) => { const v = quantile(xs, q); return Number.isFinite(v) ? num(v, 2) : "never"; }).join(" | ")} | ${pct((xs.length - fin.length) / xs.length, 1)}`; }).join(" | ")} |`);
    say("");
  };
  say("### How far players rise and slide", "", "For every player the board has in a band: the pick he went at less the pick the board has him at, ÷ √ of that pick (minus: he went early; 1.0 at pick 36 is six picks late). The user's own picks count here (a player he took is a player gone). A real room's slides include the board being wrong about a player that day, which every team in the room knows and a practice room cannot.", "");
  slideTable([["Real", real], ["Played", played.real]]);
  const widthOf = (set: readonly Played[], lo: number, hi: number) => { const xs = slides(set, lo, hi); return quantile(xs, 0.75) - quantile(xs, 0.25); };
  say(`The middle half of where a player lands, played ÷ real: ${USUAL_BANDS.map(([lo, hi]) => `${lo}–${hi} ${num(widthOf(played.real, lo, hi) / widthOf(real, lo, hi), 2)}`).join(", ")}. Past pick 72 a practice room moves a player further from the board than a real room does. Tried 12/12 and left out: a pull on a player who has slid past the board's pick (the room model's slide term at 0.1 and 0.25). At 0.25 the 75th percentile for picks 73 to 144 moved from 1.44 to 1.41 while the top name on the board went more often than real rooms take it (18% against 14% in rounds 4 to 6): it buys almost nothing and costs the one-pick match.`, "");

  // 3e. Where the real room took a player, inside the range played rooms took him in.
  /** For every player the board has inside pick 240 (the ones the user took himself aside): where the real room's
   *  pick of him falls among the played rooms' picks of him. Not taken at all counts as later than any pick. */
  const coverage = (set: readonly Played[]) => {
    const at = new Map<number, Map<string, number>[]>();
    for (const p of set) at.set(p.draft, [...(at.get(p.draft) ?? []), new Map(p.recs.map((x) => [x.id, x.pickNo]))]);
    const out: { usual: number; u: number; kind: BoardKind }[] = [];
    for (const i of all) {
      const plays = at.get(i) ?? [];
      const realAt = new Map(real[i].recs.map((x) => [x.id, x]));
      for (const c of cands[i].values()) {
        if (c.kicker || c.usual > 240 || !plays.length) continue;
        const r = realAt.get(c.id);
        if (r?.mine) continue;
        const t = r ? r.pickNo : Infinity;
        let below = 0, same = 0;
        for (const p of plays) { const tp = p.get(c.id) ?? Infinity; if (tp < t) below++; else if (tp === t) same++; }
        out.push({ usual: c.usual, u: (below + 0.5 * same) / plays.length, kind: kinds[i] });
      }
    }
    return out;
  };
  const coverRow = (label: string, xs: readonly { u: number }[]) => `| ${label} | ${xs.length} | ${pct(xs.filter((x) => x.u < 0.1).length / xs.length)} | ${pct(xs.filter((x) => x.u >= 0.1 && x.u < 0.25).length / xs.length)} | ${pct(xs.filter((x) => x.u >= 0.25 && x.u <= 0.75).length / xs.length)} | ${pct(xs.filter((x) => x.u > 0.75 && x.u <= 0.9).length / xs.length)} | ${pct(xs.filter((x) => x.u > 0.9).length / xs.length)} |`;
  const cover = coverage(played.real), coverApp = coverage(asApp);
  say("### Where the real room took each player, against the played rooms", "", `For every player the board has inside pick 240 (the ones the user took himself left out): where the real room's pick of him falls among the ${PLAYS} picks the played rooms of the same startup took him at. If practice rooms spread a player's landing spot as widely as real rooms do, the columns read 10 / 15 / 50 / 15 / 10. More at the two ends: real rooms move players further from the board than a practice room does.`, "",
    "| The board has him at | Players | Earlier than 9 in 10 played rooms | Earlier than most | In the middle half | Later than most | Later than 9 in 10 |", "| --- | --- | --- | --- | --- | --- | --- |",
    ...USUAL_BANDS.map(([lo, hi]) => coverRow(`${lo}–${hi}`, cover.filter((x) => x.usual >= lo && x.usual <= hi))), coverRow("all", cover),
    ...(["adp", "rooms", "value"] as const).map((k) => coverRow(`on ${kindName(k)}`, cover.filter((x) => x.kind === k))),
    coverRow("with the app's numbers: all", coverApp),
    ...(["adp", "rooms", "value"] as const).map((k) => coverRow(`with the app's numbers: on ${kindName(k)}`, coverApp.filter((x) => x.kind === k))), "");

  // 3f. What teams look like.
  const builds = (set: readonly Played[], rounds: number): number[][] => set.flatMap((p) => {
    const d = drafts[p.draft];
    const mineRosters = new Set(d.picks.filter((x) => x.mine).map((x) => x.rosterId));
    const teams = new Map<number, number[]>();
    for (const x of p.recs) {
      if (x.pickNo > rounds * d.teams || mineRosters.has(x.rosterId)) continue;
      const t = teams.get(x.rosterId) ?? [0, 0, 0, 0, 0];
      t[x.pos]++;
      teams.set(x.rosterId, t);
    }
    return [...teams.values()];
  });
  say("### What a team looks like", "", "Each team's count by position after the draft's first N rounds of picks (the user's own teams left out on both sides): the average, how much teams differ (in brackets), and the share of teams with none.", "",
    "| After round | | QB | RB | WR | TE | Rookie picks | No QB | 3+ QB | No TE | No RB |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const n of [3, 6, 10, 16, 40]) {
    for (const [label, set] of [["real", real], ["played", played.real]] as const) {
      const ts = builds(set, n);
      const share = (f: (t: number[]) => boolean) => pct(ts.filter(f).length / ts.length);
      say(`| ${n >= 40 ? "the end" : n} | ${label} | ${[0, 1, 2, 3, 4].map((p) => `${num(mean(ts.map((t) => t[p])), 2)} (${num(sd(ts.map((t) => t[p])), 2)})`).join(" | ")} | ${share((t) => t[0] === 0)} | ${share((t) => t[0] >= 3)} | ${share((t) => t[3] === 0)} | ${share((t) => t[1] === 0)} |`);
    }
  }
  say("");

  // 3g. Runs.
  const runs = (set: readonly Played[]) => {
    let pairs = 0, same = 0, windows = 0, heavy = 0;
    for (const p of set) {
      const seq = p.recs.map((x) => x.pos);
      for (let i = 1; i < seq.length; i++) { pairs++; if (seq[i] === seq[i - 1]) same++; }
      for (let i = 0; i + 6 <= seq.length; i++) { windows++; const c = [0, 0, 0, 0, 0]; for (let j = i; j < i + 6; j++) c[seq[j]]++; if (Math.max(...c) >= 4) heavy++; }
    }
    return { same: same / pairs, heavy: heavy / windows };
  };
  const rr = runs(real), rp = runs(played.real);
  say("### Runs", "", `A pick at the same position as the pick before it: real ${pct(rr.same, 1)}, played ${pct(rp.same, 1)}. Six picks in a row holding four or more of one position: real ${pct(rr.heavy, 1)}, played ${pct(rp.heavy, 1)}.`, "");

  // ── 4. The settings ─────────────────────────────────────────
  say("## 4. The three settings", "", "The same startups played as a tight room (the user's numbers as a hard limit, nobody reaches), like a real room (above) and a loose one (the board's pull × 0.7, twice the reaches).", "");
  strayTable([["Real", realRoom], ["Tight", room(played.tight)], ["Like a real room", playedRoom], ["Loose", room(played.loose)]]);
  slideTable([["Real", real], ["Tight", played.tight], ["Like a real room", played.real], ["Loose", played.loose]]);
  say("Where the real room took each player, against the played rooms of each setting (10 / 15 / 50 / 15 / 10 is a match):", "",
    "| Setting | Players | Earlier than 9 in 10 played rooms | Earlier than most | In the middle half | Later than most | Later than 9 in 10 |", "| --- | --- | --- | --- | --- | --- | --- |",
    coverRow("Tight", coverage(played.tight)), coverRow("Like a real room", cover), coverRow("Loose", coverage(played.loose)), "");

  fs.mkdirSync(BACKTEST_DIR, { recursive: true });
  const report = path.join(BACKTEST_DIR, "practice-room.md");
  fs.writeFileSync(report, lines.join("\n") + "\n");
  console.log(`report: ${report}`);
  if (WRITE) {
    fs.writeFileSync(REACH_FILE, JSON.stringify(reachAll, null, 2) + "\n");
    console.log(`reach model: ${REACH_FILE}`);
  } else console.log("reach model not written (pass --write)");
}

main().catch((err) => { console.error(err); process.exit(1); });
