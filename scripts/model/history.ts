// ============================================================
// Offline history for the projection model's fits and backtests: readers
// for .model-data (git-ignored; written by fetch-nfl-history.ts and
// fetch-rotowire-history.ts) and the rolling folds every backtest uses.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import type { DepthChartRow, PlayerGameRow, PlayerIdRow, GameRow, TeamGameRow } from "../../lib/nflverse/ingest";
import { isReportPosition, type PoolDepth, type ReportPosition } from "../../lib/projections/reportCard";

export const MODEL_DATA = path.resolve(__dirname, "../../.model-data");
export const NFLVERSE_DIR = path.join(MODEL_DATA, "nflverse");
export const ROTOWIRE_DIR = path.join(MODEL_DATA, "rotowire");
export const BACKTEST_DIR = path.join(MODEL_DATA, "backtest");

/** The first season with offline history (veterans; rookies start 2015 later). */
export const HISTORY_FROM = 2018;

const readJson = <T>(file: string): T => JSON.parse(fs.readFileSync(file, "utf8")) as T;

function nflverseFile<T>(season: number, name: string): T[] {
  const file = path.join(NFLVERSE_DIR, String(season), `${name}.json`);
  if (!fs.existsSync(file)) throw new Error(`${file} missing: run npx jiti scripts/model/fetch-nfl-history.ts ${season} ${season}`);
  return readJson<T[]>(file);
}

export const loadPlayerGames = (season: number) => nflverseFile<PlayerGameRow>(season, "player_games");
export const loadPlayerIds = (season: number) => nflverseFile<PlayerIdRow>(season, "ids");
export const loadGames = (season: number) => nflverseFile<GameRow>(season, "games");
export const loadTeamGames = (season: number) => nflverseFile<TeamGameRow>(season, "team_games");
export const loadDepthCharts = (season: number) => nflverseFile<DepthChartRow>(season, "depth_charts");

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
  /** variant → week → Sleeper id → stat line. */
  variants: Record<"alone" | "vegas", Record<string, Record<string, Record<string, number>>>>;
}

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
  const env = fs.readFileSync(path.resolve(__dirname, "../../.env.local"), "utf8");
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
