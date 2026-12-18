"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { lineupWeekKey, type LineupAvailability } from "../../lib/helpers";
import { buildActionQueue, getActionState, type ActionItem } from "../../lib/helpers/actionQueue";
import { getMyPlayoffOddsByLeague } from "../../lib/helpers/gameday";
import { moneyActions } from "../../lib/helpers/money/moneyTodo";
import { waiverFocusOf, type WaiverFocus } from "../../lib/helpers/waiverWatch";
import type { TeamDirection } from "../../lib/helpers/direction/teamDirection";
import type { LeagueValues } from "../../lib/helpers/scoringValue";
import { withLosersBracketRenewed, withTodoTanking, withoutKindsOff } from "../../lib/settings/appSettings";
import { getPaymentYears } from "../../lib/constants";
import type { UseAppSettings } from "../../hooks/useAppSettings";
import { myDirectionsByLeague, type useDirectionOutlook, type useSharedOdds } from "../../hooks/useLeagueDirections";
import type { useLeagueOverview } from "../../hooks/useLeagueOverview";
import { useLikedYoungPlayers } from "../../hooks/useLikedYoungPlayers";
import type { useManagementState } from "../../hooks/useManagementState";
import { useModelJumps } from "../../hooks/useModelJumps";
import { useLineupWeeks } from "../../hooks/useOwnerBook";
import type { LeagueLineupStatus, SleeperLeague, SleeperPlayer, TeamGameState } from "../../lib/types";
import type { useAuthState } from "./useAuthState";
import type { useNflState } from "./useNflState";
import type { usePlayerAnnotations } from "./usePlayerAnnotations";
import type { useSimulatorState } from "./useSimulatorState";
import { useTodoDone } from "./useTodoDone";

type Sims = ReturnType<typeof useSimulatorState>;

/** The tanking set is saved to the account once it has held this long (a read still filling in isn't saved). */
const TANKING_SAVE_DELAY_MS = 5_000;
type Mgmt = ReturnType<typeof useManagementState>;

/**
 * The To-Do list: every move the user's leagues need made in Sleeper, the money and commissioner chores, the Done
 * marks, and what the list follows (each team's Direction, the model's jumps, the Settings page's switches).
 * Moved whole out of useAppState (follow-up F8, 2026-12-04).
 */
