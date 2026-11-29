// ============================================================
// nflverse tables: one read surface for CSV and parquet files
// ============================================================
// Stage 2 of the 2026-11-29 prediction-model plan reads about ten nflverse
// files (weekly player and team stats, schedules, injuries, snap counts,
// rosters, depth charts, play-by-play). Small files come as CSV, the big ones
// (play-by-play ~59 MB raw, depth charts ~82 MB raw) as parquet with only the
// needed columns (lib/server/nflverse.ts). Both land in this one shape, so
// every parser in lib/nflverse reads either, and the season lines
// (lib/helpers/nflSeasonLines.ts) share the weekly-stats parser.
// Missing values: CSV "NA" / "" and parquet nulls both read as null. Pure.
// ============================================================

import { parseCsv } from "../nflContracts";

export interface NflverseTable {
  readonly numRows: number;
  readonly columns: readonly string[];
  /** A reader for one column, or null when the file doesn't have it. */
  column(name: string): ((row: number) => unknown) | null;
}

/** A CSV file (header row first) as a table. */
export function csvTable(text: string): NflverseTable {
  const rows = parseCsv(text);
  const header = rows[0] ?? [];
  // A trailing newline leaves one empty row behind.
  const body = rows.slice(1).filter((r) => !(r.length === 1 && r[0] === ""));
  const index = new Map(header.map((h, i) => [h, i]));
  return {
    numRows: body.length,
    columns: header,
    column(name) {
      const i = index.get(name);
      return i == null ? null : (row) => body[row]?.[i];
    },
  };
}

/** A table from plain objects (tests, offline scripts). */
export function objectTable(rows: readonly Record<string, unknown>[]): NflverseTable {
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const known = new Set(columns);
  return {
    numRows: rows.length,
    columns,
    column(name) {
      return known.has(name) ? (row) => rows[row]?.[name] : null;
    },
  };
}

const NULL_READER = () => null;
/** A column reader that reads null when the column is missing. */
export const columnOrNull = (t: NflverseTable, name: string): ((row: number) => unknown) => t.column(name) ?? NULL_READER;

/** A cell as a number: null for NA, empty, missing or non-numeric. */
export function cellNum(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "string") {
    const s = v.trim();
    if (!s || s === "NA") return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  if (typeof v === "boolean") return v ? 1 : 0;
  return null;
}

/** A cell as text: null for NA, empty or missing. */
export function cellStr(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s && s !== "NA" ? s : null;
}

/** A cell as a whole number (rounded), or null. */
export function cellInt(v: unknown): number | null {
  const n = cellNum(v);
  return n == null ? null : Math.round(n);
}
