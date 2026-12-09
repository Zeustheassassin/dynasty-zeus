"use client";
import { useRefreshSpot } from "../../lib/RefreshSpotContext";
// ============================================================
// The Trade Finder (stage 25 of the 2026-11-30 Trade Finder rework plan):
// the screen on the trade generator (lib/helpers/generator/tradeBoard.ts).
// It replaced the old Finder in one go: no format loops, no scoring terms,
// no modes (Tank, Contend, Draft Capital, Trade Shape, the impact sorts), no
// per-league tags, no Never Accept, no personal-rankings signal, no
// Simulator vetting of the board, no shuffle on Refresh.
//
// One list of up to 12 offers, best first by chance² × what the trade is
// worth to the user's team, the same list every time until something it is
// built from changes. What the user can steer:
//
//   • the lane (Direction's card: the app's read, or the user's for 30 days)
//   • one owner, a player of the user's every offer gives, a player every
//     offer asks for
//   • a stance on any player, in every league (lib/helpers/generator/
//     stances.ts): Want (15% over, never offered from his rosters), Avoid
//     (30% under, never asked for), Lower than market (15% under, never
//     asked for), and the user's own holds (never offered), and an owner's hold on one of his players in this league
//     (lib/helpers/generator/holds.ts), all listed in one panel
//   • "I sent this" (one tap: the offer is logged with the model's chance)
//     and Discard (14 days)
//
// What the offer log holds back comes from offerMemory.ts: offers still
// out, offers answered lately, pieces an owner said he won't sell or doesn't
// want, and anything but a better offer after a no over the price.
//
// The board is quiet after a league's trade deadline until week 17 ends
// (the user's answer on 10.4).
// ============================================================
import React, { useCallback, useMemo, useState } from "react";
import type {
  AugmentedPick, FcTrendEntry, LeagueExpiringBlocks, LeagueMgmtRow, SleeperPlayer, SleeperUser, TradeAttempt, TradeAttemptAsset, TradeAttemptPick,
} from "../../lib/types";
import type { TradeHubSection } from "../../app/hooks/useHubRouting";
import { partnerFacts, partnerLine } from "../../lib/helpers/generator/partnerFacts";
import { usePlayers } from "../../lib/PlayersContext";
import { useLeague } from "../../lib/LeagueContext";
import { useMyRoster } from "../../lib/RosterContext";
import { useValues } from "../../lib/ValuesContext";
import { useBoardBase, type BoardBaseArgs } from "../../hooks/useBoardBase";
import { useTradeBoard } from "../../hooks/useTradeBoard";
import type { UseAcceptance } from "../../hooks/useAcceptance";
import type { PickAsset } from "../../lib/helpers/valueEngine/engine";
import {
  activeStance, isHoldStance, keptPlayers, lowPlayers, stanceDaysLeft, STANCE_LABEL, type PlayerStances, type Stance,
} from "../../lib/helpers/generator/stances";
import { AT_LIMIT_OFFERS, type SendPace } from "../../lib/helpers/generator/sendPace";
import { activeOwnerHold, holdDaysLeft, OWNER_HOLD_LABEL, type OwnerHold, type OwnerHolds } from "../../lib/helpers/generator/holds";
import { GENERATOR_MODEL, LATE_AGE, ownersPricesDiffer, type BoardInput, type BoardTrade, type RejectReason } from "../../lib/helpers/generator/tradeBoard";
import { duesPicksText } from "../../lib/helpers/generator/leagueDues";
import { PICK_DUES_ROUNDS } from "../../lib/helpers/money/dues";
import { CUT_TEXT } from "../../lib/helpers/generator/offerCheck";
import { TWEAK_DAYS } from "../../lib/helpers/generator/offerMemory";
import { snapshotOfTrade, type FeedbackEntry } from "../../lib/helpers/generator/noSense";
import { tradeWindow } from "../../lib/helpers/generator/tradeWindow";
import { DirectionCard } from "../shared/DirectionCard";
import { Card } from "../ui/Card";
import BoardCard, { chancePct } from "./BoardCard";
import { FinderSearchInput } from "./FinderSearch";
import PriceWindows from "./PriceTiming";
import DraftNightStrip from "./DraftNight";
import { useLeagueDraftNight } from "../../lib/DraftNightContext";
import type { AskedTaps } from "./AskedTap";
import { enginePickLabel, type PlayerWithValue } from "./shared";
import { SHORT_SEASON_GAMES } from "../../lib/projections/modelValue";
import { seasonOver } from "../../lib/helpers/direction/teamDirection";
import { calcTradeSignature } from "../../lib/helpers/generator/suggestedOffer";

const NO_PLAYERS: readonly string[] = [];

