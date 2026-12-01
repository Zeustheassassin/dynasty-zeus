// ============================================================
// The tank read (stage 20 of the 2026-11-30 Trade Finder rework plan; the
// user's D7, 12/01). Pure. What a tanking owner's roster looks like in the
// user's leagues, where the best lineup is forced (Max PF sets the draft
// order, so points can't be hidden on the bench):
//   an emptied room   a position with its own lineup spots whose best players
//                     give almost nothing (usually RB)
//   a stripped bench  nobody outside the lineup who would start for a middling
//                     team
//   picks for points  more picks taken than given in its recent trades
// Two tells = read as tanking, whatever the odds say (TANK_TELLS). The owner
// profiles (the rework's stage 22) add the full trade history.
// ============================================================

import type { PlayerHorizon, TeamLineup } from "./horizons";

/** A room is emptied under this share of the league's middle room. */
export const EMPTY_ROOM_SHARE = 0.35;
/** Net picks taken in recent trades from which it's a tell. */
export const NET_PICKS_TELL = 2;

const median = (xs: readonly number[]): number => {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

export interface TankTeam {
  rosterId: number;
  playerIds: readonly string[];
  /** This season's best lineup. */
  lineup: TeamLineup;
  recentTrades?: { picksIn: number; picksOut: number } | null;
}

/** Each team's tells. `slots` = the league's starting slots; `rosterShape` false skips the two roster tells (outside
 *  the season a thin room says nothing about intent). */
export function tankTells(
  teams: readonly TankTeam[], slots: readonly string[], horizons: ReadonlyMap<string, PlayerHorizon>, rosterShape = true
): Map<number, string[]> {
  const out = new Map<number, string[]>(teams.map((t) => [t.rosterId, []]));
  if (rosterShape && teams.length >= 4) {
    // Rooms: the best players at a position, as many as it has lineup spots of its own.
    for (const pos of ["QB", "RB", "WR", "TE"]) {
      const spots = slots.filter((s) => s === pos).length;
      if (spots === 0) continue;
      const room = (t: TankTeam) => t.playerIds
        .map((id) => horizons.get(id)).filter((h): h is PlayerHorizon => !!h && h.pos === pos)
        .map((h) => h.w[0]).sort((a, b) => b - a).slice(0, spots).reduce((s, v) => s + v, 0);
      const rooms = teams.map(room);
      const middle = median(rooms);
      if (!(middle > 0)) continue;
      teams.forEach((t, i) => {
        if (rooms[i] < EMPTY_ROOM_SHARE * middle) {
          out.get(t.rosterId)!.push(`${pos} room emptied (${rooms[i].toFixed(1)} points a week from its ${spots === 1 ? "starter" : `top ${spots}`}; the league's middle is ${middle.toFixed(1)})`);
        }
      });
    }
    // The bench: players outside the lineup who would start for a middling team.
    const floors = teams.map((t) => Math.min(...t.lineup.starters.map((id) => horizons.get(id)?.w[0] ?? 0), Infinity)).filter((v) => Number.isFinite(v) && v > 0);
    const floor = median(floors);
    if (floor > 0) {
      const producers = teams.map((t) => {
        const starting = new Set(t.lineup.starters);
        return t.playerIds.filter((id) => !starting.has(id) && (horizons.get(id)?.w[0] ?? 0) >= floor).length;
      });
      if (median(producers) >= 2) {
        teams.forEach((t, i) => { if (producers[i] === 0) out.get(t.rosterId)!.push("no one on the bench who would start for a middling team"); });
      }
    }
  }
  for (const t of teams) {
    const net = (t.recentTrades?.picksIn ?? 0) - (t.recentTrades?.picksOut ?? 0);
    if (net >= NET_PICKS_TELL) out.get(t.rosterId)!.push(`took ${net} more picks than it gave in its recent trades`);
  }
  return out;
}
