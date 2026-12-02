"use client";
// ============================================================
// Offers the user got that still wait on an answer, on the Trade Finder
// (stage 28a of the 2026-11-30 Trade Finder rework plan: "answer an offer
// from the Finder"). Each one is read where it sits by the received-offer
// checker (lib/helpers/generator/offerCheck.ts checkOffer, the same read the
// Calculator's "An offer I got" gives): accept, counter or decline, with the
// reasons, and one tap to record what the user did. "I countered" marks it
// and opens it in the Calculator, where "Find a counter" builds one.
// ============================================================
import { useMemo } from "react";
import type { TradeAttempt, TradeAttemptStatus } from "../../lib/types";
import { checkOffer, type BoardBaseInput, type OfferCheck, type VerdictKind } from "../../lib/helpers/generator/offerCheck";
import { attemptTrade, tradeStillStands } from "../../lib/helpers/generator/offerLoop";
import { Card } from "../ui/Card";

const KIND_TONE: Readonly<Record<VerdictKind, string>> = {
  send: "text-emerald-400", accept: "text-emerald-400",
  longShot: "text-amber-300", counter: "text-amber-300",
  dont: "text-red-400", decline: "text-red-400",
};

const names = (players: readonly { name: string }[], picks: readonly { label: string }[]): string =>
  [...players.map((p) => p.name), ...picks.map((p) => p.label)].join(" + ") || "nothing";

const daysAgo = (iso: string, now: number): string => {
  const days = Math.floor((now - Date.parse(iso)) / 86_400_000);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
};

interface WaitingOffersProps {
  /** The offers other owners sent in this league that are still pending (offerLoop.ts waitingOffers). */
  offers: readonly TradeAttempt[];
  /** The generator's input (null while the league is being read: the offers are listed without a verdict). */
  base: BoardBaseInput | null;
  myRosterId: number | null;
  now: number;
  onAnswer: (id: string, status: TradeAttemptStatus) => Promise<void> | void;
  /** Opens the offer in the Calculator as "An offer I got". */
  onOpen: (attempt: TradeAttempt) => void;
  /** Opens the Calculator set to "An offer I got", empty, to log a new one. */
  onLogNew: () => void;
}

export default function WaitingOffers({ offers, base, myRosterId, now, onAnswer, onOpen, onLogNew }: WaitingOffersProps) {
  const checks = useMemo(() => {
    const out = new Map<string, { check: OfferCheck | null; stale: boolean }>();
    if (!base || myRosterId == null) return out;
    for (const a of offers) {
      const trade = attemptTrade(a, myRosterId, base.picks);
      const stale = !trade || !tradeStillStands(trade, base.rosters);
      out.set(a.id, { check: trade && !stale ? checkOffer(base, trade, "them") : null, stale });
    }
    return out;
  }, [offers, base, myRosterId]);

  return (
    <Card className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-200">
          Offers you got{offers.length > 0 ? `: ${offers.length} waiting on you` : ""}
        </h3>
        <button
          type="button"
          onClick={onLogNew}
          className="rounded-lg border border-indigo-700 px-2.5 py-1 text-xs font-semibold text-indigo-300 transition hover:border-indigo-500 hover:text-indigo-200"
        >
          Log an offer you got
        </button>
      </div>
      {offers.length === 0 && (
        <p className="text-xs text-slate-500">
          None logged. When an owner sends one, log it: the Calculator says whether to accept, counter or decline, and builds the counter.
        </p>
      )}
      <ul className="space-y-2">
        {offers.map((a) => {
          const entry = checks.get(a.id);
          const check = entry?.check ?? null;
          return (
            <li key={a.id} className="rounded-lg border border-slate-700 bg-slate-800/60 px-3 py-2">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                <span className="text-sm font-semibold text-blue-300">{a.partner_name}</span>
                <span className="text-[11px] text-slate-500">received {daysAgo(a.attempted_at, now)}</span>
              </div>
              <div className="mt-0.5 text-sm text-slate-100">
                <span className="text-emerald-300">You get</span> {names(a.receive_players, a.receive_picks)}{" "}
                <span className="text-red-300">· you give</span> {names(a.give_players, a.give_picks)}
              </div>
              {check ? (
                <div className="mt-1">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className={`text-base font-black ${KIND_TONE[check.kind]}`}>{check.headline}</span>
                    <span className="text-xs text-slate-300">{check.summary}</span>
                  </div>
                  {check.why.length > 0 && (
                    <ul className="mt-0.5 space-y-0.5">
                      {check.why.map((w) => <li key={w.code} className="text-[11px] leading-relaxed text-slate-400">• {w.text}</li>)}
                    </ul>
                  )}
                  {check.caution && <p className="mt-0.5 text-[11px] text-amber-300">{check.caution}</p>}
                </div>
              ) : (
                <p className="mt-1 text-[11px] text-slate-500">
                  {!base ? "Reading the league for the verdict…" : entry?.stale ? "A piece of this offer has moved since it was logged, so it can’t be read as it stands." : "The engine can’t read this offer."}
                </p>
              )}
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" onClick={() => onAnswer(a.id, "ACCEPTED")} className="rounded-lg border border-emerald-800 px-2.5 py-1 text-xs font-semibold text-emerald-300 transition hover:border-emerald-500">I accepted</button>
                <button type="button" onClick={async () => { await onAnswer(a.id, "COUNTERED"); onOpen(a); }} title="Marks it countered and opens it in the Calculator to build your counter" className="rounded-lg border border-amber-800 px-2.5 py-1 text-xs font-semibold text-amber-300 transition hover:border-amber-500">I countered →</button>
                <button type="button" onClick={() => onAnswer(a.id, "DECLINED")} className="rounded-lg border border-red-800 px-2.5 py-1 text-xs font-semibold text-red-300 transition hover:border-red-500">I declined</button>
                <button type="button" onClick={() => onOpen(a)} className="rounded-lg border border-slate-700 px-2.5 py-1 text-xs font-semibold text-slate-400 transition hover:border-blue-500 hover:text-blue-400">Calculator</button>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
