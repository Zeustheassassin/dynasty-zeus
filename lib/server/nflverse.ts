// ============================================================
// nflverse files: download + read (SERVER-ONLY; stage 2 of the
// 2026-11-29 prediction-model plan)
// ============================================================
// Every file is read as parquet with only the columns asked for (the
// play-by-play is 13 MB as parquet vs 59 MB of CSV; read in ~0.5 s at
// ~500 MB peak, checked 2026-11-29), through parquet-wasm + Apache Arrow as
// the contracts cron does (lib/server/nflContracts.ts explains why not a
// pure-JS reader). Date columns come back as epoch ms from Arrow and are
// turned into ISO dates here, so parsers see the same text a CSV gives.
// No Data Cache (files are past its 2 MB limit; the cron runs daily).
// The season lines (lib/server/nflSeasonLines.ts) still read their CSV.
// ============================================================

import { readParquet, readSchema } from "parquet-wasm/node";
import { DataType, tableFromIPC } from "apache-arrow";
import type { NflverseTable } from "../nflverse/table";

export const NFLVERSE_BASE_URL = "https://github.com/nflverse/nflverse-data/releases/download";
const USER_AGENT = "dynastyzeus-model-data/1.0 (weekly NFL data for a private dynasty app)";
const FETCH_TIMEOUT_MS = 60_000;

/** Release paths of the files the model reads. */
export const NFLVERSE_FILES = {
  playerWeek: (season: number) => `stats_player/stats_player_week_${season}.parquet`,
  teamWeek: (season: number) => `stats_team/stats_team_week_${season}.parquet`,
  snapCounts: (season: number) => `snap_counts/snap_counts_${season}.parquet`,
  rosters: (season: number) => `weekly_rosters/roster_weekly_${season}.parquet`,
  injuries: (season: number) => `injuries/injuries_${season}.parquet`,
  depthCharts: (season: number) => `depth_charts/depth_charts_${season}.parquet`,
  pbp: (season: number) => `pbp/play_by_play_${season}.parquet`,
  schedule: () => "schedules/games.parquet",
  /** Every NFL draft pick since 1980 (the rookie model, stage 16). */
  draftPicks: () => "draft_picks/draft_picks.parquet",
  combine: () => "combine/combine.parquet",
} as const;

/** A parquet file's bytes as a table of the asked columns (missing ones are skipped; all when omitted). */
export function parquetTable(bytes: Uint8Array, columns?: readonly string[]): NflverseTable {
  const schema = tableFromIPC(readSchema(bytes).intoIPCStream()).schema;
  const present = columns ? columns.filter((c) => schema.fields.some((f) => f.name === c)) : undefined;
  const table = tableFromIPC(readParquet(bytes, present ? { columns: [...present] } : undefined).intoIPCStream());
  const fields = new Map(table.schema.fields.map((f) => [f.name, f]));
  return {
    numRows: table.numRows,
    columns: table.schema.fields.map((f) => f.name),
    column(name) {
      const child = table.getChild(name);
      const field = fields.get(name);
      if (!child || !field) return null;
      if (DataType.isDate(field.type)) {
        return (i) => { const v = child.get(i); return v == null ? null : new Date(Number(v)).toISOString().slice(0, 10); };
      }
      if (DataType.isTimestamp(field.type)) {
        return (i) => { const v = child.get(i); return v == null ? null : new Date(Number(v)).toISOString(); };
      }
      return (i) => child.get(i);
    },
  };
}

/** One release file's bytes. Throws on a non-200 or timeout. */
export async function fetchNflverseBytes(path: string, fetchFn: typeof fetch = fetch): Promise<Uint8Array> {
  const res = await fetchFn(`${NFLVERSE_BASE_URL}/${path}`, {
    headers: { "User-Agent": USER_AGENT },
    cache: "no-store",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`nflverse ${path} answered ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** A release file as a table of the asked columns. */
export async function loadNflverseTable(path: string, columns?: readonly string[], fetchFn: typeof fetch = fetch): Promise<NflverseTable> {
  return parquetTable(await fetchNflverseBytes(path, fetchFn), columns);
}
