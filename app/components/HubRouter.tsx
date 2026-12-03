"use client";
import React from "react";
import dynamic from "next/dynamic";
import type { MainTab } from "../../lib/hubs";
import { getCurrentNflWeek } from "../../lib/helpers/season";
import Dashboard from "../../components/Dashboard";
import type { DashboardLeagueEntry } from "../../components/Dashboard/TeamSummaryGrid";
import AlertsPage from "../../components/AlertsPage";
import ManagementHub from "../../components/ManagementHub";
import GamedayHub from "../../components/GamedayHub";
import TodoHub from "../../components/TodoHub";
import ErrorBoundary from "../../components/ErrorBoundary";
import { AllOpenTradesPanel } from "./modals/AllOpenTradesPanel";
import type { AlertsFeedTab, DataHubTab, GamedayHubTab, TodoView } from "../hooks/useHubRouting";
import type { TodoDoneMark } from "../hooks/useTodoDone";
import type { ActionAppTab, ActionItem, DoneRecord, LeagueStepSession } from "../../lib/helpers/actionQueue";
import type { SimRunWait } from "../../lib/helpers/simRunReadiness";
import type {
  SleeperPlayer, SleeperLeague, SleeperRoster,
  SleeperNFLState, SleeperUser, SleeperDraft, SleeperDraftPick,
  AugmentedPick, LeagueOverviewEntry, HistoricalSnapshot,
  LeagueMateView, CommittedSimsByLeague, CachedSimRow, RookieBoardPlayer,
  GamedayMatchup, GamedayDashboardEntry,
  TradeAttempt, TradeAttemptStatus, FcTrendEntry, PredictedPick, DraftPoolRanks,
  LeagueHubTab, ProjectionRow, SimulationTeamRow, SimRunProgress,
  LeagueMgmtData, CommPaymentsData, LeagueSafeLinks,
  LeagueExpiringBlocks,
  TeamGameState, LeagueLineupStatus,
} from "../../lib/types";
import type { LineupAvailability } from "../../lib/helpers/lineupAvailability";
import type { LineupProjections } from "../hooks/useLineupProjections";
import type { SimModel } from "../../lib/projections/simModel";
import type { AnnotatedTrade } from "../../hooks/useUserTrades";
import type { PlayerUsage } from "../../hooks/usePlayerStats";
import type { DashboardAlert, LeagueTransaction, InjuryReportPlayer } from "../../components/AlertsPage/alertsPageHelpers";
import type { LoadLeagueOverviewOpts } from "../../hooks/useLeagueOverview";
import type { LiveDraftOrderView } from "../../hooks/useLiveDraftLeagueOrder";
import type { DraftPredictionView } from "../../lib/helpers/draftPrediction";
import type { DraftBoardProspect } from "../../lib/helpers/draftBoard";
import type { MgmtHubTab } from "../../hooks/useManagementState";
import type { SimOdds } from "../../lib/helpers/direction/appDirections";
import type { StandingRow, AnnotatedTransaction } from "../../components/LeagueHub/leagueHubTypes";
import type { ShareEntry } from "../../components/DataHub/dataHubTypes";
import type { PlayerStances, Stance } from "../../lib/helpers/generator/stances";

// ── Hub loading skeleton ───────────────────────────────────────────────────
function HubSkeleton() {
  return (
    <div className="max-w-6xl mx-auto px-4 py-6 space-y-4 animate-pulse">
      <div className="h-16 rounded-2xl bg-gray-800/60" />
      <div className="h-10 rounded-xl bg-gray-800/40 w-1/3" />
      <div className="h-64 rounded-2xl bg-gray-800/30" />
    </div>
  );
}

const DraftHub = dynamic(() => import("../../components/DraftHub"), { ssr: false, loading: HubSkeleton });
const DataHub = dynamic(() => import("../../components/DataHub"), { ssr: false, loading: HubSkeleton });
const LeagueHub = dynamic(() => import("../../components/LeagueHub"), { ssr: false, loading: HubSkeleton });
const TradeHub = dynamic(() => import("../../components/TradeHub"), { ssr: false, loading: HubSkeleton });
const ScoutingHub = dynamic(() => import("../../components/ScoutingHub"), { ssr: false, loading: HubSkeleton });
const UserScoutHub = dynamic(() => import("../../components/UserScoutHub"), { ssr: false, loading: HubSkeleton });
const ProjectionsHub = dynamic(() => import("../../components/ProjectionsHub"), { ssr: false, loading: HubSkeleton });

// ── Props ────────────────────────────────────────────────────────────────────
interface HubRouterProps {
  // Navigation
  mainTab: MainTab;
  dataHubTab: DataHubTab;
  setMainTab: (tab: MainTab) => void;

