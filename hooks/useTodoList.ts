"use client";
// ============================================================
// The whole To-Do list (site revamp R13: Home's Needs doing and the To-Do screen read the same one).
// useAppState builds the moves made in Sleeper (lib/helpers/actionQueue.ts) and the money and
// commissioner chores (lib/helpers/money/moneyTodo.ts); this adds what needs a screen's own reads:
//   - a player of the user's in a sell window where the team isn't pushing (Finder rework stage 28;
//     each league's Direction is read here);
//   - being on the clock in a rookie draft (draft night, stage 29);
//   - an offer another owner sent that waits on the user (R13, lib/helpers/home/offerTodo.ts).
// Sorted most urgent first (compareActionItems).
// ============================================================
import { useMemo } from "react";
import type { CachedSimRow, CommittedSimsByLeague, LeagueOverviewEntry, SleeperLeague, SleeperPlayer, SleeperUser, TradeAttempt } from "../lib/types";
import { compareActionItems, type ActionItem } from "../lib/helpers/actionQueue";
import { sellWindowActions } from "../lib/helpers/priceTiming/windowNotices";
import { draftClockActions } from "../lib/helpers/draftNight/draftNight";
import { offerActions } from "../lib/helpers/home/offerTodo";
import { useDraftNightState } from "../lib/DraftNightContext";
import { useValues } from "../lib/ValuesContext";
import { useMyLeagueDirections } from "./useLeagueDirections";
import { useAppSettingsContext } from "../lib/AppSettingsContext";
import { withoutKindsOff } from "../lib/settings/appSettings";

export interface TodoListInput {
  user: SleeperUser | null;
  leagues: SleeperLeague[];
  players: Record<string, SleeperPlayer>;
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  committedSimsByLeague: CommittedSimsByLeague;
  leagueSimCache: Record<string, Record<number, CachedSimRow>>;
  /** The moves made in Sleeper (useAppState's todoItems). */
  items: ActionItem[];
  /** Money and commissioner chores. */
  moneyItems?: ActionItem[];
  /** Every logged offer, all leagues (the offers waiting on the user come from it). */
  tradeAttempts?: readonly TradeAttempt[];
  now: number;
}

export function useTodoList({
  user, leagues, players, leagueOverviewData, committedSimsByLeague, leagueSimCache, items, moneyItems, tradeAttempts, now,
}: TodoListInput): ActionItem[] {
  const myRosterIdByLeague = useMemo(() => {
    const map: Record<string, number> = {};
    if (!user) return map;
    for (const [leagueId, entry] of Object.entries(leagueOverviewData)) {
      const mine = entry.rosters?.find((r) => r.owner_id === user.user_id || (r.co_owners ?? []).includes(user.user_id));
      if (mine) map[leagueId] = Number(mine.roster_id);
    }
    return map;
  }, [user, leagueOverviewData]);
  const { byLeague: directions } = useMyLeagueDirections({ leagueOverviewData, myRosterIdByLeague, committedSimsByLeague, leagueSimCache });
  const { rawFcValues } = useValues();
  // Read once a day is plenty: a window moves in half-month steps.
  const windowDay = Math.floor(now / 86_400_000);
  // An offer's "waiting 3 hours" moves by the hour.
  const hour = Math.floor(now / 3_600_000);
  // P4: a practice draft he is on the clock in is a To-Do item too, marked Practice (To-Do's marks stay on this device).
  const { clock: draftClock, practiceClock, watch: draftWatch } = useDraftNightState();
  const draftCheckedAt = draftWatch.check?.checkedAt ?? 0;
  // Kinds switched off on Settings (R17): `items` and `moneyItems` come without them already; the rest are dropped here.
  const kindsOff = useAppSettingsContext().settings.todoKindsOff;
  return useMemo(() => {
    if (!user) return items;
    const lanes: Record<string, string> = {};
    for (const [leagueId, d] of Object.entries(directions)) lanes[leagueId] = d.lane;
    const windows = sellWindowActions({
      leagues, leagueOverviewData, userId: user.user_id, players, lanes,
      value: (id) => rawFcValues[id] ?? players[id]?.value ?? 0, at: windowDay * 86_400_000,
    });
    const drafts = draftClockActions([...draftClock, ...practiceClock], draftCheckedAt);
    const offers = offerActions(tradeAttempts ?? [], leagues, hour * 3_600_000);
    const money = moneyItems ?? [];
    const extra = withoutKindsOff([...windows, ...drafts, ...offers, ...money], kindsOff);
    return extra.length ? [...items, ...extra].sort(compareActionItems) : items;
  }, [user, items, moneyItems, tradeAttempts, directions, leagues, leagueOverviewData, players, rawFcValues, windowDay, hour, draftClock, practiceClock, draftCheckedAt, kindsOff]);
}
