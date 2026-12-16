"use client";
// The league list the shell shows (site revamp R1): every league in the user's Sleeper order,
// each with its trade-activity grade, a crown where the user is commissioner, and a gold dot
// when there is a lineup to set there (12/03, the user: "only be yellow if its a lineup change"):
// a lineup change, a starting slot to fill, or being on the clock in its rookie draft
// (DOT_KINDS). Late risks, IR moves, dues, pickups and chores don't light it; they are counted on
// the To-Do screen's tabs.
import { useEffect, useMemo, useState } from "react";
import type { SleeperLeague, LeagueOverviewEntry, LeagueMgmtData } from "../../lib/types";
import type { ActivityGrade } from "../../lib/helpers/owners/ownerBook";
import { getSleeperLeagueOrder } from "../../lib/helpers/leagueOrder";
import { dotCountsByLeague, type ActionItem, type DoneRecord } from "../../lib/helpers/actionQueue";
import { useLeagueActivity, leagueActivityTitle } from "../../hooks/useOwnerBook";
import { useDraftNightState } from "../../lib/DraftNightContext";
import { isAwaitingRenewal } from "../../lib/leagueChain";
import { useAppSettingsContext } from "../../lib/AppSettingsContext";
import { getRegularSeasonWeeks } from "../../lib/helpers/weeklyProjections";
import { myPlayoffStatus, type MyPlayoffStatus } from "../../lib/helpers/playoffBracket";
import type { BracketMatch } from "../../lib/helpers/money/payouts";

export interface ShellLeague {
  id: string;
  name: string;
  avatar: string | null;
  grade: ActivityGrade | null;
  gradeTitle: string;
  commissioner: boolean;
  /** Lineup moves still to make in the league (a change or a slot to fill), plus one while the user is on the clock
   *  there. Above 0 = the gold dot. */
  needsDoing: number;
  /** What the dot means here ("2 lineup moves to make · on the clock"). */
  needsDoingTitle: string;
  /** Its season is over and it hasn't renewed for the new one yet (January to August; lib/leagueChain.ts). */
  awaitingRenewal: boolean;
  /** The user's team in the league's playoffs (12/16), from its first playoff week to the end of Sleeper's regular
   *  season; null outside them, or while the bracket isn't in hand. */
  playoff: MyPlayoffStatus | null;
}

export function useShellLeagues({
  uid, leagues, leagueOverviewData, leagueMgmtData, todoItems, todoDone,
  sleeperUserId = null, currentNflWeek = 0, winnersBrackets,
}: {
  uid: string | null;
  leagues: readonly SleeperLeague[];
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  leagueMgmtData: LeagueMgmtData;
  todoItems: readonly ActionItem[];
  todoDone: Record<string, DoneRecord>;
  /** The user's Sleeper id: their team in each league's bracket. */
  sleeperUserId?: string | null;
  /** Sleeper's regular-season week (0 outside it): a league's playoff mark shows once this is past its regular season. */
  currentNflWeek?: number;
  winnersBrackets?: Record<string, readonly BracketMatch[]>;
}): ShellLeague[] {
  const activity = useLeagueActivity(uid, leagueOverviewData);
  // P4: a practice he is on the clock in lights the league too, after a real draft there.
  const { clock, practiceClock } = useDraftNightState();
  // "On the clock" switched off on Settings (R17) keeps the dot out for a draft too.
  const clockOff = useAppSettingsContext().settings.todoKindsOff.includes("draftClock");
  // Minute tick: a lineup move is gone once its game kicks off, so the dot goes out with it.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  return useMemo(() => {
    const lineup = dotCountsByLeague(todoItems, todoDone, now);
    // League → the kind of draft the user is on the clock in there (a startup and a rookie draft at once: the rookie one).
    const onClock = new Map<string, string>();
    if (!clockOff) for (const night of clock) if (!onClock.has(night.leagueId) || night.row.kind === "rookie") onClock.set(night.leagueId, night.row.kind);
    if (!clockOff) for (const night of practiceClock) if (!onClock.has(night.leagueId)) onClock.set(night.leagueId, `practice ${night.row.kind}`);
    const order = getSleeperLeagueOrder(leagues);
    return [...leagues]
      .sort((a, b) => (order.get(a.league_id) ?? 0) - (order.get(b.league_id) ?? 0))
      .map((l) => {
        const a = activity[l.league_id];
        const moves = lineup.get(l.league_id) ?? 0;
        const clocked = onClock.has(l.league_id);
        const parts = [
          ...(moves > 0 ? [`${moves} lineup move${moves === 1 ? "" : "s"} to make`] : []),
          ...(clocked ? [`on the clock in the ${onClock.get(l.league_id)} draft`] : []),
        ];
        const title = parts.join(" · ");
        return {
          id: l.league_id,
          name: l.name,
          avatar: l.avatar,
          grade: a?.grade ?? null,
          gradeTitle: leagueActivityTitle(a),
          commissioner: Boolean(leagueMgmtData[l.league_id]?.commissioner),
          needsDoing: moves + (clocked ? 1 : 0),
          needsDoingTitle: title ? title[0].toUpperCase() + title.slice(1) : "",
          awaitingRenewal: isAwaitingRenewal(l),
          playoff: sleeperUserId && currentNflWeek > getRegularSeasonWeeks(l) && winnersBrackets?.[l.league_id]
            ? myPlayoffStatus(winnersBrackets[l.league_id], leagueOverviewData[l.league_id]?.rosters ?? [], sleeperUserId)
            : null,
        };
      });
  }, [leagues, activity, leagueMgmtData, todoItems, todoDone, clock, practiceClock, clockOff, now, sleeperUserId, currentNflWeek, winnersBrackets, leagueOverviewData]);
}
