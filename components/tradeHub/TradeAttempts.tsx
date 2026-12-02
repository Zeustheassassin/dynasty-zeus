"use client";
import { useConfirm } from "../../lib/ConfirmContext";
// ============================================================
// Attempted Trades: the offer log. Since stage 28a of the 2026-11-30 Trade
// Finder rework plan a counter is no longer rebuilt by hand here: "Countered"
// marks the offer and opens it in the Calculator as "An offer I got", where
// the pieces are changed to what he sent back, the received-offer checker
// reads it, and "They Sent This" logs it with the verdict. Any row opens in
// the Calculator the same way.
// ============================================================
import React, { useEffect, useRef, useState } from "react";
import type { TradeAttempt, TradeAttemptStatus } from "../../lib/types";
import { useLeague } from "../../lib/LeagueContext";
import { isReceivedVerdict, VERDICT_LABEL } from "../../lib/helpers/generator/offerLoop";
import { Card } from "../ui/Card";
import ErrorBanner from "../ErrorBanner";
import DeclineReasonTaps from "./DeclineReasonTaps";

/** How a logged offer is opened in the Calculator: `counter` = his answer to an offer of the user's (the pieces are a
 *  starting point to change), `check` = the offer as it is. */
export type OpenAttemptAs = "counter" | "check";

interface TradeAttemptsProps {
  tradeAttempts: TradeAttempt[];
  loadingTradeAttempts: boolean;
  tradeAttemptsError: string | null;
  tradeAttemptsLeagueId: string | null;
  onUpdateAttemptStatus: (id: string, status: TradeAttemptStatus, counterDetails?: string) => Promise<void>;
  onDeleteAttempt: (id: string) => Promise<void>;
  onLoadTradeAttempts: (leagueId: string) => Promise<void>;
  /** Opens the offer in the Calculator (absent in a read-only view: the buttons are left out). */
  onOpenInCalculator?: (attempt: TradeAttempt, as: OpenAttemptAs) => void;
}

