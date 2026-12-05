"use client";
// ============================================================
// Offers for one owner, inline on the League page's owner panel (the piece
// site revamp R8 left for later and R9 didn't build; the user, 2026-12-03:
// "make it inline for the offers for them if that's the plan").
//
// It is the Trade Finder's own board for the league on screen, built for this
// one owner: the same base input (hooks/useBoardBase.ts), the same acceptance
// read (hooks/useAcceptance.ts), the same generator run one owner at a time
// (hooks/useTradeBoard.ts). So an offer here reads the same as its card in the
// Finder, and "I sent this" logs it with the same saved prediction. The best
// few show in short; the full cards (the breakdown, the sim preview, Discard)
// stay in the Finder, one tap away.
//
// Everything is read only while an owner's panel is open: the value engine
// isn't built for a League page nobody opened an owner on.
// ============================================================
import { useCallback, useMemo, useState } from "react";
import { useLeague } from "../../../lib/LeagueContext";
import { usePlayers } from "../../../lib/PlayersContext";
import { useAcceptance } from "../../../hooks/useAcceptance";
import { useBoardBase } from "../../../hooks/useBoardBase";
import { useTradeBoard } from "../../../hooks/useTradeBoard";
import type { LeagueWantsRead } from "../../../hooks/useLeagueWants";
import { offerAttempt, offerOf, type AllLeagueOffer, type OfferPiece } from "../../../lib/helpers/generator/allLeagues";
import { leagueCrunch } from "../../../lib/helpers/generator/rosterCuts";
import type { PlayerStances } from "../../../lib/helpers/generator/stances";
import type { OwnerHolds } from "../../../lib/helpers/generator/holds";
import { tradeWindow } from "../../../lib/helpers/generator/tradeWindow";
import type { BoardInput } from "../../../lib/helpers/generator/tradeBoard";
import type {
  AugmentedPick, FcTrendEntry, LeagueExpiringBlocks, LeagueMgmtRow, LeagueOverviewEntry, SleeperNFLState, SleeperPlayer, TradeAttempt,
} from "../../../lib/types";

/** How many of the owner's offers show in the panel; the rest are in the Finder. */
export const OWNER_OFFERS_SHOWN = 3;

/** What the board is built from, handed down from the app's state (the Trade screen is given the same). */
export interface OwnerOffersArgs {
  allPicks: AugmentedPick[];
  fcTrendData: readonly FcTrendEntry[];
  /** The offer log, every league. */
  attempts: readonly TradeAttempt[];
  discardedTrades: LeagueExpiringBlocks;
  playerStances: PlayerStances;
  /** Each owner's hold on one of his players, league by league (holds.ts): a held player isn't asked for. */
  ownerHolds?: OwnerHolds;
  ignoredOwnerIds: readonly string[];
  /** The Management screen's row for the league (null: none, the dues rule is assumed). */
  mgmt: LeagueMgmtRow | null;
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  /** What each owner wants and has put up (hooks/useLeagueWants.ts). */
  wantsOf: (rosterId: number) => LeagueWantsRead | null;
  nflState: SleeperNFLState | null;
  onMarkAttempted: (attempt: Omit<TradeAttempt, "id" | "user_id" | "attempted_at" | "resolved_at">) => Promise<void>;
}

const pct = (x: number): string => (x < 0.095 ? `${(x * 100).toFixed(1).replace(/\.0$/, "")}%` : `${Math.round(x * 100)}%`);
const signed = (x: number): string => `${x >= 0 ? "+" : "−"}${Math.abs(Math.round(x)).toLocaleString("en-US")}`;
const pieceText = (p: OfferPiece): string => (p.kind === "player" ? `${p.name} (${p.pos})` : p.label);

function Side({ label, pieces }: { label: string; pieces: readonly OfferPiece[] }) {
  return (
    <p className="min-w-0">
      <span className="text-[12px] font-semibold uppercase tracking-[.08em] text-ink-3">{label}</span>{" "}
      <span className="text-ink">{pieces.map(pieceText).join(" + ")}</span>
    </p>
  );
}

function Quiet({ children }: { children: React.ReactNode }) {
  return <p className="mt-3 text-[12px] text-ink-3">{children}</p>;
}

