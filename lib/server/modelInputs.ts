// ============================================================
// Server-only: the projection model's inputs from Supabase (migration 112's
// tables), for the projection-model cron. This season and the one before,
// a page at a time with a few pages in flight; PFF rows come back with just
// the counts the roles read (pffRoles.ts), not PFF's whole report.
// ============================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import type { DepthChartRow, GameRow, PlayerGameRow, TeamGameRow } from "../nflverse/ingest";
import { PFF_ROLE_REPORTS, pffRoleIndex, type PffRoleRow } from "../projections/pffRoles";
import type { ModelInputs, ReportDetail } from "../projections/modelRun";
import type { ContextSources } from "../projections/contextRun";
import { callerRowFromDb, mergeCallerRows, PLAY_CALLER_SEED, type PlayCallerDbRow, type PlayCallerRow } from "../projections/playCallers";
import type { ContextHistory } from "../projections/teamContext";
import type { WeatherClimate } from "../projections/weather";
import { modelWeatherByGame, type GameWeatherRow } from "../projections/weatherRows";
import { selectAll, selectAllParallel } from "../supabasePages";

const PLAYER_GAME_COLUMNS = "season, week, gsis_id, game_id, team, opponent, position, name, sleeper_id, offense_snaps, offense_pct, st_snaps, stats, usage";
/** PFF counts the roles read, as aliases (`stats->key` returns the JSON number). */
const PFF_FIELDS = {
  pass: "snap_counts_total_pass", run: "snap_counts_total_run", route: "snap_counts_pass_route",
  slot: "slot_snaps", wide: "wide_snaps", inline: "inline_snaps",
  // Stage 7: receivers vs man / zone (receiving_scheme), the defense's man / zone coverage snaps (coverage_scheme).
  man_routes: "man_routes", man_targets: "man_targets", zone_routes: "zone_routes", zone_targets: "zone_targets",
  man_cov: "man_snap_counts_coverage", zone_cov: "zone_snap_counts_coverage",
} as const;
const PFF_COLUMNS: string = `season, week, team, gsis_id, report, position, ${Object.entries(PFF_FIELDS).map(([alias, key]) => `${alias}:stats->${key}`).join(", ")}`;

type PffSlimRow = { season: number; week: number; team: string | null; gsis_id: string | null; report: string; position: string | null }
  & Partial<Record<keyof typeof PFF_FIELDS, number | null>>;

export interface PffGameState {
  season: number;
  week: number;
  fetched_at: string | null;
}

export interface LoadedModelInputs extends ModelInputs {
  /** nfl_pff_games for both seasons: which games PFF has been read for. */
  pffGames: PffGameState[];
  ms: number;
}

export async function loadModelInputs(db: SupabaseClient, season: number): Promise<LoadedModelInputs> {
  const t0 = Date.now();
  const seasons = [season - 1, season];
  const count = (table: string, reports?: readonly string[]) => () => {
    const q = db.from(table).select("*", { count: "exact", head: true }).in("season", seasons);
    return reports ? q.in("report", [...reports]) : q;
  };

  const [rows, games, teamRows, charts, pffRows, ids, pffGames] = await Promise.all([
    selectAllParallel<PlayerGameRow>(count("nfl_player_games"), (from, to) =>
      db.from("nfl_player_games").select(PLAYER_GAME_COLUMNS).in("season", seasons).order("season").order("week").order("gsis_id").range(from, to)),
    selectAll<GameRow>((from, to) => db.from("nfl_games").select("*").in("season", seasons).order("game_id").range(from, to)),
    selectAll<TeamGameRow>((from, to) =>
      db.from("nfl_team_games").select("game_id, team, season, week, opponent, is_home, points_for, points_against, box, pbp")
        .in("season", seasons).order("game_id").order("team").range(from, to)),
    selectAll<DepthChartRow>((from, to) =>
      db.from("nfl_depth_charts").select("season, week, team, taken_at, chart").in("season", seasons).order("season").order("week").order("team").range(from, to)),
    selectAllParallel<PffSlimRow>(count("nfl_pff_player_games", PFF_ROLE_REPORTS), (from, to) =>
      db.from("nfl_pff_player_games").select(PFF_COLUMNS).in("season", seasons).in("report", [...PFF_ROLE_REPORTS])
        .order("pff_game_id").order("report").order("pff_player_id").range(from, to).overrideTypes<PffSlimRow[], { merge: false }>()),
    // rookie_year / draft_number: this season's rookies and their picks (stage 16, the weekly rookie factors).
    selectAll<{ gsis_id: string; sleeper_id: string | null; rookie_year: number | null; draft_number: number | null }>((from, to) =>
      db.from("nfl_player_ids").select("gsis_id, sleeper_id, rookie_year, draft_number").not("sleeper_id", "is", null).order("gsis_id").range(from, to)),
    selectAll<PffGameState>((from, to) =>
      db.from("nfl_pff_games").select("season, week, fetched_at").in("season", seasons).order("pff_game_id").range(from, to)),
  ]);

  const roleRows: PffRoleRow[] = pffRows.map((r) => {
    const stats: Record<string, number> = {};
    for (const [alias, key] of Object.entries(PFF_FIELDS)) {
      const v = r[alias as keyof typeof PFF_FIELDS];
      if (typeof v === "number" && Number.isFinite(v)) stats[key] = v;
    }
    return { season: r.season, week: r.week, team: r.team, gsis: r.gsis_id, report: r.report, position: r.position, stats };
  });

  return {
    season, rows, games, teamRows, charts, pff: pffRoleIndex(roleRows), ids, pffGames, ms: Date.now() - t0,
  };
}

