"use client";
import { useEffect, useMemo, useState } from "react";
import { logger } from "../lib/logger";
import { isoDaysAgo } from "../lib/helpers/valueHistory";

// ============================================================
// usePlayerValueHistory — reads the daily dynasty-value history written
// by app/api/cron/player-value-history (migration 047): FantasyCalc's own
// 2QB value of each player, one row a day. Not user-scoped (a shared
// read-only cache, same trust model as league_simulation_history), so this
// is a plain `.in("player_id", …)` read.
//
// Readers: the player card's Value over time chart and the small line on
// each piece of an offer (Calculator, Finder cards: competitor sweep W3,
// 2026-12-12), and Power Rankings' Team Value Trend.
//
// W3 rebuilt the read (2026-12-12):
//   • paged. PostgREST answers at most 1,000 rows a request (checked live
//     12/12: 2,228 rows asked, 0-999 returned). The old read asked for 200
//     players' whole history at once, so Power Rankings' trend lines held
//     only their first few days. Each batch now reads its count and every
//     page of it.
//   • batched. Every caller asking within the same tick shares one read, so
//     a Finder board's cards (each piece asks for itself) cost one read.
//   • cached in module memory for an hour (the cron writes once a day), a
//     history read from day X serving any later ask from X or after. A failed
//     read isn't cached.
//
// Callers must memoize `playerIds` (an inline array literal would create a
// new reference every render and re-fire the effect).
// ============================================================

const log = logger("hooks/usePlayerValueHistory");

/** Players per request. */
const CHUNK_SIZE = 100;
/** PostgREST's row cap per request (Supabase's default max_rows). */
const PAGE = 1000;
/** A history stays good this long. */
const FRESH_MS = 60 * 60 * 1000;

export interface PlayerValuePoint {
  date: string;
  value: number;
}

interface Entry { since: string | null; points: PlayerValuePoint[]; at: number }
const cache = new Map<string, Entry>();
/** Reads under way, by player: the day they start from and their end. */
const inflight = new Map<string, { since: string | null; promise: Promise<void> }>();
/** Asks of this tick, by the day they start from ("" = everything), not yet sent. */
const queued = new Map<string, { ids: Set<string>; promise: Promise<void> }>();

const covers = (have: string | null, want: string | null): boolean => have == null || (want != null && have <= want);

/** Empties the module cache (tests). */
export function resetPlayerValueHistoryCache(): void {
  cache.clear();
  inflight.clear();
  queued.clear();
}

interface Row { player_id: string; snapshot_date: string; value: number }

async function readChunk(ids: string[], since: string | null): Promise<Row[]> {
  // Loaded on the first read, so a screen that shows the lines (the Calculator, the Finder's cards) doesn't need the
  // client to load.
  const { supabase } = await import("../lib/supabaseclient");
  const page = (from: number, count: boolean) => {
    let q = supabase.from("player_value_history")
      .select("player_id,snapshot_date,value", count ? { count: "exact" } : undefined)
      .in("player_id", ids);
    if (since) q = q.gte("snapshot_date", since);
    return q.order("player_id", { ascending: true }).order("snapshot_date", { ascending: true }).range(from, from + PAGE - 1);
  };
  const first = await page(0, true);
  if (first.error) throw new Error(first.error.message);
  const rows: Row[] = [...((first.data ?? []) as Row[])];
  const total = first.count ?? rows.length;
  if (rows.length < Math.min(PAGE, total)) log.warn("player_value_history answered fewer rows than a page", { got: rows.length, total });
  const rest: Promise<Row[]>[] = [];
  for (let from = PAGE; from < total; from += PAGE) {
    rest.push((async () => {
      const { data, error } = await page(from, false);
      if (error) throw new Error(error.message);
      return (data ?? []) as Row[];
    })());
  }
  for (const more of await Promise.all(rest)) rows.push(...more);
  return rows;
}

async function readInto(ids: string[], since: string | null): Promise<void> {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += CHUNK_SIZE) chunks.push(ids.slice(i, i + CHUNK_SIZE));
  const results = await Promise.all(chunks.map((c) => readChunk(c, since)));
  const at = Date.now();
  const byPlayer = new Map<string, PlayerValuePoint[]>(ids.map((id) => [id, []]));
  for (const rows of results) {
    for (const r of rows) byPlayer.get(r.player_id)?.push({ date: r.snapshot_date, value: r.value });
  }
  for (const [id, points] of byPlayer) {
    points.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    cache.set(id, { since, points, at });
  }
}

function enqueue(ids: string[], since: string | null): Promise<void> {
  const key = since ?? "";
  let q = queued.get(key);
  if (!q) {
    const set = new Set<string>();
    const promise = new Promise<void>((resolve, reject) => {
      setTimeout(() => {
        queued.delete(key);
        readInto([...set], since).then(resolve, reject);
      }, 0);
    });
    q = { ids: set, promise };
    queued.set(key, q);
  }
  for (const id of ids) q.ids.add(id);
  return q.promise;
}

/** The history of each player from `since` (YYYY-MM-DD; null = everything saved), oldest first. A player with no
 *  rows gets an empty list. Rejects when the read fails. */
export async function readPlayerValueHistory(ids: readonly string[], since: string | null): Promise<Record<string, PlayerValuePoint[]>> {
  const now = Date.now();
  const fresh = (id: string) => {
    const e = cache.get(id);
    return e != null && now - e.at < FRESH_MS && covers(e.since, since);
  };
  const waits = new Set<Promise<void>>();
  const need: string[] = [];
  for (const id of new Set(ids)) {
    if (fresh(id)) continue;
    const running = inflight.get(id);
    if (running && covers(running.since, since)) { waits.add(running.promise); continue; }
    need.push(id);
  }
  if (need.length) {
    const promise = enqueue(need, since);
    waits.add(promise);
    for (const id of need) inflight.set(id, { since, promise });
    const clear = () => { for (const id of need) if (inflight.get(id)?.promise === promise) inflight.delete(id); };
    promise.then(clear, clear);
  }
  await Promise.all(waits);
  const out: Record<string, PlayerValuePoint[]> = {};
  for (const id of ids) {
    const points = cache.get(id)?.points ?? [];
    out[id] = since == null ? points : points.filter((p) => p.date >= since);
  }
  return out;
}

/** The value history of `playerIds`: the last `sinceDays` days, or everything saved when it is left out. */
export function usePlayerValueHistory(playerIds: string[], opts: { sinceDays?: number } = {}) {
  const { sinceDays } = opts;
  const since = sinceDays != null ? isoDaysAgo(sinceDays) : null;
  const key = `${since ?? ""}|${playerIds.join(",")}`;
  const [got, setGot] = useState<{ key: string; history: Record<string, PlayerValuePoint[]>; failed: boolean } | null>(null);

  useEffect(() => {
    if (!playerIds.length) return;
    let cancelled = false;
    readPlayerValueHistory(playerIds, since).then(
      (history) => { if (!cancelled) setGot({ key, history, failed: false }); },
      (err) => {
        log.error("player_value_history read failed", { err: String(err) });
        if (!cancelled) setGot({ key, history: {}, failed: true });
      },
    );
    return () => { cancelled = true; };
    // `key` carries playerIds and since.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const current = got?.key === key ? got : null;
  const historyByPlayer = useMemo(() => (playerIds.length ? current?.history ?? {} : {}), [playerIds.length, current]);
  return {
    historyByPlayer,
    loadingHistory: playerIds.length > 0 && current == null,
    failed: current?.failed ?? false,
  };
}