  // User / league
  user: SleeperUser | null;
  username: string;
  setUsername: React.Dispatch<React.SetStateAction<string>>;
  leagues: SleeperLeague[];
  players: Record<string, SleeperPlayer>;
  allPicks: AugmentedPick[];
  picks: AugmentedPick[];
  nflState: SleeperNFLState | null;
  selectedLeague: SleeperLeague | null;
  setSelectedLeague: (league: SleeperLeague | null) => void;

  // Sleeper connect (Dashboard)
  connectLoading: boolean;
  connectError: string;
  connectSuccess: string;
  connectSleeper: () => void;

  // Alerts Hub
  visibleDashboardAlerts: DashboardAlert[];
  actionableDashboardAlerts: DashboardAlert[];
  dismissDashboardAlert: (alertId: string) => void;
  leagueTransactions: LeagueTransaction[];
  loadingTransactions: boolean;
  refreshTransactions: () => Promise<void>;
  injuryReportPlayers: InjuryReportPlayer[];
  refreshInjuryReport: () => Promise<void>;
  refreshingInjuryReport: boolean;
  allTradeAttempts: TradeAttempt[];
  allLeagueData: DashboardLeagueEntry[];
  loadLeagueOverview: (opts?: LoadLeagueOverviewOpts) => Promise<void>;
  loadingLeagueOverview: boolean;
  refreshRosterOverview: () => Promise<void>;
  refreshingRosterOverview: boolean;
  onNavigateToAttempts: (leagueId: string) => void;
  onNavigateToLeague: (leagueId: string) => void;
  /** Make another league the selected one without leaving the screen (the Finder's All leagues board). */
  onSwitchLeague: (leagueId: string) => void;
  onOpenRosterOverview: () => void;
  onOpenCrossLeaguePlayers: () => void;
  onOpenInjuryReport: () => void;
  onOpenAllTrades: () => void;
  showAllOpenTrades: boolean;
  setShowAllOpenTrades: (show: boolean) => void;
  alertsFeedTab: AlertsFeedTab;
  setAlertsFeedTab: (tab: AlertsFeedTab) => void;

  // To-Do hub
  todoItems: ActionItem[];
  todoDone: Record<string, DoneRecord>;
  markTodoDone: (marks: TodoDoneMark[]) => void;
  undoTodoDone: (key: string) => void;
  todoView: TodoView;
  setTodoView: (view: TodoView) => void;
  todoFocusPlayerId: string | null;
  /** Players with a To-Do move still open — the Injury Report's "See moves" link. */
  todoPlayerIds: Set<string>;
  onSeeTodoMoves: (playerId: string) => void;
  /** Open in app — also starts a run through the leagues needing attention (useLeagueStepper). */
  onOpenTodoLeague: (leagueId: string, tab: ActionAppTab) => void;
  refreshTodo: () => Promise<void>;
  refreshingTodo: boolean;
  /** The open run through the leagues needing attention — the League Hub bar shows during one. */
  leagueStepSession: LeagueStepSession | null;
  stepLeague: (dir: 1 | -1) => boolean;
  endLeagueStepping: () => void;
  backToTodo: () => void;

  // League Hub
  leagueHubTab: LeagueHubTab;
  setLeagueHubTab: (tab: LeagueHubTab) => void;
  activeLeagueHubGroup: { id: string; label: string; tabs: Array<{ id: LeagueHubTab; label: string }> };
  standings: StandingRow[];
  committedSimsByLeague: CommittedSimsByLeague;
  leagueSimCache: Record<string, Record<number, CachedSimRow>>;
  simQueue: string[];
  simProgress: SimRunProgress | null;
  simRunWait: SimRunWait | null;
  loadingActivity: boolean;
  loadingLeagueWeeklyMatchups: boolean;
  activityTransactions: AnnotatedTransaction[];
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  leagueOverviewLoaded: boolean;
  leagueOverviewError: string | null;
  leagueOverviewUpdatedAt: number | null;
  leagueLineupStatus: Record<string, LeagueLineupStatus | null>;
  lineupAvailability: LineupAvailability;
  /** Stage 12: consensus or the model in the lineup tools (the toggle, the model's week, its simulated games). */
  lineupProjections: LineupProjections;
  /** What the lineup tools read this week: the model's rows when it's on, else the consensus. */
  lineupProjectionData: ProjectionRow[];
  /** The projection model for the Simulator when the lineup tools use it (stage 13); User Scout's sims read it. */
  simModel: SimModel | null;
  selectedLeagueMateProfilesView: LeagueMateView[];
  ignoredOwnerIds: string[];
  toggleIgnoredOwner: (ownerId: string) => void;
  freeAgents: SleeperPlayer[];
  loadingCalcValues: boolean;
  calcValuesError: string | null;
  loadingDraftRefresh: boolean;
  rookies: RookieBoardPlayer[];
  draftedPlayerIds: Set<string>;
  loadRoster: (league: SleeperLeague) => void;
  loadRedraftValues: () => void;
  loadUserTrades: (ownerId: string, bypass?: boolean) => void;
  saveSimulationToSupabase: (leagueId: string, rows: SimulationTeamRow[]) => void;
  handleRunAllSims: () => void;
  refreshDraftBoard: () => Promise<void>;
  openPlayer: (id: string) => void;
  /** The player whose Projections Hub page a tap on his name asked for (openPlayer), until the hub opens it. */
  playerPageRequest: { id: string } | null;
  onPlayerPageTaken: () => void;
  setCalcOpponentRosterId: (id: number | null) => void;
  setTradeHubSection: (section: "CALCULATOR" | "FINDER" | "TRADE_LOG" | "ATTEMPTS") => void;

