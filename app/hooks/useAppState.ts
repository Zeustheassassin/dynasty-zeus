"use client";
import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { LEAGUE_HUB_GROUPS } from "../../lib/leagueHubGroups";
import { supabase } from "../../lib/supabaseclient";
import { logger } from "../../lib/logger";

const log = logger("app/page");
import { useAuthState, LAST_LOGIN_EMAIL_KEY } from "./useAuthState";
import { useHubRouting } from "./useHubRouting";
import { normalizeRookieName } from "../../components/draftHub/shared";
import { refreshAllLeagueRosters } from "../../components/LeagueHub/overviewTabHelpers";
import { nextManUp } from "../../lib/helpers/depthChart";
import {
  CURRENT_YEAR,
  getStoredPickValue, buildLeaguePickPool, sortOwnerPicks,
  applyPickValueOverrides, cleanPickValueOverrides, userSlotCurveRounds,
  getBucketColor, getAdjustedDirectionBucket, classifyOppDirection,
  sum,
  buildGamedayMatchups,
  getRosterDirectionProfile, getProfilePosBuckets,
  getLeagueMateMotivation, getTradePartnerFitLabel, getTradePartnerFit,
  getCrossLeaguePreferenceFit, getCrossLeagueTradeBehaviorFit,
  fetchFantasyCalcValues,
  withFcValues,
  computeScoringMultipliers,
  applyScoringMultipliers,
  DEFAULT_SCORING,
  getLeagueNumQbs,
  buildLeagueLineupStatus,
  resolveGameState,
  isGameStartedState,
  hasTeamGameStarted,
  getProjectionKickoffAt,
  getGamedayPollPlan,
  getCurrentNflWeek,
  isDraftBoardDormant,
  PROJECTION_REFRESH_MS,
  buildInjuryNewsFlags,
  getLineupAvailabilityChecks,
  lineupWeekKey,
  type LineupAvailability,
} from "../../lib/helpers";
import { projectRookiesByRoster, rookieDraftDone, rookiePoolId } from "../../lib/helpers/rookieProjection";
import { consensusPlaceholder } from "../../lib/helpers/simRookies";
import { rookieMarketValue } from "../../lib/helpers/rookiePool";
import { buildStandingRows } from "../../lib/helpers/standings";
import { useLatestRequest } from "../../hooks/useLatestRequest";
import { useProjections } from "../../hooks/useProjections";
import { useWeeklyProjections, weeklyProjectionsKey } from "../../hooks/useWeeklyProjections";
import { getRegularSeasonWeeks, remainingRegularSeasonWeeks, scoreWeeklyProjections } from "../../lib/helpers/weeklyProjections";
import { useSleeperUser } from "../../hooks/useSleeperUser";
import { usePlayerStats } from "../../hooks/usePlayerStats";
import { useManagementState } from "../../hooks/useManagementState";
import { useRookieBoardState, ROOKIE_BOARD_VERSION, ROOKIE_BOARD_RESET_KEY } from "../../hooks/useRookieBoardState";
import { useDraftBoardProspects } from "../../hooks/useDraftBoardProspects";
import { useLiveDraftLeagueOrder } from "../../hooks/useLiveDraftLeagueOrder";
import { useOwnerRookiePicks } from "../../hooks/useOwnerRookiePicks";
import { marketOrder, marketPlaces, ownerPickSignal, pickNameIds, predictDraftPicks, type DraftPredictionView, type OwnerPickSignal } from "../../lib/helpers/draftPrediction";
import { draftBoardRookies, unionRookies, sameRookie, isDraftedRookie } from "../../lib/helpers/draftBoard";
import { useAlerts } from "../../hooks/useAlerts";
import { useUserExposure } from "../../hooks/useUserExposure";
import { useUserTrades } from "../../hooks/useUserTrades";
import { useCrossLeagueMateIntel } from "../../hooks/useCrossLeagueMateIntel";
import { useTradeAttempts } from "../../hooks/useTradeAttempts";
import { useCalcValues } from "../../hooks/useCalcValues";
import { useLeagueMateIntel } from "../../hooks/useLeagueMateIntel";
import { useDraftScout } from "../../hooks/useDraftScout";
import { useLeagueOverview } from "../../hooks/useLeagueOverview";
import { fetchCachedLeagueTransactions } from "../../hooks/leagueTransactionsFetch";
import { useNflState } from "./useNflState";
import { useGamedayState } from "./useGamedayState";
import { useNflSchedule } from "./useNflSchedule";
import { useGamedayDashboard } from "./useGamedayDashboard";
import { useVisibilityPolling } from "./useVisibilityPolling";
import { useGamedayLiveData } from "./useGamedayLiveData";
import { useLineupProjections } from "./useLineupProjections";
import { useSimModel } from "./useSimModel";
import { useWinNowValues } from "./useWinNowValues";
import { useBoardRookieRows } from "../../hooks/useRookieProjections";
import { nextSeasonSummary, rookieStrength } from "../../lib/projections/outlook";
import { hubSeason } from "../../lib/projections/hubRows";
import { useModelJumps } from "../../hooks/useModelJumps";
import { baseWeeksLabel } from "../../lib/projections/modelJumps";
import { expectedProjectionFpts } from "../../lib/projections/lineupChance";
import { getMyPlayoffOddsByLeague, type GamedayModelInputs } from "../../lib/helpers/gameday";
import { useActivityState } from "./useActivityState";
import { usePlayerAnnotations } from "./usePlayerAnnotations";
import { usePersonalRankings } from "./usePersonalRankings";
import { usePickValueOverrides, PICK_VALUE_OVERRIDES_KEY } from "./usePickValueOverrides";
import { buildConsensusOrder, buildPersonalDispositions, buildPersonalSignals, buildPersonalRankGaps } from "../../lib/helpers/personalRankings";
import { MY_DISPOSITIONS, pickDispositionKey, normalizeDisposition, activeDirectionLane } from "../../lib/helpers/dispositions";
import { appLeagueDirections, newestSim, oddsFromSaved, oddsFromSimulation } from "../../lib/helpers/direction/appDirections";
import { slotKey, slotOddsFromRead } from "../../lib/helpers/direction/pickSlots";
import type { LeagueDirections } from "../../lib/helpers/direction/leagueDirection";
import { applyLaneOverride, legacyBucket, type DirectionLane } from "../../lib/helpers/direction/teamDirection";
import { useDirectionOutlook, useSharedOdds } from "../../hooks/useLeagueDirections";
import { getDangerIdsByLeague, withDangerTags } from "../../lib/helpers/rosterCrunch";
import type { PersonalSignal } from "../../lib/helpers/personalRankings";
import { useSimulatorState } from "./useSimulatorState";
import { useTodoDone } from "./useTodoDone";
import { useLeagueStepper } from "./useLeagueStepper";
import { withFantasyPositions } from "../../lib/helpers/playerPosition";
import { buildActionQueue, getActionState, type ActionAppTab, type ActionItem } from "../../lib/helpers/actionQueue";
import { sleeperApi } from "../../lib/sleeperApi";
import {
  PLAYERS_BACKGROUND_REFRESH_MS, ROSTER_OVERVIEW_FRESH_GAP_MS, ROSTER_DATA_MAX_AGE_MS, LIVE_WEEK_MATCHUPS_MAX_AGE_MS,
} from "../../lib/constants";
import { getLocalStorageItem, setLocalStorageItem, removeLocalStorageItem, removeLocalStorageItemsByPrefix } from "@/lib/hooks/useLocalStorage";
import type { LeagueRef } from "../../components/AlertsPage/alertsPageHelpers";
import { isReserveEligible } from "../../components/AlertsPage/alertsPageHelpers";
import type {
  AlertsCenterItem,
  SleeperPlayer, SleeperLeague, SleeperLeagueSettings, SleeperRoster,
  SleeperDraft, SleeperDraftPick, GamedayMatchup,
  SleeperMatchup, AnnotatedTransaction,
  AugmentedPick,
  HistoricalSnapshot, LeagueMateView, SimulationTeamRow,
  RosterDirectionProfile, DynamicPickValue, FcTrendEntry,
  StandingRow,
  AssetDisposition, LeagueAssetDispositions, LeagueExpiringBlocks,
  LeagueLineupStatus, LineupAvailabilityOverride, LineupAvailabilityOverrides,
} from "../../lib/types";

// -------------------------
// MODULE-LEVEL CONSTANTS (page-specific)
// -------------------------
// ROOKIE_YEAR, ROOKIE_BOARD_VERSION, ROOKIE_BOARD_RESET_KEY imported from useRookieBoardState

// Module-level in-memory player map cache — avoids re-fetching/re-parsing the 6MB Sleeper player
// payload if loadPlayers is called more than once in the same browser session (e.g. strict-mode
// double-invoke in dev, or a Sleeper reconnect event).
let _playersInMemory: Record<string, SleeperPlayer> | null = null;
// When the player map on screen was last pulled from /api/players (0 = not yet). Drives the
// background re-pull past PLAYERS_BACKGROUND_REFRESH_MS, so Sleeper's injury designations — which
// decide every IR-eligibility count — don't sit for the cache's full 24h.
let _playersFetchedAt = 0;
const playersMapIsStale = () =>
  _playersFetchedAt > 0 && Date.now() - _playersFetchedAt >= PLAYERS_BACKGROUND_REFRESH_MS;

// ── Page-local interfaces (shapes that don't warrant a lib/types entry) ──────
// AugmentedPick, AnnotatedTransaction, StandingRow are exported from lib/types.ts
interface OwnedPlayerEntry { player_id: string; player?: SleeperPlayer; leagues: LeagueRef[]; shareCount: number; }
interface AllLeagueDataEntry { leagueId?: string; leagueName?: string; roster: import("../../lib/types").SleeperRoster | null; settings?: SleeperLeagueSettings | null; }
interface PlayerSnapshot { full_name: string; status: string; team: string; value: number; active: boolean; shareCount: number; }

