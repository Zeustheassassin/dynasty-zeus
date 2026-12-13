"use client";
// The user's depth chart record for the Depth Charts tab (offseason depth
// chart plan D6): every season he saved a chart for, graded on what is in so
// far (its draft, its Week-1 charts), and the weight that record earns the
// chart now, as the projection cron reads it. The grading: lib/
// depthChartGrade.ts; the reads: lib/depthChartRecord.ts. Read once per
// visit to the tab (a few small reads, a chart per part of the year).

import { useEffect, useRef, useState } from "react";
import { logger } from "../lib/logger";
import { chartPhase, trustForNow, type ChartOutcome, type TrustRead } from "../lib/depthChartGrade";
import { loadSeasonRecord, savedChartDays, type SeasonRecord } from "../lib/depthChartRecord";
import { nflDraftStart } from "../lib/helpers/draftClass";
import { nflTeamId } from "../lib/nflDraft";
import type { SleeperPlayer } from "../lib/types";

const log = logger("hooks/useChartRecord");

export interface ChartRecordState {
  loaded: boolean;
  /** Seasons with something graded, newest first. */
  records: SeasonRecord[];
  /** Seasons saved with nothing in to grade yet. */
  waiting: number[];
  /** The weight his record earns the chart being read now (null = no season graded at Week 1: the model's start). */
  trust: TrustRead[] | null;
  error: string | null;
}

export function useChartRecord(chartSeason: number, players: Readonly<Record<string, Pick<SleeperPlayer, "team">>>, enabled = true): ChartRecordState {
  const [state, setState] = useState<ChartRecordState>({ loaded: false, records: [], waiting: [], trust: null, error: null });
  // Read once the Sleeper players are in (moves before Week 1 are graded on their teams now).
  const playersIn = Object.keys(players).length > 0;
  const playersRef = useRef(players);
  useEffect(() => { playersRef.current = players; }, [players]);

  useEffect(() => {
    if (!enabled || !playersIn) return;
    let cancelled = false;
    const teamNow: ChartOutcome["teamNow"] = (id) => { const p = playersRef.current[id]; return p ? nflTeamId(p.team) : undefined; };
    (async () => {
      const { supabase } = await import("../lib/supabaseclient");
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.user) { if (!cancelled) setState((s) => ({ ...s, loaded: true })); return; }
      const now = Date.now();
      const saved = await savedChartDays(supabase, session.user.id);
      const records: SeasonRecord[] = [], waiting: number[] = [];
      for (const [season, days] of saved) {
        // Nothing can be in before the season's draft starts.
        if (now < nflDraftStart(season).getTime()) { waiting.push(season); continue; }
        const r = await loadSeasonRecord(supabase, { userId: session.user.id, season, days, now, teamNow });
        if (r.phases.length) records.push(r);
        else waiting.push(season);
      }
      // As the projection cron reads it: the two seasons before the chart's, in the same part of the year as now.
      const trust = trustForNow(records.filter((r) => r.season >= chartSeason - 2 && r.season < chartSeason), chartPhase("", chartSeason, now));
      if (!cancelled) setState({ loaded: true, records: records.sort((a, b) => b.season - a.season), waiting: waiting.sort((a, b) => b - a), trust, error: null });
    })().catch((e: unknown) => {
      const msg = e instanceof Error ? e.message : String(e);
      log.error("depth chart record read failed", { msg });
      if (!cancelled) setState((s) => ({ ...s, loaded: true, error: msg }));
    });
    return () => { cancelled = true; };
  }, [enabled, playersIn, chartSeason]);

  return state;
}
