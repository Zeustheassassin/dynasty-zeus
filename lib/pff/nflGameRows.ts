// ============================================================
// PFF NFL per-game reports → rows (prediction model stage 2). Client-safe.
// ============================================================
// Nine facet reports per game, each read with ?league=nfl&game_id= (~40–800 ms
// each, checked 2026-11-29):
//   offense           every offensive player: snaps, pass-route snaps (routes
//                     for players never targeted), pass / run block snaps
//   receiving         TARGETED players only: routes, slot / wide / inline
//                     snaps, aDOT, YAC, contested, drops, avoided tackles
//   receiving_scheme  targeted players vs man / zone
//   rushing           ball carriers: zone / gap attempts, yards after contact,
//                     missed tackles forced, designed yards, scrambles
//   passing           QBs: dropbacks, time to throw, aDOT, pressure, BTT / TWP
//   blocking          OL / TE / RB: pass-block snaps by spot, pressures allowed
//   defense           every defender: snaps by alignment (corner / slot / box /
//                     free safety / DL gaps), pass rush, coverage snaps
//   coverage          defenders in coverage: targets, catches, yards allowed
//   coverage_scheme   defenders' man / zone coverage
// A game in progress already answers (has_stats true, lock_status
// "processed"), so a game is read only 36 h after kickoff and once more
// 5 days after (PFF revises grades in the days after).
// Stored per player per report: counts, grades and averages. Rates, percents
// and per-route ratios are left out (rebuilt from the counts), and so are
// zeros and nulls (a missing key reads as 0).
// ============================================================

export const PFF_GAME_REPORTS = [
  { report: "offense", path: "/v1/facet/offense/summary" },
  { report: "receiving", path: "/v1/facet/receiving/summary" },
  { report: "receiving_scheme", path: "/v1/facet/receiving/scheme" },
  { report: "rushing", path: "/v1/facet/rushing/summary" },
  { report: "passing", path: "/v1/facet/passing/summary" },
  { report: "blocking", path: "/v1/facet/offense/blocking" },
  { report: "defense", path: "/v1/facet/defense/summary" },
  { report: "coverage", path: "/v1/facet/defense/coverage" },
  { report: "coverage_scheme", path: "/v1/facet/defense/coverage_scheme" },
] as const;
export type PffGameReport = (typeof PFF_GAME_REPORTS)[number]["report"];
export const PFF_GAME_REPORT_NAMES: readonly PffGameReport[] = PFF_GAME_REPORTS.map((r) => r.report);

/** First read 36 h after kickoff, the final one 5 days after. */
export const PFF_FIRST_READ_AFTER_MS = 36 * 3_600_000;
export const PFF_FINAL_READ_AFTER_MS = 5 * 86_400_000;

/** PFF franchise_id → team (Sleeper's spelling). Ids follow the old team names alphabetically (23 = Raiders, 26 = Rams); checked 2026-11-29 against nflverse's pff game ids, all 32. */
export const PFF_FRANCHISE_TEAM: Readonly<Record<number, string>> = {
  1: "ARI", 2: "ATL", 3: "BAL", 4: "BUF", 5: "CAR", 6: "CHI", 7: "CIN", 8: "CLE", 9: "DAL", 10: "DEN", 11: "DET",
  12: "GB", 13: "HOU", 14: "IND", 15: "JAX", 16: "KC", 17: "MIA", 18: "MIN", 19: "NE", 20: "NO", 21: "NYG", 22: "NYJ",
  23: "LV", 24: "PHI", 25: "PIT", 26: "LAR", 27: "LAC", 28: "SF", 29: "SEA", 30: "TB", 31: "TEN", 32: "WAS",
};

/** Identity fields, kept as columns rather than stats. */
const IDENTITY = new Set(["player_id", "player", "franchise_id", "position", "status", "jersey_number"]);
/** Values PFF derives from other columns. */
const DERIVED = /(_rate|_percent|_percentage|_pct)$|(^|_)(yprr|ypa|yco_attempt|qb_rating|targeted_qb_rating|qb_rating_against|elusive_rating|pbe)$|(^|_)(yards_per_|yards_after_catch_per_|coverage_snaps_per_)/;

