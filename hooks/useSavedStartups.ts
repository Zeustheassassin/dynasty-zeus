"use client";
// ============================================================
// The account's saved startups (startup draft plan S8, 2026-12-10), for
// Draft → History → Saved startups: the list (light columns), one saved
// startup's board and picks when it is opened, and a finished season's totals
// from Sleeper for the grade a season on (lib/helpers/startupGrade.ts).
// Written by hooks/useAutoStartupSnapshots.ts; rows are the account's own
// (startup_snapshots, migration 137).
// ============================================================
import { useEffect, useState } from "react";
import { logger } from "../lib/logger";
import { sleeperApi } from "../lib/sleeperApi";
import { supabase } from "../lib/supabaseclient";
import { isStartupSnapshot, type StartupSnapshotData, type StartupSnapshotRow } from "../lib/helpers/startupSnapshot";

const log = logger("hooks/useSavedStartups");

/** "missing": the table isn't there yet (migration 137 hasn't run). */
export type SavedStartupListStatus = "off" | "loading" | "ready" | "missing" | "failed";

/** PostgREST's and Postgres's "no such table". */
const isMissingTable = (error: { code?: string | null }): boolean => error.code === "PGRST205" || error.code === "42P01";

/** The account's saved startups, newest board first. */
export function useSavedStartupList(userId: string | null): { rows: StartupSnapshotRow[]; status: SavedStartupListStatus } {
  const [got, setGot] = useState<{ userId: string; rows: StartupSnapshotRow[]; status: "ready" | "missing" | "failed" } | null>(null);
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    supabase.from("startup_snapshots")
      .select("id,draft_id,league_id,season,league_name,status,board_at,finished_at")
      .eq("user_id", userId)
      .order("board_at", { ascending: false })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          if (!isMissingTable(error)) log.error("saved startups load failed", { err: error.message });
          setGot({ userId, rows: [], status: isMissingTable(error) ? "missing" : "failed" });
          return;
        }
        setGot({ userId, rows: (data ?? []) as StartupSnapshotRow[], status: "ready" });
      }, (e: unknown) => {
        log.error("saved startups load failed", { err: String(e) });
        if (!cancelled) setGot({ userId, rows: [], status: "failed" });
      });
    return () => { cancelled = true; };
  }, [userId]);
  if (!userId) return { rows: [], status: "off" };
  if (!got || got.userId !== userId) return { rows: [], status: "loading" };
  return { rows: got.rows, status: got.status };
}

export type SavedStartupStatus = "off" | "loading" | "ready" | "failed";

/** One saved startup's board and picks. "failed": it couldn't be read, or isn't a version this build reads. */
export function useSavedStartup(userId: string | null, id: string | null): { data: StartupSnapshotData | null; status: SavedStartupStatus } {
  const [got, setGot] = useState<{ id: string; data: StartupSnapshotData | null } | null>(null);
  useEffect(() => {
    if (!userId || !id) return;
    let cancelled = false;
    supabase.from("startup_snapshots").select("snapshot").eq("user_id", userId).eq("id", id).maybeSingle().then(({ data, error }) => {
      if (cancelled) return;
      if (error) log.error("saved startup load failed", { id, err: error.message });
      const snapshot = (data as { snapshot?: unknown } | null)?.snapshot;
      setGot({ id, data: !error && isStartupSnapshot(snapshot) ? snapshot : null });
    }, (e: unknown) => {
      log.error("saved startup load failed", { id, err: String(e) });
      if (!cancelled) setGot({ id, data: null });
    });
    return () => { cancelled = true; };
  }, [userId, id]);
  if (!userId || !id) return { data: null, status: "off" };
  if (!got || got.id !== id) return { data: null, status: "loading" };
  return { data: got.data, status: got.data ? "ready" : "failed" };
}

export type SeasonStats = Record<string, Record<string, number | null> | null>;

// A finished season's totals don't change: one read a season for the page's life.
const seasonStatsCache = new Map<string, Promise<SeasonStats>>();

/** For tests. */
export function clearSeasonStatsCache(): void { seasonStatsCache.clear(); }

/** Sleeper's season totals for `season` (null: not asked for). `stats` is null until read, and empty when it failed. */
export function useSeasonStats(season: string | null): { stats: SeasonStats | null; status: "off" | "loading" | "ready" | "failed" } {
  const [got, setGot] = useState<{ season: string; stats: SeasonStats } | null>(null);
  useEffect(() => {
    if (!season) return;
    let cancelled = false;
    let read = seasonStatsCache.get(season);
    if (!read) {
      read = sleeperApi.getSeasonStats(season);
      seasonStatsCache.set(season, read);
    }
    read.then((stats) => {
      // An empty answer isn't kept: it is asked for again the next time the grade opens.
      if (Object.keys(stats).length === 0) seasonStatsCache.delete(season);
      if (!cancelled) setGot({ season, stats });
    }, (e: unknown) => {
      seasonStatsCache.delete(season);
      log.warn("season totals read failed", { season, err: String(e) });
      if (!cancelled) setGot({ season, stats: {} });
    });
    return () => { cancelled = true; };
  }, [season]);
  if (!season) return { stats: null, status: "off" };
  if (!got || got.season !== season) return { stats: null, status: "loading" };
  return { stats: got.stats, status: Object.keys(got.stats).length ? "ready" : "failed" };
}
