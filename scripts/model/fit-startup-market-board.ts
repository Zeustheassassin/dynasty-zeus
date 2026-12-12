// ============================================================
// The room's board with Sleeper's ADP off (2026-12-12). Offline.
// ============================================================
//   npx jiti scripts/model/fit-startup-market-board.ts [--refresh] [--write] [--quick]
//
// The user, 12/12: "since there is no true updated sleeper ADP since probably
// August the true value of the players is all screwed until a true sleeper ADP
// starts to come up can we make a toggle that turns it off and follows
// essentially fantasy calcs values? I was also thinking if we could learn from
// the previous drafts by basically saying typical WR7 goes bettween pick A and
// B. WR 14 goes bettween pick C and D etc etc."
//
// Fits lib/helpers/models/startupMarketBoard.json (read by
// lib/helpers/startupMarketBoard.ts) on the user's own past Superflex dynasty
// startups (startupRoomData.ts; run startup-picks-measure.ts first, it keeps
// the drafts). Each startup is read on the value site of its day: FantasyCalc
// where its history reaches (2026), else KeepTradeCut. Nothing is written to
// the database. Parts:
//
//   1. the slots     where the Nth of each position went (his idea as said):
//                    the table the Startup Board shows.
//   2. the board     how far from where rooms took players each of these is,
//                    always on startups it was not learned from: the value
//                    site's own order; that order laid on the slots; the order
//                    moved by position (a shift by where the site has the
//                    player), for all four positions and for receivers and
//                    tight ends alone, learned from every other startup and
//                    from earlier seasons only. Sets `shift`.
//   3. one pick      the room model's numbers (startupRoom.ts) fitted on the
//                    startups played back on the kept board, against the
//                    shipped numbers on the same picks. Sets `room`.
//   4. the forecast  the played forecast and the plain still-there curve on
//                    that board against what happened. Sets `spread`.
//
// --quick plays fewer windows in part 4. --write saves the model; the report
// is always written (.model-data/backtest/startup-market-board.md, git-ignored).
// ============================================================
import fs from "node:fs";
import path from "node:path";
import {
  MARKET_BOARD, SLOT_DEPTH, marketBoardOrder, type MarketBoardModel, type MarketShift, type SlotCurve,
} from "../../lib/helpers/startupMarketBoard";
import { ROOM_SPREAD, stillThere } from "../../lib/helpers/startupPicks";
import {
  ROOM_POSITIONS, STARTUP_ROOM_MODEL, roomFeatureNames, roomGoneChances, roomModelFromVector, roomReach, roomVector,
  type ForecastKicker, type ForecastPlayer, type RoomPos, type StartupRoomModel,
} from "../../lib/helpers/startupRoom";
import { BACKTEST_DIR } from "./history";
import { loadRoomDrafts, type RoomDraft, type SourceId } from "./startupRoomData";
import { actualOrder, buildRows, candidates, fitChoice, meanLogLik, mixedRanks, playBack, type Weights } from "./startupRoomFit";

const args = process.argv.slice(2);
const REFRESH = args.includes("--refresh");
const WRITE = args.includes("--write");
const QUICK = args.includes("--quick");
const MODEL_FILE = path.resolve(__dirname, "../../lib/helpers/models/startupMarketBoard.json");

