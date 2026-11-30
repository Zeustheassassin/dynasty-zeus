"use client";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseclient";
import { logger } from "../lib/logger";
import { callWeeks, type PlayerCallRow } from "../lib/projections/playerCalls";

// ============================================================
// useProjectionCalls — the user's calls on players (stage 11 of the
// 2026-11-29 prediction-model plan; migration 118): the week's calls (and
// the later weeks' rows of each, for "through week N"), save a call for
// this week through a later one (a row per week), clear it from this week
// on. The projection-model cron applies a changed call on its next hourly
// run (a "calls" save) and keeps the line with it apart from the model's own.
// ============================================================

const log = logger("hooks/useProjectionCalls");
const TABLE = "projection_player_calls";
const COLUMNS = "season, week, player_gsis, player_sleeper_id, player_name, team, position, play, role_of_gsis, role_of_name, usage, note, updated_at";

const isMissingRelation = (msg: string) => /does not exist|schema cache|Could not find the table/i.test(msg);

export type CallInput = Omit<PlayerCallRow, "season" | "week" | "updated_at">;

export interface ProjectionCallsApi {
  /** The week's calls by player gsis. */
  calls: Map<string, PlayerCallRow>;
  /** gsis → the last week a call of his runs through (this week's row and the ones after it). */
  throughWeek: Map<string, number>;
  /** Migration 118 hasn't run. */
  missing: boolean;
  error: string | null;
  save: (call: CallInput, through: number) => Promise<string | null>;
  clear: (gsis: string, alsoLater: boolean) => Promise<string | null>;
}

export function useProjectionCalls(season: number, week: number | null): ProjectionCallsApi {
  const [calls, setCalls] = useState<Map<string, PlayerCallRow>>(new Map());
  const [throughWeek, setThroughWeek] = useState<Map<string, number>>(new Map());
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (week == null) return;
    let cancelled = false;
    (async () => {
      const { data, error: err } = await supabase.from(TABLE).select(COLUMNS).eq("season", season).gte("week", week).order("week");
      if (cancelled) return;
      if (err) {
        if (isMissingRelation(err.message)) {
          setMissing(true);
          setCalls(new Map());
          setThroughWeek(new Map());
          return;
        }
        log.warn("projection_player_calls read failed", { err: err.message });
        setError(err.message);
        return;
      }
      const rows = (data ?? []) as PlayerCallRow[];
      const now = new Map(rows.filter((r) => r.week === week).map((r) => [r.player_gsis, r]));
      // A call runs through the last week of an unbroken run of rows from this week.
      const through = new Map<string, number>();
      for (const gsis of now.keys()) {
        let last = week;
        while (rows.some((r) => r.player_gsis === gsis && r.week === last + 1)) last++;
        through.set(gsis, last);
      }
      setMissing(false);
      setError(null);
      setCalls(now);
      setThroughWeek(through);
    })();
    return () => { cancelled = true; };
  }, [season, week, reloadKey]);

  const save = useCallback(async (call: CallInput, through: number): Promise<string | null> => {
    if (week == null) return "no week";
    const at = new Date().toISOString();
    const weeks = callWeeks(week, through);
    const { error: err } = await supabase.from(TABLE)
      .upsert(weeks.map((w) => ({ season, week: w, ...call, updated_at: at })), { onConflict: "season,week,player_gsis" });
    if (err) {
      log.warn("projection_player_calls save failed", { err: err.message });
      return err.message;
    }
    // Shortened: the weeks past the new end that the old call ran through.
    const old = throughWeek.get(call.player_gsis);
    if (old != null && old > weeks[weeks.length - 1]) {
      const { error: cut } = await supabase.from(TABLE).delete().eq("season", season).eq("player_gsis", call.player_gsis)
        .gt("week", weeks[weeks.length - 1]).lte("week", old);
      if (cut) log.warn("projection_player_calls trim failed", { err: cut.message });
    }
    setReloadKey((k) => k + 1);
    return null;
  }, [season, week, throughWeek]);

  const clear = useCallback(async (gsis: string, alsoLater: boolean): Promise<string | null> => {
    if (week == null) return "no week";
    let q = supabase.from(TABLE).delete().eq("season", season).eq("player_gsis", gsis);
    q = alsoLater ? q.gte("week", week).lte("week", throughWeek.get(gsis) ?? week) : q.eq("week", week);
    const { error: err } = await q;
    if (err) {
      log.warn("projection_player_calls clear failed", { err: err.message });
      return err.message;
    }
    setReloadKey((k) => k + 1);
    return null;
  }, [season, week, throughWeek]);

  return { calls, throughWeek, missing, error, save, clear };
}

/** One player's calls over the season (the player page), newest week first. */
export async function readPlayerCalls(season: number, gsis: string): Promise<PlayerCallRow[]> {
  const { data, error } = await supabase.from(TABLE).select(COLUMNS).eq("season", season).eq("player_gsis", gsis).order("week", { ascending: false });
  if (error) {
    if (!isMissingRelation(error.message)) log.warn("projection_player_calls player read failed", { err: error.message });
    return [];
  }
  return (data ?? []) as PlayerCallRow[];
}
