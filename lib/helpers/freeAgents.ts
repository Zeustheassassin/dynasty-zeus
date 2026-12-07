// A league's free agents worth showing: the unrostered players its own values rate highest.
//
// Until 2026-12-07 (league values alignment V2) the app and User Scout each chose the twenty on the market's value
// (the one on the player map) and the list then put them in the league's order, so the names were the market's and
// only the order and the numbers the league's: under a TE premium a tight end the league rates in the top twenty
// could be left off for a receiver it rates lower.

interface FreeAgentPlayer { player_id: string; value?: number | null }

/**
 * The `limit` unrostered players with the highest value in the league, best first. `values` is the league's own map
 * (leagueValues, the number the list shows); a player it doesn't price reads the value on the player map, as the
 * list's own number does.
 */
export function topFreeAgents<P extends FreeAgentPlayer>(
  rosters: ReadonlyArray<{ players?: readonly string[] | null }>,
  players: Readonly<Record<string, P>> | null | undefined,
  values: Readonly<Record<string, number>>,
  limit = 20,
): P[] {
  if (!rosters.length) return [];
  const rostered = new Set<string>();
  for (const r of rosters) for (const id of r.players ?? []) rostered.add(String(id));
  const valueOf = (p: P) => values[p.player_id] ?? p.value ?? 0;
  return Object.values(players ?? {})
    .filter((p) => p && !rostered.has(String(p.player_id)))
    .sort((a, b) => valueOf(b) - valueOf(a))
    .slice(0, limit);
}
