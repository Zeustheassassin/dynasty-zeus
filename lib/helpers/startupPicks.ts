// ============================================================
// Startup picks as assets (startup draft plan S7, 2026-12-10). Pure.
// ============================================================
// The user, 12/09: startups are "always Snake and they are frequently Third
// Round Reversal and there are very frequently draftpick trades galore during
// a startup". This file says what a startup pick is worth, for the Startup
// Board's pick value chart and for the Trade Calculator.
//
// A startup pick is worth the player it takes. Two reads of that:
//
//   yours     what the user is likely to take there: the best of his board
//             (the blend's order, startupPool.ts) that the room is likely to
//             leave. The room takes players near where rooms usually do
//             (the room's board, roomOrder: Sleeper's ADP mixed with the
//             market's order, or with the ADP switched off the market's
//             order moved by position, startupMarketBoard.ts; a kicker where
//             the user's own past kicker startups took that kicker), with a
//             spread measured on his real startups (ROOM_SPREAD; the market
//             board has its own, roomSpread). His own earlier picks take their player
//             first, so two picks close together are not both valued on the
//             same player. A pick he doesn't hold reads "if it were yours".
//             Why not simply "the Nth on his board for pick N": that is the
//             least he can get there, and it grows more wrong with depth (a
//             board that differs from the room finds its players later than
//             its own ranks), so it would lean every trade towards moving up.
//   market    what the room prices it at: the Nth best still there on
//             FantasyCalc's values as the league prices them. The price the
//             other owner has in his head.
//
// Depth (STARTUP_DEPTH). Measured 12/10 on 257 completed trades of startup
// picks alone in the user's startups since 2024
// (scripts/model/startup-picks-measure.ts): through the first 60 picks the
// market's curve and the engine's package rule (the best piece in full, each
// smaller one for less: k 1.45) make the middle uneven trade come out even
// (k 1.48 fitted on those trades alone). Later they don't: the side giving
// two picks for one pays 24% more than that rule says is even, because rooms
// price depth far under FantasyCalc's value for the players taken there (a
// 22nd-round pick is nearly the waiver wire, and FantasyCalc's values come
// from trades between full rosters). So in a startup any value under the
// market's value at the end of round 7 counts for less: v0 × (v ÷ v0)^1.9.
// With it the middle uneven trade is even in each part of the draft (0.99 in
// the first 60 picks, 71 trades; 1.03 in picks 61 to 150, 27 trades; 0.99
// later, 28 trades) and completed trades sit closer together (the bigger side ÷ the
// smaller: middle 1.06, nine in ten within 1.26; without it 1.07 and 1.29).
// It is the same for both reads and for a player already drafted, so a
// 15th-round pick and the player taken in the 15th round read alike. A rookie
// pick (a kicker's, or a later season's) keeps its own value: it fills no
// roster spot in the startup.
//
// The trade read (startupTrade) is this file's own, not the Finder's
// (generator/offerCheck.ts): the Finder reads rosters, directions and what
// each owner has done with them, and a startup has none of those yet.
// ============================================================

import generatorJson from "./generator/models/generator.json";
import type { DraftSlotPick } from "./myDrafts";
import type { KickerRoom } from "./startupLive";
import { MARKET_BOARD, marketBoardOrder, type RoomBoard } from "./startupMarketBoard";
import type { StartupPoolRow } from "./startupPool";
import { STARTUP_ROOM_MODEL } from "./startupRoom";
import { VALUE_ENGINE_MODEL } from "./valueEngine/model";
import { marketRead, packageValue } from "./valueEngine/packageValue";

