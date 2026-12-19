"use client";
import React from "react";
import type { GamedayDashboardEntry, TeamGameState } from "../lib/types";
import type { ActionItem, DoneRecord, TodoSection } from "../lib/helpers/actionQueue";
import type { GamedayLeagueView } from "../lib/helpers/gameday";
import type { BracketMatch } from "../lib/helpers/money/payouts";
import type { GamedayTab } from "../lib/siteNav";
import type { TodoDoneMark } from "../app/hooks/useTodoDone";
import ErrorBoundary from "./ErrorBoundary";
import GamedayBoard from "./GamedayHub/GamedayBoard";
import GamedayLeagueTab from "./GamedayHub/GamedayLeagueTab";
import Tabs from "./ui/Tabs";
import { useNow } from "../hooks/useNow";
import ProjectionSourceToggle from "./shared/ProjectionSourceToggle";
import type { LineupProjections } from "../app/hooks/useLineupProjections";

// Gameday (site revamp R15b): the board of the user's matchups. The two older screens it replaced, the Gameday
// Dashboard and League Matchups, were kept as fallback tabs until R18 took them out (2026-12-03); their benches open
// on the board. F3 (2026-12-04) added the League tab: one league's every matchup, in the board's style.
const TABS = [
  { id: "BOARD" as const, label: "My matchups" },
  { id: "LEAGUE" as const, label: "League" },
];

interface GamedayHubProps {
  gamedayWeek: number;
  /** A game is in progress right now (drives the live indicator). */
  gamedayLive: boolean;
  openPlayer: (id: string) => void;

  /** The tab (in the address). */
  tab: GamedayTab;
  setTab: (tab: GamedayTab) => void;
  /** The selected league's every matchup, while the League tab is open. */
  leagueView: GamedayLeagueView | null;
  selectedLeagueId: string | null;
  /** Makes another league the selected one (the screen stays where it is). */
  onSwitchLeague: (leagueId: string) => void;

  /** The user's matchup in every league (useGamedayDashboard), polled while games are live. */
  gamedayDashboardEntries: GamedayDashboardEntry[];
  loadingGamedayDashboard: boolean;
  gamedayDashboardUpdatedAt: number | null;
  onRefreshGamedayDashboard: () => void;
  /** Stage 12: consensus or the model (the same toggle as the Lineup Coach). */
  lineupProjections: LineupProjections;

  scheduleByTeam: Record<string, TeamGameState>;
  /** Each league's Sleeper winners bracket once it is in its playoffs: the user's games there lead the board. */
  winnersBrackets: Readonly<Record<string, readonly BracketMatch[]>>;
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
  tab,
  setTab,
  leagueView,
  selectedLeagueId,
  onSwitchLeague,
  gamedayDashboardEntries,
  loadingGamedayDashboard,
  gamedayDashboardUpdatedAt,
  onRefreshGamedayDashboard,
  lineupProjections,
  scheduleByTeam,
  winnersBrackets,
  todoItems,
  todoDone,
  onMarkDone,
  onUndoDone,
  onOpenTodo,
  commissionerOf,
}: GamedayHubProps) {
  const now = useNow();
  // An opened board row's "Every matchup in ...": that league becomes the selected one, on the League tab.
  const openLeague = React.useCallback((leagueId: string) => {
    if (leagueId !== selectedLeagueId) onSwitchLeague(leagueId);
    setTab("LEAGUE");
  }, [selectedLeagueId, onSwitchLeague, setTab]);

  return (
    <div className="w-full px-4 py-6 sm:px-6 lg:px-8">
      <h1 className="font-display text-[36px] font-bold uppercase leading-none tracking-[.02em]">Gameday</h1>
      <Tabs label="Gameday" className="mb-5 mt-3.5" active={tab} onSelect={setTab} tabs={TABS} />
      {lineupProjections.enabled && (
        <div className="mb-5 rounded-xl border border-gray-800 bg-gray-900/60 px-3 py-2">
          <ProjectionSourceToggle lp={lineupProjections} />
        </div>
      )}
      <ErrorBoundary label="Gameday">
        {tab === "LEAGUE" ? (
          <GamedayLeagueTab
            week={gamedayWeek}
            entries={gamedayDashboardEntries}
            view={leagueView}
            selectedLeagueId={selectedLeagueId}
            onSelectLeague={onSwitchLeague}
            loading={loadingGamedayDashboard}
            updatedAt={gamedayDashboardUpdatedAt}
            live={gamedayLive}
            onRefresh={onRefreshGamedayDashboard}
            scheduleByTeam={scheduleByTeam}
            openPlayer={openPlayer}
            now={now}
          />
        ) : (
          <GamedayBoard
            week={gamedayWeek}
            entries={gamedayDashboardEntries}
            loading={loadingGamedayDashboard}
            updatedAt={gamedayDashboardUpdatedAt}
            live={gamedayLive}
            onRefresh={onRefreshGamedayDashboard}
            scheduleByTeam={scheduleByTeam}
            winnersBrackets={winnersBrackets}
            todoItems={todoItems}
            todoDone={todoDone}
            onMarkDone={onMarkDone}
            onUndoDone={onUndoDone}
            onOpenTodo={onOpenTodo}
            commissionerOf={commissionerOf}
            openPlayer={openPlayer}
            onOpenLeague={openLeague}
            now={now}
          />
        )}
      </ErrorBoundary>
    </div>
  );
}

export default React.memo(GamedayHub);
