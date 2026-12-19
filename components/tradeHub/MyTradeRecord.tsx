"use client";
// ============================================================
// The user's own trade record (2026-12-08): how their trades turned out, in
// the league on screen and in every league. The user: "i can see how many
// other owners in a league won tied or lost but idk where to fine my own stats
// for specific leagues and overall".
//
// Two places show it, on the same numbers (lib/helpers/owners/myTradeRecord.ts):
//   - the League page's Owners section, above the other owners (the page's own
//     owner book): MyTradeRecordView
//   - Trade Hub → History, for the league pill or every league: MyTradeRecord,
//     which builds its own book (no per-player reads, so it is cheap).
// The grading is the owner book's (lib/helpers/owners/tradeResults.ts): a
// two-team trade 30+ days old, at today's values in the league it was made in.
//
// 2026-12-19: on one league, the whole league's record follows it (every owner's
// W–T–L and value won or lost: LeagueTradeRecord.tsx); the panel says the dates
// its trades were made between; and the percent on a record is the value won or
// lost over all of its trades together (netText), not the mean of the trades'
// edges, so the user's line and their row in the league's table are one number.
// ============================================================
import { useMemo, useState } from "react";
import Note from "../ui/Note";
import { usePlayers } from "../../lib/PlayersContext";
import { useValues } from "../../lib/ValuesContext";
import { useOwnerBook } from "../../hooks/useOwnerBook";
import { GRADE_MODEL } from "../../lib/helpers/owners/grades";
import type { OwnerBook } from "../../lib/helpers/owners/ownerBook";
import { edgeText, myTradeRecord, netText, ownerBookLeagueValues, resultsText, type MyTradeRecord as MyRecord } from "../../lib/helpers/owners/myTradeRecord";
import { leagueTradeTable, windowDates } from "../../lib/helpers/owners/leagueTradeTable";
import { netEdge } from "../../lib/helpers/owners/tradeResults";
import { LeagueTradeRecordView } from "./LeagueTradeRecord";
import type { ResultsRecord } from "../../lib/helpers/owners/tradeResults";
import type { LeagueOverviewEntry } from "../../lib/types";

const shortDate = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "2-digit" });
const pct = (x: number) => `${Math.round(x * 100)}%`;
/** Trades listed before the rest fold away. */
const LISTED = 6;
/** Leagues listed before "Show all". */
const LEAGUES_LISTED = 8;

const gradeTone = (grade: string) => (grade === "A" || grade === "B" ? "text-good" : grade === "C" ? "text-ink-2" : "text-bad");
const edgeTone = (edge: number | null) => (edge == null || Math.abs(edge) < GRADE_MODEL.tradeResult.cuts.b ? "text-ink-2" : edge > 0 ? "text-good" : "text-bad");

function HowGraded() {
  const { minDays, cuts } = GRADE_MODEL.tradeResult;
  return (
    <Note label="How a trade is graded" heading="How your trades turned out">
      {`A trade is graded once it is ${minDays} days old, at today's values in the league it was made in: what you got against what you gave, the best piece counting most. A = ahead by ${pct(cuts.a)} or more, B = ahead by ${pct(cuts.b)}, C = about even, D and F the same behind. Ahead = A or B, even = C, behind = D or F. A pick that has been used counts as the player taken with it, at his value today; a pick not used yet is priced as a pick.\nThe percent on a record is its value won or lost: everything you got against everything you gave over all of its graded trades together, as a share of the bigger side. A big trade counts for more than a small one.\nTwo-team trades made between the dates shown: back to the day a league rolled over into this season, or six months, whichever is longer (never before its startup draft or the first trade on record). It is a record, not a rating: so far an owner's early results have not told how their later trades turn out.`}
    </Note>
  );
}

function Line({ label, results }: { label: string; results: ResultsRecord }) {
  const net = netText(results);
  return (
    <p className="text-[13px] text-ink-2">
      <span className="font-semibold text-ink">{label}:</span> {resultsText(results)}
      {net && <>, <span className={`font-semibold tabular-nums ${edgeTone(netEdge(results))}`}>{net}</span> in value</>}.
    </p>
  );
}