export function useAppState() {

  // -------------------------
  // AUTH STATE
  // -------------------------
  const {
    supabaseUser, setSupabaseUser,
    loginEmail, setLoginEmail,
    loginPassword, setLoginPassword,
    setNotes,
    supabaseError, setSupabaseError,
    supabaseMessage, setSupabaseMessage,
    loginLoading, setLoginLoading,
    resetLoading, setResetLoading,
    showLoginPassword, setShowLoginPassword,
    loadNotes,
    signUp, signIn, resetPassword,
  } = useAuthState();

  const {
    leagueNotes, setLeagueNotes,
    playerProfileId, setPlayerProfileId,
    playerNotes, setPlayerNotes,
    leaguePlayerTags, setLeaguePlayerTags,
    ignoredOwnerIds,
    toggleIgnoredOwner,
    noInterestPlayers, setNoInterestPlayers, setNoInterest,
    discardedTrades, setDiscardedTrades, discardFinderTrade,
    directionLanes, setDirectionLanes, setDirectionLane,
    lineupAvailabilityOverrides, setLineupAvailabilityOverrides, setLineupAvailabilityOverride,
    saveLeagueNote,
    savePlayerNote,
    handleSetAssetDisposition,
  } = usePlayerAnnotations(supabaseUser);
  const { personalOrdering, setPersonalOrdering, savePersonalOrdering } = usePersonalRankings(supabaseUser);
  const { pickValueOverrides, setPickValueOverrides, savePickValueOverrides } = usePickValueOverrides(supabaseUser);

  // Ref so loadRoster's useCallback (deps: [user, ...]) always reads the latest tags
  // without needing leaguePlayerTags in its own deps — mirrors supabaseUserRef in usePlayerAnnotations.ts
  const leaguePlayerTagsRef = useRef(leaguePlayerTags);
  useEffect(() => { leaguePlayerTagsRef.current = leaguePlayerTags; }, [leaguePlayerTags]);

  // -------------------------
  // HUB ROUTING STATE
  // -------------------------
  const {
    mainTab, setMainTab,
    tradeHubSection, setTradeHubSection,
    leagueHubTab, setLeagueHubTab,
    dataHubTab, setDataHubTab,
    draftHubSection, setDraftHubSection,
    alertsFeedTab, setAlertsFeedTab,
    gamedayHubTab, setGamedayHubTab,
    todoView, setTodoView,
  } = useHubRouting();
  const [showAllOpenTrades, setShowAllOpenTrades] = useState(false);

  // -------------------------
  // CORE STATE
  // -------------------------
  const [selectedLeague, setSelectedLeague] = useState<SleeperLeague | null>(null);
  const [roster, setRoster] = useState<SleeperRoster | null>(null);
  // Earliest moment in Sleeper `roster` can reflect (load time less the roster caches' max age) —
  // the selected league's LeagueLineupStatus.asOf, so a To-Do Done mark isn't re-checked against it
  // too early.
  const [rosterAsOf, setRosterAsOf] = useState<number | null>(null);
  const [rosters, setRosters] = useState<SleeperRoster[]>([]);
  const [players, setPlayers] = useState<Record<string, SleeperPlayer>>({});

  const [picks, setPicks] = useState<AugmentedPick[]>([]);
  const [allPicks, setAllPicks] = useState<AugmentedPick[]>([]);
  const [, setDraftId] = useState<string | null>(null);
const [draftPicks, setDraftPicks] = useState<SleeperDraftPick[]>([]);
const [draftOrder, setDraftOrder] = useState<Record<string, number>>({});
const [draftSettings, setDraftSettings] = useState<SleeperDraft | null>(null);
// The selected league's draft for this season, set by loadRoster with its rosters (draftSettings above
// loads only with the Live Draft Board, so on other tabs it can be empty or another league's). The
// Simulator's offseason mock rookie draft reads it: rounds, snake or linear, the order, done or not.
const [selectedLeagueRookieDraft, setSelectedLeagueRookieDraft] = useState<SleeperDraft | null>(null);
const {
  draftScoutUserId,
  draftScoutData,
  loadingDraftScout,
  draftScoutPatterns,
  loadDraftScout,
  clearDraftScout,
} = useDraftScout(players);
const [loadingDraftRefresh, setLoadingDraftRefresh] = useState(false);
const [selectedLeagueDraftHasOccurred, setSelectedLeagueDraftHasOccurred] = useState(false);
const {
  tradeHubUserId, setTradeHubUserId,
  tradeHubData, setTradeHubData,
  loadingTradeHub,
  tradeHubError,
  loadUserTrades,
} = useUserTrades();
const {
  tradeAttempts, tradeAttemptsLeagueId, loadingTradeAttempts, tradeAttemptsError, allTradeAttempts,
  loadTradeAttempts, markTradeAttempted, updateAttemptStatus, deleteAttempt,
} = useTradeAttempts(supabaseUser);
const { leagueMateTradeIntel } = useLeagueMateIntel(selectedLeague, rosters, players);
const [leagueMateProfileCache, setLeagueMateProfileCache] = useState<Record<string, LeagueMateView[]>>({});
const { nflState, setNflState, loadNflState, refreshNflState } = useNflState();
const {
  gamedayMatchups, setGamedayMatchups,
  loadingGamedayMatchups, gamedayMatchupsUpdatedAt,
  selectedGamedayMatchupId, setSelectedGamedayMatchupId,
  loadGamedayMatchups,
} = useGamedayState();
const { scheduleByTeam, scheduleWeek, loadingSchedule, loadSchedule } = useNflSchedule();
const {
  calcFcValues,
  loadingCalcValues,
  calcValuesError,
  redraftValues,
  loadingRedraft,
  redraftError,
  redraftSettledNumQbs,
  loadCalcValues,
  loadRedraftValues,
} = useCalcValues();
const {
  projectionData, setProjectionData,
  projectionLoadedFor,
  loadingProjections,
  projectionWeek, setProjectionWeek,
  projectionSeasonYear,
  projectionPosFilter, setProjectionPosFilter,
  projectionSourceStatus,
  projectionLoaded, setProjectionLoaded,
  projectionUsesSeasonFallback,
  loadProjections,
  enabledExtraSources,
  toggleExtraSource,
} = useProjections(players, selectedLeague?.scoring_settings ?? null);

// Rolling snap% / target / carry stats from the last 4 weeks of Sleeper actuals.
// Returns null during the off-season — TradeHub degrades gracefully when null.
const nflStatsSeason = nflState?.season_type === "regular" ? (nflState?.season ?? null) : null;
const nflStatsWeek   = nflState?.season_type === "regular" ? (nflState?.display_week ?? nflState?.week ?? null) : null;
const { playerStats } = usePlayerStats(nflStatsSeason, nflStatsWeek);

// The current NFL week, or 0 outside the regular season. Six places below used to re-derive
// this independently (the Starters, Simulator/Overview, Gameday and Gameday-Dashboard effects,
// the Gameday week memo, and the bye-week alert effect), which meant a future change to the
// gating rule could land in some copies and not others. They were all equivalent: `week ?? 0`
// and `Number(week || 0)` differ only when the input is falsy-but-not-nullish, and both fall
// back to 0 here, so collapsing them changed nothing about the null-handling.
//
// The rule itself lives in lib/helpers/season.ts so it can be unit-tested — this file has no
// standalone test harness. Deliberately NOT shared with nflStatsWeek above; see the helper's
// docblock for why that one is a different computation. A plain const rather than useMemo
// because the value is a primitive: dependency arrays compare it by value.
const currentNflWeek = getCurrentNflWeek(nflState);

// Stage 12 of the prediction-model plan: which projections the lineup tools read (the Lineup Coach, the Overview
// dot / To-Do, Gameday). One choice app-wide so they never disagree; the consensus until the user picks the model or
// the switch rule does. Everything else (Simulator, Data Hub, Trade tools) keeps the consensus `projectionData`.
const modelSeason = useMemo(() => hubSeason(), []);
const lineupProjections = useLineupProjections({
  season: modelSeason,
  week: currentNflWeek,
  enabled: currentNflWeek > 0,
  players,
  scoring: selectedLeague?.scoring_settings ?? null,
});
const lineupModelActive = lineupProjections.active === "model";
const lineupProjectionData = lineupModelActive ? lineupProjections.rows : projectionData;
const lineupProjectionReady = lineupModelActive || projectionLoaded;
const lineupChanceAt = lineupProjections.chanceAt;
// Stage 13: the Simulator (Run All Sims, trade previews, User Scout) follows the same choice.
const { model: simModel, status: simModelStatus } = useSimModel(lineupProjections);
const gamedayModel = useMemo((): GamedayModelInputs | null => (
  lineupModelActive ? { draws: lineupProjections.draws, chanceAt: lineupChanceAt } : null
), [lineupModelActive, lineupProjections.draws, lineupChanceAt]);

// Weeks 1–17 the Live Draft Board is blank and makes no Sleeper calls (user 10/10) — see
// isDraftBoardDormant. Before nflState loads that's unknown, so the Board's load waits for it
// rather than spend two calls it may not need. Primitives, compared by value in dependency arrays.
const draftBoardDormant = isDraftBoardDormant(nflState);
const draftBoardLoads = nflState != null && !draftBoardDormant;

// FantasyCalc's pick values as fetched. Everything else reads pickFcValues below: these with
// the user's own pick values (Draft Hub → Pick Values) laid over them.
const [marketPickFcValues, setPickFcValues] = useState<Record<string, number>>({});
const pickFcValues = useMemo(
  () => applyPickValueOverrides(marketPickFcValues, pickValueOverrides),
  [marketPickFcValues, pickValueOverrides]
);
// Rounds where the user priced picks slot by slot — pick cards read those as the user's curve.
const userCurveRounds = useMemo(() => userSlotCurveRounds(pickValueOverrides), [pickValueOverrides]);
const [fcTrendData, setFcTrendData] = useState<FcTrendEntry[]>([]);

// Network consensus draft data for the current rookie draft year.
// Used by predictedDraftPicks to override FC-value ordering once the user has
// compiled enough drafts (CONSENSUS_MIN_DRAFTS) for the current year.
const [consensusCurrentYear, setConsensusCurrentYear] = useState<{
  rows: Array<{ player_name: string; avg_pick_no: number }>;
  draftCount: number;
} | null>(null);
const [calcOpponentRosterId, setCalcOpponentRosterId] = useState<number | null>(null);
const [users, setUsers] = useState<Record<string, string>>({});
const [standings, setStandings] = useState<StandingRow[]>([]);

  const {
    username, setUsername,
    user,
    leagues,
    connectLoading,
    connectError,
    connectSuccess,
    connectSleeper,
    disconnectSleeper,
  } = useSleeperUser({
    onDisconnect: () => {
      setSelectedLeague(null);
      setRoster(null);
      setRosterAsOf(null);
      setRosters([]);
      setPicks([]);
      setMainTab("DASHBOARD");
    },
  });

  // Fresh-during-game layers over the base data: live stat lines (per-stat pace)
  // and ESPN's injury report overlaid on Sleeper's up-to-24h-old players map.
  const { liveStatsByPlayerId, loadLiveStats, loadInjuries, injuries, gamedayPlayers } = useGamedayLiveData(players);

  // Declared after useSleeperUser (needs `user`) and useProjections/useNflSchedule
  // (needs their live output): the scored dashboard cards are derived from raw
  // fetched data + the *current* scoreboard, not baked at fetch time.
  const {
    gamedayDashboardEntries, loadingGamedayDashboard, gamedayDashboardWeek, gamedayDashboardUpdatedAt,
    loadGamedayDashboard, refreshGamedayDashboardMatchups,
  } = useGamedayDashboard({ user, players: gamedayPlayers, projectionData: lineupProjectionData, scheduleByTeam, liveStatsByPlayerId, model: gamedayModel });

  const {
    leagueOverviewData,
    loadingLeagueOverview,
    leagueOverviewLoaded,
    leagueOverviewError,
    leagueOverviewUpdatedAt,
    loadLeagueOverview,
  } = useLeagueOverview(leagues, user);

  const {
    activityTransactions, setActivityTransactions,
    loadingActivity,
    leagueWeeklyMatchups, setLeagueWeeklyMatchups,
    loadingLeagueWeeklyMatchups, setLoadingLeagueWeeklyMatchups,
    loadActivity,
  } = useActivityState();

  const leaguesRef2 = useRef(leagues);
  const selectedLeagueRef = useRef(selectedLeague);
  useEffect(() => { leaguesRef2.current = leagues; }, [leagues]);
  useEffect(() => { selectedLeagueRef.current = selectedLeague; }, [selectedLeague]);

  // The user's own roster in every league — the injury report (Starting / IR x/y), Shares and the
  // Dashboard grid. Read straight off the League Overview's roster fetch (sleeperApi's shared
  // roster cache, 5m server / 3m browser), so Roster Overview's Refresh and the overview poll move
  // all of them together. Until 10/10 this came from /api/cross-league-rosters' own 6h Supabase
  // copy, which no refresh reached. Empty until the overview's first pass lands; a league whose
  // fetch failed outright keeps roster null (the Shares denominator still counts it).
  const allLeagueData = useMemo<{ leagueId: string; leagueName: string; roster: SleeperRoster | null; settings: SleeperLeagueSettings | null }[]>(() => {
    if (!user || !leagueOverviewLoaded) return [];
    return leagues.map((league) => ({
      leagueId: league.league_id,
      leagueName: league.name,
      roster: leagueOverviewData[league.league_id]?.rosters.find((r) => r.owner_id === user.user_id) ?? null,
      settings: league.settings ?? null,
    }));
  }, [user, leagues, leagueOverviewData, leagueOverviewLoaded]);
  const loadingAllLeagueData = loadingLeagueOverview && !leagueOverviewLoaded;

  // What every tag reader sees: the stored tags with Danger over players on a league's Roster Crunch
  // list. The overview is re-polled every couple of minutes, so the lists are compared as a string
  // and the map only changes when someone actually moves on or off one. Otherwise each poll would
  // hand Trade Finder a new map and re-run it.
  const dangerIdsKey = useMemo(
    () => JSON.stringify(getDangerIdsByLeague(leagueOverviewData, user?.user_id, players)),
    [leagueOverviewData, user?.user_id, players]
  );
  const leaguePlayerTagsWithDanger = useMemo(
    () => withDangerTags(leaguePlayerTags, JSON.parse(dangerIdsKey) as Record<string, string[]>),
    [leaguePlayerTags, dangerIdsKey]
  );
  const [shareSearch, setShareSearch] = useState("");
  const [sharePosition, setSharePosition] = useState("ALL");
  // Top 20 unrostered players by value in the selected league. Derived here rather than set inside
  // loadRoster so it follows the player map: the saved league is restored as soon as the league
  // list loads (on a cold start that can beat the player map), and the map is re-pulled in the
  // background every ~15 min.
  const freeAgents = useMemo<SleeperPlayer[]>(() => {
    if (!rosters.length) return [];
    const rosteredIds = new Set<string>();
    rosters.forEach((r) => (r.players || []).forEach((p) => rosteredIds.add(p)));
    return Object.values(players || {})
      .filter((p) => p && !rosteredIds.has(String(p.player_id)))
      .sort((a, b) => (b.value || 0) - (a.value || 0))
      .slice(0, 20);
  }, [rosters, players]);
const {
  selectedUserId, setSelectedUserId,
  externalShares,
  loadingShares,
  exposureError,
  loadUserExposure,
} = useUserExposure();
// ── ALERTS / WATCHLIST ─────────────────────────────────────────
const {
  dashboardAlerts, setDashboardAlerts,
  dismissedAlertIds, setDismissedAlertIds,
  watchlistEntries, setWatchlistEntries,
  mergeDashboardAlerts,
  dismissAlert: dismissDashboardAlert,
  persistedAlertIdsRef,
  alertStoreScope,
  watchlistStorageKey,
  alertStorageKey,
  dismissedAlertStorageKey,
} = useAlerts({ supabaseUser, players });
const { crossLeagueMateIntel } = useCrossLeagueMateIntel({
  leagueId: selectedLeague?.league_id,
  rosters,
  userId: user?.user_id,
  players,
  mainTab,
  tradeHubSection,
});
const [leagueTransactions, setLeagueTransactions] = useState<AnnotatedTransaction[]>([]);
const [loadingTransactions, setLoadingTransactions] = useState(false);

// ── MANAGEMENT HUB ────────────────────────────────────────────
const {
  mgmtHubTab, setMgmtHubTab,
  leagueMgmtData, setLeagueMgmtData,
  commPaymentsData, setCommPaymentsData,
  commToolsLeagueId, setCommToolsLeagueId,
  commToolsRosters, setCommToolsRosters,
  commToolsUsers, setCommToolsUsers,
  loadingCommToolsRosters, setLoadingCommToolsRosters,
  leagueBylaws, saveLeagueBylaws,
  leagueSafeLinks, saveLeagueSafeLink,
} = useManagementState(supabaseUser, leagues);

// ── ROOKIE BOARD ───────────────────────────────────────────────
// The market pool behind the live draft (sheet + Sleeper ADP + FC). The Draft
// Hub's Rookie Big Board reads the user's Scouting prospects instead.
const { rookies } = useRookieBoardState(supabaseUser);



// alertSnapshotStorageKey is separate from the useAlerts hook — it tracks the daily
// player value baseline used for gaining/falling alerts, not the alert list itself.
const alertSnapshotStorageKey = `alertSnapshots_v1_${alertStoreScope}`;
const alertBootstrapRef = useRef(false);
// User id we already tried to "expand" the value snapshot for this session. The expand check
// compares FC entries (all positions) against a QB/RB/WR/TE-only snapshot, so it can stay true
// forever and would otherwise re-upsert on every alert-effect run.
const snapshotExpandAttemptedRef = useRef<string | null>(null);
// Last leaguemate_profiles payload written per user+league (signature) so unchanged
// profiles aren't re-upserted every time the memo recomputes.
const leagueMateWriteSigRef = useRef<Record<string, string>>({});
// Stable daily baseline for value-change alerts — loaded from Supabase, NOT localStorage.
const historicalSnapshotRef = useRef<HistoricalSnapshot | null>(null);
const [historicalSnapshot, setHistoricalSnapshot] = useState<HistoricalSnapshot | null>(null);
// Refs for useCallback functions defined later in the file — avoids TDZ in dep arrays.
const loadRosterRef = useRef<((league: SleeperLeague) => Promise<void>) | null>(null);

// Load all Supabase-persisted user data whenever the logged-in user changes
useEffect(() => {
  if (!supabaseUser) return;
  let cancelled = false;
  setSupabaseMessage("");
  try {
    if (supabaseUser.email) setLocalStorageItem(LAST_LOGIN_EMAIL_KEY, supabaseUser.email);
  } catch {}
  // 1. Title/body note cards
  loadNotes();
  // 2. League notes (per-league textarea)
  supabase
    .from("league_notes")
    .select("league_id, content")
    .eq("user_id", supabaseUser.id)
    .then(({ data, error }) => {
      if (cancelled) return;
      if (error) { log.error("league_notes load failed", { err: error.message }); return; }
      if (data && data.length > 0) {
        const map: Record<string, string> = {};
        data.forEach((row: { league_id: string; content: string }) => { map[row.league_id] = row.content; });
        setLeagueNotes(map);
        setLocalStorageItem("leagueNotes", map);
      }
    });
  // Rookie board is handled by the loadRookieBoard effect (depends on supabaseUser)
  // 3. League management + commissioner payments are loaded by useManagementState hook
  // 4. Watchlists + alerts are loaded by the useAlerts hook (depends on supabaseUser)
  // 7. Daily player value snapshot — stable baseline for climbing/falling alerts
  supabase
    .from("player_value_snapshots")
    .select("snapshot, recorded_at")
    .eq("user_id", supabaseUser.id)
    .single()
    .then(({ data, error }) => {
      if (cancelled) return;
      if (error) { log.error("player_value_snapshots load failed", { err: error.message }); return; }
      if (data?.snapshot) {
        const snap = { players: data.snapshot, recorded_at: data.recorded_at };
        historicalSnapshotRef.current = snap;
        setHistoricalSnapshot(snap);
      }
    });
  // 8. Player notes (Supabase overrides localStorage)
  supabase
    .from("player_notes")
    .select("player_id, note")
    .eq("user_id", supabaseUser.id)
    .then(({ data, error }) => {
      if (cancelled) return;
      if (error) { log.error("player_notes load failed", { err: error.message }); return; }
      if (data && data.length > 0) {
        const map: Record<string, string> = {};
        data.forEach((row: { player_id: string; note: string }) => { map[String(row.player_id)] = row.note; });
        setPlayerNotes((prev) => {
          const merged = { ...prev, ...map };
          setLocalStorageItem("playerNotes_v1", merged);
          return merged;
        });
      }
    });
  // 8. Per-league asset dispositions (Core/Pricey/Shopping/Offload for own assets,
  // SELL_NO/SELL_OK for opponent assets; WANT_TO_TRADE is a legacy value read as SHOPPING)
  supabase
    .from("league_player_tags")
    .select("league_id, player_id, tag")
    .eq("user_id", supabaseUser.id)
    .then(({ data, error }) => {
      if (cancelled) return;
      if (error) { log.error("league_player_tags load failed", { err: error.message }); return; }
      if (data && data.length > 0) {
        const map: LeagueAssetDispositions = {};
        data.forEach((row: { league_id: string; player_id: string; tag: string }) => {
          const lid = String(row.league_id);
          if (!map[lid]) map[lid] = {};
          map[lid][String(row.player_id)] = row.tag as AssetDisposition;
        });
        setLeaguePlayerTags((prev) => {
          const merged: LeagueAssetDispositions = {};
          for (const lid of new Set([...Object.keys(prev), ...Object.keys(map)])) {
            merged[lid] = { ...(prev[lid] ?? {}), ...(map[lid] ?? {}) };
          }
          setLocalStorageItem("leaguePlayerTags_v1", merged);
          return merged;
        });
      }
    });
  // 9. Time-boxed Trade Finder suppressions (finder_temp_blocks, kind-discriminated:
  // PLAYER_NO_INTEREST -> noInterestPlayers, TRADE_DISCARD -> discardedTrades)
  supabase
    .from("finder_temp_blocks")
    .select("league_id, kind, block_key, expires_at")
    .eq("user_id", supabaseUser.id)
    .then(({ data, error }) => {
      if (cancelled) return;
      if (error) { log.error("finder_temp_blocks load failed", { err: error.message }); return; }
      if (data && data.length > 0) {
        const playerMap: LeagueExpiringBlocks = {};
        const tradeMap: LeagueExpiringBlocks = {};
        const laneMap: LeagueExpiringBlocks = {};
        data.forEach((row: { league_id: string; kind: string; block_key: string; expires_at: string }) => {
          // Owner asks (the Trade Hub's Owners tab) are read by useOwnerAsks, not here.
          if (row.kind === "OWNER_ASK") return;
          const lid = String(row.league_id);
          const target = row.kind === "TRADE_DISCARD" ? tradeMap : row.kind === "DIRECTION_LANE" ? laneMap : playerMap;
          if (!target[lid]) target[lid] = {};
          target[lid][String(row.block_key)] = row.expires_at;
        });
        setNoInterestPlayers((prev) => {
          const merged: LeagueExpiringBlocks = {};
          for (const lid of new Set([...Object.keys(prev), ...Object.keys(playerMap)])) {
            merged[lid] = { ...(prev[lid] ?? {}), ...(playerMap[lid] ?? {}) };
          }
          setLocalStorageItem("noInterestPlayers_v1", merged);
          return merged;
        });
        setDiscardedTrades((prev) => {
          const merged: LeagueExpiringBlocks = {};
          for (const lid of new Set([...Object.keys(prev), ...Object.keys(tradeMap)])) {
            merged[lid] = { ...(prev[lid] ?? {}), ...(tradeMap[lid] ?? {}) };
          }
          setLocalStorageItem("discardedFinderTrades_v1", merged);
          return merged;
        });
        // One lane per league: the saved row replaces this device's copy for that league.
        setDirectionLanes((prev) => {
          const merged: LeagueExpiringBlocks = { ...prev, ...laneMap };
          setLocalStorageItem("directionLanes_v1", merged);
          return merged;
        });
      }
    });
  // 10. Personal rankings (the user's own ordered board — one jsonb row per user)
  supabase
    .from("personal_rankings")
    .select("ordering")
    .eq("user_id", supabaseUser.id)
    .maybeSingle()
    .then(({ data, error }) => {
      if (cancelled) return;
      if (error) { log.error("personal_rankings load failed", { err: error.message }); return; }
      const ordering = (data as { ordering?: unknown } | null)?.ordering;
      if (Array.isArray(ordering) && ordering.length > 0) {
        const ids = ordering.map((id) => String(id));
        setPersonalOrdering(ids);
        setLocalStorageItem("personalRankings_v1", ids);
      }
    });
  // 10b. The user's own rookie pick values (one jsonb row per user, migration 083). Server wins
  // once it answers, so a value cleared on another device clears here too; if the load fails
  // (e.g. 083 not applied yet) the localStorage copy stays in charge.
  supabase
    .from("pick_value_overrides")
    .select("overrides")
    .eq("user_id", supabaseUser.id)
    .maybeSingle()
    .then(({ data, error }) => {
      if (cancelled) return;
      if (error) { log.error("pick_value_overrides load failed", { err: error.message }); return; }
      if (!data) return;
      const overrides = cleanPickValueOverrides((data as { overrides?: unknown }).overrides);
      setPickValueOverrides(overrides);
      setLocalStorageItem(PICK_VALUE_OVERRIDES_KEY, overrides);
    });
  // 11. Lineup Coach Out/In calls (lineup_availability_overrides) — per week, every league.
  // Server wins once it answers: a call cleared on another device must clear
  // here too. If the load fails (e.g. migration 061 not applied yet) the
  // localStorage copy stays in charge.
  supabase
    .from("lineup_availability_overrides")
    .select("player_id, season, week, availability")
    .eq("user_id", supabaseUser.id)
    .then(({ data, error }) => {
      if (cancelled) return;
      if (error) { log.error("lineup_availability_overrides load failed", { err: error.message }); return; }
      const map: LineupAvailabilityOverrides = {};
      (data ?? []).forEach((row: { player_id: string; season: number; week: number; availability: string }) => {
        if (row.availability !== "OUT" && row.availability !== "IN") return;
        const key = lineupWeekKey(row.season, row.week);
        if (!map[key]) map[key] = {};
        map[key][String(row.player_id)] = row.availability as LineupAvailabilityOverride;
      });
      setLineupAvailabilityOverrides(map);
      setLocalStorageItem("lineupAvailability_v1", map);
    });
  return () => { cancelled = true; };
}, [supabaseUser, loadNotes, setSupabaseMessage, setLeagueNotes, setLeaguePlayerTags, setPlayerNotes, setPersonalOrdering, setPickValueOverrides, setNoInterestPlayers, setDiscardedTrades, setDirectionLanes, setLineupAvailabilityOverrides]);

// Load network consensus draft data for the current draft year. Drives
// predictedDraftPicks once draftCount >= CONSENSUS_MIN_DRAFTS; until then
// the original FC-value ordering remains authoritative.
useEffect(() => {
  if (!supabaseUser) return;
  let cancelled = false;
  (async () => {
    const { data: meta } = await supabase
      .from("consensus_draft_meta")
      .select("total_drafts")
      .eq("user_id", supabaseUser.id)
      .eq("year", parseInt(CURRENT_YEAR, 10))
      .single();
    if (cancelled || !meta) { setConsensusCurrentYear(null); return; }
    const { data: rows } = await supabase
      .from("consensus_draft_cache")
      .select("player_name, avg_pick_no")
      .eq("user_id", supabaseUser.id)
      .eq("year", parseInt(CURRENT_YEAR, 10))
      .order("avg_pick_no", { ascending: true });
    if (cancelled) return;
    setConsensusCurrentYear({
      rows: (rows ?? []) as Array<{ player_name: string; avg_pick_no: number }>,
      draftCount: meta.total_drafts || 0,
    });
  })();
  return () => { cancelled = true; };
}, [supabaseUser]);

// Persist the (Supabase auth user → Sleeper user_id) mapping so the
// server-side league-transactions cron knows which Sleeper account to scan.
// Re-runs on Sleeper reconnect (user.user_id change) so a re-link is captured.
useEffect(() => {
  if (!supabaseUser || !user?.user_id) return;
  let cancelled = false;
  supabase
    .from("user_sleeper_links")
    .upsert(
      {
        user_id:          supabaseUser.id,
        sleeper_user_id:  user.user_id,
        sleeper_username: user.username || user.display_name || "",
        updated_at:       new Date().toISOString(),
      },
      { onConflict: "user_id" }
    )
    .then(({ error }) => {
      if (cancelled || !error) return;
      log.error("user_sleeper_links upsert failed", { err: error.message });
    });
  return () => { cancelled = true; };
}, [supabaseUser, user?.user_id, user?.username, user?.display_name]);

const signOut = async () => {
  await supabase.auth.signOut();
  // onAuthStateChange will fire and set supabaseUser to null, but also set it
  // explicitly here so the UI updates immediately without waiting for the event
  setSupabaseUser(null);
  setNotes([]);
  setLeagueNotes({});
  setLeagueMgmtData({});
  setCommPaymentsData({});
  setWatchlistEntries([]);
  setDashboardAlerts([]);
  setDismissedAlertIds([]);
  setCommToolsLeagueId("");
  setCommToolsRosters([]);
  setCommToolsUsers({});
  setLoginEmail(getLocalStorageItem(LAST_LOGIN_EMAIL_KEY, ""));
  setLoginPassword("");
  setLoginLoading(false);
  setResetLoading(false);
  setShowLoginPassword(false);
  setSupabaseError("");
  setSupabaseMessage("");
  // Reset in-memory annotation/ranking state — without this, the next login's
  // Supabase load effect merges the new user's rows onto this user's leftover
  // state ({...prev, ...map}), and if the new user has zero rows for a given
  // table the merge is skipped entirely, leaving this user's data on screen.
  setPlayerNotes({});
  setLeaguePlayerTags({});
  setNoInterestPlayers({});
  setDiscardedTrades({});
  setDirectionLanes({});
  setLineupAvailabilityOverrides({});
  setPersonalOrdering([]);
  setPickValueOverrides({});
  // Clear localStorage user-specific data so next user starts fresh (shared-
  // computer sign-out/sign-in must not leak the previous user's tags, notes,
  // rankings, or committed sim state to whoever logs in next).
  removeLocalStorageItem("leagueNotes");
  removeLocalStorageItem(`rookieBoard_${ROOKIE_BOARD_VERSION}`);
  removeLocalStorageItem(ROOKIE_BOARD_RESET_KEY);
  removeLocalStorageItem(`rookieBoardOverrides_${ROOKIE_BOARD_VERSION}`);
  removeLocalStorageItem(watchlistStorageKey);
  removeLocalStorageItem(alertStorageKey);
  removeLocalStorageItem(alertSnapshotStorageKey);
  removeLocalStorageItem(dismissedAlertStorageKey);
  removeLocalStorageItem("playerNotes_v1");
  removeLocalStorageItem("leaguePlayerTags_v1");
  removeLocalStorageItem("noInterestPlayers_v1");
  removeLocalStorageItem("discardedFinderTrades_v1");
  removeLocalStorageItem("lineupAvailability_v1");
  removeLocalStorageItem("ignoredOwnerIds");
  removeLocalStorageItem("personalRankings_v1");
  removeLocalStorageItem(PICK_VALUE_OVERRIDES_KEY);
  removeLocalStorageItem("committedSimRows_v2");
  removeLocalStorageItemsByPrefix("draftPicks_");
  // Disconnect Sleeper so the app returns fully to the logged-out state
  disconnectSleeper();
};

// -------------------------
// LOAD PLAYERS
// -------------------------
// Shared by the mount-time loader below and refreshInjuryReport (Alerts Hub manual refresh):
// hits /api/players fresh (bypassing the in-memory and localStorage caches entirely, since the
// whole point of a manual refresh is to pick up injury_status changes those caches would hide
// for up to a day) and re-merges FC dynasty values so `.value` stays populated for every other
// surface reading from the shared `players` map.
const fetchFreshPlayers = useCallback(async (signal?: AbortSignal, opts?: { bypassCache?: boolean }) => {
  const res = await fetch(opts?.bypassCache ? "/api/players?fresh=1" : "/api/players", { signal });
  if (signal?.aborted) return null;
  // A failed upstream still answers with a parseable { players: {}, nflState: null } body. Without
  // these guards that empty map would land in _playersInMemory, which the mount loader treats as
  // "already loaded" for the rest of the session.
  if (!res.ok) throw new Error(`players ${res.status}`);
  const body = await res.json();
  const fetchedRaw: Record<string, SleeperPlayer> | undefined = body?.players;
  if (!fetchedRaw || Object.keys(fetchedRaw).length === 0) throw new Error("players response was empty");
  // /api/players already does this; a response cached before it did (CDN) is caught here.
  const fetched = withFantasyPositions(fetchedRaw);
  _playersFetchedAt = Date.now();
  setNflState(body.nflState);

  // FantasyCalc is only the value overlay — its outage must not block the player map itself.
  let values: Record<string, number> | null = null;
  try {
    const fc = await fetchFantasyCalcValues(2);
    if (signal?.aborted) return null;
    setPickFcValues(fc.pickValues);
    setFcTrendData(fc.trendData);
    values = fc.playerValues;
  } catch (err) {
    if (signal?.aborted) return null;
    log.warn("FantasyCalc values unavailable while loading players", { err: String(err) });
    if (_playersInMemory) {
      // Manual injury refresh during an FC outage: carry the last known values forward instead of
      // blanking every value on a refresh that was only meant to pick up injury changes.
      const carried: Record<string, number> = {};
      for (const [id, player] of Object.entries(_playersInMemory)) if (player?.value) carried[id] = player.value;
      if (Object.keys(carried).length > 0) values = carried;
    }
  }

  const data = values ? withFcValues(fetched, values) : fetched;
  if (values) {
    // Persist / pin only a map that carries values: a value-less one would otherwise be served
    // for the full 24h TTL (or the whole session). Without values the next mount simply retries.
    setLocalStorageItem("playersCache", data);
    setLocalStorageItem("playersCacheAt", Date.now());
    _playersInMemory = data;
  }
  setPlayers(data);
  return data;
}, [setNflState]);

useEffect(() => {
  const controller = new AbortController();
  const { signal } = controller;

  // Shown from a cached copy that's past PLAYERS_BACKGROUND_REFRESH_MS: keep it on screen and
  // re-pull /api/players (the normal CDN-cached route, not ?fresh=1) behind it.
  const repullIfStale = () => {
    if (!playersMapIsStale()) return;
    fetchFreshPlayers(signal).catch((err) => {
      if (!signal.aborted) log.warn("background player map refresh failed", { err: String(err) });
    });
  };

  const loadPlayers = async () => {
    // Fast path: already loaded this session — skip localStorage and network entirely
    if (_playersInMemory) {
      setPlayers(_playersInMemory);
      // nflState is React state and resets on remount — reload it from the cached route
      fetch('/api/nfl-state', { signal })
        .then(r => r.json()).then((s) => { if (!signal.aborted) setNflState(s); }).catch(() => {});
      repullIfStale();
      return;
    }

    const cached = getLocalStorageItem<Record<string, SleeperPlayer> | null>("playersCache", null);
    const cachedAt = getLocalStorageItem<number>("playersCacheAt", 0);
    const ONE_DAY = 24 * 60 * 60 * 1000;

    if (cached && cachedAt && Date.now() - cachedAt < ONE_DAY) {
      // A map cached before two-way players were normalized (Travis Hunter as DB) is fixed on read.
      const parsedCache = withFantasyPositions(cached);
      const cacheSample = Object.values(parsedCache).find((player) => player && typeof player === "object") as Record<string, unknown> | undefined;
      const hasRookieFields =
        cacheSample &&
        "years_exp" in cacheSample &&
        "search_rank" in cacheSample &&
        "fantasy_positions" in cacheSample &&
        "injury_status" in cacheSample &&
        // Added 2026-09 (healthy-scratch badge + injury summaries) — a cache from
        // before that is refetched rather than served for up to a day without it.
        "injury_body_part" in cacheSample;

      // A cache written during a past FantasyCalc outage holds players with no values at all —
      // treat that as a miss and refetch rather than serving it for the rest of the TTL.
      const hasValues = Object.values(parsedCache).some((player) => (player?.value ?? 0) > 0);

      if (hasRookieFields && hasValues) {
        _playersInMemory = parsedCache;
        _playersFetchedAt = cachedAt;
        setPlayers(parsedCache);
        // Still load pick values and nflState even when players come from cache. The cached
        // `.value`s can be up to a day old, so overlay the current FantasyCalc values as well.
        fetchFantasyCalcValues(2)
          .then(({ playerValues, pickValues, trendData }) => {
            if (signal.aborted) return;
            setPickFcValues(pickValues);
            setFcTrendData(trendData);
            // A manual refresh may already have replaced the map — don't clobber it.
            if (_playersInMemory !== parsedCache) return;
            const merged = withFcValues(parsedCache, playerValues);
            _playersInMemory = merged;
            setPlayers(merged);
          })
          .catch((err) => log.warn("FantasyCalc refresh of cached players failed", { err: String(err) }));
        fetch('/api/nfl-state', { signal })
          .then(r => r.json()).then((s) => { if (!signal.aborted) setNflState(s); }).catch(() => {});
        repullIfStale();
        return;
      }
    }

    // /api/players returns pre-slimmed players + nflState, both server-cached
    await fetchFreshPlayers(signal);
  };

  loadPlayers().catch((err) => { if (!controller.signal.aborted) log.error('loadPlayers failed', { err: String(err) }); });
  return () => controller.abort();
}, [setNflState, fetchFreshPlayers]);

// While the app stays open, re-pull the player map once it passes PLAYERS_BACKGROUND_REFRESH_MS
// (checked every 5 min, so at 15-20 min old; at most one attempt per 5 min even while
// /api/players is failing). Same CDN-cached request as above, not ?fresh=1.
const refreshPlayersIfStale = useCallback(async () => {
  if (!playersMapIsStale()) return;
  try {
    await fetchFreshPlayers();
  } catch (err) {
    log.warn("background player map refresh failed", { err: String(err) });
  }
}, [fetchFreshPlayers]);
useVisibilityPolling(refreshPlayersIfStale, 5 * 60 * 1000);

const [refreshingInjuryReport, setRefreshingInjuryReport] = useState(false);
const refreshInjuryReport = useCallback(async () => {
  setRefreshingInjuryReport(true);
  try {
    await fetchFreshPlayers(undefined, { bypassCache: true });
  } catch (err) {
    log.error('refreshInjuryReport failed', { err: String(err) });
  } finally {
    setRefreshingInjuryReport(false);
  }
}, [fetchFreshPlayers]);

// Roster Overview's Refresh: every league's rosters past both roster caches AND Sleeper's current
// player map (?fresh=1), together — IR-Eligible / IR Stale need both (who sits where, and Sleeper's
// own designation). Within ROSTER_OVERVIEW_FRESH_GAP_MS of the last one it's an ordinary reload,
// which reads back what that refresh just fetched.
const lastRosterOverviewFreshAtRef = useRef(0);
const [refreshingRosterOverview, setRefreshingRosterOverview] = useState(false);
const refreshRosterOverview = useCallback(async () => {
  const fresh = Date.now() - lastRosterOverviewFreshAtRef.current >= ROSTER_OVERVIEW_FRESH_GAP_MS;
  if (fresh) lastRosterOverviewFreshAtRef.current = Date.now();
  setRefreshingRosterOverview(true);
  try {
    await Promise.all([
      loadLeagueOverview(fresh ? { freshRosters: true } : undefined),
      fresh
        ? fetchFreshPlayers(undefined, { bypassCache: true }).catch((err) =>
            log.error("Roster Overview player refresh failed", { err: String(err) })
          )
        : null,
    ]);
  } finally {
    setRefreshingRosterOverview(false);
  }
}, [loadLeagueOverview, fetchFreshPlayers]);


const refreshDraftBoard = useCallback(async () => {
  if (!selectedLeagueRef.current) return;
  setLoadingDraftRefresh(true);
  try {
    // bypass the drafts cache too so a status flip (drafting → complete) is seen
    // promptly — both the manual "Refresh Board" button and the live poll want fresh.
    const drafts = await sleeperApi.getLeagueDrafts(selectedLeagueRef.current.league_id, true);
    const currentDraft = drafts[0];
    if (!currentDraft) return;
    setDraftId(currentDraft.draft_id);
    setDraftOrder(currentDraft.draft_order || currentDraft.slot_to_roster_id || {});
    setDraftSettings(currentDraft); // full object — consistent with useLeagues.ts
    setSelectedLeagueDraftHasOccurred(currentDraft.status !== "pre_draft");
    const picks = await sleeperApi.getDraftPicks(currentDraft.draft_id, true);
    setDraftPicks(picks);
  } catch (err) {
    log.warn("draft refresh failed", { err: String(err) });
  } finally {
    setLoadingDraftRefresh(false);
  }
}, []);

// Live-draft auto-refresh. While the Draft Hub BOARD tab is open and the draft
// is in progress, poll every 30s so picks appear without manual clicks. Polling
// pauses when the browser tab is hidden and stops once the draft completes.
// Cost: ~2 Sleeper calls per poll (drafts + picks) = ~4/min per active drafter,
// far under Sleeper's ceiling and only during the rare live-draft window.
useEffect(() => {
  const status = draftSettings?.status;
  const isLive = status === "drafting" || status === "paused";
  const onBoard = mainTab === "DRAFT" && draftHubSection === "BOARD";
  if (!isLive || !onBoard || !draftBoardLoads) return;
  if (typeof document === "undefined") return;

  const POLL_MS = 30_000;
  let timer: ReturnType<typeof setInterval> | null = null;
  const startTimer = () => { if (timer === null) timer = setInterval(() => { refreshDraftBoard(); }, POLL_MS); };
  const stopTimer = () => { if (timer !== null) { clearInterval(timer); timer = null; } };
  const onVisibilityChange = () => {
    if (document.visibilityState === "visible") { refreshDraftBoard(); startTimer(); }
    else stopTimer();
  };

  if (document.visibilityState === "visible") startTimer();
  document.addEventListener("visibilitychange", onVisibilityChange);
  return () => { stopTimer(); document.removeEventListener("visibilitychange", onVisibilityChange); };
}, [mainTab, draftHubSection, draftSettings?.status, draftBoardLoads, refreshDraftBoard]);

// Keep redraft values matched to the selected league's QB format (superflex=2 vs
// single-QB=1) so the redraft-rank half of the direction bucket is format-correct.
// Superflex leagues resolve to numQbs=2 (unchanged); the load is guarded so this is
// a no-op when the format hasn't changed.
useEffect(() => {
  if (selectedLeague) loadRedraftValues(getLeagueNumQbs(selectedLeague));
}, [selectedLeague, loadRedraftValues]);

// Load league-specific FC values and redraft values as soon as Trade Hub is opened.
// redraftValues powers the redraft-rank half of the direction bucket — if it's empty
// when the direction memo fires it produces a garbage bucket (usually "Purgatory").
useEffect(() => {
  if (mainTab === "TRADE_HUB" && selectedLeague?.league_id) {
    loadCalcValues(getLeagueNumQbs(selectedLeague));
    loadRedraftValues(getLeagueNumQbs(selectedLeague));
  }
}, [mainTab, selectedLeague?.league_id, selectedLeague, loadCalcValues, loadRedraftValues]);

// Also reload if the user switches sub-tabs within Trade Hub (redundant but keeps the guard intact)
useEffect(() => {
  if ((tradeHubSection === "CALCULATOR" || tradeHubSection === "FINDER") && selectedLeague?.league_id) {
    loadCalcValues(getLeagueNumQbs(selectedLeague));
  }
  // Auto-load attempts when switching to ATTEMPTS or FINDER (the Finder's decline-memory
  // scoring reads tradeAttempts too, and needs it populated even on a fresh-session visit
  // that skips the Attempts tab entirely).
  if ((tradeHubSection === "ATTEMPTS" || tradeHubSection === "FINDER") && selectedLeague?.league_id && supabaseUser && tradeAttemptsLeagueId !== selectedLeague.league_id) {
    loadTradeAttempts(selectedLeague.league_id);
  }
}, [tradeHubSection, selectedLeague?.league_id, selectedLeague, supabaseUser, tradeAttemptsLeagueId, loadCalcValues, loadTradeAttempts]);

useEffect(() => {
  if (mainTab === "DATA_HUB" && dataHubTab === "RANKINGS" && selectedLeague?.league_id) {
    loadCalcValues(getLeagueNumQbs(selectedLeague));
  }
}, [mainTab, dataHubTab, selectedLeague?.league_id, selectedLeague, loadCalcValues]);

// Draft Hub needs FantasyCalc values too — Draft History's FC Value column reads
// them for every board. This trigger was simply missing, so opening the Draft Hub
// without having visited Trade Hub / Data Hub Rankings / League Hub first left
// calcFcValues empty and every value cell rendering an em dash.
//
// Deliberately NOT gated on selectedLeague?.league_id, unlike the league-scoped
// loads above: these boards are league-independent (the consensus network is
// superflex dynasty by construction), and getLeagueNumQbs already defaults to
// superflex when there is no league to read a format off. Passing the selected
// league when there is one keeps this in step with the other hubs rather than
// forcing a format change that would refetch on every hub switch.
useEffect(() => {
  if (mainTab === "DRAFT") {
    loadCalcValues(getLeagueNumQbs(selectedLeague));
  }
}, [mainTab, selectedLeague, loadCalcValues]);

// Data Hub → Contracts filters and sorts every NFL player by FantasyCalc value, and Depth Charts shows it
// beside each name; neither had a trigger, so both read empty values unless another hub had loaded them.
// League-independent like the Draft Hub's (getLeagueNumQbs defaults to superflex without a league).
useEffect(() => {
  if (mainTab === "DATA_HUB" && (dataHubTab === "CONTRACTS" || dataHubTab === "DEPTH_CHARTS")) {
    loadCalcValues(getLeagueNumQbs(selectedLeague));
  }
}, [mainTab, dataHubTab, selectedLeague, loadCalcValues]);

useEffect(() => {
  if (mainTab === "DATA_HUB" && dataHubTab === "RANKINGS") {
    loadRedraftValues();
  }
}, [mainTab, dataHubTab, loadRedraftValues]);

useEffect(() => {
  if (mainTab === "LEAGUES" && leagueHubTab === "OVERVIEW" && !leagueOverviewLoaded) {
    loadLeagueOverview();
    loadNflState();
    loadRedraftValues();
  }
  // The To-Do hub is built from the same overview rosters (plus the lineup status below).
  if (mainTab === "TODO" && !leagueOverviewLoaded && leagues.length > 0) {
    loadLeagueOverview();
    loadNflState();
  }
  // Also load overview when Alerts or the Dashboard opens — Alerts needs it for
  // cross-league data, and the Dashboard's Your Teams grid needs full per-league
  // rosters (not just the user's own) to rank/bucket each team's direction (Phase J).
  if ((mainTab === "ALERTS" || mainTab === "DASHBOARD") && !leagueOverviewLoaded && leagues.length > 0) {
    loadLeagueOverview();
    loadRedraftValues();
  }
  // leagueOverviewLoaded guards against duplicate calls; leagues.length triggers when leagues first load
}, [mainTab, leagueHubTab, leagueOverviewLoaded, leagues.length, loadLeagueOverview, loadNflState, loadRedraftValues]);

// Keep leagueOverviewData (and the Overview status dots, Roster Overview's IR columns, and
// allLeagueData's injury report / Dashboard grid derived from it) from sitting stale for the
// whole session once it's first loaded. loadLeagueOverview re-fetches every league through
// sleeperApi, which already caches rosters for 3m client-side (TTL.leagueRosters) — polling every
// 2m just means the next poll after that 3m mark picks up a real refetch, bounding staleness to a
// few minutes without hammering Sleeper on every tick. Manual "Refresh Rosters" on the Overview
// tab and Roster Overview's Refresh still exist for an immediate force-refresh.
// useVisibilityPolling pauses while the tab is hidden and never overlaps a still-running load.
const showsLeagueOverviewData =
  (mainTab === "LEAGUES" && (leagueHubTab === "OVERVIEW" || leagueHubTab === "ROSTER_OVERVIEW" || leagueHubTab === "ROSTER_CRUNCH")) ||
  mainTab === "TODO" ||
  mainTab === "ALERTS" ||
  mainTab === "DASHBOARD";
useVisibilityPolling(
  () => loadLeagueOverview(),
  showsLeagueOverviewData && leagueOverviewLoaded ? 2 * 60 * 1000 : null
);

// The same views flag IR-eligible players (Roster Overview, the To-Do hub, the Alerts injury
// report) and leave out anyone whose game this week has kicked off — Sleeper locks him until the
// week turns over. That needs this week's scoreboard: loaded on entry (Overview and To-Do already
// load it with their projections), then re-read silently every 2 minutes so a kickoff while the
// page sits open drops him without a reload. The scoreboard is 30s server-cached ESPN, not Sleeper.
useEffect(() => {
  if ((mainTab === "LEAGUES" && leagueHubTab === "ROSTER_OVERVIEW") || mainTab === "ALERTS") {
    loadSchedule(currentNflWeek);
  }
}, [mainTab, leagueHubTab, currentNflWeek, loadSchedule]);
useVisibilityPolling(
  () => loadSchedule(currentNflWeek, { bypass: true }),
  showsLeagueOverviewData && currentNflWeek > 0 ? 2 * 60 * 1000 : null
);

useEffect(() => {
  if (mainTab === "LEAGUES" && leagueHubTab === "STARTERS") {
    loadNflState();
    if (selectedLeague?.league_id) loadCalcValues(getLeagueNumQbs(selectedLeague));
    // StartersTab scores in-season players from projectionData, which useProjections
    // clears (and marks !projectionLoaded) whenever the selected league's scoring
    // settings change — switching leagues while already on this tab left every score
    // reading 0 until some OTHER tab (Simulator, Gameday, Data Hub Projections)
    // happened to reload it. Mirrors the Simulator/Overview effect below.
    const startersProjectionWeek = currentNflWeek;
    if (projectionWeek !== startersProjectionWeek) {
      setProjectionWeek(startersProjectionWeek);
      setProjectionLoaded(false);
      loadProjections(startersProjectionWeek === 0 ? "season" : startersProjectionWeek, enabledExtraSources);
    } else if (!projectionLoaded) {
      loadProjections(startersProjectionWeek === 0 ? "season" : startersProjectionWeek, enabledExtraSources);
    }
    // Real per-team game state (Live/Final vs Upcoming) for the Lineup Coach's
    // lock-out rule — projection sources don't reliably populate per-player
    // kickoff timestamps (see Gameday Hub's own fix for the same gap), so this
    // is the only reliable signal for "has this player's game already started."
    // No-ops offseason (loadSchedule ignores a week of 0).
    loadSchedule(startersProjectionWeek);
  }
  // projectionWeek/projectionLoaded are in deps and set inside this effect; the conditional guards prevent loops
}, [mainTab, leagueHubTab, selectedLeague?.league_id, selectedLeague, currentNflWeek, projectionWeek, projectionLoaded, enabledExtraSources, loadCalcValues, loadNflState, loadProjections, loadSchedule, setProjectionLoaded, setProjectionWeek]);

useEffect(() => {
  if (mainTab === "LEAGUES" && leagueHubTab === "POWER_RANKINGS" && selectedLeague?.league_id) {
    loadCalcValues(getLeagueNumQbs(selectedLeague));
    loadRedraftValues();
  }
}, [mainTab, leagueHubTab, selectedLeague?.league_id, selectedLeague, loadCalcValues, loadRedraftValues]);

// The Rosters and Opp Rosters tabs show league-adjusted values and per-position ranks, both read
// from calcFcValues — but nothing loaded it here, so opening either tab first showed raw superflex
// values (no TE premium / pass-TD scaling) and every rank as "—" until another hub happened to
// load it (found 2026-11-08 comparing against the shared /roster page, which loads it itself).
useEffect(() => {
  if (mainTab === "LEAGUES" && (leagueHubTab === "ROSTERS" || leagueHubTab === "OPP_ROSTERS") && selectedLeague?.league_id) {
    loadCalcValues(getLeagueNumQbs(selectedLeague));
  }
}, [mainTab, leagueHubTab, selectedLeague?.league_id, selectedLeague, loadCalcValues]);

useEffect(() => {
  if (mainTab === "LEAGUES" && leagueHubTab === "ACTIVITY" && selectedLeague?.league_id) {
    setActivityTransactions([]);
    loadActivity(selectedLeague.league_id);
  }
}, [mainTab, leagueHubTab, selectedLeague?.league_id, loadActivity, setActivityTransactions]);

// Auto-load data needed by the player profile panel whenever it opens
useEffect(() => {
  if (!playerProfileId) return;
  if (Object.keys(redraftValues).length === 0) loadRedraftValues();
  if (!leagueOverviewLoaded && leagues.length > 0 && user) loadLeagueOverview();
}, [playerProfileId, leagues.length, user, leagueOverviewLoaded, redraftValues, loadRedraftValues, loadLeagueOverview]);

// The Simulator/Overview projections effect and the Season Simulator's weekly-matchups effect
// sit below the useSimulatorState call: a Run All Sims pass needs both for every league it steps
// through, wherever the user is, and the queue only exists after that call.

useEffect(() => {
  if (mainTab !== "GAMEDAY_HUB") return;
  loadNflState();
}, [mainTab, loadNflState]);


useEffect(() => {
  const currentWeek = currentNflWeek;

  if (mainTab !== "GAMEDAY_HUB") return;
  if (!currentWeek) {
    setGamedayMatchups([]);
    setSelectedGamedayMatchupId(null);
    return;
  }

  // Week-level data every Gameday view needs. Deliberately NOT gated on a selected
  // league: the cross-league Dashboard works with none, and without the scoreboard
  // and projections it rendered every starter as "upcoming" with nothing left to score.
  if (projectionWeek !== currentWeek) {
    setProjectionWeek(currentWeek);
    setProjectionLoaded(false);
    loadProjections(currentWeek, enabledExtraSources);
  } else if (!projectionLoaded) {
    loadProjections(currentWeek, enabledExtraSources);
  }
  loadSchedule(currentWeek);

  // Only the single-league Matchups tab needs a league's own matchup rows.
  if (selectedLeague?.league_id) loadGamedayMatchups(selectedLeague.league_id, currentWeek);
}, [mainTab, selectedLeague?.league_id, currentNflWeek, projectionWeek, projectionLoaded, enabledExtraSources, loadProjections, loadGamedayMatchups, loadSchedule, setProjectionLoaded, setProjectionWeek, setGamedayMatchups, setSelectedGamedayMatchupId]);

useEffect(() => {
  if (mainTab !== "GAMEDAY_HUB" || gamedayHubTab !== "DASHBOARD") return;
  const currentWeek = currentNflWeek;
  if (!currentWeek || gamedayDashboardWeek === currentWeek) return;
  loadGamedayDashboard(leagues, user, currentWeek);
}, [mainTab, gamedayHubTab, currentNflWeek, gamedayDashboardWeek, loadGamedayDashboard, leagues, user]);


useEffect(() => {
  if (!supabaseUser || !selectedLeague?.league_id) return;
  supabase
    .from("leaguemate_profiles")
    .select("profiles")
    .eq("user_id", supabaseUser.id)
    .eq("league_id", selectedLeague.league_id)
    .single()
    .then(({ data, error }) => {
      if (error || !data?.profiles || !Array.isArray(data.profiles)) return;
      setLeagueMateProfileCache((prev) => ({
        ...prev,
        [selectedLeague.league_id]: data.profiles,
      }));
    });
}, [supabaseUser, selectedLeague?.league_id]);




useEffect(() => {
  if (mainTab === "DATA_HUB" && (dataHubTab === "PROJECTIONS" || dataHubTab === "STAT_PROJECTIONS") && !projectionLoaded) {
    loadProjections(projectionWeek === 0 ? 'season' : projectionWeek, enabledExtraSources);
  }
}, [mainTab, dataHubTab, projectionLoaded, projectionWeek, enabledExtraSources, loadProjections]);

// Rookie board save + load effects live in useRookieBoardState (extracted hook).

useEffect(() => {
  if (!selectedLeague || mainTab !== "DRAFT" || draftHubSection !== "BOARD" || !draftBoardLoads) return;
  refreshDraftBoard();
}, [selectedLeague, mainTab, draftHubSection, draftBoardLoads, refreshDraftBoard]);

  // -------------------------
  // LOAD ALL LEAGUES FOR SHARES
  // -------------------------
  // allLeagueData is derived from the League Overview (above), so start that load whenever the
  // user or their league list changes — not only when a tab that shows it opens (Shares never
  // did) — and restore the last selected league alongside it rather than after it.
  useEffect(() => {
    if (!user || !leagues.length) return;
    loadLeagueOverview();
    const savedLeague = getLocalStorageItem<{ league_id: string } | null>("selectedLeague", null);
    if (savedLeague) {
      const match = leagues.find((l) => l.league_id === savedLeague.league_id);
      if (match) loadRosterRef.current?.(match);
    }
  }, [user, leagues, loadLeagueOverview]);

  // loadRoster's 2h leagueData_* roster copy was retired 10/10 — sleeperApi's own cache is the only
  // browser layer now. Clear what older builds left so it stops holding localStorage quota.
  useEffect(() => { removeLocalStorageItemsByPrefix("leagueData_"); }, []);

  // -------------------------
  // SHARES
  // -------------------------
  const totalLeagues = allLeagueData.length || 1;

  const shares = useMemo(() => {
    const map: Record<string, { count: number; leagues: string[]; starters: string[] }> = {};
    allLeagueData.forEach((entry) => {
      const roster = entry.roster;
      if (!roster) return;
      roster.players?.forEach((playerId: string) => {
        if (!map[playerId]) map[playerId] = { count: 0, leagues: [], starters: [] };
        map[playerId].count++;
        map[playerId].leagues.push(entry.leagueName);
        if (roster.starters?.includes(playerId)) map[playerId].starters.push(entry.leagueName);
      });
    });
    return map;
  }, [allLeagueData]);

  // -------------------------
// LOAD LEAGUE 
// -------------------------
const { begin: beginLoadRoster, isCurrent: isLoadRosterCurrent } = useLatestRequest();
const loadRoster = useCallback(async (league: SleeperLeague) => {
  // Sequence guard: rapid league switches overlap, and a slower earlier call must not commit
  // its rosters/picks/users over the league the user actually ended up on.
  const seq = beginLoadRoster();
  const isStale = () => !isLoadRosterCurrent(seq);
  const loadStartedAt = Date.now();

  // ── Save recent league ───────────────────────────────────────────────────
  let recents = getLocalStorageItem<{ league_id: string; name: string }[]>("recentLeagues", []);
  recents = recents.filter((l) => l.league_id !== league.league_id);
  recents.unshift({ league_id: league.league_id, name: league.name });
  setLocalStorageItem("recentLeagues", recents.slice(0, 5));

  setSelectedLeague(league);

  // ── Step 1: Rosters, traded picks, drafts, and league users ─────────────
  // Straight through sleeperApi's own browser cache (rosters 3m — the same entries the League
  // Overview reads — traded picks / users 10m, drafts 30m). The separate 2h leagueData_* copy that
  // sat on top of it was retired 10/10: it held a roster for up to two hours past any trade,
  // waiver or IR move. Owner names come from the one league-users call rather than a
  // /user/{id} lookup per roster.
  const [allRosters, tradedPicksData, draftsData, leagueUsers] = await Promise.all([
    sleeperApi.getLeagueRosters(league.league_id),
    sleeperApi.getLeagueTradedPicks(league.league_id),
    sleeperApi.getLeagueDrafts(league.league_id),
    sleeperApi.getLeagueUsers(league.league_id),
  ]);
  if (isStale()) return;
  setRosters(allRosters);
  setSelectedLeagueRookieDraft(draftsData.find((d) => d.season === CURRENT_YEAR) ?? null);

  // ── Owner names + standings (from the league-users call in step 1) ───────
  // Set before the no-roster early return below: the Season Simulator and Run All Sims read
  // them for every team, and a league with no roster of mine (co-owned under another owner_id)
  // used to keep the previous league's standings, matched to these teams by roster_id.
  const displayNameById = new Map(leagueUsers.map((u) => [u.user_id, u.display_name]));
  const userMap: Record<string | number, string> = {};
  allRosters.forEach((r) => {
    const name = displayNameById.get(r.owner_id);
    if (name) {
      userMap[r.roster_id] = name;
      userMap[r.owner_id] = name;
    }
  });
  setUsers(userMap);
  setStandings(buildStandingRows(allRosters));

  // ── Step 2: Synchronous work derived from rosters ────────────────────────
  // (Free agents are derived from `rosters` + the player map — see `freeAgents` above.)
  const myRoster = allRosters.find((r) => r.owner_id === user?.user_id);
  if (!myRoster) { setReadyLeagueId(league.league_id); return; }
  setRoster(myRoster);
  setRosterAsOf(loadStartedAt - ROSTER_DATA_MAX_AGE_MS);

  // ── Steps 2/4/6: Pick window, traded-pick ownership, and draft slots ─────
  // Shared with useSpyState/useLeagueOverview via buildLeaguePickPool — see
  // __tests__/hooks/pickWindowCopies.test.ts for the pinned per-caller behavior.
  const tempPicks = buildLeaguePickPool(allRosters, tradedPicksData, draftsData, "perLeague");
  const currentDraft = draftsData.find((d) => d.season === CURRENT_YEAR);

  // ── Step 5: My picks (after trades applied and rounds trimmed) ───────────
  const myPicks = sortOwnerPicks(tempPicks, myRoster.roster_id);

  // ── Reconcile stale own-roster dispositions ───────────────────────────
  // A Core/Pricey/Shopping/Offload tag is only meaningful while the asset is still mine.
  // If it was traded away since the tag was set, clear it here so it can't silently
  // resurface if the same player/pick is ever reacquired. Opponent-side tags (SELL_NO/
  // SELL_OK) don't need this: they're keyed per-roster (opponentAssetKey) and self-correct
  // on any trade without reconciliation.
  {
    const currentAssetIds = new Set<string>([
      ...(myRoster.players ?? []),
      ...myPicks.map((p) => pickDispositionKey(p)),
    ]);
    const myTagsForLeague = leaguePlayerTagsRef.current[league.league_id] ?? {};
    for (const [assetId, rawTag] of Object.entries(myTagsForLeague)) {
      const tag = normalizeDisposition(rawTag);
      if (!tag || !MY_DISPOSITIONS.some((d) => d.value === tag)) continue;
      if (!currentAssetIds.has(assetId)) handleSetAssetDisposition(league.league_id, assetId, null);
    }
  }

  setSelectedLeagueDraftHasOccurred(currentDraft?.status !== "pre_draft");

  setAllPicks(tempPicks);
  setPicks(myPicks);
  setReadyLeagueId(league.league_id);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- setReadyLeagueId is a stable setter; TDZ prevents adding to deps (useSimulatorState is called after this callback)
}, [user, beginLoadRoster, isLoadRosterCurrent]);
loadRosterRef.current = loadRoster;

// Manual snapshot save — callable from the Data Hub button.
// Uses generic FC values (players[id].value) rather than league-adjusted calcFcValues so that
// scoring rule changes don't create artificial trend movement.
const saveSnapshotNow = async () => {
  if (!supabaseUser) return;
  const snap: Record<string, { full_name: string; value: number; team: string; status: string; active: boolean; shareCount: number }> = {};
  Object.entries(players).forEach(([playerId, p]) => {
    if (!p || !["QB", "RB", "WR", "TE"].includes(p.position)) return;
    const value = p.value ?? 0;
    if (value <= 0) return;
    snap[playerId] = { full_name: p.full_name, value, team: p.team || "", status: p.status, active: p.active, shareCount: 0 };
  });
  if (Object.keys(snap).length === 0) return; // values not loaded yet
  const recordedAt = new Date().toISOString();
  try {
    await supabase
      .from("player_value_snapshots")
      .upsert(
        { user_id: supabaseUser.id, snapshot: snap, recorded_at: recordedAt },
        { onConflict: "user_id" }
      );
  } catch (err: unknown) {
    log.error("player_value_snapshots upsert failed", { err: String(err) });
  }
  const newSnap = { players: snap, recorded_at: recordedAt };
  historicalSnapshotRef.current = newSnap;
  setHistoricalSnapshot(newSnap);
};




  // Same gate as currentNflWeek, kept under its Gameday-facing name: it is part of this hook's
  // return contract and threaded through HubRouter into LeagueMatchupsTab.
  const gamedayWeek = currentNflWeek;
  const gamedayMatchupCards = useMemo((): GamedayMatchup[] => {
    const built = buildGamedayMatchups(selectedLeague, rosters, gamedayMatchups, gamedayWeek, gamedayPlayers, lineupProjectionData, users, scheduleByTeam, liveStatsByPlayerId, gamedayModel);
    if (built.length < 2) return built;

    // Feature the user's own matchup first, ahead of the soonest-kickoff
    // ordering buildGamedayMatchups otherwise applies — everything else keeps
    // that original order.
    const myRosterId = rosters.find((r) => r.owner_id === user?.user_id)?.roster_id;
    if (myRosterId == null) return built;
    const myIndex = built.findIndex((m) => m.teams.some((t) => t.rosterId === myRosterId));
    if (myIndex <= 0) return built;
    const reordered = [...built];
    const [mine] = reordered.splice(myIndex, 1);
    reordered.unshift(mine);
    return reordered;
  }, [selectedLeague, rosters, gamedayMatchups, gamedayWeek, gamedayPlayers, lineupProjectionData, users, scheduleByTeam, liveStatsByPlayerId, gamedayModel, user?.user_id]);
  const selectedGamedayMatchup = useMemo(
    () => gamedayMatchupCards.find((card) => card.matchupId === selectedGamedayMatchupId) || gamedayMatchupCards[0] || null,
    [gamedayMatchupCards, selectedGamedayMatchupId]
  );
  useEffect(() => {
    if (!gamedayMatchupCards.length) {
      setSelectedGamedayMatchupId(null);
      return;
    }
    if (!gamedayMatchupCards.some((card) => card.matchupId === selectedGamedayMatchupId)) {
      setSelectedGamedayMatchupId(gamedayMatchupCards[0].matchupId);
    }
  }, [gamedayMatchupCards, selectedGamedayMatchupId, setSelectedGamedayMatchupId]);
  // Manual refreshes bypass every cache layer (browser TTL + the proxy's 5-minute
  // server cache) — the scores themselves are what the user is asking to re-check.
  const onRefreshGamedayDashboard = useCallback(() => {
    if (!gamedayWeek) return;
    loadSchedule(gamedayWeek, { bypass: true });
    loadGamedayDashboard(leagues, user, gamedayWeek, { bypass: true });
  }, [gamedayWeek, loadSchedule, loadGamedayDashboard, leagues, user]);
  const onRefreshGamedaySnapshot = useCallback(() => {
    if (!gamedayWeek) return;
    if (selectedLeague?.league_id) loadGamedayMatchups(selectedLeague.league_id, gamedayWeek, { bypass: true });
    loadSchedule(gamedayWeek, { bypass: true });
    loadProjections(gamedayWeek, enabledExtraSources, { fresh: true });
  }, [gamedayWeek, selectedLeague?.league_id, loadGamedayMatchups, loadSchedule, loadProjections, enabledExtraSources]);

  // ── Live polling ──────────────────────────────────────────
  // Matchup points only move while a game is Live, so only the (cheap, 30s
  // server-cached) scoreboard is polled outside that. Every poll is visibility-
  // gated and silent: a failed tick keeps what's on screen instead of blanking it.
  const gamedayPollPlan = useMemo(() => getGamedayPollPlan(scheduleByTeam), [scheduleByTeam]);
  const gamedayHubActive = mainTab === "GAMEDAY_HUB" && gamedayWeek > 0;
  const gamedayLive = gamedayHubActive && gamedayPollPlan.anyLive;
  const selectedLeagueId = selectedLeague?.league_id ?? null;

  useVisibilityPolling(
    () => loadSchedule(gamedayWeek, { bypass: true }),
    gamedayHubActive ? gamedayPollPlan.scoreboardMs : null
  );
  useVisibilityPolling(
    () => selectedLeagueId ? loadGamedayMatchups(selectedLeagueId, gamedayWeek, { bypass: true, silent: true }) : undefined,
    gamedayHubActive && gamedayHubTab === "MATCHUPS" && selectedLeagueId ? gamedayPollPlan.matchupsMs : null
  );
  // Live stat lines feed the per-stat pace model. One shared, server-cached fetch
  // serves both tabs; fetched immediately when a game goes live, then polled.
  const nflSeason = nflState?.season ?? null;
  useVisibilityPolling(
    () => nflSeason ? loadLiveStats(nflSeason, gamedayWeek) : undefined,
    gamedayHubActive ? gamedayPollPlan.matchupsMs : null
  );
  useEffect(() => {
    if (gamedayLive && nflSeason) loadLiveStats(nflSeason, gamedayWeek);
  }, [gamedayLive, nflSeason, gamedayWeek, loadLiveStats]);
  // ESPN injury report: loaded all regular season, not just in the Gameday Hub —
  // the Lineup Coach and the League Overview dot read its fresher statuses and
  // news notes too. Every 10 minutes while the tab is visible (statuses move
  // around inactives time, not second to second; the route caches 5 minutes).
  const injuryFeedActive = gamedayHubActive || currentNflWeek > 0;
  useEffect(() => {
    if (injuryFeedActive) loadInjuries();
  }, [injuryFeedActive, loadInjuries]);
  useVisibilityPolling(() => loadInjuries(), injuryFeedActive ? 10 * 60_000 : null);

  // Cross-league: one request per league, so poll slower and only leagues that
  // actually have a live starter (either side) — see POLL_LIVE_DASHBOARD_MS.
  const liveDashboardLeagueIds = useMemo(
    () => gamedayDashboardEntries
      .filter((entry) => (entry.myTeam?.liveStarters ?? 0) + (entry.oppTeam?.liveStarters ?? 0) > 0)
      .map((entry) => entry.league.league_id),
    [gamedayDashboardEntries]
  );
  useVisibilityPolling(
    () => refreshGamedayDashboardMatchups(liveDashboardLeagueIds, gamedayWeek),
    gamedayHubActive && gamedayHubTab === "DASHBOARD" ? gamedayPollPlan.dashboardMs : null
  );

  // Switching to a tab that was last loaded before games went live: catch up
  // immediately instead of waiting a full poll interval on stale numbers.
  useEffect(() => {
    if (!gamedayLive) return;
    if (gamedayHubTab === "MATCHUPS" && selectedLeagueId) {
      loadGamedayMatchups(selectedLeagueId, gamedayWeek, { bypass: true, silent: true });
    } else if (gamedayHubTab === "DASHBOARD" && gamedayDashboardWeek === gamedayWeek) {
      refreshGamedayDashboardMatchups(liveDashboardLeagueIds, gamedayWeek);
    }
    // liveDashboardLeagueIds intentionally omitted: this is a tab-switch/go-live catch-up, not a poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gamedayLive, gamedayHubTab, selectedLeagueId, gamedayWeek, gamedayDashboardWeek, loadGamedayMatchups, refreshGamedayDashboardMatchups]);

  // When the last live game ends, the final matchup poll can predate the final
  // whistle (and Sleeper posts stat corrections a few minutes later) — re-pull
  // once shortly after and once again a couple of minutes on.
  const finalCatchUpRef = useRef<() => void>(() => {});
  useEffect(() => {
    finalCatchUpRef.current = () => {
      if (selectedLeagueId) loadGamedayMatchups(selectedLeagueId, gamedayWeek, { bypass: true, silent: true });
      refreshGamedayDashboardMatchups(gamedayDashboardEntries.map((entry) => entry.league.league_id), gamedayWeek);
    };
  });
  const wasLiveRef = useRef(false);
  useEffect(() => {
    const wasLive = wasLiveRef.current;
    wasLiveRef.current = gamedayLive;
    if (!wasLive || gamedayLive) return;
    const timers = [30_000, 150_000].map((ms) => setTimeout(() => finalCatchUpRef.current(), ms));
    return () => timers.forEach(clearTimeout);
  }, [gamedayLive]);

  // Projections are a pre-game snapshot, but inactives land ~90 min before kickoff
  // and the proxies cache for an hour. Once a game is inside that window, re-pull
  // (bypassing the proxy caches) at most every PROJECTION_REFRESH_MS.
  const lastFreshProjectionAtRef = useRef(0);
  useEffect(() => {
    if (!gamedayHubActive || !gamedayPollPlan.refreshProjections || !projectionLoaded) return;
    if (Date.now() - lastFreshProjectionAtRef.current < PROJECTION_REFRESH_MS) return;
    lastFreshProjectionAtRef.current = Date.now();
    loadProjections(gamedayWeek, enabledExtraSources, { fresh: true });
  }, [gamedayHubActive, gamedayPollPlan, projectionLoaded, gamedayWeek, enabledExtraSources, loadProjections]);
  // ── League-adjusted FC dynasty values (Tier 3 scoring) ──────────────────
  // Scales raw FantasyCalc values by per-position multipliers derived from the
  // selected league's scoring settings vs. the FC baseline (full PPR, 4pt TDs,
  // no TEP). Falls back to raw calcFcValues when no league is selected.
  // Used by TradeHub and LeagueHub (absolute dynasty rankings in DataHub and
  // DraftHub always use raw calcFcValues).
  const leagueAdjustedFcValues = useMemo((): Record<string, number> => {
    const scoring = selectedLeague?.scoring_settings;
    if (!scoring || Object.keys(calcFcValues).length === 0) return calcFcValues;
    return applyScoringMultipliers(calcFcValues, computeScoringMultipliers(scoring), players);
  }, [selectedLeague?.scoring_settings, calcFcValues, players]);

  // ── Personal-ranking buy/sell signal → Trade Finder (Phase 2 swap) ───────
  // Derives the Finder's opinion input from the user's personal board vs. the
  // market consensus (same league-adjusted dynasty universe the DataHub Personal
  // view shows, via the shared buildConsensusOrder). Both maps below are sparse —
  // only non-neutral players appear; the Finder defaults the rest to NEUTRAL.
  // This replaces the manual playerDispositions dropdowns as the Finder's opinion
  // source — the dropdowns still render until Phase 3 strips them.
  const consensusOrderForFinder = useMemo(
    () => buildConsensusOrder(players, (id) => leagueAdjustedFcValues[id] ?? 0),
    [players, leagueAdjustedFcValues]
  );
  // finderSignals = the raw PersonalSignal map the Finder's block predicates read
  // directly (STRONG_SELL ⇒ never acquire). finderDispositions = the same map
  // adapted to the legacy sell/buy strings the tuned scoring still keys off of.
  const finderSignals = useMemo<Record<string, PersonalSignal>>(
    () => buildPersonalSignals(personalOrdering, consensusOrderForFinder),
    [personalOrdering, consensusOrderForFinder]
  );
  // finderRankGaps = the raw vsMkt rank delta per player (same "+4 / -3" the
  // DataHub Personal view shows), for the Trade Finder cards to display
  // alongside each player instead of just the derived buy/sell signal.
  const finderRankGaps = useMemo<Record<string, number>>(
    () => buildPersonalRankGaps(personalOrdering, consensusOrderForFinder),
    [personalOrdering, consensusOrderForFinder]
  );
  const finderDispositions = useMemo(
    () => buildPersonalDispositions(personalOrdering, consensusOrderForFinder),
    [personalOrdering, consensusOrderForFinder]
  );

  // ── League-adjusted redraft values ───────────────────────────────────────
  // Applies the same per-position scoring multipliers to raw redraft values
  // so they're consistent with the league-adjusted dynasty values above.
  const leagueAdjustedRedraftValues = useMemo((): Record<string, number> => {
    const scoring = selectedLeague?.scoring_settings;
    if (!scoring || Object.keys(redraftValues).length === 0) return redraftValues;
    return applyScoringMultipliers(redraftValues, computeScoringMultipliers(scoring), players);
  }, [selectedLeague?.scoring_settings, redraftValues, players]);

  // ── Win-now values (prediction model stage 15) ───────────────────────────
  // While the model is the wanted source (the lineup tools' one Consensus | Model choice), the Direction grid's
  // redraft rank reads the model's points above a replacement starter (rest of season; next season once this one's
  // games are over) on the market's redraft scale. Null: the market's redraft values, as before.
  const winNow = useWinNowValues({
    enabled: lineupProjections.wanted === "model",
    season: modelSeason,
    week: currentNflWeek,
    rosterPositions: selectedLeague?.roster_positions,
    teams: rosters.length,
    scoring: selectedLeague?.scoring_settings,
    redraftValues: leagueAdjustedRedraftValues,
  });
  const directionRedraftValues = winNow.values ?? leagueAdjustedRedraftValues;
  const directionWinNowSource: "model-ros" | "model-next" | "market" =
    winNow.values ? (winNow.horizon === "ros" ? "model-ros" : "model-next") : "market";

  // ── The offseason mock rookie draft reads the user's board (positional value stage 8) ──
  // Outside the regular season, while the selected league's rookie draft is still ahead, the
  // Simulator (and Run All Sims, which saves it to the same history rows the weekly cron writes)
  // gives the user's team their board in this league's order, as the cron does (the user's call,
  // 2026-11-28), so the board and the NFL seasons its order reads load then on any tab.
  const simMockDraftRuns = nflState != null && currentNflWeek === 0 && selectedLeague != null
    && !rookieDraftDone(selectedLeagueRookieDraft);

  // ── The user's draft board in the live draft (draft board sync Stage 4) ──
  // The Scouting prospects in the Draft Hub board's order, given the market
  // pool's ADP / FC by their linked Sleeper id (by name until linked). It drives the user's own predicted
  // slots, Top Available and the position counts; the pool (`rookies`) drives
  // everyone else's predictions and REACH/VALUE.
  const { rows: draftBoardProspects, settled: draftBoardSettled } =
    useDraftBoardProspects(supabaseUser?.id ?? null, nflState, mainTab === "DRAFT" || simMockDraftRuns);
  // In the drafting league's order (positional value stage 3): OVR place × the
  // league's multiplier on the user's Pick Values, as the Rookie Big Board's
  // "Order for" shows it; OVR until the NFL seasons load (on the Live Draft Board, and on any tab
  // while the offseason mock rookie draft runs).
  const liveDraftOrder = useLiveDraftLeagueOrder(
    draftBoardProspects, leagues, selectedLeague?.league_id ?? null, pickFcValues,
    (mainTab === "DRAFT" && draftHubSection === "BOARD" && draftBoardLoads) || simMockDraftRuns,
  );
  const liveDraftOrderView = liveDraftOrder.view;
  // A linked prospect (the Sleeper link, migration 110) is his Sleeper id; his FC value comes from
  // the player map by that id when Sleeper's ADP list (the pool) doesn't carry him.
  const boardRookies = useMemo(
    () => draftBoardRookies(liveDraftOrder.rows, rookies, (id) => players[id]?.value),
    [liveDraftOrder.rows, rookies, players],
  );
  // The user's slots go down the board, then past it into the pool.
  const myPickList = useMemo(() => unionRookies(boardRookies, rookies), [boardRookies, rookies]);
  // Everyone else picks from the pool plus any board prospect Sleeper doesn't list yet.
  const marketPool = useMemo(() => unionRookies(rookies, boardRookies), [rookies, boardRookies]);

  // ── Projected rookies per roster for the season simulator ────────────────
  // Runs a simplified draft sim to project which rookie lands on each team. Only active in
  // offseason mode — in-season, rookies are already on Sleeper rosters. Every team is covered,
  // not just the user's, so the simulator reflects the full offseason landscape for all owners.
  // As the weekly simulation-history cron does it (lib/helpers/simRookies.ts): the user's team
  // picks down their board in this league's order, then past it into the market (myPickList);
  // everyone else takes the market's best available (marketPool, by FC value); a rookie
  // FantasyCalc hasn't valued yet is worth his consensus place's pick value on the user's Pick
  // Values (consensusPlaceholder) until it does.
  const myRookieRosterId = useMemo(() => {
    const me = user?.user_id;
    if (!me) return null;
    const r = rosters.find((x) => x.owner_id === me || (x.co_owners ?? []).includes(me));
    return r ? Number(r.roster_id) : null;
  }, [rosters, user?.user_id]);
  const unvaluedRookieValue = useMemo(
    () => consensusPlaceholder(draftBoardProspects, liveDraftOrderView.curve),
    [draftBoardProspects, liveDraftOrderView.curve],
  );
  // Prediction model stage 16: while the model is the Simulator's offseason source, the mock draft's rookies read
  // the rookie model. A drafted rookie on Sleeper is already in the cron's next-season save (winNow.nextPpg, by
  // Sleeper id); the rest come from the draft board: a prospect's applied pick and his team's room, or before the
  // draft his place on the consensus big board. A rookie on neither keeps FC ÷ 425.
  const rookieModelRuns = simMockDraftRuns && winNow.nextPpg != null;
  const boardRookieRows = useBoardRookieRows(draftBoardProspects, draftBoardProspects[0]?.draft_class_year ?? null, rookieModelRuns);
  const offseasonLines = useMemo((): ReadonlyMap<string, number> | null => {
    const base = winNow.nextPpg;
    if (!base || !rookieModelRuns || boardRookieRows.size === 0) return base;
    const rules = selectedLeague?.scoring_settings ?? DEFAULT_SCORING;
    const byId = new Map<string, number>(), byName = new Map<string, number>();
    for (const p of draftBoardProspects) {
      const row = boardRookieRows.get(p.id);
      if (!row) continue;
      const s = nextSeasonSummary(row, rules);
      const strength = rookieStrength(s.ppg, s.games);
      if (p.sleeper_id) byId.set(String(p.sleeper_id), strength);
      const key = normalizeRookieName(p.name);
      if (key && !byName.has(key)) byName.set(key, strength);
    }
    const out = new Map(base);
    for (const r of marketPool) {
      const id = rookiePoolId(r);
      if (out.has(id)) continue;
      const strength = (r.player_id ? byId.get(String(r.player_id)) : undefined) ?? byName.get(normalizeRookieName(r.name));
      if (strength != null) out.set(id, strength);
    }
    return out;
  }, [winNow.nextPpg, rookieModelRuns, boardRookieRows, draftBoardProspects, marketPool, selectedLeague?.scoring_settings]);
  const projectedRookiesByRoster = useMemo(
    () => projectRookiesByRoster({
      selectedLeague,
      nflState,
      draftSettings: selectedLeagueRookieDraft,
      rosters,
      rookies: marketPool,
      allPicks,
      leagueAdjustedFcValues,
      ownPickLists: myRookieRosterId != null && boardRookies.length
        ? new Map([[myRookieRosterId, myPickList]])
        : undefined,
      unvaluedRookieValue,
    }),
    [
      selectedLeague,
      nflState,
      selectedLeagueRookieDraft,
      rosters,
      marketPool,
      allPicks,
      leagueAdjustedFcValues,
      myRookieRosterId,
      boardRookies.length,
      myPickList,
      unvaluedRookieValue,
    ]
  );
  // Run All Sims saves a league only once the board and this league's order of it have settled
  // (loaded or failed), whenever the mock rookie draft runs for it.
  const rookieBoardReady = !simMockDraftRuns || (
    draftBoardSettled && (
      liveDraftOrderView.format == null || liveDraftOrderView.curve == null
      || liveDraftOrderView.value != null || liveDraftOrderView.error != null
    )
  );

  // Sleeper's projections for every regular-season week still to play, through the latest week any
  // of the user's leagues plays before its playoffs. Loaded whenever it's the regular season, not
  // just on the Simulator tab: selectedLeagueSimulation feeds pick values, direction and Trade
  // Finder previews from every tab. Scored for the selected league below.
  const simProjectionWeeks = useMemo(() => {
    const lastRegularWeek = leagues.reduce(
      (max, l) => Math.max(max, getRegularSeasonWeeks(l)), 0);
    return remainingRegularSeasonWeeks(currentNflWeek, lastRegularWeek);
  }, [leagues, currentNflWeek]);
  const { weeklyProjections: rawWeeklyProjections, settledKey: weeklyProjectionsSettledKey } =
    useWeeklyProjections(nflState?.season ?? null, simProjectionWeeks);
  const selectedLeagueWeeklyProjections = useMemo(
    () => scoreWeeklyProjections(rawWeeklyProjections, selectedLeague?.scoring_settings ?? DEFAULT_SCORING),
    [rawWeeklyProjections, selectedLeague?.scoring_settings]
  );
  const weeklyProjectionsSettled = simProjectionWeeks.length === 0
    || weeklyProjectionsSettledKey === weeklyProjectionsKey(nflState?.season ?? "", simProjectionWeeks);

  // This week's games already played count their real points in the sim (simulateLeague's
  // currentWeekGames), from the scoreboard when it's this week's. Keyed on each game's state and
  // quarter so a live-clock poll every 30s doesn't re-run 250 seasons; a quarter change or a final
  // does. Each league's live-week scores are re-fetched by the weekly-matchups effect below.
  const currentWeekGamesSignature = currentNflWeek > 0 && scheduleWeek === currentNflWeek
    ? Object.entries(scheduleByTeam)
        .map(([team, game]) => `${team}:${game.state}:${game.state === "Live" ? (game.status === "halftime" ? "H" : game.period ?? 0) : ""}`)
        .sort()
        .join("|")
    : "";
  const currentWeekGames = useMemo(
    () => (currentWeekGamesSignature ? scheduleByTeam : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-sim on a game's state/quarter change, not every clock tick
    [currentWeekGamesSignature]
  );
  const [liveWeekMatchupsFetchedAt, setLiveWeekMatchupsFetchedAt] = useState<Record<string, number>>({});

  const {
    selectedLeagueSimulation,
    committedSimsByLeague,
    leagueSimCache,
    simQueue,
    simProgress,
    simRunWait,
    simRunStartedAt,
    readyLeagueId, setReadyLeagueId,
    myDraftSlotPicks, setMyDraftSlotPicks,
    draftSlotEditing, setDraftSlotEditing,
    draftSlotSearchQuery, setDraftSlotSearchQuery,
    saveSimulationToSupabase,
    handleRunAllSims,
    runSimForLeague,
    previewTradeSimulation,
  } = useSimulatorState({
    selectedLeague,
    rosters,
    players,
    nflState,
    projectionData,
    projectionWeek,
    projectionLoadedFor,
    loadingProjections,
    loadingRedraft,
    redraftSettledNumQbs,
    playerStats,
    leagueWeeklyMatchups,
    standings,
    users,
    leagueAdjustedFcValues,
    leagueAdjustedRedraftValues,
    projectedRookiesByRoster,
    weeklyProjections: selectedLeagueWeeklyProjections,
    weeklyProjectionsSettled,
    currentWeekGames,
    scheduleWeek,
    liveWeekMatchupsFetchedAt,
    rookieBoardReady,
    simModel,
    simModelLoading: simModelStatus === "loading",
    offseasonLines,
    supabaseUser,
    leagues,
    loadRoster,
  });
  const simRunActive = simQueue.length > 0;

  useEffect(() => {
    // The To-Do hub's lineup items read the same leagueLineupStatus as the Overview dot, so it needs
    // this week's projections and schedule too. A Run All Sims pass needs them for each league it
    // selects, from any tab — useProjections clears the data whenever the league's scoring differs,
    // and this reloads it under the new scoring before the queue saves that league.
    if ((mainTab === "LEAGUES" && (leagueHubTab === "SIMULATOR" || leagueHubTab === "OVERVIEW")) || mainTab === "TODO" || simRunActive) {
      loadNflState();
      // The selected league's format, like the league-switch effect above — a no-arg call reused
      // whatever format loaded last and, early in a session, could supersede that effect's load.
      loadRedraftValues(selectedLeague ? getLeagueNumQbs(selectedLeague) : undefined);
      const simulatorProjectionWeek = currentNflWeek;
      if (projectionWeek !== simulatorProjectionWeek) {
        setProjectionWeek(simulatorProjectionWeek);
        setProjectionLoaded(false);
        loadProjections(simulatorProjectionWeek === 0 ? "season" : simulatorProjectionWeek, enabledExtraSources);
      } else if (!projectionLoaded) {
        loadProjections(simulatorProjectionWeek === 0 ? "season" : simulatorProjectionWeek, enabledExtraSources);
      }
      // OVERVIEW's League Overview lineup-status dot (and the To-Do hub's lineup items) need real
      // per-team game state for the same lock-out reason as the Starters effect above.
      loadSchedule(simulatorProjectionWeek);
    }
    // projectionWeek/projectionLoaded are in deps and set inside this effect; the conditional guards prevent loops
  }, [mainTab, leagueHubTab, simRunActive, selectedLeague, currentNflWeek, projectionWeek, projectionLoaded, enabledExtraSources, loadRedraftValues, loadProjections, loadNflState, loadSchedule, setProjectionLoaded, setProjectionWeek]);

  // Weekly matchups (the real schedule + played-week scores) for the Season Simulator tab, and for
  // every league a Run All Sims pass selects. Without them simulateLeague falls back to a generated
  // round-robin and projections alone, which is why a batch run (from the Overview, where these
  // never loaded) disagreed with the same league's Simulator tab.
  // Not gated on NFL's season_type: Sleeper generates each league's schedule right after its rookie
  // draft, weeks before the NFL regular season starts. Always try fetching it — simulateLeague
  // already falls back to a generated round-robin for any week Sleeper returns no matchups for, so
  // this is safe pre-draft too.
  // Keyed by league and never cancelled: a load that finishes after a league switch still lands, so
  // the next visit (or run) reuses it instead of asking Sleeper again — except the regular-season
  // week being played (2026-10-30): its scores feed the sim's already-played games, so it's
  // re-fetched when older than LIVE_WEEK_MATCHUPS_MAX_AGE_MS on a Simulator visit, and fresh from
  // Sleeper (bypassing the caches) for every league a run saves.
  const weeklyMatchupsInFlightRef = useRef(new Set<string>());
  useEffect(() => {
    const leagueId = selectedLeague?.league_id;
    if (!leagueId) return;
    // The Trade Finder and Calculator measure trades with this sim too. Without these scores it
    // runs on a generated schedule with no past results, not the league's real season.
    const measuresTrades = mainTab === "TRADE_HUB" && (tradeHubSection === "FINDER" || tradeHubSection === "CALCULATOR");
    if (!((mainTab === "LEAGUES" && leagueHubTab === "SIMULATOR") || measuresTrades || simRunActive)) return;
    const inFlight = weeklyMatchupsInFlightRef.current;
    if (inFlight.has(leagueId)) return;
    const regularSeasonWeeks = getRegularSeasonWeeks(selectedLeague);
    const liveWeek = currentNflWeek >= 1 && currentNflWeek <= regularSeasonWeeks ? currentNflWeek : 0;
    const existing = leagueWeeklyMatchups[leagueId];
    const fetchedAt = liveWeekMatchupsFetchedAt[leagueId];
    const liveWeekStale = liveWeek > 0 && (
      fetchedAt == null
      || (simRunActive ? fetchedAt < (simRunStartedAt ?? 0) : Date.now() - fetchedAt > LIVE_WEEK_MATCHUPS_MAX_AGE_MS)
    );
    if (existing && !liveWeekStale) return;

    const loadLeagueWeeklyHistory = async () => {
      inFlight.add(leagueId);
      setLoadingLeagueWeeklyMatchups(true);
      try {
        if (!existing) {
          const weeks = Array.from({ length: regularSeasonWeeks }, (_, idx) => idx + 1);
          const results = await Promise.all(
            weeks.map(async (week) => {
              const data = await sleeperApi.getLeagueMatchups(leagueId, week, simRunActive && week === liveWeek)
                .catch(() => [] as SleeperMatchup[]);
              return {
                week,
                matchups: Array.isArray(data) ? data : [],
              };
            })
          );
          setLeagueWeeklyMatchups((prev) => ({
            ...prev,
            [leagueId]: results,
          }));
        } else {
          const data = await sleeperApi.getLeagueMatchups(leagueId, liveWeek, simRunActive).catch(() => null);
          // A failed refresh keeps the scores already in hand rather than holding a run up.
          if (Array.isArray(data)) {
            setLeagueWeeklyMatchups((prev) => ({
              ...prev,
              [leagueId]: (prev[leagueId] ?? existing).map((w) => (w.week === liveWeek ? { week: liveWeek, matchups: data } : w)),
            }));
          }
        }
        if (liveWeek > 0) setLiveWeekMatchupsFetchedAt((prev) => ({ ...prev, [leagueId]: Date.now() }));
      } finally {
        inFlight.delete(leagueId);
        if (inFlight.size === 0) setLoadingLeagueWeeklyMatchups(false);
      }
    };

    loadLeagueWeeklyHistory();
  }, [mainTab, leagueHubTab, tradeHubSection, simRunActive, simRunStartedAt, selectedLeague, currentNflWeek, leagueWeeklyMatchups, liveWeekMatchupsFetchedAt, setLeagueWeeklyMatchups, setLoadingLeagueWeeklyMatchups]);

  const selectedLeagueDirection = useMemo((): RosterDirectionProfile | null => {
    if (!selectedLeague || !rosters.length || !user?.user_id) return null;
    // Guard: loadRoster sets selectedLeague synchronously but rosters/allPicks update async.
    // Prevent direction recompute with mismatched state until all data has landed.
    if (readyLeagueId !== selectedLeague.league_id) return null;
    const myRosterId = rosters.find((r) => r.owner_id === user.user_id)?.roster_id;
    if (!myRosterId) return null;

    // Guard: allPicks updates after rosters on league switch — if any picks exist but none
    // belong to the current league's rosters, data is mid-update; return null and wait.
    const leagueRosterIds = new Set(rosters.map((r) => Number(r.roster_id)));
    if (allPicks.length > 0 && !allPicks.some((p) => leagueRosterIds.has(Number(p.roster_id)))) return null;

    // Guard: both value maps must be loaded before profile is meaningful.
    // An empty map produces nonsense direction output — leagueAdjustedRedraftValues drives the
    // redraft-rank half of the bucket; leagueAdjustedFcValues drives the dynasty-rank half.
    if (!Object.keys(leagueAdjustedFcValues).length) return null;
    if (!Object.keys(leagueAdjustedRedraftValues).length) return null;

    const profile = getRosterDirectionProfile({
      rosterId: myRosterId,
      rosters,
      ownedPicks: allPicks,
      players,
      pickValues: pickFcValues,
      redraftValues: directionRedraftValues,
      dynastyValueForPlayer: (id: string) => leagueAdjustedFcValues[id] ?? players[id]?.value ?? 0,
    });
    // Where the redraft rank came from (stage 15), for the Direction panel.
    return profile ? { ...profile, winNowSource: directionWinNowSource } : null;
  }, [selectedLeague, readyLeagueId, rosters, allPicks, players, pickFcValues, leagueAdjustedRedraftValues, directionRedraftValues, directionWinNowSource, leagueAdjustedFcValues, user?.user_id]);

  // ── The rebuilt Direction (Finder rework stage 20) ───────────────────────
  // Every team in the selected league: the Simulator's odds (the newer of the user's saved run and the shared weekly
  // history when one covers every team, so the label doesn't move with a live re-roll; else the live run), the
  // model's lineup strength for three seasons, picks at their projected slots. The model's saves are always read (no Consensus | Model choice here). The user's own
  // lane call for the league is laid over their team.
  const directionOutlook = useDirectionOutlook(currentNflWeek, !!supabaseUser);
  const directionSeason = Number(nflState?.season) || modelSeason;
  const directionClock = useMemo(() => ({ week: currentNflWeek, season: directionSeason }), [currentNflWeek, directionSeason]);
  const directionLeagueIds = useMemo(() => leagues.map((l) => l.league_id), [leagues]);
  const sharedOdds = useSharedOdds(directionLeagueIds, directionSeason, currentNflWeek);
  const selectedLeagueDirections = useMemo((): LeagueDirections | null => {
    const leagueId = selectedLeague?.league_id;
    if (!leagueId || !rosters.length || !directionOutlook.ready || !sharedOdds) return null;
    if (readyLeagueId !== leagueId) return null;
    const leagueRosterIds = new Set(rosters.map((r) => Number(r.roster_id)));
    if (allPicks.length > 0 && !allPicks.some((p) => leagueRosterIds.has(Number(p.roster_id)))) return null;
    if (!Object.keys(leagueAdjustedFcValues).length) return null;
    const covers = (ids: Iterable<number>) => { const have = new Set(ids); return rosters.every((r) => have.has(Number(r.roster_id))); };
    const live = selectedLeagueSimulation && covers(selectedLeagueSimulation.rowByRosterId.keys()) ? oddsFromSimulation(selectedLeagueSimulation) : null;
    const saved = newestSim(rosters.map((r) => Number(r.roster_id)), oddsFromSaved(leagueSimCache[leagueId], committedSimsByLeague[leagueId]), sharedOdds[leagueId]);
    const sim = saved ? { ...saved, simSlots: live?.simSlots } : live;
    const recentTrades = new Map(Object.entries(leagueMateTradeIntel).map(([rid, t]) => [Number(rid), { picksIn: t.picksIn || 0, picksOut: t.picksOut || 0 }]));
    const built = appLeagueDirections({
      league: selectedLeague, rosters, picks: allPicks, players, outlook: directionOutlook.outlook,
      week: currentNflWeek, season: directionSeason, sim,
      dynastyValue: (id: string) => leagueAdjustedFcValues[id] ?? players[id]?.value ?? 0,
      redraftValues: leagueAdjustedRedraftValues, pickValues: pickFcValues, recentTrades,
    });
    if (!built) return null;
    const myRosterId = rosters.find((r) => r.owner_id === user?.user_id)?.roster_id;
    const choice = activeDirectionLane(directionLanes[leagueId]);
    const mine = myRosterId != null ? built.teams.get(Number(myRosterId)) : undefined;
    if (choice && mine) built.teams.set(Number(myRosterId), applyLaneOverride(mine, choice.lane, choice.until));
    return built;
  }, [selectedLeague, readyLeagueId, rosters, allPicks, players, directionOutlook, sharedOdds, currentNflWeek, directionSeason, leagueSimCache, committedSimsByLeague,
    selectedLeagueSimulation, leagueMateTradeIntel, leagueAdjustedFcValues, leagueAdjustedRedraftValues, pickFcValues, directionLanes, user?.user_id]);

  // The old bucket adjusted by age and playoff odds: what the old Trade Finder read. Kept for the fields the old
  // pipeline still takes from it (ranks, position ranks, playoff odds) until it is replaced.
  const selectedLeagueDirectionOld = useMemo(() => {
    if (!selectedLeagueDirection || !selectedLeague?.league_id) return null;
    const myRosterId = rosters.find((r) => r.owner_id === user?.user_id)?.roster_id;
    if (!myRosterId) return null;

    // PRIORITY: use the committed (user-saved) sim — it's what the League Hub displays
    // and is stable across renders. The live sim recomputes with a random seed each session
    // and can diverge significantly (e.g. 1.7% committed → 40% live), causing wrong direction.
    const committedRows = committedSimsByLeague[selectedLeague.league_id];
    const committedMyRow = committedRows ? committedRows[Number(myRosterId)] : null;

    if (committedMyRow) {
      // We have a stable committed sim — use it unconditionally.
      const playoffOdds = Number(committedMyRow.playoffOdds ?? 50);
      const adjustedBucket = getAdjustedDirectionBucket(selectedLeagueDirection.bucket, selectedLeagueDirection, playoffOdds, true);
      return {
        ...selectedLeagueDirection,
        bucket: adjustedBucket,
        bucketColor: getBucketColor(adjustedBucket),
        rawBucket: selectedLeagueDirection.bucket,
        playoffOdds,
        hasSimData: true,
      };
    }

    // No committed sim yet — fall back to the live sim but guard carefully:
    // live sim recomputes every render and may not match the current league yet.
    if (!selectedLeagueSimulation) return null;

    const allCurrentIds = rosters.map((r) => Number(r.roster_id));
    const simMatchesLeague = allCurrentIds.every(
      (id) => selectedLeagueSimulation.rowByRosterId?.has(id)
    );
    if (!simMatchesLeague) return null;

    const mySimRow = selectedLeagueSimulation.rowByRosterId.get(Number(myRosterId));
    if (!mySimRow) return null;

    const playoffOdds = Number(mySimRow.playoffOdds);
    const adjustedBucket = getAdjustedDirectionBucket(selectedLeagueDirection.bucket, selectedLeagueDirection, playoffOdds, true);
    return {
      ...selectedLeagueDirection,
      bucket: adjustedBucket,
      bucketColor: getBucketColor(adjustedBucket),
      rawBucket: selectedLeagueDirection.bucket,
      playoffOdds,
      hasSimData: true,
    };
  }, [selectedLeague?.league_id, selectedLeagueDirection, selectedLeagueSimulation, committedSimsByLeague, rosters, user?.user_id]);

  // The authoritative direction for the user's team in the selected league: use this everywhere. `direction` is the
  // rebuilt read every screen shows; `bucket` follows it (legacyBucket) so the old Finder's gates build the board the
  // panel above it describes. Null while the sim, the rosters or the model's saves are still coming in.
  const selectedLeagueDirectionAdjusted = useMemo((): RosterDirectionProfile | null => {
    if (!selectedLeagueDirectionOld || !directionOutlook.ready || !sharedOdds) return null;
    const myRosterId = rosters.find((r) => r.owner_id === user?.user_id)?.roster_id;
    const mine = myRosterId != null ? selectedLeagueDirections?.teams.get(Number(myRosterId)) : undefined;
    if (!mine) return selectedLeagueDirectionOld;
    const bucket = legacyBucket(mine);
    return { ...selectedLeagueDirectionOld, direction: mine, bucket, bucketColor: getBucketColor(bucket) };
  }, [selectedLeagueDirectionOld, selectedLeagueDirections, directionOutlook.ready, sharedOdds, rosters, user?.user_id]);

  const selectedLeagueDynamicPickValues = useMemo(() => {
    const leagueId = selectedLeague?.league_id;
    if (!leagueId || !selectedLeagueSimulation) return {} as Record<string, DynamicPickValue>;
    // Always prefer the live sim for the currently selected league — it's always current.
    // Fall back to the frozen committed snapshot only when the live sim lacks the row
    // (shouldn't happen for the selected league, but keeps the fallback path safe).
    const getProjection = (rosterId: number): SimulationTeamRow | undefined =>
      selectedLeagueSimulation.rowByRosterId.get(rosterId);

    const totalTeams = rosters.length || 12;
    const slots = Array.from({ length: totalTeams }, (_, idx) => idx + 1);
    // The class the Simulator's finish decides (the one after the season in play).
    const simClass = (selectedLeagueDirections?.season ?? Number(CURRENT_YEAR)) + 1;

    // Rank-based slot assignment: sort all rosters by their mean expected slot
    // (worst team = lowest mean slot = gets slot 1, best = slot N).
    const rosterRankSlot = (() => {
      const entries = rosters.map((r) => {
        const proj = getProjection(Number(r.roster_id));
        const rawSlots = slots.map((slot: number) => proj?.slotProbabilities?.[slot] ?? (1 / totalTeams));
        const slotTotal = sum(rawSlots) || 1;
        const normSlots = rawSlots.map((p: number) => p / slotTotal);
        const meanSlot = normSlots.reduce((t: number, p: number, idx: number) => t + p * (idx + 1), 0);
        return { rosterId: Number(r.roster_id), meanSlot };
      }).sort((a, b) => a.meanSlot - b.meanSlot); // ascending: lowest mean slot = worst team
      return new Map(entries.map((e, idx) => [e.rosterId, idx + 1]));
    })();

    const bucketForSlot = (slot: number) => {
      const earlyCut = Math.ceil(totalTeams / 3);
      const midCut = Math.ceil((totalTeams * 2) / 3);
      if (slot <= earlyCut) return "early";
      if (slot <= midCut) return "mid";
      return "late";
    };
    // FantasyCalc only publishes exact per-slot pick prices for a season once
    // that season's draft slots are knowable, and Early/Mid/Late band prices
    // only for the nearest future draft class — so band/slot values must be
    // looked up on the pick's OWN season, never anchored to CURRENT_YEAR
    // (which has no pick values left once that season's rookie draft has
    // already happened).
    const getBandValue = (season: string, round: number, bucket: "early" | "mid" | "late") => {
      const published = pickFcValues[`${season}-${round}-${bucket}`];
      if (published) return published;
      const roundValue = pickFcValues[`${season}-${round}`] || 0;
      const multiplier = bucket === "early" ? 1.2 : bucket === "mid" ? 1 : 0.8;
      return Math.round(roundValue * multiplier);
    };

    return Object.fromEntries(
      allPicks.map((pick) => {
        const key = `${pick.season}-${pick.round}-${pick.roster_id}`;
        const rosterProjection = getProjection(Number(pick.roster_id));
        const fallback = getStoredPickValue(pickFcValues, pick);
        if (!rosterProjection) {
          const midFallback = fallback;
          const floorValue = Math.round(midFallback * 0.85);
          const ceilingValue = Math.round(midFallback * 1.15);
          return [key, {
            bucket: "mid",
            label: "Mid outcome most likely",
            expectedValue: midFallback,
            expectedSlot: Math.round((totalTeams + 1) / 2),
            floorValue,
            ceilingValue,
            probabilities: { early: 0.2, mid: 0.6, late: 0.2 },
            likelySlots: [],
          }];
        }

        if (String(pick.season) === CURRENT_YEAR && String(pick.slot || "").includes(".")) {
          const slot = Number(String(pick.slot).split(".")[1] || 0);
          const bucket = bucketForSlot(slot) as "early" | "mid" | "late";
          const exactValue = getStoredPickValue(pickFcValues, pick);
          return [key, {
            bucket,
            label: `${bucket[0].toUpperCase()}${bucket.slice(1)} slot locked in`,
            expectedValue: exactValue,
            expectedSlot: slot,
            floorValue: exactValue,
            ceilingValue: exactValue,
            probabilities: {
              early: bucket === "early" ? 1 : 0,
              mid: bucket === "mid" ? 1 : 0,
              late: bucket === "late" ? 1 : 0,
            },
            slotProbabilities: slots.map((currentSlot) => currentSlot === slot ? 1 : 0),
            likelySlots: [{ slot, probability: 1 }],
          }];
        }

        // A class past the next one is drafted off a later season's finish, not this one's: its slot comes from
        // Direction's projection of that season (each team's lineup strength then, Finder rework stages 20-21).
        const projected = Number(pick.season) > simClass ? selectedLeagueDirections?.pickSlots.get(slotKey(pick.season, pick.roster_id)) : undefined;
        const rawSlotProbabilities = projected
          ? slotOddsFromRead(projected, totalTeams)
          : slots.map((slot) => rosterProjection.slotProbabilities?.[slot] ?? (1 / totalTeams));
        const slotTotal = sum(rawSlotProbabilities) || 1;
        const slotProbabilities = rawSlotProbabilities.map((probability) => probability / slotTotal);
        const slotValues = slots.map((slot) => {
          const bucket = bucketForSlot(slot) as "early" | "mid" | "late";
          const exactSlotValue = pickFcValues[`${pick.season}-${pick.round}.${String(slot).padStart(2, "0")}`];
          if (exactSlotValue) return exactSlotValue;
          return getBandValue(String(pick.season), Number(pick.round), bucket);
        });
        const bucketProbabilities = slotProbabilities.reduce((acc: Record<string, number>, probability, idx) => {
          const bucket = bucketForSlot(idx + 1);
          acc[bucket] = (acc[bucket] || 0) + probability;
          return acc;
        }, { early: 0, mid: 0, late: 0 });
        // Rank-based slot: integer 1–N where 1 = worst team in league (picks first).
        const expectedSlot = projected
          ? Math.min(totalTeams, Math.max(1, Math.round(projected.slot)))
          : rosterRankSlot.get(Number(pick.roster_id)) ?? Math.round((totalTeams + 1) / 2);
        // Linear interpolation between the floor and ceiling slot values.
        // FantasyCalc has a huge slot-1 premium that makes raw per-slot values non-linear —
        // users expect slot 2 to be close to the range top, not halfway down. Interpolating
        // gives a fair expected value that scales evenly from worst team (slot 1 = ceiling)
        // to best team (slot N = floor).
        // A round the user priced slot by slot (Draft Hub → Pick Values) is their own curve, so
        // read it straight: the pick's odds of each slot times the user's value there.
        const ceilingValue = Math.max(...slotValues);
        const floorValue = Math.min(...slotValues);
        const expectedValue = userCurveRounds.has(`${pick.season}-${pick.round}`)
          ? Math.round(slotProbabilities.reduce((s, probability, idx) => s + probability * slotValues[idx], 0))
          : totalTeams <= 1
          ? ceilingValue
          : Math.round(ceilingValue - (ceilingValue - floorValue) * (expectedSlot - 1) / (totalTeams - 1));
        const likelySlots = slotProbabilities
          .map((probability, idx) => ({ slot: idx + 1, probability }))
          .sort((a, b) => b.probability - a.probability)
          .slice(0, 3);
        const bestBucket = (Object.entries(bucketProbabilities).sort((a, b) => b[1] - a[1])[0]?.[0] || "mid") as "early" | "mid" | "late";
        // Derive finish range directly from slotProbabilities so it is always
        // consistent with expectedSlot and expectedValue — never stale.
        // slot k+1 is read as finishing (totalTeams - k)th, so
        // P(finish j) = slotProbabilities[totalTeams - j] (0-based). Slots follow playoff
        // results for playoff teams and reverse max PF outside them (simulation.ts), so this
        // is the draft-position range rather than the regular-season finish.
        let cumFinish = 0;
        let floorFinishPos = totalTeams;
        let ceilFinishPos = totalTeams;
        let floorFound = false;
        for (let finishPos = 1; finishPos <= totalTeams; finishPos++) {
          cumFinish += slotProbabilities[totalTeams - finishPos] || 0;
          if (!floorFound && cumFinish >= 0.2) { floorFinishPos = finishPos; floorFound = true; }
          if (cumFinish >= 0.8) { ceilFinishPos = finishPos; break; }
        }
        const derivedFinishRange = `${floorFinishPos}-${ceilFinishPos}`;
        return [key, {
          bucket: bestBucket,
          label: `${bestBucket[0].toUpperCase()}${bestBucket.slice(1)} most likely`,
          expectedValue,
          expectedSlot,
          floorValue: Math.min(...slotValues),
          ceilingValue: Math.max(...slotValues),
          probabilities: {
            early: Math.round((bucketProbabilities.early || 0) * 100) / 100,
            mid: Math.round((bucketProbabilities.mid || 0) * 100) / 100,
            late: Math.round((bucketProbabilities.late || 0) * 100) / 100,
          },
          bandValues: {
            early: getBandValue(String(pick.season), Number(pick.round), "early"),
            mid: getBandValue(String(pick.season), Number(pick.round), "mid"),
            late: getBandValue(String(pick.season), Number(pick.round), "late"),
          },
          slotProbabilities,
          likelySlots,
          projectedFinish: rosterProjection.projectedFinish,
          finishRange: derivedFinishRange,
          issuerName: rosterProjection.ownerName,
          issuerPlayoffOdds: (() => {
            const playoffTeamCount = Number(selectedLeague?.settings?.playoff_teams || Math.ceil(totalTeams / 2));
            return Math.round(slotProbabilities.slice(totalTeams - playoffTeamCount).reduce((s, p) => s + p, 0) * 100);
          })(),
        }];
      })
    ) as Record<string, DynamicPickValue>;
  }, [selectedLeague?.league_id, selectedLeague?.settings?.playoff_teams, selectedLeagueSimulation, allPicks, pickFcValues, userCurveRounds, rosters, selectedLeagueDirections]);

  // What the Lineup Coach knows beyond Sleeper's player map: ESPN's fresher
  // statuses (gamedayPlayers), this week's ESPN news reads, and the user's own
  // Out/In calls for the current week. One object so the Starters tab and the
  // status dot below can never read different inputs.
  const lineupSeason = nflState?.season ?? null;
  const injuryNewsFlags = useMemo(() => buildInjuryNewsFlags(players, injuries), [players, injuries]);
  const currentWeekAvailability = useMemo(
    () => (lineupSeason && currentNflWeek > 0
      ? lineupAvailabilityOverrides[lineupWeekKey(lineupSeason, currentNflWeek)] ?? {}
      : {}),
    [lineupAvailabilityOverrides, lineupSeason, currentNflWeek]
  );
  const setCurrentWeekAvailability = useCallback((playerId: string, value: LineupAvailabilityOverride | null) => {
    if (!lineupSeason || currentNflWeek <= 0) return;
    setLineupAvailabilityOverride(lineupSeason, currentNflWeek, playerId, value);
  }, [lineupSeason, currentNflWeek, setLineupAvailabilityOverride]);
  const lineupAvailability = useMemo((): LineupAvailability => ({
    players: gamedayPlayers,
    news: injuryNewsFlags,
    overrides: currentWeekAvailability,
    setOverride: setCurrentWeekAvailability,
  }), [gamedayPlayers, injuryNewsFlags, currentWeekAvailability, setCurrentWeekAvailability]);

  // Per-league "is this week's lineup already optimal" status for the League
  // Overview status dot. Reuses the exact same greedy fill (computeSuggestedLineup)
  // the Starters tab runs — never a separate calculation. Scoring ALWAYS goes
  // through recomputeConsensusFpts (expectedProjectionFpts: a model row × his chance to play) against that league's OWN scoring_settings,
  // unconditionally, for every league — the same "always score against the
  // league you're pointed at, never the globally selected one" rule
  // buildGamedayMatchups (lib/helpers/gameday.ts) already follows for the
  // Gameday Dashboard. There is deliberately no special case for whichever
  // league happens to also be selected: `row.fpts` is a fetch-time artifact
  // of whatever league was selected when projectionData was fetched, not a
  // property of the league being scored here, so trusting it even some of
  // the time reopens the exact cross-league scoring leak fixed for Gameday.
  // For the currently SELECTED league specifically, this also reuses the
  // exact same roster source (`roster`, RosterContext's up-to-date fetch)
  // the Starters tab itself reads — not the Overview page's own
  // separately-fetched `leagueOverviewData` snapshot — so the dot can't see
  // a different roster than Suggested Starters shows for the league the
  // user is looking at. Other (non-selected) leagues fall back to
  // leagueOverviewData's roster snapshot, since there's no live Suggested
  // Starters view open for them to match. In-season only; null everywhere
  // else (offseason, or before leagueOverviewData/projectionData have
  // loaded) so the dot stays hidden rather than reading as a false "needs
  // changes". This also guards against a cold-boot flash of wrong dots:
  // leagueOverviewLoaded/projectionLoaded only flip true once their fetch for
  // the CURRENT week has actually resolved (not just "some data, possibly
  // from the wrong week/a placeholder, happens to be sitting in state"), and
  // an empty scheduleByTeam mid-fetch would make isLockedFn's resolveGameState
  // fallback default every player to "Upcoming" — i.e. treat already-started
  // games as swappable — so that's gated too rather than computed against a
  // half-loaded schedule.
  const leagueLineupStatus = useMemo(() => {
    // This was the one site gating on season_type alone, with no week guard. In practice the
    // empty-scheduleByTeam check below already covered it (loadSchedule ignores a week of 0, so
    // a "regular season, week 0" state leaves the schedule empty), but gating on the shared
    // value makes the intent explicit instead of leaving it to an indirect guard.
    const isInSeason = currentNflWeek > 0;
    const status: Record<string, LeagueLineupStatus | null> = {};
    if (
      !isInSeason ||
      !user?.user_id ||
      !leagueOverviewLoaded ||
      !lineupProjectionReady ||
      lineupProjectionData.length === 0 ||
      loadingSchedule ||
      Object.keys(scheduleByTeam).length === 0
    ) return status;

    const projectionBySleeperId = new Map(lineupProjectionData.map((row) => [String(row.sleeperId), row]));
    // A projection row's own kickoff, if its source sent one — only the fallback for a team
    // missing from a partial schedule (resolveGameState); the schedule's kickoff wins below.
    const kickoffFn = (id: string) => {
      const row = projectionBySleeperId.get(String(id));
      return row ? getProjectionKickoffAt(row) : null;
    };
    // Same Out/In calls, ESPN statuses and news reads as the Starters tab.
    const { players: lineupPlayers } = lineupAvailability;
    const { isExcludedFn, isRiskFn, isUnavailableFn } = getLineupAvailabilityChecks(lineupAvailability);
    const scheduledKickoff = (id: string) =>
      resolveGameState(lineupPlayers[id]?.team, scheduleByTeam, kickoffFn(id)).kickoffAt;
    // A player's kickoff while his game is still to come — the T/F/S flags and each swap's lock time.
    const upcomingKickoff = (id: string) => {
      const game = resolveGameState(lineupPlayers[id]?.team, scheduleByTeam, kickoffFn(id));
      return game.state === "Upcoming" ? game.kickoffAt : null;
    };

    Object.values(leagueOverviewData).forEach(({ league, rosters: leagueRosters, rostersAsOf }) => {
      const isSelectedLeague = league.league_id === selectedLeague?.league_id;
      const useSelectedRoster = isSelectedLeague && !!roster;
      const myRoster = useSelectedRoster
        ? roster
        : leagueRosters.find((r) => r.owner_id === user.user_id);
      if (!myRoster) { status[league.league_id] = null; return; }

      const scoringSettings = league.scoring_settings;
      // The consensus as always; a model row (stage 12) is his line × his chance to play.
      const scoreFn = (id: string) => {
        const row = projectionBySleeperId.get(String(id));
        if (!row) return 0;
        return expectedProjectionFpts(row, scoringSettings, lineupChanceAt);
      };
      const rosterPositions = league.roster_positions?.filter((p) => !["BN", "IR", "TAXI"].includes(p)) ?? [];
      const taxiSet = new Set((myRoster.taxi ?? []).map((id) => String(id)));
      const eligiblePlayerIds = (myRoster.players ?? []).filter((id) => !taxiSet.has(String(id)));

      // Same lock-out and bye rules as the Starters tab's Lineup Coach — a
      // bench player whose real-world game has already started can't legally
      // be suggested as a swap-in for this dot either, and a bye ("No game")
      // never locks.
      const gameState = (id: string) =>
        resolveGameState(lineupPlayers[id]?.team, scheduleByTeam, kickoffFn(id)).state;
      const isLockedFn = (id: string) => isGameStartedState(gameState(id));
      const isByeFn = (id: string) => gameState(id) === "No game";

      // The coach run, T/F/S stakes, no-backup risks and the To-Do hub's swap / empty-slot
      // lists all come out of one call (lib/helpers/lineupStatus.ts).
      status[league.league_id] = buildLeagueLineupStatus({
        lineup: {
          rosterPositions,
          starters: myRoster.starters,
          playerIds: eligiblePlayerIds,
          players: lineupPlayers,
          scoreFn,
          // The real schedule's kickoffs (projection feeds don't carry them), so the coach's
          // FLEX shuffle can see who plays first and the To-Do's flex moves come out of it.
          kickoffFn: scheduledKickoff,
          hasKickoffData: true,
          isLockedFn,
          isExcludedFn,
          isByeFn,
        },
        upcomingKickoffFn: upcomingKickoff,
        scheduledKickoffFn: scheduledKickoff,
        isRiskFn,
        isUnavailableFn,
        asOf: useSelectedRoster ? rosterAsOf : rostersAsOf ?? null,
      });
    });

    return status;
  }, [leagueOverviewData, leagueOverviewLoaded, lineupProjectionData, lineupProjectionReady, lineupChanceAt, lineupAvailability, scheduleByTeam, loadingSchedule, roster, rosterAsOf, currentNflWeek, user?.user_id, selectedLeague?.league_id]);

  // ── To-Do hub ───────────────────────────────────────────────────────────────
  // Every move the user's leagues need made in Sleeper (lib/helpers/actionQueue.ts): lineup items
  // straight off leagueLineupStatus above, roster/IR items off the same overview rosters Roster
  // Overview counts, IR eligibility from Sleeper's raw player map. No Sleeper calls of its own.
  // Stage 17 (prediction model): the model's jumps this week (useModelJumps, in season) add a pickup
  // item per league (the best free agent it sees breaking out) and the Alert Hub's model-jump alerts.
  const modelJumps = useModelJumps(modelSeason, currentNflWeek > 0);
  const myPlayoffOdds = useMemo(
    () => (user?.user_id ? getMyPlayoffOddsByLeague(leagueOverviewData, user.user_id, committedSimsByLeague, leagueSimCache) : {}),
    [user?.user_id, leagueOverviewData, committedSimsByLeague, leagueSimCache]
  );
  const todoItems = useMemo((): ActionItem[] => {
    if (!user?.user_id || !leagueOverviewLoaded) return [];
    return buildActionQueue({
      leagues,
      leagueOverviewData,
      lineupStatus: leagueLineupStatus,
      userId: user.user_id,
      players,
      lineupPlayers: lineupAvailability.players,
      scheduleByTeam,
      pickups: modelJumps.data ? { jumps: modelJumps.data.byId, playoffOdds: myPlayoffOdds } : null,
    });
  }, [user?.user_id, leagueOverviewLoaded, leagues, leagueOverviewData, leagueLineupStatus, players, lineupAvailability.players, scheduleByTeam, modelJumps.data, myPlayoffOdds]);
  // Done marks: this device, per Supabase account and NFL week (useTodoDone).
  const todoWeekKey = nflState?.season ? lineupWeekKey(nflState.season, currentNflWeek) : null;
  const { done: todoDone, markDone: markTodoDone, undoDone: undoTodoDone } = useTodoDone(supabaseUser?.id ?? null, todoWeekKey);
  // Players with a move still on the list — the Injury Report's "See moves" link.
  const todoPlayerIds = useMemo(
    () => new Set(todoItems.filter((item) => getActionState(item, todoDone[item.key]) !== "done").flatMap((item) => item.playerIds)),
    [todoItems, todoDone]
  );
  const [todoFocusPlayerId, setTodoFocusPlayerId] = useState<string | null>(null);

  const selectedLeagueMateProfiles = useMemo((): LeagueMateView[] => {
    if (!selectedLeague || !rosters.length || !user?.user_id) return [];

    const dynastyValueForPlayer = (id: string) => leagueAdjustedFcValues[id] ?? players[id]?.value ?? 0;
    const myRoster = rosters.find((r) => r.owner_id === user.user_id);
    if (!myRoster) return [];

    const myProfile = getRosterDirectionProfile({
      rosterId: myRoster.roster_id,
      rosters,
      ownedPicks: allPicks,
      players,
      pickValues: pickFcValues,
      redraftValues: directionRedraftValues,
      dynastyValueForPlayer,
    });

    return rosters
      .filter((r) => r.owner_id && r.owner_id !== user.user_id)
      .map((r) => {
        const directionProfile = getRosterDirectionProfile({
          rosterId: r.roster_id,
          rosters,
          ownedPicks: allPicks,
          players,
          pickValues: pickFcValues,
          redraftValues: directionRedraftValues,
          dynastyValueForPlayer,
        });
        if (!directionProfile) return null;
        // What the screens show for this team (the old pipeline keeps reading the bucket beside it).
        const mateProfile: RosterDirectionProfile = { ...directionProfile, direction: selectedLeagueDirections?.teams.get(Number(r.roster_id)) };

        const rosterPlayers = (r.players || [])
          .map((id: string) => {
            const player = players[id];
            return player
              ? {
                  ...player,
                  dynValue: dynastyValueForPlayer(id),
                }
              : null;
          })
          .filter((p): p is SleeperPlayer & { dynValue: number } => p !== null)
          .filter((player) => ["QB", "RB", "WR", "TE"].includes(player.position));

        const posValueTotals = ["QB", "RB", "WR", "TE"].map((pos) => ({
          pos,
          total: rosterPlayers
            .filter((player) => player.position === pos)
            .reduce((sum: number, player) => sum + (player.dynValue || 0), 0),
        })).sort((a, b) => b.total - a.total);

        const tradeIntel = leagueMateTradeIntel[String(r.roster_id)] || {
          tradeCount30d: 0,
          bought: { QB: 0, RB: 0, WR: 0, TE: 0 },
          picksIn: 0,
          picksOut: 0,
          lastTradeAt: null,
        };
        const recentBuy = Object.entries(tradeIntel.bought || {}) as Array<[string, number]>;
        const recentBuyTop = [...recentBuy]
          .sort((a, b) => b[1] - a[1])[0];
        const fit = getTradePartnerFit({
          myProfile,
          oppProfile: directionProfile,
          tradeCount30d: tradeIntel.tradeCount30d,
        });
        const ownerCrossLeagueIntel = crossLeagueMateIntel[String(r.owner_id)] || null;
        const crossLeaguePreferenceFit = getCrossLeaguePreferenceFit({
          myProfile,
          crossLeagueIntel: ownerCrossLeagueIntel,
        });
        const crossLeagueTradeFit = getCrossLeagueTradeBehaviorFit({
          myProfile,
          crossLeagueIntel: ownerCrossLeagueIntel,
        });
        const totalFitScore = fit.fitScore + crossLeaguePreferenceFit.fitScore + crossLeagueTradeFit.fitScore;
        const combinedFitReasons = [
          ...fit.fitReasons,
          ...crossLeaguePreferenceFit.fitReasons,
          ...crossLeagueTradeFit.fitReasons,
        ].slice(0, 4);

        return {
          rosterId: r.roster_id,
          ownerId: r.owner_id,
          ownerName: users[r.owner_id] || `Team ${r.roster_id}`,
          directionProfile: mateProfile,
          tradeCount30d: tradeIntel.tradeCount30d || 0,
          picksIn30d: tradeIntel.picksIn || 0,
          picksOut30d: tradeIntel.picksOut || 0,
          lastTradeAt: tradeIntel.lastTradeAt,
          recentBuyLabel: recentBuyTop && recentBuyTop[1] > 0 ? `Recently bought ${recentBuyTop[0]}` : "No strong recent buy signal",
          buildBiasLabel: posValueTotals[0]?.total > 0 ? `${posValueTotals[0].pos}-heavy build` : "Balanced build",
          strongestPos: posValueTotals[0]?.pos || "-",
          secondPos: posValueTotals[1]?.pos || "-",
          motivation: getLeagueMateMotivation(directionProfile, tradeIntel.tradeCount30d || 0),
          fitScore: totalFitScore,
          fitLabel: getTradePartnerFitLabel(totalFitScore),
          fitReasons: combinedFitReasons,
          baseFitReasons: fit.fitReasons,
          crossLeagueFitReasons: [...crossLeaguePreferenceFit.fitReasons, ...crossLeagueTradeFit.fitReasons],
          crossLeagueSummary: ownerCrossLeagueIntel?.crossLeagueSummary || "Cross-league tendencies still loading.",
          crossLeagueTradeSummary: ownerCrossLeagueIntel?.crossLeagueTradeSummary || "Cross-league trade behavior still loading.",
          preferenceLabel: ownerCrossLeagueIntel?.preferenceLabel || "League-specific read only",
          tradePreferenceLabel: ownerCrossLeagueIntel?.tradePreferenceLabel || "Trade behavior still loading",
          preferredPositions: ownerCrossLeagueIntel?.preferredPositions || [],
          tradePreferredPositions: ownerCrossLeagueIntel?.tradePreferredPositions || [],
          repeatedPlayers: ownerCrossLeagueIntel?.repeatedPlayers || [],
          ownedPlayerCounts: ownerCrossLeagueIntel?.ownedPlayerCounts || {},
          acquiredPlayers: ownerCrossLeagueIntel?.acquiredPlayers || [],
          totalDynastyLeagues: ownerCrossLeagueIntel?.totalDynastyLeagues || 0,
          averageAgeAllLeagues: ownerCrossLeagueIntel?.averageAgeAllLeagues || 0,
          crossLeagueTradeCount30d: ownerCrossLeagueIntel?.crossLeagueTradeCount30d || 0,
        };
      })
      .filter((v) => v !== null)
      .sort((a, b) => {
        if (!a || !b) return 0;
        if (b.fitScore !== a.fitScore) return b.fitScore - a.fitScore;
        if (b.tradeCount30d !== a.tradeCount30d) return b.tradeCount30d - a.tradeCount30d;
        return a.ownerName.localeCompare(b.ownerName);
      }) as LeagueMateView[];
  }, [selectedLeague, rosters, user?.user_id, allPicks, players, pickFcValues, directionRedraftValues, leagueAdjustedFcValues, leagueMateTradeIntel, users, crossLeagueMateIntel, selectedLeagueDirections]);
  const selectedLeagueMateProfilesView = useMemo(
    () =>
      selectedLeagueMateProfiles.length > 0
        ? selectedLeagueMateProfiles
        : (selectedLeague?.league_id ? leagueMateProfileCache[selectedLeague.league_id] ?? [] : []),
    [selectedLeagueMateProfiles, selectedLeague?.league_id, leagueMateProfileCache]
  );
  const activeLeagueHubGroup = useMemo(
    () => LEAGUE_HUB_GROUPS.find((group) => group.tabs.some((tab) => tab.id === leagueHubTab)) || LEAGUE_HUB_GROUPS[0],
    [leagueHubTab]
  );
  const leagueMateProfileByRosterId = useMemo(
    () => new Map(selectedLeagueMateProfilesView.map((profile) => [Number(profile.rosterId), profile])),
    [selectedLeagueMateProfilesView]
  );
  // ── Buy Low player IDs (shared with Trade Finder) ─────────────────────────
  // Same formula as DataHub Buy Low tab. Top 30 IDs ordered by score descending,
  // only players with real projection data (not redraft fallback).
  const buyLowPlayerIds = useMemo<string[]>(() => {
    if (!players || Object.keys(leagueAdjustedFcValues).length === 0) return [];
    const projById = new Map<string, number>(
      projectionData.map((r) => [String(r.sleeperId), Number(r.fpts || 0)])
    );
    const MIN_DYN_VAL: Record<string, number> = { QB: 500, RB: 350, WR: 350, TE: 350 };
    const getAgeMult = (age: number, pos: string): number => {
      if (!age) return 0.8;
      if (pos === "QB") return age <= 25 ? 1.5 : age <= 28 ? 1.2 : age <= 31 ? 0.85 : 0.5;
      if (pos === "RB") return age <= 22 ? 1.6 : age <= 24 ? 1.3 : age <= 26 ? 0.9 : 0.4;
      if (pos === "WR") return age <= 24 ? 1.5 : age <= 27 ? 1.2 : age <= 30 ? 0.85 : 0.5;
      return age <= 25 ? 1.5 : age <= 27 ? 1.2 : age <= 30 ? 0.85 : 0.5;
    };
    const rows: { player_id: string; score: number }[] = [];
    for (const pos of ["QB", "RB", "WR", "TE"] as const) {
      const minVal = MIN_DYN_VAL[pos];
      const pool = Object.values(players)
        .filter((p) => p.position === pos && (leagueAdjustedFcValues[p.player_id] ?? 0) >= minVal && projById.has(p.player_id))
        .map((p) => ({ player_id: p.player_id, age: Number(p.age || 0), dynVal: leagueAdjustedFcValues[p.player_id] ?? 0, projFpts: projById.get(p.player_id)! }));
      if (pool.length < 2) continue;
      const dynSorted  = [...pool].sort((a, b) => b.dynVal - a.dynVal);
      const projSorted = [...pool].sort((a, b) => b.projFpts - a.projFpts);
      const dynRankMap  = new Map(dynSorted.map((p, i) => [p.player_id, i + 1]));
      const projRankMap = new Map(projSorted.map((p, i) => [p.player_id, i + 1]));
      const n = pool.length;
      for (const p of pool) {
        const dynRank = dynRankMap.get(p.player_id)!;
        const projRank = projRankMap.get(p.player_id)!;
        const gap = dynRank - projRank;
        if (gap <= 0) continue;
        const projPctile = (n - projRank) / Math.max(n - 1, 1);
        rows.push({ player_id: p.player_id, score: (gap / n) * getAgeMult(p.age, pos) * (0.55 + 0.45 * projPctile) });
      }
    }
    const maxRaw = Math.max(...rows.map(r => r.score), 0.001);
    return rows
      .sort((a, b) => b.score - a.score)
      .slice(0, 30)
      .filter(r => r.score / maxRaw >= 0.15) // only meaningful buy lows (≥15% of top score)
      .map(r => r.player_id);
  }, [players, leagueAdjustedFcValues, projectionData]);

  const tradePartnerRankings = useMemo(() => {
    if (!selectedLeague || !rosters.length || !user?.user_id || !selectedLeagueSimulation || !selectedLeagueDirection) return [];

    const myRoster = rosters.find((entry) => entry.owner_id === user.user_id);
    if (!myRoster) return [];

    const mySimRow = selectedLeagueSimulation.rowByRosterId.get(Number(myRoster.roster_id));
    // Use the fully adjusted profile (dynasty + redraft + sim + age) as the source of truth
    const myEffectiveProfile = selectedLeagueDirectionAdjusted ?? selectedLeagueDirection;
    const myBuckets = getProfilePosBuckets(myEffectiveProfile);
    const strongPos = myBuckets.strong[0] || myEffectiveProfile.positionRanks?.sort((a, b) => a.rank - b.rank)?.[0]?.pos || "WR";
    const weakPos = myBuckets.weak[0] || myEffectiveProfile.positionRanks?.sort((a, b) => b.rank - a.rank)?.[0]?.pos || "RB";

    return selectedLeagueMateProfilesView
      .map((partner) => {
        const simRow = selectedLeagueSimulation.rowByRosterId.get(Number(partner.rosterId));
        // Missing sim → neutral 50 (NOT 0); a 0 default would wrongly read every sim-less
        // partner as a desperate seller and disagree with the finder's pipeline gates.
        const partnerPlayoffOdds = simRow?.playoffOdds ?? 50;
        // Apply the same three-factor adjustment to each partner's bucket
        const partnerAdjustedBucket = getAdjustedDirectionBucket(
          partner.directionProfile?.bucket,
          partner.directionProfile,
          partnerPlayoffOdds,
          !!simRow
        );
        const partnerAdjustedProfile = { ...partner.directionProfile, bucket: partnerAdjustedBucket };
        const partnerBuckets = getProfilePosBuckets(partnerAdjustedProfile);
        // Canonical seller/buyer classification — same resolver the trade finder uses.
        const { isSeller, isBuyer } = classifyOppDirection(partnerAdjustedBucket, partnerPlayoffOdds);
        const bestApproach =
          isSeller ? `Buy ${weakPos}` :
          isBuyer && partnerBuckets.weak.includes(strongPos) ? `Sell ${strongPos}` :
          partnerBuckets.strong.includes(weakPos) ? `Tier up at ${weakPos}` :
          `Explore 2-for-1`;
        const rankScore = Math.round(
          partner.fitScore +
          (isSeller ? 8 : 0) +
          (isBuyer ? 6 : 0) +
          (partnerBuckets.weak.includes(strongPos) ? 6 : 0) +
          (partnerBuckets.strong.includes(weakPos) ? 5 : 0) +
          Math.max(0, 12 - Math.abs((mySimRow?.playoffOdds ?? 50) - (simRow?.playoffOdds ?? 50)) / 6)
        );
        const negotiationNotes = [
          partner.motivation,
          partner.recentBuyLabel,
          partner.tradeCount30d >= 2 ? "Lead with a direct, actionable first offer." : "You may need a cleaner first offer and a clearer why-now pitch.",
        ].filter(Boolean).slice(0, 3);

        return {
          ...partner,
          // Override directionProfile with the adjusted version so downstream consumers
          // (recommendation cards, guardrails, etc.) all see the same bucket
          directionProfile: { ...partnerAdjustedProfile, bucketColor: getBucketColor(partnerAdjustedBucket) },
          // Neutral 50 default so the pipeline reads this partner the same way as the gates.
          playoffOdds: simRow?.playoffOdds ?? 50,
          titleOdds: simRow?.titleOdds ?? 0,
          finishRange: simRow?.finishRange || "-",
          oneOhOneOdds: simRow?.oneOhOneOdds ?? 0,
          bestApproach,
          rankScore,
          negotiationNotes,
          isSeller,
          isBuyer,
        };
      })
      .sort((a, b) => {
        if (b.rankScore !== a.rankScore) return b.rankScore - a.rankScore;
        if (b.fitScore !== a.fitScore) return b.fitScore - a.fitScore;
        return a.ownerName.localeCompare(b.ownerName);
      });
  }, [selectedLeague, rosters, user?.user_id, selectedLeagueSimulation, selectedLeagueDirection, selectedLeagueDirectionAdjusted, selectedLeagueMateProfilesView]);

  useEffect(() => {
    if (!supabaseUser || !selectedLeague?.league_id || selectedLeagueMateProfiles.length === 0) return;
    const userId = supabaseUser.id;
    const leagueId = selectedLeague.league_id;
    const sigKey = `${userId}:${leagueId}`;
    // Profiles recompute whenever any upstream input (sim, direction, rosters) settles, often in
    // bursts. Debounce so only the settled value is written, and skip if it's unchanged.
    const timer = setTimeout(() => {
      const sig = JSON.stringify(selectedLeagueMateProfiles);
      if (leagueMateWriteSigRef.current[sigKey] === sig) return;
      leagueMateWriteSigRef.current[sigKey] = sig;
      supabase.from("leaguemate_profiles").upsert(
        {
          user_id: userId,
          league_id: leagueId,
          profiles: selectedLeagueMateProfiles,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,league_id" }
      ).then(
        ({ error }) => {
          if (!error) return;
          delete leagueMateWriteSigRef.current[sigKey]; // let the next change retry
          log.error("leaguemate_profiles upsert failed", { err: error.message });
        },
        (err: unknown) => {
          delete leagueMateWriteSigRef.current[sigKey];
          log.error("leaguemate_profiles upsert failed", { err: String(err) });
        }
      );
    }, 5000);
    return () => clearTimeout(timer);
  }, [supabaseUser, selectedLeague?.league_id, selectedLeagueMateProfiles]);

  // Drafted players keyed by both Sleeper player_id AND `name:<normalized>` so the rookie
  // board (which often contains name-only entries from FantasyCalc with no player_id)
  // can be filtered by name when the ID match misses.
  const draftedPlayerIds = useMemo(() => {
    const set = new Set<string>();
    for (const pick of draftPicks) {
      if (pick.player_id) set.add(String(pick.player_id));
      const player = players[pick.player_id];
      if (player?.full_name) set.add(`name:${normalizeRookieName(player.full_name)}`);
    }
    return set;
  }, [draftPicks, players]);

  // ── Draft board predictions (draft sync stage 6 / positional value stage 6) ──
  // The model and the 2026 backtest behind it are in lib/helpers/draftPrediction.ts. Everyone
  // else's slots: the market's order (marketOrder, unchanged) plus each manager's picks in his
  // other rookie drafts this class (useOwnerRookiePicks, read only while the Live Draft Board is
  // open on a draft that isn't finished). The user's own slots go down their board (myPickList).
  // Slots are allPicks' "round.pick-in-round" labels, which the grid reads.
  const myDraftRosterId = rosters.find((r) => r.owner_id === user?.user_id)?.roster_id ?? null;
  const draftRosterOwners = useMemo(() => {
    const m = new Map<number, string[]>();
    for (const r of rosters) {
      if (myDraftRosterId != null && Number(r.roster_id) === Number(myDraftRosterId)) continue;
      const ids = [r.owner_id, ...(r.co_owners ?? [])].filter((x): x is string => !!x).map(String);
      if (ids.length) m.set(Number(r.roster_id), ids);
    }
    return m;
  }, [rosters, myDraftRosterId]);
  const draftOwnerIds = useMemo(() => [...new Set([...draftRosterOwners.values()].flat())], [draftRosterOwners]);
  const ownerRookiePicks = useOwnerRookiePicks(
    draftOwnerIds,
    draftSettings?.season ? String(draftSettings.season) : null,
    draftSettings?.draft_id ?? null,
    mainTab === "DRAFT" && draftHubSection === "BOARD" && draftBoardLoads && !!draftSettings && draftSettings.status !== "complete",
  );

  // Everyone else's pool in the market's order: the network consensus once the user's compile for
  // this year has CONSENSUS_MIN_DRAFTS drafts (its average pick, FantasyCalc / ADP for the tail),
  // else FantasyCalc value, then ADP, then the pool's order.
  // A rookie's value: the league's FC value by his Sleeper id, else his own (rookieMarketValue —
  // until 2026-11-28 any player of the same name in the player map, a veteran included).
  const draftMarket = useMemo(() => {
    const CONSENSUS_MIN_DRAFTS = 500;
    const consensusActive = !!consensusCurrentYear && consensusCurrentYear.draftCount >= CONSENSUS_MIN_DRAFTS;
    const consensusByNormName: Record<string, number> = {};
    if (consensusActive) {
      consensusCurrentYear!.rows.forEach((row) => {
        if (row.player_name && row.avg_pick_no > 0) consensusByNormName[normalizeRookieName(row.player_name)] = row.avg_pick_no;
      });
    }
    return marketOrder(marketPool, {
      valueOf: (r) => rookieMarketValue(r, leagueAdjustedFcValues),
      consensusPickOf: (r) => consensusByNormName[normalizeRookieName(r.name)],
      consensusActive,
    });
  }, [marketPool, leagueAdjustedFcValues, consensusCurrentYear]);

  const draftOwnerSignals = useMemo(() => {
    const drafts = ownerRookiePicks.check?.drafts ?? [];
    const signals = new Map<number, OwnerPickSignal>();
    for (const [rid, ids] of draftRosterOwners) {
      const s = ownerPickSignal(ids, drafts, draftSettings?.draft_id ?? null);
      if (s) signals.set(rid, s);
    }
    return { signals, nameIds: pickNameIds(drafts), draftsRead: drafts.length };
  }, [ownerRookiePicks.check, draftRosterOwners, draftSettings?.draft_id]);

  const predictedDraftPicks = useMemo(() => {
    if (!draftSettings || !rosters.length || !draftMarket.length || !selectedLeague) return {};
    const slotOwner = new Map<string, number>();
    allPicks.forEach((p) => { if (p.slot && p.owner_id) slotOwner.set(String(p.slot), Number(p.owner_id)); });
    const mySlots = new Set<string>(
      allPicks.filter((p: AugmentedPick) => myDraftRosterId != null && String(p.owner_id) === String(myDraftRosterId) && p.slot).map((p: AugmentedPick) => String(p.slot))
    );
    const madeByPickNo = new Map<number, SleeperDraftPick>();
    draftPicks.forEach((dp) => { if (dp.pick_no) madeByPickNo.set(Number(dp.pick_no), dp); });
    return predictDraftPicks({
      numTeams: rosters.length,
      numRounds: Number(draftSettings?.settings?.rounds ?? draftSettings?.rounds ?? 4),
      slotOwner,
      mySlots,
      madeByPickNo,
      nameOfPlayer: (id) => players[id]?.full_name,
      market: draftMarket,
      myList: myPickList,
      boardRankOf: (r) => boardRookies.findIndex((b) => sameRookie(b, r)) + 1,
      setPicks: myDraftSlotPicks,
      drafted: draftedPlayerIds,
      signals: draftOwnerSignals.signals,
      nameIds: draftOwnerSignals.nameIds,
    });
  }, [draftSettings, rosters.length, draftMarket, selectedLeague, allPicks, myDraftRosterId, draftPicks, players, myPickList, boardRookies, myDraftSlotPicks, draftedPlayerIds, draftOwnerSignals]);
  const draftPoolRanks = useMemo(() => marketPlaces(draftMarket), [draftMarket]);
  // What the Live Draft Board says about the predictions: how many managers' other drafts are in.
  const draftPredictionView = useMemo<DraftPredictionView>(() => ({
    managers: draftRosterOwners.size,
    managersWithDrafts: draftOwnerSignals.signals.size,
    draftsRead: draftOwnerSignals.draftsRead,
    loading: ownerRookiePicks.loading,
    error: ownerRookiePicks.error,
    retry: ownerRookiePicks.retry,
  }), [draftRosterOwners.size, draftOwnerSignals, ownerRookiePicks.loading, ownerRookiePicks.error, ownerRookiePicks.retry]);

  // The top of the user's draft board still on the board (boardRank = place on it).
  const topAvailableRookies = useMemo(
    () => boardRookies.filter((player) => !isDraftedRookie(player, draftedPlayerIds)).slice(0, 10),
    [boardRookies, draftedPlayerIds]
  );
  const dashboardOwnedPlayers = useMemo(() => {
    const map = new Map<string, OwnedPlayerEntry>();
    allLeagueData.forEach((entry: AllLeagueDataEntry) => {
      (entry?.roster?.players || []).forEach((playerId: string) => {
        const player = players[playerId];
        if (!player?.full_name) return;
        const existing = map.get(String(playerId)) || {
          player_id: String(playerId),
          leagues: [],
          shareCount: 0,
        };
        existing.player = player;
        existing.shareCount += 1;
        // Dedupe by league id, not name — two distinct leagues can share a
        // display name, and deduping by name would silently merge them.
        const leagueId = entry?.leagueId;
        if (leagueId && entry?.leagueName && !existing.leagues.some((l) => l.id === leagueId)) {
          existing.leagues.push({ id: leagueId, name: entry.leagueName });
        }
        map.set(String(playerId), existing);
      });
    });
    return [...map.values()].sort((a, b) => {
      const aValue = Number(players[a.player_id]?.value || 0);
      const bValue = Number(players[b.player_id]?.value || 0);
      return bValue - aValue;
    });
  }, [allLeagueData, players]);


  // Injury report: all owned + watchlisted players, sorted worst status first
  const injuryReportPlayers = useMemo(() => {
    // Build starting lineup map: playerId -> leagues (id+name) where they're a starter.
    // Deduped by league id — two distinct leagues can share a display name, and
    // deduping by name would silently merge one league's starter status onto another.
    const startingMap = new Map<string, LeagueRef[]>();
    const irMap = new Map<string, LeagueRef[]>();
    // IR-badge denominator: leagues already counted in irMap, plus leagues
    // where the player isn't on IR yet but could be added right now (status
    // allowed by that league's reserve_allow_* settings AND that league's
    // reserve isn't already full AND his game this week hasn't kicked off —
    // Sleeper locks him at kickoff until the week turns over). Taxi-squad
    // slots are never IR-eligible.
    const irEligibleMap = new Map<string, LeagueRef[]>();
    allLeagueData.forEach((entry) => {
      const leagueId = entry?.leagueId;
      const reserveIds = entry?.roster?.reserve || [];
      const reserveSet = new Set(reserveIds);
      const taxiSet = new Set(entry?.roster?.taxi || []);
      const reserveSlots = entry?.settings?.reserve_slots ?? 0;
      const reserveFull = reserveIds.length >= reserveSlots;
      (entry?.roster?.starters || []).forEach((playerId: string) => {
        if (!playerId || playerId === "0") return;
        const existing = startingMap.get(String(playerId)) || [];
        if (leagueId && entry?.leagueName && !existing.some((l) => l.id === leagueId)) {
          existing.push({ id: leagueId, name: entry.leagueName });
        }
        startingMap.set(String(playerId), existing);
      });
      (entry?.roster?.players || []).forEach((playerId: string) => {
        if (!playerId || playerId === "0" || taxiSet.has(playerId)) return;
        const onReserve = reserveSet.has(playerId);
        if (onReserve) {
          const existing = irMap.get(String(playerId)) || [];
          if (leagueId && entry?.leagueName && !existing.some((l) => l.id === leagueId)) {
            existing.push({ id: leagueId, name: entry.leagueName });
          }
          irMap.set(String(playerId), existing);
        }
        const playerData = players[playerId];
        const eligible = onReserve || (
          !reserveFull && !!playerData
          && isReserveEligible(playerData, entry?.settings)
          && !hasTeamGameStarted(playerData.team, scheduleByTeam)
        );
        if (eligible) {
          const existing = irEligibleMap.get(String(playerId)) || [];
          if (leagueId && entry?.leagueName && !existing.some((l) => l.id === leagueId)) {
            existing.push({ id: leagueId, name: entry.leagueName });
          }
          irEligibleMap.set(String(playerId), existing);
        }
      });
    });

    const seen = new Set<string>();
    const result: Array<{ player: SleeperPlayer; playerId: string; leagues: LeagueRef[]; startingLeagues: LeagueRef[]; irLeagues: LeagueRef[]; irEligibleLeagues: LeagueRef[]; isWatchlisted: boolean }> = [];

    dashboardOwnedPlayers.forEach((entry) => {
      if (seen.has(entry.player_id)) return;
      const player = players[entry.player_id];
      if (!player?.full_name || !["QB", "RB", "WR", "TE"].includes(player.position)) return;
      seen.add(entry.player_id);
      result.push({
        player,
        playerId: entry.player_id,
        leagues: entry.leagues || [],
        startingLeagues: startingMap.get(entry.player_id) || [],
        irLeagues: irMap.get(entry.player_id) || [],
        irEligibleLeagues: irEligibleMap.get(entry.player_id) || [],
        isWatchlisted: watchlistEntries.some((w) => w.player_id === entry.player_id),
      });
    });

    watchlistEntries.forEach((entry) => {
      if (seen.has(entry.player_id)) return;
      const player = players[entry.player_id];
      if (!player?.full_name) return;
      seen.add(entry.player_id);
      result.push({
        player,
        playerId: entry.player_id,
        leagues: [],
        startingLeagues: startingMap.get(entry.player_id) || [],
        irLeagues: irMap.get(entry.player_id) || [],
        irEligibleLeagues: irEligibleMap.get(entry.player_id) || [],
        isWatchlisted: true,
      });
    });

    const severityOrder = (p: SleeperPlayer) => {
      const s = (p.injury_status || p.status || "").toLowerCase();
      if (/ir|pup/.test(s)) return 0;
      if (/out|suspended|inactive/.test(s)) return 1;
      if (/doubtful/.test(s)) return 2;
      if (/questionable/.test(s)) return 3;
      return 4;
    };

    return result.sort((a, b) => severityOrder(a.player) - severityOrder(b.player));
  }, [allLeagueData, dashboardOwnedPlayers, watchlistEntries, players, scheduleByTeam]);

  // ── League transactions feed ──────────────────────────────────────────────
  // Reads pre-annotated rows from league_transactions_cache. Rows are
  // produced by the server-side cron at app/api/cron/league-transactions
  // every 2 hours (see vercel.json), eliminating the ~240 Sleeper calls/cold-session this
  // effect used to do client-side. Trades and other moves are read as separate
  // windows (fetchCachedLeagueTransactions) so waiver volume can't crowd trades out.
  // Only fetched once per session (on login) —
  // refreshTransactions lets the Alerts Hub's Trades/Waivers tabs re-query on
  // demand instead of waiting for a full page reload.
  // requestId guard: a manual refresh can overlap the mount-time load (or a second manual
  // refresh click) — only the most recently issued request may commit its result.
  const { begin: beginTransactionsLoad, isCurrent: isTransactionsLoadCurrent } = useLatestRequest();
  const loadLeagueTransactions = useCallback(async (uid: string) => {
    const requestId = beginTransactionsLoad();
    setLoadingTransactions(true);
    try {
      const txs = await fetchCachedLeagueTransactions(uid);
      if (!isTransactionsLoadCurrent(requestId)) return;
      setLeagueTransactions(txs);
    } catch (err) {
      if (isTransactionsLoadCurrent(requestId)) {
        log.error("league_transactions_cache load failed", { err: String(err) });
      }
    } finally {
      if (isTransactionsLoadCurrent(requestId)) setLoadingTransactions(false);
    }
  }, [beginTransactionsLoad, isTransactionsLoadCurrent]);

  useEffect(() => {
    if (!supabaseUser) return;
    loadLeagueTransactions(supabaseUser.id);
  }, [supabaseUser, loadLeagueTransactions]);

  const refreshTransactions = useCallback(() => {
    if (!supabaseUser) return Promise.resolve();
    return loadLeagueTransactions(supabaseUser.id);
  }, [supabaseUser, loadLeagueTransactions]);

  useEffect(() => {
    if (!supabaseUser || !dashboardAlerts.length) return;
    // Persist only alerts that aren't already in the DB. Re-upserting loaded
    // alerts would fire the `alerts_set_updated_at` trigger, re-stamping
    // updated_at = now() every session and keeping stale rows perpetually in
    // the 80-row recency window (the source of the "ghost league" alerts).
    // Dismissals are persisted separately by dismissDashboardAlert.
    const toPersist = dashboardAlerts
      .filter((alert) => !persistedAlertIdsRef.current.has(alert.id))
      .slice(0, 80);
    if (!toPersist.length) return;
    const payload = toPersist.map((alert) => ({
      user_id: supabaseUser.id,
      alert_id: alert.id,
      category: alert.category,
      source: alert.source,
      severity: alert.severity,
      title: alert.title,
      detail: alert.detail,
      actionable: alert.actionable,
      dismissed: dismissedAlertIds.includes(alert.id) || !!alert.dismissed,
      league_id: alert.leagueId || null,
      player_id: alert.playerId || null,
      payload: {
        ...(alert.payload || {}),
        link: alert.link || null,
        teamLabel: alert.teamLabel || null,
      },
      updated_at: new Date(alert.timestamp || Date.now()).toISOString(),
    }));
    supabase.from("alerts").upsert(payload, { onConflict: "user_id,alert_id" }).then(
      () => { toPersist.forEach((alert) => persistedAlertIdsRef.current.add(alert.id)); },
      (err: unknown) => log.error("alerts bulk upsert failed", { err: String(err) })
    );
  }, [supabaseUser, dashboardAlerts, dismissedAlertIds, persistedAlertIdsRef]);

  useEffect(() => {
    let cancelled = false;
    const trackedPlayers = [
      ...dashboardOwnedPlayers.map((entry) => ({
        playerId: String(entry.player_id),
        player: players[entry.player_id],
        watch: watchlistEntries.find((watch) => watch.player_id === String(entry.player_id)) || null,
        shareCount: entry.shareCount || 0,
        leagues: entry.leagues || [],
      })),
      ...watchlistEntries
        .filter((entry) => !dashboardOwnedPlayers.some((owned) => owned.player_id === entry.player_id))
        .map((entry) => ({
          playerId: entry.player_id,
          player: players[entry.player_id],
          watch: entry,
          shareCount: 0,
          leagues: [],
        })),
    ].filter((entry) => entry.player?.full_name);

    if (!trackedPlayers.length) return;

    const savedSnapshots = getLocalStorageItem<{ players?: Record<string, PlayerSnapshot> }>(alertSnapshotStorageKey, {});

    const nextPlayerSnapshot = Object.fromEntries(
      trackedPlayers.map((entry) => {
        const player = entry.player;
        // Use generic FC value (player.value) — league-adjusted calcFcValues would create false trends on rule changes.
        const value = Number(player?.value ?? 0);
        return [entry.playerId, {
          full_name: player.full_name,
          status: String(player.status || ""),
          team: String(player.team || ""),
          value,
          active: player.active !== false,
          shareCount: entry.shareCount || 0,
        }];
      })
    );

    const incomingAlerts: AlertsCenterItem[] = [];

    // Value-change alerts use the Supabase daily baseline (historicalSnapshotRef), NOT localStorage.
    // This prevents false "Bo Nix gained 2,274" fires caused by FC API inconsistencies across sessions.
    // Guards: baseline must be ≥ 12h old AND previous.value must be > 0 (avoids 0→value false positives).
    const historicalBase = historicalSnapshotRef.current;
    const baselineAge = historicalBase ? Date.now() - new Date(historicalBase.recorded_at).getTime() : 0;
    const baselineReady = !!historicalBase && baselineAge >= 12 * 60 * 60 * 1000;

    Object.entries(nextPlayerSnapshot).forEach(([playerId, snapshot]) => {
      if (baselineReady) {
        const historical = historicalBase?.players[playerId];
        if (historical && historical.value > 0) {
          const delta = Number(snapshot.value || 0) - Number(historical.value || 0);
          const watch = watchlistEntries.find((entry) => entry.player_id === playerId);
          const upThreshold = Number(watch?.threshold_up || 250);
          const downThreshold = Number(watch?.threshold_down || 250);
          if (delta >= upThreshold) {
            incomingAlerts.push({
              id: `market-move-${playerId}`,
              category: watch ? "watchlist" : "market",
              source: watch ? "watchlist" : "internal",
              severity: delta >= upThreshold * 1.8 ? "high" : "medium",
              title: `${snapshot.full_name} is climbing`,
              detail: `${snapshot.full_name} gained ${delta.toLocaleString()} in value${snapshot.shareCount ? ` across ${snapshot.shareCount} roster${snapshot.shareCount === 1 ? "" : "s"}` : ""}.`,
              actionable: true,
              timestamp: Date.now(),
              playerId,
              teamLabel: snapshot.team || null,
              payload: { delta, direction: "up" },
            });
          } else if (delta <= -downThreshold) {
            incomingAlerts.push({
              id: `market-move-${playerId}`,
              category: watch ? "watchlist" : "market",
              source: watch ? "watchlist" : "internal",
              severity: delta <= -downThreshold * 1.8 ? "high" : "medium",
              title: `${snapshot.full_name} is falling`,
              detail: `${snapshot.full_name} dropped ${Math.abs(delta).toLocaleString()} in value${snapshot.shareCount ? ` across ${snapshot.shareCount} roster${snapshot.shareCount === 1 ? "" : "s"}` : ""}.`,
              actionable: true,
              timestamp: Date.now(),
              playerId,
              teamLabel: snapshot.team || null,
              payload: { delta, direction: "down" },
            });
          }
        }
      }

      // Status/team alerts use localStorage (most-recent state) — these need immediate detection,
      // not a daily gate. A player going on IR should alert right away.
      const previous = savedSnapshots?.players?.[playerId];
      if (!previous) return;

      if (snapshot.status !== previous.status) {
        const nextStatus = snapshot.status || (snapshot.active ? "active" : "inactive");
        incomingAlerts.push({
          id: `status-${playerId}-${nextStatus}`,
          category: "status",
          source: "internal",
          severity: /out|doubtful|suspended|inactive/i.test(nextStatus) ? "high" : "medium",
          title: `${snapshot.full_name} status changed`,
          detail: `${snapshot.full_name} moved from ${previous.status || "active"} to ${nextStatus}.`,
          actionable: true,
          timestamp: Date.now(),
          playerId,
          teamLabel: snapshot.team || null,
          payload: { previousStatus: previous.status || "", nextStatus },
        });

        // Opportunity alert: when a tracked player goes out, surface their backup
        if (/out|doubtful|ir|suspended|inactive/i.test(nextStatus)) {
          const moving = nextManUp(players, playerId);
          if (moving) {
            const [backupId, backup] = moving;
            incomingAlerts.push({
              id: `opp-${playerId}-${backupId}`,
              category: "market",
              source: "internal",
              severity: "medium",
              title: `${backup.full_name} opportunity`,
              detail: `With ${snapshot.full_name} now ${nextStatus.toLowerCase()}, ${backup.full_name} (${backup.team}) moves into an expanded role.`,
              actionable: true,
              timestamp: Date.now(),
              playerId: String(backupId),
              teamLabel: backup.team || null,
              payload: { injuredPlayerId: playerId, injuredName: snapshot.full_name, triggerStatus: nextStatus },
            });
          }
        }
      }

      if (snapshot.team && previous.team && snapshot.team !== previous.team) {
        incomingAlerts.push({
          id: `team-${playerId}-${snapshot.team}`,
          category: "status",
          source: "internal",
          severity: "medium",
          title: `${snapshot.full_name} changed teams`,
          detail: `${snapshot.full_name} moved from ${previous.team} to ${snapshot.team}.`,
          actionable: true,
          timestamp: Date.now(),
          playerId,
          teamLabel: snapshot.team,
          payload: { previousTeam: previous.team, nextTeam: snapshot.team },
        });
      }
    });

    const nextSnapshots = {
      players: nextPlayerSnapshot,
    };

    setLocalStorageItem(alertSnapshotStorageKey, nextSnapshots);

    // Build a comprehensive snapshot: all QB/RB/WR/TE using generic FC values (players[id].value).
    // Generic values are used instead of league-adjusted calcFcValues so scoring rule changes
    // don't create artificial trend movement. calcEntries is still used as a load gate (confirms
    // FC data is available) but the stored value comes from players[id].value.
    const buildFullSnapshot = () => {
      const snap: Record<string, PlayerSnapshot> = { ...nextPlayerSnapshot };
      const calcEntries = Object.entries(calcFcValues as Record<string, number>).filter(([, v]) => v > 0);
      if (calcEntries.length > 50) {
        calcEntries.forEach(([playerId]) => {
          const p = players[playerId];
          if (!p || !["QB", "RB", "WR", "TE"].includes(p.position)) return;
          if (!snap[playerId]) {
            snap[playerId] = { full_name: p.full_name, value: p.value ?? 0, team: p.team || "", status: String(p.status || ""), active: p.active !== false, shareCount: 0 };
          }
        });
      }
      return snap;
    };

    if (!alertBootstrapRef.current) {
      alertBootstrapRef.current = true;
      // Auto-save snapshot to Supabase if it's missing or > 6 days old.
      // FC values don't shift meaningfully day-to-day; 6-day cadence gives a useful trend window.
      // Users can also manually take a snapshot from the Data Hub → Value Trends tab.
      const snapshotAge = historicalSnapshotRef.current
        ? Date.now() - new Date(historicalSnapshotRef.current.recorded_at).getTime()
        : Infinity;
      if (supabaseUser && snapshotAge > 6 * 24 * 60 * 60 * 1000) {
        const recordedAt = new Date().toISOString();
        const fullSnap = buildFullSnapshot();
        supabase
          .from("player_value_snapshots")
          .upsert(
            { user_id: supabaseUser.id, snapshot: fullSnap, recorded_at: recordedAt },
            { onConflict: "user_id" }
          )
          .then(
            ({ error }) => {
              if (cancelled) return;
              if (error) {
                alertBootstrapRef.current = false; // let a later load retry
                log.error("player_value_snapshots bootstrap upsert failed", { err: error.message });
                return;
              }
              const snap = { players: fullSnap, recorded_at: recordedAt };
              historicalSnapshotRef.current = snap;
              setHistoricalSnapshot(snap);
            },
            (err: unknown) => {
              if (cancelled) return;
              alertBootstrapRef.current = false;
              log.error("player_value_snapshots bootstrap upsert failed", { err: String(err) });
            }
          );
      }
      return () => { cancelled = true; };
    }

    // Post-bootstrap: if calcFcValues just loaded and the saved snapshot is too small, expand it.
    // This handles the case where the snapshot was taken before dynasty values were loaded.
    // IMPORTANT: preserve the original recorded_at so this expansion never resets the 6-day clock.
    if (supabaseUser && historicalSnapshotRef.current && snapshotExpandAttemptedRef.current !== supabaseUser.id) {
      const existingCount = Object.keys(historicalSnapshotRef.current.players ?? {}).length;
      const calcCount = Object.values(calcFcValues as Record<string, number>).filter(v => v > 0).length;
      if (calcCount > 100 && calcCount > existingCount + 50) {
        const attemptedUserId = supabaseUser.id;
        snapshotExpandAttemptedRef.current = attemptedUserId;
        const originalRecordedAt = historicalSnapshotRef.current.recorded_at;
        const fullSnap = buildFullSnapshot();
        supabase
          .from("player_value_snapshots")
          .upsert(
            { user_id: supabaseUser.id, snapshot: fullSnap, recorded_at: originalRecordedAt },
            { onConflict: "user_id" }
          )
          .then(
            ({ error }) => {
              if (cancelled) return;
              if (error) {
                if (snapshotExpandAttemptedRef.current === attemptedUserId) snapshotExpandAttemptedRef.current = null;
                log.error("player_value_snapshots expand upsert failed", { err: error.message });
                return;
              }
              const snap = { players: fullSnap, recorded_at: originalRecordedAt };
              historicalSnapshotRef.current = snap;
              setHistoricalSnapshot(snap);
            },
            (err: unknown) => {
              if (cancelled) return;
              if (snapshotExpandAttemptedRef.current === attemptedUserId) snapshotExpandAttemptedRef.current = null;
              log.error("player_value_snapshots expand upsert failed", { err: String(err) });
            }
          );
      }
    }

    mergeDashboardAlerts(incomingAlerts);
    return () => { cancelled = true; };
  }, [
    dashboardOwnedPlayers,
    watchlistEntries,
    players,
    calcFcValues,
    selectedLeague?.league_id,
    selectedLeagueMateProfilesView,
    alertSnapshotStorageKey,
    supabaseUser,
    mergeDashboardAlerts,
  ]);

  // ── Bye week alerts ───────────────────────────────────────────────────────
  useEffect(() => {
    // currentNflWeek already IS the "regular season and week > 0" gate this used to re-derive
    // as two sequential early returns.
    if (!currentNflWeek) return;
    const currentWeek = currentNflWeek;
    if (!dashboardOwnedPlayers.length && !watchlistEntries.length) return;

    const seen = new Set<string>();
    const alerts: AlertsCenterItem[] = [];

    [...dashboardOwnedPlayers.map((e) => String(e.player_id)), ...watchlistEntries.map((e) => e.player_id)]
      .forEach((playerId) => {
        if (seen.has(playerId)) return;
        seen.add(playerId);
        const player = players[playerId];
        if (!player?.full_name) return;
        const byeWeek = Number(player.bye_week || 0);
        if (!byeWeek) return;
        const weeksOut = byeWeek - currentWeek;
        if (weeksOut !== 1 && weeksOut !== 2) return;
        alerts.push({
          // Optional-chained only to satisfy the type checker: currentNflWeek is non-zero
          // here, which already implies nflState is present.
          id: `bye-${playerId}-wk${byeWeek}-${nflState?.season}`,
          category: "status",
          source: "internal",
          severity: weeksOut === 1 ? "medium" : "low",
          title: `${player.full_name} bye ${weeksOut === 1 ? "next week" : "in 2 weeks"}`,
          detail: `${player.full_name} (${player.team || "?"}) is on bye in Week ${byeWeek}. Plan your lineup.`,
          actionable: weeksOut === 1,
          timestamp: Date.now(),
          playerId,
          teamLabel: player.team || null,
          payload: { byeWeek, currentWeek },
        });
      });

    if (alerts.length) mergeDashboardAlerts(alerts);
  }, [currentNflWeek, nflState?.season, dashboardOwnedPlayers, watchlistEntries, players, mergeDashboardAlerts]);

  // ── Available player alerts (watchlist player recently dropped) ──────────
  useEffect(() => {
    if (!watchlistEntries.length || !leagueTransactions.length) return;
    const watchlistSet = new Set(watchlistEntries.map((e) => e.player_id));
    const alerts: AlertsCenterItem[] = [];
    const seen = new Set<string>();

    leagueTransactions
      .filter((tx) => tx.type === "free_agent" || tx.type === "waiver")
      .forEach((tx) => {
        Object.keys(tx.drops || {}).forEach((pid) => {
          const key = `${pid}-${tx.leagueId}`;
          if (!watchlistSet.has(pid) || seen.has(key)) return;
          seen.add(key);
          const player = players[pid];
          alerts.push({
            id: `available-${pid}-${tx.leagueId}-${tx.transaction_id}`,
            category: "watchlist",
            source: "watchlist",
            severity: "high",
            title: `${player?.full_name || pid} is available`,
            detail: `A player on your watchlist was recently dropped in ${tx.leagueName}. They may be free to add.`,
            actionable: true,
            timestamp: tx.created || Date.now(),
            playerId: pid,
            leagueId: tx.leagueId,
            teamLabel: player?.team || null,
            payload: { transactionId: tx.transaction_id, leagueName: tx.leagueName },
          });
        });
      });

    if (alerts.length) mergeDashboardAlerts(alerts);
  }, [leagueTransactions, watchlistEntries, players, mergeDashboardAlerts]);

  // ── Model-jump alerts (stage 17 of the prediction-model plan) ────────────
  // A player on the user's rosters or watchlist whose weekly line from the model moved 3+ points and 30%
  // in a few weeks (lib/projections/modelJumps.ts). One alert per player per week; stamped with the
  // save's time so a re-merge doesn't move it.
  useEffect(() => {
    const data = modelJumps.data;
    const season = nflState?.season;
    if (!data || !season || data.jumps.length === 0) return;
    const owned = new Map(dashboardOwnedPlayers.map((e) => [String(e.player_id), e]));
    const watched = new Set(watchlistEntries.map((e) => e.player_id));
    const alerts: AlertsCenterItem[] = [];
    for (const j of data.jumps) {
      const own = owned.get(j.sleeperId);
      const watch = watched.has(j.sleeperId);
      if (!own && !watch) continue;
      const nm = players[j.sleeperId]?.full_name ?? j.name ?? j.sleeperId;
      const up = j.direction === "up";
      alerts.push({
        id: `model-jump-${j.sleeperId}-${season}-w${j.week}`,
        category: "model",
        source: watch ? "watchlist" : "internal",
        severity: Math.abs(j.delta) >= 6 ? "high" : "medium",
        title: `${nm}: the model's line ${up ? "jumped" : "fell"}`,
        detail: `${j.from.toFixed(1)} → ${j.to.toFixed(1)} a game (default scoring) from ${baseWeeksLabel(j.baseWeeks)} to week ${j.week}${own ? ` · on ${own.shareCount} of your roster${own.shareCount === 1 ? "" : "s"}` : " · on your watchlist"}.`,
        actionable: true,
        timestamp: data.takenAt || Date.now(),
        playerId: j.sleeperId,
        teamLabel: j.team,
        payload: { modelDirection: j.direction, from: j.from, to: j.to, delta: j.delta, week: j.week },
      });
    }
    if (alerts.length) mergeDashboardAlerts(alerts);
  }, [modelJumps.data, nflState?.season, dashboardOwnedPlayers, watchlistEntries, players, mergeDashboardAlerts]);

  // ── Top-250 drop alerts (any top-250-by-FC-value player dropped in any league) ──
  // Surfaces potential pickups even if the player isn't on the watchlist. Skips
  // watchlist players — they're already handled by the effect above, and we don't
  // want two alerts for the same drop event.
  useEffect(() => {
    if (!leagueTransactions.length) return;
    const ranked = Object.entries(players)
      .filter(([, p]) => (p?.value ?? 0) > 0)
      .sort(([, a], [, b]) => (b.value ?? 0) - (a.value ?? 0));
    if (ranked.length < 1) return;
    const top250 = new Set(ranked.slice(0, 250).map(([id]) => id));
    const watchlistSet = new Set(watchlistEntries.map((e) => e.player_id));

    const alerts: AlertsCenterItem[] = [];
    const seen = new Set<string>();

    leagueTransactions
      .filter((tx) => tx.type === "free_agent" || tx.type === "waiver")
      .forEach((tx) => {
        Object.keys(tx.drops || {}).forEach((pid) => {
          if (!top250.has(pid) || watchlistSet.has(pid)) return;
          const key = `${pid}-${tx.leagueId}-${tx.transaction_id}`;
          if (seen.has(key)) return;
          seen.add(key);
          const player = players[pid];
          alerts.push({
            id: `top250-drop-${pid}-${tx.leagueId}-${tx.transaction_id}`,
            category: "watchlist",
            source: "internal",
            severity: "high",
            title: `${player?.full_name || pid} was dropped`,
            detail: `Top-250 player ${player?.full_name || pid} was dropped in ${tx.leagueName}. They may be free to add.`,
            actionable: true,
            timestamp: tx.created || Date.now(),
            playerId: pid,
            leagueId: tx.leagueId,
            teamLabel: player?.team || null,
            payload: { transactionId: tx.transaction_id, leagueName: tx.leagueName, fcValue: player?.value ?? 0 },
          });
        });
      });

    if (alerts.length) mergeDashboardAlerts(alerts);
  }, [leagueTransactions, players, watchlistEntries, mergeDashboardAlerts]);

  const visibleDashboardAlerts = useMemo(
    () =>
      dashboardAlerts
        .filter((alert) => !dismissedAlertIds.includes(alert.id) && !alert.dismissed)
        .sort((a, b) => b.timestamp - a.timestamp),
    [dashboardAlerts, dismissedAlertIds]
  );

  const actionableDashboardAlerts = useMemo(
    () => visibleDashboardAlerts.filter((alert) => alert.actionable).slice(0, 6),
    [visibleDashboardAlerts]
  );
  // -------------------------
  // UI
  // -------------------------
const onNavigateToAttempts = useCallback((leagueId: string) => {
  const league = leaguesRef2.current.find((l) => l.league_id === leagueId);
  if (league) {
    loadRoster(league);
    setTradeHubSection("ATTEMPTS");
    setMainTab("TRADE_HUB");
    loadTradeAttempts(leagueId);
  }
}, [loadRoster, loadTradeAttempts, setMainTab, setTradeHubSection]);

const onNavigateToLeague = useCallback((leagueId: string) => {
  const league = leaguesRef2.current.find((l) => l.league_id === leagueId);
  if (league) {
    loadRoster(league);
    setLeagueHubTab("OVERVIEW");
    setMainTab("LEAGUES");
  }
}, [loadRoster, setLeagueHubTab, setMainTab]);

// All My Drafts (Draft Hub): a draft's league becomes the selected league and its draft opens on
// the Live Draft Board, which follows the selected league's draft.
const onOpenLiveDraft = useCallback((leagueId: string) => {
  const league = leaguesRef2.current.find((l) => l.league_id === leagueId);
  if (!league) return;
  loadRoster(league);
  setDraftHubSection("BOARD");
}, [loadRoster, setDraftHubSection]);

// Dashboard stat-tile navigation — each jumps into an existing hub/tab
// rather than introducing a new nav destination.
const onOpenRosterOverview = useCallback(() => {
  setLeagueHubTab("ROSTER_OVERVIEW");
  setMainTab("LEAGUES");
}, [setLeagueHubTab, setMainTab]);

const onOpenCrossLeaguePlayers = useCallback(() => {
  setDataHubTab("MY_SHARES");
  setMainTab("DATA_HUB");
}, [setDataHubTab, setMainTab]);

const onOpenValueTrends = useCallback(() => {
  setDataHubTab("VALUE_TRENDS");
  setMainTab("DATA_HUB");
}, [setDataHubTab, setMainTab]);

const onOpenInjuryReport = useCallback(() => {
  setAlertsFeedTab("injury");
  setMainTab("ALERTS");
}, [setAlertsFeedTab, setMainTab]);

// To-Do hub: "Open in app" lands on the tab the move is made from (lineup -> Starters, roster/IR ->
// Rosters); the Injury Report's "See moves" opens By player on that player.
const onOpenTodoLeague = useCallback((leagueId: string, tab: ActionAppTab) => {
  const league = leaguesRef2.current.find((l) => l.league_id === leagueId);
  if (!league) return;
  loadRoster(league);
  setLeagueHubTab(tab);
  setMainTab("LEAGUES");
}, [loadRoster, setLeagueHubTab, setMainTab]);

const onSeeTodoMoves = useCallback((playerId: string) => {
  setTodoFocusPlayerId(playerId);
  setTodoView("BY_PLAYER");
  setMainTab("TODO");
}, [setTodoView, setMainTab]);

// To-Do Stage 3: step through the leagues needing attention (League Hub bar, [ / ], command
// palette) in To-Do's By league order, landing each on its Open in app tab. To-Do's Open in app
// starts the run (useLeagueStepper).
const leagueStepper = useLeagueStepper({
  userId: user?.user_id ?? null,
  items: todoItems,
  done: todoDone,
  leagues,
  selectedLeagueId: selectedLeague?.league_id ?? null,
  inLeagueHub: mainTab === "LEAGUES",
  lineupPending: currentNflWeek > 0 && Object.keys(leagueLineupStatus).length === 0,
  open: onOpenTodoLeague,
});
const backToTodo = useCallback(() => setMainTab("TODO"), [setMainTab]);

// To-Do Refresh: everything the list reads, past every cache (user, 11/25: "full refresh the todo
// list … it is reading old data"). First, together: Sleeper's week (/api/nfl-state?bypass=1, one
// call), Roster Overview's refresh (every league's rosters past both caches + Sleeper's player map,
// at most once a minute) and ESPN's injury report. Then, for the week that came back: this week's
// scoreboard and projections past their caches, and the selected league's own roster — its lineup
// items read `roster`, not the overview copy (that reload reads what the overview pass just cached,
// zero new calls). When the week itself moved, the To-Do effect above loads the new week's
// projections and schedule on its own; a Run All Sims pass owns the projections while it runs.
const [refreshingTodo, setRefreshingTodo] = useState(false);
const refreshTodo = useCallback(async () => {
  setRefreshingTodo(true);
  try {
    const [state] = await Promise.all([refreshNflState(), refreshRosterOverview(), loadInjuries()]);
    const week = state ? getCurrentNflWeek(state) : currentNflWeek;
    const reloads: Promise<unknown>[] = [];
    if (week > 0) {
      reloads.push(loadSchedule(week, { bypass: true }));
      if (week === projectionWeek && !simRunActive) {
        reloads.push(loadProjections(week, enabledExtraSources, { fresh: true }));
      }
    }
    const league = selectedLeagueRef.current;
    if (league) reloads.push(loadRoster(league));
    await Promise.all(reloads);
  } catch (err) {
    log.error("To-Do refresh failed", { err: String(err) });
  } finally {
    setRefreshingTodo(false);
  }
}, [refreshNflState, refreshRosterOverview, loadInjuries, currentNflWeek, projectionWeek, simRunActive, loadSchedule, loadProjections, enabledExtraSources, loadRoster]);

const onOpenAllTrades = useCallback(() => {
  setShowAllOpenTrades(true);
}, []);

// Trade Finder "Update league": pull this league's rosters, traded picks, drafts and users
// straight from Sleeper past every cache (4 calls), then re-run and save its season sim through
// the Run All Sims queue (which reloads the roster from that refreshed cache). The finder's
// direction and trades rebuild from the new rosters and saved sim on their own.
const [updatingLeagueRosters, setUpdatingLeagueRosters] = useState(false);
const onRefreshDirection = useCallback(async () => {
  const league = selectedLeagueRef.current;
  if (!league) return;
  setUpdatingLeagueRosters(true);
  try {
    await refreshAllLeagueRosters([league], () => {});
    loadRedraftValues();
    runSimForLeague(league.league_id);
  } catch (err) {
    log.error("Trade Finder league update failed", { err: String(err) });
    loadRoster(league);
  } finally {
    setUpdatingLeagueRosters(false);
  }
}, [loadRedraftValues, loadRoster, runSimForLeague]);
const leagueUpdating = updatingLeagueRosters
  || (!!selectedLeague && simQueue.includes(selectedLeague.league_id));

// -------------------------
// MY CURRENT LEAGUE PLAYER SET
// -------------------------
const myPlayerSet = new Set<string>(roster?.players || []);

  // ── Grouped props for render components ──────────────────────────────────
  const providerProps = {
    supabaseUser,
    players,
    selectedLeague,
    rosters,
    users,
    leagueAdjustedFcValues,
    // Un-adjusted FantasyCalc values, for consumers that must stay stable across
    // a league switch (Draft History). leagueAdjustedFcValues above is this map
    // scaled by the selected league's scoring multipliers.
    rawFcValues: calcFcValues,
    leagueAdjustedRedraftValues,
    pickFcValues,
    marketPickFcValues,
    pickValueOverrides,
    savePickValueOverrides,
    selectedLeagueDirection,
    selectedLeagueDirectionAdjusted,
    selectedLeagueSimulation,
    selectedLeagueDynamicPickValues,
    selectedLeagueDirections,
    directionLanes,
    setDirectionLane: setDirectionLane as (leagueId: string, lane: DirectionLane | null) => void,
    directionClock,
    myRoster: roster,
    previewTradeSimulation,
  };
  const authSectionProps = {
    supabaseUser,
    loginEmail, setLoginEmail,
    loginPassword, setLoginPassword,
    supabaseError, setSupabaseError,
    supabaseMessage,
    loginLoading,
    resetLoading,
    showLoginPassword, setShowLoginPassword,
    signIn, signUp, resetPassword,
  };
  const mainLayoutProps = {
    supabaseUser,
    user,
    disconnectSleeper,
    signOut,
    leagues,
    selectedLeague,
    loadRoster,
    mainTab, setMainTab,
    nflState,
    players,
    setTradeHubSection,
    setLeagueHubTab,
    setDataHubTab,
    setDraftHubSection,
    setPlayerProfileId,
    setTodoView,
    stepLeague: leagueStepper.step,
    peekLeagueStep: leagueStepper.peek,
  };
  const hubRouterProps = {
    mainTab,
    dataHubTab, setDataHubTab,
    setMainTab,
    user,
    username, setUsername,
    leagues,
    players,
    allPicks,
    picks,
    users,
    rosters,
    nflState,
    selectedLeague,
    setSelectedLeague,
    connectLoading, connectError, connectSuccess, connectSleeper,
    visibleDashboardAlerts,
    actionableDashboardAlerts,
    watchlistEntries,
    dismissDashboardAlert,
    leagueTransactions,
    loadingTransactions,
    refreshTransactions,
    injuryReportPlayers,
    refreshInjuryReport,
    refreshingInjuryReport,
    allTradeAttempts,
    allLeagueData,
    redraftValues,
    loadLeagueOverview,
    loadingLeagueOverview,
    refreshRosterOverview,
    refreshingRosterOverview,
    onNavigateToAttempts,
    onNavigateToLeague,
    onOpenRosterOverview,
    onOpenCrossLeaguePlayers,
    onOpenInjuryReport,
    onOpenAllTrades,
    onOpenValueTrends,
    todoItems,
    todoDone,
    markTodoDone,
    undoTodoDone,
    todoView, setTodoView,
    todoFocusPlayerId,
    todoPlayerIds,
    onSeeTodoMoves,
    // To-Do's Open in app also starts a run through the leagues needing attention.
    onOpenTodoLeague: leagueStepper.openFromTodo,
    leagueStepSession: leagueStepper.session,
    stepLeague: leagueStepper.step,
    endLeagueStepping: leagueStepper.end,
    backToTodo,
    refreshTodo,
    refreshingTodo,
    showAllOpenTrades, setShowAllOpenTrades,
    alertsFeedTab, setAlertsFeedTab,
    leagueHubTab, setLeagueHubTab,
    activeLeagueHubGroup,
    standings,
    committedSimsByLeague,
    leagueSimCache,
    simQueue,
    simProgress,
    simRunWait,
    loadingActivity,
    loadingLeagueWeeklyMatchups,
    leagueNotes,
    activityTransactions,
    leagueOverviewData,
    leagueOverviewLoaded,
    leagueOverviewError,
    leagueOverviewUpdatedAt,
    leagueLineupStatus,
    lineupAvailability,
    lineupProjections,
    lineupProjectionData,
    simModel,
    selectedLeagueMateProfilesView,
    ignoredOwnerIds,
    toggleIgnoredOwner,
    freeAgents,
    loadingCalcValues,
    calcValuesError,
    loadingDraftRefresh,
    rookies,
    draftedPlayerIds,
    loadRoster,
    loadRedraftValues,
    loadUserTrades,
    loadUserExposure,
    loadDraftScout,
    saveLeagueNote,
    saveSimulationToSupabase,
    handleRunAllSims,
    refreshDraftBoard,
    setPlayerProfileId,
    setCalcOpponentRosterId,
    setTradeHubSection,
    gamedayWeek,
    gamedayMatchupCards,
    loadingGamedayMatchups,
    selectedGamedayMatchup,
    setSelectedGamedayMatchupId,
    gamedayHubTab, setGamedayHubTab,
    gamedayDashboardEntries, loadingGamedayDashboard, onRefreshGamedayDashboard,
    onRefreshGamedaySnapshot, gamedayMatchupsUpdatedAt, gamedayDashboardUpdatedAt, gamedayLive,
    setProjectionWeek,
    setProjectionLoaded,
    loadProjections,
    shares,
    totalLeagues,
    loadingAllLeagueData,
    shareSearch, setShareSearch,
    sharePosition, setSharePosition,
    finderDispositions,
    finderSignals,
    finderRankGaps,
    personalOrdering,
    savePersonalOrdering,
    loadingRedraft,
    redraftError,
    projectionData, setProjectionData,
    scheduleByTeam,
    projectionPosFilter, setProjectionPosFilter,
    projectionWeek,
    projectionSeasonYear,
    projectionSourceStatus,
    loadingProjections,
    projectionUsesSeasonFallback,
    enabledExtraSources,
    toggleExtraSource,
    selectedUserId, setSelectedUserId,
    externalShares,
    loadingShares,
    exposureError,
    historicalSnapshot,
    saveSnapshotNow,
    draftHubSection, setDraftHubSection,
    myDraftSlotPicks, setMyDraftSlotPicks,
    draftSlotEditing, setDraftSlotEditing,
    draftSlotSearchQuery, setDraftSlotSearchQuery,
    draftSettings,
    draftPicks,
    draftOrder,
    predictedDraftPicks,
    draftPoolRanks,
    topAvailableRookies,
    boardRookies,
    myPickList,
    liveDraftOrderView,
    draftPredictionView,
    draftBoardProspects,
    onOpenLiveDraft,
    tradeHubSection,
    calcOpponentRosterId,
    selectedLeagueDraftHasOccurred,
    leaguePlayerTags: leaguePlayerTagsWithDanger,
    handleSetAssetDisposition,
    noInterestPlayers,
    setNoInterest,
    discardedTrades,
    discardFinderTrade,
    leagueMateProfileByRosterId,
    tradePartnerRankings,
    tradeHubData,
    loadingTradeHub,
    tradeHubError,
    tradeHubUserId, setTradeHubUserId,
    setTradeHubData,
    tradeAttempts,
    loadingTradeAttempts,
    tradeAttemptsError,
    tradeAttemptsLeagueId,
    markTradeAttempted,
    updateAttemptStatus,
    deleteAttempt,
    loadTradeAttempts,
    onRefreshDirection,
    leagueUpdating,
    buyLowPlayerIds,
    playerStats,
    fcTrendData,
    mgmtHubTab, setMgmtHubTab,
    leagueMgmtData, setLeagueMgmtData,
    commPaymentsData, setCommPaymentsData,
    commToolsLeagueId, setCommToolsLeagueId,
    commToolsRosters, setCommToolsRosters,
    commToolsUsers, setCommToolsUsers,
    loadingCommToolsRosters, setLoadingCommToolsRosters,
    leagueBylaws, saveLeagueBylaws,
    leagueSafeLinks, saveLeagueSafeLink,
    draftScoutUserId,
    clearDraftScout,
    loadingDraftScout,
    draftScoutData,
    draftScoutPatterns,
    playerProfileId,
    calcFcValues,
    leagueAdjustedRedraftValues,
    playerNotes,
    savePlayerNote,
    myPlayerSet,
  };
  return { providerProps, authSectionProps, mainLayoutProps, hubRouterProps };
}
