"use client";
import React from "react";
import type { GamedayDashboardEntry, TeamGameState } from "../lib/types";
import type { ActionItem, DoneRecord, TodoSection } from "../lib/helpers/actionQueue";
import type { TodoDoneMark } from "../app/hooks/useTodoDone";
import ErrorBoundary from "./ErrorBoundary";
import GamedayBoard from "./GamedayHub/GamedayBoard";
import { useNow } from "../hooks/useNow";
import ProjectionSourceToggle from "./shared/ProjectionSourceToggle";
import type { LineupProjections } from "../app/hooks/useLineupProjections";

// Gameday is one screen, the board (site revamp R15b). The two older screens it replaced, the Gameday Dashboard and
// League Matchups, were kept as fallback tabs until R18 took them out (2026-12-03); their benches open on the board.
interface GamedayHubProps {
  gamedayWeek: number;
  /** A game is in progress right now (drives the live indicator). */
  gamedayLive: boolean;
  openPlayer: (id: string) => void;

  /** The user's matchup in every league (useGamedayDashboard), polled while games are live. */
  gamedayDashboardEntries: GamedayDashboardEntry[];
  loadingGamedayDashboard: boolean;
  gamedayDashboardUpdatedAt: number | null;
  onRefreshGamedayDashboard: () => void;
  /** Stage 12: consensus or the model (the same toggle as the Lineup Coach). */
  lineupProjections: LineupProjections;

  scheduleByTeam: Record<string, TeamGameState>;
  /** The To-Do moves: the lineup kinds are the board's "Before the late games". */
  todoItems: readonly ActionItem[];
  todoDone: Record<string, DoneRecord>;
  onMarkDone: (marks: TodoDoneMark[]) => void;
  onUndoDone: (key: string) => void;
  onOpenTodo: (section: TodoSection) => void;
  commissionerOf: (leagueId: string) => boolean;
}

function GamedayHub({
  gamedayWeek,
  gamedayLive,
  openPlayer,
  gamedayDashboardEntries,
  loadingGamedayDashboard,
  gamedayDashboardUpdatedAt,
  onRefreshGamedayDashboard,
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
          now={now}
        />
      </ErrorBoundary>
    </div>
  );
}

export default React.memo(GamedayHub);