/**
 * The record on screen. `leagueId` set: that league first (with its graded trades), then every league in one line.
 * Not set: every league together, then league by league.
 */
export function MyTradeRecordView({ record, leagueId, nameOfRoster, className = "" }: {
  record: MyRecord;
  leagueId: string | null;
  /** The other side of a trade, by league and roster. */
  nameOfRoster: (leagueId: string, rosterId: number) => string;
  className?: string;
}) {
  const here = leagueId ? record.leagues.find((l) => l.leagueId === leagueId) ?? null : null;
  const trades = (here ? here.results : record.overall).trades;
  const leagueNames = useMemo(() => new Map(record.leagues.map((l) => [l.leagueId, l.name])), [record.leagues]);
  const graded = record.leagues.filter((l) => l.results.graded > 0);
  const [allLeagues, setAllLeagues] = useState(false);
  const shownLeagues = allLeagues ? graded : graded.slice(0, LEAGUES_LISTED);
  // The dates the trades on screen were made between: this league's, or every league's.
  const span = here ? here.window : record.window;
  // On one league, the every-league line says where its own record starts when that is earlier than the league's.
  const since = here && record.window && (!here.window || here.window.from - record.window.from > 86_400_000) ? ` since ${shortDate(record.window.from)}` : "";
  const row = (t: ResultsRecord["trades"][number], i: number) => (
    <li key={`${t.leagueId}|${t.at}|${t.otherRosterId}|${i}`} className="flex items-baseline gap-2">
      <span className={`w-4 shrink-0 font-bold ${gradeTone(t.grade)}`}>{t.grade}</span>
      <span className="min-w-0 flex-1 truncate">
        with {nameOfRoster(t.leagueId, t.otherRosterId)}
        {!here && <span className="text-ink-3"> · {leagueNames.get(t.leagueId) ?? "League"}</span>}
      </span>
      <span className={`shrink-0 tabular-nums ${edgeTone(t.edge)}`}>{edgeText({ edge: t.edge, graded: 1 })}</span>
      <span className="shrink-0 tabular-nums text-ink-3">{shortDate(t.at)}</span>
    </li>
  );

  return (
    <section aria-label="Your trade record" className={`rounded-[14px] border border-line bg-card p-4 ${className}`}>
      <h3 className="flex items-center gap-1 text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3">Your trades<HowGraded /></h3>
      {span && (
        <p className="mt-1 text-[12px] text-ink-3">
          Two-team trades made between {windowDates(span)}{here ? " in this league" : ", every league"}, graded at today&apos;s values.
        </p>
      )}
      <div className="mt-2 space-y-1">
        {here && <Line label="This league" results={here.results} />}
        <Line label={`Every league${since}`} results={record.overall} />
      </div>

      {!here && graded.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full max-w-2xl text-left text-[13px] tabular-nums">
            <thead>
              <tr className="text-[12px] uppercase tracking-wide text-ink-3">
                <th scope="col" className="py-1 pr-3 font-semibold">League</th>
                <th scope="col" className="px-2 py-1 text-right font-semibold">Ahead</th>
                <th scope="col" className="px-2 py-1 text-right font-semibold">Even</th>
                <th scope="col" className="px-2 py-1 text-right font-semibold">Behind</th>
                <th scope="col" className="px-2 py-1 text-right font-semibold">Graded</th>
                <th scope="col" className="py-1 pl-2 text-right font-semibold">Value</th>
              </tr>
            </thead>
            <tbody>
              {shownLeagues.map((l) => (
                <tr key={l.leagueId} className="border-t border-line text-ink-2">
                  <th scope="row" className="max-w-[16rem] truncate py-1.5 pr-3 text-left font-medium text-ink">{l.name}</th>
                  <td className="px-2 py-1.5 text-right text-good">{l.results.ahead}</td>
                  <td className="px-2 py-1.5 text-right">{l.results.even}</td>
                  <td className="px-2 py-1.5 text-right text-bad">{l.results.behind}</td>
                  <td className="px-2 py-1.5 text-right">{l.results.graded}</td>
                  <td className={`py-1.5 pl-2 text-right font-semibold ${edgeTone(netEdge(l.results))}`}>{netText(l.results) ?? "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {graded.length > LEAGUES_LISTED && (
            <button
              type="button" aria-expanded={allLeagues} onClick={() => setAllLeagues(!allLeagues)}
              className="mt-1 inline-flex min-h-9 items-center text-[12px] font-semibold text-ink-2 underline decoration-dotted hover:text-ink"
            >
              {allLeagues ? `Show the ${LEAGUES_LISTED} with the most trades` : `Show all ${graded.length} leagues`}
            </button>
          )}
          {graded.length < record.leagues.length && (
            <p className="mt-1 text-[12px] text-ink-3">
              {record.leagues.length - graded.length} more league{record.leagues.length - graded.length === 1 ? "" : "s"} with no trade old enough to grade.
            </p>
          )}
        </div>
      )}

      {trades.length > 0 && (
        <div className="mt-3">
          <p className="text-[12px] font-semibold text-ink-3">{here ? "Graded trades here" : "Graded trades"}, newest first</p>
          <ul className="mt-1 grid gap-x-6 gap-y-1 text-[13px] text-ink-2 sm:grid-cols-2">{trades.slice(0, LISTED).map(row)}</ul>
          {trades.length > LISTED && (
            <details className="group mt-1">
              <summary className="flex min-h-9 cursor-pointer select-none list-none items-center gap-1 text-[12px] font-semibold text-ink-2 hover:text-ink">
                <span className="inline-block transition-transform group-open:rotate-90" aria-hidden>&#9656;</span>
                {trades.length - LISTED} more
              </summary>
              <ul className="grid gap-x-6 gap-y-1 text-[13px] text-ink-2 sm:grid-cols-2">{trades.slice(LISTED).map(row)}</ul>
            </details>
          )}
        </div>
      )}
    </section>
  );
}

/** The record from an owner book the caller already holds (the League page). Nothing while the book has no team of the
 *  user's. On one league, the whole league's record follows it (LeagueTradeRecord.tsx). */
export function MyTradeRecordFromBook({ book, leagueOverviewData, leagueId, className }: {
  book: OwnerBook | null;
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  leagueId: string | null;
  className?: string;
}) {
  const record = useMemo(() => (book ? myTradeRecord(book, (id) => leagueOverviewData[id]?.league?.name) : null), [book, leagueOverviewData]);
  const table = useMemo(() => (book && leagueId ? leagueTradeTable(book, leagueId) : null), [book, leagueId]);
  if (!book || !record) return null;
  return (
    <>
      <MyTradeRecordView
        record={record}
        leagueId={leagueId}
        nameOfRoster={(lid, rid) => book.team(lid, rid)?.name ?? `Team ${rid}`}
        className={className}
      />
      {table && leagueId && (
        <LeagueTradeRecordView table={table} leagueName={leagueOverviewData[leagueId]?.league?.name || "This league"} className={className} />
      )}
    </>
  );
}

/** Trade Hub → History: the record on a book of its own, for the league pill (`leagueId`) or every league (null). */
export default function MyTradeRecord({ uid, leagueOverviewData, myOwnerId, selectedLeagueId, leagueId }: {
  uid: string | null | undefined;
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  myOwnerId: string | null | undefined;
  /** The league the app is on: its values are the screen's own map. */
  selectedLeagueId: string | null | undefined;
  /** The league shown (History's league pill), or null for every league. */
  leagueId: string | null;
}) {
  const players = usePlayers();
  const { rawFcValues, leagueAdjustedFcValues, valuesByLeague, pickFcValues } = useValues();
  // The same values the League page hands its book, so a trade reads the same grade on both screens.
  const marketValues = Object.keys(rawFcValues).length ? rawFcValues : leagueAdjustedFcValues;
  const leagueValues = useMemo(() => ownerBookLeagueValues(valuesByLeague, selectedLeagueId, leagueAdjustedFcValues), [valuesByLeague, selectedLeagueId, leagueAdjustedFcValues]);
  const { book, ready, error } = useOwnerBook({
    uid, leagueOverviewData, players, values: marketValues, leagueValues, myOwnerId: myOwnerId ?? null, pickValues: pickFcValues,
  });
  if (error || !ready) return null;
  return <MyTradeRecordFromBook book={book} leagueOverviewData={leagueOverviewData} leagueId={leagueId} />;
}