interface TradeFinderProps {
  allPicks: AugmentedPick[];
  user: SleeperUser | null;
  loadingCalcValues: boolean;
  fcTrendData: FcTrendEntry[];
  nflState?: { week: number; season_type: string; season: string; display_week?: number } | null;
  ignoredOwnerIds: string[];
  /** The offer log (every league's rows may be in it). */
  attempts: TradeAttempt[];
  /** Offers discarded on the board: leagueId → the offer's key → when it stops applying. */
  discardedTrades: LeagueExpiringBlocks;
  discardFinderTrade: (leagueId: string, fingerprint: string, days?: number) => void;
  /** The user's stance on players, every league. */
  playerStances: PlayerStances;
  onSetPlayerStance: (playerId: string, stance: Stance | null) => void;
  /** Each owner's hold on one of his players, league by league, and the setter for this league (holds.ts). */
  ownerHolds: OwnerHolds;
  onSetOwnerHold: (rosterId: number, playerId: string, hold: OwnerHold | null) => void;
  /** How many offers the user has sent an owner lately (sendPace.ts): at a limit, one offer to him on the board. */
  paceOf?: (leagueId: string, rosterId: number) => SendPace;
  /** What the acceptance model knows of an owner (hooks/useAcceptance.ts): the same facts the saved prediction uses. */
  ownerFacts: UseAcceptance["owner"];
  onMarkAttempted: (attempt: Omit<TradeAttempt, "id" | "user_id" | "attempted_at" | "resolved_at">) => Promise<void>;
  onRefreshDirection: () => void;
  /** "Update league" in progress: fresh rosters from Sleeper, then this league's sim. */
  leagueUpdating: boolean;
  /** One owner only (null: every owner). */
  finderTargetOppRosterId: number | null;
  setFinderTargetOppRosterId: (id: number | null) => void;
  /** A player of the user's every offer gives. */
  finderPinnedPlayerId: string | null;
  setFinderPinnedPlayerId: (id: string | null) => void;
  /** A player every offer asks for. */
  finderTargetPlayerId: string | null;
  setFinderTargetPlayerId: (id: string | null) => void;
  openPlayer: (id: string) => void;
  setViewRosterRosterId: (id: number | null) => void;
  setTradeHubSection: (section: TradeHubSection) => void;
  setCalcOpponentRosterId: (id: number | null) => void;
  setCalcGive: React.Dispatch<React.SetStateAction<string[]>>;
  setCalcReceive: React.Dispatch<React.SetStateAction<string[]>>;
  setCalcGivePicks: React.Dispatch<React.SetStateAction<string[]>>;
  /** Marks the offer opened in the Calculator as the Finder's: sent unchanged from there, it logs as source FINDER. */
  setCalcSuggested?: (signature: string | null) => void;
  setCalcReceivePicks: React.Dispatch<React.SetStateAction<string[]>>;
  setCalcSearchA: (s: string) => void;
  setCalcSearchB: (s: string) => void;
  /** The Management Hub's row for the league (dues for traded picks). Undefined: not read. */
  mgmt?: LeagueMgmtRow | null;
  /** The league's activity grade, everything on record (null: too little to grade): D or F = no dues paid ahead. */
  leagueGrade?: string | null;
  /** "He asked about him" taps on the user's pieces. */
  asks?: AskedTaps;
  /** What an owner has said he wants or put up (the R8 notes), in a line for his card. */
  wantsLine?: (rosterId: number) => string | null;
  /** Brings the Calculator (beside the board since R9) into view. */
  onShowCalculator?: () => void;
  /** Every roster's Roster Crunch with its weight for the week (rosterCuts.ts leagueCrunch). */
  crunch?: BoardBaseArgs["crunch"];
  /** Saves why an offer makes no sense and hides it (a card's "Makes no sense" menu; absent: no menu). */
  onNoSense?: (entry: FeedbackEntry) => void;
}


