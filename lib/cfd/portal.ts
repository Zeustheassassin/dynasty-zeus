// ============================================================
// The transfer portal list into the shared cache (migration 140) — SERVER-ONLY.
// ============================================================
// CollegeFootballData's /player/portal is one list a season (about 4,700
// players by the end of a cycle; a quarter of them QB / RB / WR / TE). It
// changes daily through December and January (new entries, schools picked,
// withdrawals), so a season's list is fetched again when it is half a day
// old, or an hour old when the user asks for a fresh read: at most a few
// calls a day against CFD's ~1,000 a month. Only the skill rows are kept.
//
// A row CFD has dropped keeps its older fetched_at; a read returns only the
// rows stamped at or after the last full fetch, so a dropped row goes away
// without a delete (users can't delete from the shared caches). Writes go
// through the caller's own client, like the other cfd_* caches.
// ============================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import type { CfdGet } from "./client";
import { toPortalRows, type PortalResponse, type PortalRow } from "../scouting/collegeStatus";

export const PORTAL_REFRESH_MS = 12 * 3_600_000;
export const PORTAL_FRESH_MS = 3_600_000;
const COLS = "season,player_key,first_name,last_name,position,origin,destination,transfer_date,eligibility";
const UPSERT_CHUNK = 500;
const PAGE = 1000;

interface StoredRow extends Omit<PortalRow, "key"> { player_key: string }

async function readSeason(supabase: SupabaseClient, season: number, since: string | null): Promise<PortalRow[]> {
  if (!since) return [];
  const all: PortalRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from("cfd_transfer_portal").select(COLS)
      .eq("season", season).gte("fetched_at", since).order("player_key").range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as StoredRow[]) {
      const { player_key, ...rest } = r;
      all.push({ ...rest, key: player_key });
    }
    if (!data || data.length < PAGE) return all;
  }
}

/**
 * A season's portal rows: from the cache, fetched from CFD first when the
 * list is older than half a day (an hour with `fresh`). Without a CFD key the
 * cache is served as it is.
 */
export async function loadPortalSeason(
  supabase: SupabaseClient, get: CfdGet | null, season: number, opts: { fresh?: boolean; now?: number } = {},
): Promise<PortalResponse> {
  const now = opts.now ?? Date.now();
  const key = `portal:${season}`;
  const { data: logRow, error: logErr } = await supabase.from("cfd_fetch_log").select("fetched_at").eq("key", key).maybeSingle();
  if (logErr) throw new Error(logErr.message);
  const lastIso = (logRow?.fetched_at as string | undefined) ?? null;
  const last = lastIso ? Date.parse(lastIso) : null;
  const stale = last == null || now - last > (opts.fresh ? PORTAL_FRESH_MS : PORTAL_REFRESH_MS);
  if (!get || !stale) {
    return { season, rows: await readSeason(supabase, season, lastIso), fetchedAt: lastIso, fetched: false, remaining: null };
  }

  // Before spending a CFD call: the table must be there to keep the answer (migration 140).
  const { error: probeErr } = await supabase.from("cfd_transfer_portal").select("season").limit(1);
  if (probeErr) throw new Error(probeErr.message);

  const res = await get<unknown>("/player/portal", { year: season });
  const rows = toPortalRows(res.body, season);
  // An empty answer for a season that had rows is a bad read, not an empty portal: keep what is stored.
  if (rows.length === 0 && lastIso) {
    return { season, rows: await readSeason(supabase, season, lastIso), fetchedAt: lastIso, fetched: false, remaining: res.remaining };
  }
  const stamp = new Date(now).toISOString();
  for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
    const chunk = rows.slice(i, i + UPSERT_CHUNK).map(({ key: player_key, ...r }) => ({ ...r, player_key, fetched_at: stamp }));
    const { error } = await supabase.from("cfd_transfer_portal").upsert(chunk, { onConflict: "season,player_key" });
    if (error) throw new Error(error.message);
  }
  const { error: writeLogErr } = await supabase.from("cfd_fetch_log").upsert(
    { key, fetched_at: stamp, rows: rows.length, calls_remaining: res.remaining }, { onConflict: "key" },
  );
  if (writeLogErr) throw new Error(writeLogErr.message);
  return { season, rows, fetchedAt: stamp, fetched: true, remaining: res.remaining };
}
