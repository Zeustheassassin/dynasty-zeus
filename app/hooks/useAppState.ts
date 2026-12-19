"use client";
import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { LEAGUE_HUB_GROUPS } from "../../lib/leagueHubGroups";
import { supabase } from "../../lib/supabaseclient";
import { logger } from "../../lib/logger";

/** A league with no Roster Crunch list yet (one stable empty list, so readers don't re-render). */
const NO_DANGER_IDS: readonly string[] = [];
const NO_LEAGUE_VALUES: Readonly<Record<string, LeagueValues>> = {};
const log = logger("app/page");
import { fetchLeagueStartup } from "../../hooks/leagueStartupFetch";
import { seasonRookieDraft } from "../../lib/helpers/kickerPicks";
import { isStartupDraft } from "../../lib/helpers/myDrafts";
import { useAuthState } from "./useAuthState";
import { useHubRouting } from "./useHubRouting";
import { useScreenLoads } from "./useScreenLoads";
import { useScreenVisits } from "./useScreenVisits";
import { useSimDataLoads } from "./useSimDataLoads";
import { useDraftPredictions } from "./useDraftPredictions";
import { useOpenRequests } from "./useOpenRequests";
import { useRookieDraftPool } from "./useRookieDraftPool";
import type { MainTab } from "../../lib/hubs";
import { refreshAllLeagueRosters } from "../../components/LeagueHub/overviewTabHelpers";
import {
  CURRENT_YEAR,
  buildLeaguePickPool, sortOwnerPicks,
  applyPickValueOverrides, userSlotCurveRounds,
  DEFAULT_SCORING,
  getCurrentNflWeek,
  isDraftBoardDormant,
} from "../../lib/helpers";
import { buildStandingRows } from "../../lib/helpers/standings";
import { buildDynamicPickValues } from "../../lib/helpers/dynamicPickValues";
import { buildInjuryReport, buildOwnedPlayers } from "../../lib/helpers/ownedPlayers";
import { useLatestRequest } from "../../hooks/useLatestRequest";
import { useProjections, EVERY_EXTRA_SOURCE } from "../../hooks/useProjections";
import { useWeeklyProjections } from "../../hooks/useWeeklyProjections";
import { scoreWeeklyProjections, simProjectionWeeks as simProjectionWeeksFor } from "../../lib/helpers/weeklyProjections";
import { useSleeperUser } from "../../hooks/useSleeperUser";
import { useLeagueChain } from "../../hooks/useLeagueChain";
import { buildLeagueChainIndex, chainLeagueIds, currentLeagueId, leaguesLeftBehind } from "../../lib/leagueChain";
import { usePlayerStats } from "../../hooks/usePlayerStats";
import { useManagementState } from "../../hooks/useManagementState";
import { useRookieBoardState } from "../../hooks/useRookieBoardState";
import { useAlerts } from "../../hooks/useAlerts";
import { useUserTrades, type OwnArchivedLeagues } from "../../hooks/useUserTrades";
import { useTradeAttempts } from "../../hooks/useTradeAttempts";
import { useCalcValues } from "../../hooks/useCalcValues";
import { useLeagueMateIntel } from "../../hooks/useLeagueMateIntel";
import { useLeagueOverview } from "../../hooks/useLeagueOverview";
import { useNflState } from "./useNflState";
import { useNflSchedule } from "./useNflSchedule";
import { useGamedayDashboard } from "./useGamedayDashboard";
import { useGamedayLiveData } from "./useGamedayLiveData";
import { useGamedayPolling } from "./useGamedayPolling";
import { useLineupProjections } from "./useLineupProjections";
import { useLineupStatus } from "./useLineupStatus";
import { useSimModel } from "./useSimModel";
import { useWinNowValues } from "./useWinNowValues";
import { hubSeason } from "../../lib/projections/hubRows";
import { type GamedayModelInputs } from "../../lib/helpers/gameday";
import { createSignOut } from "./signOut";
import { useAccountData } from "./useAccountData";
import { useActivityState } from "./useActivityState";
import { useAlertFeed } from "./useAlertFeed";
import { usePlayerAnnotations } from "./usePlayerAnnotations";
import { usePlayersMapLoad } from "./usePlayersMapLoad";
import { usePickValueOverrides } from "./usePickValueOverrides";
import { isLeaving, type DirectionLane } from "../../lib/helpers/direction/teamDirection";
import { getDangerIds } from "../../lib/helpers/rosterCrunch";
import { useSimulatorState } from "./useSimulatorState";
import { useSelectedLeagueDirection } from "./useSelectedLeagueDirection";
import { useDirectionOutlook } from "../../hooks/useLeagueDirections";
import { everyLeagueValues, leagueValues, type LeagueValues } from "../../lib/helpers/scoringValue";
import { topFreeAgents } from "../../lib/helpers/freeAgents";
import { useTodoState } from "./useTodoState";
import { useAppSettings } from "../../hooks/useAppSettings";
import { withArchivedLeagues, withProjectionSource } from "../../lib/settings/appSettings";
import { useArchivedLeagues } from "../../hooks/useArchivedLeagues";
import type { LineupSource } from "../../lib/projections/lineupModel";
import { useLeagueMateProfiles } from "./useLeagueMateProfiles";
import { useLeagueNavigation } from "./useLeagueNavigation";
import { useRookiePractice } from "./useRookiePractice";
import { usePracticeRookie } from "../../hooks/usePracticeRookie";
import { sleeperApi } from "../../lib/sleeperApi";
import {
  ROSTER_OVERVIEW_FRESH_GAP_MS, ROSTER_DATA_MAX_AGE_MS,
} from "../../lib/constants";
import { getLocalStorageItem, setLocalStorageItem, removeLocalStorageItemsByPrefix } from "@/lib/hooks/useLocalStorage";
import type {
  SleeperPlayer, SleeperLeague, SleeperLeagueSettings, SleeperRoster,
  SleeperDraft, SleeperDraftPick,
  AugmentedPick,
  HistoricalSnapshot, LeagueMateView,
  FcTrendEntry,
  StandingRow,
} from "../../lib/types";

/**
 * The app's one state hook: the core state (the signed-in user, the Sleeper account, the selected league and its
 * rosters and picks, the player map and its values), `loadRoster`, and the five prop bundles the shell reads.
 * Each domain around that core lives in its own hook, called here in the order its effects have always run
 * (follow-up F8, 2026-12-04): account data, the player map load, screen loads, Gameday polling, the rookie pool and
 * draft predictions, Direction, lineup status, To-Do, league-mate profiles, the alert feed, league navigation.
 * A new effect belongs in the hook for its domain; a new domain gets its own hook, not more lines here.
 */
