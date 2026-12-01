"use client";
import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseclient";
import { logger } from "../lib/logger";
import { selectAll } from "../lib/supabasePages";
import type { NextSeasonRow, OutlookPlayed, OutlookWeek, RookieInfo, RosRow } from "../lib/projections/outlook";
import type { RosterStatus } from "../lib/projections/offseason";
import type { ModelPosition } from "../lib/projections/playerLayer";

// ============================================================
// useOutlook — the projection model's longer views (stage 14 of the
// 2026-11-29 prediction-model plan; migration 120): the latest rest-of-season
// or next-season save, written once a morning by the projection-model cron.
// A save's rows are the ones stamped with its run's taken_at.
// ============================================================

const log = logger("hooks/useOutlook");

export type OutlookKind = "ros" | "next";

export interface OutlookRun {
  /** The season the save is filed under (the one just played, for a next-season save made in the offseason). */
  season: number;
  /** The week whose games were next when it was saved (19 = after the regular season). */
  week: number;
  taken_at: string;
  info: { through?: number; weeks?: number[]; rows?: number } & Record<string, unknown>;
}

interface DbRow {
  gsis_id: string; sleeper_id: string | null; name: string | null; position: string; team: string | null;
  data: Record<string, unknown>;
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

const who = (r: DbRow) => ({ gsis: r.gsis_id, sleeperId: r.sleeper_id, name: r.name, pos: r.position as ModelPosition, team: r.team });

export const rosRowFromDb = (r: DbRow): RosRow => ({
  ...who(r), weeks: (r.data.weeks as OutlookWeek[] | undefined) ?? [], played: (r.data.played as OutlookPlayed | null | undefined) ?? null,
});

export const nextRowFromDb = (r: DbRow): NextSeasonRow => ({
  ...who(r), age: (r.data.age as number | null | undefined) ?? null, games: Number(r.data.games) || 0, st: (r.data.st as Record<string, number> | undefined) ?? {},
  base: (r.data.base as Record<string, number> | undefined) ?? {}, baseGames: Number(r.data.baseGames) || 0, why: (r.data.why as string[] | undefined) ?? [],
  ...(typeof r.data.status === "string" ? { status: r.data.status as RosterStatus, from: (r.data.from as string | null | undefined) ?? null } : {}),
  ...(r.data.rookie && typeof r.data.rookie === "object" ? { rookie: r.data.rookie as RookieInfo } : {}),
});

/**
 * The newest save of one kind and its rows (null run = nothing saved yet). Next season's save is filed under the
 * season just played, so from March (when `season` is the new one, with no games yet) it is read from the season
 * before (stage 15).
 */
export async function loadOutlook(season: number, kind: OutlookKind): Promise<{ run: OutlookRun | null; rows: DbRow[]; missing: boolean }> {
  const seasons = kind === "next" ? [season, season - 1] : [season];
  const { data, error } = await supabase.from("projection_outlook_runs").select("season, week, taken_at, info")
    .in("season", seasons).eq("kind", kind).order("season", { ascending: false }).order("week", { ascending: false }).limit(1);
  if (error) {
    if (isMissingRelation(error.message)) return { run: null, rows: [], missing: true };
    throw new Error(error.message);
  }
  const run = (data?.[0] as OutlookRun | undefined) ?? null;
  if (!run) return { run: null, rows: [], missing: false };
  const rows = await selectAll<DbRow>((from, to) => supabase.from("projection_outlook_rows")
    .select("gsis_id, sleeper_id, name, position, team, data")
    .eq("season", run.season).eq("week", run.week).eq("kind", kind).eq("taken_at", run.taken_at).order("gsis_id").range(from, to));
  return { run, rows, missing: false };
}

function useOutlookKind<Row>(season: number, kind: OutlookKind, enabled: boolean, map: (r: DbRow) => Row): OutlookData<Row> {
  const [state, setState] = useState<OutlookData<Row>>({ run: null, rows: [], loading: false, missing: false, error: null });
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the loading flag for the read this effect starts
    setState((s) => ({ ...s, loading: true }));
    loadOutlook(season, kind).then((res) => {
      if (cancelled) return;
      setState({ run: res.run, rows: res.rows.map(map), loading: false, missing: res.missing, error: null });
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
export const useRestOfSeason = (season: number, enabled: boolean) => useOutlookKind(season, "ros", enabled, rosRowFromDb);
/** The next-season save. */
export const useNextSeason = (season: number, enabled: boolean) => useOutlookKind(season, "next", enabled, nextRowFromDb);
