"use client";
// ============================================================
// Home (site revamp R13, built to the R0 Home board): the Dashboard and To-Do in one screen.
//   - Needs doing: the whole To-Do list (lineups, late risks, IR, offers waiting, being on the
//     clock, dues owed, commissioner chores), soonest deadline first, Done boxes synced with To-Do;
//   - Worth knowing: only the alerts the user reads (H-1): starter injuries with who moves up,
//     free agents, roster standing changes; the rest are behind the bell;
//   - Your leagues: a tile per league, in season by playoff odds, out of season by direction (H-2).
// The old Dashboard's stat strip, value movers and alerts panel retired with it (the daily value
// history keeps collecting for the market-move alerts).
// ============================================================
import { useMemo } from "react";
import type {
  CachedSimRow, CommittedSimsByLeague, LeagueMgmtData, LeagueOverviewEntry, SleeperLeague, SleeperNFLState, SleeperPlayer,
  SleeperUser, TradeAttempt,
} from "../lib/types";
import type { ActionAppTab, ActionItem, ActionKind, DoneRecord, TodoSection } from "../lib/helpers/actionQueue";
import type { TodoDoneMark } from "../app/hooks/useTodoDone";
import type { WorthItem } from "../lib/helpers/home/worthKnowing";
import { getSitePhase } from "../lib/siteNav";
import { getCurrentNflWeek } from "../lib/helpers/season";
import { useDraftNightState } from "../lib/DraftNightContext";
import { useRefreshSpot } from "../lib/RefreshSpotContext";
import { useTodoList } from "../hooks/useTodoList";
import { useNow } from "../hooks/useNow";
import NeedsDoing from "./Home/NeedsDoing";
import WorthKnowing from "./Home/WorthKnowing";
import LeagueTiles from "./Home/LeagueTiles";

export interface HomeProps {
  user: SleeperUser | null;
  leagues: SleeperLeague[];
  players: Record<string, SleeperPlayer>;
  nflState: SleeperNFLState | null;
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  leagueOverviewLoaded: boolean;
  loadingLeagueOverview: boolean;
  committedSimsByLeague: CommittedSimsByLeague;
  leagueSimCache: Record<string, Record<number, CachedSimRow>>;
  leagueMgmtData: LeagueMgmtData;
  // Needs doing (the To-Do list)
  todoItems: ActionItem[];
  moneyTodoItems: ActionItem[];
  tradeAttempts: readonly TradeAttempt[];
  todoDone: Record<string, DoneRecord>;
  onMarkDone: (marks: TodoDoneMark[]) => void;
  onUndoDone: (key: string) => void;
  onOpenTodo: (section: TodoSection) => void;
  onOpenInApp: (leagueId: string, tab: ActionAppTab, kinds?: readonly ActionKind[]) => void;
  onOpenManagement: (tab: "MY_MONEY" | "COMMISSIONER", leagueId?: string | null) => void;
  onOpenTradeHistory: (leagueId: string) => void;
  updatedAt: number | null;
  refreshing: boolean;
  onRefresh: () => void;
  // Worth knowing
  worthItems: readonly WorthItem[];
  onDismissWorth: (alertIds: string[]) => void;
  onOpenAlerts: () => void;
  onOpenPlayer: (playerId: string) => void;
  // Your leagues
  onSelectLeague: (leagueId: string) => void;
  onOpenAllLeagues: () => void;
}

export default function Home(props: HomeProps) {
  const {
    user, leagues, players, nflState, leagueOverviewData, leagueOverviewLoaded, loadingLeagueOverview,
    committedSimsByLeague, leagueSimCache, leagueMgmtData,
    todoItems, moneyTodoItems, tradeAttempts, todoDone, onMarkDone, onUndoDone, onOpenTodo, onOpenInApp, onOpenManagement,
    onOpenTradeHistory, updatedAt, refreshing, onRefresh,
    worthItems, onDismissWorth, onOpenAlerts, onOpenPlayer, onSelectLeague, onOpenAllLeagues,
  } = props;
  const now = useNow();
  const { live } = useDraftNightState();
  const phase = getSitePhase(nflState, live);
  const week = getCurrentNflWeek(nflState);

  const items = useTodoList({
    user, leagues, players, leagueOverviewData, committedSimsByLeague, leagueSimCache,
    items: todoItems, moneyItems: moneyTodoItems, tradeAttempts, now,
  });

  // The top bar's refresh re-reads what Needs doing reads (the To-Do screen's).
  useRefreshSpot(user ? {
    id: "home",
    label: "Re-read everything Needs doing reads: this NFL week, every league's rosters, injury designations and news, the game schedule and projections",
    updatedAt,
    busy: refreshing || loadingLeagueOverview,
    onRefresh,
  } : null);

  const day = new Date(now).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  const when = phase === "season" && week > 0 ? `Week ${week}` : phase === "draft" ? "Draft season" : "Offseason";
  const subline = `${when} · ${day} · ${leagues.length} league${leagues.length === 1 ? "" : "s"}`;

  const commissioner = useMemo(
    () => new Set(Object.entries(leagueMgmtData).filter(([, row]) => row?.commissioner).map(([id]) => id)),
    [leagueMgmtData]
  );

  /** A row's button for a chore done in the app: an offer opens Trade History, dues and chores Management, a player
   *  to shop the league's page (a stepping run through the Trading tab's leagues). */
  const openItem = (item: ActionItem) => {
    if (item.screen === "TRADE_HISTORY") onOpenTradeHistory(item.leagueId);
    else if (item.screen) onOpenManagement(item.screen, item.leagueId);
    else onOpenInApp(item.leagueId, item.appTab, [item.kind]);
  };

  return (
    <div className="w-full px-4 py-6 sm:px-6 lg:px-8">
      <div className="mb-6">
        <h1 className="font-display text-[36px] font-bold uppercase leading-none tracking-[.02em]">Home</h1>
        {user && <p className="mt-2 text-[14px] text-ink-3">{subline}</p>}
      </div>

      {!user ? (
        <p className="rounded-[14px] border border-line bg-card px-5 py-6 text-[14px] text-ink-3">
          Connect your Sleeper account above to see what needs doing in your leagues.
        </p>
      ) : (
        <>
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
            <NeedsDoing
              items={items}
              done={todoDone}
              now={now}
              loading={!leagueOverviewLoaded}
              commissionerOf={(id) => commissioner.has(id)}
              onMarkDone={onMarkDone}
              onUndoDone={onUndoDone}
              onOpenTodo={onOpenTodo}
              onOpen={openItem}
            />
            <WorthKnowing items={worthItems} onDismiss={onDismissWorth} onOpenAlerts={onOpenAlerts} onOpenPlayer={onOpenPlayer} />
          </div>
          <LeagueTiles
            user={user}
            leagues={leagues}
            phase={phase}
            leagueOverviewData={leagueOverviewData}
            loaded={leagueOverviewLoaded}
            committedSimsByLeague={committedSimsByLeague}
            leagueSimCache={leagueSimCache}
            leagueMgmtData={leagueMgmtData}
            onSelectLeague={onSelectLeague}
            onOpenAllLeagues={onOpenAllLeagues}
          />
        </>
      )}
    </div>
  );
}
