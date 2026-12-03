"use client";
// ============================================================
// Offers the user got that still wait on an answer, on the Trade Finder
// (stage 28a of the 2026-11-30 Trade Finder rework plan: "answer an offer
// from the Finder"). Each one is read where it sits by the received-offer
// checker (lib/helpers/generator/offerCheck.ts checkOffer, the same read the
// Calculator's "An offer I got" gives): accept, counter or decline, with the
// reasons, and one tap to record what the user did. "I countered" marks it
// and opens it in the Calculator, where "Find a counter" builds one.
//
// Site revamp R9: every league's, at the top of the Trade screen. The
// verdict is read for the selected league's offers (the engine is one
// league's); another league's opens in the Calculator, which reads it there.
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
  /** The offers other owners sent that are still pending (offerLoop.ts waitingOffers), any league. */
  offers: readonly TradeAttempt[];
  /** The league `base` reads (its offers get the verdict), and every league's name. */
  baseLeagueId: string;
  leagueName: (leagueId: string) => string;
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

export default function WaitingOffers({ offers, base, baseLeagueId, leagueName, myRosterId, now, onAnswer, onOpen, onLogNew }: WaitingOffersProps) {
  const checks = useMemo(() => {
    const out = new Map<string, { check: OfferCheck | null; stale: boolean }>();
    if (!base || myRosterId == null) return out;
    for (const a of offers) {
      if (a.league_id !== baseLeagueId) continue;
      const trade = attemptTrade(a, myRosterId, base.picks);
      const stale = !trade || !tradeStillStands(trade, base.rosters);
      out.set(a.id, { check: trade && !stale ? checkOffer(base, trade, "them") : null, stale });
    }
    return out;
  }, [offers, base, baseLeagueId, myRosterId]);

  return (
    <Card padding="sm" className="!px-0 !py-0" aria-label="Waiting on you">
      <div className="flex h-14 items-center gap-2.5 px-5">
        <h2 className="text-base font-semibold text-ink">Waiting on you</h2>
        {offers.length > 0 && <span className="min-w-[22px] rounded-full bg-gold px-2 text-center font-display text-sm font-bold leading-[22px] text-ground">{offers.length}</span>}
        <button type="button" onClick={onLogNew} className="ml-auto h-[34px] rounded-[9px] border border-line-strong px-3 text-[13px] font-semibold text-ink transition hover:border-ink-3">
          Log an offer you got
        </button>
      </div>
      {offers.length === 0 && (
        <p className="border-t border-line px-5 py-3 text-[13px] text-ink-3">
          No offer sent to you is waiting. When one comes, log it: the Calculator says whether to accept, counter or decline, and builds the counter.
        </p>
      )}
      <ul>
        {offers.map((a) => {
          const entry = checks.get(a.id);
          const check = entry?.check ?? null;
          const here = a.league_id === baseLeagueId;
          return (
            <li key={a.id} className="border-t border-line px-5 py-3">
              <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-ink">You get {names(a.receive_players, a.receive_picks)} for {names(a.give_players, a.give_picks)}</span>
                  <span className="text-[12px] text-ink-3">{a.partner_name} · {leagueName(a.league_id)} · sent {daysAgo(a.attempted_at, now)}</span>
                </span>
                {check && (
                  <span className={`inline-flex h-6 items-center rounded-full border border-line-strong px-2.5 text-[12px] font-semibold ${KIND_TONE[check.kind]}`}>
                    The app says {check.headline.toLowerCase()}
                  </span>
                )}
              </div>
              {check ? (
                <div className="mt-1">
                  <p className="text-[13px] text-ink-2">{check.summary}</p>
                  {check.why.length > 0 && (
                    <ul className="mt-0.5 space-y-0.5">
                      {check.why.map((w) => <li key={w.code} className="text-[12px] leading-relaxed text-ink-3">• {w.text}</li>)}
                    </ul>
                  )}
                  {check.caution && <p className="mt-0.5 text-[12px] text-gold">{check.caution}</p>}
                </div>
              ) : (
                <p className="mt-1 text-[12px] text-ink-3">
                  {!here ? "Open it to read it: the verdict is worked out in its own league." : !base ? "Reading the league for the verdict…" : entry?.stale ? "A piece of this offer has moved since it was logged, so it can’t be read as it stands." : "The engine can’t read this offer."}
                </p>
              )}
              <div className="mt-2 flex flex-wrap gap-1.5">
                <button type="button" onClick={() => onOpen(a)} className="h-8 rounded-full border border-gold bg-gold px-3 text-[12px] font-semibold text-ground transition hover:brightness-110">Open</button>
                <button type="button" onClick={() => onAnswer(a.id, "ACCEPTED")} className="h-8 rounded-full border border-line-strong px-3 text-[12px] font-semibold text-ink-2 transition hover:border-ink-3 hover:text-ink">I accepted</button>
                <button type="button" onClick={async () => { await onAnswer(a.id, "COUNTERED"); onOpen(a); }} title="Marks it countered and opens it in the Calculator to build your counter" className="h-8 rounded-full border border-line-strong px-3 text-[12px] font-semibold text-ink-2 transition hover:border-ink-3 hover:text-ink">I countered →</button>
                <button type="button" onClick={() => onAnswer(a.id, "DECLINED")} className="h-8 rounded-full border border-line-strong px-3 text-[12px] font-semibold text-ink-2 transition hover:border-ink-3 hover:text-ink">I declined</button>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
