"use client";
// ============================================================
// useRookieProjections — the rookie model on the draft board (stage 16 of
// the 2026-11-29 prediction-model plan; lib/projections/rookieClass.ts).
// Each board prospect's first NFL season: before the draft from his place on
// the consensus big board (capital only, the average room), and from the
// moment his pick is applied to the board from the real pick and his team's
// room, which the projection-model cron saves with its next-season rows
// (projection_outlook_runs.info.rookieRooms). Computed in the browser, so a
// pick applied on draft night shows at once. Display and the Simulator's
// mock rookie draft only: it never moves the board's order.
// ============================================================
import { useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabaseclient";
import { logger } from "../lib/logger";
import { nflDraftOver } from "../lib/helpers/draftClass";
import type { DraftBoardProspect } from "../lib/helpers/draftBoard";
import { consensusRankOf } from "../lib/scouting/consensusBoard";
import { projectedPickWindow } from "../lib/scouting/dynastyScore";
import type { NextSeasonRow } from "../lib/projections/outlook";
import { boardRookieRows, type RookieRooms } from "../lib/projections/rookieClass";
import type { RookieModel } from "../lib/projections/rookieModel";
import rookiesJson from "../lib/projections/models/rookies.json";

const log = logger("hooks/useRookieProjections");
export const ROOKIE_MODEL = rookiesJson as unknown as RookieModel;

/**
 * Every team's rooms going into `classYear`'s season, from the newest next-season save of the season before (null
 * until read, with no save, or on a save made before stage 16: a drafted prospect then reads the average room).
 */
export function useRookieRooms(classYear: number | null, enabled: boolean): RookieRooms | null {
  const [loaded, setLoaded] = useState<{ classYear: number; rooms: RookieRooms | null } | null>(null);
  useEffect(() => {
    if (!enabled || classYear == null) return;
    let cancelled = false;
    supabase.from("projection_outlook_runs").select("season, week, rooms:info->rookieRooms")
      .eq("season", classYear - 1).eq("kind", "next").order("week", { ascending: false }).limit(1)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) log.warn("rookie rooms read failed: drafted prospects read the average room", { err: error.message });
        const rooms = (data?.[0] as { rooms?: RookieRooms | null } | undefined)?.rooms ?? null;
        setLoaded({ classYear, rooms: rooms && Object.keys(rooms).length > 0 ? rooms : null });
      }, (err: unknown) => {
        if (cancelled) return;
        log.warn("rookie rooms read failed", { err: String(err) });
        setLoaded({ classYear, rooms: null });
      });
    return () => { cancelled = true; };
  }, [classYear, enabled]);
  return loaded && loaded.classYear === classYear ? loaded.rooms : null;
}

/** The board's prospects as rookie rows, by prospect id (empty until there are prospects). */
export function useBoardRookieRows(prospects: readonly DraftBoardProspect[], classYear: number | null, enabled: boolean): ReadonlyMap<string, NextSeasonRow> {
  // A pick only needs a room once it's on a row.
  const anyDrafted = useMemo(() => prospects.some((p) => p.draft_pick != null), [prospects]);
  const rooms = useRookieRooms(classYear, enabled && anyDrafted);
  return useMemo(() => {
    if (!enabled || classYear == null || prospects.length === 0) return new Map<string, NextSeasonRow>();
    return boardRookieRows(ROOKIE_MODEL, prospects, {
      classYear, rooms, rankOf: consensusRankOf, windowOf: projectedPickWindow, draftOver: nflDraftOver(classYear, new Date()),
    });
  }, [prospects, classYear, rooms, enabled]);
}
