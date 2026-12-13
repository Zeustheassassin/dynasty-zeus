import type { SleeperPlayer } from "../types";

/** A status that keeps a player off the field (out, IR, suspended, inactive). */
export const UNAVAILABLE = /out|ir|suspended|inactive/i;

/** Starting spots per position in 11 personnel. Sleeper's depth_chart_order counts a team's whole room in one list
 *  (checked 2026-12-08: Cleveland's receivers ran Boston LWR 1, Concepcion SWR 2, Jeudy RWR 3, Bond SWR 4), so the
 *  first three receivers all start, whichever spot each plays; the order among them is only how the team lists
 *  them (the X usually first). The contract rooms' STARTING_SPOTS (lib/contractRooms.ts) is this table. */
export const DEPTH_CHART_STARTERS: Readonly<Record<"QB" | "RB" | "WR" | "TE", number>> = { QB: 1, RB: 1, WR: 3, TE: 1 };

/** How many starters Sleeper's chart has at a position (1 for one it doesn't list). */
export const startersAt = (position: string): number =>
  DEPTH_CHART_STARTERS[position as keyof typeof DEPTH_CHART_STARTERS] ?? 1;

/** Does this depth-chart order start? (WR 1 to 3, the others 1.) */
export const startsAt = (position: string, order: number): boolean => order >= 1 && order <= startersAt(position);

/** Who moves up when a player goes out: the healthy player who joins the starters in his place. When he started
 *  (within his position's starting spots among the healthy players, or off the chart: Sleeper drops some once
 *  they're hurt), that is the first healthy player past the other starters: at RB, QB and TE his backup; at WR
 *  the next receiver after the two who still start, not the order-2 receiver, who was starting already. When he
 *  was a backup, the first healthy player behind him. Players Sleeper hasn't placed on the chart aren't candidates. */
export function nextManUp(
  players: Record<string, SleeperPlayer>,
  injuredId: string,
): [string, SleeperPlayer] | null {
  const injured = players[injuredId];
  if (!injured?.team || !injured.position) return null;
  const injuredOrder = injured.depth_chart_order ?? null;
  const healthy = Object.entries(players)
    .filter(([id, p]) =>
      id !== injuredId
      && p?.team === injured.team
      && p?.position === injured.position
      && p?.depth_chart_order != null
      && !UNAVAILABLE.test(p.injury_status || p.status || ""))
    .sort(([, a], [, b]) => (a.depth_chart_order ?? 99) - (b.depth_chart_order ?? 99));
  const spots = startersAt(injured.position);
  const ahead = injuredOrder === null ? 0 : healthy.filter(([, p]) => (p.depth_chart_order ?? 99) < injuredOrder).length;
  if (ahead < spots) return healthy[spots - 1] ?? null;
  return healthy.find(([, p]) => (p.depth_chart_order ?? 99) > (injuredOrder ?? 0)) ?? null;
}
