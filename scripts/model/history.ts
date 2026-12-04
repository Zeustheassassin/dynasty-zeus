// ============================================================
// Offline history for the projection model's fits and backtests: readers
// for .model-data (git-ignored; written by fetch-nfl-history.ts,
// fetch-pff-history.ts and fetch-rotowire-history.ts) and the rolling folds
// every backtest uses.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import type { DepthChartRow, InjuryRow, PlayerGameRow, PlayerIdRow, GameRow, TeamGameRow } from "../../lib/nflverse/ingest";
import type { RosterStatusRow } from "../../lib/nflverse/weekly";
import { isReportPosition, type PoolDepth, type ReportPosition } from "../../lib/projections/reportCard";
import { PFF_ROLE_REPORTS, type PffRoleRow } from "../../lib/projections/pffRoles";
import type { PffPlayerGameRow } from "../../lib/pff/nflGameRows";

/** A git-ignored file or folder of the checkout: here, else the nearest one above it. A git worktree
 *  (.claude/worktrees/<name>) has none of its own, so its scripts read the main checkout's. */
function checkoutPath(name: string): string {
  const own = path.resolve(__dirname, "../..", name);
  for (let dir = path.dirname(own); ; dir = path.dirname(dir)) {
    const at = path.join(dir, name);
    if (fs.existsSync(at)) return at;
    if (path.dirname(dir) === dir) return own;
  }
}

export const MODEL_DATA = checkoutPath(".model-data");
export const NFLVERSE_DIR = path.join(MODEL_DATA, "nflverse");
export const ROTOWIRE_DIR = path.join(MODEL_DATA, "rotowire");
export const BACKTEST_DIR = path.join(MODEL_DATA, "backtest");
export const WEATHER_DIR = path.join(MODEL_DATA, "weather");

/** The first season with offline history (veterans; rookies start 2015 later). */
export const HISTORY_FROM = 2018;

const readJson = <T>(file: string): T => JSON.parse(fs.readFileSync(file, "utf8")) as T;

function nflverseFile<T>(season: number, name: string): T[] {
  const file = path.join(NFLVERSE_DIR, String(season), `${name}.json`);
  if (!fs.existsSync(file)) throw new Error(`${file} missing: run npx jiti scripts/model/fetch-nfl-history.ts ${season} ${season}`);
  return readJson<T[]>(file);
}

// ── PFF (fetch-pff-history.ts) ───────────────────────────────

export const PFF_DIR = path.join(MODEL_DATA, "pff");

/** One saved game (.model-data/pff/<season>/<week>-<pffGameId>.json). */
export interface PffHistoryGame {
  pffGameId: number;
  season: number;
  week: number;
  start: string | null;
  awayTeam: string | null;
  homeTeam: string | null;
  reports: Partial<Record<string, PffPlayerGameRow[]>>;
  errors?: Record<string, string>;
}

/** PFF player id → gsis id, from the nflverse rosters of the given seasons (first seen wins). */
export function pffIdIndex(seasons: readonly number[]): Map<number, string> {
  const out = new Map<number, string>();
  for (const s of seasons) for (const p of loadPlayerIds(s)) if (p.pff_id != null && !out.has(p.pff_id)) out.set(p.pff_id, p.gsis_id);
  return out;
}

/** One season's PFF offense + receiving rows (what pffRoleIndex reads); [] when the season wasn't downloaded. */
export function loadPffRoleRows(season: number, byPff: ReadonlyMap<number, string>): PffRoleRow[] {
  const dir = path.join(PFF_DIR, String(season));
  if (!fs.existsSync(dir)) return [];
  const out: PffRoleRow[] = [];
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    const g = readJson<PffHistoryGame>(path.join(dir, f));
    for (const report of PFF_ROLE_REPORTS) {
      for (const r of g.reports[report] ?? []) {
        out.push({ season: g.season, week: g.week, team: r.team, gsis: byPff.get(r.playerId) ?? null, report, position: r.position, stats: r.stats });
      }
    }
  }
  return out;
}

export const loadPlayerGames = (season: number) => nflverseFile<PlayerGameRow>(season, "player_games");
export const loadPlayerIds = (season: number) => nflverseFile<PlayerIdRow>(season, "ids");
export const loadGames = (season: number) => nflverseFile<GameRow>(season, "games");
export const loadTeamGames = (season: number) => nflverseFile<TeamGameRow>(season, "team_games");
export const loadDepthCharts = (season: number) => nflverseFile<DepthChartRow>(season, "depth_charts");
export const loadInjuries = (season: number) => nflverseFile<InjuryRow>(season, "injuries");
/** Each week's roster status (fetch-nfl-history.ts, stage 9). */
export const loadRosterStatus = (season: number) => nflverseFile<RosterStatusRow>(season, "roster_status");

/** A player-game counts as played with offensive snaps or any stat. */
export const playedGame = (g: Pick<PlayerGameRow, "offense_snaps" | "stats">) =>
  (g.offense_snaps ?? 0) > 0 || Object.keys(g.stats ?? {}).length > 0;

