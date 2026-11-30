"use client";
import React from "react";
import dynamic from "next/dynamic";
import { isWideHub, type MainTab } from "../../lib/hubs";
import { getCurrentNflWeek } from "../../lib/helpers/season";
import Dashboard from "../../components/Dashboard";
import type { DashboardLeagueEntry } from "../../components/Dashboard/TeamSummaryGrid";
import AlertsPage from "../../components/AlertsPage";
import ManagementHub from "../../components/ManagementHub";
import GamedayHub from "../../components/GamedayHub";
import TodoHub from "../../components/TodoHub";
import ErrorBoundary from "../../components/ErrorBoundary";
import { ExposureModal } from "./modals/ExposureModal";
import { DraftScoutModal } from "./modals/DraftScoutModal";
import type { DraftScoutPatterns } from "./modals/DraftScoutModal";
import { TradeHubOpponentModal } from "./modals/TradeHubOpponentModal";
import { PlayerProfilePanel } from "./modals/PlayerProfilePanel";
import { AllOpenTradesPanel } from "./modals/AllOpenTradesPanel";
import type { AlertsFeedTab, GamedayHubTab, TodoView } from "../hooks/useHubRouting";
import type { TodoDoneMark } from "../hooks/useTodoDone";
import type { ActionAppTab, ActionItem, DoneRecord, LeagueStepSession } from "../../lib/helpers/actionQueue";
import type { SimRunWait } from "../../lib/helpers/simRunReadiness";
import type {
  SleeperPlayer, SleeperLeague, SleeperRoster,
  SleeperNFLState, SleeperUser, SleeperDraft, SleeperDraftPick,
  AugmentedPick, LeagueOverviewEntry, HistoricalSnapshot,
  LeagueMateView, CommittedSimsByLeague, CachedSimRow, RookieBoardPlayer,
  GamedayMatchup, GamedayDashboardEntry, WatchlistEntry,
  TradeAttempt, TradeAttemptStatus, FcTrendEntry, PredictedPick, DraftPoolRanks,
  LeagueHubTab, ProjectionRow, SimulationTeamRow, SimRunProgress,
  LeagueMgmtData, CommPaymentsData, LeagueSafeLinks, TradePartnerRanking,
  AssetDisposition, LeagueAssetDispositions, LeagueExpiringBlocks,
  TeamGameState, LeagueLineupStatus,
} from "../../lib/types";
import type { LineupAvailability } from "../../lib/helpers/lineupAvailability";
import type { LineupProjections } from "../hooks/useLineupProjections";
import type { SimModel } from "../../lib/projections/simModel";
import type { AnnotatedTrade } from "../../hooks/useUserTrades";
import type { PlayerUsage } from "../../hooks/usePlayerStats";
import type { DashboardAlert, LeagueTransaction, InjuryReportPlayer } from "../../components/AlertsPage/alertsPageHelpers";
import type { ExposureData } from "../../hooks/useUserExposure";
import type { DraftScoutLeague } from "../../hooks/useDraftScout";
import type { LoadLeagueOverviewOpts } from "../../hooks/useLeagueOverview";
import type { LiveDraftOrderView } from "../../hooks/useLiveDraftLeagueOrder";
import type { DraftPredictionView } from "../../lib/helpers/draftPrediction";
import type { DraftBoardProspect } from "../../lib/helpers/draftBoard";
import type { MgmtHubTab } from "../../hooks/useManagementState";
import type { StandingRow, AnnotatedTransaction } from "../../components/LeagueHub/leagueHubTypes";
import type { ShareEntry } from "../../components/DataHub/dataHubTypes";
import type { PersonalSignal } from "../../lib/helpers/personalRankings";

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

// ── Local types ──────────────────────────────────────────────────────────────
type DataHubTabId = "RANKINGS" | "VALUE_TRENDS" | "PROJECTIONS" | "STAT_PROJECTIONS" | "LEAGUEMATES" | "DEPTH_CHARTS" | "CONTRACTS" | "MY_SHARES" | "ROSTER_CHECK" | "COMPARE";

// ── Props ────────────────────────────────────────────────────────────────────
interface HubRouterProps {
  // Navigation
  mainTab: MainTab;
  dataHubTab: DataHubTabId;
  setMainTab: (tab: MainTab) => void;