/**
 * How far one room strays from where rooms usually take a player: this many picks × √(the usual pick), as the middle
 * half of a bell. Measured 12/10 on 158 pairs of the user's startups of the same season, kind and size begun within 30
 * days of each other (36,974 players taken in both): one room's spread ÷ √pick is 0.9 in the first round and 1.3 to 1.5
 * after it; read as "still there at pick N", 1.4 with the fatter tails of a logistic curve says 95 / 87 / 67 / 35 / 11%
 * where 96 / 88 / 68 / 34 / 13% happened (from 0.6× to 1.3× the pick the other room took him at). In logs the spread
 * is not one number: 0.43 in round 1 down to 0.08 past pick 180.
 *
 * S9 (12/10, scripts/model/fit-startup-room.ts) found those pairs had the account's redraft drafts among them. On
 * Superflex dynasty startups alone (70 pairs, 21,078 players) two rooms differ by less: 1.1 × √pick past the first
 * round, 0.7 in it. The number stays 1.4 because of what it is used for here: the chance a player still on the board
 * is gone by a later pick, read against the room's board. On 125,448 such calls from startups the fit didn't see, the
 * curve at 1.4 misses less than at 1.1 (squared miss 0.2009 against 0.2142): a board is further from a room than two
 * rooms are from each other, and a player who has slid past his usual pick tends to keep sliding. Playing the room
 * pick by pick (startupRoom.ts) misses less than either (0.1759) and is what the Startup Board reads for the user's
 * next two picks; the pick value chart still reads this curve, since the late-round discount (LATE_POWER) was fitted
 * on trades valued with it and the two would have to be refitted together.
 */
export const ROOM_SPREAD = 1.4;
/** The spread of the board the room is read on: with the ADP off a room strays further from the board (fitted with
 *  it, scripts/model/fit-startup-market-board.ts part 4). */
export const roomSpread = (board: RoomBoard | null | undefined): number => (board === "market" ? MARKET_BOARD.spread : ROOM_SPREAD);
/** A logistic curve with the middle half of a bell of spread 1. */
const LOGISTIC_SCALE = 1.349 / 2.197;

/** Under the market's value at the end of this round, a value v counts as v0 × (v ÷ v0)^(1 + power) in a startup. */
export const STARTUP_DEPTH = { round: 7, power: 0.9 } as const;

/** The players a pick most likely takes, as many as this. */
export const LIKELY_SHOWN = 3;
/** A player with no ADP is placed as this many players priced nearest him are (their middle ADP). */
const ADP_NEIGHBORS = 7;

const GENERATOR = generatorJson as unknown as { maxBehind: number };

// ── Depth ────────────────────────────────────────────────────

/** The market's value at the last pick of round STARTUP_DEPTH.round: the whole pool by the market's value, taken rows
 *  included, so it doesn't move as the draft goes. 0 when the pool isn't that deep (then nothing is counted down). */
export function depthFloor(rows: readonly Pick<StartupPoolRow, "market">[], teams: number): number {
  const at = Math.round(STARTUP_DEPTH.round * teams);
  if (!(at >= 1)) return 0;
  const sorted = rows.map((r) => r.market).filter((v) => v > 0).sort((a, b) => b - a);
  return sorted.length >= at ? sorted[at - 1] : 0;
}

/** What a value is worth in a startup: itself at `floor` and over, v0 × (v ÷ v0)^(1 + power) under it. */
export function depthValue(value: number, floor: number, power: number = STARTUP_DEPTH.power): number {
  if (!(value > 0)) return 0;
  if (!(floor > 0) || value >= floor) return value;
  return floor * Math.pow(value / floor, 1 + power);
}

// ── Where the room usually takes each row ────────────────────

const proxyOf = (r: Pick<StartupPoolRow, "market" | "blend">): number => (r.market > 0 ? r.market : r.blend);

const medianOf = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/**
 * The pick of this startup at which rooms usually take each row of the pool (1 = first), taken rows included: the
 * room's board. Players: Sleeper's ADP order mixed with the market's order (`adpShare` of the ADP's place and the rest
 * of the market's, in logs of the place: S9 measured on the user's startups of 2024 and 2025 held after the NFL draft
 * that the mix is nearer where rooms take players than either alone, 1.10 picks ÷ √pick against 1.16 for the ADP and
 * 1.35 for a value site). A player with no ADP is placed as the ADP_NEIGHBORS players priced nearest him are; with no
 * ADP at all it is the market's order. Kicker picks: where the user's past kicker startups took that kicker
 * (`kickerRoomOf`), else where the pick's price puts it among the players; the players fill the picks between.
 *
 * `board` "market" (the ADP switched off, the user 12/12): Sleeper's ADP is not read at all. The players are in the
 * market's order, receivers and tight ends moved to where his past rooms took players a value site has there
 * (startupMarketBoard.ts marketBoardOrder).
 */
