// ============================================================
// Offline: the team layer's context for the fits and backtests (stage 8 of
// the 2026-11-29 prediction-model plan): game weather from the Open-Meteo
// archive files (fetch-weather-history.ts), the play-callers (the seed plus
// the user's saved rows when migration 115 is in), the QB rows.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import type { GameRow, PlayerGameRow, TeamGameRow } from "../../lib/nflverse/ingest";
import { summarizeWindow, type HourlyWeather } from "../../lib/weather/openMeteo";
import { gameStadiumId, weatherReachesField } from "../../lib/weather/nflStadiums";
import { weatherInput, type GameWeatherInput } from "../../lib/projections/weather";
import { mergeCallerRows, PLAY_CALLER_SEED, type PlayCallerRow } from "../../lib/projections/playCallers";
import { DEFAULT_CONTEXT, inexperiencedQbPrior, type ContextParams, type TeamGameContext } from "../../lib/projections/teamContext";
import { buildTeamContexts } from "../../lib/projections/contextRun";
import { dbUrl, queryJson, WEATHER_DIR } from "./history";

const fileCache = new Map<string, HourlyWeather | null>();
function hourlyFile(file: string): HourlyWeather | null {
  if (!fileCache.has(file)) {
    fileCache.set(file, fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as { hourly: HourlyWeather }).hourly : null);
  }
  return fileCache.get(file)!;
}

/** Each game's weather from the archive files (null indoors, or with no file / no hours yet). */
export function archiveWeather(games: readonly GameRow[]): { byGame: Map<string, GameWeatherInput | null>; missing: number } {
  const byGame = new Map<string, GameWeatherInput | null>();
  let missing = 0;
  for (const g of games) {
    const stadium = gameStadiumId(g);
    if (!weatherReachesField(stadium, g.roof) || !stadium || !g.kickoff_at) { byGame.set(g.game_id, null); continue; }
    const kickoff = Date.parse(g.kickoff_at);
    const hourly = hourlyFile(path.join(WEATHER_DIR, stadium, `${g.game_id}.json`)) ?? hourlyFile(path.join(WEATHER_DIR, stadium, `${g.season}.json`));
    const w = hourly ? summarizeWindow(hourly, kickoff) : null;
    if (!w) missing++;
    byGame.set(g.game_id, w ? weatherInput("archive", w) : null);
  }
  return { byGame, missing };
}

/** The user's saved play-caller rows (nfl_play_callers), [] when the table isn't there yet. */
export function savedCallerRows(): PlayCallerRow[] {
  try {
    return queryJson<{ season: number; team: string; from_week: number; caller: string; role: PlayCallerRow["role"]; mentor: string | null; note: string | null }>(dbUrl(),
      "select coalesce(json_agg(t), '[]') from (select season, team, from_week, caller, role, mentor, note from nfl_play_callers) t")
      .map((r) => ({ season: r.season, team: r.team, fromWeek: r.from_week, caller: r.caller, role: r.role, sure: true, mentor: r.mentor, note: r.note }));
  } catch {
    return [];
  }
}

export interface OfflineContext {
  byGame: Map<string, TeamGameContext>;
  params: ContextParams;
  weatherMissing: number;
  callerRows: PlayCallerRow[];
}

/** Every team-game's context from the offline history. `priorFrom`: the player rows the inexperienced-QB prior is taken on. */
export function offlineContext(opts: {
  games: readonly GameRow[]; teamRows: readonly TeamGameRow[]; playerRows: readonly PlayerGameRow[];
  groups: ContextParams["groups"]; priorFrom?: readonly PlayerGameRow[]; saved?: boolean;
}): OfflineContext {
  const { byGame: weather, missing } = archiveWeather(opts.games);
  const callerRows = mergeCallerRows(PLAY_CALLER_SEED, opts.saved === false ? [] : savedCallerRows());
  const params: ContextParams = {
    ...DEFAULT_CONTEXT, groups: [...opts.groups],
    qbPrior: inexperiencedQbPrior(opts.priorFrom ?? opts.playerRows, DEFAULT_CONTEXT.qbPriorBelow),
  };
  const byGame = buildTeamContexts(params, opts.games, opts.teamRows, opts.playerRows, { history: null, callerRows, weather });
  return { byGame, params, weatherMissing: missing, callerRows };
}
