// ============================================================
// Does the advice win? (practice draft plan P5, 2026-12-13). Offline.
// ============================================================
//   npx jiti scripts/model/practice-advice-check.ts [--plays 2] [--rooms 4] [--sims 400] [--limit N] [--qb-step 0.3]
//
// His QB room (stage Q1, 12/13: two established QBs by the end of round 5,
// each under 31 on January 1) is read before and after: "the advice" plays
// it, "without the QB room" doesn't, and the QB room column is the share of
// his teams that had it by the end of round 5. Established here = a top-20
// QB on KeepTradeCut that day (his board in this check). --qb-step sizes it.
//
// The Startup Board's first card ("Take now", startupAdvice.ts) is a plan over
// the user's next few picks on the room the forecast plays. This sets it
// against simply taking the top of the board every pick, two ways, on the
// user's own past startups (startupRoomData.ts: the Superflex dynasty startups
// startup-picks-measure.ts keeps; run that first). Nothing is written to the
// database or to Sleeper.
//
//   1. the real rooms   every startup replayed: the other teams make their
//                       real picks in their real order (the room model picks
//                       for a team only when its player is already gone), and
//                       the user's seat is drafted by the advice, by the top
//                       of his board, by the room's own board, and as he
//                       really drafted. The forecast the advice reads is the
//                       room model fitted without that startup (5 folds).
//   2. practice rooms   the same startups with the other teams played by the
//                       practice room: what the plan is worth when the room is
//                       the one the forecast expects.
//
// "His board" here is KeepTradeCut's value on the draft's first day (the model
// has no values for 2024, and FantasyCalc keeps one year): a value site
// against a room that drafts off an ADP, which is what the blend is against
// the room today, with a smaller gap. So this measures the plan (who to take
// now, who can wait, need), not the model.
//
// Each team is read two ways: what it was worth that day on his board, and
// what it turned into, the same players on KeepTradeCut a year on (a startup
// under a year old: to the last day on file). A rookie pick counts at its
// draft-day value both times (the site drops a class's picks once drafted).
//
// The report: .model-data/backtest/practice-advice.md (git-ignored: it names
// leagues).
// ============================================================
import fs from "node:fs";
import path from "node:path";
import { PRACTICE_REACH_MODEL, type PracticePick, type PracticePool, type PracticeReplayPick } from "../../lib/helpers/practiceDraft";
import {
  playSeat, runTrial, trialSeeds, trialTeam, type SeatRule, type TrialContext, type TrialDraft, type TrialRow,
} from "../../lib/helpers/practiceTrial";
import { kickerSlot } from "../../lib/helpers/startupClass";
import { QB_ROOM_GOAL, establishedQbs, qbAgeDay, qbRoomDeadline } from "../../lib/helpers/startupAdvice";
import { startupLineup } from "../../lib/helpers/startupLive";
import { ROOM_POSITIONS, STARTUP_ROOM_MODEL, roomFeatureNames, roomModelFromVector, type StartupRoomModel } from "../../lib/helpers/startupRoom";
import { BACKTEST_DIR } from "./history";
import { loadRoomDrafts, type RoomDraft } from "./startupRoomData";
import { NUISANCE, NUISANCE_BOARD, buildRows, candidates, effective, fairBoard, fitChoice, mixedRanks, playBack, type BoardKind, type Cand } from "./startupRoomFit";

const args = process.argv.slice(2);
const flag = (name: string): number | null => { const at = args.indexOf(name); const v = at >= 0 ? Number(args[at + 1]) : NaN; return Number.isFinite(v) ? v : null; };
/** Times each startup is replayed (the seed moves only the picks the room model has to make). */
const PLAYS = Math.max(1, flag("--plays") ?? 2);
/** Practice rooms played for each startup in part 2 (0: skip it). */
const ROOMS = Math.max(0, flag("--rooms") ?? 4);
const SIMS = flag("--sims") ?? undefined;
const LIMIT = flag("--limit");
/** Only the startups of kicker picks (a look at them alone; its report is kept apart from the full one). */
const KICKERS_ONLY = args.includes("--kickers");
const QB_STEP = flag("--qb-step") ?? undefined;
const FOLDS = 5;
const M = STARTUP_ROOM_MODEL;
const RULES: readonly SeatRule[] = ["advice", "noqb", "wait", "blend", "room"];
const RULE_LABEL: Record<SeatRule | "real", string> = {
  advice: "The advice (Take now)", noqb: "The advice without his QB room", wait: "The advice with need off", blend: "The top of his board", room: "The room's own board", market: "The market", real: "As he really drafted",
};