export function roomOrder(
  rows: readonly StartupPoolRow[], kickerRoomOf?: ((n: number) => Pick<KickerRoom, "pickNo"> | null) | null,
  adpShare: number = STARTUP_ROOM_MODEL.adpShare, board: RoomBoard = "adp",
): Map<string, number> {
  const players = rows.filter((r) => r.kind !== "pick");
  const picks = rows.filter((r) => r.kind === "pick" && r.pick).sort((a, b) => a.pick!.n - b.pick!.n);
  const known = players.filter((r) => r.adp != null && proxyOf(r) > 0).map((r) => ({ v: proxyOf(r), adp: r.adp! })).sort((a, b) => a.v - b.v);
  const estimate = (v: number): number => {
    let lo = 0, hi = known.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (known[mid].v < v) lo = mid + 1; else hi = mid; }
    let a = lo - 1, b = lo;
    const near: number[] = [];
    while (near.length < ADP_NEIGHBORS && (a >= 0 || b < known.length)) {
      const left = a >= 0 ? v - known[a].v : Infinity, right = b < known.length ? known[b].v - v : Infinity;
      if (left <= right) near.push(known[a--].adp); else near.push(known[b++].adp);
    }
    return medianOf(near);
  };
  const share = Math.min(1, Math.max(0, adpShare));
  const off = board === "market";
  const read = players.map((r) => {
    const v = proxyOf(r);
    return { r, v, at: off ? null : r.adp ?? (known.length > 0 && v > 0 ? estimate(v) : null), score: Infinity };
  });
  const tie = (x: (typeof read)[number], y: (typeof read)[number]) => y.v - x.v || x.r.rank - y.r.rank || x.r.key.localeCompare(y.r.key);
  // Each side's place, then the mix of the two in logs (a player one side doesn't have is read on the other).
  const adpPlace = new Map([...read].filter((x) => x.at != null).sort((x, y) => x.at! - y.at! || tie(x, y)).map((x, i) => [x.r.key, i + 1]));
  const marketPlace = new Map([...read].filter((x) => x.v > 0).sort(tie).map((x, i) => [x.r.key, i + 1]));
  for (const x of read) {
    const a = adpPlace.get(x.r.key), m = marketPlace.get(x.r.key);
    x.score = a != null && m != null ? share * Math.log(a) + (1 - share) * Math.log(m) : a != null ? Math.log(a) : m != null ? Math.log(m) : Infinity;
  }
  let placed = read.sort((x, y) => x.score - y.score || (x.at ?? Infinity) - (y.at ?? Infinity) || tie(x, y));
  if (off) {
    // The market's order, moved by position; a row the market can't place (worth nothing on both sides) stays last.
    const priced = placed.filter((x) => marketPlace.has(x.r.key));
    const byKey = new Map(priced.map((x) => [x.r.key, x]));
    const moved = marketBoardOrder(priced.map((x) => ({ key: x.r.key, pos: x.r.pos, place: marketPlace.get(x.r.key)! })));
    placed = [...moved.map((key) => byKey.get(key)!), ...placed.filter((x) => !marketPlace.has(x.r.key))];
  }

  const out = new Map<string, number>();
  const kickerAt = new Set<number>();
  let last = 0;
  for (const p of picks) {
    const usual = kickerRoomOf?.(p.pick!.n)?.pickNo ?? null;
    const byValue = 1 + placed.filter((x) => x.v > proxyOf(p)).length + kickerAt.size;
    const at = Math.max(last + 1, Math.round(usual ?? byValue));
    kickerAt.add(at);
    out.set(p.key, at);
    last = at;
  }
  let pos = 0;
  for (const x of placed) {
    do pos++; while (kickerAt.has(pos));
    out.set(x.r.key, pos);
  }
  return out;
}

const log1pexp = (a: number): number => (a > 30 ? a : Math.log1p(Math.exp(a)));

/** The log of the chance a row usually taken at pick `usual` has not gone before pick-time `t`. */
const logStill = (usual: number, t: number, spread: number): number =>
  -log1pexp((t - usual) / (spread * Math.sqrt(Math.max(1, usual)) * LOGISTIC_SCALE));

/** The chance a row usually taken at pick `usual` is still there at pick `pickNo`, in a room that hasn't started. */
export function stillThere(usual: number, pickNo: number, spread: number = ROOM_SPREAD): number {
  return Math.exp(logStill(usual, pickNo - 0.5, spread));
}

// ── The chart ────────────────────────────────────────────────

export interface LikelyTake {
  key: string;
  name: string;
  pos: string;
  /** The chance he is the one taken there. */
  chance: number;
}