export function useAppState() {

  // -------------------------
  // AUTH STATE
  // -------------------------
  const {
    supabaseUser, setSupabaseUser,
    loginEmail, setLoginEmail,
    loginPassword, setLoginPassword,
    supabaseError, setSupabaseError,
    supabaseMessage, setSupabaseMessage,
    loginLoading, setLoginLoading,
    resetLoading, setResetLoading,
    showLoginPassword, setShowLoginPassword,
    signUp, signIn, resetPassword,
  } = useAuthState();

  const {
    ignoredOwnerIds,
    toggleIgnoredOwner,
    syncIgnoredOwners,
    discardedTrades, setDiscardedTrades, discardFinderTrade,
    directionLanes, setDirectionLanes, setDirectionLane,
    playerStances, setPlayerStances, setPlayerStance,
    ownerHolds, setOwnerHolds, setOwnerHold,
    lineupAvailabilityOverrides, setLineupAvailabilityOverrides, setLineupAvailabilityOverride,
  } = usePlayerAnnotations(supabaseUser);
  const { pickValueOverrides, setPickValueOverrides, savePickValueOverrides } = usePickValueOverrides(supabaseUser);


  // -------------------------
  // HUB ROUTING STATE
  // -------------------------
  // The selected league rides in the address bar (stage R1): Back / Forward to another league's
  // entry selects it again (the handler is filled in once loadRoster exists, below).
  const [selectedLeague, setSelectedLeague] = useState<SleeperLeague | null>(null);
  const leagueFromHistoryRef = useRef<(leagueId: string) => void>(() => {});
  const onLeagueFromHistory = useCallback((leagueId: string) => leagueFromHistoryRef.current(leagueId), []);
  const {
    mainTab, setMainTab,
    tradeHubSection, setTradeHubSection,
    leagueHubTab, setLeagueHubTab,
    leagueOpen, setLeagueOpen,
    dataHubTab, setDataHubTab,
    draftHubSection, setDraftHubSection,
    alertsFeedTab, setAlertsFeedTab,
    todoView, setTodoView,
    mgmtHubTab, setMgmtHubTab,
    mgmtOpen, setMgmtOpen,
    scoutingTab, setScoutingTab,
    settingsTab, setSettingsTab,
    gamedayTab, setGamedayTab,
    getBootLeagueId,
  } = useHubRouting({ leagueId: selectedLeague?.league_id ?? null, onLeagueFromHistory });
  // How often each screen is opened (R1; migration 124), listed on Settings & Upkeep → Upkeep (R17).
  useScreenVisits(supabaseUser?.id, mainTab, ({
    TRADE_HUB: tradeHubSection, LEAGUES: leagueHubTab, DATA_HUB: dataHubTab, DRAFT: draftHubSection,
    ALERTS: alertsFeedTab, TODO: todoView, MANAGEMENT_HUB: mgmtHubTab,
    SCOUTING_HUB: scoutingTab, SETTINGS: settingsTab, GAMEDAY_HUB: gamedayTab,
  } as Partial<Record<MainTab, string>>)[mainTab] ?? null);
  // Things asked for from one screen and opened on another (the search's prospect, a report card, a player's card
  // and Projections page, the Finder on one owner): app/hooks/useOpenRequests.ts.
  const {
    scoutingProspectRequest, openProspectFromSearch, clearScoutingProspectRequest,
    openReportCard,
    playerCardId, openPlayer, closePlayerCard,
    playerPageRequest, openProjectionsPage, onPlayerPageTaken,
    finderOwnerRequest, openFinderForOwner,
  } = useOpenRequests({ setMainTab, setScoutingTab, setDataHubTab, setTradeHubSection, setDraftHubSection });

  // -------------------------
  // CORE STATE
  // -------------------------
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
const [loadingDraftRefresh, setLoadingDraftRefresh] = useState(false);
// The account's own leagues archived in Sleeper (set below, once they are read): its own trade log leaves them out.
const ownArchivedLeaguesRef = useRef<OwnArchivedLeagues>({ userId: null, archived: new Set() });
const {
  tradeHubUserId,
  tradeHubData,
  loadingTradeHub,
  tradeHubError,
  loadUserTrades,
} = useUserTrades(ownArchivedLeaguesRef);
const {
  tradeAttempts, tradeAttemptsLeagueId, loadingTradeAttempts, tradeAttemptsError, allTradeAttempts,
  loadTradeAttempts, markTradeAttempted, updateAttemptStatus, deleteAttempt,
} = useTradeAttempts(supabaseUser);
const { leagueMateTradeIntel } = useLeagueMateIntel(selectedLeague, rosters, players);
const [leagueMateProfileCache, setLeagueMateProfileCache] = useState<Record<string, LeagueMateView[]>>({});
const { nflState, setNflState, loadNflState, refreshNflState } = useNflState();
const { scheduleByTeam, scheduleWeek, loadingSchedule, loadSchedule } = useNflSchedule();
const {
  calcFcValues,
  loadingCalcValues,
  calcValuesError,
  redraftValues,
  redraftError,
  loadCalcValues,
  loadRedraftValues,
} = useCalcValues();
const {
  projectionData,
  projectionWeek, setProjectionWeek,
  projectionLoaded, setProjectionLoaded,
  loadProjections,
} = useProjections(players, selectedLeague?.scoring_settings ?? null);
// Every projection load asks for all four sources: the consensus the Projections Hub grades. The Data Hub's switch
// for the extra sources retired with its Projections tab (site revamp R3, 2026-12-02).
const projectionSources = EVERY_EXTRA_SOURCE;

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

// The account's settings (site revamp R17; the To-Do switches, the phone bar, Upkeep's marks) and, since 2026-12-09,
// its one Consensus | Model pick: the user, "If its set to Model in one location i want it to be model in all
// locations". Every device reads the pick from the account, and the server's saved sims follow it for the account's
// leagues (lib/server/simRun.ts), so the saved odds, the in-app Simulator and the trade previews read the same lines.
const appSettings = useAppSettings(supabaseUser?.id ?? null);
const { updateSettings: updateAppSettings, whenSaved: appSettingsSaved } = appSettings;
// A pick changed here re-runs the account's saved sims once it is saved (below, after useSimulatorState).
const [sourceChangedAt, setSourceChangedAt] = useState<number | null>(null);
const projectionChoice = appSettings.settings.projectionSource;
const setProjectionChoice = useCallback((source: LineupSource | null) => {
  // The pick already held (a second tap on the lit button): nothing to save and no sims to run again.
  if (source === projectionChoice) return;
  updateAppSettings((prev) => withProjectionSource(prev, source));
  setSourceChangedAt(Date.now());
}, [updateAppSettings, projectionChoice]);

// Stage 12 of the prediction-model plan: which projections the lineup tools read (the Lineup Coach, the Overview
// dot / To-Do, Gameday). One choice app-wide so they never disagree; the consensus until the user picks the model or
// the switch rule does. The Simulator, the trade previews and User Scout follow it (stage 13), and the Data Hub
// shows the consensus `projectionData` as data.
const modelSeason = useMemo(() => hubSeason(), []);
const lineupProjections = useLineupProjections({
  season: modelSeason,
  week: currentNflWeek,
  enabled: currentNflWeek > 0,
  players,
  scoring: selectedLeague?.scoring_settings ?? null,
  choice: projectionChoice,
  setChoice: setProjectionChoice,
});
const lineupModelActive = lineupProjections.active === "model";
const lineupProjectionData = lineupModelActive ? lineupProjections.rows : projectionData;
const lineupProjectionReady = lineupModelActive || projectionLoaded;
const lineupChanceAt = lineupProjections.chanceAt;
// Stage 13: the Simulator (the live Simulator, trade previews, User Scout) follows the same choice. The saved odds come
// from the server's sims, which follow the account's pick too since 2026-12-09 (the switch rule for an account that
// never picked; site revamp R6).
const { model: simModel } = useSimModel(lineupProjections);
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

const [calcOpponentRosterId, setCalcOpponentRosterId] = useState<number | null>(null);
const [users, setUsers] = useState<Record<string, string>>({});
// Each owner's Sleeper avatar in the selected league, by owner id (the League page's rows; site revamp R5).
const [userAvatars, setUserAvatars] = useState<Record<string, string | null>>({});
const [standings, setStandings] = useState<StandingRow[]>([]);

  const {
    username, setUsername,
    user,
    leagues: listedLeagues,
    setLeagues,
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

  // A league archived in Sleeper is one the account has left (the user, 2026-12-19: "the only way you 'leave the
  // league' is by archiving it"; lib/leagueArchive.ts): `leagues`, the list every screen, count and feed is built
  // from, is everything Sleeper lists without them. The marks are read from Sleeper and the list saved to the account.
  const saveArchivedLeagues = useCallback((ids: string[]) => updateAppSettings((prev) => withArchivedLeagues(prev, ids)), [updateAppSettings]);
  const leagueArchive = useArchivedLeagues({
    userId: user?.user_id ?? null,
    listed: listedLeagues,
    held: appSettings.settings.archivedLeagues,
    canSave: appSettings.saveState === "account",
    save: saveArchivedLeagues,
  });
  const { leagues, archivedIds: archivedLeagueIds } = leagueArchive;
  // The league that was open has been archived: nothing is open.
  useEffect(() => {
    setSelectedLeague((prev) => (prev && archivedLeagueIds.has(prev.league_id) ? null : prev));
  }, [archivedLeagueIds]);
  const sleeperUserId = user?.user_id ?? null;
  useEffect(() => {
    ownArchivedLeaguesRef.current = { userId: sleeperUserId, archived: archivedLeagueIds };
  }, [sleeperUserId, archivedLeagueIds]);

  // The league chain (site revamp R4): each league's seasons as one, so what was saved under last season's league
  // id is read under the renewed league. Published for every hook that loads per-league rows (useLeagueChainIndex).
  // Built over every league Sleeper lists, the archived ones too: what was saved for an archived league (its dues
  // paid, its winnings) is still read under it on My money, and archiving a league doesn't reload every other one.
  const leagueChain = useLeagueChain(listedLeagues);

  // Fresh-during-game layers over the base data: live stat lines (per-stat pace)
  // and ESPN's injury report overlaid on Sleeper's up-to-24h-old players map.
  const { liveStatsByPlayerId, loadLiveStats, loadInjuries, injuries, gamedayPlayers } = useGamedayLiveData(players);

  // Declared after useSleeperUser (needs `user`) and useProjections/useNflSchedule
  // (needs their live output): the scored dashboard cards are derived from raw
  // fetched data + the *current* scoreboard, not baked at fetch time.
  // Gameday's League tab (F3) shows the selected league's every matchup; it is scored only while that tab is open.
  const gamedayLeagueViewId = mainTab === "GAMEDAY_HUB" && gamedayTab === "LEAGUE" ? selectedLeague?.league_id ?? null : null;
  const {
    gamedayDashboardEntries, gamedayLeagueView, loadingGamedayDashboard, gamedayDashboardWeek, gamedayDashboardUpdatedAt,
    loadGamedayDashboard, refreshGamedayDashboardMatchups,
  } = useGamedayDashboard({ user, players: gamedayPlayers, projectionData: lineupProjectionData, scheduleByTeam, liveStatsByPlayerId, model: gamedayModel, leagueViewId: gamedayLeagueViewId });

  const {
    leagueOverviewData,
    loadingLeagueOverview,
    leagueOverviewLoaded,
    leagueOverviewError,
    leagueOverviewUpdatedAt,
    loadLeagueOverview,
  } = useLeagueOverview(leagues, user, appSettings.settings.startupCalls);

  const {
    activityTransactions, setActivityTransactions,
    loadingActivity,
    leagueWeeklyMatchups, setLeagueWeeklyMatchups,
    loadingLeagueWeeklyMatchups, setLoadingLeagueWeeklyMatchups,
    leagueWinnersBrackets, setLeagueWinnersBrackets,
    leagueLosersBrackets, setLeagueLosersBrackets,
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

// ── ALERTS ─────────────────────────────────────────────────────
const {
  dashboardAlerts, setDashboardAlerts,
  dismissedAlertIds, setDismissedAlertIds,
  mergeDashboardAlerts,
  dismissAlert: dismissDashboardAlert,
  persistedAlertIdsRef,
  alertStoreScope,
  alertStorageKey,
  dismissedAlertStorageKey,
} = useAlerts({ supabaseUser });

// ── MANAGEMENT HUB ────────────────────────────────────────────
// Dues paid, payout rules and winnings (site revamp R11) come from the same hook; the account's own dues are
// kept under "me", so the hook is told which Sleeper id is the account's.
const {
  leagueMgmtData, paidBook, paymentsStatus, payoutRules, seasonMoney,
  saveLeagueSettings, setPaid, savePayoutRules, saveWinnings, savePayoutMark,
  leagueBylaws, saveLeagueBylaws,
  leagueSafeLinks, saveLeagueSafeLink,
} = useManagementState(supabaseUser, user?.user_id ?? null);

// A league that never renewed and that the user marked Leaving leaves the list from March (lib/leagueChain.ts):
// its rosters are last season's, and it would otherwise count in shares, the Finder and To-Do until September.
useEffect(() => {
  const gone = leaguesLeftBehind(leagues, (id) => leagueMgmtData[id]?.commitment_status);
  if (gone.length === 0) return;
  const goneIds = new Set(gone.map((l) => l.league_id));
  setLeagues((prev) => prev.filter((l) => !goneIds.has(l.league_id)));
  setSelectedLeague((prev) => (prev && goneIds.has(prev.league_id) ? null : prev));
}, [leagues, leagueMgmtData, setLeagues]);
// The leagues marked Leaving: every read of the user's team there counts the season in play and nothing after it.
const leavingLeagues = useMemo((): ReadonlySet<string> => {
  const out = new Set<string>();
  for (const [id, row] of Object.entries(leagueMgmtData)) if (isLeaving(row?.commitment_status)) out.add(id);
  return out;
}, [leagueMgmtData]);

// ── ROOKIE BOARD ───────────────────────────────────────────────
// The market pool behind the live draft (sheet + Sleeper ADP + FC). The Draft
// Hub's Rookie Big Board reads the user's Scouting prospects instead.
const { rookies } = useRookieBoardState(supabaseUser);

// alertSnapshotStorageKey is separate from the useAlerts hook — it tracks the daily
// player value baseline used for gaining/falling alerts, not the alert list itself.
const alertSnapshotStorageKey = `alertSnapshots_v1_${alertStoreScope}`;
// Stable daily baseline for value-change alerts — loaded from Supabase, NOT localStorage.
const historicalSnapshotRef = useRef<HistoricalSnapshot | null>(null);
// Refs for useCallback functions defined later in the file — avoids TDZ in dep arrays.
const loadRosterRef = useRef<((league: SleeperLeague, opts?: { fresh?: boolean }) => Promise<void>) | null>(null);

// What the account has saved, loaded on sign-in (the value baseline, pick values, Out/In calls, stances and lane
// calls, this class's consensus), and the Sleeper link saved for the server's crons: app/hooks/useAccountData.ts.
const { consensusCurrentYear } = useAccountData({
  supabaseUser, user, leagueChain, historicalSnapshotRef, setSupabaseMessage,
  setPickValueOverrides, setLineupAvailabilityOverrides, setPlayerStances, setDiscardedTrades, setDirectionLanes, setOwnerHolds, syncIgnoredOwners,
});

// Sign-out, and everything it clears from memory and from this device: app/hooks/signOut.ts.
const signOut = createSignOut({
  setSupabaseUser, setDashboardAlerts, setDismissedAlertIds,
  setLoginEmail, setLoginPassword, setLoginLoading, setResetLoading, setShowLoginPassword, setSupabaseError, setSupabaseMessage,
  setPlayerStances, setDiscardedTrades, setDirectionLanes, setOwnerHolds, setLineupAvailabilityOverrides, setPickValueOverrides,
  alertStorageKey, alertSnapshotStorageKey, dismissedAlertStorageKey, alertStoreScope,
  disconnectSleeper,
});

// -------------------------
// LOAD PLAYERS
// -------------------------
// The Sleeper player map with FantasyCalc's values laid over it: loaded on mount (memory, then this device's copy,
// then /api/players), re-pulled in the background once stale, and on the Alerts screen's injury refresh:
// app/hooks/usePlayersMapLoad.ts.
const { fetchFreshPlayers, refreshInjuryReport, refreshingInjuryReport } = usePlayersMapLoad({
  setPlayers, setNflState, setPickFcValues, setFcTrendData,
});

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
    // The rookie draft when the league has one, whichever Sleeper lists first (it lists the newest first, so
    // this was the startup until the rookie draft existed and by position only after).
    const currentDraft = drafts.find((d) => !isStartupDraft(d)) ?? drafts[0];
    if (!currentDraft) return;
    setDraftId(currentDraft.draft_id);
    setDraftOrder(currentDraft.draft_order || currentDraft.slot_to_roster_id || {});
    setDraftSettings(currentDraft); // full object — consistent with useLeagues.ts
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

// What each screen needs loaded when it opens (values, every league's rosters, this week's scoreboard and
// projections, the league's activity, the Gameday board) and the polls that keep it fresh: app/hooks/useScreenLoads.ts.
const { onLeaguePage, showsSim } = useScreenLoads({
  mainTab, tradeHubSection, dataHubTab, leagueHubTab, leagueOpen, playerCardId,
  supabaseUser, user, leagues, selectedLeague, nflState, currentNflWeek,
  loadCalcValues, loadRedraftValues, redraftValues, loadTradeAttempts, tradeAttemptsLeagueId,
  leagueOverviewLoaded, loadLeagueOverview, loadNflState, loadSchedule,
  projectionWeek, setProjectionWeek, projectionLoaded, setProjectionLoaded, projectionSources, loadProjections,
  setActivityTransactions, loadActivity, gamedayDashboardWeek, loadGamedayDashboard,
});


useEffect(() => {
  if (!supabaseUser || !selectedLeague?.league_id) return;
  // Every season of the league (the chain): until this season's profiles are saved, last season's stand in.
  const seasonIds = chainLeagueIds(leagueChain, selectedLeague.league_id);
  supabase
    .from("leaguemate_profiles")
    .select("league_id, profiles")
    .eq("user_id", supabaseUser.id)
    .in("league_id", seasonIds)
    .then(({ data, error }) => {
      if (error || !data) return;
      const newest = (data as { league_id: string; profiles: unknown }[])
        .filter((row) => Array.isArray(row.profiles))
        .sort((a, b) => seasonIds.indexOf(String(a.league_id)) - seasonIds.indexOf(String(b.league_id)))[0];
      if (!newest) return;
      setLeagueMateProfileCache((prev) => ({
        ...prev,
        [selectedLeague.league_id]: newest.profiles as typeof prev[string],
      }));
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- leagueChain.key stands for the index
}, [supabaseUser, selectedLeague?.league_id, leagueChain.key]);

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
    // The league in the address (a reload, or a link) first, then the last one selected.
    const savedLeague = getLocalStorageItem<{ league_id: string } | null>("selectedLeague", null);
    const bootLeagueId = getBootLeagueId();
    // Either may name last season's id of a league that has renewed since: the chain gives the league as it is
    // now (the renewed league's own previous_league_id is enough; no lookup is waited on).
    const chain = buildLeagueChainIndex(leagues, {}, true);
    const find = (id: string | null | undefined) => (id ? leagues.find((l) => l.league_id === currentLeagueId(chain, id)) : undefined);
    const match = find(bootLeagueId) ?? find(savedLeague?.league_id);
    if (match) loadRosterRef.current?.(match);
  }, [user, leagues, loadLeagueOverview, getBootLeagueId]);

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
// The account's calls on what each startup takes (All My Drafts' "Counts as" switch), read when a league loads.
const startupCalls = appSettings.settings.startupCalls;
const startupCallsRef = useRef(startupCalls);
useEffect(() => { startupCallsRef.current = startupCalls; }, [startupCalls]);
const loadRoster = useCallback(async (league: SleeperLeague, opts?: { fresh?: boolean }) => {
  // `fresh`: past sleeperApi's browser caches (a pick was just made in this league's rookie draft: draft night).
  const fresh = opts?.fresh === true;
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
    sleeperApi.getLeagueRosters(league.league_id, fresh),
    sleeperApi.getLeagueTradedPicks(league.league_id, fresh),
    sleeperApi.getLeagueDrafts(league.league_id, fresh),
    sleeperApi.getLeagueUsers(league.league_id),
  ]);
  if (isStale()) return;
  // The league's startups (startup draft plan S3, lib/helpers/kickerPicks.ts): a season whose rookies went in the
  // startup has no picks; one of kicker picks is built from the kickers, each held by whoever holds the kicker.
  // Unreadable: the picks as Sleeper has them, and the next load asks again.
  const startup = await fetchLeagueStartup(league, { rosters: allRosters, tradedPicks: tradedPicksData, drafts: draftsData }, startupCallsRef.current)
    .catch((err: unknown) => { log.warn("startup read failed: the league's picks are Sleeper's own", { err: String(err) }); return null; });
  if (isStale()) return;
  setRosters(allRosters);
  setSelectedLeagueRookieDraft(seasonRookieDraft(draftsData, CURRENT_YEAR, startup));

  // ── Owner names + standings (from the league-users call in step 1) ───────
  // Set before the no-roster early return below: the Season Simulator reads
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
  setUserAvatars(Object.fromEntries(leagueUsers.map((u) => [u.user_id, u.metadata?.avatar || u.avatar || null])));
  setStandings(buildStandingRows(allRosters));

  // ── Step 2: Synchronous work derived from rosters ────────────────────────
  // (Free agents are derived from `rosters` + the player map — see `freeAgents` below, beside the league's values.)
  const myRoster = allRosters.find((r) => r.owner_id === user?.user_id);
  if (!myRoster) { setReadyLeagueId(league.league_id); return; }
  setRoster(myRoster);
  setRosterAsOf(loadStartedAt - ROSTER_DATA_MAX_AGE_MS);

  // ── Steps 2/4/6: Pick window, traded-pick ownership, and draft slots ─────
  // Shared with useSpyState/useLeagueOverview via buildLeaguePickPool — see
  // __tests__/hooks/pickWindowCopies.test.ts for the pinned per-caller behavior.
  const tempPicks = buildLeaguePickPool(allRosters, tradedPicksData, draftsData, "perLeague", league.season, league.settings?.draft_rounds, startup);

  // ── Step 5: My picks (after trades applied and rounds trimmed) ───────────
  const myPicks = sortOwnerPicks(tempPicks, myRoster.roster_id);

  setAllPicks(tempPicks);
  setPicks(myPicks);
  setReadyLeagueId(league.league_id);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- setReadyLeagueId is a stable setter; TDZ prevents adding to deps (useSimulatorState is called after this callback)
}, [user, beginLoadRoster, isLoadRosterCurrent]);
loadRosterRef.current = loadRoster;
// A call changed (All My Drafts' switch, or the account's settings arriving after the first load): the leagues'
// picks are read again on it.
const startupCallsKey = JSON.stringify(startupCalls);
const startupCallsSeenRef = useRef(startupCallsKey);
useEffect(() => {
  if (startupCallsSeenRef.current === startupCallsKey) return;
  startupCallsSeenRef.current = startupCallsKey;
  void loadLeagueOverview();
  const league = selectedLeagueRef.current;
  if (league) void loadRosterRef.current?.(league);
}, [startupCallsKey, loadLeagueOverview]);
// Back / Forward to an entry for another league selects it (and saves it as the last one, as the
// league picker does).
leagueFromHistoryRef.current = (leagueId: string) => {
  // A history entry from before a renewal names last season's id: the chain gives the league as it is now.
  const currentId = currentLeagueId(leagueChain, leagueId);
  if (selectedLeague?.league_id === currentId) return;
  const league = leaguesRef2.current.find((l) => l.league_id === currentId);
  if (!league) return;
  void loadRoster(league);
  setLocalStorageItem("selectedLeague", league);
};

  // Gameday's live polling (scoreboard, live stat lines, ESPN's injury report, live leagues' matchups, the go-live
  // and final catch-ups, the projections re-pull once inactives are due): app/hooks/useGamedayPolling.ts.
  const { gamedayWeek, onRefreshGamedayDashboard, gamedayLive } = useGamedayPolling({
    mainTab, currentNflWeek, nflState, user, leagues, scheduleByTeam,
    loadSchedule, loadLiveStats, loadInjuries,
    gamedayDashboardEntries, gamedayDashboardWeek, gamedayLeagueView, gamedayLeagueViewId,
    loadGamedayDashboard, refreshGamedayDashboardMatchups,
    projectionLoaded, projectionSources, loadProjections,
  });
  // ── League-adjusted FC dynasty values (Tier 3 scoring) ──────────────────
  // Scales raw FantasyCalc values by per-position multipliers derived from the
  // selected league's scoring settings vs. the FC baseline (full PPR, 4pt TDs,
  // no TEP). Falls back to raw calcFcValues when no league is selected.
  // Used by TradeHub and LeagueHub (absolute dynasty rankings in DataHub and
  // DraftHub always use raw calcFcValues).
  // Since 2026-12-05 the adjustment is read player by player from the model's next-season lines under the league's
  // own scoring (lib/helpers/scoringValue.ts: points per carry, per completion, a tight end's own catches); the flat
  // per-position multipliers stand in until those lines are in, and where the league's lineup can't be read.
  const directionOutlook = useDirectionOutlook(currentNflWeek, !!supabaseUser);
  const valueScoring = selectedLeague?.scoring_settings, valueLineup = selectedLeague?.roster_positions;
  const valueTeams = selectedLeague?.total_rosters, rosterCount = rosters.length;
  const selectedLeagueValues = useMemo(() => leagueValues({
    dynasty: calcFcValues, redraft: redraftValues, players,
    league: { scoring_settings: valueScoring, roster_positions: valueLineup, total_rosters: valueTeams },
    rosterCount,
    next: directionOutlook.outlook?.next ?? null,
  }), [valueScoring, valueLineup, valueTeams, rosterCount, calcFcValues, redraftValues, players, directionOutlook]);
  const leagueAdjustedFcValues = Object.keys(calcFcValues).length === 0 ? calcFcValues : selectedLeagueValues.dynasty;


  // ── League-adjusted redraft values ───────────────────────────────────────
  // Applies the same per-position scoring multipliers to raw redraft values
  // so they're consistent with the league-adjusted dynasty values above.
  const leagueAdjustedRedraftValues = Object.keys(redraftValues).length === 0 ? redraftValues : selectedLeagueValues.redraft;

  // ── Every league's own values (league values alignment V2, 2026-12-07) ────
  // What reads many leagues side by side (every league's Direction on Home, To-Do and the All leagues table, the
  // owner book's trade results) reads each league on its own values. Until now those laid the two maps above, the
  // league on screen's, over every league. Priced once here from the same market maps and the same lines as the
  // league on screen (so a league reads the same number here as on its own page) and shared through ValuesContext.
  // Nothing is priced until a market map is in: Direction then reads the value on the player map, as it always has.
  const nextLines = directionOutlook.outlook?.next ?? null;
  const valuesByLeague = useMemo(
    () => (Object.keys(calcFcValues).length === 0 && Object.keys(redraftValues).length === 0
      ? NO_LEAGUE_VALUES
      : everyLeagueValues({ dynasty: calcFcValues, redraft: redraftValues, players, leagues: leagueOverviewData, next: nextLines })),
    [calcFcValues, redraftValues, players, leagueOverviewData, nextLines]
  );

  // Top 20 unrostered players by value in the selected league, on the league's own values (lib/helpers/
  // freeAgents.ts: the number the list shows beside each name). Derived here rather than set inside loadRoster so it
  // follows the player map: the saved league is restored as soon as the league list loads (on a cold start that can
  // beat the player map), and the map is re-pulled in the background every ~15 min.
  const freeAgents = useMemo<SleeperPlayer[]>(
    () => topFreeAgents(rosters, players, leagueAdjustedFcValues),
    [rosters, players, leagueAdjustedFcValues]
  );

  // The selected league's Roster Crunch list (players who have to be cut or traded), on the league's own values
  // (leagueAdjustedFcValues: the number the roster shows beside each name). The overview is re-polled every couple
  // of minutes, so the list is compared as a string and only changes when someone moves on or off it.
  const dangerEntry = selectedLeague ? leagueOverviewData[selectedLeague.league_id] : undefined;
  const dangerIdsKey = useMemo(
    () => getDangerIds(dangerEntry, user?.user_id, players, leagueAdjustedFcValues).join(","),
    [dangerEntry, user?.user_id, players, leagueAdjustedFcValues]
  );
  const selectedLeagueDangerIds = useMemo<readonly string[]>(
    () => (dangerIdsKey ? dangerIdsKey.split(",") : NO_DANGER_IDS),
    [dangerIdsKey]
  );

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

  // The rookies a draft picks from: the watch on every rookie draft the user is in, the user's board in the drafting
  // league's order, the market's pool, and (offseason) the Simulator's mock draft: app/hooks/useRookieDraftPool.ts.
  // The selected league's practice rookie draft (practice draft plan P3): kept in this browser alone.
  const rookiePracticeStore = usePracticeRookie(selectedLeague?.league_id ?? null);
  const {
    draftWatch, draftBoardProspects, draftBoardClassYear, liveDraftOrderView,
    boardRookies, myPickList, marketPool, unvaluedRookieValue,
    offseasonLines, projectedRookiesByRoster,
  } = useRookieDraftPool({
    supabaseUser, user, leagues, selectedLeague, selectedLeagueRookieDraft, rosters, allPicks, players, rookies,
    nflState, currentNflWeek, draftBoardLoads, mainTab, draftHubSection,
    pickFcValues, leagueAdjustedFcValues, winNow, rookiePracticeOn: rookiePracticeStore.session != null,
  });
  // Sleeper's projections for every regular-season week still to play, through the latest week any
  // of the user's leagues plays before its playoffs, and for the weeks their playoff rounds are
  // played in (who is back for the bracket). Loaded whenever it's the regular season, not
  // just on the Simulator tab: selectedLeagueSimulation feeds pick values, direction and Trade
  // Finder previews from every tab. Scored for the selected league below.
  const simProjectionWeeks = useMemo(() => simProjectionWeeksFor(currentNflWeek, leagues), [leagues, currentNflWeek]);
  const { weeklyProjections: rawWeeklyProjections } =
    useWeeklyProjections(nflState?.season ?? null, simProjectionWeeks);
  const selectedLeagueWeeklyProjections = useMemo(
    () => scoreWeeklyProjections(rawWeeklyProjections, selectedLeague?.scoring_settings ?? DEFAULT_SCORING),
    [rawWeeklyProjections, selectedLeague?.scoring_settings]
  );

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

  const {
    selectedLeagueSimulation,
    committedSimsByLeague,
    leagueSimCache,
    simRun,
    lastCatchUpAt,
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
    playerStats,
    leagueWeeklyMatchups,
    standings,
    users,
    leagueAdjustedFcValues,
    leagueAdjustedRedraftValues,
    projectedRookiesByRoster,
    weeklyProjections: selectedLeagueWeeklyProjections,
    currentWeekGames,
    simModel,
    offseasonLines,
    // In the league's playoffs: Sleeper's bracket, so the sim plays only the games left (useSimDataLoads loads it).
    winnersBracket: selectedLeague ? leagueWinnersBrackets[selectedLeague.league_id] ?? null : null,
    supabaseUser,
    leagues,
  });

  // The Consensus | Model pick changed on this device: once it is saved to the account, every league's saved odds are
  // run again (the server reads the pick), so the odds on Home, the Overview and the Finder's cards are on the lines
  // just picked. A run already going wins; the leagues it leaves are due on their own (simSchedule.ts "source": the
  // hourly cron and the app's catch-up), which is also how a pick made on another device gets here.
  const rerunAllSimsRef = useRef(handleRunAllSims);
  useEffect(() => { rerunAllSimsRef.current = handleRunAllSims; }, [handleRunAllSims]);
  const signedIn = !!supabaseUser;
  useEffect(() => {
    // Signed out there is no account to save the pick to and no saved odds to run.
    if (sourceChangedAt == null || !signedIn) return;
    let cancelled = false;
    void appSettingsSaved().then(() => { if (!cancelled) rerunAllSimsRef.current(); });
    return () => { cancelled = true; };
  }, [sourceChangedAt, appSettingsSaved, signedIn]);

  // What the Overview dot, To-Do and Home need loaded this week, and the league's weekly matchups for the Simulator
  // and the trade previews (kept after useSimulatorState, where these effects have always run):
  // app/hooks/useSimDataLoads.ts.
  useSimDataLoads({
    mainTab, leagueHubTab, tradeHubSection, onLeaguePage, showsSim, selectedLeague, leagues, currentNflWeek,
    projectionWeek, setProjectionWeek, projectionLoaded, setProjectionLoaded, projectionSources, loadProjections,
    loadRedraftValues, loadNflState, loadSchedule,
    leagueWeeklyMatchups, setLeagueWeeklyMatchups, setLoadingLeagueWeeklyMatchups, setLeagueWinnersBrackets,
    setLeagueLosersBrackets, losersBracketSettings: appSettings.settings,
  });

  // The selected league's Direction (the user's team, every team's rebuilt read, the league's odds) and the shared
  // pieces To-Do reads for every league: app/hooks/useSelectedLeagueDirection.ts.
  const {
    selectedLeagueDirection, selectedLeagueDirectionAdjusted, selectedLeagueDirections, selectedLeagueOdds,
    sharedOdds, directionSeason, directionClock,
  } = useSelectedLeagueDirection({
    userId: user?.user_id, leagues, selectedLeague, readyLeagueId, rosters, allPicks, players,
    nflState, currentNflWeek, modelSeason,
    pickFcValues, leagueAdjustedFcValues, leagueAdjustedRedraftValues, directionRedraftValues, directionWinNowSource,
    selectedLeagueSimulation, leagueSimCache, committedSimsByLeague, leagueMateTradeIntel, directionLanes, leavingLeagues, directionOutlook,
  });

  const selectedLeagueDynamicPickValues = useMemo(
    () => buildDynamicPickValues({
      leagueId: selectedLeague?.league_id, playoffTeams: selectedLeague?.settings?.playoff_teams,
      selectedLeagueSimulation, rosters, allPicks, pickFcValues, userCurveRounds, selectedLeagueDirections,
    }),
    [selectedLeague?.league_id, selectedLeague?.settings?.playoff_teams, selectedLeagueSimulation, allPicks, pickFcValues, userCurveRounds, rosters, selectedLeagueDirections],
  );

  // What the Lineup Coach knows about who can play this week, and every league's lineup status (the League Overview
  // dot, To-Do's lineup items): app/hooks/useLineupStatus.ts.
  const { lineupAvailability, leagueLineupStatus } = useLineupStatus({
    nflState, currentNflWeek, players, injuries, gamedayPlayers,
    lineupAvailabilityOverrides, setLineupAvailabilityOverride,
    userId: user?.user_id, leagueOverviewData, leagueOverviewLoaded,
    lineupProjectionData, lineupProjectionReady, lineupChanceAt,
    scheduleByTeam, loadingSchedule,
    selectedLeague, roster, rosterAsOf,
    winnersBrackets: leagueWinnersBrackets, losersBrackets: leagueLosersBrackets, losersBracketSettings: appSettings.settings,
  });

  // ── To-Do hub ───────────────────────────────────────────────────────────────
  // Every move the user's leagues need made in Sleeper, the money and commissioner chores, the Done marks, and what
  // the list follows (Direction, the model's jumps, the Settings switches): app/hooks/useTodoState.ts.
  const {
    modelJumps,
    tankSwapMinGain, setTankSwapMinGain, todoTankingLeagues, waiverFocusByLeague, likedYoungPlayers,
    todoItems, moneyTodoItems, todoDone, markTodoDone, undoTodoDone, todoPlayerIds,
    todoFocusPlayerId, setTodoFocusPlayerId,
  } = useTodoState({
    supabaseUser, appSettings, userId: user?.user_id, leagues, players, nflState, currentNflWeek, modelSeason,
    leagueOverviewData, leagueOverviewLoaded, leagueLineupStatus, lineupAvailability, scheduleByTeam,
    committedSimsByLeague, leagueSimCache, directionOutlook, sharedOdds, directionSeason, directionLanes, leavingLeagues,
    pickFcValues, valuesByLeague,
    leagueMgmtData, paidBook, paymentsStatus,
  });

  // The other owners in the selected league as trade partners, saved to the account once settled:
  // app/hooks/useLeagueMateProfiles.ts.
  const { selectedLeagueMateProfilesView } = useLeagueMateProfiles({
    supabaseUser, userId: user?.user_id, selectedLeague, rosters, users, allPicks, players,
    pickFcValues, directionRedraftValues, leagueAdjustedFcValues,
    leagueMateTradeIntel, selectedLeagueDirections, leagueMateProfileCache,
  });
  const activeLeagueHubGroup = useMemo(
    () => LEAGUE_HUB_GROUPS.find((group) => group.tabs.some((tab) => tab.id === leagueHubTab)) || LEAGUE_HUB_GROUPS[0],
    [leagueHubTab]
  );

  // The Live Draft Board's predictions and draft night (every draft's row, its alerts, the re-read of the selected
  // league when a pick lands): app/hooks/useDraftPredictions.ts.
  // A kept practice reads the other managers' real drafts of its class, unless this league's real draft is under way.
  const boardDraftLive = draftSettings?.league_id === selectedLeague?.league_id
    && (draftSettings?.status === "drafting" || draftSettings?.status === "paused");
  const { draftedPlayerIds, draftNight, predictedDraftPicks, draftPoolRanks, draftPredictionView, topAvailableRookies, draftOwnerSignals } = useDraftPredictions({
    supabaseUser, user, leagues, selectedLeague, rosters, allPicks, players, leagueOverviewData,
    draftPicks, draftSettings, draftBoardLoads, mainTab, draftHubSection,
    consensusCurrentYear, marketPool, myPickList, boardRookies, draftBoardProspects, draftWatch, myDraftSlotPicks,
    pickFcValues, leagueAdjustedFcValues,
    mergeDashboardAlerts, refreshDraftBoard, selectedLeagueRef, loadRosterRef,
    practiceSeason: rookiePracticeStore.session && !boardDraftLive ? rookiePracticeStore.session.state.setup.season : null,
  });
  // The practice as the Live Draft Board reads a draft: app/hooks/useRookiePractice.ts.
  const rookiePractice = useRookiePractice({
    store: rookiePracticeStore, boardOpen: mainTab === "DRAFT" && draftHubSection === "BOARD",
    userId: user?.user_id ?? null, selectedLeague, leagueReady: !!selectedLeague && readyLeagueId === selectedLeague.league_id,
    rosters, users, allPicks, players, draftSettings, selectedLeagueRookieDraft, classYear: draftBoardClassYear,
    marketPool, boardRookies, myPickList, unvaluedRookieValue, leagueAdjustedFcValues, consensusCurrentYear,
    dynamicPickValues: selectedLeagueDynamicPickValues, ownerSignals: draftOwnerSignals,
  });
  const dashboardOwnedPlayers = useMemo(() => buildOwnedPlayers(allLeagueData, players), [allLeagueData, players]);


  // Injury report: all owned players, sorted worst status first
  const injuryReportPlayers = useMemo(
    () => buildInjuryReport(allLeagueData, dashboardOwnedPlayers, players, scheduleByTeam),
    [allLeagueData, dashboardOwnedPlayers, players, scheduleByTeam],
  );

  // The league transactions feed, the alerts the app raises itself (value moves, status and depth-chart changes,
  // byes, the model's jumps, price windows, top-250 drops), and Home's Worth knowing: app/hooks/useAlertFeed.ts.
  const { leagueTransactions, loadingTransactions, refreshTransactions, visibleDashboardAlerts, worthItems, dismissWorth } = useAlertFeed({
    supabaseUser, leagues, archivedLeagueIds, players, selectedLeague, nflState, currentNflWeek, leagueOverviewData,
    dashboardAlerts, dismissedAlertIds, persistedAlertIdsRef, mergeDashboardAlerts, dismissDashboardAlert,
    dashboardOwnedPlayers, calcFcValues, modelJumps, selectedLeagueMateProfilesView,
    alertSnapshotStorageKey, historicalSnapshotRef,
  });
  // -------------------------
  // UI
  // -------------------------
