// ============================================================
// One league's lineup status: the League Overview dot, its T/F/S flags and
// late-risk "!", and the To-Do hub's lineup items, all read off a single
// Lineup Coach run (computeSuggestedLineup) so none of them can disagree with
// the Starters tab. useAppState's leagueLineupStatus builds each league's
// inputs (that league's scoring, the lock/bye rules, availability) and calls
// this once per league.
// ============================================================
import {
  computeSuggestedLineup,
  getEarlyLockStake,
  getFlexSlotMoves,
  isInjuryExcludedFromLineup,
  type SuggestedLineupInput,
  type SuggestedLineupSwap,
} from "./lineup";
import { getLatePivotRisks } from "./lineupAvailability";
import { EARLY_LOCK_DAYS, getEarlyLockDay } from "./gameday";
import type { LeagueLineupStatus, LineupStatusEmptySlot, LineupStatusFlexMove, LineupStatusSwap, SleeperPlayer } from "../types";

export interface LeagueLineupStatusInput {
  /** The Lineup Coach's input for this league, built the way the Starters tab builds it. */
  lineup: SuggestedLineupInput;
  /** Kickoff of a player's game while it's still to come; null once it has started, on a bye,
   *  or when unknown. Drives the T/F/S flags and each swap's lock time. */
  upcomingKickoffFn: (id: string) => number | null;
  /** Kickoff of a player's game this week, started or not (null on a bye or unknown). */
  scheduledKickoffFn: (id: string) => number | null;
  isRiskFn: (id: string) => boolean;
  isUnavailableFn: (id: string) => boolean;
  /** Passed through to the status (LeagueLineupStatus.asOf). */
  asOf: number | null;
}

