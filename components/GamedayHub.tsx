"use client";
import Tabs from "./ui/Tabs";
import React from "react";
import type { SleeperLeague, GamedayMatchup, GamedayDashboardEntry, CommittedSimsByLeague, CachedSimRow, TeamGameState } from "../lib/types";
import type { ActionItem, DoneRecord, TodoSection } from "../lib/helpers/actionQueue";
import type { TodoDoneMark } from "../app/hooks/useTodoDone";
import type { GamedayHubTab } from "../app/hooks/useHubRouting";
import ErrorBoundary from "./ErrorBoundary";
import LeagueMatchupsTab from "./GamedayHub/LeagueMatchupsTab";
import GamedayDashboardTab from "./GamedayHub/GamedayDashboardTab";
import GamedayBoard from "./GamedayHub/GamedayBoard";
import { useNow } from "../hooks/useNow";
import ProjectionSourceToggle from "./shared/ProjectionSourceToggle";
import type { LineupProjections } from "../app/hooks/useLineupProjections";

interface GamedayHubProps {
  // League selection
  leagues: SleeperLeague[];
  loadRoster: (league: SleeperLeague) => void;

  // Sub-tab
  gamedayHubTab: GamedayHubTab;
  setGamedayHubTab: (tab: GamedayHubTab) => void;

  // League Matchups tab
  gamedayWeek: number;
  gamedayMatchupCards: GamedayMatchup[];
  loadingGamedayMatchups: boolean;
  selectedGamedayMatchup: GamedayMatchup | null;
  setSelectedGamedayMatchupId: (id: number | null) => void;
  onRefreshGamedaySnapshot: () => void;
  gamedayMatchupsUpdatedAt: number | null;
  /** A game is in progress right now (drives the live indicator). */
  gamedayLive: boolean;
  openPlayer: (id: string) => void;

  // Gameday Dashboard tab
  gamedayDashboardEntries: GamedayDashboardEntry[];
  loadingGamedayDashboard: boolean;
  gamedayDashboardUpdatedAt: number | null;
  onRefreshGamedayDashboard: () => void;
  /** League Overview's sim results — the dashboard sorts and tags by the user's playoff odds. */
  committedSimsByLeague: CommittedSimsByLeague;
  leagueSimCache: Record<string, Record<number, CachedSimRow>>;
  /** Stage 12: consensus or the model (the same toggle as the Lineup Coach). */
  lineupProjections: LineupProjections;

  // The Gameday board (site revamp R15b)
  scheduleByTeam: Record<string, TeamGameState>;
  /** The To-Do moves: the lineup kinds are the board's "Before the late games". */
  todoItems: readonly ActionItem[];
  todoDone: Record<string, DoneRecord>;
  onMarkDone: (marks: TodoDoneMark[]) => void;
  onUndoDone: (key: string) => void;
  onOpenTodo: (section: TodoSection) => void;
  commissionerOf: (leagueId: string) => boolean;
}

// Site revamp R15b: the board is Gameday; the two old screens stay reachable as a fallback through Week 17 and go in
// R18 (the user, 12/03).
const TABS: { id: GamedayHubTab; label: string }[] = [
  { id: "BOARD", label: "Gameday" },
  { id: "DASHBOARD", label: "Old dashboard" },
  { id: "MATCHUPS", label: "Old league matchups" },
];

function GamedayHub({
  leagues,
  loadRoster,
  gamedayHubTab,
  setGamedayHubTab,
  gamedayWeek,
  gamedayMatchupCards,
  loadingGamedayMatchups,
  selectedGamedayMatchup,
  setSelectedGamedayMatchupId,
  onRefreshGamedaySnapshot,
  gamedayMatchupsUpdatedAt,
  gamedayLive,
  openPlayer,
  gamedayDashboardEntries,
  loadingGamedayDashboard,
  gamedayDashboardUpdatedAt,
  onRefreshGamedayDashboard,
  committedSimsByLeague,
  leagueSimCache,
  lineupProjections,
  scheduleByTeam,
  todoItems,
  todoDone,
  onMarkDone,
  onUndoDone,
  onOpenTodo,
  commissionerOf,
}: GamedayHubProps) {
  const now = useNow();
  return (
    <div className="w-full px-4 py-6 sm:px-6 lg:px-8 space-y-5">
      {lineupProjections.enabled && (
        <div className="rounded-xl border border-gray-800 bg-gray-900/60 px-3 py-2">
          <ProjectionSourceToggle lp={lineupProjections} />
        </div>
      )}
      <Tabs label="Gameday" active={gamedayHubTab} onSelect={setGamedayHubTab} tabs={TABS.map((tab) => ({ id: tab.id, label: tab.label }))} />

      {gamedayHubTab === "BOARD" && (
        <ErrorBoundary label="Gameday">
          <GamedayBoard
            week={gamedayWeek}
            entries={gamedayDashboardEntries}
            loading={loadingGamedayDashboard}
            updatedAt={gamedayDashboardUpdatedAt}
            live={gamedayLive}
            onRefresh={onRefreshGamedayDashboard}
            scheduleByTeam={scheduleByTeam}
            todoItems={todoItems}
            todoDone={todoDone}
            onMarkDone={onMarkDone}
            onUndoDone={onUndoDone}
            onOpenTodo={onOpenTodo}
            commissionerOf={commissionerOf}
            openPlayer={openPlayer}
            onOpenLeague={(league) => {
              loadRoster(league);
              setGamedayHubTab("MATCHUPS");
            }}
            now={now}
          />
        </ErrorBoundary>
      )}

      {gamedayHubTab === "MATCHUPS" && (
        <LeagueMatchupsTab
          leagues={leagues}
          loadRoster={loadRoster}
          gamedayWeek={gamedayWeek}
          gamedayMatchupCards={gamedayMatchupCards}
          loadingGamedayMatchups={loadingGamedayMatchups}
          selectedGamedayMatchup={selectedGamedayMatchup}
          setSelectedGamedayMatchupId={setSelectedGamedayMatchupId}
          onRefreshSnapshot={onRefreshGamedaySnapshot}
          updatedAt={gamedayMatchupsUpdatedAt}
          live={gamedayLive}
          openPlayer={openPlayer}
        />
      )}

      {gamedayHubTab === "DASHBOARD" && (
        <ErrorBoundary label="Gameday Dashboard">
          <GamedayDashboardTab
            week={gamedayWeek}
            entries={gamedayDashboardEntries}
            loading={loadingGamedayDashboard}
            updatedAt={gamedayDashboardUpdatedAt}
            live={gamedayLive}
            onRefresh={onRefreshGamedayDashboard}
            committedSimsByLeague={committedSimsByLeague}
            leagueSimCache={leagueSimCache}
            onOpenLeague={(league) => {
              loadRoster(league);
              setGamedayHubTab("MATCHUPS");
            }}
          />
        </ErrorBoundary>
      )}
    </div>
  );
}

export default React.memo(GamedayHub);
