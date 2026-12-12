// ============================================================
// useNflSeasonPools: NFL seasons scored and ranked (reportCard.ts seasonPool),
// for the comp card's NFL lines (player comps C5; lib/scouting/compNfl.ts).
// The same read as the NFL report card's (nfl_season_totals, migration 121,
// ~650 rows a season), kept for the page: every prospect's card at a position
// reads the same seasons, so stepping from one prospect to the next reads
// nothing again.
// ============================================================

import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseclient";
import { logger } from "../lib/logger";
import { SEASON_TOTAL_KEYS, seasonPool, type SeasonPool, type SeasonTotalsRow } from "../lib/scouting/reportCard";

const log = logger("hooks/useNflSeasonPools");

/** A season under way gains a week every few days: a kept read is good for this long. */
const KEEP_MS = 6 * 60 * 60 * 1000;
const kept = new Map<number, { at: number; pool: Promise<SeasonPool> }>();

/** One season's pool: the kept read, or a fresh one. A failed read is not kept. */
export function loadNflSeasonPool(season: number): Promise<SeasonPool> {
  const hit = kept.get(season);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.pool;
  const pool = (async () => {
    const { data, error } = await supabase.rpc("nfl_season_totals", { p_season: season, p_keys: [...SEASON_TOTAL_KEYS] });
    if (error) throw error;
    return seasonPool(season, (data ?? []) as SeasonTotalsRow[]);
  })();
  const entry = { at: Date.now(), pool };
  kept.set(season, entry);
  pool.catch(() => { if (kept.get(season) === entry) kept.delete(season); });
  return pool;
}

/** Forget every kept season (tests). */
export const clearNflSeasonPools = (): void => kept.clear();

export interface NflSeasonPoolsLoad {
  /** Null until every season asked for is in. */
  pools: Map<number, SeasonPool> | null;
  loading: boolean;
  error: string | null;
}

/** The seasons' pools. An empty list reads nothing. */
export function useNflSeasonPools(seasons: readonly number[]): NflSeasonPoolsLoad {
  const key = seasons.join(",");
  const [loaded, setLoaded] = useState<{ key: string; pools: Map<number, SeasonPool> | null; error: string | null } | null>(null);

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    Promise.all(key.split(",").map((s) => loadNflSeasonPool(Number(s)))).then(
      (pools) => { if (!cancelled) setLoaded({ key, pools: new Map(pools.map((p) => [p.season, p])), error: null }); },
      (err: unknown) => {
        const msg = err instanceof Error ? err.message : typeof err === "object" && err && "message" in err ? String((err as { message: unknown }).message) : String(err);
        log.error("NFL seasons not read", { seasons: key, err: msg });
        if (!cancelled) setLoaded({ key, pools: null, error: msg });
      },
    );
    return () => { cancelled = true; };
  }, [key]);

  const fresh = loaded != null && loaded.key === key;
  return { pools: fresh ? loaded.pools : null, loading: key !== "" && !fresh, error: fresh ? loaded.error : null };
}