const playerName = (p: SleeperPlayer) =>
  p.full_name || `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim() || p.player_id;

/** `now` defaults to the real clock — overridable so tests can pin it. */
export function buildLeagueLineupStatus(input: LeagueLineupStatusInput, now: number = Date.now()): LeagueLineupStatus {
  const lineupInput = input.lineup;
  const playerIds = lineupInput.playerIds ?? [];
  const coach = computeSuggestedLineup(lineupInput, now);
  const { lineup, swaps, currentLineupScore, suggestedLineupScore } = coach;

  // The Wednesday–Saturday game a player is in, if it hasn't kicked off. The W/T/F/S flags
  // price what the suggestion loses if that day's games lock before the lineup changes.
  const earlyLockDayOf = (id: string) => {
    const kickoffAt = input.upcomingKickoffFn(id);
    return kickoffAt == null ? null : getEarlyLockDay(kickoffAt);
  };
  const earlyLocks = EARLY_LOCK_DAYS.flatMap((day) => {
    const stake = getEarlyLockStake(lineupInput, (id) => earlyLockDayOf(id) === day, now);
    return stake.points > 0 ? [{ day, stake: stake.points, moves: stake.moves.map(playerName) }] : [];
  });

  // A Wednesday–Saturday starter in FLEX locks the flex at his kickoff — worth no points
  // now, but it costs the late swap, so it's a move of its own (user, 11/12).
  const flexMoves = getFlexSlotMoves(coach, (id) => earlyLockDayOf(id) != null).flatMap(
    (move): LineupStatusFlexMove[] => {
      const id = move.player.player_id;
      const lockAt = input.upcomingKickoffFn(id);
      const day = earlyLockDayOf(id);
      if (lockAt == null || day == null) return [];
      return [{
        playerId: id,
        fromSlot: move.fromSlot,
        toSlot: move.toSlot,
        swapWithId: move.swapWith?.player_id ?? null,
        lockAt,
        day,
      }];
    }
  );

  // Only the risky starters with no way out once inactives land — one with a later-game bench
  // player to swap in is handled by the Starters tab's note, not flagged.
  const noBackupRisks = getLatePivotRisks({
    lineup,
    playerIds,
    players: lineupInput.players,
    scoreFn: lineupInput.scoreFn,
    kickoffFn: input.scheduledKickoffFn,
    isRiskFn: input.isRiskFn,
    isUnavailableFn: input.isUnavailableFn,
  }, now).filter((risk) => risk.pivots.length === 0);

  // A starting slot the coach could only fill with someone who won't play (on bye, or out by tag,
  // the user's call or the news) or with no one: the coach falls back to those players only when
  // nobody else on the roster fits, so nothing short of a pickup helps. A slot whose game has
  // started is past fixing and left out.
  const isLocked = (id: string) => lineupInput.isLockedFn?.(id) ?? false;
  // A player who won't score this week: on bye, or out by tag, the user's call or the news.
  const wontPlay = (player: SleeperPlayer): "bye" | "out" | null =>
    lineupInput.isByeFn?.(player.player_id) ? "bye"
      : isInjuryExcludedFromLineup(player) || lineupInput.isExcludedFn?.(player.player_id) ? "out"
        : null;
  const emptySlots: LineupStatusEmptySlot[] = lineup.flatMap((row): LineupStatusEmptySlot[] => {
    const player = row.player;
    if (!player) return [{ slot: row.slot, playerId: null, reason: "none" }];
    const id = player.player_id;
    if (isLocked(id)) return [];
    const reason = wontPlay(player);
    return reason ? [{ slot: row.slot, playerId: id, reason }] : [];
  });

  const firstKickoff = (ids: (string | null)[]) => {
    const kickoffs = ids
      .map((id) => (id ? input.upcomingKickoffFn(id) : null))
      .filter((kickoffAt): kickoffAt is number => kickoffAt != null);
    return kickoffs.length > 0 ? Math.min(...kickoffs) : null;
  };

  const toStatusSwap = (swap: SuggestedLineupSwap): LineupStatusSwap => {
    const outId = swap.current?.player_id ?? null;
    return {
      slot: swap.slot,
      inId: swap.suggested.player_id,
      outId,
      delta: swap.delta,
      lockAt: firstKickoff([swap.suggested.player_id, outId]),
    };
  };

  // A tanking team's lineup moves (site revamp R15a, the user 12/02): only a player who plays in for a starter who
  // won't (Out, bye, an empty slot), never a points tweak. A second run ranks every starter who plays above everyone
  // else, so the coach keeps them all (moving one between slots if a fill needs it) and fills only the dead slots;
  // the benched are then only the starters who won't play, so each swap's gain is the new player's whole line.
  const startersWhoPlay = new Set(
    coach.currentStarterRows.flatMap((row) => (row.player && !wontPlay(row.player) ? [row.player.player_id] : []))
  );
  const deadSlot = coach.currentStarterRows.some((row) => !row.player || (!isLocked(row.player.player_id) && wontPlay(row.player)));
  const rankOf = lineupInput.rankScoreFn ?? lineupInput.scoreFn;
  const fillSwaps = deadSlot
    ? computeSuggestedLineup({ ...lineupInput, rankScoreFn: (id) => (startersWhoPlay.has(id) ? 1e6 : 0) + rankOf(id) }, now)
      .swaps.map(toStatusSwap)
    : [];

  return {
    isOptimal: swaps.length === 0,
    swapCount: swaps.length,
    delta: Math.max(0, suggestedLineupScore - currentLineupScore),
    pivotRiskCount: noBackupRisks.length,
    earlyLocks,
    swaps: swaps.map(toStatusSwap),
    fillSwaps,
    pivotRisks: noBackupRisks.map((risk) => ({
      slot: risk.slot,
      playerId: risk.player.player_id,
      kickoffAt: risk.kickoffAt,
      decisionAt: risk.decisionAt,
      swapBy: risk.swapBy,
    })),
    emptySlots,
    flexMoves,
    asOf: input.asOf,
  };
}