function TradeFinder({
  allPicks, user, loadingCalcValues, fcTrendData, nflState, ignoredOwnerIds,
  attempts, discardedTrades, discardFinderTrade, onNoSense, playerStances, onSetPlayerStance, ownerHolds, onSetOwnerHold, paceOf, ownerFacts,
  onMarkAttempted, onRefreshDirection, leagueUpdating,
  finderTargetOppRosterId, setFinderTargetOppRosterId, finderPinnedPlayerId, setFinderPinnedPlayerId,
  finderTargetPlayerId, setFinderTargetPlayerId,
  openPlayer, setViewRosterRosterId, setTradeHubSection,
  setCalcOpponentRosterId, setCalcGive, setCalcReceive, setCalcGivePicks, setCalcReceivePicks, setCalcSearchA, setCalcSearchB, setCalcSuggested,
  mgmt, leagueGrade, asks, wantsLine, onShowCalculator, crunch,
}: TradeFinderProps) {
  // The top bar's refresh (site revamp R2): the old "Update league" button.
  useRefreshSpot({
    id: "trade-finder",
    label: "Pull this league's rosters fresh from Sleeper, re-run its season sim, and rebuild the board",
    updatedAt: null,
    busy: leagueUpdating,
    onRefresh: onRefreshDirection,
  });
  const players = usePlayers();
  const { selectedLeague, rosters, users } = useLeague();
  const { myRoster } = useMyRoster();
  const { selectedLeagueDirections, setDirectionLane, previewTradeSimulation } = useValues();
  // The engine, the user's roster, the owners, stances and the offer log's memory: the Calculator reads the same.
  const { engine, input: baseInput, memory, partners: allPartners, ignored: ignoredInLeague, leagueId, myRosterId, now, dues } = useBoardBase({
    allPicks, fcTrendData, attempts, discardedTrades, playerStances, ownerHolds, ownerFacts, ignoredOwnerIds, mgmt, leagueGrade, crunch,
  });
  // Draft night (stage 29): the league's rookie draft, and the switch that keeps the board to offers moving one of
  // this class's picks.
  const draftNight = useLeagueDraftNight(leagueId);
  const [onlyDraftPicks, setOnlyDraftPicks] = useState(false);
  const draftSeason = draftNight && draftNight.row.group !== "done" ? draftNight.season : null;
  // Offers logged from this screen since it opened, with their league: the strip shows this league's.
  const [sentLog, setSentLog] = useState<{ leagueId: string; key: string; text: string }[]>([]);

  const tradeWin = useMemo(() => tradeWindow(selectedLeague, nflState), [selectedLeague, nflState]);
  const ownerName = useCallback((rosterId: number): string => {
    const roster = rosters.find((r) => Number(r.roster_id) === Number(rosterId));
    return (roster && users[roster.owner_id]) || `Team ${rosterId}`;
  }, [rosters, users]);

  const input = useMemo<BoardInput | null>(() => {
    if (!baseInput || !tradeWin.open) return null;
    const mine = new Set(myRoster?.players ?? []);
    return {
      ...baseInput,
      partners: allPartners.filter((id) => finderTargetOppRosterId == null || id === finderTargetOppRosterId),
      mustGive: finderPinnedPlayerId && mine.has(finderPinnedPlayerId) ? [finderPinnedPlayerId] : undefined,
      mustGet: finderTargetPlayerId && !mine.has(finderTargetPlayerId) ? [finderTargetPlayerId] : undefined,
      moves: onlyDraftPicks && draftSeason != null ? (asset) => asset.kind === "pick" && asset.season === draftSeason : undefined,
      // An owner the user has sent offers to at a limit (3 in 7 days, 5 in 14, 10 in 31) gets one offer, not three.
      partnerCap: paceOf ? (rosterId) => (paceOf(leagueId, rosterId).limit ? AT_LIMIT_OFFERS : undefined) : undefined,
    };
  }, [baseInput, tradeWin.open, myRoster, allPartners, finderTargetOppRosterId, finderPinnedPlayerId, finderTargetPlayerId, onlyDraftPicks, draftSeason, paceOf, leagueId]);

  const { board, progress, ms } = useTradeBoard(input, leagueId);

  // The searches' lists: the user's players, and the other rosters' (one owner's when one is chosen).
  const withValue = useCallback((ids: readonly string[]): PlayerWithValue[] => {
    const out: PlayerWithValue[] = [];
    for (const id of ids) {
      const p = players[id] as SleeperPlayer | undefined;
      const asset = engine?.player(id);
      if (p && asset && asset.market > 0) out.push({ ...p, value: Math.round(asset.market) });
    }
    return out.sort((a, b) => b.value - a.value);
  }, [players, engine]);
  const myPlayers = useMemo(() => withValue(myRoster?.players ?? []), [withValue, myRoster]);
  const theirPlayers = useMemo(
    () => withValue(rosters.filter((r) => Number(r.roster_id) !== myRosterId && (finderTargetOppRosterId == null || Number(r.roster_id) === finderTargetOppRosterId)).flatMap((r) => r.players ?? [])),
    [withValue, rosters, myRosterId, finderTargetOppRosterId]
  );

  const stanceList = useMemo(() => {
    const out: { id: string; name: string; stance: Stance; days: number | null }[] = [];
    for (const id of Object.keys(playerStances)) {
      const entry = activeStance(playerStances, id, now);
      if (entry) out.push({ id, name: players[id]?.full_name ?? id, stance: entry.stance, days: stanceDaysLeft(entry, now) });
    }
    return out.sort((a, b) => a.stance.localeCompare(b.stance) || a.name.localeCompare(b.name));
  }, [playerStances, players, now]);
  // The lists the Finder leaves alone: the user's holds, Want (never offered from his rosters), Avoid and "lower than
  // market" (never asked for), and the owners' holds in this league.
  const holdList = stanceList.filter((s) => isHoldStance(s.stance));
  const wantList = stanceList.filter((s) => s.stance === "want");
  const avoidList = stanceList.filter((s) => s.stance === "avoid");
  const lowList = stanceList.filter((s) => s.stance === "low");
  const ownerHoldList = useMemo(() => {
    const out: { rosterId: number; id: string; name: string; hold: OwnerHold; days: number | null }[] = [];
    const league = ownerHolds[leagueId] ?? {};
    for (const key of Object.keys(league)) {
      const [roster, id] = key.split(":");
      const entry = activeOwnerHold(league, Number(roster), id, now);
      if (entry) out.push({ rosterId: Number(roster), id, name: players[id]?.full_name ?? id, hold: entry.hold, days: holdDaysLeft(entry.until, now) });
    }
    return out.sort((a, b) => a.rosterId - b.rosterId || a.name.localeCompare(b.name));
  }, [ownerHolds, leagueId, players, now]);
  // A hold or a list set on a card takes the offers it touches off the board at once (the board is rebuilt behind).
  const marks = useMemo(() => ({ kept: keptPlayers(playerStances, now), low: lowPlayers(playerStances, now) }), [playerStances, now]);

  const pickLabel = useCallback((asset: PickAsset, holderRosterId: number): string => enginePickLabel(asset, holderRosterId, ownerName), [ownerName]);

  if (!selectedLeague) return <p className="text-sm text-slate-400">Select a league from the dropdown above to use the Trade Finder.</p>;
  if (loadingCalcValues) return <p className="text-sm text-blue-400">Loading player values…</p>;

  const myDirection = myRosterId != null ? selectedLeagueDirections?.teams.get(myRosterId) ?? null : null;
  const pinnedGive = finderPinnedPlayerId ? myPlayers.find((p) => p.player_id === finderPinnedPlayerId) ?? null : null;
  const pinnedGet = finderTargetPlayerId ? theirPlayers.find((p) => p.player_id === finderTargetPlayerId) ?? null : null;
  // An offer logged or discarded a moment ago leaves at once; the board behind it is rebuilt in the background.
  const sentHere = sentLog.filter((s) => s.leagueId === leagueId);
  const sentKeys = new Set(sentHere.map((s) => s.key));
  const shown = (board?.trades ?? []).filter((t) => sentKeys.has(t.key) || (
    !memory.skip.has(t.key)
    && !t.give.some((a) => a.kind === "player" && marks.kept.has(a.id))
    && !t.get.some((a) => a.kind === "player" && (marks.low.has(a.id) || memory.avoid(t.partnerRosterId, a.id)))
  ));

  const toAttempt = (trade: BoardTrade): Omit<TradeAttempt, "id" | "user_id" | "attempted_at" | "resolved_at"> => {
    // The engine's own prices: the saved prediction is then the chance on the card (HANDOFF §23, stage 24).
    const playersOf = (assets: BoardTrade["give"]): TradeAttemptAsset[] => assets.flatMap((a) =>
      a.kind === "player" ? [{ player_id: a.id, name: a.name, position: a.pos, value: Math.round(a.market) }] : []);
    const picksOf = (assets: BoardTrade["give"], holder: number): TradeAttemptPick[] => assets.flatMap((a) =>
      a.kind === "pick" ? [{ key: a.key, label: pickLabel(a, holder), value: Math.round(a.market) }] : []);
    return {
      league_id: leagueId,
      partner_roster_id: trade.partnerRosterId,
      partner_name: ownerName(trade.partnerRosterId),
      give_players: playersOf(trade.give), give_picks: picksOf(trade.give, myRosterId ?? 0),
      receive_players: playersOf(trade.get), receive_picks: picksOf(trade.get, trade.partnerRosterId),
      source: "FINDER", initiated_by: "ME", status: "PENDING", counter_details: null,
    };
  };

  const openInCalculator = (trade: BoardTrade) => {
    const givePicks = trade.give.flatMap((a) => (a.kind === "pick" ? [a.key] : []));
    const getPicks = trade.get.flatMap((a) => (a.kind === "pick" ? [a.key] : []));
    setCalcOpponentRosterId(trade.partnerRosterId);
    setCalcGive(trade.input.a.players.slice());
    setCalcReceive(trade.input.b.players.slice());
    setCalcGivePicks(givePicks);
    setCalcReceivePicks(getPicks);
    setCalcSuggested?.(calcTradeSignature(trade.partnerRosterId, [...trade.input.a.players, ...givePicks], [...trade.input.b.players, ...getPicks]));
    setCalcSearchA("");
    setCalcSearchB("");
    onShowCalculator?.();
  };

  const cuts = board
    ? (Object.entries(board.stats.rejected) as [RejectReason, number][]).filter(([why, n]) => n > 0 && why !== "unread").sort((a, b) => b[1] - a[1])
    : [];
  const held = memory.counts.wontSell + memory.counts.dontWant + memory.counts.priced + memory.counts.ownerHolds;

  return (
    <div className="space-y-4">
      <Card padding="lg" className="space-y-3">
        {/* Direction: what the board is built for */}
        <div className="flex items-center justify-between gap-2">
          <div className="text-[12px] font-semibold uppercase tracking-wide text-slate-500">What the board is built for</div>
        </div>
        {myDirection ? (
          <DirectionCard
            direction={myDirection}
            source={selectedLeagueDirections?.source}
            title="Your team"
            // A league marked Leaving has one lane: the plan is changed on the Management screen, not here.
            onChooseLane={leagueId && !myDirection.leaving ? (lane) => setDirectionLane(leagueId, lane) : undefined}
          />
        ) : (
          <p className="text-sm text-slate-400">Reading your team’s direction…</p>
        )}

        {/* One owner, a player to move, a player to get */}
        <select
          value={finderTargetOppRosterId ?? ""}
          onChange={(e) => { setFinderTargetOppRosterId(e.target.value ? Number(e.target.value) : null); setFinderTargetPlayerId(null); }}
          aria-label="Trade with"
          className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
        >
          <option value="">Trade with any owner…</option>
          {rosters
            .filter((r) => Number(r.roster_id) !== myRosterId && r.owner_id !== user?.user_id)
            .slice()
            .sort((a, b) => ownerName(a.roster_id).localeCompare(ownerName(b.roster_id)))
            .map((r) => <option key={r.roster_id} value={r.roster_id}>{ownerName(r.roster_id)}</option>)}
        </select>
        {pinnedGive ? (
          <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-800 px-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 text-[12px] uppercase tracking-wider text-slate-500">Every offer gives</span>
              <span className="truncate text-sm font-medium text-white">{pinnedGive.full_name}</span>
            </div>
            <button onClick={() => setFinderPinnedPlayerId(null)} className="shrink-0 text-xs text-slate-500 transition hover:text-red-400">✕ Clear</button>
          </div>
        ) : (
          <FinderSearchInput players={myPlayers} onSelect={setFinderPinnedPlayerId} placeholder="A player of yours every offer should give…" />
        )}
        {pinnedGet ? (
          <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-800 px-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 text-[12px] uppercase tracking-wider text-slate-500">Every offer asks for</span>
              <span className="truncate text-sm font-medium text-white">{pinnedGet.full_name}</span>
            </div>
            <button onClick={() => setFinderTargetPlayerId(null)} className="shrink-0 text-xs text-slate-500 transition hover:text-red-400">✕ Clear</button>
          </div>
        ) : (
          <FinderSearchInput
            key={`get-${finderTargetOppRosterId ?? "all"}`}
            players={theirPlayers}
            onSelect={setFinderTargetPlayerId}
            placeholder={finderTargetOppRosterId ? "A player of his every offer should ask for…" : "A player in the league every offer should ask for…"}
          />
        )}

        {/* When picks have been cheap and dear through the year, and the user's own players in a window today */}
        <PriceWindows at={now} engine={engine} myPlayerIds={myRoster?.players ?? NO_PLAYERS} teams={rosters.length} />

        {/* The league's rookie draft: the user's picks left, who should be there, what each is worth to them */}
        <DraftNightStrip onlyPicks={onlyDraftPicks} setOnlyPicks={setOnlyDraftPicks} />

        {/* What the Finder leaves alone, and the user's price stances */}
        {(stanceList.length > 0 || ownerHoldList.length > 0) && (
          <details open className="group rounded-lg border border-slate-700/60 bg-slate-800/40 px-3 py-2">
            <summary className="flex cursor-pointer select-none list-none items-center gap-1 text-[12px] font-semibold text-slate-300">
              <span className="inline-block transition-transform group-open:rotate-90">&#9656;</span>
              Holds and lists: {[
                holdList.length > 0 ? `${holdList.length} held` : null,
                wantList.length > 0 ? `${wantList.length} want` : null,
                avoidList.length > 0 ? `${avoidList.length} avoid` : null,
                lowList.length > 0 ? `${lowList.length} lower than market` : null,
                ownerHoldList.length > 0 ? `${ownerHoldList.length} held by owners here` : null,
              ].filter(Boolean).join(" · ")}
            </summary>
            <p className="mt-2 text-[12px] text-slate-500">
              The Finder doesn’t build offers around these; an offer someone sends you is still read on the Calculator and in History. Tap a name to take it off.
            </p>
            {([
              { title: "Your holds: never offered, every league", hint: "The Finder, the All leagues list and the Calculator’s suggestions never give these players. Set on your roster rows or a card’s stance menu.", items: holdList.map((s) => ({ key: s.id, label: STANCE_LABEL[s.stance], name: s.name, days: s.days, off: () => onSetPlayerStance(s.id, null) })) },
              { title: "Want: bought at 15% over, never offered from your rosters", hint: "Worth 15% more to you in every league: the Finder asks for them more readily and never gives one of yours.", items: wantList.map((s) => ({ key: s.id, label: STANCE_LABEL[s.stance], name: s.name, days: s.days, off: () => onSetPlayerStance(s.id, null) })) },
              { title: "Avoid: sold at 30% under, never asked for", hint: "Worth 30% less to you in every league: the Finder never asks any owner for them and moves yours on readily. Each runs out by itself.", items: avoidList.map((s) => ({ key: s.id, label: STANCE_LABEL[s.stance], name: s.name, days: s.days, off: () => onSetPlayerStance(s.id, null) })) },
              { title: "Lower than market: sold at 15% under, never asked for", hint: "Worth 15% less to you in every league: the Finder never asks any owner for them, unless you name one in the search above.", items: lowList.map((s) => ({ key: s.id, label: STANCE_LABEL[s.stance], name: s.name, days: s.days, off: () => onSetPlayerStance(s.id, null) })) },
              { title: `Held by their owners, ${selectedLeague.name} only`, hint: "The Finder never asks that owner for that player here while the hold lasts. Set on a card or an owner’s roster.", items: ownerHoldList.map((h) => ({ key: `${h.rosterId}:${h.id}`, label: OWNER_HOLD_LABEL[h.hold], name: `${h.name} (${ownerName(h.rosterId)})`, days: h.days, off: () => onSetOwnerHold(h.rosterId, h.id, null) })) },
            ]).filter((g) => g.items.length > 0).map((g) => (
              <div key={g.title} className="mt-2">
                <div className="text-[12px] font-semibold text-slate-300" title={g.hint}>{g.title}</div>
                <ul className="mt-1 flex flex-wrap gap-1.5">
                  {g.items.map((it) => (
                    <li key={it.key}>
                      <button
                        onClick={it.off}
                        title="Take this off"
                        className="flex items-center gap-1 rounded-full border border-slate-600 bg-slate-900/60 px-2 py-0.5 text-[12px] text-slate-200 transition hover:border-red-600 hover:text-red-300"
                      >
                        <span className="font-semibold">{it.label}</span> {it.name}{it.days != null ? ` · ${it.days}d` : ""} <span aria-hidden="true">✕</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </details>
        )}
      </Card>

      {!tradeWin.open && (
        <Card>
          <p className="text-sm text-slate-200">
            Trading is closed in <strong className="text-slate-100">{selectedLeague.name}</strong>: its deadline was week {tradeWin.deadline}.
          </p>
          <p className="mt-1 text-xs text-slate-400">The board comes back when week 17 is over.</p>
        </Card>
      )}

      {tradeWin.open && !engine && (
        <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-blue-500 border-t-transparent" />
          <p className="text-sm text-slate-400">Reading the league…</p>
          <p className="text-xs text-slate-600">Every team’s lineup, direction and picks, on the projection model’s lines</p>
        </div>
      )}

      {tradeWin.open && engine && (
        <>
          {engine.source === "market" && (
            <p className="rounded-lg border border-amber-800 bg-amber-950/20 px-3 py-2 text-xs text-amber-200">
              The projection model’s saves couldn’t be read, so this board runs on the market’s prices alone. Treat it as rough.
            </p>
          )}
          {ignoredInLeague.length > 0 && (
            <p className="rounded-lg border border-slate-700 bg-slate-800/40 px-3 py-2 text-xs text-slate-400">
              {ignoredInLeague.length === 1
                ? <><strong className="text-slate-300">{ownerName(ignoredInLeague[0].roster_id)}</strong> is on your ignore list and left out.</>
                : <><strong className="text-slate-300">{ignoredInLeague.length} owners</strong> on your ignore list are left out.</>}
            </p>
          )}

          {/* Where the board stands */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <span>
                {board
                  ? <><strong className="text-slate-200">{shown.length}</strong> offer{shown.length === 1 ? "" : "s"} in <strong className="text-slate-200">{selectedLeague.name}</strong>, best first</>
                  : <>Building the board for <strong className="text-slate-200">{selectedLeague.name}</strong>…</>}
                {board && ms != null && !progress && <span className="text-slate-600"> · built in {(ms / 1000).toFixed(1)} s</span>}
              </span>
              {memory.counts.out > 0 && (
                <button onClick={() => setTradeHubSection("HISTORY")} className="rounded-full border border-orange-800 px-2 py-0.5 text-[12px] font-semibold text-orange-300 transition hover:border-orange-500">
                  {memory.counts.out} offer{memory.counts.out === 1 ? "" : "s"} out · mark the answers
                </button>
              )}
            </div>
            {progress && (
              <div className="flex items-center gap-2" role="status" aria-live="polite">
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                  <div className="h-full rounded-full bg-blue-500 transition-all duration-200" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} />
                </div>
                <span className="whitespace-nowrap text-[12px] text-slate-400">Reading owners… {progress.done}/{progress.total}</span>
              </div>
            )}
            {board && (
              <p className="text-[12px] text-slate-500">
                Each offer is one the model reads as good for both teams at a fair price, with the chance he says yes (a typical offer of yours: {chancePct(board.typicalChance)}). It is not a list of the trades most likely to happen.
                {held + memory.counts.quiet + memory.counts.discarded + memory.counts.tweaks > 0 && (
                  <> Held back by your log: {[
                    memory.counts.wontSell > 0 ? `${memory.counts.wontSell} piece${memory.counts.wontSell === 1 ? "" : "s"} an owner won’t sell` : null,
                    memory.counts.ownerHolds > 0 ? `${memory.counts.ownerHolds} player${memory.counts.ownerHolds === 1 ? "" : "s"} an owner holds` : null,
                    memory.counts.dontWant > 0 ? `${memory.counts.dontWant} of yours an owner doesn’t want` : null,
                    memory.counts.priced > 0 ? `${memory.counts.priced} ask${memory.counts.priced === 1 ? "" : "s"} waiting on a better offer` : null,
                    memory.counts.quiet > 0 ? `${memory.counts.quiet} offer${memory.counts.quiet === 1 ? "" : "s"} answered lately (held 30 days, or to the playoffs’ end)` : null,
                    memory.counts.tweaks > 0 ? `${memory.counts.tweaks} turned-down offer${memory.counts.tweaks === 1 ? "" : "s"} not sent again with other picks for ${TWEAK_DAYS} days` : null,
                    memory.counts.discarded > 0 ? `${memory.counts.discarded} discarded` : null,
                  ].filter(Boolean).join(", ")}.</>
                )}
              </p>
            )}
          </div>

          {sentHere.length > 0 && (
            <ul className="space-y-1 rounded-lg border border-emerald-900 bg-emerald-950/20 px-3 py-2">
              {sentHere.map((s) => <li key={s.key} className="text-xs text-emerald-200">✓ {s.text}</li>)}
              <li className="text-[12px] text-slate-400">
                Logged with the model’s chance. Mark the answer in{" "}
                <button onClick={() => setTradeHubSection("HISTORY")} className="font-semibold text-orange-300 underline-offset-2 hover:underline">History</button>
                {" "}when it comes: a tap on why he said no keeps the next board from asking again.
              </li>
            </ul>
          )}

          {board && shown.length === 0 && !progress && (
            <Card>
              {seasonOver(myDirection) && (
                <p className="mb-2 text-sm text-amber-300">
                  You marked this league Leaving and this season is all but over for your team, so no offer is built: anything you got back would be the next owner’s. Staying after all? Change the plan on the Management screen.
                </p>
              )}
              <p className="text-sm text-slate-200">
                No offer passes every cut{pinnedGive ? ` that gives ${pinnedGive.full_name}` : ""}{pinnedGet ? ` that asks for ${pinnedGet.full_name}` : ""}{finderTargetOppRosterId != null ? ` with ${ownerName(finderTargetOppRosterId)}` : ""}.
              </p>
              <p className="mt-1 text-xs text-slate-400">
                The board only shows a trade the model reads as worth an offer to both teams, at a price that isn’t a lowball, with a real chance of a yes.
                {(pinnedGive || pinnedGet || finderTargetOppRosterId != null) && " Clearing the owner or a player above widens the search."}
              </p>
            </Card>
          )}

          {myRosterId != null && shown.map((trade) => (
            <BoardCard
              key={trade.key}
              trade={trade}
              engine={engine}
              oppName={ownerName(trade.partnerRosterId)}
              standing={partnerLine(partnerFacts(rosters, trade.partnerRosterId, trade.read.b.direction))}
              wants={wantsLine?.(trade.partnerRosterId) ?? null}
              pace={paceOf?.(leagueId, trade.partnerRosterId) ?? null}
              myRosterId={myRosterId}
              pickLabel={pickLabel}
              stances={playerStances}
              onSetStance={onSetPlayerStance}
              ownerHoldOf={(rosterId, playerId) => activeOwnerHold(ownerHolds[leagueId], rosterId, playerId, now)}
              onSetOwnerHold={onSetOwnerHold}
              onOpenPlayer={openPlayer}
              onOpenRoster={setViewRosterRosterId}
              onOpenInCalculator={openInCalculator}
              sent={sentKeys.has(trade.key)}
              at={now}
              teams={rosters.length}
              asked={asks ? (ref) => asks.asked(trade.partnerRosterId, ref) : undefined}
              onToggleAsked={asks ? (ref) => asks.toggle(trade.partnerRosterId, ref) : undefined}
              dues={dues}
              picks={baseInput?.picks}
              onSent={async (t) => {
                await onMarkAttempted(toAttempt(t));
                const names = (assets: BoardTrade["give"], holder: number) => assets.map((a) => (a.kind === "player" ? a.name : pickLabel(a, holder))).join(" + ");
                setSentLog((prev) => (prev.some((s) => s.key === t.key && s.leagueId === leagueId) ? prev : [...prev, {
                  leagueId,
                  key: t.key,
                  text: `Sent to ${ownerName(t.partnerRosterId)}: ${names(t.give, myRosterId)} for ${names(t.get, t.partnerRosterId)}`,
                }]));
              }}
              onDiscard={(t) => discardFinderTrade(leagueId, t.key)}
              onNoSense={onNoSense ? (t, answers) => onNoSense({
                leagueId, partnerRosterId: t.partnerRosterId, key: t.key, answers,
                offer: snapshotOfTrade(t, { season: engine.season, leagueName: selectedLeague.name, partnerName: ownerName(t.partnerRosterId), pickLabel, myRosterId }),
              }) : undefined}
              previewTradeSimulation={previewTradeSimulation}
            />
          ))}

          {board && (
            <details className="group rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-2">
              <summary className="flex cursor-pointer select-none list-none items-center gap-1 text-[12px] text-slate-500 transition hover:text-slate-300">
                <span className="inline-block transition-transform group-open:rotate-90">&#9656;</span>
                What was looked at
              </summary>
              <p className="mt-2 text-[12px] text-slate-400">
                {board.stats.considered.toLocaleString()} pairings with {board.stats.partners} owner{board.stats.partners === 1 ? "" : "s"}, {board.stats.read.toLocaleString()} read in full,{" "}
                {board.stats.passed.toLocaleString()} passed every cut. At most {GENERATOR_MODEL.caps.partner} offers to one owner, {GENERATOR_MODEL.caps.asked} asking him for the same piece, {GENERATOR_MODEL.caps.given} giving the same piece of yours; none of those limits counts against the owner or the player you picked above.
              </p>
              {cuts.length > 0 && (
                <ul className="mt-1 space-y-0.5 text-[12px] text-slate-500">
                  {cuts.map(([why, n]) => <li key={why}><span className="tabular-nums text-slate-400">{n.toLocaleString()}</span> {CUT_TEXT[why]}</li>)}
                </ul>
              )}
              <p className="mt-1 text-[12px] text-slate-600">
                A piece under {GENERATOR_MODEL.minPiece.toLocaleString()} in value is never offered or asked for, and a trade whose bigger side is under {GENERATOR_MODEL.minPackage.toLocaleString()} is left out.
                {myDirection && myDirection.lane !== "push" && myDirection.targetYear > engine.season && ` Your team is built for ${myDirection.targetYear}, so an aging player is never asked for: a quarterback from ${LATE_AGE.QB}, a running back from ${LATE_AGE.RB}, a receiver or tight end from ${LATE_AGE.WR}, and anyone younger who is unlikely to still start that season.`}
                {GENERATOR_MODEL.laterPick?.rule && " None of your picks is given for a pick from a later draft."}
                {GENERATOR_MODEL.hurtRookie?.rule && ` A rookie taken in the first ${GENERATOR_MODEL.hurtRookie.maxPick} picks whose line is built on under ${SHORT_SEASON_GAMES} games, or who has no line yet, is never offered from your roster: the model has too little to judge him on. Pick him above to see offers for him anyway.`}
                {" "}A player {GENERATOR_MODEL.youth.maxAge} or younger whose price hasn’t fallen {Math.round(GENERATOR_MODEL.youth.fall * 100)}% in 30 days, and a first-round NFL pick in his first two seasons, is read as a pick is, by you and by him{myDirection && myDirection.lane !== "push" ? `; a first-round quarterback in his first two seasons leaves your team only for ${Math.round(GENERATOR_MODEL.cornerstonePremium * 100)}% over that` : ""}. {ownersPricesDiffer()
                  ? `Owners hold ${GENERATOR_MODEL.youth.premium > 0 ? `such a young player ${Math.round(GENERATOR_MODEL.youth.premium * 100)}% over his market price and ` : ""}a pick past the first half of the 2nd round under ${GENERATOR_MODEL.youth.premium > 0 ? "it" : "its market price"} (${Math.round(GENERATOR_MODEL.latePick.back2 * 100)}% of its price, a 3rd ${Math.round(GENERATOR_MODEL.latePick.third * 100)}%, a 4th or later ${Math.round(GENERATOR_MODEL.latePick.fourth * 100)}%), so the lowball line and your own line read the edge at those prices; and no young player goes either way for a return whose main piece is such a pick.`
                  : "The lowball line and your own line read the edge at the market’s prices, the best piece of each side counting most (so a 4th thrown in beside a big piece barely moves it). No young player goes either way for a return whose main piece is a 3rd or later, or a 2nd expected past the first half of the round."}
                {GENERATOR_MODEL.qbRoom.rule && engine.slots.filter((slot) => slot === "QB" || slot === "SUPER_FLEX").length >= 2 && ` In a league that starts two quarterbacks, no offer leaves a team, yours or his, holding a ${ordinalWord(GENERATOR_MODEL.qbRoom.full + 1)} capable one (among the league’s ${GENERATOR_MODEL.qbRoom.capableRank} most valuable) unless one goes back, a third unless he is elite or a cheap starter, or fewer than ${GENERATOR_MODEL.qbRoom.starterPerTeam} starters when it had more.`}
              </p>
              <p className="mt-1 text-[12px] text-slate-600">
                {dues
                  ? `League dues: giving ${duesPicksText(dues)} from ${engine.season + GENERATOR_MODEL.dues.fromYearsOut} or later costs you the dues you would pay ahead, once a season; ${dues.rounds > PICK_DUES_ROUNDS ? "any round counts in a league you don’t run, and a pick you got from another team costs nothing" : "a later round, or a pick you got from another team, costs nothing"} ($${dues.amount}${dues.known ? "" : ", assumed"} a season here, counted as ${dues.perSeason.toLocaleString("en-US")}). A season you have marked paid in the Management Hub costs nothing. ${GENERATOR_MODEL.dues.otherShare > 0 ? `Another owner’s dues count at ${Math.round(GENERATOR_MODEL.dues.otherShare * 100)}% when he is asked for one.` : "Nothing is counted for the other owner: asked for a pick that far out, owners have said yes as often as to any other offer."}${dues.weak ? ` This league grades ${dues.grade} on activity, so no offer here has you pay dues ahead at all.` : ""}`
                  : mgmt !== undefined ? "League dues: the Management Hub has no rule on dues for traded picks in this league (Picks Traded is unticked), so far-out picks cost nothing extra." : ""}
              </p>
            </details>
          )}
        </>
      )}
    </div>
  );
}

/** "fourth" for 4 (the QB room's line in words). */
const ordinalWord = (n: number): string => ["zeroth", "first", "second", "third", "fourth", "fifth", "sixth"][n] ?? `${n}th`;

export default React.memo(TradeFinder);
