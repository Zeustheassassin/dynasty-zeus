"use client";
// ============================================================
// useSimModel — the projection model for the Season Simulator (stage 13 of
// the 2026-11-29 prediction-model plan). Follows the lineup tools' one
// Consensus | Model choice (useLineupProjections): when they use the model,
// so do the live Simulator, the trade previews and User Scout (the server's saved sims follow the switch rule).
// This week's lines and simulated games are the lineup tools' own (no second
// read); this hook adds next week's saves and the last SIM_LOOKBACK_WEEKS
// weeks' (lib/projections/simModelData.ts), re-read hourly while the app is
// visible, and builds the SimModel each league scores with forLeague.
// ============================================================
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../../lib/supabaseclient";
import { logger } from "../../lib/logger";
import { loadSimModelData } from "../../lib/projections/simModelData";
import { buildLaterDraws, SimModel, type SimModelData } from "../../lib/projections/simModel";
import { useVisibilityPolling } from "./useVisibilityPolling";
import type { LineupProjections } from "./useLineupProjections";

const log = logger("app/hooks/useSimModel");
const REFRESH_MS = 60 * 60_000;

export type SimModelStatus = "off" | "loading" | "ready";

export interface SimModelState {
  /** The model the Simulator reads (null: the consensus). */
  model: SimModel | null;
  /** "loading": the model is wanted and its weeks are still being read. */
  status: SimModelStatus;
}

export function useSimModel(lp: LineupProjections): SimModelState {
  const wanted = lp.enabled && lp.wanted === "model";
  const active = lp.active === "model" && !!lp.modelWeek;
  const key = `${lp.season}:${lp.week}`;
  const [others, setOthers] = useState<{ key: string; data: SimModelData | null; failed: boolean } | null>(null);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    try {
      // `null` for this week: the lineup tools' copy is used, so only the other weeks are read.
      const data = await loadSimModelData(supabase, lp.season, lp.week, null);
      if (request === requestRef.current) setOthers({ key, data, failed: false });
    } catch (err) {
      log.warn("model weeks read failed: the Simulator uses this week's lines only", { key, err: String(err) });
      if (request === requestRef.current) setOthers((o) => (o?.key === key ? o : { key, data: null, failed: true }));
    }
  }, [lp.season, lp.week, key]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async read of an external store; state is set after the await
    if (active) void load();
  }, [active, load]);
  useVisibilityPolling(() => load(), active ? REFRESH_MS : null);

  const loaded = others?.key === key ? others : null;
  const data = useMemo((): SimModelData | null => (
    active && loaded && lp.modelWeek ? { season: lp.season, week: lp.week, current: lp.modelWeek, others: loaded.data?.others ?? [], ros: loaded.data?.ros ?? null } : null
  ), [active, loaded, lp.modelWeek, lp.season, lp.week]);
  // Later weeks' games don't depend on the chances to play, so an inactives update doesn't simulate them again.
  const laterDraws = useMemo(() => (data ? buildLaterDraws(data) : null), [data]);
  const model = useMemo(
    () => (data && laterDraws ? new SimModel(data, { chanceAt: lp.chanceAt, currentDraws: lp.draws, laterDraws }) : null),
    [data, laterDraws, lp.chanceAt, lp.draws]
  );

  const status: SimModelStatus = !wanted ? "off"
    // The lineup tools still reading this week, or this hook the other weeks: wait. No save for the week (or a
    // failed read): the consensus, as the lineup tools do.
    : lp.modelStatus === "loading" || (active && !loaded) ? "loading"
      : model ? "ready" : "off";
  return { model: status === "ready" ? model : null, status };
}