function TradeAttempts({
  tradeAttempts,
  loadingTradeAttempts,
  tradeAttemptsError,
  tradeAttemptsLeagueId,
  onUpdateAttemptStatus,
  onDeleteAttempt,
  onLoadTradeAttempts,
  onOpenInCalculator,
}: TradeAttemptsProps) {
  const confirm = useConfirm();
  const { selectedLeague } = useLeague();
  // Loads on its own for the league on show (site revamp R2: no Load buttons), once per league per visit.
  const askedForRef = useRef<string | null>(null);
  const leagueId = selectedLeague?.league_id ?? null;
  useEffect(() => {
    if (!leagueId || loadingTradeAttempts || tradeAttemptsLeagueId === leagueId || askedForRef.current === leagueId) return;
    askedForRef.current = leagueId;
    onLoadTradeAttempts(leagueId);
  }, [leagueId, loadingTradeAttempts, tradeAttemptsLeagueId, onLoadTradeAttempts]);
  const [attemptsOwnerSearch, setAttemptsOwnerSearch] = useState("");

  if (!selectedLeague) return (
    <p className="text-slate-400 text-sm">Select a league from the dropdown above to view attempted trades.</p>
  );

  const statusConfig: Record<string, { label: string; color: string; border: string }> = {
    PENDING:     { label: "Pending",     color: "text-amber-300", border: "border-amber-700 bg-amber-950/20" },
    ACCEPTED:    { label: "Accepted",    color: "text-emerald-300",  border: "border-emerald-700 bg-emerald-950/20"  },
    DECLINED:    { label: "Declined",    color: "text-red-300",    border: "border-red-700 bg-red-950/20"      },
    COUNTERED:   { label: "Countered",   color: "text-orange-300", border: "border-orange-700 bg-orange-950/20"},
    NO_RESPONSE: { label: "No Response", color: "text-slate-400",   border: "border-slate-600 bg-slate-800/40"   },
  };

  const leagueAttempts = tradeAttempts
    .filter((a) => a.league_id === selectedLeague.league_id)
    .filter((a) => !attemptsOwnerSearch.trim() || a.partner_name.toLowerCase().includes(attemptsOwnerSearch.toLowerCase()))
    .sort((a, b) => {
      const aPending = a.status === "PENDING" ? 0 : 1;
      const bPending = b.status === "PENDING" ? 0 : 1;
      if (aPending !== bPending) return aPending - bPending;
      return new Date(b.attempted_at).getTime() - new Date(a.attempted_at).getTime();
    });

  const formatDate = (iso: string | null) => {
    if (!iso) return null;
    return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  };

  return (
    <div className="space-y-4">
      <Card>
        <div className="text-[12px] font-semibold uppercase tracking-wide text-slate-500">Attempted Trades</div>
        <div className="mt-1 text-sm text-slate-200">
          The offers you&apos;ve sent and the ones you got in <strong className="text-slate-100">{selectedLeague.name}</strong>. Mark the answers: the Finder leaves an offer that is out alone, and a tap on why he said no keeps the next board from asking again. When he counters, tap Countered: his counter opens in the Calculator, which says whether to take it.
        </div>
        <div className="mt-3">
          <input
            type="text"
            value={attemptsOwnerSearch}
            onChange={(e) => setAttemptsOwnerSearch(e.target.value)}
            placeholder="Search by owner…"
            className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-blue-500"
          />
        </div>
      </Card>

      <ErrorBanner
        message={tradeAttemptsError}
        onRetry={() => onLoadTradeAttempts(selectedLeague.league_id)}
      />

      {loadingTradeAttempts && <p className="text-sm text-slate-400">Loading…</p>}


      {!loadingTradeAttempts && !tradeAttemptsError && tradeAttemptsLeagueId === selectedLeague.league_id && leagueAttempts.length === 0 && (
        <p className="text-sm text-slate-400">No attempted trades recorded for {selectedLeague.name} yet. Tap &quot;I sent this&quot; on a Finder card or in the Calculator.</p>
      )}

      {!loadingTradeAttempts && leagueAttempts.map((attempt) => {
        const sc = statusConfig[attempt.status] ?? statusConfig.PENDING;
        const theirs = attempt.initiated_by === "THEM";
        const saved = attempt.prediction ?? null;

        return (
          <Card key={attempt.id}>
            {/* Header */}
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <span className="text-sm font-semibold text-blue-300">{attempt.partner_name}</span>
              <span className="rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 text-[12px] font-semibold text-slate-400 uppercase">
                {attempt.source === "TRADE_LOG" ? "Trade Log" : attempt.source === "PREDICTED_DECLINE" ? "Old Never Accept" : attempt.source}
              </span>
              {attempt.initiated_by === "THEM" ? (
                <span className="rounded-full border border-indigo-700 bg-indigo-950/30 px-2 py-0.5 text-[12px] font-semibold text-indigo-300">
                  Sent by Them
                </span>
              ) : (
                <span className="rounded-full border border-orange-800 bg-orange-950/20 px-2 py-0.5 text-[12px] font-semibold text-orange-400">
                  Sent by Me
                </span>
              )}
              <span className={`rounded-full border px-2 py-0.5 text-[12px] font-semibold ${sc.border} ${sc.color}`}>
                {sc.label}
              </span>
              {saved && !isReceivedVerdict(saved) && typeof saved.p === "number" && (
                <span
                  className="rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 text-[12px] font-semibold text-slate-300 tabular-nums"
                  title={`The acceptance model's chance of a yes when this was marked as sent (fit of ${saved.v}), range ${Math.round(saved.lo * 100)}–${Math.round(saved.hi * 100)}%.`}
                >
                  Model said {saved.p < 0.095 ? (saved.p * 100).toFixed(1) : Math.round(saved.p * 100)}%
                </span>
              )}
              {isReceivedVerdict(saved) && (
                <span
                  className={`rounded-full border px-2 py-0.5 text-[12px] font-semibold tabular-nums ${saved.kind === "accept" ? "border-emerald-800 bg-emerald-950/30 text-emerald-300" : saved.kind === "decline" ? "border-red-800 bg-red-950/30 text-red-300" : "border-amber-800 bg-amber-950/30 text-amber-300"}`}
                  title={`What the received-offer checker said when this was logged: worth ${saved.gain >= 0 ? "+" : "−"}${Math.abs(saved.gain).toLocaleString("en-US")} to your team (an offer needs ${saved.bar.toLocaleString("en-US")}), and you would be ${Math.round(Math.abs(saved.edge) * 100)}% ${saved.edge >= 0 ? "ahead" : "behind"} on the market.`}
                >
                  App said {VERDICT_LABEL[saved.kind]}
                </span>
              )}
              <div className="ml-auto flex flex-col items-end text-[12px] text-slate-500">
                <span>{attempt.initiated_by === "THEM" ? "Received" : "Offered"} {formatDate(attempt.attempted_at)}</span>
                {attempt.resolved_at && attempt.status !== "PENDING" && (
                  <span className={sc.color}>{sc.label} {formatDate(attempt.resolved_at)}</span>
                )}
              </div>
            </div>

            {/* Why he said no: a tap per piece, read by the Finder's next board */}
            {attempt.status === "DECLINED" && attempt.initiated_by === "ME" && attempt.source !== "PREDICTED_DECLINE" && (
              <DeclineReasonTaps attempt={attempt} onSave={(encoded) => onUpdateAttemptStatus(attempt.id, "DECLINED", encoded)} />
            )}

            {/* Trade columns */}
            <div className="grid grid-cols-2 gap-3 mb-3">
              <div>
                <div className="text-[12px] font-bold uppercase tracking-widest text-red-400 mb-1.5">You Give</div>
                <div className="space-y-1">
                  {attempt.give_players.map((p) => (
                    <div key={p.player_id} className="flex items-center justify-between rounded-lg bg-slate-800 px-2 py-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-xs text-white truncate">{p.name}</span>
                        <span className="text-[12px] text-slate-500 shrink-0 uppercase">{p.position}</span>
                      </div>
                      {p.value > 0 && <span className="text-[12px] font-mono text-slate-400 shrink-0 ml-1">{p.value.toLocaleString()}</span>}
                    </div>
                  ))}
                  {attempt.give_picks.map((pk) => (
                    <div key={pk.key} className="flex items-center justify-between rounded-lg bg-slate-800 px-2 py-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-xs text-white truncate">{pk.label}</span>
                        <span className="text-[12px] text-slate-500 shrink-0">PICK</span>
                      </div>
                      {pk.value > 0 && <span className="text-[12px] font-mono text-slate-400 shrink-0 ml-1">{pk.value.toLocaleString()}</span>}
                    </div>
                  ))}
                  {attempt.give_players.length === 0 && attempt.give_picks.length === 0 && <p className="text-xs text-slate-600">—</p>}
                </div>
              </div>
              <div>
                <div className="text-[12px] font-bold uppercase tracking-widest text-emerald-400 mb-1.5">You Receive</div>
                <div className="space-y-1">
                  {attempt.receive_players.map((p) => (
                    <div key={p.player_id} className="flex items-center justify-between rounded-lg bg-slate-800 px-2 py-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-xs text-white truncate">{p.name}</span>
                        <span className="text-[12px] text-slate-500 shrink-0 uppercase">{p.position}</span>
                      </div>
                      {p.value > 0 && <span className="text-[12px] font-mono text-slate-400 shrink-0 ml-1">{p.value.toLocaleString()}</span>}
                    </div>
                  ))}
                  {attempt.receive_picks.map((pk) => (
                    <div key={pk.key} className="flex items-center justify-between rounded-lg bg-slate-800 px-2 py-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-xs text-white truncate">{pk.label}</span>
                        <span className="text-[12px] text-slate-500 shrink-0">PICK</span>
                      </div>
                      {pk.value > 0 && <span className="text-[12px] font-mono text-slate-400 shrink-0 ml-1">{pk.value.toLocaleString()}</span>}
                    </div>
                  ))}
                  {attempt.receive_players.length === 0 && attempt.receive_picks.length === 0 && <p className="text-xs text-slate-600">—</p>}
                </div>
              </div>
            </div>

            {/* Status buttons */}
            <div className="flex flex-wrap gap-2 mt-1">
              {(["ACCEPTED", "DECLINED", "COUNTERED", "NO_RESPONSE"] as TradeAttemptStatus[]).map((s) => {
                const cfg = statusConfig[s];
                const isActive = attempt.status === s;
                return (
                  <button
                    key={s}
                    title={s === "COUNTERED" && onOpenInCalculator
                      ? (theirs ? "Marks it countered and opens it in the Calculator to build your counter" : "Marks it countered and opens his counter in the Calculator")
                      : undefined}
                    onClick={async () => {
                      await onUpdateAttemptStatus(attempt.id, s);
                      // A counter is read where offers are read: his in the Calculator as an offer the user got, the
                      // user's own built there from the offer he is answering.
                      if (s === "COUNTERED") onOpenInCalculator?.(attempt, theirs ? "check" : "counter");
                    }}
                    className={`text-[12px] font-semibold px-3 py-1 rounded-full border transition ${
                      isActive
                        ? `${cfg.border} ${cfg.color} ring-1 ring-current`
                        : "border-slate-700 text-slate-500 hover:border-slate-500 hover:text-slate-300"
                    }`}
                  >
                    {cfg.label}{s === "COUNTERED" && onOpenInCalculator ? " →" : ""}
                  </button>
                );
              })}
              {onOpenInCalculator && (
                <button
                  onClick={() => onOpenInCalculator(attempt, attempt.status === "COUNTERED" && !theirs ? "counter" : "check")}
                  className="text-[12px] font-semibold px-3 py-1 rounded-full border border-blue-800 text-blue-300 hover:border-blue-500 transition"
                >
                  {attempt.status === "COUNTERED" && !theirs ? "His counter in the Calculator" : theirs ? "Check it in the Calculator" : "Calculator"}
                </button>
              )}
              <button
                onClick={async () => { if (await confirm({ title: "Delete this trade attempt?", body: "This cannot be undone.", confirmLabel: "Delete", danger: true })) onDeleteAttempt(attempt.id); }}
                className="ml-auto text-[12px] text-slate-600 hover:text-red-400 transition"
              >
                Delete
              </button>
            </div>
          </Card>
        );
      })}
    </div>
  );
}

export default React.memo(TradeAttempts);
