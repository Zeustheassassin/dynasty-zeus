// ============================================================
// Server-only: the week's calls on players (migration 118) for the
// projection-model cron (stage 11 of the 2026-11-29 prediction-model plan;
// lib/projections/playerCalls.ts), and the signature of every call the
// week has (player calls + CB shadows): a new or cleared call makes the
// cron save again within the hour.
// ============================================================
// Before migration 118 runs, the table isn't there: no calls, and the cron
// carries on (the run's inputs say so).
// ============================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { callsByPlayer, callsSignature, type PlayerCall, type PlayerCallRow } from "../projections/playerCalls";
import { SHADOW_TABLE } from "./shadowCalls";

export const PLAYER_CALLS_TABLE = "projection_player_calls";

const isMissingTable = (msg: string) => /does not exist|schema cache|Could not find the table/i.test(msg);

export interface LoadedPlayerCalls {
  calls: Map<string, PlayerCall>;
  rows: PlayerCallRow[];
  /** callsSignature of the player calls and the CB shadows. */
  signature: string;
  /** Migration 118 hasn't run. */
  missingTable: boolean;
}

export async function loadPlayerCalls(db: SupabaseClient, season: number, week: number): Promise<LoadedPlayerCalls> {
  const [calls, shadows] = await Promise.all([
    db.from(PLAYER_CALLS_TABLE)
      .select("season, week, player_gsis, player_sleeper_id, player_name, team, position, play, role_of_gsis, role_of_name, usage, note, updated_at")
      .eq("season", season).eq("week", week),
    db.from(SHADOW_TABLE).select("receiver_gsis, corner_pff_id, defense").eq("season", season).eq("week", week),
  ]);
  let missingTable = false;
  let rows: PlayerCallRow[] = [];
  if (calls.error) {
    if (!isMissingTable(calls.error.message)) throw new Error(`${PLAYER_CALLS_TABLE} read failed: ${calls.error.message}`);
    missingTable = true;
  } else rows = (calls.data ?? []) as PlayerCallRow[];
  const shadowRows = shadows.error ? [] : ((shadows.data ?? []) as { receiver_gsis: string; corner_pff_id: number; defense: string }[]);
  return { calls: callsByPlayer(rows), rows, signature: callsSignature(rows, shadowRows), missingTable };
}
