"use client";
import Tabs from "./ui/Tabs";
import React from "react";
import type {
  LeagueHubTab,
  SleeperLeague,
  SleeperUser,
  SleeperTradedPick,
  SleeperNFLState,
  ProjectionRow,
  CommittedSimsByLeague,
  CachedSimRow,
  LeagueOverviewEntry,
  LeagueMateView,
  SimulationTeamRow,
  SleeperPlayer,
  LeagueMgmtData,
  TeamGameState,
  LeagueLineupStatus,
  SimRunState,
  TradeAttempt,
  LeagueSafeLinks,
} from "../lib/types";
import type { PlayerStances, Stance } from "../lib/helpers/generator/stances";
import type { LineupAvailability } from "../lib/helpers/lineupAvailability";
import type { LineupProjections } from "../app/hooks/useLineupProjections";
import type { LeagueStepSession } from "../lib/helpers/actionQueue";
import { LEAGUE_HUB_GROUPS } from "../lib/leagueHubGroups";
import OverviewTab from "./LeagueHub/OverviewTab";
import RosterOverviewTab from "./LeagueHub/RosterOverviewTab";
import RosterCrunchTab from "./LeagueHub/RosterCrunchTab";
import LeaguePage, { type LeaguePageProps } from "./LeagueHub/LeaguePage";
import LeagueStepperBar from "./LeagueHub/LeagueStepperBar";
import type { SimOdds } from "../lib/helpers/direction/appDirections";
import type { MgmtHubTab, UseManagementStateReturn } from "../hooks/useManagementState";
import type { PaidBook } from "../lib/helpers/money/dues";
import ErrorBanner from "./ErrorBanner";
import type { StandingRow, AnnotatedTransaction } from "./LeagueHub/leagueHubTypes";

// ── Props ──────────────────────────────────────────────────────────────────
interface LeagueHubProps {
  // Tab state
  leagueHubTab: LeagueHubTab;
  setLeagueHubTab: (tab: LeagueHubTab) => void;
  activeLeagueHubGroup: { id: string; label: string; tabs: Array<{ id: LeagueHubTab; label: string }> };

  // League / roster state
  leagues: SleeperLeague[];
  user: SleeperUser | null;
  leagueMgmtData: LeagueMgmtData;
  standings: StandingRow[];
  setSelectedLeague: (league: SleeperLeague | null) => void;
  picks: SleeperTradedPick[];
  allPicks: SleeperTradedPick[];

  // Sim state
  committedSimsByLeague: CommittedSimsByLeague;
  leagueSimCache: Record<string, Record<number, CachedSimRow>>;
  /** The Re-run on the server going on, or the last one. */
  simRun: SimRunState | null;
  /** When the app last asked the server for the sims that are due. */
  lastCatchUpAt: number | null;
  /** Re-runs one league's sim on the server now. */
  runSimForLeague: (leagueId: string) => void;

  // Loading states
  loadingActivity: boolean;
  loadingLeagueWeeklyMatchups: boolean;

  // Activity
  activityTransactions: AnnotatedTransaction[];

  // League overview
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  loadingLeagueOverview: boolean;
  leagueOverviewLoaded: boolean;
  leagueOverviewError: string | null;
  leagueOverviewUpdatedAt: number | null;
  /** Roster Overview's Refresh — rosters past every cache + Sleeper's current player map. */
  refreshRosterOverview: () => Promise<void>;
  refreshingRosterOverview: boolean;
  leagueLineupStatus: Record<string, LeagueLineupStatus | null>;
  lineupAvailability: LineupAvailability;
  /** Stage 12: consensus or the model in the Lineup Coach (useLineupProjections). */
  lineupProjections: LineupProjections;
  /** What the Lineup Coach reads this week (the model's rows when it's on, else the consensus). */
  lineupProjectionData: ProjectionRow[];

  // Computed
  selectedLeagueMateProfilesView: LeagueMateView[];

  // Projections / season state (used by Starters tab)
  nflState: SleeperNFLState | null;
  scheduleByTeam: Record<string, TeamGameState>;

  // Additional state
  freeAgents: SleeperPlayer[];

  // Functions
  loadRoster: (league: SleeperLeague) => void;
  loadLeagueOverview: () => Promise<void>;
  loadRedraftValues: () => void;
  onSaveSim: (leagueId: string, rows: SimulationTeamRow[]) => void;
  handleRunAllSims: () => void;
  openPlayer: (id: string) => void;

