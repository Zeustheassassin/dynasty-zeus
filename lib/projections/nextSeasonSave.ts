// ============================================================
// The projection model's next-season save, for the season sims
// (site revamp R6, 2026-12-02)
// ============================================================
// The projection-model cron saves every veteran's (and every drafted
// rookie's) next-season line once a morning in season and once a day
// February to August (projection_outlook_runs / _rows, kind "next";
// app/api/cron/projection-model). Outside the regular season the sims read
// a player's strength from it: the in-app Simulator when Model is on
// (useWinNowValues' nextPpg), and the server's sims always (lib/server/
// simRun.ts: the user's call, 12/02: "Id almost rather not sim if i dont
// have real projections" — with no save to read the server doesn't run).
// Both build their lines with nextSeasonLines, so they read the same
// numbers. Works with either Supabase client.
// ============================================================
import type { SupabaseClient } from "@supabase/supabase-js";
import { selectAll } from "../supabasePages";
import { nextRowFromDb, nextSeasonSummary, rookieStrength, type NextSeasonRow, type OutlookDbRow } from "./outlook";

export interface NextSeasonSave {
  season: number;
  week: number;
  takenAt: string;
  rows: NextSeasonRow[];
}

/**
 * The newest next-season save, or null when none is saved. It is filed under the season just played, so from March
 * (when `season` is the new one, with no games yet) it is read from the season before, as useOutlook reads it.
 * Throws when the read fails.
 */
export async function readNextSeasonSave(db: SupabaseClient, season: number): Promise<NextSeasonSave | null> {
  const { data, error } = await db.from("projection_outlook_runs").select("season, week, taken_at")
    .in("season", [season, season - 1]).eq("kind", "next")
    .order("season", { ascending: false }).order("week", { ascending: false }).limit(1);
  if (error) throw new Error(`projection_outlook_runs read failed: ${error.message}`);
  const run = (data?.[0] as { season: number; week: number; taken_at: string } | undefined) ?? null;
  if (!run) return null;
  const rows = await selectAll<OutlookDbRow>((from, to) => db.from("projection_outlook_rows")
    .select("gsis_id, sleeper_id, name, position, team, data")
    .eq("season", run.season).eq("week", run.week).eq("kind", "next").eq("taken_at", run.taken_at)
    .order("gsis_id").range(from, to));
  return { season: Number(run.season), week: Number(run.week), takenAt: run.taken_at, rows: rows.map(nextRowFromDb) };
}

/** Each player's next-season points per game under a league's scoring, by Sleeper id. A rookie plays the games he's
 *  expected to (rookieStrength), so his weekly strength counts them (prediction model stage 16). */
export function nextSeasonLines(rows: readonly NextSeasonRow[], scoring: Record<string, number>): Map<string, number> {
  const map = new Map<string, number>();
  for (const r of rows) {
    if (!r.sleeperId) continue;
    const s = nextSeasonSummary(r, scoring);
    map.set(r.sleeperId, r.rookie ? rookieStrength(s.ppg, s.games) : s.ppg);
  }
  return map;
}
