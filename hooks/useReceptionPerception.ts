"use client";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseclient";
import { logger } from "../lib/logger";
import { selectAll } from "../lib/supabasePages";
import type { RpDbRow } from "../lib/projections/receptionPerception";

// ============================================================
// useReceptionPerception — the user's Reception Perception rows (stage 14 of
// the 2026-11-29 prediction-model plan; migration 119): read what's saved,
// the app's Sleeper → nflverse ids for matching, and save an import (new and
// changed player-seasons upserted; a saved row no longer in the files stays).
// Owner-only: each user reads and writes only their own rows.
// ============================================================

const log = logger("hooks/useReceptionPerception");
const BATCH = 100;
const COLUMNS = "player_key, season, player_name, partial, copied, source_url, gsis_id, sleeper_id, role, data";

const isMissingRelation = (msg: string) => /does not exist|schema cache|Could not find the table/i.test(msg);

export interface SavedRp {
  rows: RpDbRow[];
  /** The newest updated_at among them. */
  updatedAt: string | null;
}

export function useReceptionPerception(enabled: boolean) {
  const [saved, setSaved] = useState<SavedRp | null>(null);
  const [gsisOf, setGsisOf] = useState<Map<string, string>>(new Map());
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    (async () => {
      try {
        const [rows, latest, ids] = await Promise.all([
          selectAll<RpDbRow>((from, to) => supabase.from("reception_perception_seasons").select(COLUMNS).order("player_key").order("season").range(from, to)),
          supabase.from("reception_perception_seasons").select("updated_at").order("updated_at", { ascending: false }).limit(1),
          selectAll<{ gsis_id: string; sleeper_id: string }>((from, to) =>
            supabase.from("nfl_player_ids").select("gsis_id, sleeper_id").not("sleeper_id", "is", null).order("gsis_id").range(from, to)),
        ]);
        if (cancelled) return;
        setMissing(false);
        setError(null);
        setSaved({ rows, updatedAt: (latest.data?.[0]?.updated_at as string | undefined) ?? null });
        setGsisOf(new Map(ids.map((i) => [i.sleeper_id, i.gsis_id])));
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (isMissingRelation(msg)) {
          setMissing(true);
          setSaved({ rows: [], updatedAt: null });
          return;
        }
        log.warn("reception_perception_seasons read failed", { err: msg });
        setError(msg);
      }
    })();
    return () => { cancelled = true; };
  }, [enabled, reloadKey]);

  /** Upserts the rows (the import's new and changed ones). Returns an error message, or null when saved. */
  const save = useCallback(async (rows: readonly RpDbRow[]): Promise<string | null> => {
    const { data: auth, error: authErr } = await supabase.auth.getUser();
    const userId = auth?.user?.id;
    if (authErr || !userId) return "not signed in";
    const now = new Date().toISOString();
    for (let i = 0; i < rows.length; i += BATCH) {
      const { error: err } = await supabase.from("reception_perception_seasons")
        .upsert(rows.slice(i, i + BATCH).map((r) => ({ ...r, created_by: userId, updated_at: now })), { onConflict: "created_by,player_key,season" });
      if (err) {
        log.warn("reception_perception_seasons save failed", { batchStart: i, err: err.message });
        setReloadKey((k) => k + 1);
        return `${err.message} (${i} of ${rows.length} saved)`;
      }
    }
    setReloadKey((k) => k + 1);
    return null;
  }, []);

  return { saved, gsisOf, missing, error, save };
}