  // User / league
  user: SleeperUser | null;
  username: string;
  setUsername: React.Dispatch<React.SetStateAction<string>>;
  leagues: SleeperLeague[];
  players: Record<string, SleeperPlayer>;
  allPicks: AugmentedPick[];
  picks: AugmentedPick[];
  users: Record<string, string>;
  rosters: SleeperRoster[];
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
  watchlistEntries: WatchlistEntry[];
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
  onOpenRosterOverview: () => void;
  onOpenCrossLeaguePlayers: () => void;
  onOpenInjuryReport: () => void;
  onOpenAllTrades: () => void;
  onOpenValueTrends: () => void;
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
  leagueNotes: Record<string, string>;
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
  loadUserExposure: (ownerId: string) => void;
  loadDraftScout: (userId: string) => void;
  saveLeagueNote: (leagueId: string, text: string) => void;
  saveSimulationToSupabase: (leagueId: string, rows: SimulationTeamRow[]) => void;
  handleRunAllSims: () => void;
  refreshDraftBoard: () => Promise<void>;
  setPlayerProfileId: (id: string | null) => void;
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
  setProjectionWeek: (week: number) => void;
  setProjectionLoaded: (loaded: boolean) => void;
  loadProjections: (week: number | "season", extraSources?: string[]) => void;
  shares: Record<string, ShareEntry>;
  totalLeagues: number;
  loadingAllLeagueData: boolean;
  shareSearch: string;
  setShareSearch: (s: string) => void;
  sharePosition: string;
  setSharePosition: (pos: string) => void;

  // Data Hub
  setDataHubTab: (tab: DataHubTabId) => void;
  /** Personal-ranking-derived disposition map; feeds the Trade Finder's tuned scoring (Phase 2 swap). */
  finderDispositions: Record<string, { sell: string; buy: string }>;
  /** Personal-ranking-derived raw signal map; the Finder's block predicates read it directly (Stage 6). */
  finderSignals: Record<string, PersonalSignal>;
  /** Raw personal-vs-consensus rank delta per player (vsMkt); shown on the Finder cards. */
  finderRankGaps: Record<string, number>;
  personalOrdering: string[];
  savePersonalOrdering: (next: string[]) => void;
  loadingRedraft: boolean;
  redraftError: string | null;
  projectionData: ProjectionRow[];
  setProjectionData: React.Dispatch<React.SetStateAction<ProjectionRow[]>>;
  scheduleByTeam: Record<string, TeamGameState>;
  projectionPosFilter: string;
  setProjectionPosFilter: (pos: string) => void;
  projectionWeek: number;
  projectionSeasonYear: number | null;
  projectionSourceStatus: Record<string, boolean>;
  loadingProjections: boolean;
  projectionUsesSeasonFallback: boolean;
  enabledExtraSources: string[];
  toggleExtraSource: (id: string) => void;
  selectedUserId: string | null;
  setSelectedUserId: (id: string | null) => void;
  externalShares: ExposureData | null;
  loadingShares: boolean;
  exposureError: string | null;
  historicalSnapshot: HistoricalSnapshot | null;
  saveSnapshotNow: () => Promise<void>;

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
  selectedLeagueDraftHasOccurred: boolean;
  leaguePlayerTags: LeagueAssetDispositions;
  handleSetAssetDisposition: (leagueId: string, assetId: string, disposition: AssetDisposition | null) => void;
  // Personal, time-boxed Trade Finder suppressions: a player the user doesn't want to see
  // suggested (independent of the opponent's own SELL_NO/SELL_OK tag above), and a discarded
  // suggested-trade fingerprint that shouldn't resurface for a fixed window.
  noInterestPlayers: LeagueExpiringBlocks;
  setNoInterest: (leagueId: string, playerId: string, days: number | null) => void;
  discardedTrades: LeagueExpiringBlocks;
  discardFinderTrade: (leagueId: string, fingerprint: string) => void;
  leagueMateProfileByRosterId: Map<number, LeagueMateView>;
  tradePartnerRankings: TradePartnerRanking[];
  tradeHubData: AnnotatedTrade[] | null;
  loadingTradeHub: boolean;
  tradeHubError: string | null;
  tradeHubUserId: string | null;
  setTradeHubUserId: React.Dispatch<React.SetStateAction<string | null>>;
  setTradeHubData: React.Dispatch<React.SetStateAction<AnnotatedTrade[] | null>>;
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
  buyLowPlayerIds: string[];
  playerStats: Record<string, { avgTargets: number; avgCarries: number; snapPct: number; gamesPlayed: number; recentTargets?: number; recentCarries?: number; recentSnapPct?: number; targetTrend?: number; carryTrend?: number; snapTrend?: number }> | null;
  fcTrendData: FcTrendEntry[];
  loadingFcTrends: boolean;
  refreshFcTrends: () => void;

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

