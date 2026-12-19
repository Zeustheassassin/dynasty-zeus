// ============================================================
// How a trade turned out (Grades v2, stage R7 of the 2026-12-02 site revamp
// plan). Pure.
// ============================================================
// The user (T-14): "maybe after 30 days put a grade on the trades"; and (G-9)
// an owner's "how good" read should come from "trade results over time".
//
// A completed trade is graded once it is 30 days old, at TODAY's values: what
// each side got against what it gave, each as a package ((Σ vᵏ)^(1/k), the
// value engine's k, so the side that got the one best player isn't marked down
// for getting fewer pieces). The edge is (got − gave) ÷ the bigger of the two.
//
//   A  ahead by 28%+     B  ahead by 9%+     C  about even
//   D  behind by 9%+     F  behind by 28%+
// (the cutlines split the 678 gradeable trades in the user's leagues into
// fifths: scripts/model/fit-grades.ts)
//
// A pick whose draft is over counts as the player taken with it, at his value
// today (2026-12-19, the user: "the grade would be Chubbas value vs Skyler
// Bell's current value"; ./pickSelections.ts says how the pick is found and
// why it is the player whoever made the selection). A pick still to be used
// is priced as a pick; a used pick whose draft isn't on hand is priced as the
// same round of the next class at its slot's third of the round, as every used
// pick was until then. Two-team trades only; a trade where neither side holds
// 500 of value today is left ungraded.
//
// WHICH TRADES (2026-12-19, the user: "go back either 6 months OR to the first
// day of the league year ... whichever is greater"): ownerBook.ts grades the
// trades made since the day this season's league was made (its rollover from
// last season's) or in the last six months, whichever reaches further back.
// It was the grade's two years until then.
//
// A RECORD, NOT A RATING: measured 2026-12-03, an owner's results in the first
// half of his trades told nothing about the second half (r = 0.03 over 60
// owners with 6+ graded trades; 0.16 odd against even). It is shown apart from
// the grade and never scored into it.
// ============================================================
import { packageValue } from "../valueEngine/packageValue";
import { VALUE_ENGINE_MODEL } from "../valueEngine/model";
import { GRADE_MODEL, letterOf, type Grade } from "./grades";

const DAY = 86_400_000;
/** Neither side worth this today = nothing to grade. */
export const MIN_GRADED_VALUE = 500;

export interface ResultPick { season: string; round: number; roster_id: number; owner_id: number; previous_owner_id: number; slot?: string | null }
export interface ResultTrade {
  leagueId: string;
  at: number;
  rosters: readonly number[];
  adds: Readonly<Record<string, number>>;
  picks: readonly ResultPick[];
}

export interface TradeResult {
  leagueId: string;
  at: number;
  /** By roster id: (got − gave) ÷ the bigger package, and its letter. */
  sides: Map<number, { edge: number; grade: Grade; got: number; gave: number }>;
}

export interface TradeResultInput {
  now: number;
  playerValue: (playerId: string) => number;
  /** A pick's value today (0 = unknown). */
  pickValue: (pick: ResultPick, leagueId: string) => number;
  /** The player taken with a pick whose draft is over (null = still a pick, or its draft isn't on hand): the pick
   *  then counts as him, at `playerValue`. */
  pickPlayer?: (pick: ResultPick, leagueId: string) => string | null;
}

/** The trade's result, or null when it is too new, not a two-team trade, or too small to grade. */
export function tradeResult(trade: ResultTrade, input: TradeResultInput): TradeResult | null {
  const m = GRADE_MODEL.tradeResult;
  if (input.now - trade.at < m.minDays * DAY || trade.rosters.length !== 2) return null;
  const [a, b] = trade.rosters.map(Number);
  const got = new Map<number, number[]>([[a, []], [b, []]]);
  for (const [pid, to] of Object.entries(trade.adds)) got.get(Number(to))?.push(input.playerValue(pid));
  for (const p of trade.picks) {
    const taken = input.pickPlayer?.(p, trade.leagueId) ?? null;
    got.get(Number(p.owner_id))?.push(taken != null ? input.playerValue(taken) : input.pickValue(p, trade.leagueId));
  }
  const k = VALUE_ENGINE_MODEL.packageK;
  const va = packageValue(got.get(a) ?? [], k), vb = packageValue(got.get(b) ?? [], k);
  const big = Math.max(va, vb);
  if (big < MIN_GRADED_VALUE) return null;
  const side = (mine: number, theirs: number) => {
    const edge = (mine - theirs) / big;
    return { edge, grade: letterOf(edge, m.cuts), got: mine, gave: theirs };
  };
  return { leagueId: trade.leagueId, at: trade.at, sides: new Map([[a, side(va, vb)], [b, side(vb, va)]]) };
}

export interface ResultsRecord {
  graded: number;
  /** A or B. */
  ahead: number;
  /** C. */
  even: number;
  /** D or F. */
  behind: number;
  /** Mean edge: every trade counts the same. */
  edge: number | null;
  /** Everything got and everything given over the graded trades, each trade's side as its package value. */
  got: number;
  gave: number;
  /** Newest first. */
  trades: Array<{ leagueId: string; at: number; edge: number; grade: Grade; otherRosterId: number }>;
}

export const emptyResults = (): ResultsRecord => ({ graded: 0, ahead: 0, even: 0, behind: 0, edge: null, got: 0, gave: 0, trades: [] });

/**
 * The value won or lost over all the graded trades together (2026-12-19; the user: "the total value win or loss of
 * those trades combined"): (everything got − everything given) ÷ the bigger of the two, one trade's edge read over
 * the whole record. A big trade counts for more than a small one, which the mean edge does not do (a 5th-round pick
 * swapped for nothing is "lost by 100%" and moved a mean as far as a blockbuster did). Null with nothing graded.
 */
export function netEdge(r: Pick<ResultsRecord, "graded" | "got" | "gave">): number | null {
  const big = Math.max(r.got, r.gave);
  return r.graded > 0 && big > 0 ? (r.got - r.gave) / big : null;
}

export function addResult(into: ResultsRecord, result: TradeResult, rosterId: number): void {
  const side = result.sides.get(rosterId);
  if (!side) return;
  const other = [...result.sides.keys()].find((r) => r !== rosterId) ?? rosterId;
  into.edge = ((into.edge ?? 0) * into.graded + side.edge) / (into.graded + 1);
  into.graded++;
  into.got += side.got; into.gave += side.gave;
  if (side.grade === "A" || side.grade === "B") into.ahead++;
  else if (side.grade === "C") into.even++;
  else into.behind++;
  into.trades.push({ leagueId: result.leagueId, at: result.at, edge: side.edge, grade: side.grade, otherRosterId: other });
}

export function mergeResults(records: readonly ResultsRecord[]): ResultsRecord {
  const out = emptyResults();
  let edgeSum = 0;
  for (const r of records) {
    out.graded += r.graded; out.ahead += r.ahead; out.even += r.even; out.behind += r.behind;
    out.got += r.got; out.gave += r.gave;
    edgeSum += (r.edge ?? 0) * r.graded;
    out.trades.push(...r.trades);
  }
  out.edge = out.graded ? edgeSum / out.graded : null;
  out.trades.sort((x, y) => y.at - x.at);
  return out;
}