  // Gameday Hub
  gamedayWeek: number;
  gamedayMatchupCards: GamedayMatchup[];
  loadingGamedayMatchups: boolean;
  selectedGamedayMatchup: GamedayMatchup | null;
  setSelectedGamedayMatchupId: (id: number | null) => void;
  onRefreshGamedaySnapshot: () => void;
  gamedayMatchupsUpdatedAt: number | null;
  gamedayDashboardUpdatedAt: number | null;
  gamedayLive: boolean;
  gamedayHubTab: GamedayHubTab;
  setGamedayHubTab: (tab: GamedayHubTab) => void;
  gamedayDashboardEntries: GamedayDashboardEntry[];
  loadingGamedayDashboard: boolean;
  onRefreshGamedayDashboard: () => void;
  shares: Record<string, ShareEntry>;
  totalLeagues: number;
  loadingAllLeagueData: boolean;
  shareSearch: string;
  setShareSearch: (s: string) => void;
  sharePosition: string;
  setSharePosition: (pos: string) => void;

  // Data Hub
  setDataHubTab: (tab: DataHubTab) => void;
  redraftError: string | null;
  projectionData: ProjectionRow[];
  scheduleByTeam: Record<string, TeamGameState>;
  projectionWeek: number;
  /** The daily value baseline (the Dashboard's value movers). */
  historicalSnapshot: HistoricalSnapshot | null;

  // Draft Hub
  draftHubSection: "BOARD" | "ALL_DRAFTS" | "BIG_BOARD" | "HISTORY" | "PICK_VALUES" | "HISTORICAL" | "FORMATS";
  setDraftHubSection: (s: "BOARD" | "ALL_DRAFTS" | "BIG_BOARD" | "HISTORY" | "PICK_VALUES" | "HISTORICAL" | "FORMATS") => void;
  myDraftSlotPicks: Record<string, string>;
  setMyDraftSlotPicks: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  draftSlotEditing: string | null;
  setDraftSlotEditing: (slot: string | null) => void;
  draftSlotSearchQuery: string;
  setDraftSlotSearchQuery: (query: string) => void;
  draftSettings: SleeperDraft | null;
  draftPicks: SleeperDraftPick[];
  draftOrder: Record<string, number>;
  predictedDraftPicks: Record<string, PredictedPick>;
  draftPoolRanks: DraftPoolRanks;
  topAvailableRookies: RookieBoardPlayer[];
  boardRookies: RookieBoardPlayer[];
  myPickList: RookieBoardPlayer[];
  /** The user's draft board (Scouting prospects in OVR order): All My Drafts orders it per league. */
  draftBoardProspects: DraftBoardProspect[];
  /** All My Drafts: open one league's draft on the Live Draft Board. */
  onOpenLiveDraft: (leagueId: string) => void;
  /** The order the live draft's board is in: the drafting league's view, or OVR until it loads. */
  liveDraftOrderView: LiveDraftOrderView;
  draftPredictionView: DraftPredictionView;

