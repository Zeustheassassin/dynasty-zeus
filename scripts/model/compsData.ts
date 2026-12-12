// ============================================================
// Offline: the account's charted games and plays for the player comps
// fingerprint (player comps C1, 2026-12-11). Read by fit-player-comps.ts.
// Nothing is written to the database.
// ============================================================
// Read from Supabase read-only (psql inside BEGIN TRANSACTION READ ONLY,
// SUPABASE_DB_URL in .env.local) and kept in .model-data/comps/ (git-ignored:
// it is the user's charting). The rows are the ones the Scouting hub loads,
// in the same shapes: scouting_games, rb_plays / qb_plays / te_plays, and for
// WR the per-game views (prospect_game_route_cells 058, prospect_game_alignment
// 060, prospect_game_route_counts and prospect_game_route_tag_cells 064), so
// the fit reads a prospect exactly as the app will.
//
// The account is the one with the most prospects (the visual-check account
// has four).
// ============================================================
import fs from "node:fs";
import path from "node:path";
import type { ProspectGameAlignmentRow, ProspectGameRouteCellsRow, ProspectGameRouteTagCellsRow, ProspectRouteStatsRow } from "../../lib/scouting/aggregateMerge";
import type { PffGameRow, PffSeasonRow } from "../../lib/pff/stats";
import type { ProspectGameRouteCountsRow } from "../../lib/scouting/chartedComponents";
import type { Prospect, QBPlay, RBPlay, ScoutingGame, TEPlay } from "../../lib/types";
import { MODEL_DATA, dbUrl, queryJson, writeJson } from "./history";

export const COMPS_DIR = path.join(MODEL_DATA, "comps");
const FILE = path.join(COMPS_DIR, "charting.json");

export type CompsProspect = Pick<Prospect, "id" | "name" | "position" | "school" | "draft_class_year">;
export type CompsGame = Pick<ScoutingGame, "id" | "prospect_id" | "season_year" | "opponent" | "created_at">;

export interface CompsCharting {
  fetchedAt: string;
  prospects: CompsProspect[];
  games: CompsGame[];
  rbPlays: RBPlay[];
  qbPlays: QBPlay[];
  tePlays: TEPlay[];
  routeCells: ProspectGameRouteCellsRow[];
  alignment: ProspectGameAlignmentRow[];
  routeCounts: ProspectGameRouteCountsRow[];
  routeTagCells: ProspectGameRouteTagCellsRow[];
}

const ACCOUNT = "(select user_id from prospects group by user_id order by count(*) desc limit 1)";
const MINE = `(select id from prospects where user_id = ${ACCOUNT})`;
const MY_GAMES = `(select id from scouting_games where prospect_id in ${MINE})`;
const rows = (select: string) => `select coalesce(json_agg(t), '[]'::json) from (${select}) t`;

/** The account's charting: the saved copy, or a fresh read with `refresh` (or when there is none). */
export function loadCompsCharting(refresh = false): CompsCharting {
  if (!refresh && fs.existsSync(FILE)) return JSON.parse(fs.readFileSync(FILE, "utf8")) as CompsCharting;
  const url = dbUrl();
  const q = <T>(select: string) => queryJson<T>(url, rows(select));
  const data: CompsCharting = {
    fetchedAt: new Date().toISOString(),
    prospects: q(`select id, name, position, school, draft_class_year from prospects where user_id = ${ACCOUNT}`),
    games: q(`select id, prospect_id, season_year, opponent, created_at from scouting_games where prospect_id in ${MINE}`),
    rbPlays: q(`select * from rb_plays where game_id in ${MY_GAMES}`),
    qbPlays: q(`select * from qb_plays where game_id in ${MY_GAMES}`),
    tePlays: q(`select * from te_plays where game_id in ${MY_GAMES}`),
    routeCells: q(`select prospect_id, game_id, cells from prospect_game_route_cells where prospect_id in ${MINE}`),
    alignment: q(`select prospect_id, game_id, snaps, slot_on, slot_off, left_on, left_off, right_on, right_off, backfield from prospect_game_alignment where prospect_id in ${MINE}`),
    routeCounts: q(`select * from prospect_game_route_counts where prospect_id in ${MINE}`),
    routeTagCells: q(`select prospect_id, game_id, cells from prospect_game_route_tag_cells where prospect_id in ${MINE}`),
  };
  writeJson(FILE, data);
  return data;
}

// ── What the role buckets read on top of the charting (player comps C4) ──
// The whole prospect and game rows (height, weight, the draft pick; season,
// PFF link, sample flags), prospect_route_stats, and the PFF rows over his
// charted games (prospect_game_pff, prospect_season_pff), so roleFits.ts can
// be run offline exactly as the hub runs it.
const ROLE_FILE = path.join(COMPS_DIR, "roles.json");

export interface CompsRoleData {
  fetchedAt: string;
  prospects: Prospect[];
  games: ScoutingGame[];
  routeStats: ProspectRouteStatsRow[];
  pffGames: PffGameRow[];
  pffSeasons: PffSeasonRow[];
}

export function loadCompsRoleData(refresh = false): CompsRoleData {
  if (!refresh && fs.existsSync(ROLE_FILE)) return JSON.parse(fs.readFileSync(ROLE_FILE, "utf8")) as CompsRoleData;
  const url = dbUrl();
  const q = <T>(select: string) => queryJson<T>(url, rows(select));
  const data: CompsRoleData = {
    fetchedAt: new Date().toISOString(),
    prospects: q(`select * from prospects where user_id = ${ACCOUNT}`),
    games: q(`select * from scouting_games where prospect_id in ${MINE}`),
    routeStats: q(`select * from prospect_route_stats where prospect_id in ${MINE}`),
    pffGames: q(`select * from prospect_game_pff where prospect_id in ${MINE}`),
    pffSeasons: q(`select * from prospect_season_pff where prospect_id in ${MINE}`),
  };
  writeJson(ROLE_FILE, data);
  return data;
}