const mean = (xs: readonly number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const num = (x: number, digits = 0) => (Number.isFinite(x) ? x.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits }) : "–");
const pct = (x: number, digits = 0) => (Number.isFinite(x) ? `${(100 * x).toFixed(digits)}%` : "–");
const signed = (x: number, digits = 0) => (Number.isFinite(x) ? `${x >= 0 ? "+" : "−"}${num(Math.abs(x), digits)}` : "–");

/** A team at the end of one draft, on the day and a year on. */
interface Read {
  /** His board's value that day: all he took, and his best starting lineup. */
  then: number;
  starters: number;
  open: number;
  /** The same players a year on: all of them, and the best lineup of them. */
  later: number;
  laterStarters: number;
  /** Of both totals, the rookie picks: priced that day and carried a year on as they were. */
  pickValue: number;
  /** The age of his players that day, each weighted by his value that day. */
  age: number;
  counts: [number, number, number, number];
  rookiePicks: number;
  place: number;
  /** Established QBs (weighted) he held by the end of round 5, and whether that came to his goal. */
  qbBy: number;
  qbMet: number;
}

interface Setup {
  d: RoomDraft;
  kind: BoardKind;
  draft: TrialDraft;
  rows: TrialRow[];
  ctx: TrialContext;
  laterOf: Map<string, number>;
  myPicks: number;
  /** Each established QB's weight on his board that day (startupAdvice.ts establishedQbs). */
  est: Map<string, number>;
}

/** One startup as a trial plays it: the room's pool on the fairest board of its day, his board (KeepTradeCut that
 *  day), every pick by the roster that made it, and the real picks. Null when he made no pick in it. */
function setupOf(d: RoomDraft, cs: Map<string, Cand>, kind: BoardKind): Setup | null {
  const kickerCount = [...cs.values()].filter((c) => c.kicker).length;
  const rookieRounds = Math.max(1, Math.ceil(kickerCount / d.teams));
  const keyOf = (c: Cand): string => (c.kicker ? `pick:${kickerSlot(c.kicker, d.teams, rookieRounds)?.slot ?? c.kicker}` : c.id);
  const pool: PracticePool = {
    players: [...cs.values()].filter((c) => !c.kicker).map((c) => ({ key: c.id, playerId: c.id, name: c.name, pos: ROOM_POSITIONS[c.pos] ?? "", team: null, age: c.age, usual: c.usual })),
    kickers: [...cs.values()].filter((c) => c.kicker).map((c) => ({ key: keyOf(c), n: c.kicker, name: c.name, usual: c.usual })),
  };
  const valued = [...cs.values()].map((c) => ({ c, v: d.pool.get(c.id)?.ktc ?? 0 })).sort((a, b) => b.v - a.v || a.c.usual - b.c.usual);
  const laterOf = new Map<string, number>();
  const rows: TrialRow[] = valued.map(({ c, v }, i): TrialRow => {
    const p = d.pool.get(c.id);
    // A rookie pick is worth the same a year on (the site drops the class's picks once it is drafted).
    laterOf.set(keyOf(c), c.kicker ? v : p?.ktcLater ?? 0);
    return {
      key: keyOf(c), kind: c.kicker ? "pick" : "player", playerId: c.kicker ? null : c.id, name: c.name, pos: c.kicker ? "PICK" : ROOM_POSITIONS[c.pos] ?? "",
      team: null, age: c.age, market: v, model: null, own: c.kicker ? v : null, blend: v, basis: c.kicker ? "own" : "both", adp: null, rank: i + 1, tier: null,
      ...(c.kicker ? { pick: { n: c.kicker, slot: kickerSlot(c.kicker, d.teams, rookieRounds)?.slot ?? String(c.kicker) } } : {}),
    };
  });
  const mineBy = new Map<number, number>();
  for (const p of d.picks) if (p.mine) mineBy.set(p.rosterId, (mineBy.get(p.rosterId) ?? 0) + 1);
  const myRosterId = [...mineBy].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (myRosterId == null) return null;
  const replay = new Map<number, PracticeReplayPick>();
  for (const p of d.picks) {
    const c = p.id ? cs.get(p.id) : undefined;
    replay.set(p.pickNo, {
      pickNo: p.pickNo, rosterId: p.rosterId, take: !c ? "other" : c.kicker ? "kicker" : "player",
      key: c && !c.kicker ? c.id : p.id ?? `other-${p.pickNo}`, name: c?.name ?? "somebody the board doesn't list", pos: c && !c.kicker ? ROOM_POSITIONS[c.pos] ?? "" : "",
    });
  }
  const rosterPositions = [
    ...Array<string>(d.slots.QB).fill("QB"), ...Array<string>(d.slots.RB).fill("RB"), ...Array<string>(d.slots.WR).fill("WR"),
    ...Array<string>(d.slots.TE).fill("TE"), ...Array<string>(d.slots.FLEX).fill("FLEX"),
  ];
  // Ages are on the draft's first day; his line is January 1 of the draft's year.
  const shift = (d.start - qbAgeDay(d.start)) / (365.25 * 86_400_000);
  const qbAgeOn = (r: { age?: number | null }): number | null => (r.age == null ? null : r.age - shift);
  const draft: TrialDraft = {
    qbAgeOn, pool, teams: d.teams, slots: { QB: d.slots.QB, RB: d.slots.RB, WR: d.slots.WR, TE: d.slots.TE }, variance: "real",
    order: d.picks.map((p) => {
      const round = Math.ceil(p.pickNo / d.teams);
      return { pickNo: p.pickNo, round, slot: `${round}.${String(p.pickNo - (round - 1) * d.teams).padStart(2, "0")}`, rosterId: p.rosterId, originalRosterId: null, mine: p.rosterId === myRosterId };
    }),
    replay,
  };
  const ctx: TrialContext = {
    teams: [...new Set(d.picks.map((p) => p.rosterId))].map((rosterId) => ({ rosterId, name: `Team ${rosterId}` })), myRosterId, rosterPositions, modelShare: 0.5,
  };
  return { d, kind, draft, rows, ctx, laterOf, myPicks: draft.order.filter((o) => o.mine).length, est: establishedQbs(rows, qbAgeOn) };
}

