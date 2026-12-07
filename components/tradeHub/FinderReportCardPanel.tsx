"use client";
// ============================================================
// The Finder report card on Attempted Trades (stage 28 of the 2026-11-30
// Trade Finder rework plan): how the chances saved with the user's offers
// came out, and how often his answer to an offer he got went the app's way.
// Every league's log, or one league's when the History tab is on its league
// pill. The grading is lib/helpers/generator/finderReportCard.ts.
// ============================================================
import { useMemo } from "react";
import type { TradeAttempt } from "../../lib/types";
import { finderReportCard, REPORT_CARD_MIN, SILENT_WEIGHT, type ReceivedAnswer, type VerdictKind } from "../../lib/helpers/generator/finderReportCard";
import { ACCEPT_MODEL } from "../../lib/helpers/acceptance/acceptanceModel";

const pct = (x: number, digits = 0): string => `${(x * 100).toFixed(digits)}%`;
const one = (x: number): string => (Math.round(x * 10) / 10).toLocaleString("en-US");
const VERDICT: Record<VerdictKind, string> = { accept: "Accept", counter: "Counter", decline: "Decline" };
const ANSWER: Record<ReceivedAnswer, string> = { accepted: "you accepted", countered: "you countered", declined: "you declined" };

export default function FinderReportCardPanel({ attempts, oneLeague = false }: { attempts: readonly TradeAttempt[]; oneLeague?: boolean }) {
  const card = useMemo(() => finderReportCard(attempts), [attempts]);
  const { sent, received } = card;
  if (sent.graded.length + sent.pending + received.graded + received.pending === 0) return null;
  const logRate = ACCEPT_MODEL.base.logRate;

  return (
    <details className="group mb-4 rounded-lg border border-slate-700/60 bg-slate-800/40 px-3 py-2">
      <summary className="flex cursor-pointer select-none list-none items-center gap-1 text-[12px] font-semibold text-slate-300">
        <span className="inline-block transition-transform group-open:rotate-90">&#9656;</span>
        How the app’s calls have done
        <span className="ml-1 font-normal text-slate-500">
          {sent.graded.length} answered offer{sent.graded.length === 1 ? "" : "s"} of yours{received.graded > 0 ? ` · ${received.graded} you got` : ""}, {oneLeague ? "this league" : "every league"}
        </span>
      </summary>

      <div className="mt-2 space-y-3 text-[12px] text-slate-400">
        <section>
          <h4 className="text-[12px] font-bold uppercase tracking-widest text-slate-500">Offers you sent</h4>
          <p className="mt-1">
            Every offer marked sent from the Finder or the Calculator keeps the chance it was shown with. You log about {pct(logRate)} of the offers that come back no (your estimate) and every yes is on file, so on this log a yes should come a little more often than the chance says. That is what it’s graded against. No answer counts as {pct(SILENT_WEIGHT)} of a no.
          </p>
          <p className="mt-1 text-slate-300">
            <strong className="text-slate-100">{sent.yes}</strong> yes of <strong className="text-slate-100">{sent.graded.length}</strong> answered; the chances expected <strong className="text-slate-100">{one(sent.expected)}</strong>.
            {sent.pending > 0 && <span className="text-slate-500"> {sent.pending} still out.</span>}
          </p>
          {!card.enough ? (
            <p className="mt-1 text-slate-500">
              Too few answers for a grade yet: it needs {REPORT_CARD_MIN} (chances were first saved on December 1, 2026). Until then these are counts only.
            </p>
          ) : (
            <p className="mt-1">
              {sent.order != null && <>A yes had the higher chance in <strong className="text-slate-200">{pct(sent.order)}</strong> of yes / no pairs (50% = a coin). </>}
              {sent.brier != null && sent.flatBrier != null && (
                <>Squared error {sent.brier.toFixed(4)} against {sent.flatBrier.toFixed(4)} for one flat chance{sent.brier < sent.flatBrier ? ": the chances sort offers better than a flat guess." : ": no better than a flat guess yet."}</>
              )}
            </p>
          )}
          {sent.graded.length > 0 && (
            <table className="mt-2 w-full max-w-md text-left tabular-nums">
              <thead>
                <tr className="text-[12px] uppercase tracking-wide text-slate-500">
                  <th className="py-0.5 font-semibold">Chance shown</th>
                  <th className="py-0.5 text-right font-semibold">Answered</th>
                  <th className="py-0.5 text-right font-semibold">Yes</th>
                  <th className="py-0.5 text-right font-semibold">Expected</th>
                </tr>
              </thead>
              <tbody>
                {sent.bands.filter((b) => b.offers > 0).map((b) => (
                  <tr key={b.from} className="border-t border-slate-800">
                    <td className="py-0.5">{b.to > 1 ? `${pct(b.from)} and up` : `${pct(b.from)}–${pct(b.to)}`}</td>
                    <td className="py-0.5 text-right">{b.offers}</td>
                    <td className="py-0.5 text-right text-slate-200">{b.yes}</td>
                    <td className="py-0.5 text-right">{one(b.expected)}</td>
                  </tr>
                ))}
                {(["FINDER", "CALCULATOR"] as const).filter((s) => sent.bySource[s].graded > 0).map((s) => (
                  <tr key={s} className="border-t border-slate-800 text-slate-500">
                    <td className="py-0.5">From the {s === "FINDER" ? "Finder" : "Calculator"}</td>
                    <td className="py-0.5 text-right">{sent.bySource[s].graded}</td>
                    <td className="py-0.5 text-right">{sent.bySource[s].yes}</td>
                    <td className="py-0.5 text-right">{one(sent.bySource[s].expected)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section>
          <h4 className="text-[12px] font-bold uppercase tracking-widest text-slate-500">Offers you got</h4>
          {received.graded + received.pending === 0 ? (
            <p className="mt-1 text-slate-500">
              None logged with the app’s call yet. Log an offer you got from the Calculator (They Sent This) and its call is kept here next to your answer.
            </p>
          ) : (
            <>
              <p className="mt-1 text-slate-300">
                You went the app’s way on <strong className="text-slate-100">{received.agreed}</strong> of <strong className="text-slate-100">{received.graded}</strong> answered
                {received.graded > 0 ? ` (${pct(received.agreed / received.graded)})` : ""}.
                {received.pending > 0 && <span className="text-slate-500"> {received.pending} not answered yet.</span>}
              </p>
              <ul className="mt-1 space-y-0.5">
                {(Object.keys(received.table) as VerdictKind[]).map((kind) => {
                  const row = received.table[kind];
                  const n = row.accepted + row.countered + row.declined;
                  if (n === 0) return null;
                  return (
                    <li key={kind}>
                      App said <span className="font-semibold text-slate-200">{VERDICT[kind]}</span> on {n}:{" "}
                      {(Object.keys(row) as ReceivedAnswer[]).filter((a) => row[a] > 0).map((a) => `${row[a]} ${ANSWER[a]}`).join(", ")}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </section>
      </div>
    </details>
  );
}
