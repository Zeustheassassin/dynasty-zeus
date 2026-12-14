// ============================================================
// NFL draft results into the shared cache (migration 090) — SERVER-ONLY.
// ============================================================
// A finished draft never changes, so a year with round 7 stored is served
// from cfd_draft_picks and never fetched again. An unfinished one (loaded
// during draft weekend, or a year CFD hasn't filled yet) is fetched again at
// most hourly. Writes go through the caller's own client, like the other
// cfd_* caches (any signed-in user may add to them).
//
// D8d (12/13 depth chart picks plan): each pick is stored with the team it
// started with (original_team_id, migration 143) when the caller passes
// `originals` (lib/server/draftPickOriginals.ts). A finished year stored
// without them (the order wasn't final, or the column came later) gets them
// filled once from the stored rows, at most hourly, with no CFD call. Until
// migration 143 is applied, rows are read and written without the column.
// ============================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import type { CfdGet } from "./client";
import { logger } from "../logger";
import {
  DRAFT_PICK_COLS, isCompleteDraft, missingOriginalColumn, selectDraftYear, toDraftPickRow,
  type CfdDraftPick, type DraftPickRow,
} from "../nflDraft";

const log = logger("cfd/draftPicks");
export const DRAFT_REFRESH_MS = 3_600_000;
const UPSERT_CHUNK = 500;
/** The first draft whose picks a depth chart can be tied to (D8c shipped in December 2026). */
export const ORIGINALS_FROM_YEAR = 2027;

/** overall → the team the pick started with (null = not told); null when it can't be worked out now. */
export type OriginalsOf = (rows: readonly DraftPickRow[]) => Promise<Map<number, number | null> | null>;

export interface DraftYearLoad {
  picks: DraftPickRow[];
  /** CFD was called this time. */
  fetched: boolean;
  /** CFD's calls left this month, when it was called. */
  remaining: number | null;
}

async function readYear(supabase: SupabaseClient, year: number): Promise<DraftPickRow[]> {
  const { data, error } = await selectDraftYear<DraftPickRow>(supabase, year, DRAFT_PICK_COLS);
  if (error) throw new Error(error.message);
  return data ?? [];
}

/** Rows into the cache; without the original team when migration 143 isn't applied yet. */
async function writeRows(supabase: SupabaseClient, rows: readonly (DraftPickRow & { fetched_at: string })[]): Promise<void> {
  for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
    const chunk = rows.slice(i, i + UPSERT_CHUNK);
    const { error } = await supabase.from("cfd_draft_picks").upsert(chunk, { onConflict: "year,overall" });
    if (!error) continue;
    if (!missingOriginalColumn(error.message)) throw new Error(error.message);
    const { error: again } = await supabase.from("cfd_draft_picks").upsert(
      chunk.map(({ original_team_id: _o, ...r }) => r), { onConflict: "year,overall" });
    if (again) throw new Error(again.message);
  }
}

/** The rows with their original teams, when `originals` can tell them (else as they were: a failed read of the order
 *  or the page never costs the picks themselves). */
async function withOriginals(rows: DraftPickRow[], originals: OriginalsOf | undefined): Promise<DraftPickRow[]> {
  if (!originals || rows.length === 0 || rows[0].year < ORIGINALS_FROM_YEAR) return rows;
  const m = await originals(rows).catch((e: unknown) => { log.warn("original teams not told", { msg: String(e) }); return null; });
  if (!m || m.size === 0) return rows;
  return rows.map((r) => ({ ...r, original_team_id: m.get(r.overall) ?? null }));
}

/** A finished year stored without original teams (the column is in, every row's is null): fill them, at most hourly. */
async function fillOriginals(supabase: SupabaseClient, stored: DraftPickRow[], originals: OriginalsOf | undefined, now: number): Promise<DraftPickRow[]> {
  try {
    return await fillOriginalsOnce(supabase, stored, originals, now);
  } catch (e) {
    log.warn("original teams not filled", { msg: String(e) });
    return stored;
  }
}

async function fillOriginalsOnce(supabase: SupabaseClient, stored: DraftPickRow[], originals: OriginalsOf | undefined, now: number): Promise<DraftPickRow[]> {
  const year = stored[0]?.year;
  if (!originals || year == null || year < ORIGINALS_FROM_YEAR) return stored;
  if (stored.some((r) => r.original_team_id === undefined || r.original_team_id != null)) return stored;
  const key = `draft-originals:${year}`;
  const { data: logRow, error: logErr } = await supabase.from("cfd_fetch_log").select("fetched_at").eq("key", key).maybeSingle();
  if (logErr) throw new Error(logErr.message);
  const last = logRow?.fetched_at ? Date.parse(logRow.fetched_at as string) : null;
  if (last != null && now - last < DRAFT_REFRESH_MS) return stored;
  const filled = await withOriginals(stored, originals);
  const stamp = new Date(now).toISOString();
  const told = filled.filter((r) => r.original_team_id != null).length;
  if (told) await writeRows(supabase, filled.map((r) => ({ ...r, fetched_at: stamp })));
  const { error: writeLogErr } = await supabase.from("cfd_fetch_log").upsert({ key, fetched_at: stamp, rows: told, calls_remaining: null }, { onConflict: "key" });
  if (writeLogErr) throw new Error(writeLogErr.message);
  return told ? filled : stored;
}

/** A year's picks: from the cache, fetched from CFD first when unfinished and not fetched in the last hour. */
export async function loadDraftYear(
  supabase: SupabaseClient, get: CfdGet | null, year: number, now = Date.now(), originals?: OriginalsOf,
): Promise<DraftYearLoad> {
  const stored = await readYear(supabase, year);
  if (isCompleteDraft(stored)) return { picks: await fillOriginals(supabase, stored, originals, now), fetched: false, remaining: null };
  if (!get) return { picks: stored, fetched: false, remaining: null };

  const key = `draft:${year}`;
  const { data: logRow, error: logErr } = await supabase.from("cfd_fetch_log").select("fetched_at").eq("key", key).maybeSingle();
  if (logErr) throw new Error(logErr.message);
  const last = logRow?.fetched_at ? Date.parse(logRow.fetched_at as string) : null;
  if (last != null && now - last < DRAFT_REFRESH_MS) return { picks: stored, fetched: false, remaining: null };

  const res = await get<CfdDraftPick[]>("/draft/picks", { year });
  const rows = await withOriginals((Array.isArray(res.body) ? res.body : [])
    .map(toDraftPickRow)
    .filter((r): r is DraftPickRow => r != null && r.year === year)
    .sort((a, b) => a.overall - b.overall), originals);
  const stamp = new Date(now).toISOString();
  await writeRows(supabase, rows.map((r) => ({ ...r, fetched_at: stamp })));
  const { error: writeLogErr } = await supabase.from("cfd_fetch_log").upsert(
    { key, fetched_at: stamp, rows: rows.length, calls_remaining: res.remaining }, { onConflict: "key" },
  );
  if (writeLogErr) throw new Error(writeLogErr.message);
  return { picks: rows.length ? rows : stored, fetched: true, remaining: res.remaining };
}