  // Trade Hub
  tradeHubSection: "CALCULATOR" | "FINDER" | "TRADE_LOG" | "ATTEMPTS";
  calcOpponentRosterId: number | null;
  /** The selected league's Roster Crunch list (players who have to be cut or traded). */
  selectedLeagueDangerIds: readonly string[];
  // Offers discarded on the Trade Finder's board (the offer's key, for a fixed window).
  discardedTrades: LeagueExpiringBlocks;
  discardFinderTrade: (leagueId: string, fingerprint: string) => void;
  /** The user's stance on players (Want / Avoid / Selling / Keep), every league. */
  playerStances: PlayerStances;
  setPlayerStance: (playerId: string, stance: Stance | null) => void;
  tradeHubData: AnnotatedTrade[] | null;
  loadingTradeHub: boolean;
  tradeHubError: string | null;
  tradeHubUserId: string | null;
  tradeAttempts: TradeAttempt[];
  loadingTradeAttempts: boolean;
  tradeAttemptsError: string | null;
  tradeAttemptsLeagueId: string | null;
  markTradeAttempted: (attempt: Omit<TradeAttempt, "id" | "user_id" | "attempted_at" | "resolved_at">) => Promise<void>;
  updateAttemptStatus: (id: string, status: TradeAttemptStatus, counterDetails?: string) => Promise<void>;
  deleteAttempt: (id: string) => Promise<void>;
  loadTradeAttempts: (leagueId: string) => Promise<void>;
  onRefreshDirection: () => void;
  /** Trade Finder "Update league" in progress (fresh rosters + this league's sim). */
  leagueUpdating: boolean;
  playerStats: Record<string, { avgTargets: number; avgCarries: number; snapPct: number; gamesPlayed: number; recentTargets?: number; recentCarries?: number; recentSnapPct?: number; targetTrend?: number; carryTrend?: number; snapTrend?: number }> | null;
  fcTrendData: FcTrendEntry[];

  // Management Hub
  mgmtHubTab: MgmtHubTab;
  setMgmtHubTab: (tab: MgmtHubTab) => void;
  leagueBylaws: Record<string, string>;
  saveLeagueBylaws: (leagueId: string, text: string) => void;
  leagueSafeLinks: LeagueSafeLinks;
  saveLeagueSafeLink: (leagueId: string, season: number, url: string) => Promise<boolean>;
  leagueMgmtData: LeagueMgmtData;
  setLeagueMgmtData: React.Dispatch<React.SetStateAction<LeagueMgmtData>>;
  commPaymentsData: CommPaymentsData;
  setCommPaymentsData: React.Dispatch<React.SetStateAction<CommPaymentsData>>;
  commToolsLeagueId: string;
  setCommToolsLeagueId: (id: string) => void;
  commToolsRosters: SleeperRoster[];
  setCommToolsRosters: (rosters: SleeperRoster[]) => void;
  commToolsUsers: Record<string, SleeperUser>;
  setCommToolsUsers: (users: Record<string, SleeperUser>) => void;
  loadingCommToolsRosters: boolean;
  setLoadingCommToolsRosters: (loading: boolean) => void;
  // The one-league page (site revamp R5).
  leagueOpen: string[] | null;
  setLeagueOpen: (open: string[] | null) => void;
  selectedLeagueOdds: SimOdds | null;
  userAvatars: Record<string, string | null>;
  finderOwnerRequest: { leagueId: string; rosterId: number; at: number } | null;
  openFinderForOwner: (leagueId: string, rosterId: number) => void;
}

