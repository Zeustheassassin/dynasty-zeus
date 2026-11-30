// ============================================================
// Server-only: the projection model's inputs from Supabase (migration 112's
// tables), for the projection-model cron. This season and the one before,
// a page at a time with a few pages in flight; PFF rows come back with just
// the counts the roles read (pffRoles.ts), not PFF's whole report.
// ============================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import type { DepthChartRow, GameRow, PlayerGameRow, TeamGameRow } from "../nflverse/ingest";
import { PFF_ROLE_REPORTS, pffRoleIndex, type PffRoleRow } from "../projections/pffRoles";
import type { ModelInputs } from "../projections/modelRun";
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
    selectAll<{ gsis_id: string; sleeper_id: string | null }>((from, to) =>
      db.from("nfl_player_ids").select("gsis_id, sleeper_id").not("sleeper_id", "is", null).order("gsis_id").range(from, to)),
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
export async function loadInjuryReport(db: SupabaseClient, season: number, week: number): Promise<Map<string, string | null>> {
  const rows = await selectAll<{ gsis_id: string; report_status: string | null }>((from, to) =>
    db.from("nfl_injury_reports").select("gsis_id, report_status").eq("season", season).eq("week", week).order("gsis_id").range(from, to));
  return new Map(rows.map((r) => [r.gsis_id, r.report_status]));
}