export default function OwnerOffers({ rosterId, args }: { rosterId: number; args: OwnerOffersArgs }) {
  const players = usePlayers();
  const { selectedLeague, rosters, users } = useLeague();
  const acceptance = useAcceptance(args.leagueOverviewData, args.wantsOf);
  const leagueId = selectedLeague?.league_id ? String(selectedLeague.league_id) : "";
  const crunch = useMemo(
    () => leagueCrunch(args.leagueOverviewData[leagueId], players as Record<string, SleeperPlayer>, args.nflState),
    [args.leagueOverviewData, leagueId, players, args.nflState],
  );
  const { input: base, memory, ignored, myRosterId } = useBoardBase({
    allPicks: args.allPicks, fcTrendData: args.fcTrendData, attempts: args.attempts, discardedTrades: args.discardedTrades,
    playerStances: args.playerStances, ownerHolds: args.ownerHolds, ownerFacts: acceptance.owner, ignoredOwnerIds: args.ignoredOwnerIds, mgmt: args.mgmt, crunch,
  });
  const win = useMemo(() => tradeWindow(selectedLeague, args.nflState as Parameters<typeof tradeWindow>[1]), [selectedLeague, args.nflState]);
  const isIgnored = ignored.some((r) => Number(r.roster_id) === rosterId);

  const input = useMemo<BoardInput | null>(
    () => (base && win.open && !isIgnored ? { ...base, partners: [rosterId] } : null),
    [base, win.open, isIgnored, rosterId],
  );
  const { board } = useTradeBoard(input, `${leagueId}|${rosterId}`);

  const ownerName = useCallback((rid: number): string => {
    const roster = rosters.find((r) => Number(r.roster_id) === Number(rid));
    return (roster && users[roster.owner_id]) || `Team ${rid}`;
  }, [rosters, users]);

  // Logged from here since the panel opened: they stay on the list, marked, until the panel closes.
  const [sent, setSent] = useState<ReadonlySet<string>>(() => new Set());
  const [sending, setSending] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const offers = useMemo((): AllLeagueOffer[] => {
    if (!board || myRosterId == null) return [];
    return board.trades
      .filter((t) => sent.has(t.key) || !memory.skip.has(t.key))
      .map((t) => offerOf(t, { leagueId, leagueName: selectedLeague?.name ?? "", myRosterId, ownerName, dealsKnown: true }));
  }, [board, myRosterId, sent, memory, leagueId, selectedLeague?.name, ownerName]);

  const send = async (offer: AllLeagueOffer) => {
    setSending(offer.key);
    setFailed(null);
    try {
      // The Finder's own path: the saved prediction is the acceptance read, with the lift for meeting an ask.
      await args.onMarkAttempted(acceptance.withPrediction(offerAttempt(offer)));
      setSent((prev) => new Set(prev).add(offer.key));
    } catch {
      setFailed(offer.key);
    } finally {
      setSending(null);
    }
  };

  if (!win.open) return <Quiet>Trading is closed here{win.deadline != null ? ` (the deadline was week ${win.deadline})` : ""}, so no offers are built.</Quiet>;
  if (isIgnored) return <Quiet>This owner is on your ignore list, so no offers are built for them.</Quiet>;
  if (!board) return <Quiet>Reading offers for them…</Quiet>;
  if (offers.length === 0) return <Quiet>No offer with them passes every cut right now: a fair price, a real chance of a yes, and a gain for your team.</Quiet>;

  const shown = offers.slice(0, OWNER_OFFERS_SHOWN);
  return (
    <div className="mt-3">
      <ul className="space-y-2">
        {shown.map((o) => (
          <li key={o.key} className="rounded-[10px] border border-line bg-ground p-3">
            <Side label="You give" pieces={o.give} />
            <div className="mt-1"><Side label="You get" pieces={o.get} /></div>
            <p className="mt-2 flex flex-wrap gap-x-4 gap-y-0.5 text-[12px]">
              <span><span className="font-semibold tabular-nums text-ink">{pct(o.chance)}</span> <span className="text-ink-3">says yes</span></span>
              <span><span className="text-ink-3">Worth to you</span> <span className={`font-semibold tabular-nums ${o.gain >= 0 ? "text-good" : "text-bad"}`}>{signed(o.gain)}</span></span>
              <span><span className="text-ink-3">To them</span> <span className={`font-semibold tabular-nums ${o.theirs >= 0 ? "text-good" : "text-bad"}`}>{signed(o.theirs)}</span></span>
            </p>
            {o.fits && o.fits.length > 0 && <p className="mt-1 text-[12px] text-ink-3">Meets their ask: {o.fits.join(", ")}</p>}
            <div className="mt-2">
              {sent.has(o.key) ? (
                <span className="inline-flex h-11 items-center rounded-[9px] border border-good px-3.5 text-[13px] font-semibold text-good sm:h-[34px]">✓ Logged as sent</span>
              ) : (
                <button
                  type="button"
                  onClick={() => void send(o)}
                  disabled={sending != null}
                  className="inline-flex h-11 items-center rounded-[9px] border border-line-strong px-3.5 text-[13px] font-semibold text-ink hover:border-ink-3 disabled:opacity-50 sm:h-[34px]"
                >
                  {sending === o.key ? "Logging…" : "I sent this"}
                </button>
              )}
              {failed === o.key && <span className="ml-2 text-[12px] text-bad" role="alert">Couldn&apos;t log it. Try again.</span>}
            </div>
          </li>
        ))}
      </ul>
      {offers.length > shown.length && (
        <p className="mt-2 text-[12px] text-ink-3">{offers.length - shown.length} more for them in the Finder.</p>
      )}
    </div>
  );
}
