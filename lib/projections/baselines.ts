// ============================================================
// Naive benchmarks for the projection report card (stage 3 of the
// 2026-11-29 prediction-model plan). The model has to beat these by a
// clear margin before it means anything.
// ============================================================
//   last-4 average   a player's stat line averaged, key by key, over his
//                    last 4 games played before the week (this season and
//                    last; a game = offensive snaps or any stat). No injury,
//                    matchup or role news: what "just look at his last
//                    month" says.
// ============================================================

/** One game a player played: his stat line in Sleeper stat keys. */
export interface PlayedGame {
  season: number;
  week: number;
  playerId: string;
  stats: Record<string, number>;
}

const order = (season: number, week: number) => season * 100 + week;

export interface LastGamesProjection {
  stats: Record<string, number>;
  /** Games averaged (1 to n). */
  games: number;
}

/**
 * A projector that answers "his last n games before (season, week)",
 * reaching back at most `seasonsBack` seasons (1 = this one and last).
 * Null when he has no game in that window.
 */
export function lastGamesProjector(
  games: readonly PlayedGame[],
  n = 4,
  seasonsBack = 1
): (playerId: string, season: number, week: number) => LastGamesProjection | null {
  const byPlayer = new Map<string, PlayedGame[]>();
  for (const g of games) {
    const list = byPlayer.get(g.playerId);
    if (list) list.push(g);
    else byPlayer.set(g.playerId, [g]);
  }
  for (const list of byPlayer.values()) list.sort((a, b) => order(a.season, a.week) - order(b.season, b.week));

  return (playerId, season, week) => {
    const list = byPlayer.get(playerId);
    if (!list) return null;
    const target = order(season, week);
    // First game at or after the target week (binary search), then the n before it.
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (order(list[mid].season, list[mid].week) < target) lo = mid + 1;
      else hi = mid;
    }
    const window = list.slice(Math.max(0, lo - n), lo).filter((g) => g.season >= season - seasonsBack);
    if (window.length === 0) return null;
    const sums: Record<string, number> = {};
    for (const g of window) for (const [k, v] of Object.entries(g.stats)) sums[k] = (sums[k] ?? 0) + v;
    const stats: Record<string, number> = {};
    for (const [k, v] of Object.entries(sums)) {
      const avg = Math.round((v / window.length) * 1000) / 1000;
      if (avg !== 0) stats[k] = avg;
    }
    return { stats, games: window.length };
  };
}
