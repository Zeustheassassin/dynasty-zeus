"use client";
import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseclient";
import { logger } from "../lib/logger";
import { selectAll } from "../lib/supabasePages";
import { nextRowsFromDb, rosRowFromDb, type NextSeasonRow, type OutlookDbRow, type RosRow } from "../lib/projections/outlook";

// ============================================================
// useOutlook — the projection model's longer views (stage 14 of the
// 2026-11-29 prediction-model plan; migration 120): the latest rest-of-season
// or next-season save, written once a morning by the projection-model cron.
// A save's rows are the ones stamped with its run's taken_at.
// Stage 17: one read per save per session (loadOutlook keeps it for
// OUTLOOK_CACHE_MS), shared by the hub's tabs, Direction's win-now values,
// the Model vs Market tab and Power Rankings (useModelOutlook).
// ============================================================

const log = logger("hooks/useOutlook");

export { rosRowFromDb, nextRowFromDb } from "../lib/projections/outlook";

export type OutlookKind = "ros" | "next";

export interface OutlookRun {
  /** The season the save is filed under (the one just played, for a next-season save made in the offseason). */
  season: number;
  /** The week whose games were next when it was saved (19 = after the regular season). */
  week: number;
  taken_at: string;
  info: { through?: number; weeks?: number[]; rows?: number } & Record<string, unknown>;
}

export interface OutlookData<Row> {
  run: OutlookRun | null;
  rows: Row[];
  loading: boolean;
  /** Migration 120 isn't applied. */
  missing: boolean;
  error: string | null;
}

const isMissingRelation = (msg: string) => /does not exist|schema cache|Could not find the table/i.test(msg);

export interface OutlookRead { run: OutlookRun | null; rows: OutlookDbRow[]; missing: boolean }

/** A save is written once a morning: a read is kept this long. */
export const OUTLOOK_CACHE_MS = 30 * 60 * 1000;
const cache = new Map<string, { at: number; promise: Promise<OutlookRead> }>();

/** Forget the cached reads (tests). */
export const clearOutlookCache = () => cache.clear();

async function readOutlook(season: number, kind: OutlookKind): Promise<OutlookRead> {
  const seasons = kind === "next" ? [season, season - 1] : [season];
  const { data, error } = await supabase.from("projection_outlook_runs").select("season, week, taken_at, info")
    .in("season", seasons).eq("kind", kind).order("season", { ascending: false }).order("week", { ascending: false }).limit(1);
  if (error) {
    if (isMissingRelation(error.message)) return { run: null, rows: [], missing: true };
    throw new Error(error.message);
  }
  const run = (data?.[0] as OutlookRun | undefined) ?? null;
  if (!run) return { run: null, rows: [], missing: false };
  const rows = await selectAll<OutlookDbRow>((from, to) => supabase.from("projection_outlook_rows")
    .select("gsis_id, sleeper_id, name, position, team, data")
    .eq("season", run.season).eq("week", run.week).eq("kind", kind).eq("taken_at", run.taken_at).order("gsis_id").range(from, to));
  return { run, rows, missing: false };
}

/**
 * The newest save of one kind and its rows (null run = nothing saved yet). Next season's save is filed under the
 * season just played, so from March (when `season` is the new one, with no games yet) it is read from the season
 * before (stage 15). Kept for OUTLOOK_CACHE_MS; a failed read isn't kept, and neither is one that finds no save: a
 * read made before sign-in comes back empty (the tables are readable by signed-in users only), and keeping that
 * answer left a fresh sign-in on the market stand-in for half an hour (found in stage 21's browser check).
 */