export function useTodoState({
  supabaseUser, appSettings, userId, leagues, players, nflState, currentNflWeek, modelSeason,
  leagueOverviewData, leagueOverviewLoaded, leagueLineupStatus, lineupAvailability, scheduleByTeam,
  committedSimsByLeague, leagueSimCache, directionOutlook, sharedOdds, directionSeason, directionLanes, leavingLeagues,
  pickFcValues, valuesByLeague,
  leagueMgmtData, paidBook, paymentsStatus,
}: {
  supabaseUser: ReturnType<typeof useAuthState>["supabaseUser"];
  /** The account's settings (useAppState reads them once: the Consensus | Model pick is in them too). */
  appSettings: UseAppSettings;
  /** The Sleeper user id (the memos follow the id, not the user object). */
  userId: string | undefined;
  leagues: SleeperLeague[];
  players: Record<string, SleeperPlayer>;
  nflState: ReturnType<typeof useNflState>["nflState"];
  currentNflWeek: number;
  modelSeason: number;
  leagueOverviewData: ReturnType<typeof useLeagueOverview>["leagueOverviewData"];
  leagueOverviewLoaded: boolean;
  leagueLineupStatus: Record<string, LeagueLineupStatus | null>;
  lineupAvailability: LineupAvailability;
  scheduleByTeam: Record<string, TeamGameState>;
  committedSimsByLeague: Sims["committedSimsByLeague"];
  leagueSimCache: Sims["leagueSimCache"];
  directionOutlook: ReturnType<typeof useDirectionOutlook>;
  sharedOdds: ReturnType<typeof useSharedOdds>;
  directionSeason: number;
  directionLanes: ReturnType<typeof usePlayerAnnotations>["directionLanes"];
  leavingLeagues: ReadonlySet<string>;
  pickFcValues: Record<string, number>;
  /** Every league's own values (useAppState's valuesByLeague): each league's Direction is read on its own. */
  valuesByLeague: Readonly<Record<string, LeagueValues>>;
  leagueMgmtData: Mgmt["leagueMgmtData"];
  paidBook: Mgmt["paidBook"];
  paymentsStatus: Mgmt["paymentsStatus"];
}) {
  // ── To-Do hub ───────────────────────────────────────────────────────────────
  // Every move the user's leagues need made in Sleeper (lib/helpers/actionQueue.ts): lineup items
  // straight off leagueLineupStatus above, roster/IR items off the same overview rosters Roster
  // Overview counts, IR eligibility from Sleeper's raw player map. No Sleeper calls of its own.
  // Stage 17 (prediction model): the model's jumps this week (useModelJumps, in season) add a pickup
  // item per league (the best free agent it sees breaking out) and the Alert Hub's model-jump alerts.
  const modelJumps = useModelJumps(modelSeason, currentNflWeek > 0);
  const myPlayoffOdds = useMemo(
    () => (userId ? getMyPlayoffOddsByLeague(leagueOverviewData, userId, committedSimsByLeague, leagueSimCache) : {}),
    [userId, leagueOverviewData, committedSimsByLeague, leagueSimCache]
  );
  // To-Do follows Direction (site revamp R15a): the leagues where the user's team is tanking (its Direction's `tank`,
  // the user's own lane call included) keep only the swaps for a starter who won't play, worth the user's setting or
  // more. Read the way Home and To-Do read every league's Direction (myDirectionsByLeague); while the reads load, no
  // league counts as tanking, so nothing is held back.
  // The points live with the other settings since R17 (saved to the account; To-Do's select and the Settings page
  // both change them).
  const { updateSettings } = appSettings;
  const tankSwapMinGain = appSettings.settings.tankSwapMinGain;
  const todoKindsOff = appSettings.settings.todoKindsOff;
  const setTankSwapMinGain = useCallback((points: number) => updateSettings((prev) => ({ ...prev, tankSwapMinGain: points })), [updateSettings]);
  const todoDirections = useMemo((): Record<string, TeamDirection> => {
    if (!userId || !directionOutlook.ready || !sharedOdds) return {};
    const myRosterIdByLeague: Record<string, number> = {};
    for (const [leagueId, entry] of Object.entries(leagueOverviewData)) {
      const mine = entry.rosters?.find((r) => r.owner_id === userId || (r.co_owners ?? []).includes(userId));
      if (mine) myRosterIdByLeague[leagueId] = Number(mine.roster_id);
    }
    return myDirectionsByLeague({
      leagueOverviewData, myRosterIdByLeague, committedSimsByLeague, leagueSimCache, shared: sharedOdds,
      outlook: directionOutlook.outlook, week: currentNflWeek, season: directionSeason, players,
      pickFcValues, valuesByLeague, directionLanes, leavingLeagues,
    });
  }, [userId, directionOutlook, sharedOdds, leagueOverviewData, committedSimsByLeague, leagueSimCache, currentNflWeek, directionSeason, players,
    pickFcValues, valuesByLeague, directionLanes, leavingLeagues]);
  const todoTankingLeagues = useMemo(
    () => new Set(Object.entries(todoDirections).filter(([, d]) => d.tank).map(([leagueId]) => leagueId)),
    [todoDirections]
  );
  // The tanking leagues, remembered on the account (stage W9 of the 2026-12-12 competitor sweep): the server's Sunday
  // lineup-holes push leaves out the leagues the To-Do leaves out, from this read rather than a Direction of its own.
  // Saved only once every league's Direction is in (each league priced on its own values, the account's settings
  // row read, so a device copy can't go over it), only when the set changed, and after it has held a few seconds.
  const directionsIn = Object.keys(todoDirections).length > 0 && Object.keys(valuesByLeague).length > 0;
  const tankingKey = directionsIn ? [...todoTankingLeagues].sort().join(",") : null;
  const settingsFromAccount = appSettings.saveState === "account";
  const heldTankingKey = appSettings.settings.todoTanking?.leagues.join(",") ?? null;
  useEffect(() => {
    if (tankingKey == null || !settingsFromAccount || tankingKey === heldTankingKey) return;
    const timer = setTimeout(() => {
      updateSettings((prev) => withTodoTanking(prev, tankingKey ? tankingKey.split(",") : []));
    }, TANKING_SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [tankingKey, heldTankingKey, settingsFromAccount, updateSettings]);
  // A league whose losers bracket counts (Settings) keeps that across a renewal: Sleeper gives the new season a new
  // league id, so the entry moves on to it once the account's settings are read.
  const losersBracketRenewedKey = useMemo(() => {
    const listed = appSettings.settings.losersBracketLeagues;
    return leagues.filter((l) => l.previous_league_id && listed.includes(String(l.previous_league_id))).map((l) => l.league_id).sort().join(",");
  }, [leagues, appSettings.settings.losersBracketLeagues]);
  useEffect(() => {
    if (!losersBracketRenewedKey || !settingsFromAccount) return;
    updateSettings((prev) => withLosersBracketRenewed(prev, leagues));
  }, [losersBracketRenewedKey, settingsFromAccount, updateSettings, leagues]);
  // Waivers by Direction (site revamp R15b): a team pushing looks for points now, one building, selling or tanking for
  // young players only, one retooling for both (waiverFocusOf). Waiver Watch and the To-Do pickup read it.
  const waiverFocusByLeague = useMemo(() => {
    const out: Record<string, WaiverFocus> = {};
    for (const [leagueId, d] of Object.entries(todoDirections)) out[leagueId] = waiverFocusOf(d);
    return out;
  }, [todoDirections]);
  // The young players the user's scouting grade likes, held off every "your lowest" through their second season.
  const likedYoungPlayers = useLikedYoungPlayers(supabaseUser?.id ?? null, players, directionSeason);
  const todoItems = useMemo((): ActionItem[] => {
    if (!userId || !leagueOverviewLoaded) return [];
    // Kinds switched off on Settings (R17) are gone everywhere the list is read: To-Do, Home, the dot, the stepper.
    return withoutKindsOff(buildActionQueue({
      leagues,
      leagueOverviewData,
      lineupStatus: leagueLineupStatus,
      userId: userId,
      players,
      lineupPlayers: lineupAvailability.players,
      scheduleByTeam,
      pickups: modelJumps.data ? { jumps: modelJumps.data.byId, playoffOdds: myPlayoffOdds } : null,
      tanking: todoTankingLeagues,
      tankSwapMinGain,
      waiverFocus: waiverFocusByLeague,
      keepIds: likedYoungPlayers,
    }), todoKindsOff);
  }, [userId, leagueOverviewLoaded, leagues, leagueOverviewData, leagueLineupStatus, players, lineupAvailability.players, scheduleByTeam, modelJumps.data, myPlayoffOdds, todoTankingLeagues, tankSwapMinGain, waiverFocusByLeague, likedYoungPlayers, todoKindsOff]);
  // Money and commissioner chores (site revamp R11, lib/helpers/money/moneyTodo.ts): the user's own dues owed, and in
  // a league the user runs the owners who owe and the owners who left a starter out last week. Shown on To-Do and
  // their own To-Do tabs; they never light the sidebar's dot (DOT_KINDS, 12/03) and aren't part of the stepping bar
  // (nothing about them is done on the league page).
  const moneyLineupWeeks = useLineupWeeks(supabaseUser?.id);
  const moneyTodoItems = useMemo((): ActionItem[] => {
    if (!userId || !leagueOverviewLoaded || paymentsStatus === "loading") return [];
    return withoutKindsOff(moneyActions({
      leagues, leagueOverviewData, mgmt: leagueMgmtData, paid: paidBook, window: getPaymentYears(),
      myUserId: userId, lineupWeeks: moneyLineupWeeks, nflWeek: currentNflWeek,
    }), todoKindsOff);
  }, [userId, leagueOverviewLoaded, paymentsStatus, leagues, leagueOverviewData, leagueMgmtData, paidBook, moneyLineupWeeks, currentNflWeek, todoKindsOff]);
  // Done marks: this device, per Supabase account and NFL week (useTodoDone).
  const todoWeekKey = nflState?.season ? lineupWeekKey(nflState.season, currentNflWeek) : null;
  const { done: todoDone, markDone: markTodoDone, undoDone: undoTodoDone } = useTodoDone(supabaseUser?.id ?? null, todoWeekKey);
  // Players with a move still on the list — the Injury Report's "See moves" link.
  const todoPlayerIds = useMemo(
    () => new Set(todoItems.filter((item) => getActionState(item, todoDone[item.key]) !== "done").flatMap((item) => item.playerIds)),
    [todoItems, todoDone]
  );
  const [todoFocusPlayerId, setTodoFocusPlayerId] = useState<string | null>(null);

  return {
    modelJumps,
    tankSwapMinGain, setTankSwapMinGain, todoTankingLeagues, waiverFocusByLeague, likedYoungPlayers,
    todoItems, moneyTodoItems, todoDone, markTodoDone, undoTodoDone, todoPlayerIds,
    todoFocusPlayerId, setTodoFocusPlayerId,
  };
}