  // The user's stance on players, every league (Want / Avoid / Selling / Keep): set on the roster tabs' rows and
  // on the Trade Finder's cards, read by the Finder's board.
  playerStances: PlayerStances;
  onSetPlayerStance: (playerId: string, stance: Stance | null) => void;
  /** The selected league's Roster Crunch list (players who have to be cut or traded). */
  dangerIds: readonly string[];

  // Stepping through the leagues needing attention (To-Do Stage 3) — the bar shows during a run.
  selectedLeagueId: string | null;
  stepSession: LeagueStepSession | null;
  onStepLeague: (dir: 1 | -1) => void;
  onEndStepping: () => void;
  onBackToTodo: () => void;

  // The one-league page (site revamp R5): what is open on it, and what its Owners and Format parts read.
  leagueOpen: string[] | null;
  setLeagueOpen: (open: string[] | null) => void;
  selectedLeagueOdds: SimOdds | null;
  userAvatars: Record<string, string | null>;
  allTradeAttempts: TradeAttempt[];
  /** Dues paid, payout rules and winnings (site revamp R11, hooks/useManagementState.ts). */
  paidBook: PaidBook;
  payoutRules: UseManagementStateReturn["payoutRules"];
  seasonMoney: UseManagementStateReturn["seasonMoney"];
  leagueBylaws: Record<string, string>;
  leagueSafeLinks: LeagueSafeLinks;
  openFinderForOwner: (leagueId: string, rosterId: number) => void;
  onOpenManagement?: (tab: MgmtHubTab, leagueId?: string | null) => void;
  /** For the Finder's offers inline on an owner's panel (LeaguePage → page/OwnerOffers.tsx). */
  fcTrendData?: LeaguePageProps["fcTrendData"];
  discardedTrades?: LeaguePageProps["discardedTrades"];
  ignoredOwnerIds?: LeaguePageProps["ignoredOwnerIds"];
  onMarkAttempted?: LeaguePageProps["onMarkAttempted"];
  /** Each owner's hold on one of his players, league by league (lib/helpers/generator/holds.ts). */
  ownerHolds?: LeaguePageProps["ownerHolds"];
  onSetOwnerHold?: LeaguePageProps["onSetOwnerHold"];
}

