"use client";
// ============================================================
// The Trade screen (site revamp R9, 2026-12-03, built to the R0 Trade board).
// Three tabs:
//   Find and build  the Finder and the Calculator side by side (stacked on a
//                   phone): offers sent to the user waiting on an answer, from
//                   every league, then the best offers to send (every league
//                   with trading open by default, or one league), and the
//                   Calculator on the right
//   History         every league's open offers (waiting on the user, waiting
//                   on the other owner, with when each turns into No
//                   response), the whole offer log, and every completed trade;
//                   or the selected league's alone, by the same two pills as
//                   Find and build (2026-12-06)
//   Pick Values     moved in from Draft (the user's own values kept)
// Old links (?tab=finder, calculator, attempts, trade-log; Draft's
// pick-values) open the tab that holds them now (app/hooks/useHubRouting.ts).
// ============================================================
import React, { useState, useRef, useEffect, useCallback, useMemo } from "react";
import type {
  TradeAttempt, TradeAttemptStatus,
  SleeperLeague, SleeperUser, SleeperPlayer, SleeperNFLState,
  AugmentedPick,
  FcTrendEntry, LeagueOverviewEntry,
  LeagueExpiringBlocks, LeagueMgmtData, CommittedSimsByLeague, CachedSimRow,
} from "../lib/types";
import type { AnnotatedTrade } from "../hooks/useUserTrades";
import type { PlayerStances, Stance } from "../lib/helpers/generator/stances";
import { activeOwnerHold, type OwnerHold, type OwnerHolds } from "../lib/helpers/generator/holds";
import { OwnerHoldPicker } from "./shared/OwnerHoldPicker";
import { sendPace, type OwnerOf } from "../lib/helpers/generator/sendPace";
import type { OfferFrom } from "../lib/helpers/generator/offerCheck";
import type { TradeHubSection } from "../app/hooks/useHubRouting";
import { leaguePickRounds } from "../lib/helpers/picks";
import { usePlayers } from "../lib/PlayersContext";
import { useLeague } from "../lib/LeagueContext";
import { useValues } from "../lib/ValuesContext";
import Tabs from "./ui/Tabs";
import TradeCalculator from "./tradeHub/TradeCalculator";
import TradeFinder from "./tradeHub/TradeFinder";
import TradeLog from "./tradeHub/TradeLog";
import TradeAttempts, { OpenOffers, type OpenAttemptAs } from "./tradeHub/TradeAttempts";
import WaitingOffers from "./tradeHub/WaitingOffers";
import PickValuesTab from "./draft/PickValuesTab";
import type { AskedTaps } from "./tradeHub/AskedTap";
import { useAuth } from "../lib/AuthContext";
import { useLeagueActivity, useOwnerAsks } from "../hooks/useOwnerBook";
import { useLeagueWants } from "../hooks/useLeagueWants";
import { useAcceptance } from "../hooks/useAcceptance";
import { useBoardBase } from "../hooks/useBoardBase";
import { useAllLeagueBoards, type PlayerSearch } from "../hooks/useAllLeagueBoards";
import { offerAttempt, type AllLeagueOffer } from "../lib/helpers/generator/allLeagues";
import { jobRiskPlayers, snapshotOfOffer, NO_SENSE_DAYS, type FeedbackEntry, type NoSenseAnswer } from "../lib/helpers/generator/noSense";
import { useFinderFeedback } from "../hooks/useFinderFeedback";
import { NEED_LABEL } from "../lib/helpers/owners/ownerWants";
import { noResponseAt, noResponseDays } from "../lib/helpers/acceptance/offerLog";
import { getSleeperLeagueOrder } from "../lib/helpers/leagueOrder";
import { leagueCrunch } from "../lib/helpers/generator/rosterCuts";
import AllLeaguesBoard from "./tradeHub/AllLeaguesBoard";
import FinderReportCardPanel from "./tradeHub/FinderReportCardPanel";
import MyTradeRecord from "./tradeHub/MyTradeRecord";
import { useLeagueDraftNight } from "../lib/DraftNightContext";
import { pickIsUsed } from "../lib/helpers/draftNight/draftNight";
import { rosterOwnerFromOverview } from "../lib/helpers/keptTrades";

// Stable empty defaults (spy views and tests don't pass these).
const NO_OVERVIEW: Record<string, LeagueOverviewEntry> = {};
const NO_SIMS: CommittedSimsByLeague = {};
const NO_SIM_CACHE: Record<string, Record<number, CachedSimRow>> = {};
const NO_ATTEMPTS: TradeAttempt[] = [];

/** Which leagues a tab shows: every one, or the selected league. */
type LeagueScope = "LEAGUE" | "ALL";

/** The two pills over a tab (every league, or the selected one), with a line on what is showing. `noLeague`: no
 *  league is selected, so there is none to narrow to. */
