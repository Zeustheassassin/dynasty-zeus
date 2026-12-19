"use client";
import type { TradeHubSection } from "../hooks/useHubRouting";
import React from "react";
import dynamic from "next/dynamic";
import type { MainTab } from "../../lib/hubs";
import type { DraftSection } from "../../lib/siteNav";
import { getCurrentNflWeek } from "../../lib/helpers/season";
import Home from "../../components/Home";
import type { DashboardLeagueEntry } from "../../lib/types";
import type { WorthItem } from "../../lib/helpers/home/worthKnowing";
import AlertsPage from "../../components/AlertsPage";
import ManagementHub from "../../components/ManagementHub";
import GamedayHub from "../../components/GamedayHub";
import TodoHub from "../../components/TodoHub";
import ErrorBoundary from "../../components/ErrorBoundary";
import type { AlertsFeedTab, DataHubTab, TodoView } from "../hooks/useHubRouting";
import type { TodoDoneMark } from "../hooks/useTodoDone";
import type { WaiverFocus } from "../../lib/helpers/waiverWatch";
import type { ActionAppTab, ActionItem, ActionKind, DoneRecord, LeagueStepSession } from "../../lib/helpers/actionQueue";
import type {
  SleeperPlayer, SleeperLeague,
  SleeperNFLState, SleeperUser, SleeperDraft, SleeperDraftPick,
  AugmentedPick, LeagueOverviewEntry,
  LeagueMateView, CommittedSimsByLeague, CachedSimRow, RookieBoardPlayer,
  GamedayDashboardEntry,
  TradeAttempt, TradeAttemptStatus, FcTrendEntry, PredictedPick, DraftPoolRanks,
  LeagueHubTab, ProjectionRow, SimulationTeamRow, SimRunState,
  LeagueMgmtData, LeagueSafeLinks,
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
import type { RookiePracticeView } from "../hooks/useRookiePractice";
import type { DraftBoardProspect } from "../../lib/helpers/draftBoard";
import type { MgmtHubTab, PaymentsStatus, UseManagementStateReturn } from "../../hooks/useManagementState";
import type { GamedayTab, ScoutingTab, SettingsTab } from "../../lib/siteNav";
import type { BracketMatch } from "../../lib/helpers/money/payouts";
import type { GamedayLeagueView } from "../../lib/helpers/gameday";
import type { ReportCardTarget } from "../../components/settings/ReportCardsPanel";
import type { ArchivedLeaguesView } from "../../hooks/useArchivedLeagues";
import type { PaidBook } from "../../lib/helpers/money/dues";
import type { SimOdds } from "../../lib/helpers/direction/appDirections";
import type { StandingRow, AnnotatedTransaction } from "../../components/LeagueHub/leagueHubTypes";
import type { ShareEntry } from "../../components/DataHub/dataHubTypes";
import type { PlayerStances, Stance } from "../../lib/helpers/generator/stances";
import type { OwnerHold, OwnerHolds } from "../../lib/helpers/generator/holds";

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
const SettingsHub = dynamic(() => import("../../components/SettingsHub"), { ssr: false, loading: HubSkeleton });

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
  dismissDashboardAlert: (alertId: string) => void;
  /** Home's Worth knowing (site revamp R13) and its Dismiss. */
  worthItems: WorthItem[];
  dismissWorth: (alertIds: string[]) => void;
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
  alertsFeedTab: AlertsFeedTab;
  setAlertsFeedTab: (tab: AlertsFeedTab) => void;

  // To-Do hub
  todoItems: ActionItem[];
  todoDone: Record<string, DoneRecord>;
  markTodoDone: (marks: TodoDoneMark[]) => void;
  undoTodoDone: (key: string) => void;
  todoView: TodoView;
  setTodoView: (view: TodoView) => void;
  /** Leagues where the user's team is tanking: To-Do keeps only the swaps for a starter who won't play (R15a). */
  todoTankingLeagues: ReadonlySet<string>;
  /** What each league's waiver list looks for, from the user's Direction there (R15b). */
  waiverFocusByLeague: Record<string, WaiverFocus>;
  /** Young players the user's scouting grade likes: never on a "your lowest" list (R15b). */
  likedYoungPlayers: ReadonlySet<string>;
  /** The points such a swap has to gain, and its setter (To-Do's Lineup tab). */
  tankSwapMinGain: number;
  setTankSwapMinGain: (points: number) => void;
  todoFocusPlayerId: string | null;
  /** Players with a To-Do move still open — the Injury Report's "See moves" link. */
  todoPlayerIds: Set<string>;
  onSeeTodoMoves: (playerId: string) => void;
  /** Open in app — also starts a run through the leagues needing attention (useLeagueStepper). */
  onOpenTodoLeague: (leagueId: string, tab: ActionAppTab, kinds?: readonly ActionKind[]) => void;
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
  simRun: SimRunState | null;
  lastCatchUpAt: number | null;
  runSimForLeague: (leagueId: string) => void;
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
  /** The player whose page in Players → Projections his card asked for, until the hub opens it (site revamp R10). */
  playerPageRequest: { id: string } | null;
  onPlayerPageTaken: () => void;
  setCalcOpponentRosterId: (id: number | null) => void;
  setTradeHubSection: (section: TradeHubSection) => void;

  // Gameday Hub
  gamedayWeek: number;
  gamedayDashboardUpdatedAt: number | null;
  gamedayLive: boolean;
  gamedayDashboardEntries: GamedayDashboardEntry[];
  /** Each league's Sleeper winners bracket once it is in its playoffs (Gameday puts the user's games there first). */
  leagueWinnersBrackets: Record<string, BracketMatch[]>;
  /** Gameday's tab (F3: the board or one league's every matchup; in the address). */
  gamedayTab: GamedayTab;
  setGamedayTab: (tab: GamedayTab) => void;
  /** The selected league's every matchup, scored while the League tab is open (null otherwise). */
  gamedayLeagueView: GamedayLeagueView | null;
  loadingGamedayDashboard: boolean;
  onRefreshGamedayDashboard: () => void;
  shares: Record<string, ShareEntry>;
  totalLeagues: number;
  loadingAllLeagueData: boolean;

  // Data Hub
  setDataHubTab: (tab: DataHubTab) => void;
  redraftError: string | null;
  projectionData: ProjectionRow[];
  scheduleByTeam: Record<string, TeamGameState>;
  projectionWeek: number;

  // Draft Hub
  draftHubSection: DraftSection;
  setDraftHubSection: (s: DraftSection) => void;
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
  /** The selected league's practice rookie draft on the Live Draft Board (practice draft plan P3). */
  rookiePractice: RookiePracticeView;

  // Trade Hub
  tradeHubSection: TradeHubSection;
  calcOpponentRosterId: number | null;
  /** The selected league's Roster Crunch list (players who have to be cut or traded). */
  selectedLeagueDangerIds: readonly string[];
  // Offers discarded on the Trade Finder's board (the offer's key, for a fixed window).
  discardedTrades: LeagueExpiringBlocks;
  discardFinderTrade: (leagueId: string, fingerprint: string, days?: number) => void;
  /** The user's stance on players (Want / Avoid / Selling / Keep), every league. */
  playerStances: PlayerStances;
  setPlayerStance: (playerId: string, stance: Stance | null) => void;
  /** Each owner's hold on one of his players, league by league (lib/helpers/generator/holds.ts). */
  ownerHolds: OwnerHolds;
  setOwnerHold: (leagueId: string, rosterId: number, playerId: string, hold: OwnerHold | null, lastWeek?: number) => void;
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

  // Scouting (site revamp R16: its tab rides in the address)
  scoutingTab: ScoutingTab;
  setScoutingTab: (tab: ScoutingTab) => void;

  /** A prospect the search opens on Scouting (R17). */
  scoutingProspectRequest: { id: string } | null;
  /** Opens a prospect's page in Scouting from another screen (a name on Draft's Rookie Big Board). */
  openScoutingProspect: (prospectId: string) => void;
  onScoutingProspectTaken: () => void;

  // Settings & Upkeep (site revamp R17; its tab rides in the address)
  settingsTab: SettingsTab;
  setSettingsTab: (tab: SettingsTab) => void;
  openReportCard: (target: ReportCardTarget) => void;
  /** The signed-in account (Upkeep reads its backup log and screen counts). */
  settingsUid: string | null;
  /** The leagues archived in Sleeper, left out of `leagues` (Settings lists them). */
  leagueArchive: ArchivedLeaguesView;

  // Management Hub
  mgmtHubTab: MgmtHubTab;
  setMgmtHubTab: (tab: MgmtHubTab) => void;
  /** The league opened on the Management screen (in the address as `open=`). */
  mgmtOpen: string | null;
  setMgmtOpen: (leagueId: string | null) => void;
  openManagement: (tab: MgmtHubTab, leagueId?: string | null) => void;
  leagueBylaws: Record<string, string>;
  saveLeagueBylaws: (leagueId: string, text: string) => void;
  leagueSafeLinks: LeagueSafeLinks;
  saveLeagueSafeLink: (leagueId: string, season: number, url: string) => Promise<boolean>;
  leagueMgmtData: LeagueMgmtData;
  // Dues paid, payout rules and winnings (site revamp R11, hooks/useManagementState.ts).
  paidBook: PaidBook;
  paymentsStatus: PaymentsStatus;
  payoutRules: UseManagementStateReturn["payoutRules"];
  seasonMoney: UseManagementStateReturn["seasonMoney"];
  saveLeagueSettings: UseManagementStateReturn["saveLeagueSettings"];
  setPaid: UseManagementStateReturn["setPaid"];
  savePayoutRules: UseManagementStateReturn["savePayoutRules"];
  saveWinnings: UseManagementStateReturn["saveWinnings"];
  savePayoutMark: UseManagementStateReturn["savePayoutMark"];
  /** Money and commissioner chores for the To-Do list (lib/helpers/money/moneyTodo.ts). */
  moneyTodoItems: ActionItem[];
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
  visibleDashboardAlerts,
  dismissDashboardAlert, worthItems, dismissWorth, leagueTransactions, loadingTransactions, refreshTransactions,
  injuryReportPlayers, refreshInjuryReport, refreshingInjuryReport, allTradeAttempts, allLeagueData,
  loadLeagueOverview, loadingLeagueOverview, refreshRosterOverview, refreshingRosterOverview,
  onNavigateToAttempts, onNavigateToLeague, onSwitchLeague,
  alertsFeedTab, setAlertsFeedTab,
  todoItems, todoDone, markTodoDone, undoTodoDone, todoView, setTodoView, todoFocusPlayerId, todoPlayerIds,
  todoTankingLeagues, waiverFocusByLeague, likedYoungPlayers, tankSwapMinGain, setTankSwapMinGain,
  onSeeTodoMoves, onOpenTodoLeague, refreshTodo, refreshingTodo,
  leagueStepSession, stepLeague, endLeagueStepping, backToTodo,
  leagueHubTab, setLeagueHubTab, activeLeagueHubGroup, standings,
  committedSimsByLeague, leagueSimCache, simRun, lastCatchUpAt, runSimForLeague,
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
  gamedayWeek, gamedayDashboardUpdatedAt, gamedayLive,
  gamedayDashboardEntries, loadingGamedayDashboard, onRefreshGamedayDashboard, leagueWinnersBrackets,
  gamedayTab, setGamedayTab, gamedayLeagueView,
  shares, totalLeagues, loadingAllLeagueData,
  setDataHubTab,
  redraftError,
  projectionData, scheduleByTeam, projectionWeek,
  draftHubSection, setDraftHubSection, myDraftSlotPicks, setMyDraftSlotPicks,
  draftSlotEditing, setDraftSlotEditing, draftSlotSearchQuery, setDraftSlotSearchQuery,
  draftSettings, draftPicks, draftOrder, predictedDraftPicks, draftPoolRanks,
  topAvailableRookies, boardRookies, myPickList, liveDraftOrderView, draftPredictionView, rookiePractice, draftBoardProspects, onOpenLiveDraft,
  tradeHubSection, calcOpponentRosterId,
  selectedLeagueDangerIds,
  discardedTrades, discardFinderTrade, playerStances, setPlayerStance, ownerHolds, setOwnerHold,
  tradeHubData, loadingTradeHub, tradeHubError, tradeHubUserId,
  tradeAttempts, loadingTradeAttempts, tradeAttemptsError, tradeAttemptsLeagueId,
  markTradeAttempted, updateAttemptStatus, deleteAttempt, loadTradeAttempts,
  onRefreshDirection, leagueUpdating,
  playerStats, fcTrendData,
  mgmtHubTab, setMgmtHubTab, mgmtOpen, setMgmtOpen, openManagement, leagueMgmtData, scoutingTab, setScoutingTab,
  settingsTab, setSettingsTab, openReportCard, settingsUid, leagueArchive, scoutingProspectRequest, onScoutingProspectTaken, openScoutingProspect,
  paidBook, paymentsStatus, payoutRules, seasonMoney, saveLeagueSettings, setPaid, savePayoutRules, saveWinnings, savePayoutMark,
  moneyTodoItems,
  leagueBylaws, saveLeagueBylaws,
  leagueSafeLinks, saveLeagueSafeLink,
  leagueOpen, setLeagueOpen, selectedLeagueOdds, userAvatars, finderOwnerRequest, openFinderForOwner,
}: HubRouterProps) {
  // Stable, so the memoized Draft Hub doesn't re-render on every router render.
  const openScoutingHub = React.useCallback(() => setMainTab("SCOUTING_HUB"), [setMainTab]);
  // Home (site revamp R13): a count opens its To-Do tab, "All alerts" the bell's feed, "All leagues" League Overview.
  const openTodoTab = React.useCallback((view: TodoView) => { setTodoView(view); setMainTab("TODO"); }, [setTodoView, setMainTab]);
  const openAlerts = React.useCallback(() => { setAlertsFeedTab("alerts"); setMainTab("ALERTS"); }, [setAlertsFeedTab, setMainTab]);
  const openAllLeagues = React.useCallback(() => { setLeagueHubTab("OVERVIEW"); setMainTab("LEAGUES"); }, [setLeagueHubTab, setMainTab]);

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

  <ErrorBoundary label="Home">
  <Home
    user={user}
    leagues={leagues}
    players={players}
    nflState={nflState}
    leagueOverviewData={leagueOverviewData}
    leagueOverviewLoaded={leagueOverviewLoaded}
    loadingLeagueOverview={loadingLeagueOverview}
    committedSimsByLeague={committedSimsByLeague}
    leagueSimCache={leagueSimCache}
    leagueMgmtData={leagueMgmtData}
    todoItems={todoItems}
    moneyTodoItems={moneyTodoItems}
    tradeAttempts={allTradeAttempts}
    todoDone={todoDone}
    onMarkDone={markTodoDone}
    onUndoDone={undoTodoDone}
    onOpenTodo={openTodoTab}
    onOpenInApp={onOpenTodoLeague}
    onOpenManagement={openManagement}
    onOpenTradeHistory={onNavigateToAttempts}
    updatedAt={leagueOverviewUpdatedAt}
    refreshing={refreshingTodo || refreshingRosterOverview}
    onRefresh={refreshTodo}
    worthItems={worthItems}
    onDismissWorth={dismissWorth}
    onOpenAlerts={openAlerts}
    onOpenPlayer={openPlayer}
    onSelectLeague={onNavigateToLeague}
    onOpenAllLeagues={openAllLeagues}
  />
  </ErrorBoundary>
</>
  </>
)}
        {mainTab === "ALERTS" && (
          <ErrorBoundary label="Alerts Hub">
          <AlertsPage
            alerts={visibleDashboardAlerts}
            onDismissAlert={dismissDashboardAlert}
            leagueTransactions={leagueTransactions}
            loadingTransactions={loadingTransactions}
            refreshTransactions={refreshTransactions}
            players={players}
            injuryReportPlayers={injuryReportPlayers}
            refreshInjuryReport={refreshInjuryReport}
            refreshingInjuryReport={refreshingInjuryReport}
            currentNFLWeek={nflState?.season_type === "regular" ? Number(nflState?.week || 0) : 0}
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
            moneyItems={moneyTodoItems}
            onOpenManagement={openManagement}
            tradeAttempts={allTradeAttempts}
            onOpenTradeHistory={onNavigateToAttempts}
            done={todoDone}
            onMarkDone={markTodoDone}
            onUndoDone={undoTodoDone}
            view={todoView}
            setView={setTodoView}
            focusPlayerId={todoFocusPlayerId}
            tankingLeagues={todoTankingLeagues}
            waiverFocus={waiverFocusByLeague}
            keepIds={likedYoungPlayers}
            tankSwapMinGain={tankSwapMinGain}
            onTankSwapMinGain={setTankSwapMinGain}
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
            paidBook={paidBook}
            payoutRules={payoutRules}
            seasonMoney={seasonMoney}
            leagueBylaws={leagueBylaws}
            leagueSafeLinks={leagueSafeLinks}
            openFinderForOwner={openFinderForOwner}
            fcTrendData={fcTrendData}
            discardedTrades={discardedTrades}
            ownerHolds={ownerHolds}
            onSetOwnerHold={setOwnerHold}
            ignoredOwnerIds={ignoredOwnerIds}
            onMarkAttempted={markTradeAttempted}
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
            simRun={simRun}
            lastCatchUpAt={lastCatchUpAt}
            runSimForLeague={runSimForLeague}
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

        {mainTab === "GAMEDAY_HUB" && (
          <ErrorBoundary label="Gameday Hub">
          <GamedayHub
            gamedayWeek={gamedayWeek}
            gamedayDashboardUpdatedAt={gamedayDashboardUpdatedAt}
            gamedayLive={gamedayLive}
            tab={gamedayTab}
            setTab={setGamedayTab}
            leagueView={gamedayLeagueView}
            selectedLeagueId={selectedLeague?.league_id ?? null}
            onSwitchLeague={onSwitchLeague}
            openPlayer={openPlayer}
            gamedayDashboardEntries={gamedayDashboardEntries}
            loadingGamedayDashboard={loadingGamedayDashboard}
            onRefreshGamedayDashboard={onRefreshGamedayDashboard}
            lineupProjections={lineupProjections}
            scheduleByTeam={scheduleByTeam}
            winnersBrackets={leagueWinnersBrackets}
            todoItems={todoItems}
            todoDone={todoDone}
            onMarkDone={markTodoDone}
            onUndoDone={undoTodoDone}
            onOpenTodo={openTodoTab}
            commissionerOf={(leagueId) => !!leagueMgmtData[leagueId]?.commissioner}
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
            playerStances={playerStances}
            onSetPlayerStance={setPlayerStance}
            calcValuesError={calcValuesError}
            openPlayer={openPlayer}
            redraftError={redraftError}
            currentNflWeek={getCurrentNflWeek(nflState)}
            leagues={leagues}
            allLeagueData={allLeagueData}
            players={players}
            selectedLeagueId={selectedLeague?.league_id ?? null}
            playerPageRequest={playerPageRequest}
            onPlayerPageTaken={onPlayerPageTaken}
            lineupProjections={lineupProjections}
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
    rookiePractice={rookiePractice}
    refreshDraftBoard={refreshDraftBoard}
    loadingDraftRefresh={loadingDraftRefresh}
    leagues={leagues}
    nflState={nflState}
    onOpenScouting={openScoutingHub}
    onOpenProspect={openScoutingProspect}
    leagueOverviewData={leagueOverviewData}
    draftBoardProspects={draftBoardProspects}
    onOpenLiveDraft={onOpenLiveDraft}
    onSwitchLeague={onSwitchLeague}
    openPlayer={openPlayer}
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
    ownerHolds={ownerHolds}
    onSetOwnerHold={setOwnerHold}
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
    openLeagueId={mgmtOpen}
    setOpenLeagueId={setMgmtOpen}
    user={user}
    leagues={leagues}
    archivedLeagues={leagueArchive.archived}
    leagueOverviewData={leagueOverviewData}
    leagueOverviewLoaded={leagueOverviewLoaded}
    leagueMgmtData={leagueMgmtData}
    tradeAttempts={allTradeAttempts}
    paidBook={paidBook}
    paymentsStatus={paymentsStatus}
    payoutRules={payoutRules}
    seasonMoney={seasonMoney}
    saveLeagueSettings={saveLeagueSettings}
    setPaid={setPaid}
    savePayoutRules={savePayoutRules}
    saveWinnings={saveWinnings}
    savePayoutMark={savePayoutMark}
    leagueBylaws={leagueBylaws}
    saveLeagueBylaws={saveLeagueBylaws}
    leagueSafeLinks={leagueSafeLinks}
    saveLeagueSafeLink={saveLeagueSafeLink}
  />
  </ErrorBoundary>
)}

{/* ── SETTINGS & UPKEEP (R17, the gear) ─────────────────────────── */}
{mainTab === "SETTINGS" && (
  <ErrorBoundary label="Settings & Upkeep">
    <SettingsHub
      tab={settingsTab}
      setTab={setSettingsTab}
      uid={settingsUid}
      nflState={nflState}
      leagues={leagues}
      leagueArchive={leagueArchive}
      tradeAttempts={allTradeAttempts}
      onOpenReportCard={openReportCard}
    />
  </ErrorBoundary>
)}

{/* ── SCOUTING HUB TAB ──────────────────────────────────────────── */}
{mainTab === "SCOUTING_HUB" && (
  <ErrorBoundary label="Scouting Hub">
    <ScoutingHub
      tab={scoutingTab}
      onTabChange={setScoutingTab}
      prospectRequest={scoutingProspectRequest}
      onProspectRequestTaken={onScoutingProspectTaken}
    />
  </ErrorBoundary>
)}

    </>
  );
}