const mean = (xs: readonly number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const quantile = (xs: readonly number[], q: number): number => {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return NaN;
  const at = q * (s.length - 1), lo = Math.floor(at), hi = Math.ceil(at);
  return s[lo] + (s[hi] - s[lo]) * (at - lo);
};
const median = (xs: readonly number[]): number => quantile(xs, 0.5);
const pct = (x: number) => `${Math.round(100 * x)}%`;
const round4 = (x: number) => Math.round(x * 10000) / 10000;

/** The value site a startup is read on. */
const siteOf = (d: RoomDraft): SourceId => (d.has.fc ? "fc" : "ktc");
const ownRanks = (d: RoomDraft, src: SourceId): Map<string, number> => mixedRanks(d, { [src]: 1 } as Weights);

// ── The slots ────────────────────────────────────────────────

/** Where a startup took the nth of each position, among the players taken. */
function takenSlots(d: RoomDraft): Record<RoomPos, number[]> {
  const out: Record<RoomPos, number[]> = { QB: [], RB: [], WR: [], TE: [] };
  for (const [id, at] of actualOrder(d)) {
    const pos = d.pool.get(id)?.pos as RoomPos | undefined;
    if (pos && out[pos]) out[pos].push(at);
  }
  return out;
}

/** The slots of a set of startups. A rank is kept while at least half of them took that many. */
function learnSlots(set: readonly RoomDraft[], slots: Map<RoomDraft, Record<RoomPos, number[]>>): Record<RoomPos, SlotCurve> {
  const out = {} as Record<RoomPos, SlotCurve>;
  for (const pos of ROOM_POSITIONS) {
    const mid: number[] = [], lo: number[] = [], hi: number[] = [];
    for (let n = 0; n < SLOT_DEPTH[pos]; n++) {
      const xs = set.map((d) => slots.get(d)![pos][n]).filter((x): x is number => x != null);
      if (xs.length < Math.max(3, set.length / 2)) break;
      mid.push(median(xs)); lo.push(quantile(xs, 0.25)); hi.push(quantile(xs, 0.75));
    }
    for (const list of [mid, lo, hi]) for (let i = 1; i < list.length; i++) if (list[i] < list[i - 1]) list[i] = list[i - 1];
    out[pos] = { mid: mid.map(Math.round), lo: lo.map(Math.round), hi: hi.map(Math.round) };
  }
  return out;
}

/** A value site's order laid on a set of slots: the nth of a position where rooms took the nth (past the ranks
 *  learned, at the pace of the curve's end); `share` under 1 mixes his own place back in, in logs. */
function slotRanks(d: RoomDraft, src: SourceId, curves: Record<RoomPos, SlotCurve>, share = 1): Map<string, number> {
  const seen: Record<string, number> = {};
  const scored = [...ownRanks(d, src)].sort((a, b) => a[1] - b[1]).map(([id, place]) => {
    const pos = d.pool.get(id)!.pos as RoomPos;
    const n = (seen[pos] = (seen[pos] ?? 0) + 1);
    const c = curves[pos]?.mid ?? [];
    let slot = place;
    if (c.length > 0) {
      if (n <= c.length) slot = c[n - 1];
      else { const from = Math.max(0, c.length - 13); slot = c[c.length - 1] + (n - c.length) * Math.max(0.5, (c[c.length - 1] - c[from]) / Math.max(1, c.length - 1 - from)); }
    }
    return { id, place, s: share * Math.log(Math.max(1, slot)) + (1 - share) * Math.log(place) };
  });
  scored.sort((a, b) => a.s - b.s || a.place - b.place);
  return new Map(scored.map((x, i) => [x.id, i + 1]));
}

// ── The shift ────────────────────────────────────────────────

/** Bins of the site's place a shift is learned in. */
const FINE = [1, 4, 8, 13, 19, 25, 37, 49, 73, 97, 121, 145, 193, 241, 301];
const WIDE = [1, 13, 37, 73, 121, 193, 301];
/** Past the last bin the drafts say nothing fair (a player that deep counts only when somebody took him). */
const SHIFT_END = 450;
/** A bin's middle is pulled towards no shift as if this many players sat at none. */
const SHRINK = 8;

interface Pt { x: number; y: number; pos: string }
/** Every drafted player the site lists: the site's place and the place he was taken, among the players. */
function points(d: RoomDraft, src: SourceId): Pt[] {
  const ranks = ownRanks(d, src);
  const out: Pt[] = [];
  for (const [id, at] of actualOrder(d)) { const r = ranks.get(id); if (r != null) out.push({ x: r, y: at, pos: d.pool.get(id)!.pos }); }
  return out;
}

function learnShift(pts: readonly Pt[], edges: readonly number[], only: readonly RoomPos[]): MarketBoardModel["shift"] {
  const out: MarketBoardModel["shift"] = {};
  for (const pos of only) {
    const s: MarketShift = { at: [], by: [] };
    for (let b = 0; b + 1 < edges.length; b++) {
      const xs = pts.filter((p) => p.pos === pos && p.x >= edges[b] && p.x < edges[b + 1]);
      if (xs.length < 5) continue;
      s.at.push(round4(mean(xs.map((p) => Math.log(p.x)))));
      s.by.push(round4(median(xs.map((p) => Math.log(p.y / p.x))) * xs.length / (xs.length + SHRINK)));
    }
    out[pos] = s;
  }
  return out;
}

function shiftRanks(d: RoomDraft, src: SourceId, shift: MarketBoardModel["shift"]): Map<string, number> {
  const order = marketBoardOrder([...ownRanks(d, src)].map(([id, place]) => ({ key: id, pos: d.pool.get(id)!.pos, place })), { shift, shiftEnd: SHIFT_END });
  return new Map(order.map((key, i) => [key, i + 1]));
}

// ── The measure ──────────────────────────────────────────────

const DEPTH = 240;
const MISSING = 6;
/** |board place − place taken| ÷ √(place taken), for every player taken in the first DEPTH (fit-startup-room.ts). */
function misses(d: RoomDraft, ranks: Map<string, number>): { at: number; e: number; pos: string }[] {
  const out: { at: number; e: number; pos: string }[] = [];
  for (const [id, at] of actualOrder(d)) {
    if (at > DEPTH) continue;
    const r = ranks.get(id);
    out.push({ at, e: r == null ? MISSING : Math.min(MISSING, Math.abs(r - at) / Math.sqrt(at)), pos: d.pool.get(id)?.pos ?? "" });
  }
  return out;
}

async function main() {
  const lines: string[] = [];
  const say = (...text: string[]) => { for (const t of text) { lines.push(t); console.log(t); } };
  const { drafts } = await loadRoomDrafts({ refresh: REFRESH });
  const kickerSet = drafts.filter((d) => d.kickers), rookieSet = drafts.filter((d) => !d.kickers);
  say("# The room's board with Sleeper's ADP off", "", `Run ${new Date().toISOString()}. Superflex dynasty snake startups: ${drafts.length} (${kickerSet.length} take kicker picks). By season: ${[2024, 2025, 2026].map((y) => `${y} ${drafts.filter((d) => d.season === y).length}`).join(", ")}. By size: ${[10, 11, 12].map((t) => `${t} teams ${drafts.filter((d) => d.teams === t).length}`).join(", ")}. Read on FantasyCalc that day: ${drafts.filter((d) => d.has.fc).length}; on KeepTradeCut that day: ${drafts.filter((d) => !d.has.fc).length}.`, "");

  // ── 1. The slots ────────────────────────────────────────────
  const taken = new Map(drafts.map((d) => [d, takenSlots(d)]));
  const slots = { kickers: learnSlots(kickerSet, taken), rookies: learnSlots(rookieSet, taken) };
  say("## 1. Where the Nth of a position went", "", "The pick, among the players taken (the rookie picks a kicker stands for aside), where the Nth of a position went: the middle startup, and the middle half of them.", "");
  for (const kind of ["kickers", "rookies"] as const) {
    say(`### ${kind === "kickers" ? "Startups that take kickers as rookie picks (no rookies in the pool)" : "Startups that take the rookies themselves"}: ${(kind === "kickers" ? kickerSet : rookieSet).length}`, "",
      "| Nth | QB | RB | WR | TE |", "| --- | --- | --- | --- | --- |");
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48, 56, 64, 72, 80, 96]) {
      const cells = ROOM_POSITIONS.map((pos) => { const c = slots[kind][pos]; return n <= c.mid.length ? `${c.mid[n - 1]} (${c.lo[n - 1]}–${c.hi[n - 1]})` : "–"; });
      if (cells.some((c) => c !== "–")) say(`| ${n} | ${cells.join(" | ")} |`);
    }
    say("", `Ranks learned: ${ROOM_POSITIONS.map((pos) => `${pos} ${slots[kind][pos].mid.length}`).join(", ")}.`, "");
  }

  // ── 2. The board ────────────────────────────────────────────
  const ptsOf = new Map<string, Pt[]>();
  const P = (d: RoomDraft, src: SourceId = siteOf(d)) => { const k = `${d.draftId}|${src}`; if (!ptsOf.has(k)) ptsOf.set(k, points(d, src)); return ptsOf.get(k)!; };
  const ALL: readonly RoomPos[] = ROOM_POSITIONS, KEPT: readonly RoomPos[] = ["WR", "TE"];
  type Board = (d: RoomDraft) => Map<string, number> | null;
  type From = "others" | "earlier";
  const trainOf = (d: RoomDraft, from: From) => drafts.filter((o) => o !== d && (from === "others" || o.season < d.season));
  const own: Board = (d) => ownRanks(d, siteOf(d));
  const onSlots = (share: number): Board => (d) => {
    const set = drafts.filter((o) => o !== d && o.kickers === d.kickers);
    return set.length >= 3 ? slotRanks(d, siteOf(d), learnSlots(set, taken), share) : null;
  };
  const shifted = (from: From, edges: readonly number[], only: readonly RoomPos[]): Board => (d) => {
    const set = trainOf(d, from);
    return set.length ? shiftRanks(d, siteOf(d), learnShift(set.flatMap((o) => P(o)), edges, only)) : null;
  };
  const BANDS: [number, number][] = [[1, 24], [25, 72], [73, 144], [145, DEPTH]];
  const table = (title: string, set: RoomDraft[], boards: [string, Board][]) => {
    say(`### ${title} (${set.length} startups)`, "", `| Board | Mean miss ÷ √pick | Middle | Picks 1–24 | 25–72 | 73–144 | 145–${DEPTH} | QB | RB | WR | TE | Startups read |`, "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const [label, board] of boards) {
      let read = 0;
      const all = set.flatMap((d) => { const r = board(d); if (!r) return []; read++; return misses(d, r); });
      if (!all.length) continue;
      say(`| ${label} | ${mean(all.map((x) => x.e)).toFixed(3)} | ${median(all.map((x) => x.e)).toFixed(2)} | ${BANDS.map(([lo, hi]) => mean(all.filter((x) => x.at >= lo && x.at <= hi).map((x) => x.e)).toFixed(2)).join(" | ")} | ${ROOM_POSITIONS.map((p) => mean(all.filter((x) => x.pos === p).map((x) => x.e)).toFixed(2)).join(" | ")} | ${read} |`);
    }
    say("");
  };
  const everyBoard: [string, Board][] = [
    ["The value site's own order", own],
    ["Its order laid on the slots (the Nth of a position where rooms took the Nth)", onSlots(1)],
    ["… half the slots, half its own order", onSlots(0.5)],
    ["Moved by position, all four, fine bins", shifted("others", FINE, ALL)],
    ["Moved by position, all four, wide bins", shifted("others", WIDE, ALL)],
    ["**Moved by position, receivers and tight ends, wide bins (kept)**", shifted("others", WIDE, KEPT)],
  ];
  say("## 2. The board", "", `For every player taken in the first ${DEPTH} (kickers aside): how far the board's place for him was from where the room took him, in picks ÷ √(the pick). A player a board doesn't list counts as ${MISSING}. Everything learned is learned without the startup being read. "Moved by position": against the site's place, the middle of where rooms took the players of a position, by where the site has them.`, "");
  table("Every startup, learned from every other startup", drafts, everyBoard);
  table("Kicker startups", kickerSet, everyBoard);
  table("Rookie startups", rookieSet, everyBoard);
  table("2026, on FantasyCalc", drafts.filter((d) => d.has.fc), everyBoard);
  say("The same learned from earlier seasons only (the test that matters: next year's startups are not in what the app has learned). A season's players are the same in all of its startups, so a shift learned from the same season's other rooms has also learned those players.", "");
  const forward: [string, Board][] = [
    ["The value site's own order", own],
    ["Moved by position, all four, fine bins", shifted("earlier", FINE, ALL)],
    ["Moved by position, all four, wide bins", shifted("earlier", WIDE, ALL)],
    ["Moved by position, QB + WR + TE, wide bins", shifted("earlier", WIDE, ["QB", "WR", "TE"])],
    ["**Moved by position, receivers and tight ends, wide bins (kept)**", shifted("earlier", WIDE, KEPT)],
    ["Moved by position, tight ends alone, wide bins", shifted("earlier", WIDE, ["TE"])],
  ];
  table("2025 and 2026, learned from earlier seasons", drafts.filter((d) => d.season >= 2025), forward);
  table("2025 from 2024 (KeepTradeCut)", drafts.filter((d) => d.season === 2025), forward);
  table("2026 on FantasyCalc, from 2024 and 2025 on KeepTradeCut (another site's shift)", drafts.filter((d) => d.season === 2026), forward);
  const summer = drafts.filter((d) => d.has.adp && d.has.ktc && d.season < 2026);
  const adpShare = STARTUP_ROOM_MODEL.adpShare;
  const ktcShifted: Board = (d) => shiftRanks(d, "ktc", learnShift(trainOf(d, "others").flatMap((o) => P(o)), WIDE, KEPT));
  table("After the NFL draft, 2024 and 2025: beside Sleeper's ADP of that summer", summer, [
    ["Sleeper's ADP of that summer", (d) => ownRanks(d, "adp")],
    [`ADP ${pct(adpShare)} · KeepTradeCut ${pct(1 - adpShare)} (the board with the ADP on)`, (d) => mixedRanks(d, { adp: adpShare, ktc: 1 - adpShare })],
    ["KeepTradeCut's own order", (d) => ownRanks(d, "ktc")],
    ["KeepTradeCut moved by position (the board with the ADP off)", ktcShifted],
  ]);
  table("Startups with 2+ other rooms of the user's within 30 days: those rooms as a board", drafts.filter((d) => d.has.rooms), [
    ["The middle of the other rooms (an ADP of a few rooms)", (d) => ownRanks(d, "rooms")],
    ["The value site's own order", own],
    ["The value site moved by position (the board with the ADP off)", shifted("others", WIDE, KEPT)],
  ]);

  const shift = learnShift(drafts.flatMap((d) => P(d)), WIDE, KEPT);
  say("### The shift kept (every startup)", "", "Where the site has the player → where rooms take him, as a multiple of the site's place:", "",
    "| Site's place about | " + (shift.WR?.at ?? []).map((x) => Math.round(Math.exp(x))).join(" | ") + " |", "| --- | " + (shift.WR?.at ?? []).map(() => "---").join(" | ") + " |",
    ...KEPT.map((pos) => `| ${pos} | ${(shift[pos]?.by ?? []).map((b) => `×${Math.exp(b).toFixed(2)}`).join(" | ")} |`), "",
    `Past the last point a shift fades to nothing by place ${SHIFT_END}. For the record, the same for all four on every startup: ${ALL.map((pos) => `${pos} ${(learnShift(drafts.flatMap((d) => P(d)), WIDE, ALL)[pos]?.by ?? []).map((b) => Math.exp(b).toFixed(2)).join(" ")}`).join("; ")}. By season for quarterbacks (why they are left alone): ${[2024, 2025, 2026].map((y) => `${y} ${(learnShift(drafts.filter((d) => d.season === y).flatMap((d) => P(d)), WIDE, ["QB"]).QB?.by ?? []).map((b) => Math.exp(b).toFixed(2)).join(" ")}`).join("; ")}.`, "");

  // ── 3. One pick on the kept board ───────────────────────────
  say("## 3. One pick of the room on that board", "");
  const M = STARTUP_ROOM_MODEL;
  const boardOf = (d: RoomDraft) => shifted("others", WIDE, KEPT)(d)!;
  const cands = drafts.map((d) => candidates(d, boardOf(d), M.posAge));
  const full = drafts.map((d, i) => playBack(d, cands[i], { reach: [0, 0], posAge: M.posAge }, { reachAll: true }));
  const places = full.flatMap((steps) => steps.filter((s) => !s.mine && s.place != null).map((s) => ({ t: s.pickNo, o: s.place! })));
  const RB: [number, number][] = [[1, 24], [25, 72], [73, 144], [145, 240], [241, 400]];
  say("Each startup played back on its value site moved by position (the shift learned without it). The taken player's place among those left on that board:", "",
    "| Picks | Picks read | Middle | 75th | 90th | 95th | 98th |", "| --- | --- | --- | --- | --- | --- | --- |",
    ...RB.map(([lo, hi]) => { const xs = places.filter((x) => x.t >= lo && x.t <= hi).map((x) => x.o); return `| ${lo}–${hi} | ${xs.length} | ${[0.5, 0.75, 0.9, 0.95, 0.98].map((q) => Math.round(quantile(xs, q))).join(" | ")} |`; }), "");
  const outside = Math.round(1000 * places.filter((x) => x.o > roomReach(M, x.t)).length / places.length) / 1000;
  say(`Past the window the room model reads (${M.reach[0]} + ${M.reach[1]} × √pick of the best left): ${(100 * outside).toFixed(1)}% of picks (${(100 * M.outside).toFixed(1)}% on the boards the shipped model was fitted on), by depth ${RB.map(([lo, hi]) => { const xs = places.filter((x) => x.t >= lo && x.t <= hi); return `${lo}–${hi} ${(100 * xs.filter((x) => x.o > roomReach(M, x.t)).length / xs.length).toFixed(1)}%`; }).join(", ")}.`, "");

  const names = roomFeatureNames();
  const refs = new Set(ROOM_POSITIONS.map((p) => `need:${p}:0`));
  // Every family the shipped model keeps (the slide is not one of them).
  const active = names.map((n, j) => (refs.has(n) || n === "late" ? -1 : j)).filter((j) => j >= 0);
  const rowsOf = drafts.map((d, i) => buildRows(playBack(d, cands[i], M), M.depthPower, "adp"));
  const allRows = rowsOf.flat();
  const theta = fitChoice(allRows, names.length, active);
  const rest = { adpShare: 0, reach: M.reach, outside, depthPower: M.depthPower, posAge: M.posAge, fitted: { at: new Date().toISOString().slice(0, 10), drafts: drafts.length, picks: allRows.length } };
  const shipped = roomVector(M);
  const FOLDS = 5;
  const all = drafts.map((_, i) => i);
  const foldTheta: number[][] = [];
  let heldNew = 0, heldShipped = 0, n = 0;
  for (let f = 0; f < FOLDS; f++) {
    const t = fitChoice(all.filter((i) => i % FOLDS !== f).flatMap((i) => rowsOf[i]), names.length, active);
    foldTheta.push(t);
    for (const i of all.filter((x) => x % FOLDS === f)) {
      heldNew += meanLogLik(rowsOf[i], t) * rowsOf[i].length;
      heldShipped += meanLogLik(rowsOf[i], shipped) * rowsOf[i].length;
      n += rowsOf[i].length;
    }
  }
  say(`Picks read: ${allRows.length.toLocaleString("en-US")}. Mean log-likelihood a pick on startups not fitted on (five folds; higher is better): the shipped room model (fitted for the ADP's board) read on this board ${(heldShipped / n).toFixed(4)}; the same families refitted on this board ${(heldNew / n).toFixed(4)}.`, "",
    "| | Shipped (the ADP's board) | Refitted on this board |", "| --- | --- | --- |",
    ...names.map((nm, j) => (active.includes(j) ? `| ${nm} | ${shipped[j].toFixed(3)} | ${theta[j].toFixed(3)} |` : null)).filter((x): x is string => !!x), "");
  const fitted = roomModelFromVector(theta, rest);
  const room: StartupRoomModel = {
    ...fitted, rank: round4(fitted.rank), logRank: round4(fitted.logRank), run: round4(fitted.run), age: round4(fitted.age),
    need: Object.fromEntries(ROOM_POSITIONS.map((p) => [p, fitted.need[p].map(round4)])) as StartupRoomModel["need"],
    pick: { base: round4(fitted.pick.base), have: round4(fitted.pick.have), lean: round4(fitted.pick.lean) }, late: 0,
  };

  // ── 4. The forecast on that board ───────────────────────────
  say("## 4. The forecast on that board", "");
  const WATCH = 24, LENS = [6, 12, 22];
  const SIMS = QUICK ? 100 : 300;
  const SPREADS = [1.0, 1.2, 1.4, 1.6, 1.8, 2.0, 2.2, 2.4, 2.6];
  type Call = { said: number; shippedSaid: number; flat: number[]; hit: 0 | 1; len: number; t: number };
  const calls: Call[] = [];
  for (let f = 0; f < FOLDS; f++) {
    for (const i of all.filter((x) => x % FOLDS === f)) {
      const d = drafts[i];
      const foldModel = roomModelFromVector(foldTheta[f], rest);
      const steps = playBack(d, cands[i], foldModel, { snapshots: true });
      const takenAt = new Map(d.picks.filter((p) => p.id).map((p) => [p.id!, p.pickNo]));
      for (let s0 = 0; s0 < steps.length; s0 += (QUICK ? 14 : 7)) {
        const st = steps[s0];
        if (st.pickNo > 264) break;
        const snap = st.snapshot!;
        const players: ForecastPlayer[] = snap.left.filter((c) => !c.kicker).map((c) => ({ key: c.id, name: c.name, pos: ROOM_POSITIONS[c.pos] ?? "", age: c.age, usual: c.usual, blend: 0 }));
        const kickers: ForecastKicker[] = snap.left.filter((c) => c.kicker).map((c) => ({ key: c.id, name: c.name, n: c.kicker, usual: c.usual, blend: 0 }));
        for (const len of LENS) {
          const win = steps.slice(s0, s0 + len);
          if (win.length < len) continue;
          const common = { players, kickers, teams: snap.teams, teamCount: d.teams, slots: st.ctx.slots, recent: snap.recent, kickersTaken: snap.kickersTaken, picks: win.map((w) => ({ pickNo: w.pickNo, rosterId: w.rosterId })), sims: SIMS, seed: 11 + i * 1000 + s0 };
          const said = roomGoneChances({ ...common, model: foldModel });
          const shippedSaid = roomGoneChances({ ...common, model: M });
          const end = win[win.length - 1].pickNo;
          for (const { c } of st.cands.slice(0, WATCH)) {
            if (c.kicker) continue;
            const at = takenAt.get(c.id);
            calls.push({
              said: said.get(c.id) ?? 0, shippedSaid: shippedSaid.get(c.id) ?? 0, hit: at != null && at <= end ? 1 : 0, len, t: st.pickNo,
              flat: SPREADS.map((sp) => 1 - stillThere(c.usual, end + 1, sp) / stillThere(c.usual, st.pickNo, sp)),
            });
          }
        }
      }
    }
  }
  const brier = (xs: Call[], of: (c: Call) => number) => mean(xs.map((c) => (of(c) - c.hit) ** 2));
  const flatMiss = SPREADS.map((_, k) => brier(calls, (c) => c.flat[k]));
  const bestK = flatMiss.indexOf(Math.min(...flatMiss));
  const spread = SPREADS[bestK];
  say(`At every ${QUICK ? 14 : 7}th pick of each startup (through pick 264) the ${WATCH} best left on the board are watched: the chance said that each is gone within the next 6, 12 and 22 picks against whether he was. The room model is the one refitted on the other four fifths; ${SIMS} plays a window. Calls: ${calls.length.toLocaleString("en-US")}; gone ${pct(mean(calls.map((c) => c.hit)))}.`, "",
    "| Window | Squared miss: played with the refitted model | played with the shipped (ADP) model | said gone (refitted / shipped) | happened |", "| --- | --- | --- | --- | --- |",
    ...[...LENS, 0].map((len) => { const xs = len ? calls.filter((c) => c.len === len) : calls; return `| ${len ? `${len} picks` : "all"} | ${brier(xs, (c) => c.said).toFixed(4)} | ${brier(xs, (c) => c.shippedSaid).toFixed(4)} | ${pct(mean(xs.map((c) => c.said)))} / ${pct(mean(xs.map((c) => c.shippedSaid)))} | ${pct(mean(xs.map((c) => c.hit)))} |`; }), "",
    "Said against happened, played with the refitted model:", "", "| Said gone | Calls | Said (mean) | Happened |", "| --- | --- | --- | --- |",
    ...[[0, 0.1], [0.1, 0.2], [0.2, 0.3], [0.3, 0.4], [0.4, 0.5], [0.5, 0.6], [0.6, 0.7], [0.7, 0.8], [0.8, 0.9], [0.9, 1.001]].map(([lo, hi]) => { const xs = calls.filter((c) => c.said >= lo && c.said < hi); return xs.length ? `| ${pct(lo)}–${pct(Math.min(1, hi))} | ${xs.length} | ${pct(mean(xs.map((c) => c.said)))} | ${pct(mean(xs.map((c) => c.hit)))} |` : ""; }).filter(Boolean), "",
    `The plain still-there curve (startupPicks.ts stillThere, under the pick value chart) on this board, by its spread: ${SPREADS.map((sp, k) => `${sp} → ${flatMiss[k].toFixed(4)}`).join(", ")}. **Kept: ${spread}** (the ADP's board reads ${ROOM_SPREAD}).`, "");

  const model: MarketBoardModel = {
    shift, shiftEnd: SHIFT_END, room, spread, slots,
    fitted: { at: new Date().toISOString().slice(0, 10), drafts: drafts.length, kickers: kickerSet.length, rookies: rookieSet.length },
  };
  fs.mkdirSync(BACKTEST_DIR, { recursive: true });
  const report = path.join(BACKTEST_DIR, "startup-market-board.md");
  fs.writeFileSync(report, lines.join("\n") + "\n");
  console.log(`report: ${report}`);
  if (WRITE) { fs.writeFileSync(MODEL_FILE, JSON.stringify(model, null, 1) + "\n"); console.log(`model: ${MODEL_FILE}`); }
  else console.log(`model not written (pass --write); shipped file fitted ${MARKET_BOARD.fitted.at || "never"}`);
}

main().catch((err) => { console.error(err); process.exit(1); });