// ── Component ──────────────────────────────────────────────────────────────
function LeagueHub({
  leagueHubTab, setLeagueHubTab, activeLeagueHubGroup,
  leagues, user, leagueMgmtData, standings, setSelectedLeague,
  picks, allPicks,
  committedSimsByLeague, leagueSimCache, simRun, lastCatchUpAt, runSimForLeague,
  loadingActivity, loadingLeagueWeeklyMatchups,
  activityTransactions,
  leagueOverviewData, loadingLeagueOverview, leagueOverviewLoaded, leagueOverviewError,
  leagueOverviewUpdatedAt, refreshRosterOverview, refreshingRosterOverview,
  leagueLineupStatus,
  lineupAvailability,
  lineupProjections,
  lineupProjectionData,
  selectedLeagueMateProfilesView,
  nflState, scheduleByTeam,
  freeAgents,
  loadRoster, loadLeagueOverview, loadRedraftValues,
  onSaveSim, handleRunAllSims,
  openPlayer,
  playerStances, onSetPlayerStance, dangerIds,
  selectedLeagueId, stepSession, onStepLeague, onEndStepping, onBackToTodo,
  leagueOpen, setLeagueOpen, selectedLeagueOdds, userAvatars, allTradeAttempts, paidBook, payoutRules, seasonMoney, leagueBylaws,
  leagueSafeLinks, openFinderForOwner, onOpenManagement,
  fcTrendData, discardedTrades, ignoredOwnerIds, onMarkAttempted, ownerHolds, onSetOwnerHold,
}: LeagueHubProps) {
  const onePage = leagueHubTab === "LEAGUE";

  return (
    <div className="w-full px-4 py-6 sm:px-6 lg:px-8">
      <>
        {stepSession && (
          <LeagueStepperBar
            session={stepSession}
            leagues={leagues}
            selectedLeagueId={selectedLeagueId}
            onStep={onStepLeague}
            onBackToTodo={onBackToTodo}
            onClose={onEndStepping}
          />
        )}
        {leagueOverviewError && (
          <div className="mb-4">
            <ErrorBanner message={leagueOverviewError} onRetry={loadLeagueOverview} />
          </div>
        )}
        {/* The one-league page has no tab row: it opens downward. The views of every league ("All leagues" in
            the sidebar) keep one, in the one tab style (site revamp R2). */}
        {!onePage && (
          <div className="mb-6">
            <Tabs
              label="Every league"
              active={leagueHubTab}
              onSelect={setLeagueHubTab}
              tabs={(LEAGUE_HUB_GROUPS.find((g) => g.id === "ALL") ?? activeLeagueHubGroup).tabs}
            />
          </div>
        )}

        {onePage && (
          <LeaguePage
            leagues={leagues}
            user={user}
            standings={standings}
            picks={picks}
            allPicks={allPicks}
            freeAgents={freeAgents}
            nflState={nflState}
            scheduleByTeam={scheduleByTeam}
            lineupAvailability={lineupAvailability}
            lineupProjections={lineupProjections}
            lineupProjectionData={lineupProjectionData}
            leagueLineupStatus={leagueLineupStatus}
            loadingLeagueWeeklyMatchups={loadingLeagueWeeklyMatchups}
            onSaveSim={onSaveSim}
            activityTransactions={activityTransactions}
            loadingActivity={loadingActivity}
            leagueOverviewData={leagueOverviewData}
            selectedLeagueMateProfilesView={selectedLeagueMateProfilesView}
            allTradeAttempts={allTradeAttempts}
            leagueMgmtData={leagueMgmtData}
            paidBook={paidBook}
            payoutRules={payoutRules}
            seasonMoney={seasonMoney}
            leagueBylaws={leagueBylaws}
            leagueSafeLinks={leagueSafeLinks}
            selectedLeagueOdds={selectedLeagueOdds}
            simRun={simRun}
            runSimForLeague={runSimForLeague}
            userAvatars={userAvatars}
            playerStances={playerStances}
            onSetPlayerStance={onSetPlayerStance}
            dangerIds={dangerIds}
            loadRoster={loadRoster}
            setSelectedLeague={setSelectedLeague}
            leagueOpen={leagueOpen}
            setLeagueOpen={setLeagueOpen}
            openFinderForOwner={openFinderForOwner}
            onOpenManagement={onOpenManagement}
            fcTrendData={fcTrendData}
            discardedTrades={discardedTrades}
            ignoredOwnerIds={ignoredOwnerIds}
            onMarkAttempted={onMarkAttempted}
            ownerHolds={ownerHolds}
            onSetOwnerHold={onSetOwnerHold}
          />
        )}

        {leagueHubTab === "OVERVIEW" && (
          <OverviewTab
            leagues={leagues}
            updatedAt={leagueOverviewUpdatedAt}
            user={user}
            leagueMgmtData={leagueMgmtData}
            leagueOverviewData={leagueOverviewData}
            loadingLeagueOverview={loadingLeagueOverview}
            leagueOverviewLoaded={leagueOverviewLoaded}
            leagueLineupStatus={leagueLineupStatus}
            committedSimsByLeague={committedSimsByLeague}
            leagueSimCache={leagueSimCache}
            simRun={simRun}
            lastCatchUpAt={lastCatchUpAt}
            nflState={nflState}
            loadRoster={loadRoster}
            setLeagueHubTab={setLeagueHubTab}
            loadLeagueOverview={loadLeagueOverview}
            loadRedraftValues={loadRedraftValues}
            handleRunAllSims={handleRunAllSims}
          />
        )}

        {leagueHubTab === "ROSTER_OVERVIEW" && (
          <RosterOverviewTab
            leagues={leagues}
            user={user}
            leagueOverviewData={leagueOverviewData}
            loadingLeagueOverview={loadingLeagueOverview}
            leagueOverviewLoaded={leagueOverviewLoaded}
            leagueOverviewUpdatedAt={leagueOverviewUpdatedAt}
            loadLeagueOverview={loadLeagueOverview}
            onRefresh={refreshRosterOverview}
            refreshing={refreshingRosterOverview}
            loadRoster={loadRoster}
            setLeagueHubTab={setLeagueHubTab}
            openPlayer={openPlayer}
            scheduleByTeam={scheduleByTeam}
          />
        )}

        {leagueHubTab === "ROSTER_CRUNCH" && (
          <RosterCrunchTab
            leagues={leagues}
            user={user}
            leagueOverviewData={leagueOverviewData}
            loadingLeagueOverview={loadingLeagueOverview}
            leagueOverviewLoaded={leagueOverviewLoaded}
            loadLeagueOverview={loadLeagueOverview}
            updatedAt={leagueOverviewUpdatedAt}
            onRefresh={refreshRosterOverview}
            refreshing={refreshingRosterOverview}
            loadRoster={loadRoster}
            setLeagueHubTab={setLeagueHubTab}
            openPlayer={openPlayer}
          />
        )}

      </>
    </div>
  );
}

export default React.memo(LeagueHub);