export interface StartupChartPick {
  pickNo: number;
  round: number;
  /** "2.05": round and place in the round. */
  slot: string;
  /** Who holds it now and whose it was (null: the order doesn't say). */
  holder: number | null;
  original: number | null;
  traded: boolean;
  mine: boolean;
  /** What the user is likely to take there, in startup value: for a pick he holds, after his earlier picks have taken
   *  theirs; for any other, if it were his. */
  yours: number;
  /** The room's price: the best still there on the market's values when this pick comes, were the room to draft by
   *  them. */
  market: number;
  /** The same on the user's board: the least the pick is worth to him. */
  board: number;
  /** yours − market. */
  gap: number;
  /** Who it most likely takes, likeliest first. */
  likely: LikelyTake[];
}

export interface StartupTradePiece {
  /** What it is worth on the user's side and on the market, already in startup value (playerValue for a player; a
   *  rookie pick's own value). */
  yours: number;
  market: number;
}

export type StartupTradeFrom = "me" | "them";
export type StartupVerdict = "send" | "lowball" | "behind" | "accept" | "counter" | "decline";

export interface StartupTradeInput {
  /** Startup pick numbers the user gives and gets. */
  give: readonly number[];
  get: readonly number[];
  /** Anything else on each side (players, rookie picks). */
  giveOther?: readonly StartupTradePiece[];
  getOther?: readonly StartupTradePiece[];
  from: StartupTradeFrom;
}

export interface StartupTradePick {
  pickNo: number;
  slot: string;
  yours: number;
  market: number;
  likely: LikelyTake[];
}

export interface StartupTradeRead {
  from: StartupTradeFrom;
  kind: StartupVerdict;
  headline: string;
  summary: string;
  /** The startup picks on each side as the trade values them: a pick the user gives, as his draft stands; one he
   *  gets, in the draft he would have after the trade. */
  gives: StartupTradePick[];
  gets: StartupTradePick[];
  /** The user's side on his board: each package (best piece in full, each smaller one for less), what his other picks
   *  gain or lose because who falls to them changes, and (gets − gives + shift) ÷ the bigger package. */
  yours: { gives: number; gets: number; sumGives: number; sumGets: number; shift: number; edge: number };
  /** The other owner's side on the market: what he gives and gets, and his edge (minus: he comes out behind). */
  market: { gives: number; gets: number; sumGives: number; sumGets: number; edge: number; evenUp: number; behind: "user" | "them" | null };
  /** The line past which he is giving up too much to say yes (the Finder's lowball line). */
  maxBehind: number;
  k: number;
}

export interface StartupPickModelInput {
  /** The pool (startupPool.ts), taken rows marked. */
  rows: readonly StartupPoolRow[];
  teams: number;
  /** Every pick of the startup in order with who holds it (myDrafts.ts draftPickOrder). */
  order: readonly Pick<DraftSlotPick, "pickNo" | "round" | "slot" | "ownerRosterId" | "originalRosterId">[];
  /** The pick numbers already made. */
  made: ReadonlySet<number>;
  myRosterIds: ReadonlySet<number>;
  /** Where rooms usually take kicker n (startupLive.ts kickerRoom). */
  kickerRoomOf?: ((n: number) => Pick<KickerRoom, "pickNo"> | null) | null;
  /** The board the room is read on (default: Sleeper's ADP with the market). Sets the order and the spread. */
  board?: RoomBoard;
  spread?: number;
  k?: number;
  maxBehind?: number;
}

export interface StartupPickModel {
  /** Every pick still to make, in order. */
  picks: StartupChartPick[];
  /** The value under which depth counts for less (depthFloor). */
  floor: number;
  /** A player's value in startup value. */
  playerValue: (value: number) => number;
  /** One trade of startup picks (and anything else, valued by the caller). */
  trade: (input: StartupTradeInput) => StartupTradeRead;
}

interface Row {
  key: string;
  name: string;
  pos: string;
  isPick: boolean;
  /** A kicker pick: which kicker (0 for a player). */
  n: number;
  /** Where rooms usually take him. */
  usual: number;
  /** Startup value on the user's side and the market's. */
  yours: number;
  market: number;
}

interface Take { value: number; likely: LikelyTake[] }

const pct = (x: number): string => `${Math.round(Math.abs(x) * 100)}%`;
const num = (x: number): string => Math.round(x).toLocaleString("en-US");

