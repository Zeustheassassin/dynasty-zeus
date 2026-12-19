"use client";
// ============================================================
// A league's trade record, every owner in one table (2026-12-19). The user:
// "Can we have a list of all 12 owners with the W/T/L right next to them and
// maybe a +5% or -8% or whatever the total value win or loss of those trades
// combined was. So I can show people hey this is the entire league at trading
// in one snapshot. ... Should probably be a date window at the top like all
// trades between x and y".
//
// Shown under "Your trades" wherever that panel is on one league: the League
// page's Owners section and Trade Hub → History on the league pill
// (MyTradeRecord.tsx renders it). The numbers are the owner book's
// (lib/helpers/owners/leagueTradeTable.ts). It is made to be shown to the
// league, so it says its own league, dates and what the letters mean without
// the rest of the page.
// ============================================================
import Note from "../ui/Note";
import { GRADE_MODEL } from "../../lib/helpers/owners/grades";
import { recordText, windowDates, type LeagueTradeTable } from "../../lib/helpers/owners/leagueTradeTable";
import { netText } from "../../lib/helpers/owners/myTradeRecord";

const pct = (x: number) => `${Math.round(x * 100)}%`;
/** Inside the "about even" band a number is not coloured: the same line a single trade's W or L is drawn on. */
const valueTone = (net: number | null) => (net == null || Math.abs(net) < GRADE_MODEL.tradeResult.cuts.b ? "text-ink-2" : net > 0 ? "text-good" : "text-bad");

export function LeagueTradeRecordView({ table, leagueName, className = "" }: {
  table: LeagueTradeTable;
  leagueName: string;
  className?: string;
}) {
  const { minDays, cuts } = GRADE_MODEL.tradeResult;
  const dates = table.window ? ` made between ${windowDates(table.window)}` : "";
  return (
    <section aria-label="League trade record" className={`rounded-[14px] border border-line bg-card p-4 ${className}`}>
      <h3 className="flex items-center gap-1 text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3">
        League trade record
        <Note label="How the league's trades are graded" heading="League trade record">
          {`Every two-team trade in the league is graded once it is ${minDays} days old, at today's values in this league: what each side got against what it gave, the best piece counting most. W = ahead by ${pct(cuts.b)} or more, T = about even, L = behind by ${pct(cuts.b)} or more.\nValue is everything an owner got against everything they gave over all of their graded trades together, as a share of the bigger side: a big trade counts for more than a small one.\nA pick that has been used counts as the player taken with it, at his value today; a pick not used yet is priced as a pick. Trades go back to the day the league rolled over into this season, or six months, whichever is longer (never before its startup draft or the first trade on record). A team keeps its record when its owner changes.\nIt is a record, not a rating: so far an owner's early results have not told how their later trades turn out.`}
        </Note>
      </h3>
      <p className="mt-2 text-[13px] text-ink-2">
        <span className="font-semibold text-ink">{leagueName}</span>
        {table.trades > 0
          ? `: all ${table.trades} two-team trade${table.trades === 1 ? "" : "s"}${dates}, graded at today's values.`
          : `: no trade${dates} to grade yet.`}
      </p>

      {table.trades > 0 && (
        <>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full max-w-xl text-left text-[13px] tabular-nums">
              <thead>
                <tr className="text-[12px] uppercase tracking-wide text-ink-3">
                  <th scope="col" className="w-7 py-1 pr-2 font-semibold"><span className="sr-only">Place</span></th>
                  <th scope="col" className="py-1 pr-3 font-semibold">Owner</th>
                  <th scope="col" className="whitespace-nowrap px-2 py-1 text-right font-semibold">W–T–L</th>
                  <th scope="col" className="py-1 pl-2 text-right font-semibold">Value</th>
                </tr>
              </thead>
              <tbody>
                {table.rows.map((r, i) => (
                  <tr key={r.rosterId} className={`border-t border-line ${r.mine ? "bg-raised" : ""} ${r.net == null ? "text-ink-3" : "text-ink-2"}`}>
                    <td className="py-1.5 pl-1 pr-2 text-ink-3">{r.net == null ? "" : i + 1}</td>
                    <th scope="row" className={`max-w-[16rem] truncate py-1.5 pr-3 text-left font-medium ${r.net == null ? "text-ink-3" : "text-ink"}`}>
                      {r.name}{r.mine && <span className="font-normal text-ink-3"> (you)</span>}
                    </th>
                    <td className="whitespace-nowrap px-2 py-1.5 text-right">{recordText(r.results)}</td>
                    <td className={`py-1.5 pl-2 pr-1 text-right font-semibold ${valueTone(r.net)}`}>{netText(r.results) ?? "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 max-w-xl text-[12px] leading-relaxed text-ink-3">
            W = ahead by {pct(cuts.b)} or more, T = about even, L = behind by {pct(cuts.b)} or more. Value = everything an owner got against everything they gave, all of their trades together.
            {" "}Trades under {minDays} days old, three-team trades and ones too small to grade are left out.
          </p>
        </>
      )}
    </section>
  );
}
