// ============================================================
// Sleeper's player directory, slimmed to what the app reads — SERVER-ONLY.
// ============================================================
// /api/players serves it to the app; the Sunday lineup-holes push
// (app/api/cron/lineup-holes) reads Sleeper's directory itself and slims it
// here, so the server's Lineup Coach sees the very fields the app's does.
// Moved out of the route on 2026-12-13 (stage W9 of the 2026-12-12
// competitor sweep).
// ============================================================
import { withFantasyPositions } from "../helpers/playerPosition";

export interface SlimPlayer {
  player_id: string; full_name: string; position: string; team: string | null;
  age: number | null; birth_date: string | null; years_exp: number | null; search_rank: number | null;
  fantasy_positions: string[]; active: boolean; status: string;
  /** Sleeper's primary position when `position` was moved to a fantasy one (playerPosition.ts). */
  sleeper_position?: string;
  injury_status: string | null;
  injury_body_part: string | null;
  injury_notes: string | null;
  /** His place in his NFL team's room at his position, one list for the room (the WRs at left,
   *  right and slot are numbered together, so 1 to 3 all start: lib/helpers/depthChart.ts).
   *  Unique per team and position; absent for a player Sleeper hasn't placed on the chart. */
  depth_chart_order?: number;
  /** "SWR" for a receiver Sleeper lists at the slot; absent otherwise (the only spot read: the depth chart builder
   *  puts him in Slot, lib/depthChartBuilder.ts; the rest would only grow the payload). */
  depth_chart_position?: "SWR";
}

/** Sleeper's raw /players/nfl → the slim map, a two-way player listed at a defensive position read as his fantasy one
 *  (Travis Hunter: DB → WR). */
export function slimSleeperPlayers(rawPlayers: Record<string, Record<string, unknown>>): Record<string, SlimPlayer> {
  // Only keep the fields the app actually uses — strips ~90% of the payload.
  // injury_status is needed by Gameday badges, alerts, and the Roster
  // Overview's IR-eligible flag — without it those views silently miss
  // every injury. birth_date lets age-sensitive charts (e.g. the roster
  // age-curve scatter) compute a continuous age instead of Sleeper's
  // whole-year `age`, which can make two players a couple of days apart
  // in age look a full year apart on either side of a birthday.
  // injury_body_part / injury_notes carry the "why": Sleeper tags a healthy
  // scratch as Out with body part "Coach's Decision", which the Injury Report
  // badges separately, and they feed its plain-English injury summary.
  const players: Record<string, SlimPlayer> = {};
  for (const id of Object.keys(rawPlayers)) {
    const p = rawPlayers[id];
    if (!p || typeof p !== 'object') continue;
    players[id] = {
      player_id:         p.player_id        as string,
      full_name:         p.full_name         as string,
      position:          p.position          as string,
      team:              (p.team ?? null)     as string | null,
      age:               (p.age ?? null)      as number | null,
      birth_date:        (p.birth_date ?? null) as string | null,
      years_exp:         (p.years_exp ?? null) as number | null,
      search_rank:       (p.search_rank ?? null) as number | null,
      fantasy_positions: (p.fantasy_positions ?? []) as string[],
      active:            (p.active ?? false)  as boolean,
      status:            (p.status ?? '')     as string,
      injury_status:     (p.injury_status ?? null) as string | null,
      injury_body_part:  (p.injury_body_part ?? null) as string | null,
      injury_notes:      (p.injury_notes ?? null) as string | null,
      ...(typeof p.depth_chart_order === 'number' ? { depth_chart_order: p.depth_chart_order } : {}),
      ...(p.depth_chart_position === 'SWR' ? { depth_chart_position: 'SWR' as const } : {}),
    };
  }
  return withFantasyPositions(players);
}
