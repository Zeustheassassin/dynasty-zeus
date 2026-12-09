// ============================================================
// The user's own trade record (2026-12-08). Pure.
// ============================================================
// The user: "i can see how many other owners in a league won tied or lost but
// idk where to fine my own stats for specific leagues and overall". The owner
// book already grades the user's trades with everyone else's (tradeResults.ts:
// a two-team trade 30+ days old, at today's values in the league it was made
// in); the Owners list leaves the user's own team out. This reads it back out
// of the book: one record per league, and all of them together.
//
// The same caution as for any owner: a record, not a rating (an owner's early
// results have not told how the later ones turn out).
// ============================================================
import type { OwnerBook } from "./ownerBook";
import { GRADE_MODEL } from "./grades";
import { mergeResults, type ResultsRecord } from "./tradeResults";

export interface MyLeagueRecord {
  leagueId: string;
  name: string;
  rosterId: number;
  results: ResultsRecord;
}

export interface MyTradeRecord {
  /** Every league together, its trades newest first. */
  overall: ResultsRecord;
  /** The user's leagues: most graded trades first, then by name. */
  leagues: MyLeagueRecord[];
  /** The first trade the book has read: nothing before it is counted. */
  from: number | null;
}

/** The user's record in every league the book holds, or null when the book has no team of the user's. */
export function myTradeRecord(book: OwnerBook, leagueName: (leagueId: string) => string | null | undefined): MyTradeRecord | null {
  const mine = book.teams().filter((t) => t.mine);
  if (!mine.length) return null;
  const leagues = mine
    .map((t) => ({ leagueId: t.leagueId, name: leagueName(t.leagueId) || "League", rosterId: t.rosterId, results: t.results }))
    .sort((a, b) => b.results.graded - a.results.graded || a.name.localeCompare(b.name));
  return { overall: mergeResults(mine.map((t) => t.results)), leagues, from: book.dataFrom };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** How a set of trades turned out, in one line (the Owners list's line for an owner, and the user's own). */
export function resultsText(r: ResultsRecord): string {
  if (!r.graded) return `No trades ${GRADE_MODEL.tradeResult.minDays}+ days old to grade yet`;
  return `Ahead in ${r.ahead}, even in ${r.even}, behind in ${r.behind} of ${plural(r.graded, "trade")} ${GRADE_MODEL.tradeResult.minDays}+ days old`;
}

/** The mean edge as a signed percent ("+6%"), or null with nothing graded. */
export function edgeText(r: Pick<ResultsRecord, "edge" | "graded">): string | null {
  if (!r.graded || r.edge == null) return null;
  const pct = Math.round(r.edge * 100);
  return `${pct > 0 ? "+" : pct < 0 ? "−" : ""}${Math.abs(pct)}%`;
}

/** Each league's own values for the book (ownerBook.ts `leagueValues`): the league on screen reads the screen's own
 *  map, every other league its map from `valuesByLeague`. One function, so the League page's book and the Trade
 *  Hub's grade a trade on the same numbers. */
export function ownerBookLeagueValues(
  valuesByLeague: Readonly<Record<string, { dynasty: Readonly<Record<string, number>> }>>,
  leagueId: string | null | undefined,
  selectedValues: Readonly<Record<string, number>>,
): Record<string, Readonly<Record<string, number>>> {
  const out: Record<string, Readonly<Record<string, number>>> = {};
  for (const [id, v] of Object.entries(valuesByLeague)) if (Object.keys(v.dynasty).length > 0) out[id] = v.dynasty;
  if (leagueId && Object.keys(selectedValues).length > 0) out[leagueId] = selectedValues;
  return out;
}