function ScopePills({ scope, onScope, allLabel, leagueLabel, note, noLeague = false }: {
  scope: LeagueScope; onScope: (scope: LeagueScope) => void; allLabel: string; leagueLabel: string; note: string; noLeague?: boolean;
}) {
  const pill = (active: boolean) => `h-[34px] rounded-[9px] border px-3.5 text-[13px] font-semibold transition ${active ? "border-ink-3 bg-selected text-ink" : "border-line-strong text-ink-2 hover:border-ink-3"}`;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div role="group" aria-label="Which leagues" className="flex flex-wrap gap-2">
        <button type="button" onClick={() => onScope("ALL")} aria-pressed={scope === "ALL"} className={pill(scope === "ALL")}>{allLabel}</button>
        <button
          type="button"
          onClick={() => onScope("LEAGUE")}
          aria-pressed={scope === "LEAGUE"}
          disabled={noLeague}
          title={noLeague ? "Pick a league in the sidebar to see it alone" : undefined}
          className={`max-w-[18rem] truncate disabled:cursor-not-allowed disabled:opacity-50 ${pill(scope === "LEAGUE")}`}
        >
          {leagueLabel}
        </button>
      </div>
      <span className="flex-1" />
      <span className="text-[12px] text-ink-3">{note}</span>
    </div>
  );
}

// ── Props ──────────────────────────────────────────────────────────────────
interface TradeHubProps {
  tradeHubSection: TradeHubSection;
  setTradeHubSection: (section: TradeHubSection) => void;
  leagues: SleeperLeague[];
  user: SleeperUser | null;
  allPicks: AugmentedPick[];
  calcOpponentRosterId: number | null;
  setCalcOpponentRosterId: (id: number | null) => void;
  loadingCalcValues: boolean;
  /** Offers discarded on the Finder's board: leagueId → the offer's key → when it stops applying. */
  discardedTrades: LeagueExpiringBlocks;
  discardFinderTrade: (leagueId: string, fingerprint: string, days?: number) => void;
  /** The user's stance on players (Want / Avoid / Lower than market / the holds), every league. */
  playerStances: PlayerStances;
  onSetPlayerStance: (playerId: string, stance: Stance | null) => void;
  /** Each owner's hold on one of his players, league by league (lib/helpers/generator/holds.ts). */
  ownerHolds: OwnerHolds;
  onSetOwnerHold: (leagueId: string, rosterId: number, playerId: string, hold: OwnerHold | null, lastWeek?: number) => void;
  openPlayer: (id: string) => void;
  loadUserTrades: (ownerId: string, bypass?: boolean) => void;
  tradeHubData: AnnotatedTrade[] | null;
  loadingTradeHub: boolean;
  tradeHubError: string | null;
  tradeHubUserId: string | null;
  /** The selected league's offer log (the whole log is `allTradeAttempts`). */
  tradeAttempts: TradeAttempt[];
  loadingTradeAttempts: boolean;
  tradeAttemptsError: string | null;
  tradeAttemptsLeagueId: string | null;
  onMarkAttempted: (attempt: Omit<TradeAttempt, "id" | "user_id" | "attempted_at" | "resolved_at">) => Promise<void>;
  onUpdateAttemptStatus: (id: string, status: TradeAttemptStatus, counterDetails?: string) => Promise<void>;
  onDeleteAttempt: (id: string) => Promise<void>;
  onLoadTradeAttempts: (leagueId: string) => Promise<void>;
  onRefreshDirection: () => void;
  leagueUpdating: boolean;
  ignoredOwnerIds: string[];
  toggleIgnoredOwner: (ownerId: string) => void;
  fcTrendData: FcTrendEntry[];
  nflState?: { week: number; season_type: string; season: string; display_week?: number } | null;
  /** Every league's rosters. */
  leagueOverviewData?: Record<string, LeagueOverviewEntry>;
  /** The user's whole offer log, every league. */
  allTradeAttempts?: TradeAttempt[];
  /** The Management Hub's rows (dues, paid years, the rule on dues for traded picks). Absent: no dues are read. */
  leagueMgmtData?: LeagueMgmtData;
  /** Every league's saved odds (the all-leagues board reads each league's Direction from them). */
  committedSimsByLeague?: CommittedSimsByLeague;
  leagueSimCache?: Record<string, Record<number, CachedSimRow>>;
  /** Make another league the selected one without leaving the Trade screen. */
  onSwitchLeague?: (leagueId: string) => void;
  /** "Find offers for them" on the League page's owner panel (site revamp R5): the Finder opens on that owner. */
  finderOwnerRequest?: { leagueId: string; rosterId: number; at: number } | null;
}