export interface PffPlayerGameRow {
  playerId: number;
  franchiseId: number | null;
  team: string | null;
  name: string | null;
  /** PFF's position for the game (LWR, SLWR, TE-R, HB, LCB…). */
  position: string | null;
  stats: Record<string, number>;
}

/** One report row → the stored shape, or null without a player id. */
export function slimPffRow(row: Record<string, unknown>): PffPlayerGameRow | null {
  const playerId = Number(row.player_id);
  if (!Number.isInteger(playerId) || playerId <= 0) return null;
  const franchiseId = Number(row.franchise_id);
  const stats: Record<string, number> = {};
  for (const [k, v] of Object.entries(row)) {
    if (IDENTITY.has(k) || DERIVED.test(k) || typeof v !== "number" || !Number.isFinite(v) || v === 0) continue;
    stats[k] = Math.round(v * 1000) / 1000;
  }
  return {
    playerId,
    franchiseId: Number.isInteger(franchiseId) ? franchiseId : null,
    team: Number.isInteger(franchiseId) ? PFF_FRANCHISE_TEAM[franchiseId] ?? null : null,
    name: typeof row.player === "string" ? row.player : null,
    position: typeof row.position === "string" ? row.position : null,
    stats,
  };
}

/** The rows array of a facet response (its one array-valued key: receiving_summary, coverage_summary…). */
export function facetRows(body: unknown): Record<string, unknown>[] {
  if (!body || typeof body !== "object") return [];
  for (const v of Object.values(body as Record<string, unknown>)) {
    if (Array.isArray(v)) return v.filter((r): r is Record<string, unknown> => !!r && typeof r === "object");
  }
  return [];
}

/** A game from /v1/games. */
export interface PffNflGame {
  id: number;
  season?: number;
  week?: number;
  start?: string | null;
  has_stats?: boolean;
  away_franchise_id?: number;
  home_franchise_id?: number;
}

/** The nflverse game a PFF game is (same season, week, home and away team), or null. */
export function matchPffGame<G extends { gameId: string; season: number; week: number; awayTeam: string; homeTeam: string; pffGameId: number | null }>(
  pff: PffNflGame, season: number, week: number, games: readonly G[]
): G | null {
  const byId = games.find((g) => g.pffGameId === pff.id);
  if (byId) return byId;
  const away = PFF_FRANCHISE_TEAM[pff.away_franchise_id ?? -1], home = PFF_FRANCHISE_TEAM[pff.home_franchise_id ?? -1];
  if (!away || !home) return null;
  return games.find((g) => g.season === season && g.week === week && g.awayTeam === away && g.homeTeam === home) ?? null;
}

export interface PffGameState {
  pffGameId: number;
  season: number;
  week: number;
  kickoffAt: number | null;
  fetchedAt: number | null;
  final: boolean;
}

/** Games to read now: never read and 36 h past kickoff, or read early and now 5 days past. Newest first. */
export function pffGamesDue(games: readonly PffGameState[], now: number): PffGameState[] {
  return games
    .filter((g) => {
      if (g.kickoffAt == null || g.final) return false;
      if (g.fetchedAt == null) return now - g.kickoffAt >= PFF_FIRST_READ_AFTER_MS;
      return now - g.kickoffAt >= PFF_FINAL_READ_AFTER_MS;
    })
    .sort((a, b) => b.season - a.season || b.week - a.week || (b.kickoffAt ?? 0) - (a.kickoffAt ?? 0));
}

/** A read made now is final when it is 5 days past kickoff. */
export const isFinalPffRead = (kickoffAt: number | null, now: number): boolean =>
  kickoffAt != null && now - kickoffAt >= PFF_FINAL_READ_AFTER_MS;
