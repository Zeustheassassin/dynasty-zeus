"use client";
// The league list the shell shows (site revamp R1): every league in the user's Sleeper order,
// each with its trade-activity grade, a crown where the user is commissioner, and how many
// things need doing there (open To-Do items, dues owed and commissioner chores, plus being on the clock in its
// rookie draft).
import { useMemo } from "react";
import type { SleeperLeague, LeagueOverviewEntry, LeagueMgmtData } from "../../lib/types";
import type { ActivityGrade } from "../../lib/helpers/owners/ownerBook";
import { getSleeperLeagueOrder } from "../../lib/helpers/leagueOrder";
import { getActionState, type ActionItem, type DoneRecord } from "../../lib/helpers/actionQueue";
import { useLeagueActivity, leagueActivityTitle } from "../../hooks/useOwnerBook";
import { useDraftNightState } from "../../lib/DraftNightContext";
import { isAwaitingRenewal } from "../../lib/leagueChain";

export interface ShellLeague {
  id: string;
  name: string;
  avatar: string | null;
  grade: ActivityGrade | null;
  gradeTitle: string;
  commissioner: boolean;
  /** Open To-Do items in the league, plus one while the user is on the clock there. */
  needsDoing: number;
  /** Its season is over and it hasn't renewed for the new one yet (January to August; lib/leagueChain.ts). */
  awaitingRenewal: boolean;
}

export function useShellLeagues({
  uid, leagues, leagueOverviewData, leagueMgmtData, todoItems, moneyTodoItems, todoDone,
}: {
  uid: string | null;
  leagues: readonly SleeperLeague[];
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  leagueMgmtData: LeagueMgmtData;
  todoItems: readonly ActionItem[];
  /** Dues owed and commissioner chores (site revamp R11). */
  moneyTodoItems?: readonly ActionItem[];
  todoDone: Record<string, DoneRecord>;
}): ShellLeague[] {
  const activity = useLeagueActivity(uid, leagueOverviewData);
  const { clock } = useDraftNightState();
  return useMemo(() => {
    const open = new Map<string, number>();
    for (const item of [...todoItems, ...(moneyTodoItems ?? [])]) {
      if (getActionState(item, todoDone[item.key]) === "done") continue;
      open.set(item.leagueId, (open.get(item.leagueId) ?? 0) + 1);
    }
    for (const night of clock) open.set(night.leagueId, (open.get(night.leagueId) ?? 0) + 1);
    const order = getSleeperLeagueOrder(leagues);
    return [...leagues]
      .sort((a, b) => (order.get(a.league_id) ?? 0) - (order.get(b.league_id) ?? 0))
      .map((l) => {
        const a = activity[l.league_id];
        return {
          id: l.league_id,
          name: l.name,
          avatar: l.avatar,
          grade: a?.grade ?? null,
          gradeTitle: leagueActivityTitle(a),
          commissioner: Boolean(leagueMgmtData[l.league_id]?.commissioner),
          needsDoing: open.get(l.league_id) ?? 0,
          awaitingRenewal: isAwaitingRenewal(l),
        };
      });
  }, [leagues, activity, leagueMgmtData, todoItems, moneyTodoItems, todoDone, clock]);
}