/** His team in one played draft. */
function readOf(s: Setup, picks: readonly PracticePick[]): Read | null {
  const t = trialTeam(picks, s.draft, s.rows, s.ctx);
  if (!t) return null;
  const byKey = new Map(s.rows.map((r) => [r.key, r]));
  const mine = picks.filter((p) => p.rosterId === s.ctx.myRosterId);
  const later = mine.reduce((sum, p) => sum + (s.laterOf.get(p.key) ?? 0), 0);
  const lineup = startupLineup(s.ctx.rosterPositions, mine.filter((p) => !p.kicker && byKey.has(p.key))
    .map((p) => ({ key: p.key, playerId: p.key, name: byKey.get(p.key)!.name, pos: byKey.get(p.key)!.pos, value: s.laterOf.get(p.key) ?? 0 })));
  return {
    then: t.blend, starters: t.starters, open: t.open, later, laterStarters: lineup.starters.reduce((sum, x) => sum + (x.player?.value ?? 0), 0),
    pickValue: mine.filter((p) => p.kicker).reduce((sum, p) => sum + (s.laterOf.get(p.key) ?? 0), 0),
    age: (() => {
      const held = mine.filter((p) => !p.kicker).map((p) => byKey.get(p.key)).filter((r): r is TrialRow => !!r && r.age != null && r.blend > 0);
      const w = held.reduce((sum, r) => sum + r.blend, 0);
      return w > 0 ? held.reduce((sum, r) => sum + r.blend * (r.age ?? 0), 0) / w : NaN;
    })(),
    counts: [t.counts.QB, t.counts.RB, t.counts.WR, t.counts.TE], rookiePicks: t.rookiePicks, place: t.place.blend,
    ...(() => {
      const deadline = qbRoomDeadline(s.draft.teams);
      const qbBy = mine.filter((p) => p.pickNo <= deadline).reduce((sum, p) => sum + (s.est.get(p.key) ?? 0), 0);
      return { qbBy, qbMet: qbBy >= QB_ROOM_GOAL - 1e-9 ? 1 : 0 };
    })(),
  };
}