/** nflverse's FB is a Sleeper RB. */
export const reportPosition = (pos: string | null | undefined): ReportPosition | null => {
  const p = pos === "FB" ? "RB" : pos;
  return isReportPosition(p) ? p : null;
};

// ── RotoWire (Sleeper's projection archive) ──────────────────

export interface RotowireRow {
  id: string;
  pos: string;
  team: string | null;
  stats: Record<string, number>;
}

export interface RotowireSeason {
  season: number;
  fetchedAt: string;
  /** week → the players RotoWire projected any volume for (QB / RB / WR / TE). */
  weeks: Record<string, RotowireRow[]>;
}

export const rotowireFile = (season: number) => path.join(ROTOWIRE_DIR, `${season}.json`);

export function loadRotowire(season: number): RotowireSeason {
  const file = rotowireFile(season);
  if (!fs.existsSync(file)) throw new Error(`${file} missing: run npx jiti scripts/model/fetch-rotowire-history.ts ${season} ${season}`);
  return readJson<RotowireSeason>(file);
}

// ── The player layer's test seasons (fit-player-layer.ts) ────

export interface PlayerLayerSeasonFile {
  builtAt: string;
  season: number;
  trainedOn: number[];
  /** variant → week → Sleeper id → stat line. `vegas_core`: + Vegas with the core split (no share regression),
   *  written while the regression is being judged; `vegas_nodef`: + Vegas without the defense layer (stage 7);
   *  `vegas_no8`: + Vegas with the stage-7 team layer (no weather / QB profile / play-caller context, stage 8).
   *  Stage 9 (availability-backtest.ts): `vegas_pre_rule` / `vegas_pre` before the inactives (the stage-6 rule / the
   *  availability model), `vegas_post` after them, `vegas_usage` who played + the usage multipliers. Stage 10b:
   *  `vegas_pre` / `vegas_post` hold a share back for players the live list misses; `vegas_pre_raw` /
   *  `vegas_post_raw` are the same lines with nothing held back. */
  variants: Record<"alone" | "vegas", Record<string, Record<string, Record<string, number>>>> &
    Partial<Record<ExtraVariant, Record<string, Record<string, Record<string, number>>>>>;
}

export type ExtraVariant =
  "vegas_core" | "vegas_nodef" | "vegas_no8" | "vegas_pre_rule" | "vegas_pre" | "vegas_post" | "vegas_pre_raw" | "vegas_post_raw" | "vegas_usage";

export const playerLayerFile = (season: number) => path.join(BACKTEST_DIR, `player-layer-${season}.json`);

// ── Folds ────────────────────────────────────────────────────

export interface Fold {
  test: number;
  /** Seasons a fit may read: every one before the test season. */
  train: number[];
}

/** Rolling origin: each test season is predicted by a fit on the seasons before it only. */
export function rollingFolds(firstTest: number, lastTest: number, from = HISTORY_FROM): Fold[] {
  const folds: Fold[] = [];
  for (let test = firstTest; test <= lastTest; test++) {
    const train: number[] = [];
    for (let s = from; s < test; s++) train.push(s);
    folds.push({ test, train });
  }
  return folds;
}

/** `--depth=RB:96,WR:120` → a pool cap for those positions (the rest: everyone who played). Null without the flag. */
export function depthArg(args: readonly string[]): PoolDepth | null {
  const arg = args.find((a) => a.startsWith("--depth="));
  if (!arg) return null;
  const depth: PoolDepth = {};
  for (const part of arg.slice("--depth=".length).split(",")) {
    const [pos, n] = part.split(":");
    const p = pos?.trim().toUpperCase();
    if (!isReportPosition(p) || !(Number(n) > 0)) throw new Error(`bad --depth part "${part}" (want e.g. --depth=RB:96,WR:120)`);
    depth[p] = Math.floor(Number(n));
  }
  return depth;
}

// ── Supabase, read-only (psql) ───────────────────────────────

/** SUPABASE_DB_URL from .env.local (never printed). */
export function dbUrl(): string {
  const env = fs.readFileSync(checkoutPath(".env.local"), "utf8");
  const m = /^SUPABASE_DB_URL=(.*)$/m.exec(env);
  if (!m) throw new Error("SUPABASE_DB_URL not in .env.local");
  return m[1].trim().replace(/^["']|["']$/g, "");
}

/** One query whose single column is json_agg(...), inside BEGIN TRANSACTION READ ONLY … ROLLBACK → the array. */
export function queryJson<T>(url: string, sql: string): T[] {
  const res = spawnSync("psql", [url, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1",
    "-c", "begin transaction read only", "-c", sql, "-c", "rollback"], { encoding: "utf8", maxBuffer: 1024 * 1024 * 1024 });
  if (res.status !== 0) throw new Error(`psql failed: ${(res.stderr || "").replace(url, "<db>").slice(0, 500)}`);
  const line = res.stdout.trim();
  return line ? (JSON.parse(line) as T[]) : [];
}

export function writeJson(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data));
}