/**
 * The best of a list still there at each step when it is drafted in `value`'s order: players best first, and of the
 * kicker picks only the next one at a time. Returns each step's value.
 */
function drawDown(players: readonly Row[], chain: readonly Row[], value: (r: Row) => number, steps: number): number[] {
  const sorted = [...players].sort((a, b) => value(b) - value(a));
  const out: number[] = [];
  let p = 0, c = 0;
  while (out.length < steps && (p < sorted.length || c < chain.length)) {
    const pv = p < sorted.length ? value(sorted[p]) : -1, cv = c < chain.length ? value(chain[c]) : -1;
    if (cv >= pv) { out.push(cv); c++; } else { out.push(pv); p++; }
  }
  // Monotone: a later pick is never worth more than an earlier one (the chain can hold a dearer pick behind a cheaper).
  for (let i = out.length - 2; i >= 0; i--) if (out[i] < out[i + 1]) out[i] = out[i + 1];
  while (out.length < steps) out.push(0);
  return out;
}

/** What every startup pick still to make is worth, and the read of a trade of them. */
export function startupPickModel(input: StartupPickModelInput): StartupPickModel {
  const spread = input.spread ?? roomSpread(input.board);
  const k = input.k ?? VALUE_ENGINE_MODEL.packageK;
  const maxBehind = input.maxBehind ?? GENERATOR.maxBehind;
  const floor = depthFloor(input.rows, input.teams);
  const playerValue = (value: number) => depthValue(value, floor);
  const usualOf = roomOrder(input.rows, input.kickerRoomOf, undefined, input.board ?? "adp");

  // What is still there, in the board's order (the pool's: best blend first).
  const left: Row[] = input.rows.filter((r) => !r.taken).sort((a, b) => a.rank - b.rank).map((r) => {
    const isPick = r.kind === "pick";
    return {
      key: r.key, name: r.name, pos: r.pos, isPick, n: r.pick?.n ?? 0, usual: usualOf.get(r.key) ?? input.rows.length,
      yours: isPick ? r.blend : playerValue(r.blend), market: isPick ? r.market : playerValue(r.market),
    };
  });
  // The kicker picks in the order they can be had (kicker 3 before kicker 4, whatever their values).
  const chainIdx = left.map((r, i) => (r.isPick ? i : -1)).filter((i) => i >= 0).sort((a, b) => left[a].n - left[b].n);
  const playerIdx = left.map((r, i) => (r.isPick ? -1 : i)).filter((i) => i >= 0);

  const remaining = input.order.filter((o) => !input.made.has(o.pickNo)).sort((a, b) => a.pickNo - b.pickNo);
  const t0 = (remaining[0]?.pickNo ?? 1) - 0.5;
  const base = left.map((r) => logStill(r.usual, t0, spread));

  /** The chance each row is there for the taking at pick-time t, given it is there now: a player, that he hasn't gone;
   *  a kicker pick, that it is the next one (every kicker before it gone, its own not). And how many have gone. */
  const state = (t: number, into: Float64Array): number => {
    let gone = 0;
    for (const i of playerIdx) {
      const s = Math.min(1, Math.exp(logStill(left[i].usual, t, spread) - base[i]));
      into[i] = s;
      gone += 1 - s;
    }
    let before = 1;
    for (const i of chainIdx) {
      // A kicker can't go before the one ahead of it.
      const goneHere = Math.min(before, 1 - Math.min(1, Math.exp(logStill(left[i].usual, t, spread) - base[i])));
      into[i] = before - goneHere;
      gone += goneHere;
      before = goneHere;
    }
    return gone;
  };

  // The room's clock: the pick-time by which the room has taken n of what is left, so "who has gone" always adds up
  // to the picks made, whatever the ADP list covers. Read off a grid one pick apart.
  const lastPick = remaining.length ? remaining[remaining.length - 1].pickNo : 0;
  const gridEnd = Math.max(t0 + 2, lastPick + 4 * spread * Math.sqrt(Math.max(1, lastPick)) + 40);
  const grid: number[] = [];
  const scratch = new Float64Array(left.length);
  for (let t = t0; t <= gridEnd; t += 1) grid.push(state(t, scratch));
  const timeFor = (roomPicks: number): number => {
    if (roomPicks <= 0) return t0;
    let lo = 0, hi = grid.length - 1;
    if (grid[hi] <= roomPicks) return t0 + hi;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (grid[mid] <= roomPicks) lo = mid; else hi = mid; }
    const span = grid[hi] - grid[lo];
    return t0 + lo + (span > 0 ? (roomPicks - grid[lo]) / span : 0);
  };

  /** What each pick still to make takes, when the user holds `mine`. */
  const takes = (mine: ReadonlySet<number>): Map<number, Take> => {
    const out = new Map<number, Take>();
    const there = new Float64Array(left.length);
    const mineTook = new Float64Array(left.length);
    const chance = new Float64Array(left.length);
    let roomPicks = 0;
    for (const o of remaining) {
      state(timeFor(roomPicks), there);
      let noPlayerAbove = 1, pickAbove = 0, value = 0;
      chance.fill(0);
      for (let i = 0; i < left.length; i++) {
        const open = noPlayerAbove * (1 - pickAbove);
        if (open < 1e-7 && noPlayerAbove < 1e-7) break;
        const a = there[i] * (1 - mineTook[i]);
        if (a <= 0) continue;
        // Only one kicker pick can be the next one, so a pick's chance needs no pick above it ruled out again.
        const p = left[i].isPick ? a * noPlayerAbove : a * open;
        chance[i] = p;
        value += p * left[i].yours;
        if (left[i].isPick) pickAbove = Math.min(1, pickAbove + a); else noPlayerAbove *= 1 - a;
      }
      const likely: LikelyTake[] = [];
      for (let n = 0; n < LIKELY_SHOWN; n++) {
        let best = -1;
        for (let i = 0; i < left.length; i++) if (chance[i] > 0.005 && (best < 0 || chance[i] > chance[best]) && !likely.some((l) => l.key === left[i].key)) best = i;
        if (best < 0) break;
        likely.push({ key: left[best].key, name: left[best].name, pos: left[best].pos, chance: chance[best] });
      }
      out.set(o.pickNo, { value, likely });
      if (mine.has(o.pickNo)) for (let i = 0; i < left.length; i++) { if (chance[i] > 0) mineTook[i] = Math.min(1, mineTook[i] + chance[i]); }
      else roomPicks++;
    }
    return out;
  };

  const players = playerIdx.map((i) => left[i]), chain = chainIdx.map((i) => left[i]);
  const marketAt = drawDown(players, chain, (r) => r.market, remaining.length);
  const boardAt = drawDown(players, chain, (r) => r.yours, remaining.length);
  const stepOf = new Map(remaining.map((o, i) => [o.pickNo, i]));

  const isMine = (o: { ownerRosterId: number | null }) => o.ownerRosterId != null && input.myRosterIds.has(o.ownerRosterId);
  const mineNow = new Set(remaining.filter(isMine).map((o) => o.pickNo));
  const now = takes(mineNow);
  const picks: StartupChartPick[] = remaining.map((o, i) => {
    const take = now.get(o.pickNo)!;
    const yours = Math.round(take.value), market = Math.round(marketAt[i]);
    return {
      pickNo: o.pickNo, round: o.round, slot: o.slot, holder: o.ownerRosterId, original: o.originalRosterId,
      traded: o.ownerRosterId != null && o.originalRosterId != null && o.ownerRosterId !== o.originalRosterId,
      mine: mineNow.has(o.pickNo), yours, market, board: Math.round(boardAt[i]), gap: yours - market, likely: take.likely,
    };
  });
  const slotOf = new Map(remaining.map((o) => [o.pickNo, o.slot]));

  const trade = (t: StartupTradeInput): StartupTradeRead => {
    const give = [...new Set(t.give)].filter((n) => stepOf.has(n)), get = [...new Set(t.get)].filter((n) => stepOf.has(n) && !give.includes(n));
    const after = new Set(mineNow);
    for (const n of give) after.delete(n);
    for (const n of get) after.add(n);
    // A pick the user gives is read in his draft as it stands (he may be handing over one he doesn't hold yet: then
    // "if it were yours" as it stands); one he gets, in the draft he would have.
    const then = takes(after);
    const piece = (n: number, from: Map<number, Take>): StartupTradePick => ({
      pickNo: n, slot: slotOf.get(n) ?? String(n), yours: from.get(n)?.value ?? 0, market: marketAt[stepOf.get(n)!] ?? 0, likely: from.get(n)?.likely ?? [],
    });
    const gives = give.map((n) => piece(n, now)).sort((a, b) => a.pickNo - b.pickNo);
    const gets = get.map((n) => piece(n, then)).sort((a, b) => a.pickNo - b.pickNo);
    let shift = 0;
    for (const n of mineNow) if (after.has(n)) shift += (then.get(n)?.value ?? 0) - (now.get(n)?.value ?? 0);

    const yoursGives = [...gives.map((p) => p.yours), ...(t.giveOther ?? []).map((p) => p.yours)];
    const yoursGets = [...gets.map((p) => p.yours), ...(t.getOther ?? []).map((p) => p.yours)];
    const mine = { gives: packageValue(yoursGives, k), gets: packageValue(yoursGets, k) };
    const big = Math.max(mine.gives, mine.gets);
    const edge = big > 0 ? (mine.gets - mine.gives + shift) / big : 0;
    // The other owner: he gives what the user gets.
    const his = marketRead(
      [...gets.map((p) => p.market), ...(t.getOther ?? []).map((p) => p.market)],
      [...gives.map((p) => p.market), ...(t.giveOther ?? []).map((p) => p.market)], k);

    const yoursLine = `On your board you come out ${edge >= 0 ? "ahead" : "behind"} by ${pct(edge)}: you give ${num(mine.gives)} and get ${num(mine.gets)}${Math.abs(shift) >= 1 ? `, and your other picks ${shift >= 0 ? "gain" : "lose"} ${num(Math.abs(shift))} as who falls to them changes` : ""}.`;
    const hisLine = Math.abs(his.edge) < 0.005
      ? "On the market the two sides are even."
      : `On the market he comes out ${his.edge >= 0 ? "ahead" : "behind"} by ${pct(his.edge)} (he gives ${num(his.gives)} and gets ${num(his.gets)}).`;
    let kind: StartupVerdict, headline: string, summary: string;
    if (t.from === "me") {
      if (his.edge < -maxBehind) {
        kind = "lowball"; headline = "Reads as a lowball";
        summary = `${hisLine} Past ${pct(maxBehind)} the other owner is giving up too much to say yes${his.evenUp > 0 ? `; a piece worth about ${num(his.evenUp)} on the market, added to your side, would make it even` : ""}. ${yoursLine}`;
      } else if (edge < 0) {
        kind = "behind"; headline = "You'd come out behind";
        summary = `${yoursLine} ${hisLine}`;
      } else {
        kind = "send"; headline = "Worth sending";
        summary = `${yoursLine} ${hisLine}`;
      }
    } else if (edge >= 0) {
      kind = "accept"; headline = "Accept";
      summary = `${yoursLine} ${hisLine}`;
    } else if (edge >= -maxBehind) {
      kind = "counter"; headline = "Counter";
      summary = `${yoursLine} It is close: ask for a little more. ${hisLine}`;
    } else {
      kind = "decline"; headline = "Decline";
      summary = `${yoursLine} ${hisLine}`;
    }
    return {
      from: t.from, kind, headline, summary, gives, gets,
      yours: {
        gives: mine.gives, gets: mine.gets, sumGives: yoursGives.reduce((s, v) => s + Math.max(0, v), 0),
        sumGets: yoursGets.reduce((s, v) => s + Math.max(0, v), 0), shift, edge,
      },
      market: {
        gives: his.gives, gets: his.gets, sumGives: his.sumGives, sumGets: his.sumGets, edge: his.edge, evenUp: his.evenUp,
        // marketRead's "gets" is what he gets: behind there, he needs more from the user.
        behind: his.behind == null ? null : his.behind === "gets" ? "them" : "user",
      },
      maxBehind, k,
    };
  };

  return { picks, floor, playerValue, trade };
}

/** A startup's picks in plain order with nobody holding them: the chart of a league whose startup has no order yet
 *  (or no draft at all). */
export function plainPickOrder(teams: number, rounds: number): Pick<DraftSlotPick, "pickNo" | "round" | "slot" | "ownerRosterId" | "originalRosterId">[] {
  const out: Pick<DraftSlotPick, "pickNo" | "round" | "slot" | "ownerRosterId" | "originalRosterId">[] = [];
  for (let round = 1; round <= rounds; round++) {
    for (let inRound = 1; inRound <= teams; inRound++) {
      out.push({ pickNo: (round - 1) * teams + inRound, round, slot: `${round}.${String(inRound).padStart(2, "0")}`, ownerRosterId: null, originalRosterId: null });
    }
  }
  return out;
}