/** The week's injury report: gsis → status (Out / Doubtful / Questionable / null). */
/** The week's injury report: gsis → status, last practice and injury (the availability model reads all three, stage 9),
 *  and his team (a status row says that team's game statuses are posted: LiveWeekInput.reportAsOf). */
export async function loadInjuryReport(db: SupabaseClient, season: number, week: number): Promise<Map<string, ReportDetail>> {
  if (week < 1) return new Map();
  const rows = await selectAll<{ gsis_id: string } & ReportDetail>((from, to) =>
    db.from("nfl_injury_reports").select("gsis_id, team, report_status, practice_status, report_primary, practice_primary")
      .eq("season", season).eq("week", week).order("gsis_id").range(from, to));
  return new Map(rows.map(({ gsis_id, ...r }) => [gsis_id, r]));
}

/** ESPN athlete id → gsis (nfl_player_ids), for ESPN's inactive list (stage 9). */
export async function loadEspnIds(db: SupabaseClient): Promise<Map<string, string>> {
  const rows = await selectAll<{ gsis_id: string; espn_id: string }>((from, to) =>
    db.from("nfl_player_ids").select("gsis_id, espn_id").not("espn_id", "is", null).order("gsis_id").range(from, to));
  return new Map(rows.map((r) => [String(r.espn_id), r.gsis_id]));
}

// ── Stage 8: the team layer's context ────────────────────────

const missingTable = (message: string) => /does not exist|schema cache|could not find/i.test(message);

/** The user's play-caller rows (migration 115); `missing` when the table isn't there yet. */
export async function loadSavedCallers(db: SupabaseClient): Promise<{ rows: PlayCallerRow[]; missing: boolean }> {
  const { data, error } = await db.from("nfl_play_callers").select("season, team, from_week, caller, role, mentor, note, updated_at").order("season").order("team").order("from_week");
  if (error) {
    if (missingTable(error.message)) return { rows: [], missing: true };
    throw new Error(`nfl_play_callers read failed: ${error.message}`);
  }
  return { rows: ((data ?? []) as PlayCallerDbRow[]).map(callerRowFromDb), missing: false };
}

export interface LoadedContext {
  sources: ContextSources;
  notes: { weatherTable: boolean; savedWeather: number; forecastGames: number; climateGames: number; callerTable: boolean; savedCallers: number };
}

/**
 * The context sources for a run: each game's weather (saved forecast / archive, else the climate), the play-caller
 * table (built in + the user's rows), older seasons' QB and caller sums (shipped). Missing tables (migration 115
 * not applied) read as none saved.
 */
export async function loadContextSources(
  db: SupabaseClient, inputs: Pick<ModelInputs, "season" | "games">, history: ContextHistory | null, climate: WeatherClimate | null, now: number
): Promise<LoadedContext> {
  const [weatherRes, callers] = await Promise.all([
    db.from("nfl_game_weather").select("game_id, source, temp_f, wind_mph, gust_mph, precip_in, snow_in, precip_prob, weather_code").eq("season", inputs.season),
    loadSavedCallers(db),
  ]);
  let saved: GameWeatherRow[] = [];
  let weatherTable = true;
  if (weatherRes.error) {
    if (!missingTable(weatherRes.error.message)) throw new Error(`nfl_game_weather read failed: ${weatherRes.error.message}`);
    weatherTable = false;
  } else saved = (weatherRes.data ?? []) as GameWeatherRow[];
  const games = inputs.games.filter((g) => g.season === inputs.season);
  const weather = modelWeatherByGame(games, saved, climate, now);
  const values = [...weather.values()];
  return {
    sources: { history, callerRows: mergeCallerRows(PLAY_CALLER_SEED, callers.rows), weather },
    notes: {
      weatherTable, savedWeather: saved.length, forecastGames: values.filter((w) => w?.source === "forecast").length,
      climateGames: values.filter((w) => w?.source === "climate").length, callerTable: !callers.missing, savedCallers: callers.rows.length,
    },
  };
}
