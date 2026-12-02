"use client";
// ============================================================
// useDraftCapital — where the last two NFL draft classes were taken, by
// Sleeper id (stage 28a of the 2026-11-30 Trade Finder rework plan). The
// trade generator reads a first- or second-year player taken in the first
// round as a young cornerstone (lib/helpers/generator/tradeGain.ts
// isCornerstone), and Sleeper's directory has no draft pick.
// ============================================================
// One small read of nfl_player_ids (the nflverse id table the nfl-data cron
// keeps: migration 112, readable by any signed-in user), shared by every
// screen for the session. A failed read leaves the map empty: the engine is
// still built, with no cornerstones, and the failure is logged.
// ============================================================
import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseclient";
import { logger } from "../lib/logger";

const log = logger("hooks/useDraftCapital");

/** Picks past this are never read (the generator's line is the first round; a little room for a change to it). */
export const DRAFT_CAPITAL_MAX_PICK = 64;
/** The classes read: this season's and the two before. Sleeper's years of experience decide who is in his first two
 *  seasons; a class too many costs nothing, and out of season the clock already names the season to come. */
export const DRAFT_CAPITAL_CLASSES = 3;

export type DraftPicks = Readonly<Record<string, number>>;
const NONE: DraftPicks = {};

const cache = new Map<number, Promise<DraftPicks>>();
/** Forget the cached reads (tests). */
export const clearDraftCapitalCache = () => cache.clear();

export function loadDraftCapital(season: number): Promise<DraftPicks> {
  const hit = cache.get(season);
  if (hit) return hit;
  const promise = (async (): Promise<DraftPicks> => {
    const { data, error } = await supabase.from("nfl_player_ids")
      .select("sleeper_id, draft_number")
      .not("sleeper_id", "is", null)
      .gte("rookie_year", season - (DRAFT_CAPITAL_CLASSES - 1))
      .lte("draft_number", DRAFT_CAPITAL_MAX_PICK);
    if (error) throw new Error(error.message);
    const out: Record<string, number> = {};
    for (const row of (data ?? []) as Array<{ sleeper_id: string | null; draft_number: number | null }>) {
      if (row.sleeper_id && row.draft_number != null && row.draft_number >= 1) out[String(row.sleeper_id)] = Number(row.draft_number);
    }
    return out;
  })();
  cache.set(season, promise);
  // A failed read is tried again the next time a screen asks.
  promise.catch(() => { if (cache.get(season) === promise) cache.delete(season); });
  return promise;
}

/** `ready` turns true when the read has come back, with rows or without. */
export function useDraftCapital(season: number | null | undefined): { picks: DraftPicks; ready: boolean } {
  const [state, setState] = useState<{ season: number; picks: DraftPicks } | null>(null);
  useEffect(() => {
    if (!season) return;
    let cancelled = false;
    loadDraftCapital(season).then(
      (picks) => { if (!cancelled) setState({ season, picks }); },
      (err: unknown) => {
        log.error("draft capital read failed", { err: String(err) });
        if (!cancelled) setState({ season, picks: NONE });
      },
    );
    return () => { cancelled = true; };
  }, [season]);
  const current = !!season && state?.season === season;
  return { picks: current ? state!.picks : NONE, ready: current };
}