export function loadOutlook(season: number, kind: OutlookKind): Promise<OutlookRead> {
  const key = `${season}:${kind}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < OUTLOOK_CACHE_MS) return hit.promise;
  const promise = readOutlook(season, kind);
  cache.set(key, { at: Date.now(), promise });
  const forget = () => { if (cache.get(key)?.promise === promise) cache.delete(key); };
  promise.then((res) => { if (!res.run) forget(); }, forget);
  return promise;
}

function useOutlookKind<Row>(season: number, kind: OutlookKind, enabled: boolean, map: (rows: OutlookDbRow[]) => Row[]): OutlookData<Row> {
  const [state, setState] = useState<OutlookData<Row>>({ run: null, rows: [], loading: false, missing: false, error: null });
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the loading flag for the read this effect starts
    setState((s) => ({ ...s, loading: true }));
    loadOutlook(season, kind).then((res) => {
      if (cancelled) return;
      setState({ run: res.run, rows: map(res.rows), loading: false, missing: res.missing, error: null });
    }).catch((err) => {
      if (cancelled) return;
      log.warn("outlook read failed", { kind, err: String(err) });
      setState({ run: null, rows: [], loading: false, missing: false, error: err instanceof Error ? err.message : String(err) });
    });
    return () => { cancelled = true; };
  }, [season, kind, enabled, map]);
  return state;
}

/** The rest-of-season save (read the first time `enabled` is true). */
const rosRowsFromDb = (rows: OutlookDbRow[]): RosRow[] => rows.map(rosRowFromDb);
export const useRestOfSeason = (season: number, enabled: boolean) => useOutlookKind(season, "ros", enabled, rosRowsFromDb);

// One copy of a read's next-season lines for every screen. loadOutlook hands every caller the same read, and each
// hook used to map its own copy of the rows; what is worked out once per set of lines (a league's pricing in
// lib/helpers/scoringValue.ts scoringPar, about 14 ms a league format) was then worked out again by every screen
// that priced the same leagues (the app's own state, the All leagues screens, the Finder's all-leagues board).
const sharedNext = new WeakMap<OutlookDbRow[], NextSeasonRow[]>();
/** A read's next-season lines: the same array for the same read, whoever asks. */
export function sharedNextRows(rows: OutlookDbRow[]): NextSeasonRow[] {
  let mapped = sharedNext.get(rows);
  if (!mapped) { mapped = nextRowsFromDb(rows); sharedNext.set(rows, mapped); }
  return mapped;
}
/** The next-season save. */
export const useNextSeason = (season: number, enabled: boolean) => useOutlookKind(season, "next", enabled, sharedNextRows);

export interface ModelOutlook {
  /** The rest-of-season rows (empty outside the regular season). */
  ros: RosRow[];
  next: NextSeasonRow[];
  rosRun: OutlookRun | null;
  nextRun: OutlookRun | null;
  status: "off" | "loading" | "ready" | "error";
}

const OFF: ModelOutlook = { ros: [], next: [], rosRun: null, nextRun: null, status: "off" };
const LOADING: ModelOutlook = { ...OFF, status: "loading" };

/**
 * Both longer views at once: the rest-of-season save while a regular-season week is under way or ahead (`inSeason`),
 * and next season's either way. Read once `enabled` is true; the reads are shared through loadOutlook's cache.
 */
export type UseModelOutlookReturn = ModelOutlook;

export function useModelOutlook(season: number, inSeason: boolean, enabled: boolean): UseModelOutlookReturn {
  const key = `${season}:${inSeason ? "ros" : "next"}`;
  const [loaded, setLoaded] = useState<{ key: string; value: ModelOutlook } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    Promise.all([inSeason ? loadOutlook(season, "ros") : Promise.resolve(null), loadOutlook(season, "next")])
      .then(([ros, next]) => {
        if (cancelled) return;
        setLoaded({ key, value: {
          ros: (ros?.rows ?? []).map(rosRowFromDb), next: sharedNextRows(next.rows), rosRun: ros?.run ?? null, nextRun: next.run, status: "ready",
        } });
      })
      .catch((err) => {
        if (cancelled) return;
        log.warn("model outlook read failed", { key, err: String(err) });
        setLoaded({ key, value: { ...OFF, status: "error" } });
      });
    return () => { cancelled = true; };
  }, [enabled, season, inSeason, key]);
  if (!enabled) return OFF;
  return loaded?.key === key ? loaded.value : LOADING;
}