// ── Component ────────────────────────────────────────────────────────────────
export function HubRouter({
  mainTab, dataHubTab, setMainTab,
  user, username, setUsername, leagues, players, allPicks, picks,
  nflState, selectedLeague, setSelectedLeague,
  connectLoading, connectError, connectSuccess, connectSleeper,
  visibleDashboardAlerts, actionableDashboardAlerts,
  dismissDashboardAlert, leagueTransactions, loadingTransactions, refreshTransactions,
  injuryReportPlayers, refreshInjuryReport, refreshingInjuryReport, allTradeAttempts, allLeagueData,
  loadLeagueOverview, loadingLeagueOverview, refreshRosterOverview, refreshingRosterOverview,
  onNavigateToAttempts, onNavigateToLeague, onSwitchLeague,
  onOpenRosterOverview, onOpenCrossLeaguePlayers, onOpenInjuryReport, onOpenAllTrades,
  showAllOpenTrades, setShowAllOpenTrades, alertsFeedTab, setAlertsFeedTab,
  todoItems, todoDone, markTodoDone, undoTodoDone, todoView, setTodoView, todoFocusPlayerId, todoPlayerIds,
  onSeeTodoMoves, onOpenTodoLeague, refreshTodo, refreshingTodo,
  leagueStepSession, stepLeague, endLeagueStepping, backToTodo,
  leagueHubTab, setLeagueHubTab, activeLeagueHubGroup, standings,
  committedSimsByLeague, leagueSimCache, simQueue, simProgress, simRunWait,
  loadingActivity, loadingLeagueWeeklyMatchups,
  activityTransactions, leagueOverviewData, leagueOverviewLoaded, leagueOverviewError,
  leagueOverviewUpdatedAt,
  leagueLineupStatus,
  lineupAvailability,
  lineupProjections,
  lineupProjectionData,
  simModel,
  selectedLeagueMateProfilesView, ignoredOwnerIds, toggleIgnoredOwner,
  freeAgents, loadingCalcValues, calcValuesError, loadingDraftRefresh, rookies, draftedPlayerIds,
  loadRoster, loadRedraftValues, loadUserTrades,
  saveSimulationToSupabase, handleRunAllSims, refreshDraftBoard,
  openPlayer, playerPageRequest, onPlayerPageTaken, setCalcOpponentRosterId, setTradeHubSection,
  gamedayWeek, gamedayMatchupCards, loadingGamedayMatchups, selectedGamedayMatchup,
  setSelectedGamedayMatchupId, onRefreshGamedaySnapshot, gamedayMatchupsUpdatedAt, gamedayDashboardUpdatedAt, gamedayLive,
  gamedayHubTab, setGamedayHubTab, gamedayDashboardEntries, loadingGamedayDashboard, onRefreshGamedayDashboard,
  shares, totalLeagues, loadingAllLeagueData, shareSearch, setShareSearch, sharePosition, setSharePosition,
  setDataHubTab,
  redraftError,
  projectionData, scheduleByTeam, projectionWeek, historicalSnapshot,
  draftHubSection, setDraftHubSection, myDraftSlotPicks, setMyDraftSlotPicks,
  draftSlotEditing, setDraftSlotEditing, draftSlotSearchQuery, setDraftSlotSearchQuery,
  draftSettings, draftPicks, draftOrder, predictedDraftPicks, draftPoolRanks,
  topAvailableRookies, boardRookies, myPickList, liveDraftOrderView, draftPredictionView, draftBoardProspects, onOpenLiveDraft,
  tradeHubSection, calcOpponentRosterId,
  selectedLeagueDangerIds,
  discardedTrades, discardFinderTrade, playerStances, setPlayerStance,
  tradeHubData, loadingTradeHub, tradeHubError, tradeHubUserId,
  tradeAttempts, loadingTradeAttempts, tradeAttemptsError, tradeAttemptsLeagueId,
  markTradeAttempted, updateAttemptStatus, deleteAttempt, loadTradeAttempts,
  onRefreshDirection, leagueUpdating,
  playerStats, fcTrendData,
  mgmtHubTab, setMgmtHubTab, leagueMgmtData, setLeagueMgmtData,
  commPaymentsData, setCommPaymentsData, commToolsLeagueId, setCommToolsLeagueId,
  commToolsRosters, setCommToolsRosters, commToolsUsers, setCommToolsUsers,
  loadingCommToolsRosters, setLoadingCommToolsRosters,
  leagueBylaws, saveLeagueBylaws,
  leagueSafeLinks, saveLeagueSafeLink,
  leagueOpen, setLeagueOpen, selectedLeagueOdds, userAvatars, finderOwnerRequest, openFinderForOwner,
}: HubRouterProps) {
  // Stable, so the memoized Draft Hub doesn't re-render on every router render.
  const openScoutingHub = React.useCallback(() => setMainTab("SCOUTING_HUB"), [setMainTab]);
  // The League page's Format part edits on the Management screen.
  const openManagement = React.useCallback((tab: MgmtHubTab) => { setMgmtHubTab(tab); setMainTab("MANAGEMENT_HUB"); }, [setMgmtHubTab, setMainTab]);

  return (
    <>
      {/* One width rule (site revamp R1): every screen fills the space beside the league
          sidebar, with the same padding; the screens set it on their own outer box, and the
          Data Hub (which has none) gets it here. */}
      <div className={mainTab === "DATA_HUB" ? "w-full px-4 py-6 sm:px-6 lg:px-8" : ""}>
{mainTab === "DASHBOARD" && (
  <>
    <>
  {!user && (
    <div className="px-4 pt-6 sm:px-6 lg:px-8">
      <div className="flex gap-2">
        <input
          className="p-2 rounded bg-gray-800 w-full"
          placeholder="Enter Sleeper username"
          value={username}
          onChange={(e) => {
            setUsername(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !connectLoading) connectSleeper();
          }}
        />
        <button
          onClick={connectSleeper}
          disabled={connectLoading}
          className="bg-blue-600 px-4 rounded disabled:opacity-60"
        >
          {connectLoading ? "Connecting..." : "Connect"}
        </button>
      </div>
      {connectError && <div className="mt-2 text-sm text-red-400">{connectError}</div>}
      {!connectError && connectSuccess && <div className="mt-2 text-sm text-emerald-400">{connectSuccess}</div>}
    </div>
  )}

  <Dashboard
    username={user?.display_name || ""}
    onNavigate={setMainTab}
    allLeagueData={allLeagueData}
    loadingAllLeagueData={loadingAllLeagueData}
    injuryReportPlayers={injuryReportPlayers}
    allTradeAttempts={allTradeAttempts}
    visibleDashboardAlerts={visibleDashboardAlerts}
    actionableDashboardAlerts={actionableDashboardAlerts}
    historicalSnapshot={historicalSnapshot}
    onDismissAlert={dismissDashboardAlert}
    onSelectLeague={onNavigateToLeague}
    leagueOverviewData={leagueOverviewData}
    committedSimsByLeague={committedSimsByLeague}
    leagueSimCache={leagueSimCache}
    leagueMgmtData={leagueMgmtData}
    onOpenRosterOverview={onOpenRosterOverview}
    onOpenCrossLeaguePlayers={onOpenCrossLeaguePlayers}
    onOpenAllTrades={onOpenAllTrades}
    onOpenInjuryReport={onOpenInjuryReport}
  />
</>
  </>
)}
        {mainTab === "ALERTS" && (
          <ErrorBoundary label="Alerts Hub">
          <AlertsPage
            alerts={visibleDashboardAlerts}
            actionableAlerts={actionableDashboardAlerts}
            onDismissAlert={dismissDashboardAlert}
            leagueTransactions={leagueTransactions}
            loadingTransactions={loadingTransactions}
            refreshTransactions={refreshTransactions}
            players={players}
            injuryReportPlayers={injuryReportPlayers}
            refreshInjuryReport={refreshInjuryReport}
            refreshingInjuryReport={refreshingInjuryReport}
            currentNFLWeek={nflState?.season_type === "regular" ? Number(nflState?.week || 0) : 0}
            allTradeAttempts={allTradeAttempts}
            allLeagues={leagues}
            onNavigateToAttempts={onNavigateToAttempts}
            feedTab={alertsFeedTab}
            setFeedTab={setAlertsFeedTab}
            todoPlayerIds={todoPlayerIds}
            onSeeTodoMoves={onSeeTodoMoves}
          />
          </ErrorBoundary>
        )}
        {mainTab === "TODO" && (
          <ErrorBoundary label="To-Do">
          <TodoHub
            user={user}
            leagues={leagues}
            players={players}
            leagueOverviewData={leagueOverviewData}
            committedSimsByLeague={committedSimsByLeague}
            leagueSimCache={leagueSimCache}
            items={todoItems}
            done={todoDone}
            onMarkDone={markTodoDone}
            onUndoDone={undoTodoDone}
            view={todoView}
            setView={setTodoView}
            focusPlayerId={todoFocusPlayerId}
            isInSeason={getCurrentNflWeek(nflState) > 0}
            lineupReady={Object.keys(leagueLineupStatus).length > 0}
            overviewLoaded={leagueOverviewLoaded}
            loadingOverview={loadingLeagueOverview}
            updatedAt={leagueOverviewUpdatedAt}
            refreshing={refreshingTodo || refreshingRosterOverview}
            onRefresh={refreshTodo}
            onOpenInApp={onOpenTodoLeague}
          />
          </ErrorBoundary>
        )}
        {/* LEAGUE HUB */}
        {mainTab === "LEAGUES" && (
          <ErrorBoundary label="League Hub">
          <LeagueHub
            leagueOpen={leagueOpen}
            setLeagueOpen={setLeagueOpen}
            selectedLeagueOdds={selectedLeagueOdds}
            userAvatars={userAvatars}
            allTradeAttempts={allTradeAttempts}
            commPaymentsData={commPaymentsData}
            leagueBylaws={leagueBylaws}
            leagueSafeLinks={leagueSafeLinks}
            openFinderForOwner={openFinderForOwner}
            onOpenManagement={openManagement}
            leagueHubTab={leagueHubTab}
            setLeagueHubTab={setLeagueHubTab}
            activeLeagueHubGroup={activeLeagueHubGroup}
            leagues={leagues}
            user={user}
            leagueMgmtData={leagueMgmtData}
            standings={standings}
            setSelectedLeague={setSelectedLeague}
            picks={picks}
            allPicks={allPicks}
            committedSimsByLeague={committedSimsByLeague}
            leagueSimCache={leagueSimCache}
            simQueue={simQueue}
            simProgress={simProgress}
            simRunWait={simRunWait}
            loadingActivity={loadingActivity}
            loadingLeagueWeeklyMatchups={loadingLeagueWeeklyMatchups}
            activityTransactions={activityTransactions}
            leagueOverviewData={leagueOverviewData}
            loadingLeagueOverview={loadingLeagueOverview}
            leagueOverviewLoaded={leagueOverviewLoaded}
            leagueOverviewError={leagueOverviewError}
            leagueOverviewUpdatedAt={leagueOverviewUpdatedAt}
            refreshRosterOverview={refreshRosterOverview}
            refreshingRosterOverview={refreshingRosterOverview}
            leagueLineupStatus={leagueLineupStatus}
            lineupAvailability={lineupAvailability}
            lineupProjections={lineupProjections}
            lineupProjectionData={lineupProjectionData}
            selectedLeagueMateProfilesView={selectedLeagueMateProfilesView}
            nflState={nflState}
            scheduleByTeam={scheduleByTeam}
            freeAgents={freeAgents}
            loadRoster={loadRoster}
            loadLeagueOverview={loadLeagueOverview}
            loadRedraftValues={loadRedraftValues}
            onSaveSim={saveSimulationToSupabase}
            handleRunAllSims={handleRunAllSims}
            openPlayer={openPlayer}
            playerStances={playerStances}
            onSetPlayerStance={setPlayerStance}
            dangerIds={selectedLeagueDangerIds}
            selectedLeagueId={selectedLeague?.league_id ?? null}
            stepSession={leagueStepSession}
            onStepLeague={stepLeague}
            onEndStepping={endLeagueStepping}
            onBackToTodo={backToTodo}
          />
          </ErrorBoundary>
        )}

        {/* USER SCOUT — read-only lookup of any Sleeper user's leagues */}
        {mainTab === "USER_SCOUT" && (
          <ErrorBoundary label="User Scout">
          <UserScoutHub
            players={players}
            nflState={nflState}
            projectionData={projectionData}
            projectionWeek={projectionWeek}
            playerStats={playerStats as Record<string, PlayerUsage> | null}
            rookies={rookies}
            simModel={simModel}
          />
          </ErrorBoundary>
        )}

        {mainTab === "PROJECTIONS" && (
          <ErrorBoundary label="Projections Hub">
          <ProjectionsHub
            leagues={leagues}
            allLeagueData={allLeagueData}
            players={players}
            pageRequest={playerPageRequest}
            onPageRequestTaken={onPlayerPageTaken}
            lineupProjections={lineupProjections}
          />
          </ErrorBoundary>
        )}

        {mainTab === "GAMEDAY_HUB" && (
          <ErrorBoundary label="Gameday Hub">
          <GamedayHub
            leagues={leagues}
            loadRoster={loadRoster}
            gamedayHubTab={gamedayHubTab}
            setGamedayHubTab={setGamedayHubTab}
            gamedayWeek={gamedayWeek}
            gamedayMatchupCards={gamedayMatchupCards}
            loadingGamedayMatchups={loadingGamedayMatchups}
            selectedGamedayMatchup={selectedGamedayMatchup}
            setSelectedGamedayMatchupId={setSelectedGamedayMatchupId}
            onRefreshGamedaySnapshot={onRefreshGamedaySnapshot}
            gamedayMatchupsUpdatedAt={gamedayMatchupsUpdatedAt}
            gamedayDashboardUpdatedAt={gamedayDashboardUpdatedAt}
            gamedayLive={gamedayLive}
            openPlayer={openPlayer}
            gamedayDashboardEntries={gamedayDashboardEntries}
            loadingGamedayDashboard={loadingGamedayDashboard}
            onRefreshGamedayDashboard={onRefreshGamedayDashboard}
            committedSimsByLeague={committedSimsByLeague}
            leagueSimCache={leagueSimCache}
            lineupProjections={lineupProjections}
          />
          </ErrorBoundary>
        )}


        {/* DATA HUB TAB */}
        {mainTab === "DATA_HUB" && (
          <ErrorBoundary label="Data Hub">
          <DataHub
            dataHubTab={dataHubTab}
            setDataHubTab={setDataHubTab}
            shares={shares}
            totalLeagues={totalLeagues}
            loadingAllLeagueData={loadingAllLeagueData}
            shareSearch={shareSearch}
            setShareSearch={setShareSearch}
            sharePosition={sharePosition}
            setSharePosition={setSharePosition}
            calcValuesError={calcValuesError}
            openPlayer={openPlayer}
            redraftError={redraftError}
            currentNflWeek={getCurrentNflWeek(nflState)}
          />
          </ErrorBoundary>
        )}
{mainTab === "DRAFT" && (
  <ErrorBoundary label="Draft Hub">
  <DraftHub
    draftHubSection={draftHubSection}
    setDraftHubSection={setDraftHubSection}
    myDraftSlotPicks={myDraftSlotPicks}
    setMyDraftSlotPicks={setMyDraftSlotPicks}
    draftSlotEditing={draftSlotEditing}
    setDraftSlotEditing={setDraftSlotEditing}
    draftSlotSearchQuery={draftSlotSearchQuery}
    setDraftSlotSearchQuery={setDraftSlotSearchQuery}
    user={user}
    draftSettings={draftSettings}
    draftPicks={draftPicks}
    draftOrder={draftOrder}
    allPicks={allPicks}
    boardRookies={boardRookies}
    myPickList={myPickList}
    draftedPlayerIds={draftedPlayerIds}
    predictedDraftPicks={predictedDraftPicks}
    draftPoolRanks={draftPoolRanks}
    topAvailableRookies={topAvailableRookies}
    liveDraftOrderView={liveDraftOrderView}
    draftPredictionView={draftPredictionView}
    refreshDraftBoard={refreshDraftBoard}
    loadingDraftRefresh={loadingDraftRefresh}
    leagues={leagues}
    nflState={nflState}
    onOpenScouting={openScoutingHub}
    leagueOverviewData={leagueOverviewData}
    draftBoardProspects={draftBoardProspects}
    onOpenLiveDraft={onOpenLiveDraft}
  />
  </ErrorBoundary>
)}

      </div>
{/* ── TRADE HUB TAB ────────────────────────────────────────────────── */}
{mainTab === "TRADE_HUB" && (
  <ErrorBoundary label="Trade Hub">
  <TradeHub
    finderOwnerRequest={finderOwnerRequest}
    tradeHubSection={tradeHubSection}
    setTradeHubSection={setTradeHubSection}
    leagues={leagues}
    user={user}
    allPicks={allPicks}
    calcOpponentRosterId={calcOpponentRosterId}
    setCalcOpponentRosterId={setCalcOpponentRosterId}
    loadingCalcValues={loadingCalcValues}
    discardedTrades={discardedTrades}
    discardFinderTrade={discardFinderTrade}
    playerStances={playerStances}
    onSetPlayerStance={setPlayerStance}
    openPlayer={openPlayer}
    loadUserTrades={loadUserTrades}
    tradeHubData={tradeHubData}
    loadingTradeHub={loadingTradeHub}
    tradeHubError={tradeHubError}
    tradeHubUserId={tradeHubUserId}
    tradeAttempts={tradeAttempts}
    loadingTradeAttempts={loadingTradeAttempts}
    tradeAttemptsError={tradeAttemptsError}
    tradeAttemptsLeagueId={tradeAttemptsLeagueId}
    onMarkAttempted={markTradeAttempted}
    onUpdateAttemptStatus={updateAttemptStatus}
    onDeleteAttempt={deleteAttempt}
    onLoadTradeAttempts={loadTradeAttempts}
    onRefreshDirection={onRefreshDirection}
    leagueUpdating={leagueUpdating}
    ignoredOwnerIds={ignoredOwnerIds}
    toggleIgnoredOwner={toggleIgnoredOwner}
    nflState={nflState}
    fcTrendData={fcTrendData}
    leagueOverviewData={leagueOverviewData}
    allTradeAttempts={allTradeAttempts}
    leagueMgmtData={leagueMgmtData}
    committedSimsByLeague={committedSimsByLeague}
    leagueSimCache={leagueSimCache}
    onSwitchLeague={onSwitchLeague}
  />
  </ErrorBoundary>
)}

{/* ── MANAGEMENT HUB TAB ──────────────────────────────────────────── */}
{mainTab === "MANAGEMENT_HUB" && (
  <ErrorBoundary label="Management Hub">
  <ManagementHub
    mgmtHubTab={mgmtHubTab}
    setMgmtHubTab={setMgmtHubTab}
    leagueBylaws={leagueBylaws}
    saveLeagueBylaws={saveLeagueBylaws}
    leagueSafeLinks={leagueSafeLinks}
    saveLeagueSafeLink={saveLeagueSafeLink}
    leagues={leagues}
    leagueMgmtData={leagueMgmtData}
    setLeagueMgmtData={setLeagueMgmtData}
    commPaymentsData={commPaymentsData}
    setCommPaymentsData={setCommPaymentsData}
    commToolsLeagueId={commToolsLeagueId}
    setCommToolsLeagueId={setCommToolsLeagueId}
    commToolsRosters={commToolsRosters}
    setCommToolsRosters={setCommToolsRosters}
    commToolsUsers={commToolsUsers}
    setCommToolsUsers={setCommToolsUsers}
    loadingCommToolsRosters={loadingCommToolsRosters}
    setLoadingCommToolsRosters={setLoadingCommToolsRosters}
  />
  </ErrorBoundary>
)}

{/* ── SCOUTING HUB TAB ──────────────────────────────────────────── */}
{mainTab === "SCOUTING_HUB" && (
  <ErrorBoundary label="Scouting Hub">
    <ScoutingHub />
  </ErrorBoundary>
)}

      {/* ── All Open Trades Panel (Dashboard's Open Trades stat tile) ── */}
      {showAllOpenTrades && (
        <AllOpenTradesPanel
          attempts={allTradeAttempts}
          allLeagues={leagues}
          onUpdateAttemptStatus={updateAttemptStatus}
          onDeleteAttempt={deleteAttempt}
          onNavigateToAttempts={onNavigateToAttempts}
          onClose={() => setShowAllOpenTrades(false)}
        />
      )}
    </>
  );
}
