// ============================================================
// A league's trade record, every owner in one table (2026-12-19). Pure.
// ============================================================
// The user: "Can we have a list of all 12 owners with the W/T/L right next to
// them and maybe a +5% or -8% or whatever the total value win or loss of those
// trades combined was. So I can show people hey this is the entire league at
// trading in one snapshot." And: "is it only the last 6 months? Should
// probably be a date window at the top like all trades between x and y".
//
// The owner book already grades every two-team trade in the league
// (tradeResults.ts: 30+ days old, at today's values in the league it was made
// in). This reads every team's record back out, the user's own included:
//
//   W / T / L   ahead (A or B) / about even (C) / behind (D or F)
//   value       everything got against everything given over all of the
//               team's graded trades together (tradeResults.ts netEdge)
//
// THE DATES: a trade is graded when it was made in the league year or the
// last six months, whichever reaches further back (ownerBook.ts resultsFrom:
// the day this season's league was made, never before the trades on record
// or the league's startup draft), and is 30 days old. `gradedWindow` is those
// two dates, the ones the screens print. Later the same day the user asked
// for this window in place of the grade's two years, which the table first
// went by: "go back either 6 months OR to the first day of the league year
// ... whichever is greater".
//
// Like any owner's: a record, not a rating.
// ============================================================
import type { OwnerBook } from "./ownerBook";
import { GRADE_MODEL } from "./grades";
import { netEdge, type ResultsRecord } from "./tradeResults";

const DAY = 86_400_000;

export interface GradedWindow {
  /** The first day a graded trade can have been made. */
  from: number;
  /** The last: 30 days before the book's clock. */
  through: number;
}

/** The dates a graded trade was made between: one league's, or every league's (`leagueId` null). Null when the
 *  record is too short to hold a trade old enough to grade. */
export function gradedWindow(book: OwnerBook, leagueId: string | null): GradedWindow | null {
  const through = book.now - GRADE_MODEL.tradeResult.minDays * DAY;
  let from: number | null = null;
  if (leagueId) from = book.league(leagueId)?.resultsFrom ?? null;
  else {
    // Every league: the user's own leagues (a book with none of theirs: all of them), from the one that reaches furthest.
    const mine = book.teams().filter((t) => t.mine);
    for (const leagueIdOf of new Set((mine.length ? mine : book.teams()).map((t) => t.leagueId))) {
      const start = book.league(leagueIdOf)?.resultsFrom;
      if (start != null) from = from == null ? start : Math.min(from, start);
    }
  }
  return from != null && from < through ? { from, through } : null;
}

const day = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/** "Dec 19, 2024 and Nov 19, 2026": the two dates as the screens print them after "between". */
export const windowDates = (w: GradedWindow): string => `${day(w.from)} and ${day(w.through)}`;

export interface LeagueTradeRow {
  rosterId: number;
  name: string;
  mine: boolean;
  results: ResultsRecord;
  /** The value won or lost over all the graded trades together; null with nothing graded. */
  net: number | null;
}

export interface LeagueTradeTable {
  leagueId: string;
  /** Every team: most value won first, then the teams with nothing graded, by name. */
  rows: LeagueTradeRow[];
  /** Graded trades in the league (each has two sides). */
  trades: number;
  window: GradedWindow | null;
}

/** Every team's trade record in one league, or null when the book has no team there. */
export function leagueTradeTable(book: OwnerBook, leagueId: string): LeagueTradeTable | null {
  const teams = book.teams().filter((t) => t.leagueId === leagueId);
  if (!teams.length) return null;
  const rows: LeagueTradeRow[] = teams.map((t) => ({ rosterId: t.rosterId, name: t.name, mine: t.mine, results: t.results, net: netEdge(t.results) }));
  rows.sort((a, b) => Number(b.net != null) - Number(a.net != null)
    || (b.net ?? 0) - (a.net ?? 0)
    || b.results.ahead - a.results.ahead
    || a.results.behind - b.results.behind
    || a.name.localeCompare(b.name));
  return { leagueId, rows, trades: rows.reduce((s, r) => s + r.results.graded, 0) / 2, window: gradedWindow(book, leagueId) };
}

/** "5–1–2": won, tied, lost. */
export const recordText = (r: Pick<ResultsRecord, "ahead" | "even" | "behind">): string => `${r.ahead}–${r.even}–${r.behind}`;
