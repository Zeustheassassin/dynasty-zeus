// ============================================================
// The team layer's context, assembled from the tables (stage 8 of the
// 2026-11-29 prediction-model plan). Pure: the cron (live and retro) and
// the offline scripts build every team-game's context here, from the same
// rows, so the model reads the same numbers in both.
// ============================================================

import type { GameRow, PlayerGameRow, TeamGameRow } from "../nflverse/ingest";
import { callerResolver, type PlayCallerRow } from "./playCallers";
import { leagueMeans, RATED_STATS } from "./teamLayer";
import { teamContexts, type ContextGame, type ContextHistory, type ContextParams, type TeamGameContext } from "./teamContext";
import type { GameWeatherInput } from "./weather";

/** Both teams' sides of each game, as the context reads them. */
export const contextGames = (games: readonly GameRow[], rows: readonly TeamGameRow[]): ContextGame[] => {
  const byKey = new Map(rows.map((r) => [`${r.game_id}|${r.team}`, r]));
  return games.flatMap((g) => (["home", "away"] as const).map((side): ContextGame => {
    const team = side === "home" ? g.home_team : g.away_team;
    return {
      gameId: g.game_id, season: g.season, week: g.week, team, opponent: side === "home" ? g.away_team : g.home_team,
      qb: side === "home" ? g.home_qb_gsis : g.away_qb_gsis, headCoach: side === "home" ? g.home_coach : g.away_coach,
      row: byKey.get(`${g.game_id}|${team}`) ?? null,
    };
  }));
};

const STAT = new Map(RATED_STATS.map((s, i) => [s.key, i]));

/** Season → league neutral PROE, seconds per snap, EPA per dropback (a caller's prior); the nearest season held when it isn't. */
export function leagueCallerMeans(rows: readonly TeamGameRow[]): (season: number) => { proe: number; pace: number; epa: number } {
  const means = leagueMeans(rows);
  const seasons = [...means.keys()].sort((a, b) => a - b);
  return (season) => {
    const m = means.get(season) ?? means.get(seasons.find((s) => s >= season) ?? seasons[seasons.length - 1]);
    if (!m) return { proe: 0, pace: 30, epa: 0 };
    return { proe: m.mean[STAT.get("neutral_proe")!], pace: m.mean[STAT.get("neutral_sec_snap")!], epa: m.mean[STAT.get("epa_dropback")!] };
  };
}

export interface ContextSources {
  /** Older seasons' sums (contextHistory.json), null offline. */
  history: ContextHistory | null;
  /** The play-caller table: the seed with the user's saved rows on top (mergeCallerRows). */
  callerRows: readonly PlayCallerRow[];
  /** game id → the weather the model reads (null: none reaches the field, or unknown). */
  weather: ReadonlyMap<string, GameWeatherInput | null>;
}

/** Every team-game's context. */
export function buildTeamContexts(
  params: ContextParams, games: readonly GameRow[], teamRows: readonly TeamGameRow[], playerRows: readonly PlayerGameRow[], sources: ContextSources
): Map<string, TeamGameContext> {
  return teamContexts({
    games: contextGames(games, teamRows), playerRows, history: sources.history, caller: callerResolver(sources.callerRows),
    weather: (id) => sources.weather.get(id) ?? null, leagueOf: leagueCallerMeans(teamRows), params,
  }, params.qbPrior);
}
