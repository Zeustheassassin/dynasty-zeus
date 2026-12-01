"use client";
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
  AssetDisposition,
  LeagueAssetDispositions,
  LeagueExpiringBlocks,
  LeagueMgmtData,
  TeamGameState,
  LeagueLineupStatus,
  SimRunProgress,
} from "../lib/types";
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
import { Card } from "./ui/Card";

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
  personalOrdering: string[];
  loadingCalcValues: boolean;

  // Functions
  loadRoster: (league: SleeperLeague) => void;
  loadLeagueOverview: () => Promise<void>;
  loadRedraftValues: () => void;
  saveLeagueNote: (leagueId: string, text: string) => void;
  onSaveSim: (leagueId: string, rows: SimulationTeamRow[]) => void;
  handleRunAllSims: () => void;
  setPlayerProfileId: (id: string | null) => void;

  // Manual player/pick dispositions (Core/Pricey/Shopping/Offload for my own
  // roster, Not Willing/Open to Sell for opponent rosters)
  leaguePlayerTags: LeagueAssetDispositions;
  onSetAssetDisposition: (leagueId: string, assetId: string, disposition: AssetDisposition | null) => void;
  // Personal, time-boxed "No Interest" block on an opposing player (separate from the
  // opponent's own SELL_NO/SELL_OK willingness tag above)
  noInterestPlayers: LeagueExpiringBlocks;
  onSetNoInterest: (leagueId: string, playerId: string, days: number | null) => void;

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
  freeAgents, personalOrdering, loadingCalcValues,
  loadRoster, loadLeagueOverview, loadRedraftValues,
  saveLeagueNote, onSaveSim, handleRunAllSims,
  setPlayerProfileId,
  leaguePlayerTags, onSetAssetDisposition,
  noInterestPlayers, onSetNoInterest,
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
    <div className={`mx-auto px-4 py-6 ${leagueHubTab === "ROSTERS" || leagueHubTab === "OPP_ROSTERS" || leagueHubTab === "ROSTER_TOOLS" ? "max-w-7xl" : leagueHubTab === "OVERVIEW" || leagueHubTab === "ROSTER_CRUNCH" ? "max-w-none" : "max-w-5xl"}`}>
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
        {/* Sub-tab nav */}
        <Card className="mb-6">
          <div className="flex flex-wrap justify-center gap-2">
            {LEAGUE_HUB_GROUPS.map((group) => {
              const isActive = activeLeagueHubGroup.id === group.id;
              return (
                <button
                  key={group.id}
                  onClick={() => setLeagueHubTab(group.tabs[0].id)}
                  className={`rounded-full px-4 py-2 text-sm font-semibold transition ${
                    isActive
                      ? "bg-blue-600 text-white"
                      : "bg-slate-800 text-slate-400 hover:text-white"
                  }`}
                >
                  {group.label}
                </button>
              );
            })}
          </div>
          {activeLeagueHubGroup.tabs.length > 1 && (
            <div className="mt-3 flex flex-wrap justify-center gap-1.5">
              {activeLeagueHubGroup.tabs.map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setLeagueHubTab(tab.id)}
                  className={`rounded-full px-3 py-1 text-xs font-semibold transition border ${
                    leagueHubTab === tab.id
                      ? "bg-blue-700/50 text-blue-200 border-blue-600"
                      : "bg-slate-800 text-slate-500 border-transparent hover:text-slate-300"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
        </Card>

        {leagueHubTab === "OVERVIEW" && (
          <OverviewTab
            leagues={leagues}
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
            personalOrdering={personalOrdering}
            setSelectedLeague={setSelectedLeague}
            loadRoster={loadRoster}
            leaguePlayerTags={leaguePlayerTags}
            onSetAssetDisposition={onSetAssetDisposition}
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
            personalOrdering={personalOrdering}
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
            leaguePlayerTags={leaguePlayerTags}
            onSetAssetDisposition={onSetAssetDisposition}
            noInterestPlayers={noInterestPlayers}
            onSetNoInterest={onSetNoInterest}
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