// Opening a league from somewhere else in the app (an offer log, a league tile, a draft, a To-Do move) and the run
// through the leagues needing attention: app/hooks/useLeagueNavigation.ts.
const {
  onNavigateToAttempts, onNavigateToLeague, onSwitchLeague,
  onOpenLiveDraft, onOpenDraftBoard, onOpenStartupBoard, onOpenDraftTrades, onOpenAllDrafts,
  openManagement, onSeeTodoMoves, leagueStepper, backToTodo,
} = useLeagueNavigation({
  leaguesRef: leaguesRef2, loadRoster, loadTradeAttempts,
  mainTab, setMainTab, setTradeHubSection, setLeagueHubTab, setDraftHubSection, setMgmtHubTab, setMgmtOpen, setTodoView,
  todoItems, todoDone, setTodoFocusPlayerId,
  user, leagues, selectedLeague, currentNflWeek, leagueLineupStatus,
});

// To-Do Refresh: everything the list reads, past every cache (user, 11/25: "full refresh the todo
// list … it is reading old data"). First, together: Sleeper's week (/api/nfl-state?bypass=1, one
// call), Roster Overview's refresh (every league's rosters past both caches + Sleeper's player map,
// at most once a minute) and ESPN's injury report. Then, for the week that came back: this week's
// scoreboard and projections past their caches, and the selected league's own roster — its lineup
// items read `roster`, not the overview copy (that reload reads what the overview pass just cached,
// zero new calls). When the week itself moved, the To-Do effect above loads the new week's
// projections and schedule on its own.
const [refreshingTodo, setRefreshingTodo] = useState(false);
const refreshTodo = useCallback(async () => {
  setRefreshingTodo(true);
  try {
    const [state] = await Promise.all([refreshNflState(), refreshRosterOverview(), loadInjuries()]);
    const week = state ? getCurrentNflWeek(state) : currentNflWeek;
    const reloads: Promise<unknown>[] = [];
    if (week > 0) {
      reloads.push(loadSchedule(week, { bypass: true }));
      if (week === projectionWeek) {
        reloads.push(loadProjections(week, projectionSources, { fresh: true }));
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
}, [refreshNflState, refreshRosterOverview, loadInjuries, currentNflWeek, projectionWeek, loadSchedule, loadProjections, projectionSources, loadRoster]);

// Trade Finder "Update league": pull this league's rosters, traded picks, drafts and users
// straight from Sleeper past every cache (4 calls) and reload the roster from that refreshed cache,
// then re-run and save its season sim on the server. The finder's direction and trades rebuild from
// the new rosters and saved sim on their own.
const [updatingLeagueRosters, setUpdatingLeagueRosters] = useState(false);
const onRefreshDirection = useCallback(async () => {
  const league = selectedLeagueRef.current;
  if (!league) return;
  setUpdatingLeagueRosters(true);
  try {
    await refreshAllLeagueRosters([league], () => {});
    loadRedraftValues();
    void loadRoster(league);
    runSimForLeague(league.league_id);
  } catch (err) {
    log.error("Trade Finder league update failed", { err: String(err) });
    loadRoster(league);
  } finally {
    setUpdatingLeagueRosters(false);
  }
}, [loadRedraftValues, loadRoster, runSimForLeague]);
const leagueUpdating = updatingLeagueRosters
  || (!!selectedLeague && !!simRun?.running && simRun.leagueIds.includes(selectedLeague.league_id));

  // ── Grouped props for render components ──────────────────────────────────
  const draftBannerProps = { onOpenDraft: onOpenDraftBoard, onOpenStartup: onOpenStartupBoard, onOpenTrades: onOpenDraftTrades, onOpenAllDrafts };
  // Startup draft plan S8: every startup saved on its own (components/StartupAutoSave.tsx).
  const startupSaveProps = { user, leagues, leagueOverviewData, nflState };
  const providerProps = {
    appSettings,
    draftNight,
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
    rawRedraftValues: redraftValues,
    leagueAdjustedRedraftValues,
    valuesByLeague,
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
    leavingLeagues,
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
    leagueHubTab,
    leagueOverviewData,
    leagueMgmtData,
    leagueWinnersBrackets,
    todoItems,
    todoDone,
    // The bell counts what Home's Worth knowing lists (the alerts the user reads); the feed behind it has them all.
    alertCount: worthItems.length,
    players,
    setTradeHubSection,
    setLeagueHubTab,
    setDataHubTab,
    setDraftHubSection,
    openPlayer,
    playerCard: {
      id: playerCardId, onClose: closePlayerCard, onOpenProjections: openProjectionsPage,
      shares, totalLeagues, playerStances, onSetPlayerStance: setPlayerStance,
    },
    setTodoView,
    setScoutingTab,
    setMgmtHubTab,
    setSettingsTab,
    setLeagueOpen,
    openProspect: openProspectFromSearch,
    stepLeague: leagueStepper.step,
    peekLeagueStep: leagueStepper.peek,
    baseRefresh: { onRefresh: () => { void refreshRosterOverview(); }, busy: refreshingRosterOverview || loadingLeagueOverview, updatedAt: leagueOverviewUpdatedAt },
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
    nflState,
    selectedLeague,
    setSelectedLeague,
    connectLoading, connectError, connectSuccess, connectSleeper,
    visibleDashboardAlerts,
    dismissDashboardAlert,
    worthItems,
    dismissWorth,
    leagueTransactions,
    loadingTransactions,
    refreshTransactions,
    injuryReportPlayers,
    refreshInjuryReport,
    refreshingInjuryReport,
    allTradeAttempts,
    allLeagueData,
    loadLeagueOverview,
    loadingLeagueOverview,
    refreshRosterOverview,
    refreshingRosterOverview,
    onNavigateToAttempts,
    onNavigateToLeague,
    onSwitchLeague,
    todoItems,
    moneyTodoItems,
    todoDone,
    markTodoDone,
    undoTodoDone,
    todoView, setTodoView,
    todoFocusPlayerId,
    todoTankingLeagues,
    waiverFocusByLeague,
    likedYoungPlayers,
    tankSwapMinGain,
    setTankSwapMinGain,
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
    alertsFeedTab, setAlertsFeedTab,
    leagueHubTab, setLeagueHubTab,
    activeLeagueHubGroup,
    standings,
    committedSimsByLeague,
    leagueSimCache,
    simRun,
    lastCatchUpAt,
    runSimForLeague,
    loadingActivity,
    loadingLeagueWeeklyMatchups,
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
    saveSimulationToSupabase,
    handleRunAllSims,
    refreshDraftBoard,
    openPlayer,
    setCalcOpponentRosterId,
    setTradeHubSection,
    gamedayWeek,
    gamedayDashboardEntries, loadingGamedayDashboard, onRefreshGamedayDashboard, leagueWinnersBrackets,
    gamedayTab, setGamedayTab, gamedayLeagueView,
    gamedayDashboardUpdatedAt, gamedayLive,
    shares,
    totalLeagues,
    loadingAllLeagueData,
    redraftError,
    projectionData,
    scheduleByTeam,
    projectionWeek,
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
    rookiePractice,
    draftBoardProspects,
    onOpenLiveDraft,
    tradeHubSection,
    calcOpponentRosterId,
    selectedLeagueDangerIds,
    discardedTrades,
    discardFinderTrade,
    playerStances,
    setPlayerStance,
    ownerHolds,
    setOwnerHold,
    tradeHubData,
    loadingTradeHub,
    tradeHubError,
    tradeHubUserId,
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
    playerStats,
    fcTrendData,
    mgmtHubTab, setMgmtHubTab,
    mgmtOpen, setMgmtOpen,
    scoutingTab, setScoutingTab,
    settingsTab, setSettingsTab, openReportCard, settingsUid: supabaseUser?.id ?? null, leagueArchive,
    scoutingProspectRequest, onScoutingProspectTaken: clearScoutingProspectRequest, openScoutingProspect: openProspectFromSearch,
    openManagement,
    leagueMgmtData,
    paidBook, paymentsStatus, payoutRules, seasonMoney,
    saveLeagueSettings, setPaid, savePayoutRules, saveWinnings, savePayoutMark,
    leagueBylaws, saveLeagueBylaws,
    leagueSafeLinks, saveLeagueSafeLink,
    playerPageRequest,
    onPlayerPageTaken,
    leagueOpen, setLeagueOpen,
    selectedLeagueOdds,
    userAvatars,
    finderOwnerRequest,
    openFinderForOwner,
  };
  return { providerProps, authSectionProps, mainLayoutProps, hubRouterProps, draftBannerProps, startupSaveProps };
}
