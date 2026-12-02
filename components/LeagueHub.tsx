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
  SimRunProgress,
} from "../lib/types";
import type { PlayerStances, Stance } from "../lib/helpers/generator/stances";
import type { LineupAvailability } from "../lib/helpers/lineupAvailability";
import type { LineupProjections } from "../app/hooks/useLineupProjections";
import type { LeagueStepSession } from "../lib/helpers/actionQueue";
import type { SimRunWait } from "../lib/helpers/simRunReadiness";
import { LEAGUE_HUB_GROUPS } from "../lib/leagueHubGroups";
import { useLeagueTabState } from "./LeagueHub/hooks/useLeagueTabState";
import StandingsTab from "./league/StandingsTab";
import OverviewTab from "./LeagueHub/OverviewTab";
import SimulatorTab from "./LeagueHub/SimulatorTab";
import RostersTab from "./LeagueHub/RostersTab";
import RosterOverviewTab from "./LeagueHub/RosterOverviewTab";
import RosterCrunchTab from "./LeagueHub/RosterCrunchTab";
import OppRostersTab from "./LeagueHub/OppRostersTab";
import StartersTab from "./LeagueHub/StartersTab";
import RosterToolsTab from "./LeagueHub/RosterToolsTab";
import NotesTab from "./LeagueHub/NotesTab";
import RecapTab from "./LeagueHub/RecapTab";
import PowerRankingsTab from "./LeagueHub/PowerRankingsTab";
import ActivityTab from "./LeagueHub/ActivityTab";
import LeagueStepperBar from "./LeagueHub/LeagueStepperBar";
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
  simQueue: string[];
  simProgress: SimRunProgress | null;
  simRunWait: SimRunWait | null;

  // Loading states
  loadingActivity: boolean;
  loadingLeagueWeeklyMatchups: boolean;

  // Notes / activity
  leagueNotes: Record<string, string>;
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

  // Cross-hub shared state (stays in page.tsx)
  ignoredOwnerIds: string[];
  toggleIgnoredOwner: (ownerId: string) => void;

  // Projections / season state (used by Starters tab)
  nflState: SleeperNFLState | null;
  scheduleByTeam: Record<string, TeamGameState>;

  // Additional state
  freeAgents: SleeperPlayer[];
  loadingCalcValues: boolean;

  // Functions
  loadRoster: (league: SleeperLeague) => void;
  loadLeagueOverview: () => Promise<void>;
  loadRedraftValues: () => void;
  saveLeagueNote: (leagueId: string, text: string) => void;
  onSaveSim: (leagueId: string, rows: SimulationTeamRow[]) => void;
  handleRunAllSims: () => void;
  setPlayerProfileId: (id: string | null) => void;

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
}

