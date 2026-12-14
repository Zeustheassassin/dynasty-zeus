"use client";
// His depth chart drives Dynasty+ (stage D7a of the 2026-12-13 offseason depth
// chart plan; the rules: lib/depthChartLanding.ts). Run by the Depth Charts
// tab: once the chart season's NFL draft has started, it reads his board's
// drafted prospects of that class (linked to Sleeper) and, a moment after each
// change to his chart, writes what the chart says of each one to his row
// (prospects.landing_inputs.chart and, for a receiver at X / Z / Slot, Will
// Play (Post)). Only rows that change are written. The Big Board's Dynasty+
// reads them on its next visit. Nothing runs before the draft.

import { useEffect, useMemo, useRef, useState } from "react";
import { logger } from "../lib/logger";
import { chartLandingFor, chartLandingWrites, classRookieIds, type ChartLandingProspect } from "../lib/depthChartLanding";
import { chartDay, type ChartPlayer, type RoomLadder } from "../lib/depthChartBuilder";
import { draftedRookies } from "../lib/depthChartDraft";
import { ROOM_POSITIONS, type RoomPos } from "../lib/nflRooms";
import type { ClassDraft } from "./useClassDraft";

const log = logger("hooks/useChartLanding");
const WRITE_PAUSE_MS = 1500;
const COLS = "id, name, position, draft_class_year, draft_team, sleeper_id, will_play_post, landing_inputs";

export interface ChartLandingState {
  /** The class's draft has started (before it nothing is read or written). */
  active: boolean;
  /** Drafted prospects of the class on his board, linked to Sleeper (null = not read yet). */
  linked: number | null;
  /** Of those, the ones his chart places (in a room he ordered on the team that drafted them). */
  placed: number;
  /** The last write's failures, in words; null = none. */
  error: string | null;
}

export function useChartLanding({ season, ladders, chartPlayers, draft, ready }: {
  season: number;
  ladders: ReadonlyMap<number, Record<RoomPos, RoomLadder>>;
  chartPlayers: readonly ChartPlayer[];
  draft: ClassDraft;
  /** His chart and the contract calls (who leaves) are read, and Sleeper's players are in: until then a room can
   *  look different from his chart, so nothing is written. */
  ready: boolean;
}): ChartLandingState {
  const [prospects, setProspects] = useState<ChartLandingProspect[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  useEffect(() => {
    if (!draft.started) return;
    let cancelled = false;
    (async () => {
      const { supabase } = await import("../lib/supabaseclient");
      const { data, error: err } = await supabase.from("prospects").select(COLS)
        .eq("draft_class_year", season).not("draft_team", "is", null).not("sleeper_id", "is", null)
        .in("position", [...ROOM_POSITIONS]);
      if (cancelled) return;
      if (err) { log.warn("drafted prospects not read", { msg: err.message }); setProspects([]); return; }
      setProspects((data ?? []) as unknown as ChartLandingProspect[]);
    })().catch((e: unknown) => { log.error("drafted prospects read failed", { msg: String(e) }); if (!cancelled) setProspects([]); });
    return () => { cancelled = true; };
  }, [season, draft.started]);

  const rookies = useMemo(
    () => classRookieIds(draftedRookies(draft.picks, chartPlayers), prospects ?? [], season),
    [draft.picks, chartPlayers, prospects, season],
  );

  useEffect(() => {
    if (!ready || !draft.loaded || !prospects?.length || !chartPlayers.length) return;
    const timer = setTimeout(() => {
      if (busy.current) return;
      const writes = chartLandingWrites(prospects, ladders, rookies, season, chartDay(new Date()));
      if (!writes.length) return;
      busy.current = true;
      (async () => {
        const { supabase } = await import("../lib/supabaseclient");
        const stamp = new Date().toISOString();
        const done = await Promise.all(writes.map(async (w) => {
          const { error: err } = await supabase.from("prospects")
            .update({ landing_inputs: w.landing_inputs, ...(w.will_play_post !== undefined ? { will_play_post: w.will_play_post } : {}), updated_at: stamp })
            .eq("id", w.id);
          if (err) { log.error("chart → Dynasty+ write failed", { name: w.name, msg: err.message }); return null; }
          log.info("chart → Dynasty+", { name: w.name, what: w.what });
          return w;
        }));
        const ok = new Map(done.filter((w): w is NonNullable<typeof w> => w != null).map((w) => [w.id, w]));
        const failed = writes.length - ok.size;
        setError(failed ? `${failed} of ${writes.length} prospects didn't save what your chart says; it tries again on your next change.` : null);
        if (ok.size) {
          setProspects((prev) => (prev ?? []).map((p) => {
            const w = ok.get(p.id);
            return w ? { ...p, landing_inputs: w.landing_inputs, ...(w.will_play_post !== undefined ? { will_play_post: w.will_play_post } : {}) } : p;
          }));
        }
      })()
        .catch((e: unknown) => { log.error("chart → Dynasty+ writes failed", { msg: String(e) }); setError("Couldn't save what your chart says to your board; it tries again on your next change."); })
        .finally(() => { busy.current = false; });
    }, WRITE_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [ready, draft.loaded, prospects, chartPlayers.length, ladders, rookies, season]);

  const placed = useMemo(
    () => (prospects ?? []).filter((p) => chartLandingFor(p, ladders, rookies) != null).length,
    [prospects, ladders, rookies],
  );

  return { active: draft.started, linked: prospects?.length ?? null, placed, error };
}