const average = (xs: readonly Read[]): Read => ({
  then: mean(xs.map((x) => x.then)), starters: mean(xs.map((x) => x.starters)), open: mean(xs.map((x) => x.open)), later: mean(xs.map((x) => x.later)),
  laterStarters: mean(xs.map((x) => x.laterStarters)), pickValue: mean(xs.map((x) => x.pickValue)), age: mean(xs.map((x) => x.age).filter((a) => Number.isFinite(a))), counts: [0, 1, 2, 3].map((p) => mean(xs.map((x) => x.counts[p]))) as Read["counts"],
  rookiePicks: mean(xs.map((x) => x.rookiePicks)), place: mean(xs.map((x) => x.place)), qbBy: mean(xs.map((x) => x.qbBy)), qbMet: mean(xs.map((x) => x.qbMet)),
});

type Way = SeatRule | "real";
interface Result { s: Setup; by: Partial<Record<Way, Read>>; off: number; offWait: number; advised: number; filled: number }

async function main() {
  const lines: string[] = [];
  const say = (...text: string[]) => { for (const t of text) { lines.push(t); console.log(t); } };
  const { drafts: every } = await loadRoomDrafts();
  const drafts = LIMIT ? every.slice(-LIMIT) : every;
  const all = drafts.map((_, i) => i);
  const boards = drafts.map((d) => fairBoard(d, M.adpShare));
  const kinds = boards.map((b) => b.kind);
  const cands = drafts.map((d, i) => candidates(d, mixedRanks(d, boards[i].w), M.posAge));

  // The room model fitted without each startup (the forecast the advice reads, and the picks the room model makes).
  const names = roomFeatureNames();
  const P = names.length + NUISANCE.length;
  const refs = new Set(ROOM_POSITIONS.map((p) => `need:${p}:0`));
  const kept = [...names.map((n, j) => (n !== "late" && !refs.has(n) ? j : -1)).filter((j) => j >= 0), ...NUISANCE.slice(0, NUISANCE_BOARD).map((_, j) => names.length + j)];
  const rowsOf = drafts.map((d, i) => buildRows(playBack(d, cands[i], M), M.depthPower, kinds[i]));
  const rest = { adpShare: M.adpShare, reach: M.reach, outside: M.outside, depthPower: M.depthPower, posAge: M.posAge, fitted: M.fitted };
  const modelOf = new Map<number, StartupRoomModel>();
  for (let f = 0; f < FOLDS; f++) {
    const theta = fitChoice(all.filter((i) => i % FOLDS !== f).flatMap((i) => rowsOf[i]), P, kept);
    for (const i of all.filter((x) => x % FOLDS === f)) modelOf.set(i, roomModelFromVector(effective(theta, kinds[i]), rest));
    console.log(`  fold ${f + 1} of ${FOLDS} fitted`);
  }

  const usable: Setup[] = [];
  for (const i of all) {
    const s = setupOf(drafts[i], cands[i], kinds[i]);
    if (KICKERS_ONLY && !drafts[i].kickers) continue;
    if (s && s.rows.filter((r) => r.blend > 0).length > 150) usable.push({ ...s, draft: { ...s.draft, model: modelOf.get(i), reach: PRACTICE_REACH_MODEL } });
  }
  say("# Does the advice win?", "",
    `Run ${new Date().toISOString()}. Superflex dynasty snake startups on file: ${drafts.length}; ${usable.length} with a seat of the user's and KeepTradeCut values of the day (${usable.filter((s) => s.d.kickers).length} take kicker picks). His board in each is KeepTradeCut's value on the draft's first day; the room's board is the fairest of the app's kind the day allows (${(["adp", "rooms", "value"] as const).map((k) => `${usable.filter((s) => s.kind === k).length} ${k}`).join(", ")}). The forecast is the room model fitted without the startup played${SIMS ? `, ${SIMS} plays a forecast` : ""}.`, "");

  const play = (s: Setup, replay: boolean, seeds: readonly number[]): Result => {
    const draft: TrialDraft = replay ? s.draft : { ...s.draft, replay: null };
    const reads: Partial<Record<Way, Read[]>> = {};
    let off = 0, offWait = 0, advised = 0, filled = 0;
    for (const seed of seeds) {
      for (const rule of RULES) {
        const p = runTrial(playSeat(draft, s.rows, rule, seed, { sims: SIMS, qbStep: QB_STEP }));
        const r = readOf(s, p.picks);
        if (r) (reads[rule] ??= []).push(r);
        if (rule === "advice") { off += p.off / Math.max(1, p.mine); advised += p.advised / Math.max(1, p.mine); filled += p.filled; }
        if (rule === "wait") offWait += p.off / Math.max(1, p.mine);
      }
    }
    const by: Result["by"] = {};
    for (const rule of RULES) if (reads[rule]?.length) by[rule] = average(reads[rule]!);
    if (replay) {
      // As he really drafted: every real pick, his own included.
      const real: PracticePick[] = [];
      let k = 0;
      const kickers = [...s.draft.pool.kickers].sort((a, b) => a.n - b.n);
      for (const o of s.draft.order) {
        const x = s.draft.replay!.get(o.pickNo);
        if (!x) continue;
        const kicker = x.take === "kicker" ? kickers[k++] : undefined;
        if (x.take === "kicker" && !kicker) continue;
        real.push({ pickNo: o.pickNo, rosterId: x.rosterId, key: kicker ? kicker.key : x.key, kicker: kicker?.n ?? 0, by: "room", place: null, far: false, real: true });
      }
      const r = readOf(s, real);
      if (r) by.real = r;
    }
    return { s, by, off: off / seeds.length, offWait: offWait / seeds.length, advised: advised / seeds.length, filled: filled / seeds.length };
  };

  const table = (title: string, results: readonly Result[], ways: readonly Way[]) => {
    const got = results.filter((r) => ways.every((w) => r.by[w]));
    if (got.length === 0) return;
    say(title, "", `${got.length} startups.`, "",
      "| His seat drafted by | Value that day | Starting lineup that day | Slots open | A year on | Starting lineup a year on | QB | RB | WR | TE | Rookie picks | Of the value, rookie picks | Age by value | Place among the teams, that day | Established QBs by round 5 | QB room met |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const w of ways) {
      const a = average(got.map((r) => r.by[w]!));
      say(`| ${RULE_LABEL[w]} | ${num(a.then)} | ${num(a.starters)} | ${num(a.open, 2)} | ${num(a.later)} | ${num(a.laterStarters)} | ${a.counts.map((c) => num(c, 1)).join(" | ")} | ${num(a.rookiePicks, 1)} | ${num(a.pickValue)} | ${num(a.age, 2)} | ${num(a.place, 1)} | ${num(a.qbBy, 2)} | ${pct(a.qbMet)} |`);
    }
    say("");
    const versus = (a: Way, b: Way, f: (r: Read) => number): string => {
      const d = got.map((r) => f(r.by[a]!) - f(r.by[b]!));
      const m = mean(d), se = Math.sqrt(mean(d.map((x) => (x - m) ** 2)) / Math.max(1, d.length - 1));
      const base = mean(got.map((r) => f(r.by[b]!)));
      return `${signed(m)} (${signed(100 * m / base, 1)}%, ±${num(2 * se)}; ahead in ${d.filter((x) => x > 0).length} of ${d.length})`;
    };
    const pairs: [Way, Way][] = [["advice", "noqb"], ["advice", "blend"], ["noqb", "blend"], ["wait", "blend"], ["noqb", "wait"], ...(ways.includes("real") ? [["advice", "real"], ["blend", "real"]] as [Way, Way][] : []), ["advice", "room"]];
    say("| | Value that day | Starting lineup that day | A year on | Starting lineup a year on | A year on, players only |", "| --- | --- | --- | --- | --- | --- |");
    for (const [a, b] of pairs) {
      say(`| ${RULE_LABEL[a]} less ${RULE_LABEL[b].charAt(0).toLowerCase()}${RULE_LABEL[b].slice(1)} | ${versus(a, b, (r) => r.then)} | ${versus(a, b, (r) => r.starters)} | ${versus(a, b, (r) => r.later)} | ${versus(a, b, (r) => r.laterStarters)} | ${versus(a, b, (r) => r.later - r.pickValue)} |`);
    }
    say("");
  };

  // ── 1. The real rooms ───────────────────────────────────────
  say("## 1. The real rooms: every startup replayed", "",
    `The other teams make their real picks in their real order; the room model picks for a team only when its player is already gone. Each startup is replayed ${PLAYS} time${PLAYS === 1 ? "" : "s"} a rule (the seed moves only those picks) and averaged. "A year on" is the same players on KeepTradeCut ${usable.length ? `${Math.min(...usable.map((s) => s.d.laterDays))} to ${Math.max(...usable.map((s) => s.d.laterDays))}` : "365"} days after the draft's first day; a rookie pick is carried at its price of the day (the site drops a class's picks once it is drafted), and "players only" leaves the rookie picks out. In the lines of differences, ± is two standard errors over the startups: a difference inside it is no more than chance gives.`, "");
  const t0 = Date.now();
  const real: Result[] = [];
  usable.forEach((s, i) => {
    real.push(play(s, true, trialSeeds(1000 + i, PLAYS)));
    if ((i + 1) % 5 === 0 || i === usable.length - 1) console.log(`  replayed ${i + 1} of ${usable.length} (${Math.round((Date.now() - t0) / 1000)} s)`);
  });
  const WAYS: Way[] = ["advice", "noqb", "wait", "blend", "room", "real"];
  table("### Every startup", real, WAYS);
  say(`The advice took somebody other than the top of his board at ${pct(mean(real.map((r) => r.off)))} of his picks, with need off at ${pct(mean(real.map((r) => r.offWait)))} (it had a plan at ${pct(mean(real.map((r) => r.advised)))} of them). The room model made ${num(mean(real.map((r) => r.filled)), 1)} picks a startup of ${num(mean(real.map((r) => r.s.draft.order.length - r.s.myPicks)))} (the rest were the teams' real picks).`, "");
  table("### Startups of kicker picks", real.filter((r) => r.s.d.kickers), WAYS);
  table("### Startups that take the class itself", real.filter((r) => !r.s.d.kickers), WAYS);
  for (const season of [...new Set(real.map((r) => r.s.d.season))].sort()) table(`### ${season}`, real.filter((r) => r.s.d.season === season), WAYS);
  for (const kind of ["adp", "rooms", "value"] as const) if (real.some((r) => r.s.kind === kind)) table(`### On ${kind === "adp" ? "a summer ADP with KeepTradeCut" : kind === "rooms" ? "the user's other rooms with a value site" : "a value site alone"}`, real.filter((r) => r.s.kind === kind), WAYS);

  say("### Startup by startup", "", "| Startup | Day | His picks | Value that day: advice | top of board | as drafted | A year on: advice | top of board | as drafted | Advice off the top |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const r of real) {
    const a = r.by.advice, b = r.by.blend, x = r.by.real;
    if (!a || !b) continue;
    say(`| ${r.s.d.name} | ${new Date(r.s.d.start).toISOString().slice(0, 10)} | ${r.s.myPicks} | ${num(a.then)} | ${num(b.then)} | ${x ? num(x.then) : "–"} | ${num(a.later)} | ${num(b.later)} | ${x ? num(x.later) : "–"} | ${pct(r.off)} |`);
  }
  say("");

  // ── 2. Practice rooms ───────────────────────────────────────
  if (ROOMS > 0) {
    say("## 2. Practice rooms: the room the forecast expects", "",
      `The same startups, boards, orders and seats with the other teams played by the practice room (like a real room), ${ROOMS} rooms each. Here the room is the model the advice forecasts with, so this is what the plan is worth when the forecast is right.`, "");
    const t1 = Date.now();
    const made: Result[] = [];
    usable.forEach((s, i) => {
      made.push(play(s, false, trialSeeds(5000 + i, ROOMS)));
      if ((i + 1) % 5 === 0 || i === usable.length - 1) console.log(`  practice rooms ${i + 1} of ${usable.length} (${Math.round((Date.now() - t1) / 1000)} s)`);
    });
    table("### Every startup", made, RULES);
    say(`The advice took somebody other than the top of his board at ${pct(mean(made.map((r) => r.off)))} of his picks, with need off at ${pct(mean(made.map((r) => r.offWait)))}.`, "");
    table("### Startups of kicker picks", made.filter((r) => r.s.d.kickers), RULES);
  }

  fs.mkdirSync(BACKTEST_DIR, { recursive: true });
  const report = path.join(BACKTEST_DIR, `practice-advice${KICKERS_ONLY ? "-kickers" : ""}${QB_STEP != null ? `-qb${QB_STEP}` : ""}.md`);
  fs.writeFileSync(report, lines.join("\n") + "\n");
  console.log(`report: ${report}`);
}

main().catch((err) => { console.error(err); process.exit(1); });