// ── Component ──────────────────────────────────────────────────────────────
function LeagueHub({
  leagueHubTab, setLeagueHubTab, activeLeagueHubGroup,
  leagues, user, leagueMgmtData, standings, setSelectedLeague,
  picks, allPicks,
  committedSimsByLeague, leagueSimCache, simQueue, simProgress, simRunWait,
  loadingActivity, loadingLeagueWeeklyMatchups,
  leagueNotes, activityTransactions,
  leagueOverviewData, loadingLeagueOverview, leagueOverviewLoaded, leagueOverviewError,
  leagueOverviewUpdatedAt, refreshRosterOverview, refreshingRosterOverview,
  leagueLineupStatus,
  lineupAvailability,
  lineupProjections,
  lineupProjectionData,
  selectedLeagueMateProfilesView,
  ignoredOwnerIds, toggleIgnoredOwner,
  nflState, scheduleByTeam,
  freeAgents, loadingCalcValues,
  loadRoster, loadLeagueOverview, loadRedraftValues,
  saveLeagueNote, onSaveSim, handleRunAllSims,
  setPlayerProfileId,
  playerStances, onSetPlayerStance, dangerIds,
  selectedLeagueId, stepSession, onStepLeague, onEndStepping, onBackToTodo,
}: LeagueHubProps) {
  const {
    leagueSearch, setLeagueSearch,
    oppRosterOwnerId, setOppRosterOwnerId,
    prSortKey, setPrSortKey,
    prSortAsc, setPrSortAsc,
    prPopup, setPrPopup,
    prMode, setPrMode,
  } = useLeagueTabState();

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
        {/* Sub-tabs: the one tab style (site revamp R2); a group with more than one screen
            shows them in a second, smaller row. */}
        <div className="mb-6">
          <Tabs
            label="League groups"
            active={activeLeagueHubGroup.id}
            onSelect={(id) => {
              const group = LEAGUE_HUB_GROUPS.find((g) => g.id === id);
              if (group) setLeagueHubTab(group.tabs[0].id);
            }}
            tabs={LEAGUE_HUB_GROUPS.map((group) => ({ id: group.id, label: group.label }))}
          />
          {activeLeagueHubGroup.tabs.length > 1 && (
            <Tabs
              small
              label={activeLeagueHubGroup.label}
              active={leagueHubTab}
              onSelect={setLeagueHubTab}
              tabs={activeLeagueHubGroup.tabs}
            />
          )}
        </div>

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
            simQueue={simQueue}
            simProgress={simProgress}
            simRunWait={simRunWait}
            loadRoster={loadRoster}
            setLeagueHubTab={setLeagueHubTab}
            loadLeagueOverview={loadLeagueOverview}
            loadRedraftValues={loadRedraftValues}
            handleRunAllSims={handleRunAllSims}
          />
        )}

        {leagueHubTab === "SIMULATOR" && (
          <SimulatorTab
            user={user}
            loadingLeagueWeeklyMatchups={loadingLeagueWeeklyMatchups}
            onSaveSim={onSaveSim}
            lineupProjections={lineupProjections}
          />
        )}

        {leagueHubTab === "ROSTERS" && (
          <RostersTab
            leagues={leagues}
            user={user}
            picks={picks}
            leagueSearch={leagueSearch}
            setLeagueSearch={setLeagueSearch}
            freeAgents={freeAgents}
            setSelectedLeague={setSelectedLeague}
            loadRoster={loadRoster}
            playerStances={playerStances}
            onSetPlayerStance={onSetPlayerStance}
            dangerIds={dangerIds}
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
            setPlayerProfileId={setPlayerProfileId}
          />
        )}

        {leagueHubTab === "OPP_ROSTERS" && (
          <OppRostersTab
            user={user}
            allPicks={allPicks}
            oppRosterOwnerId={oppRosterOwnerId}
            setOppRosterOwnerId={setOppRosterOwnerId}
            playerStances={playerStances}
            onSetPlayerStance={onSetPlayerStance}
          />
        )}

        {leagueHubTab === "STANDINGS" && (
          <StandingsTab
            standings={standings}
            selectedLeagueMateProfilesView={selectedLeagueMateProfilesView}
          />
        )}

        {leagueHubTab === "RECAP" && (
          <RecapTab
            standings={standings}
            activityTransactions={activityTransactions}
          />
        )}

        {leagueHubTab === "STARTERS" && (
          <StartersTab
            projectionData={lineupProjectionData}
            nflState={nflState}
            scheduleByTeam={scheduleByTeam}
            availability={lineupAvailability}
            lineupProjections={lineupProjections}
          />
        )}

        {leagueHubTab === "ROSTER_TOOLS" && (
          <RosterToolsTab allPicks={allPicks} />
        )}

        {leagueHubTab === "NOTES" && (
          <NotesTab
            leagues={leagues}
            leagueNotes={leagueNotes}
            saveLeagueNote={saveLeagueNote}
            setSelectedLeague={setSelectedLeague}
          />
        )}

        {leagueHubTab === "POWER_RANKINGS" && (
          <PowerRankingsTab
            nflState={nflState}
            user={user}
            allPicks={allPicks}
            loadingCalcValues={loadingCalcValues}
            prSortKey={prSortKey}
            setPrSortKey={setPrSortKey}
            prSortAsc={prSortAsc}
            setPrSortAsc={setPrSortAsc}
            prPopup={prPopup}
            setPrPopup={setPrPopup}
            prMode={prMode}
            setPrMode={setPrMode}
            ignoredOwnerIds={ignoredOwnerIds}
            toggleIgnoredOwner={toggleIgnoredOwner}
            setPlayerProfileId={setPlayerProfileId}
          />
        )}

        {leagueHubTab === "ACTIVITY" && (
          <ActivityTab
            activityTransactions={activityTransactions}
            loadingActivity={loadingActivity}
            setPlayerProfileId={setPlayerProfileId}
          />
        )}
      </>
    </div>
  );
}

export default React.memo(LeagueHub);
