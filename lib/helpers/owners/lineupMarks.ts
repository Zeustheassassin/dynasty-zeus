// ============================================================
// Was a lineup set? (Grades v2, stage R7 of the 2026-12-02 site revamp plan.)
// Pure: one finished week of one league in, one mark per team out.
// ============================================================
// The user (G-7): an owner "didn't set a lineup for the week (started Out
// players, bye-week players)". Read from the week after it is over:
//
//   dead slot   a starting slot left empty, or holding a player who did not
//               play that week (a bye, inactive, out)
//   unset       dead slots a bench player could have filled: he was a real
//               option that week (`usable`: he played, and at QB / RB / WR /
//               TE he was on the field for 10+ offensive snaps, so a
//               special-teamer doesn't count), he fits the slot, and he was
//               not on the taxi squad. Each bench player fills one slot at
//               most.
//
// A week counts against an owner only when `unset` is 1 or more: a dead slot
// with nobody on the bench to fill it is a thin roster, not a lineup left
// alone. A starter hurt during his game played, so he is not dead.
//
// Known noise, left in: a starter ruled out after the bench player's game had
// already kicked off reads as fixable (the kickoff order isn't stored).
// ============================================================
import { getLineupSlotEligiblePositions } from "../lineup";

/** Roster slots that are not starting slots. */
const NOT_STARTING = new Set(["BN", "IR", "TAXI"]);

export interface LineupWeekMatchup {
  roster_id: number;
  starters?: readonly (string | null)[] | null;
  players?: readonly string[] | null;
}

export interface LineupWeekMark {
  /** Roster id. */
  r: number;
  /** Sleeper user id of the team's owner when the week was read (null = no owner). */
  o: string | null;
  /** Starting slots. */
  s: number;
  /** Dead slots: empty, or a player who did not play. */
  d: number;
  /** Dead slots a bench player could have filled. */
  u: number;
}

export interface LineupWeekInput {
  /** The league's roster_positions. */
  slots: readonly string[];
  matchups: readonly LineupWeekMatchup[];
  /** He played that week. */
  played: (playerId: string) => boolean;
  /** A bench player worth starting that week (default: he played). */
  usable?: (playerId: string) => boolean;
  positionOf: (playerId: string) => string | null | undefined;
  ownerOf: (rosterId: number) => string | null;
  /** Players who could not start without a roster move (the taxi squad). */
  heldOut?: (rosterId: number) => ReadonlySet<string> | undefined;
}

const isEmpty = (id: string | null | undefined): boolean => !id || id === "0";

/** The most dead slots that bench players can fill, one player a slot (augmenting paths; a lineup is a dozen slots). */
function mostFilled(options: readonly (readonly number[])[], benchSize: number): number {
  const takenBy = new Array<number>(benchSize).fill(-1);
  const place = (slot: number, seen: boolean[]): boolean => {
    for (const b of options[slot]) {
      if (seen[b]) continue;
      seen[b] = true;
      if (takenBy[b] === -1 || place(takenBy[b], seen)) { takenBy[b] = slot; return true; }
    }
    return false;
  };
  let filled = 0;
  for (let slot = 0; slot < options.length; slot++) if (place(slot, new Array<boolean>(benchSize).fill(false))) filled++;
  return filled;
}

export function lineupWeekMarks(input: LineupWeekInput): LineupWeekMark[] {
  const starting = input.slots.filter((s) => !NOT_STARTING.has(s));
  const out: LineupWeekMark[] = [];
  for (const m of input.matchups) {
    const rosterId = Number(m.roster_id);
    if (!Number.isFinite(rosterId)) continue;
    const starters = (m.starters ?? []).map((id) => (isEmpty(id) ? null : String(id)));
    // Sleeper lists a starter for every starting slot; a shorter list means the rest were never filled.
    const count = Math.max(starting.length, starters.length);
    const started = new Set(starters.filter((id): id is string => id != null));
    const held = input.heldOut?.(rosterId);
    const usable = input.usable ?? input.played;
    const bench = (m.players ?? []).map(String).filter((id) => !started.has(id) && !held?.has(id) && usable(id));
    const benchPos = bench.map((id) => input.positionOf(id) ?? "");
    const deadOptions: number[][] = [];
    for (let i = 0; i < count; i++) {
      const id = starters[i] ?? null;
      if (id != null && input.played(id)) continue;
      const slot = starting[i];
      // A slot the league doesn't name (a list longer than its slots) can't be matched to a position: dead, not fixable.
      const eligible = slot ? getLineupSlotEligiblePositions(slot) : [];
      deadOptions.push(bench.map((_, b) => b).filter((b) => eligible.includes(benchPos[b])));
    }
    out.push({
      r: rosterId, o: input.ownerOf(rosterId), s: count, d: deadOptions.length,
      u: deadOptions.length ? mostFilled(deadOptions, bench.length) : 0,
    });
  }
  return out;
}

/** Offensive snaps a bench QB / RB / WR / TE needs to count as someone who could have started. */
export const USABLE_OFFENSE_SNAPS = 10;

/** Sleeper's weekly stat line → did he play, and was he a real option off the bench. */
export function weekStatReads(stats: Readonly<Record<string, { gp?: number | null; off_snp?: number | null } | null | undefined>>, positionOf: (id: string) => string | null | undefined) {
  const played = (id: string) => Number(stats[id]?.gp) >= 1;
  const usable = (id: string) => {
    if (!played(id)) return false;
    const pos = positionOf(id);
    return pos === "QB" || pos === "RB" || pos === "WR" || pos === "TE" ? Number(stats[id]?.off_snp) >= USABLE_OFFENSE_SNAPS : true;
  };
  return { played, usable };
}

/** The regular-season weeks of `league` that are over, given Sleeper's NFL state. */
export function finishedLineupWeeks(
  league: { season?: string | null; settings?: { playoff_week_start?: number | null } | null },
  nflState: { season?: string | null; season_type?: string | null; week?: number | null } | null | undefined,
): number[] {
  const last = Math.max(1, Number(league.settings?.playoff_week_start || 15) - 1);
  const season = Number(league.season), now = Number(nflState?.season);
  if (!Number.isFinite(season) || !Number.isFinite(now) || season > now) return [];
  let through = 0;
  if (season < now) through = last;
  else if (nflState?.season_type === "post") through = last;
  else if (nflState?.season_type === "regular") through = Math.min(last, Math.max(0, Number(nflState.week ?? 0) - 1));
  return Array.from({ length: through }, (_, i) => i + 1);
}
