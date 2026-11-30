"use client";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseclient";
import { logger } from "../lib/logger";
import { selectAll } from "../lib/supabasePages";
import { cornerOptions, type CornerOption, type CornerRow } from "../lib/projections/shadow";

export type { CornerOption };

// ============================================================
// useShadowCalls — the user's CB shadow calls for a week (stage 7 of the
// 2026-11-29 prediction-model plan; migration 114): read the week's calls,
// list a defense's corners (PFF's defense report, this season and last),
// save or clear a call. The projection-model cron reads the calls on its
// next save and keeps the line with them apart from the model's own.
// ============================================================

const log = logger("hooks/useShadowCalls");

export interface ShadowCallRow {
  receiver_gsis: string;
  receiver_sleeper_id: string | null;
  receiver_name: string | null;
  offense: string | null;
  defense: string;
  corner_pff_id: number;
  corner_name: string | null;
  updated_at: string;
}

const isMissingRelation = (msg: string) => /does not exist|schema cache|Could not find the table/i.test(msg);

export function useShadowCalls(season: number, week: number | null) {
  const [calls, setCalls] = useState<Map<string, ShadowCallRow>>(new Map());
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (week == null) return;
    let cancelled = false;
    (async () => {
      const { data, error: err } = await supabase.from("projection_shadow_calls")
        .select("receiver_gsis, receiver_sleeper_id, receiver_name, offense, defense, corner_pff_id, corner_name, updated_at")
        .eq("season", season).eq("week", week);
      if (cancelled) return;
      if (err) {
        if (isMissingRelation(err.message)) {
          setMissing(true);
          setCalls(new Map());
          return;
        }
        log.warn("projection_shadow_calls read failed", { err: err.message });
        setError(err.message);
        return;
      }
      setMissing(false);
      setError(null);
      setCalls(new Map(((data ?? []) as ShadowCallRow[]).map((r) => [r.receiver_gsis, r])));
    })();
    return () => { cancelled = true; };
  }, [season, week, reloadKey]);

  const cornersFor = useCallback(async (defense: string): Promise<CornerOption[]> => {
    const rows = await selectAll<CornerRow>((from, to) =>
      supabase.from("nfl_pff_player_games")
        .select("pff_player_id, name, position, season, week, cov:stats->snap_counts_coverage, corner:stats->snap_counts_corner, slot:stats->snap_counts_slot")
        .eq("report", "defense").eq("team", defense).in("season", [season - 1, season])
        .order("pff_game_id").order("pff_player_id").range(from, to).overrideTypes<CornerRow[], { merge: false }>());
    return cornerOptions(rows, season);
  }, [season]);

  const save = useCallback(async (call: Omit<ShadowCallRow, "updated_at">): Promise<string | null> => {
    if (week == null) return "no week";
    const { error: err } = await supabase.from("projection_shadow_calls")
      .upsert({ season, week, ...call, updated_at: new Date().toISOString() }, { onConflict: "season,week,receiver_gsis" });
    if (err) {
      log.warn("projection_shadow_calls save failed", { err: err.message });
      return err.message;
    }
    setReloadKey((k) => k + 1);
    return null;
  }, [season, week]);

  const clear = useCallback(async (receiverGsis: string): Promise<string | null> => {
    if (week == null) return "no week";
    const { error: err } = await supabase.from("projection_shadow_calls").delete().eq("season", season).eq("week", week).eq("receiver_gsis", receiverGsis);
    if (err) {
      log.warn("projection_shadow_calls clear failed", { err: err.message });
      return err.message;
    }
    setReloadKey((k) => k + 1);
    return null;
  }, [season, week]);

  return { calls, missing, error, cornersFor, save, clear };
}