function TradeHub({
  tradeHubSection, setTradeHubSection,
  user, allPicks: leaguePicks,
  calcOpponentRosterId, setCalcOpponentRosterId,
  loadingCalcValues,
  discardedTrades, discardFinderTrade, playerStances, onSetPlayerStance, ownerHolds, onSetOwnerHold,
  openPlayer, loadUserTrades,
  tradeHubData, loadingTradeHub, tradeHubError, tradeHubUserId,
  tradeAttempts,
  onMarkAttempted, onUpdateAttemptStatus, onDeleteAttempt,
  onRefreshDirection,
  leagueUpdating,
  ignoredOwnerIds, toggleIgnoredOwner,
  nflState,
  fcTrendData,
  leagueOverviewData, allTradeAttempts, leagueMgmtData,
  leagues, committedSimsByLeague, leagueSimCache, onSwitchLeague,
  finderOwnerRequest = null,
}: TradeHubProps) {
  const players = usePlayers();
  const { selectedLeague, rosters, users } = useLeague();
  const { leagueAdjustedFcValues: calcFcValues, pickFcValues, marketPickFcValues, pickValueOverrides, savePickValueOverrides } = useValues();
  // Draft night (stage 29): a pick already made in the league's rookie draft can't be traded any more. The app's pick
  // pool keeps it until the draft is done, so the Calculator and the Finder read the pool without it.
  const draftNight = useLeagueDraftNight(selectedLeague?.league_id);
  const allPicks = useMemo(
    () => (draftNight ? leaguePicks.filter((p) => !pickIsUsed(draftNight, { season: Number(p.season), round: Number(p.round), rosterId: Number(p.roster_id) })) : leaguePicks),
    [leaguePicks, draftNight]
  );
  // The Pick Values tab shows every round a league of the user's drafts (FantasyCalc stops at 4).
  const pickValueRounds = useMemo(
    () => Math.max(
      ...leagues.map((l) => leaguePickRounds([], null, l.settings?.draft_rounds)),
      leaguePickRounds(leaguePicks, null),
      ...Object.values(leagueOverviewData ?? {}).map((entry) => leaguePickRounds(entry.picks ?? [], null)),
    ),
    [leagues, leaguePicks, leagueOverviewData]
  );
  const [calcGive, setCalcGive] = useState<string[]>([]);
  const [calcReceive, setCalcReceive] = useState<string[]>([]);
  const [calcGivePicks, setCalcGivePicks] = useState<string[]>([]);
  const [calcReceivePicks, setCalcReceivePicks] = useState<string[]>([]);
  const [calcSearchA, setCalcSearchA] = useState("");
  const [calcSearchB, setCalcSearchB] = useState("");
  const [calcShowAllPlayers, setCalcShowAllPlayers] = useState(false);
  // Who made the offer in the Calculator: the user, or the other owner (the received-offer checker, stage 26).
  const [calcFrom, setCalcFrom] = useState<OfferFrom>("me");
  // The Finder's offer last opened in the Calculator (lib/helpers/generator/suggestedOffer.ts): sent unchanged, it is
  // logged as the Finder's.
  const [calcSuggested, setCalcSuggested] = useState<string | null>(null);
  // The Finder's three filters live here so they hold while the user looks at another tab.
  const [finderPinnedPlayerId, setFinderPinnedPlayerId] = useState<string | null>(null);
  const [finderTargetOppRosterId, setFinderTargetOppRosterId] = useState<number | null>(null);
  const [finderTargetPlayerId, setFinderTargetPlayerId] = useState<string | null>(null);

  const [sessionMarked, setSessionMarked] = useState<Set<string>>(new Set());
  const autoMarkedRef = useRef<Set<string>>(new Set());
  const [viewRosterRosterId, setViewRosterRosterId] = useState<number | null>(null);
  const [now] = useState(() => Date.now());

  // The whole log when it has loaded (it is kept in step with every mark and answer), else the league's own rows.
  const log = allTradeAttempts && allTradeAttempts.length > 0 ? allTradeAttempts : tradeAttempts ?? NO_ATTEMPTS;

  // An offer of the user's with no answer turns into No Response after 2 days in season, 7 out of it (the user's
  // T-12), every league.
  const lapseDays = noResponseDays(nflState);
  useEffect(() => {
    const stale = log.filter((a) => {
      const at = noResponseAt(a, lapseDays);
      return at != null && Date.now() > at && !autoMarkedRef.current.has(a.id);
    });
    stale.forEach((a) => {
      autoMarkedRef.current.add(a.id);
      onUpdateAttemptStatus(a.id, "NO_RESPONSE");
    });
  }, [log, lapseDays, onUpdateAttemptStatus]);

  const handleSessionMark = (fp: string) => setSessionMarked((prev) => new Set([...prev, fp]));

  // What each owner here wants and has put up (site revamp R8: noted on the League page's owner panels), handed to
  // the acceptance read and, through it, to every board.
  const { supabaseUser } = useAuth();
  const ownerAsks = useOwnerAsks(supabaseUser?.id ?? null);
  const leagueWantsRead = useLeagueWants({ uid: supabaseUser?.id ?? null, needs: ownerAsks.needs, block: ownerAsks.block, asks: ownerAsks.notes, picks: allPicks });
  /** "Wants WR2, Picks · 2 on the block" for an owner's card (R9). */
  const wantsLine = useCallback((rosterId: number): string | null => {
    const team = leagueWantsRead.of(rosterId)?.team;
    if (!team) return null;
    const wants = [
      ...team.wants.needs.map((n) => NEED_LABEL[n]),
      ...team.needs.flatMap((n) => (!n.need && n.text ? [`“${n.text}”`] : [])),
    ];
    const block = team.block.length;
    if (wants.length === 0 && block === 0) return null;
    return [wants.length > 0 ? `Wants ${wants.join(", ")}` : null, block > 0 ? `${block} on the block` : null].filter(Boolean).join(" · ");
  }, [leagueWantsRead]);

  // Every offer marked as sent keeps the acceptance model's chance of a yes (Finder rework stage 23).
  const acceptance = useAcceptance(leagueOverviewData, leagueWantsRead.of);
  const { withPrediction } = acceptance;
  const markAttempted = useCallback<TradeHubProps["onMarkAttempted"]>(
    (attempt) => onMarkAttempted(withPrediction(attempt)), [onMarkAttempted, withPrediction]);

  const leagueId = selectedLeague?.league_id ? String(selectedLeague.league_id) : "";
  // Every roster's Roster Crunch, weighted up toward the deadline (the user, 12/03: consolidate before the offseason).
  const crunch = useMemo(() => leagueCrunch(leagueOverviewData?.[leagueId], players as Record<string, SleeperPlayer>, nflState), [leagueOverviewData, leagueId, players, nflState]);
  // The league's dues as the Management Hub has them (null: no row, the rule is assumed; undefined: not handed in).
  const mgmt = leagueMgmtData && leagueId ? leagueMgmtData[leagueId] ?? null : undefined;
  // Each league's activity grade (everything on record): in a D or F league no offer has the user pay dues ahead.
  const activity = useLeagueActivity(supabaseUser?.id, leagueOverviewData ?? NO_OVERVIEW);
  const gradeOf = useCallback((id: string): string | null => activity[id]?.grade ?? null, [activity]);
  const leagueGrade = leagueId ? gradeOf(leagueId) : null;

  // "He asked about him": the hand-noted owner asks, held here so a tap on a Finder card or in the Calculator counts
  // at once.
  const { notes: askNotes, addAsk, removeAsk } = ownerAsks;
  const asks = useMemo<AskedTaps>(() => {
    const has = (rosterId: number, ref: string) =>
      askNotes.some((n) => n.leagueId === leagueId && n.rosterId === rosterId && n.kind === "asked" && n.ref === ref);
    return {
      asked: has,
      toggle: (rosterId, ref) => { if (!leagueId) return; if (has(rosterId, ref)) removeAsk(leagueId, rosterId, "asked", ref); else addAsk(leagueId, rosterId, "asked", ref); },
    };
  }, [askNotes, leagueId, addAsk, removeAsk]);

  const orderedLeagues = useMemo(() => {
    const order = getSleeperLeagueOrder(leagues);
    return [...leagues].sort((a, b) => (order.get(String(a.league_id)) ?? 0) - (order.get(String(b.league_id)) ?? 0));
  }, [leagues]);
  const leagueNames = useMemo(() => new Map(leagues.map((l) => [String(l.league_id), l.name])), [leagues]);
  const leagueName = useCallback((id: string) => leagueNames.get(String(id)) ?? "A league you left", [leagueNames]);
  const rosterOwnerOf = useMemo(() => rosterOwnerFromOverview(leagueOverviewData), [leagueOverviewData]);

  const showCalculator = useCallback(() => {
    if (typeof document !== "undefined") document.getElementById("calculator")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  // A logged offer into the Calculator, its league made the selected one (stage 28a). `counter`: his answer to an
  // offer of the user's, entered as an offer the user got, starting from the offer's own pieces. `check`: the offer
  // as it is, read from its maker's side.
  const [calcCounterNote, setCalcCounterNote] = useState<string | null>(null);
  const openAttempt = useCallback((attempt: TradeAttempt, as: OpenAttemptAs) => {
    if (String(attempt.league_id) !== leagueId) onSwitchLeague?.(String(attempt.league_id));
    setCalcOpponentRosterId(Number(attempt.partner_roster_id));
    setCalcGive(attempt.give_players.map((p) => String(p.player_id)));
    setCalcReceive(attempt.receive_players.map((p) => String(p.player_id)));
    setCalcGivePicks(attempt.give_picks.map((p) => String(p.key)));
    setCalcReceivePicks(attempt.receive_picks.map((p) => String(p.key)));
    setCalcSearchA("");
    setCalcSearchB("");
    setCalcFrom(as === "counter" || attempt.initiated_by === "THEM" ? "them" : "me");
    setCalcSuggested(null);
    setCalcCounterNote(as === "counter"
      ? `${attempt.partner_name}’s counter to your offer of ${new Date(attempt.attempted_at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}. These are that offer’s pieces: change them to what they sent back. The call reads it as an offer you got. Then tap They sent this to log it, or Find a counter to answer it.`
      : null);
    setTradeHubSection("FIND");
    setTimeout(showCalculator, 50);
  }, [leagueId, onSwitchLeague, setCalcOpponentRosterId, setTradeHubSection, showCalculator]);
  const logReceived = useCallback(() => {
    setCalcGive([]); setCalcReceive([]); setCalcGivePicks([]); setCalcReceivePicks([]);
    setCalcFrom("them");
    setCalcSuggested(null);
    setCalcCounterNote(null);
    setTradeHubSection("FIND");
    setTimeout(showCalculator, 50);
  }, [setTradeHubSection, showCalculator]);
  const clearCounterNote = useCallback(() => setCalcCounterNote(null), []);

  // The board: every league with trading open (the default, R9's T-6), or this league's. The all-leagues run lives
  // here so a build under way carries on while the user looks at another tab.
  const [finderScope, setFinderScope] = useState<LeagueScope>("ALL");
  // An owner chosen on the League page: the Finder in that league, on that owner, once per request.
  const [takenOwnerRequest, setTakenOwnerRequest] = useState<number | null>(null);
  if (finderOwnerRequest && finderOwnerRequest.at !== takenOwnerRequest && finderOwnerRequest.leagueId === String(selectedLeague?.league_id ?? "")) {
    setTakenOwnerRequest(finderOwnerRequest.at);
    setFinderScope("LEAGUE");
    setFinderPinnedPlayerId(null);
    setFinderTargetPlayerId(null);
    setFinderTargetOppRosterId(finderOwnerRequest.rosterId);
  }
  const [allSearch, setAllSearch] = useState<PlayerSearch | null>(null);
  // How many offers the user has sent each owner lately, every league the two share (sendPace.ts): at a limit the
  // Finder shows one offer to him at a time, and every card to him says how many went out.
  const ownerOf = useCallback<OwnerOf>((lid, rosterId) => {
    const list = lid === leagueId ? rosters : leagueOverviewData?.[lid]?.rosters;
    return list?.find((r) => Number(r.roster_id) === Number(rosterId))?.owner_id ?? null;
  }, [leagueId, rosters, leagueOverviewData]);
  // Read on the screen's clock: an offer sent since it opened counts as sent today.
  const paceOf = useMemo(() => sendPace(log, ownerOf, now), [log, ownerOf, now]);
  const allLeagues = useAllLeagueBoards({
    enabled: tradeHubSection === "FIND" && finderScope === "ALL",
    leagues,
    leagueOverviewData: leagueOverviewData ?? NO_OVERVIEW,
    userId: user?.user_id ?? null,
    committedSimsByLeague: committedSimsByLeague ?? NO_SIMS,
    leagueSimCache: leagueSimCache ?? NO_SIM_CACHE,
    attempts: log,
    discards: discardedTrades,
    stances: playerStances,
    ownerHolds,
    paceOf,
    ignoredOwnerIds,
    mgmt: leagueMgmtData,
    gradeOf,
    nflState,
    fcTrendData,
    deals: acceptance.dealsIn,
    search: allSearch,
  });
  const openLeague = useCallback((id: string, focus?: AllLeagueOffer) => {
    if (id !== leagueId) onSwitchLeague?.(id);
    setFinderPinnedPlayerId(null);
    setFinderTargetOppRosterId(focus ? focus.partnerRosterId : null);
    const firstPlayer = focus?.get.find((p) => p.kind === "player");
    setFinderTargetPlayerId(firstPlayer && firstPlayer.kind === "player" ? firstPlayer.id : null);
    setFinderScope("LEAGUE");
  }, [leagueId, onSwitchLeague]);
  const sendFromAll = useCallback((o: AllLeagueOffer) => markAttempted(offerAttempt(o)), [markAttempted]);
  const discardFromAll = useCallback((o: AllLeagueOffer) => discardFinderTrade(o.leagueId, o.key), [discardFinderTrade]);
  // "Makes no sense" on an offer: the answer is saved, a player named as close to losing his job takes the Job at
  // risk stance (every league, to the season's end), and the offer leaves the board.
  const { save: saveFeedback, waiting: feedbackWaiting, stuck: feedbackStuck } = useFinderFeedback(supabaseUser?.id ?? null);
  const noSense = useCallback((entry: FeedbackEntry) => {
    saveFeedback(entry);
    for (const id of jobRiskPlayers(entry.answers)) onSetPlayerStance(id, "avoid");
    discardFinderTrade(entry.leagueId, entry.key, NO_SENSE_DAYS);
  }, [saveFeedback, onSetPlayerStance, discardFinderTrade]);
  const season = Number(nflState?.season) || null;
  const noSenseFromAll = useCallback((o: AllLeagueOffer, answers: NoSenseAnswer[]) => noSense({
    leagueId: o.leagueId, partnerRosterId: o.partnerRosterId, key: o.key, answers,
    offer: snapshotOfOffer(o, allLeagues.boards.find((b) => b.leagueId === o.leagueId) ?? null, season),
  }), [noSense, allLeagues.boards, season]);
  const openLeagues = allLeagues.boards.length > 0 ? allLeagues.boards.filter((b) => b.closed == null).length : allLeagues.leagueCount;

  // Offers sent to the user that still wait, every league; the selected league's are read by its engine.
  const waiting = useMemo(() => log.filter((a) => a.initiated_by === "THEM" && a.status === "PENDING")
    .sort((x, y) => Date.parse(y.attempted_at) - Date.parse(x.attempted_at)), [log]);
  const { input: boardBase, myRosterId, lastWeek } = useBoardBase({
    allPicks, fcTrendData, attempts: log, discardedTrades, playerStances, ownerHolds, ownerFacts: acceptance.owner, ignoredOwnerIds, mgmt, leagueGrade, crunch,
  });
  const setHold = useCallback((rosterId: number, playerId: string, hold: OwnerHold | null) => {
    if (leagueId) onSetOwnerHold(leagueId, rosterId, playerId, hold, lastWeek);
  }, [leagueId, onSetOwnerHold, lastWeek]);

  // History: every league (the default), or the selected one. The tab's count stays every league's.
  const [historyScope, setHistoryScope] = useState<LeagueScope>("ALL");
  const historyLeagueId = historyScope === "LEAGUE" && leagueId ? leagueId : null;
  const historyLog = useMemo(() => (historyLeagueId ? log.filter((a) => String(a.league_id) === historyLeagueId) : log), [log, historyLeagueId]);

  const myPickRosterId = rosters.find((r) => r.owner_id === user?.user_id)?.roster_id;

  return (
    <>
      <div className="w-full px-4 py-6 sm:px-6 lg:px-8">
        <h1 className="font-display text-[36px] font-bold uppercase leading-none tracking-[0.02em] text-ink">Trade</h1>
        <Tabs
          label="Trade"
          className="mb-5 mt-3.5"
          active={tradeHubSection}
          onSelect={setTradeHubSection}
          tabs={[
            { id: "FIND", label: "Find and build" },
            { id: "HISTORY", label: "History", count: waiting.length, countNote: "Offers sent to you waiting on an answer, every league" },
            { id: "PICK_VALUES", label: "Pick Values" },
          ]}
        />

        {tradeHubSection === "FIND" && (
          <>
            <ScopePills
              scope={finderScope}
              onScope={setFinderScope}
              allLabel={`All leagues with trading open${openLeagues ? ` · ${openLeagues}` : ""}`}
              leagueLabel={selectedLeague?.name ?? "This league"}
              note={finderScope === "ALL" ? "Best offers in every league, the most worth to you first" : "This league's board: pick an owner or a player below"}
            />

            <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(360px,1fr)] xl:items-start">
              <div className="min-w-0 space-y-4">
                <WaitingOffers
                  offers={waiting}
                  base={boardBase}
                  baseLeagueId={leagueId}
                  leagueName={leagueName}
                  myRosterId={myRosterId}
                  now={now}
                  onAnswer={onUpdateAttemptStatus}
                  onOpen={(a) => openAttempt(a, "check")}
                  onLogNew={logReceived}
                />
                <div className="flex items-baseline gap-3 pt-2">
                  <h2 className="text-base font-semibold text-ink">Best offers to send</h2>
                  <span className="text-[12px] text-ink-3">Most worth to you first</span>
                </div>
                {feedbackStuck && feedbackWaiting > 0 && (
                  <p className="rounded-[10px] border border-line-strong bg-ground px-3.5 py-2 text-[12px] text-gold" role="status">
                    {feedbackWaiting} “makes no sense” answer{feedbackWaiting === 1 ? " is" : "s are"} kept on this device and not saved to your account yet. They save on their own once migration 133 has been run in Supabase, or when you are back online.
                  </p>
                )}
                {finderScope === "ALL" ? (
                  <AllLeaguesBoard
                    state={allLeagues}
                    search={allSearch}
                    setSearch={setAllSearch}
                    leagueOverviewData={leagueOverviewData ?? NO_OVERVIEW}
                    userId={user?.user_id ?? null}
                    onSent={sendFromAll}
                    onDiscard={discardFromAll}
                    onNoSense={noSenseFromAll}
                    onOpen={(o) => openLeague(o.leagueId, o)}
                    onOpenLeague={(id) => openLeague(id)}
                    paceOf={paceOf}
                    ownerOf={ownerOf}
                  />
                ) : (
                  <TradeFinder
                    finderPinnedPlayerId={finderPinnedPlayerId}
                    setFinderPinnedPlayerId={setFinderPinnedPlayerId}
                    finderTargetOppRosterId={finderTargetOppRosterId}
                    setFinderTargetOppRosterId={setFinderTargetOppRosterId}
                    finderTargetPlayerId={finderTargetPlayerId}
                    setFinderTargetPlayerId={setFinderTargetPlayerId}
                    allPicks={allPicks}
                    user={user}
                    loadingCalcValues={loadingCalcValues}
                    attempts={log}
                    discardedTrades={discardedTrades}
                    discardFinderTrade={discardFinderTrade}
                    onNoSense={noSense}
                    playerStances={playerStances}
                    onSetPlayerStance={onSetPlayerStance}
                    ownerHolds={ownerHolds}
                    onSetOwnerHold={setHold}
                    paceOf={paceOf}
                    ownerFacts={acceptance.owner}
                    onRefreshDirection={onRefreshDirection}
                    leagueUpdating={leagueUpdating}
                    ignoredOwnerIds={ignoredOwnerIds}
                    nflState={nflState}
                    openPlayer={openPlayer}
                    onMarkAttempted={markAttempted}
                    setViewRosterRosterId={setViewRosterRosterId}
                    fcTrendData={fcTrendData}
                    setTradeHubSection={setTradeHubSection}
                    setCalcOpponentRosterId={setCalcOpponentRosterId}
                    setCalcGive={setCalcGive}
                    setCalcReceive={setCalcReceive}
                    setCalcGivePicks={setCalcGivePicks}
                    setCalcReceivePicks={setCalcReceivePicks}
                    setCalcSearchA={setCalcSearchA}
                    setCalcSearchB={setCalcSearchB}
                    setCalcSuggested={setCalcSuggested}
                    mgmt={mgmt}
                    leagueGrade={leagueGrade}
                    asks={asks}
                    wantsLine={wantsLine}
                    onShowCalculator={showCalculator}
                    crunch={crunch}
                  />
                )}
              </div>

              <aside id="calculator" aria-label="Calculator" className="min-w-0 scroll-mt-4 xl:sticky xl:top-4">
                <TradeCalculator
                  fcTrendData={fcTrendData}
                  calcOpponentRosterId={calcOpponentRosterId}
                  setCalcOpponentRosterId={setCalcOpponentRosterId}
                  calcGive={calcGive}
                  setCalcGive={setCalcGive}
                  calcReceive={calcReceive}
                  setCalcReceive={setCalcReceive}
                  calcGivePicks={calcGivePicks}
                  setCalcGivePicks={setCalcGivePicks}
                  calcReceivePicks={calcReceivePicks}
                  setCalcReceivePicks={setCalcReceivePicks}
                  calcSearchA={calcSearchA}
                  setCalcSearchA={setCalcSearchA}
                  calcSearchB={calcSearchB}
                  setCalcSearchB={setCalcSearchB}
                  calcShowAllPlayers={calcShowAllPlayers}
                  setCalcShowAllPlayers={setCalcShowAllPlayers}
                  loadingCalcValues={loadingCalcValues}
                  allPicks={allPicks}
                  user={user}
                  onMarkAttempted={markAttempted}
                  sessionMarked={sessionMarked}
                  onSessionMark={handleSessionMark}
                  openPlayer={openPlayer}
                  ignoredOwnerIds={ignoredOwnerIds}
                  toggleIgnoredOwner={toggleIgnoredOwner}
                  readAcceptance={acceptance.read}
                  attempts={log}
                  discardedTrades={discardedTrades}
                  playerStances={playerStances}
                  ownerHolds={ownerHolds}
                  ownerFacts={acceptance.owner}
                  calcFrom={calcFrom}
                  setCalcFrom={setCalcFrom}
                  calcSuggested={calcSuggested}
                  setCalcSuggested={setCalcSuggested}
                  mgmt={mgmt}
                  leagueGrade={leagueGrade}
                  counterNote={calcCounterNote}
                  onClearCounterNote={clearCounterNote}
                  asks={asks}
                  leagues={orderedLeagues}
                  onSwitchLeague={onSwitchLeague}
                  crunch={crunch}
                  // The app hands in Sleeper's whole state (HubRouter); this screen's own prop names only the fields it read before S7.
                  nflState={(nflState ?? null) as SleeperNFLState | null}
                />
              </aside>
            </div>
          </>
        )}

        {tradeHubSection === "HISTORY" && (
          <div className="space-y-6">
            <ScopePills
              scope={historyLeagueId ? "LEAGUE" : "ALL"}
              onScope={setHistoryScope}
              noLeague={!leagueId}
              allLabel="All leagues"
              leagueLabel={selectedLeague?.name ?? "This league"}
              note={historyLeagueId ? "This league's open offers, offer log and completed trades" : "Every league's open offers, offer log and completed trades"}
            />
            <OpenOffers
              attempts={historyLog}
              noResponseDays={lapseDays}
              now={now}
              leagueName={leagueName}
              onUpdateAttemptStatus={onUpdateAttemptStatus}
              onOpenInCalculator={openAttempt}
              oneLeague={historyLeagueId != null}
            />
            <MyTradeRecord
              uid={supabaseUser?.id ?? null}
              leagueOverviewData={leagueOverviewData ?? NO_OVERVIEW}
              myOwnerId={user?.user_id ?? null}
              selectedLeagueId={leagueId || null}
              leagueId={historyLeagueId}
            />
            <FinderReportCardPanel attempts={historyLog} oneLeague={historyLeagueId != null} />
            <TradeAttempts
              attempts={log}
              leagueId={historyLeagueId}
              leagueName={leagueName}
              onUpdateAttemptStatus={onUpdateAttemptStatus}
              onDeleteAttempt={onDeleteAttempt}
              onOpenInCalculator={openAttempt}
            />
            <TradeLog
              tradeHubData={tradeHubData}
              loadingTradeHub={loadingTradeHub}
              tradeHubError={tradeHubError}
              tradeHubUserId={tradeHubUserId}
              user={user}
              loadUserTrades={loadUserTrades}
              onMarkAttempted={markAttempted}
              uid={supabaseUser?.id ?? null}
              rosterOwnerOf={rosterOwnerOf}
              leagueId={historyLeagueId}
            />
          </div>
        )}

        {tradeHubSection === "PICK_VALUES" && (
          <PickValuesTab
            marketPickFcValues={marketPickFcValues}
            pickFcValues={pickFcValues}
            pickValueOverrides={pickValueOverrides}
            savePickValueOverrides={savePickValueOverrides}
            allPicks={leaguePicks}
            myRosterId={myPickRosterId}
            rounds={pickValueRounds}
          />
        )}
      </div>

      {/* An owner's roster, from his name on a Finder card */}
      {viewRosterRosterId !== null && (() => {
        const roster = rosters.find((r) => r.roster_id === viewRosterRosterId);
        const ownerName = roster ? (users[roster.owner_id] || `Team ${roster.roster_id}`) : `Team ${viewRosterRosterId}`;
        const posOrder: Record<string, number> = { QB: 0, RB: 1, WR: 2, TE: 3 };
        const rosterPlayers = (roster?.players ?? [])
          .map((pid) => ({ pid, p: players[pid], val: (calcFcValues as Record<string, number>)[pid] ?? 0 }))
          .sort((a, b) => {
            const pa = posOrder[a.p?.position ?? ""] ?? 4;
            const pb = posOrder[b.p?.position ?? ""] ?? 4;
            return pa !== pb ? pa - pb : b.val - a.val;
          });
        return (
          <div role="dialog" aria-modal="true" aria-label={`${ownerName}'s roster`} className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={() => setViewRosterRosterId(null)}>
            <div className="absolute inset-0 bg-black/70" aria-hidden="true" />
            <div className="relative flex max-h-[80vh] w-full max-w-md flex-col rounded-[14px] border border-line bg-card shadow-2xl" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between border-b border-line px-5 py-4">
                <div>
                  <div className="text-base font-semibold text-ink">{ownerName}</div>
                  <div className="mt-0.5 text-[12px] text-ink-3">{rosterPlayers.length} players</div>
                </div>
                <button onClick={() => setViewRosterRosterId(null)} className="text-lg leading-none text-ink-3 transition hover:text-ink" aria-label="Close roster">✕</button>
              </div>
              <div className="flex-1 space-y-1 overflow-y-auto px-4 py-3">
                {rosterPlayers.length === 0 && <p className="py-4 text-center text-[13px] text-ink-3">No players found</p>}
                {rosterPlayers.map(({ pid, p, val }) => (
                  <div key={pid} className="flex items-center justify-between gap-2 rounded-lg bg-raised px-3 py-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <button onClick={() => openPlayer(pid)} className="truncate text-left text-sm text-ink transition hover:underline">{p?.full_name ?? pid}</button>
                      {p && <span className="shrink-0 text-[12px] text-ink-3">{p.position}{p.team ? ` · ${p.team}` : ""}{p.age ? ` · ${p.age}` : ""}</span>}
                    </div>
                    <span className="flex shrink-0 items-center gap-2">
                      {leagueId && viewRosterRosterId !== myPickRosterId && (
                        <OwnerHoldPicker
                          entry={activeOwnerHold(ownerHolds[leagueId], viewRosterRosterId, pid, now)}
                          onChange={(hold) => setHold(viewRosterRosterId, pid, hold)}
                          playerName={p?.full_name ?? pid}
                          ownerName={ownerName}
                          now={now}
                        />
                      )}
                      <span className="text-[12px] tabular-nums text-ink-2">{val > 0 ? val.toLocaleString() : "—"}</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        );
      })()}
    </>
  );
}

export default React.memo(TradeHub);
