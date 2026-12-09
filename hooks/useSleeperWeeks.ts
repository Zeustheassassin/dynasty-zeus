"use client";
import { useEffect, useState } from "react";
import type { WeeklyProjectionWeek } from "../lib/helpers/weeklyProjections";
import { getWeeklyProjectionsRange } from "../lib/weeklyProjectionsStore";

// ============================================================
// useSleeperWeeks — Sleeper's weekly projections for a list of weeks (the
// Outliers tab's weeks-left view, 2026-12-09), through the store the season
// simulator shares (lib/weeklyProjectionsStore.ts), so a week the app already
// read isn't read again. A week that failed is absent from `weeks`.
// ============================================================

export interface SleeperWeeksState {
  /** The weeks that loaded (null: not read yet). */
  weeks: Record<number, WeeklyProjectionWeek> | null;
  loading: boolean;
}

/** `weeks` must keep its identity between renders (useMemo). Read once `enabled` is true. */
export function useSleeperWeeks(season: number, weeks: readonly number[], enabled: boolean): SleeperWeeksState {
  const key = `${season}:${weeks.join(",")}`;
  const [loaded, setLoaded] = useState<{ key: string; weeks: Record<number, WeeklyProjectionWeek> } | null>(null);
  useEffect(() => {
    if (!enabled || weeks.length === 0) return;
    let cancelled = false;
    getWeeklyProjectionsRange(String(season), weeks)
      .then((res) => { if (!cancelled) setLoaded({ key, weeks: res }); })
      .catch(() => { if (!cancelled) setLoaded({ key, weeks: {} }); });
    return () => { cancelled = true; };
  }, [enabled, season, weeks, key]);
  const mine = loaded?.key === key ? loaded.weeks : null;
  return { weeks: mine, loading: enabled && weeks.length > 0 && mine == null };
}