  // Draft Scout Modal
  draftScoutUserId: string | null;
  clearDraftScout: () => void;
  loadingDraftScout: boolean;
  draftScoutData: DraftScoutLeague[] | null;
  draftScoutPatterns: DraftScoutPatterns | null;

  // Player Profile Panel
  playerProfileId: string | null;
  calcFcValues: Record<string, number>;
  leagueAdjustedRedraftValues: Record<string, number>;
  playerNotes: Record<string, string>;
  savePlayerNote: (playerId: string, text: string) => void;

  // Exposure Modal
  myPlayerSet: Set<string>;
}

// ── Component ────────────────────────────────────────────────────────────────
export function HubRouter({
  mainTab, dataHubTab, setMainTab,
  user, username, setUsername, leagues, players, allPicks, picks, users, rosters,
  nflState, selectedLeague, setSelectedLeague,
  connectLoading, connectError, connectSuccess, connectSleeper,
  visibleDashboardAlerts, actionableDashboardAlerts, watchlistEntries,
  dismissDashboardAlert, leagueTransactions, loadingTransactions, refreshTransactions,
  injuryReportPlayers, refreshInjuryReport, refreshingInjuryReport, allTradeAttempts, allLeagueData,
  loadLeagueOverview, loadingLeagueOverview, refreshRosterOverview, refreshingRosterOverview,
  onNavigateToAttempts, onNavigateToLeague,
  onOpenRosterOverview, onOpenCrossLeaguePlayers, onOpenInjuryReport, onOpenAllTrades, onOpenValueTrends,
  showAllOpenTrades, setShowAllOpenTrades, alertsFeedTab, setAlertsFeedTab,
  todoItems, todoDone, markTodoDone, undoTodoDone, todoView, setTodoView, todoFocusPlayerId, todoPlayerIds,
  onSeeTodoMoves, onOpenTodoLeague, refreshTodo, refreshingTodo,
  leagueStepSession, stepLeague, endLeagueStepping, backToTodo,
  leagueHubTab, setLeagueHubTab, activeLeagueHubGroup, standings,
  committedSimsByLeague, leagueSimCache, simQueue, simProgress, simRunWait,
  loadingActivity, loadingLeagueWeeklyMatchups,
  leagueNotes, activityTransactions, leagueOverviewData, leagueOverviewLoaded, leagueOverviewError,
  leagueOverviewUpdatedAt,
  leagueLineupStatus,
  lineupAvailability,
  lineupProjections,
  lineupProjectionData,
  simModel,
  selectedLeagueMateProfilesView, ignoredOwnerIds, toggleIgnoredOwner,
  freeAgents, loadingCalcValues, calcValuesError, loadingDraftRefresh, rookies, draftedPlayerIds,
  loadRoster, loadRedraftValues, loadUserTrades, loadUserExposure, loadDraftScout,
  saveLeagueNote, saveSimulationToSupabase, handleRunAllSims, refreshDraftBoard,
  setPlayerProfileId, setCalcOpponentRosterId, setTradeHubSection,
  gamedayWeek, gamedayMatchupCards, loadingGamedayMatchups, selectedGamedayMatchup,
  setSelectedGamedayMatchupId, onRefreshGamedaySnapshot, gamedayMatchupsUpdatedAt, gamedayDashboardUpdatedAt, gamedayLive,
  gamedayHubTab, setGamedayHubTab, gamedayDashboardEntries, loadingGamedayDashboard, onRefreshGamedayDashboard,
  setProjectionWeek, setProjectionLoaded, loadProjections,
  shares, totalLeagues, loadingAllLeagueData, shareSearch, setShareSearch, sharePosition, setSharePosition,
  setDataHubTab,
  finderDispositions, finderSignals, finderRankGaps, personalOrdering, savePersonalOrdering, loadingRedraft, redraftError,
  projectionData, setProjectionData, projectionPosFilter, setProjectionPosFilter, scheduleByTeam,
  projectionWeek, projectionSeasonYear, projectionSourceStatus, loadingProjections, projectionUsesSeasonFallback,
  enabledExtraSources, toggleExtraSource,
  selectedUserId, setSelectedUserId, externalShares, loadingShares, exposureError, historicalSnapshot, saveSnapshotNow,
  draftHubSection, setDraftHubSection, myDraftSlotPicks, setMyDraftSlotPicks,
  draftSlotEditing, setDraftSlotEditing, draftSlotSearchQuery, setDraftSlotSearchQuery,
  draftSettings, draftPicks, draftOrder, predictedDraftPicks, draftPoolRanks,
  topAvailableRookies, boardRookies, myPickList, liveDraftOrderView, draftPredictionView, draftBoardProspects, onOpenLiveDraft,
  tradeHubSection, calcOpponentRosterId,
  selectedLeagueDraftHasOccurred,
  leaguePlayerTags, handleSetAssetDisposition,
  noInterestPlayers, setNoInterest, discardedTrades, discardFinderTrade,
  leagueMateProfileByRosterId,
  tradePartnerRankings,
  tradeHubData, loadingTradeHub, tradeHubError, tradeHubUserId, setTradeHubUserId, setTradeHubData,
  tradeAttempts, loadingTradeAttempts, tradeAttemptsError, tradeAttemptsLeagueId,
  markTradeAttempted, updateAttemptStatus, deleteAttempt, loadTradeAttempts,
  onRefreshDirection, leagueUpdating, buyLowPlayerIds,
  playerStats, fcTrendData, loadingFcTrends, refreshFcTrends,
  mgmtHubTab, setMgmtHubTab, leagueMgmtData, setLeagueMgmtData,
  commPaymentsData, setCommPaymentsData, commToolsLeagueId, setCommToolsLeagueId,
  commToolsRosters, setCommToolsRosters, commToolsUsers, setCommToolsUsers,
  loadingCommToolsRosters, setLoadingCommToolsRosters,
  leagueBylaws, saveLeagueBylaws,
  leagueSafeLinks, saveLeagueSafeLink,
  draftScoutUserId, clearDraftScout, loadingDraftScout, draftScoutData, draftScoutPatterns,
  playerProfileId, calcFcValues, leagueAdjustedRedraftValues, playerNotes, savePlayerNote,
  myPlayerSet,
}: HubRouterProps) {
  // Stable, so the memoized Draft Hub doesn't re-render on every router render.
  const openScoutingHub = React.useCallback(() => setMainTab("SCOUTING_HUB"), [setMainTab]);

  return (
    <>
      <div className={
        isWideHub(mainTab)
          ? ""
          : (mainTab === "DATA_HUB" && (dataHubTab === "DEPTH_CHARTS" || dataHubTab === "CONTRACTS"))
            ? "w-full px-6 py-6"
            : "max-w-3xl mx-auto p-6"
      }>
{mainTab === "DASHBOARD" && (
  <>
    <>
  {!user && (
    <div className="mb-6">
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
    onOpenValueTrends={onOpenValueTrends}
  />
</>
  </>
)}
        {mainTab === "ALERTS" && (
          <ErrorBoundary label="Alerts Hub">
          <AlertsPage
            alerts={visibleDashboardAlerts}
            actionableAlerts={actionableDashboardAlerts}
            watchlistEntries={watchlistEntries}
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
            leagueNotes={leagueNotes}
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
            ignoredOwnerIds={ignoredOwnerIds}
            toggleIgnoredOwner={toggleIgnoredOwner}
            nflState={nflState}
            scheduleByTeam={scheduleByTeam}
            freeAgents={freeAgents}
            personalOrdering={personalOrdering}
            loadingCalcValues={loadingCalcValues}
            loadRoster={loadRoster}
            loadLeagueOverview={loadLeagueOverview}
            loadRedraftValues={loadRedraftValues}
            saveLeagueNote={saveLeagueNote}
            onSaveSim={saveSimulationToSupabase}
            handleRunAllSims={handleRunAllSims}
            setPlayerProfileId={setPlayerProfileId}
            leaguePlayerTags={leaguePlayerTags}
            onSetAssetDisposition={handleSetAssetDisposition}
            noInterestPlayers={noInterestPlayers}
            onSetNoInterest={setNoInterest}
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
            onOpenPlayer={setPlayerProfileId}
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
            setPlayerProfileId={setPlayerProfileId}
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
            loadingCalcValues={loadingCalcValues}
            calcValuesError={calcValuesError}
            personalOrdering={personalOrdering}
            savePersonalOrdering={savePersonalOrdering}
            setPlayerProfileId={setPlayerProfileId}
            loadingRedraft={loadingRedraft}
            redraftError={redraftError}
            projectionData={projectionData}
            setProjectionData={setProjectionData}
            projectionPosFilter={projectionPosFilter}
            setProjectionPosFilter={setProjectionPosFilter}
            projectionWeek={projectionWeek}
            setProjectionWeek={setProjectionWeek}
            setProjectionLoaded={setProjectionLoaded}
            loadProjections={loadProjections}
            projectionSeasonYear={projectionSeasonYear}
            projectionSourceStatus={projectionSourceStatus}
            loadingProjections={loadingProjections}
            projectionUsesSeasonFallback={projectionUsesSeasonFallback}
            enabledExtraSources={enabledExtraSources}
            toggleExtraSource={toggleExtraSource}
            leagues={leagues}
            user={user}
            loadUserExposure={loadUserExposure}
            selectedUserId={selectedUserId}
            externalShares={externalShares}
            loadingShares={loadingShares}
            historicalSnapshot={historicalSnapshot}
            onSaveSnapshot={saveSnapshotNow}
            fcTrendData={fcTrendData}
            loadingFcTrends={loadingFcTrends}
            onRefreshFcTrends={refreshFcTrends}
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
    loadDraftScout={loadDraftScout}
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
  {/* Phase 2: the Finder's buy/sell opinion comes from the personal-ranking signal
      map (finderDispositions for the tuned scoring, finderSignals for the block
      predicates), not the manual dropdowns — those still render in DataHub until
      Phase 3 removes them. */}
  <TradeHub
    tradeHubSection={tradeHubSection}
    setTradeHubSection={setTradeHubSection}
    setMainTab={setMainTab}
    setDataHubTab={setDataHubTab}
    leagues={leagues}
    user={user}
    allPicks={allPicks}
    calcOpponentRosterId={calcOpponentRosterId}
    setCalcOpponentRosterId={setCalcOpponentRosterId}
    selectedLeagueDraftHasOccurred={selectedLeagueDraftHasOccurred}
    loadingCalcValues={loadingCalcValues}
    playerDispositions={finderDispositions}
    finderSignals={finderSignals}
    finderRankGaps={finderRankGaps}
    leaguePlayerTags={leaguePlayerTags}
    onSetAssetDisposition={handleSetAssetDisposition}
    noInterestPlayers={noInterestPlayers}
    onSetNoInterest={setNoInterest}
    discardedTrades={discardedTrades}
    discardFinderTrade={discardFinderTrade}
    leagueMateProfileByRosterId={leagueMateProfileByRosterId}
    selectedLeagueMateProfilesView={selectedLeagueMateProfilesView}
    tradePartnerRankings={tradePartnerRankings}
    setPlayerProfileId={setPlayerProfileId}
    loadUserExposure={loadUserExposure}
    loadUserTrades={loadUserTrades}
    historicalSnapshot={historicalSnapshot}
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
    buyLowPlayerIds={buyLowPlayerIds}
    ignoredOwnerIds={ignoredOwnerIds}
    toggleIgnoredOwner={toggleIgnoredOwner}
    nflState={nflState}
    playerStats={playerStats}
    crossLeagueExposure={shares}
    fcTrendData={fcTrendData}
  />
  </ErrorBoundary>
)}

      {selectedUserId && (
        <ExposureModal
          selectedUserId={selectedUserId}
          users={users}
          loadingShares={loadingShares}
          exposureError={exposureError}
          externalShares={externalShares}
          players={players}
          myPlayerSet={myPlayerSet}
          onClose={() => setSelectedUserId(null)}
        />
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

{/* DRAFT SCOUT MODAL */}
{draftScoutUserId && (
  <DraftScoutModal
    draftScoutUserId={draftScoutUserId}
    users={users}
    loadingDraftScout={loadingDraftScout}
    draftScoutData={draftScoutData}
    draftScoutPatterns={draftScoutPatterns}
    onClose={clearDraftScout}
  />
)}

{/* TRADE HUB MODAL — opponent trades only; own trades shown inline in Trade Log tab */}
{tradeHubUserId && user && tradeHubUserId !== user.user_id && (
  <TradeHubOpponentModal
    tradeHubUserId={tradeHubUserId}
    users={users}
    loadingTradeHub={loadingTradeHub}
    tradeHubError={tradeHubError}
    tradeHubData={tradeHubData}
    players={players}
    allPicks={allPicks}
    onClose={() => { setTradeHubUserId(null); setTradeHubData(null); }}
  />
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
      {/* ── Global Player Profile Panel ── */}
      {playerProfileId && (
        <PlayerProfilePanel
          playerProfileId={playerProfileId}
          players={players}
          calcFcValues={calcFcValues}
          leagueAdjustedRedraftValues={leagueAdjustedRedraftValues}
          playerNotes={playerNotes}
          rosters={rosters}
          users={users}
          selectedLeague={selectedLeague}
          leagueOverviewData={leagueOverviewData}
          leagues={leagues}
          savePlayerNote={savePlayerNote}
          onClose={() => setPlayerProfileId(null)}
        />
      )}
    </>
  );
}
