"use client";
// The user's projected depth chart (lib/depthChartBuilder.ts; stage D2 of the
// 2026-12-13 offseason depth chart plan), saved per season in
// user_depth_charts (migration 142): one row per day saved, so the rows are a
// dated history and the newest is the chart in use.
//
// One module-level store, like hooks/useContractSituation.ts. The chart is
// mirrored to localStorage (with when it was changed) for an instant first
// paint, with Supabase as the cross-device source of truth. Each edit saves
// after a short pause; if a save never reached Supabase (the tab closed
// first, or migration 142 isn't applied), the browser's copy is newer than
// the row and wins the next load, which saves it.

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { logger } from "../lib/logger";
import { getLocalStorageItem, setLocalStorageItem } from "../lib/hooks/useLocalStorage";
import { chartDay, chartSeason, cleanChart, emptyChart, type DepthChartDoc } from "../lib/depthChartBuilder";

const log = logger("hooks/useDepthChart");
const db = async () => (await import("../lib/supabaseclient")).supabase;

export const depthChartKey = (season: number) => `nflDepthChart_v1_${season}`;
const SAVE_PAUSE_MS = 1200;

export type SaveStatus = "idle" | "saving" | "saved" | "local" | "error";

interface State {
  season: number;
  doc: DepthChartDoc;
  /** The Supabase read is done (or failed). */
  loaded: boolean;
  status: SaveStatus;
  /** Days with a save for this season (the history), null until read. */
  days: number | null;
}

interface LocalCopy { doc: unknown; changedAt: string | null }

let state: State = { season: chartSeason(new Date()), doc: emptyChart(), loaded: false, status: "idle", days: null };
let started = false;
/** When the chart was last changed in this browser (ISO), null = never. */
let changedAt: string | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
/** The newest day with a saved row (so the day count grows once a day, not on every save). */
let savedDay: string | null = null;
const listeners = new Set<() => void>();

function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const getSnapshot = () => state;

function writeLocal() {
  setLocalStorageItem<LocalCopy>(depthChartKey(state.season), { doc: state.doc, changedAt });
}

async function save() {
  timer = null;
  set({ status: "saving" });
  try {
    const client = await db();
    const { data: { session } } = await client.auth.getSession();
    if (!session?.user) { set({ status: "local" }); return; }
    const now = new Date();
    const { error } = await client.from("user_depth_charts").upsert(
      { user_id: session.user.id, season: state.season, day: chartDay(now), chart: state.doc, updated_at: now.toISOString() },
      { onConflict: "user_id,season,day" },
    );
    if (error) {
      log.error("user_depth_charts save failed (is migration 142 applied?)", { err: error.message });
      set({ status: "local" });
      return;
    }
    const day = chartDay(now);
    const firstToday = savedDay !== day;
    savedDay = day;
    set({ status: "saved", days: state.days == null ? null : state.days + (firstToday ? 1 : 0) });
  } catch (e) {
    log.error("user_depth_charts save failed", { err: String(e) });
    set({ status: "error" });
  }
}

function scheduleSave() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { void save(); }, SAVE_PAUSE_MS);
}

async function load() {
  const local = getLocalStorageItem<LocalCopy | null>(depthChartKey(state.season), null);
  if (local) {
    changedAt = local.changedAt ?? null;
    set({ doc: cleanChart(local.doc) });
  }
  try {
    const client = await db();
    const { data: { session } } = await client.auth.getSession();
    if (!session?.user) { set({ loaded: true }); return; }
    // The days first (the history can grow to a row a day), then the newest day's chart only.
    const { data, error } = await client.from("user_depth_charts")
      .select("day, updated_at").eq("user_id", session.user.id).eq("season", state.season)
      .order("day", { ascending: false });
    if (error) {
      log.warn("user_depth_charts load failed (is migration 142 applied?)", { err: error.message });
      set({ loaded: true, status: changedAt ? "local" : "idle" });
      return;
    }
    const rows = (data ?? []) as { day: string; updated_at: string }[];
    const newest = rows[0];
    savedDay = newest?.day ?? null;
    // The browser's copy wins when it was changed after the newest row (a save that never arrived): save it now.
    if (newest && (!changedAt || changedAt <= newest.updated_at)) {
      const { data: row, error: rowErr } = await client.from("user_depth_charts")
        .select("chart").eq("user_id", session.user.id).eq("season", state.season).eq("day", newest.day).limit(1);
      if (rowErr) throw new Error(rowErr.message);
      // An edit made while the read was out wins over it.
      if (changedAt && changedAt > newest.updated_at) { set({ loaded: true, days: rows.length }); return; }
      changedAt = newest.updated_at;
      set({ doc: cleanChart((row as { chart: unknown }[] | null)?.[0]?.chart), loaded: true, days: rows.length, status: "saved" });
      writeLocal();
    } else {
      set({ loaded: true, days: rows.length });
      if (changedAt) scheduleSave();
    }
  } catch (e) {
    log.warn("user_depth_charts load failed", { err: String(e) });
    set({ loaded: true });
  }
}

/** The chart and its edit: `update(fn)` applies fn to the current doc, keeps it in this browser and saves it.
 *  `enabled` false = don't start the load (a reader that only needs it at some times of year: D5's alert feed). */
export function useDepthChart(enabled = true) {
  const s = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  useEffect(() => {
    if (!enabled || started) return;
    started = true;
    void load();
  }, [enabled]);
  const update = useCallback((fn: (doc: DepthChartDoc) => DepthChartDoc) => {
    const next = fn(state.doc);
    if (next === state.doc) return;
    changedAt = new Date().toISOString();
    set({ doc: next, status: "saving" });
    writeLocal();
    scheduleSave();
  }, []);
  return { ...s, update };
}
