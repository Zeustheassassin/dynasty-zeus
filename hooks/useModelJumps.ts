"use client";
import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseclient";
import { logger } from "../lib/logger";
import { selectAll } from "../lib/supabasePages";
import { computeModelJumps, jumpRunsToRead, type JumpRowInput, type JumpRun, type ModelJump } from "../lib/projections/modelJumps";

// ============================================================
// useModelJumps — players whose weekly line from the model moved a lot in a
// few weeks (stage 17 of the 2026-11-29 prediction-model plan;
// lib/projections/modelJumps.ts). Reads the season's save list, then the
// rows of at most five saves (two this week, one per base week), only the
// columns the jump needs (~2,000 small rows). One read per season per
// JUMPS_CACHE_MS, shared by Waiver Watch, the To-Do pickup item and the
// Alert Hub. Empty outside the season (no live save).
// ============================================================

const log = logger("hooks/useModelJumps");

export interface ModelJumpsData {
  week: number;
  /** The newest save behind this week's lines (ms). */
  takenAt: number;
  jumps: ModelJump[];
  /** By Sleeper id. */
  byId: ReadonlyMap<string, ModelJump>;
}

export const JUMPS_CACHE_MS = 30 * 60 * 1000;
const cache = new Map<number, { at: number; promise: Promise<ModelJumpsData | null> }>();

/** Forget the cached reads (tests). */
export const clearModelJumpsCache = () => cache.clear();

async function readJumps(season: number): Promise<ModelJumpsData | null> {
  const runs = await selectAll<JumpRun>((from, to) => supabase.from("projection_model_runs").select("id, week, kind, taken_at")
    .eq("season", season).order("taken_at").range(from, to));
  const plan = jumpRunsToRead(runs);
  if (!plan) return null;
  const ids = [...plan.live, ...plan.base].map((r) => r.id);
  const rows = await selectAll<JumpRowInput>((from, to) => supabase.from("projection_model_rows")
    .select("run_id, sleeper_id, name, position, team, fpts")
    .in("run_id", ids).order("run_id").order("gsis_id").range(from, to));
  const jumps = computeModelJumps(plan, rows);
  const takenAt = Math.max(...plan.live.map((r) => Date.parse(r.taken_at) || 0));
  return { week: plan.week, takenAt, jumps, byId: new Map(jumps.map((j) => [j.sleeperId, j])) };
}

export function loadModelJumps(season: number): Promise<ModelJumpsData | null> {
  const hit = cache.get(season);
  if (hit && Date.now() - hit.at < JUMPS_CACHE_MS) return hit.promise;
  const promise = readJumps(season);
  cache.set(season, { at: Date.now(), promise });
  promise.catch(() => { if (cache.get(season)?.promise === promise) cache.delete(season); });
  return promise;
}

export interface UseModelJumpsReturn {
  data: ModelJumpsData | null;
  loading: boolean;
  error: string | null;
}

/** The season's jumps, read the first time `enabled` is true (a regular-season week under way or ahead). */
export function useModelJumps(season: number, enabled: boolean): UseModelJumpsReturn {
  const [state, setState] = useState<{ season: number; data: ModelJumpsData | null; error: string | null } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    loadModelJumps(season).then((data) => {
      if (!cancelled) setState({ season, data, error: null });
    }).catch((err) => {
      if (cancelled) return;
      log.warn("model jumps read failed", { season, err: String(err) });
      setState({ season, data: null, error: err instanceof Error ? err.message : String(err) });
    });
    return () => { cancelled = true; };
  }, [season, enabled]);
  if (!enabled) return { data: null, loading: false, error: null };
  if (state?.season !== season) return { data: null, loading: true, error: null };
  return { data: state.data, loading: false, error: state.error };
}
