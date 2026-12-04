"use client";
import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseclient";
import { logger } from "../lib/logger";
import { selectAll } from "../lib/supabasePages";
import { FACEOFF_VERSION, type FaceoffKind, type FaceoffResult, type FaceoffWeekRow } from "../lib/projections/faceoff";

// ============================================================
// useFaceoff — the start / sit face-off's reads (follow-up F2, 2026-12-04;
// migration 132). The account's saved league-weeks (lineup_faceoff_weeks,
// its own rows under RLS), read when the tab first opens; then the server is
// asked to work out any finished week it hasn't yet (POST
// /api/projections/faceoff), and the rows are read again as they land. The
// first fill of a season is the long one (a Sleeper call per league-week),
// so it runs in a few calls and the tab shows what it has meanwhile. The fill
// belongs to the page, not to the tab: leaving the tab and coming back finds
// it still running and keeps following it.
// ============================================================

const log = logger("hooks/useFaceoff");

/** The server is asked again at most this often in one browser session. */
const FILL_EVERY_MS = 10 * 60 * 1000;
const FILL_KEY = "dz:faceoffFill";
const FILL_MAX_CALLS = 8;

const isMissingRelation = (msg: string) => /does not exist|schema cache|Could not find the table/i.test(msg);

export interface FaceoffData {
  rows: FaceoffWeekRow[];
  /** The first read hasn't come back. */
  loading: boolean;
  /** The server is working out weeks it hadn't yet. */
  filling: boolean;
  /** League-weeks the last fill call left for later (0: all read). */
  pending: number;
  /** Migration 132 isn't applied. */
  missing: boolean;
  error: string | null;
}

interface DbRow {
  league_id: string;
  league_name: string | null;
  season: number;
  week: number;
  kind: string;
  version: number;
  result: FaceoffResult | null;
}

async function readRows(season: number): Promise<{ rows: FaceoffWeekRow[]; missing: boolean }> {
  try {
    const data = await selectAll<DbRow>((from, to) => supabase.from("lineup_faceoff_weeks")
      .select("league_id, league_name, season, week, kind, version, result").eq("season", season)
      .order("week").order("league_id").range(from, to).overrideTypes<DbRow[], { merge: false }>());
    const rows = data
      .filter((r) => Number(r.version) === FACEOFF_VERSION && r.result && Array.isArray(r.result.d) && r.result.m && r.result.c && r.result.u)
      .map((r): FaceoffWeekRow => ({
        leagueId: String(r.league_id), leagueName: r.league_name || "League", season: Number(r.season), week: Number(r.week),
        kind: (r.kind === "live" ? "live" : "retro") as FaceoffKind, result: r.result!,
      }));
    return { rows, missing: false };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (isMissingRelation(msg)) return { rows: [], missing: true };
    throw err;
  }
}

// ── The fill (one per page, whoever is watching) ─────────────

interface FillAnswer { table?: boolean; added?: number; pending?: number }

const fill = { running: false, pending: 0 };
/** Told when the fill starts, stops, or has written rows (`rows`: read them again). */
const watchers = new Set<(rows: boolean) => void>();
const tell = (rows: boolean) => { for (const w of watchers) w(rows); };

async function fillOnce(): Promise<FillAnswer | null> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return null;
  const res = await fetch("/api/projections/faceoff", { method: "POST", headers: { Authorization: `Bearer ${session.access_token}` } });
  if (!res.ok) {
    log.warn("face-off fill refused", { status: res.status });
    return null;
  }
  return (await res.json()) as FillAnswer;
}

async function startFill(): Promise<void> {
  let last = 0;
  try { last = Number(sessionStorage.getItem(FILL_KEY)) || 0; } catch { /* no storage: ask */ }
  if (fill.running || Date.now() - last < FILL_EVERY_MS) return;
  fill.running = true;
  fill.pending = 0;
  try { sessionStorage.setItem(FILL_KEY, String(Date.now())); } catch { /* fine */ }
  tell(false);
  try {
    for (let call = 0; call < FILL_MAX_CALLS; call++) {
      const answer = await fillOnce();
      if (!answer || !answer.table) break;
      const added = Number(answer.added) || 0;
      fill.pending = Number(answer.pending) || 0;
      tell(added > 0);
      // Nothing left, or nothing got done this call (Sleeper is down): stop asking for now.
      if (fill.pending === 0 || added === 0) break;
    }
  } catch (err) {
    log.warn("face-off fill failed", { err: String(err) });
  } finally {
    fill.running = false;
    // Weeks left over: the next opening asks again straight away.
    if (fill.pending > 0) { try { sessionStorage.removeItem(FILL_KEY); } catch { /* fine */ } }
    tell(false);
  }
}

/** Forget the fill's state (tests). */
export function resetFaceoffFill(): void {
  fill.running = false;
  fill.pending = 0;
  watchers.clear();
  try { sessionStorage.removeItem(FILL_KEY); } catch { /* fine */ }
}

// ── The hook ─────────────────────────────────────────────────

interface State {
  season: number | null;
  rows: FaceoffWeekRow[];
  missing: boolean;
  error: string | null;
  filling: boolean;
  pending: number;
}

const EMPTY: State = { season: null, rows: [], missing: false, error: null, filling: false, pending: 0 };

export function useFaceoff(season: number, enabled: boolean): FaceoffData {
  const [state, setState] = useState<State>(EMPTY);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const read = async (): Promise<boolean> => {
      try {
        const { rows, missing } = await readRows(season);
        if (!cancelled) setState({ season, rows, missing, error: null, filling: fill.running, pending: fill.pending });
        return !missing;
      } catch (err) {
        log.error("face-off read failed", { season, err: String(err) });
        // A failed re-read keeps the rows already shown.
        if (!cancelled) setState((s) => (s.season === season && s.rows.length ? s : { ...EMPTY, season, error: err instanceof Error ? err.message : String(err) }));
        return false;
      }
    };
    const watch = (rows: boolean) => {
      if (cancelled) return;
      if (rows) void read();
      else setState((s) => (s.season === season ? { ...s, filling: fill.running, pending: fill.pending } : s));
    };
    watchers.add(watch);
    void read().then((ok) => { if (ok && !cancelled) void startFill(); });
    return () => {
      cancelled = true;
      watchers.delete(watch);
    };
  }, [enabled, season]);

  const current = state.season === season ? state : EMPTY;
  return {
    rows: current.rows, loading: enabled && state.season !== season, filling: current.filling, pending: current.pending,
    missing: current.missing, error: current.error,
  };
}
