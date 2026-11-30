// ============================================================
// Server-only: the week's CB shadow calls (migration 114) with each
// corner's coverage profile, for the projection-model cron (stage 7 of the
// 2026-11-29 prediction-model plan; lib/projections/shadow.ts).
// ============================================================
// Before migration 114 runs, the table isn't there: no calls, and the cron
// carries on (the run's inputs say so).
// ============================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { cornerProfile, type CornerGame, type ShadowCall } from "../projections/shadow";
import { selectAll } from "../supabasePages";

export const SHADOW_TABLE = "projection_shadow_calls";

const isMissingTable = (msg: string) => /does not exist|schema cache|Could not find the table/i.test(msg);

interface CallRow { receiver_gsis: string; defense: string; corner_pff_id: number; corner_name: string | null }

/** The corner counts the profile reads, as aliases (`stats->key` returns the JSON number). */
const CORNER_FIELDS = {
  cov: "snap_counts_coverage", targets: "targets", receptions: "receptions", yards: "yards", corner: "snap_counts_corner", slot: "snap_counts_slot",
} as const;
const CORNER_COLUMNS = `pff_player_id, season, week, ${Object.entries(CORNER_FIELDS).map(([alias, key]) => `${alias}:stats->${key}`).join(", ")}`;
type CornerRow = { pff_player_id: number; season: number; week: number } & Partial<Record<keyof typeof CORNER_FIELDS, number | null>>;

export interface LoadedShadowCalls {
  /** Receiver gsis → the call with the corner's profile before this week. */
  calls: Map<string, ShadowCall>;
  /** Migration 114 hasn't run. */
  missingTable: boolean;
}

export async function loadShadowCalls(db: SupabaseClient, season: number, week: number): Promise<LoadedShadowCalls> {
  const { data, error } = await db.from(SHADOW_TABLE).select("receiver_gsis, defense, corner_pff_id, corner_name").eq("season", season).eq("week", week);
  if (error) {
    if (isMissingTable(error.message)) return { calls: new Map(), missingTable: true };
    throw new Error(`${SHADOW_TABLE} read failed: ${error.message}`);
  }
  const rows = (data ?? []) as CallRow[];
  if (rows.length === 0) return { calls: new Map(), missingTable: false };
  const ids = [...new Set(rows.map((r) => r.corner_pff_id))];
  const games = await selectAll<CornerRow>((from, to) =>
    db.from("nfl_pff_player_games").select(CORNER_COLUMNS).eq("report", "defense").in("season", [season - 1, season]).in("pff_player_id", ids)
      .order("pff_game_id").order("pff_player_id").range(from, to).overrideTypes<CornerRow[], { merge: false }>());
  const byCorner = new Map<number, CornerGame[]>();
  for (const g of games) {
    const stats: Record<string, number> = {};
    for (const [alias, key] of Object.entries(CORNER_FIELDS)) {
      const v = g[alias as keyof typeof CORNER_FIELDS];
      if (typeof v === "number" && Number.isFinite(v)) stats[key] = v;
    }
    const list = byCorner.get(g.pff_player_id);
    if (list) list.push({ season: g.season, week: g.week, stats });
    else byCorner.set(g.pff_player_id, [{ season: g.season, week: g.week, stats }]);
  }
  const calls = new Map<string, ShadowCall>();
  for (const r of rows) {
    calls.set(r.receiver_gsis, {
      receiver: r.receiver_gsis, defense: r.defense, cornerId: r.corner_pff_id, name: r.corner_name ?? `PFF #${r.corner_pff_id}`,
      profile: cornerProfile(byCorner.get(r.corner_pff_id) ?? [], season, week),
    });
  }
  return { calls, missingTable: false };
}
