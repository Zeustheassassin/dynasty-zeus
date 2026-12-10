"use client";
import { useCallback, type RefObject } from "react";
import { getActionState, TODO_SECTION_OF, type ActionAppTab, type ActionItem } from "../../lib/helpers/actionQueue";
import type { MgmtHubTab } from "../../hooks/useManagementState";
import type { useSleeperUser } from "../../hooks/useSleeperUser";
import type { useTradeAttempts } from "../../hooks/useTradeAttempts";
import type { LeagueLineupStatus, SleeperLeague } from "../../lib/types";
import type { useHubRouting } from "./useHubRouting";
import { useLeagueStepper } from "./useLeagueStepper";
import type { useTodoDone } from "./useTodoDone";

type Routing = Pick<ReturnType<typeof useHubRouting>,
  "mainTab" | "setMainTab" | "setTradeHubSection" | "setLeagueHubTab" | "setDraftHubSection" | "setMgmtHubTab" | "setMgmtOpen" | "setTodoView">;

/**
 * Opening a league from somewhere else in the app: an offer log, a league tile, a draft, a To-Do move, and the run
 * through the leagues that need attention. Moved whole out of useAppState (follow-up F8, 2026-12-04).
 */
export function useLeagueNavigation({
  leaguesRef, loadRoster, loadTradeAttempts,
  mainTab, setMainTab, setTradeHubSection, setLeagueHubTab, setDraftHubSection, setMgmtHubTab, setMgmtOpen, setTodoView,
  todoItems, todoDone, setTodoFocusPlayerId,
  user, leagues, selectedLeague, currentNflWeek, leagueLineupStatus,
}: Routing & {
  /** The league list as of the latest render (read when a callback runs, so the callbacks stay stable). */
  leaguesRef: RefObject<SleeperLeague[]>;
  loadRoster: (league: SleeperLeague, opts?: { fresh?: boolean }) => Promise<void>;
  loadTradeAttempts: ReturnType<typeof useTradeAttempts>["loadTradeAttempts"];
  todoItems: ActionItem[];
  todoDone: ReturnType<typeof useTodoDone>["done"];
  setTodoFocusPlayerId: (playerId: string | null) => void;
  user: ReturnType<typeof useSleeperUser>["user"];
  leagues: SleeperLeague[];
  selectedLeague: SleeperLeague | null;
  currentNflWeek: number;
  leagueLineupStatus: Record<string, LeagueLineupStatus | null>;
}) {
  const onNavigateToAttempts = useCallback((leagueId: string) => {
    const league = leaguesRef.current.find((l) => l.league_id === leagueId);
    if (league) {
      loadRoster(league);
      setTradeHubSection("HISTORY");
      setMainTab("TRADE_HUB");
      loadTradeAttempts(leagueId);
    }
  }, [leaguesRef, loadRoster, loadTradeAttempts, setMainTab, setTradeHubSection]);

  const onNavigateToLeague = useCallback((leagueId: string) => {
    const league = leaguesRef.current.find((l) => l.league_id === leagueId);
    if (league) {
      loadRoster(league);
      setLeagueHubTab("LEAGUE");
      setMainTab("LEAGUES");
    }
  }, [leaguesRef, loadRoster, setLeagueHubTab, setMainTab]);

  // The Finder's All leagues board: another league becomes the selected one, the screen stays where it is.
  const onSwitchLeague = useCallback((leagueId: string) => {
    const league = leaguesRef.current.find((l) => l.league_id === leagueId);
    if (league) loadRoster(league);
  }, [leaguesRef, loadRoster]);

  // All My Drafts (Draft Hub): a draft's league becomes the selected league and its draft opens on
  // the Live Draft Board, which follows the selected league's draft.
  const onOpenLiveDraft = useCallback((leagueId: string) => {
    const league = leaguesRef.current.find((l) => l.league_id === leagueId);
    if (!league) return;
    loadRoster(league);
    setDraftHubSection("BOARD");
  }, [leaguesRef, loadRoster, setDraftHubSection]);

  // Draft night's banner: a draft's Live Draft Board, the Trade Finder in its league, or All My Drafts.
  const onOpenDraftBoard = useCallback((leagueId: string) => {
    onOpenLiveDraft(leagueId);
    setMainTab("DRAFT");
  }, [onOpenLiveDraft, setMainTab]);
  // A startup's line (startup draft plan S6): its league's Startup Board, which follows the selected league.
  const onOpenStartupBoard = useCallback((leagueId: string) => {
    const league = leaguesRef.current.find((l) => l.league_id === leagueId);
    if (!league) return;
    loadRoster(league);
    setDraftHubSection("STARTUP");
    setMainTab("DRAFT");
  }, [leaguesRef, loadRoster, setDraftHubSection, setMainTab]);
  const onOpenDraftTrades = useCallback((leagueId: string) => {
    const league = leaguesRef.current.find((l) => l.league_id === leagueId);
    if (!league) return;
    loadRoster(league);
    setTradeHubSection("FIND");
    setMainTab("TRADE_HUB");
  }, [leaguesRef, loadRoster, setTradeHubSection, setMainTab]);
  const onOpenAllDrafts = useCallback(() => {
    setDraftHubSection("ALL_DRAFTS");
    setMainTab("DRAFT");
  }, [setDraftHubSection, setMainTab]);

  // To-Do hub: "Open in app" lands on the tab the move is made from (lineup -> Starters, roster/IR ->
  // Rosters); the Injury Report's "See moves" opens the To-Do tab holding that player's most urgent move,
  // with his moves outlined.
  /** Open the Management screen on a tab, with a league opened on it. */
  const openManagement = useCallback((tab: MgmtHubTab, leagueId?: string | null) => {
    setMgmtHubTab(tab);
    setMgmtOpen(leagueId ?? null);
    setMainTab("MANAGEMENT_HUB");
  }, [setMgmtHubTab, setMgmtOpen, setMainTab]);

  const onOpenTodoLeague = useCallback((leagueId: string, tab: ActionAppTab) => {
    const league = leaguesRef.current.find((l) => l.league_id === leagueId);
    if (!league) return;
    loadRoster(league);
    setLeagueHubTab(tab);
    setMainTab("LEAGUES");
  }, [leaguesRef, loadRoster, setLeagueHubTab, setMainTab]);

  const onSeeTodoMoves = useCallback((playerId: string) => {
    // todoItems is sorted most urgent first (compareActionItems).
    const first = todoItems.find((item) =>
      item.playerIds.includes(playerId) && getActionState(item, todoDone[item.key]) !== "done");
    setTodoFocusPlayerId(playerId);
    setTodoView(first ? TODO_SECTION_OF[first.kind] : "LINEUP");
    setMainTab("TODO");
  }, [todoItems, todoDone, setTodoFocusPlayerId, setTodoView, setMainTab]);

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

  return {
    onNavigateToAttempts, onNavigateToLeague, onSwitchLeague,
    onOpenLiveDraft, onOpenDraftBoard, onOpenStartupBoard, onOpenDraftTrades, onOpenAllDrafts,
    openManagement, onSeeTodoMoves, leagueStepper, backToTodo,
  };
}
