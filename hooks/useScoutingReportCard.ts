// ============================================================
// useScoutingReportCard: the NFL seasons a drafted class's report card reads
// (stage 18 of the 2026-11-29 prediction-model plan; lib/scouting/reportCard.ts).
// Each window season's totals per player come from nfl_season_totals
// (migration 121, ~650 rows a season), scored and ranked here. Draft History's
// outcome tiers (consensus_player_grades.tier_grades, the user's own marks) come
// along for a column. Loaded when the tab opens, once per class.
// ============================================================

import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseclient";
import { logger } from "../lib/logger";
import { REPORT_YEARS, SEASON_TOTAL_KEYS, seasonPool, type SeasonPool, type SeasonTotalsRow } from "../lib/scouting/reportCard";
import { sanitizeTierMap, type PlayerTier } from "../lib/draft/playerTier";

const log = logger("hooks/useScoutingReportCard");

const isMissing = (msg: string) => /does not exist|schema cache|Could not find the function/i.test(msg);

/** The NFL season a date falls in (September through February belong to the September's year). */
export const nflSeasonOf = (now: Date): number => (now.getMonth() < 2 ? now.getFullYear() - 1 : now.getFullYear());

export interface ReportCardData {
  pools: Map<number, SeasonPool>;
  /** Draft History's outcome tiers, keyed "{class}_{sleeper id}". */
  tiers: Record<string, PlayerTier>;
}

export interface ReportCardLoad {
  data: ReportCardData | null;
  loading: boolean;
  /** Migration 121 isn't applied yet. */
  missing: boolean;
  error: string | null;
}

interface Loaded {
  key: string;
  data: ReportCardData | null;
  missing: boolean;
  error: string | null;
}

export function useScoutingReportCard(classYear: number | null, userId: string | null): ReportCardLoad {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const key = classYear == null ? "" : `${classYear}:${userId ?? ""}`;

  useEffect(() => {
    if (classYear == null) return;
    let cancelled = false;
    const current = nflSeasonOf(new Date());
    const seasons = Array.from({ length: REPORT_YEARS }, (_, k) => classYear + k).filter((s) => s <= current);
    (async () => {
      try {
        const results = await Promise.all(seasons.map(async (season) => {
          const { data, error } = await supabase.rpc("nfl_season_totals", { p_season: season, p_keys: [...SEASON_TOTAL_KEYS] });
          if (error) throw error;
          return seasonPool(season, (data ?? []) as SeasonTotalsRow[]);
        }));
        let tiers: Record<string, PlayerTier> = {};
        if (userId) {
          const { data, error } = await supabase.from("consensus_player_grades").select("tier_grades").eq("user_id", userId).maybeSingle();
          if (error) log.warn("tier grades not read", { err: error.message });
          else tiers = sanitizeTierMap((data as { tier_grades?: unknown } | null)?.tier_grades);
        }
        if (cancelled) return;
        setLoaded({ key: `${classYear}:${userId ?? ""}`, data: { pools: new Map(results.map((p) => [p.season, p])), tiers }, missing: false, error: null });
      } catch (err) {
        const msg = err instanceof Error ? err.message : typeof err === "object" && err && "message" in err ? String((err as { message: unknown }).message) : String(err);
        if (cancelled) return;
        if (isMissing(msg)) {
          setLoaded({ key: `${classYear}:${userId ?? ""}`, data: null, missing: true, error: null });
        } else {
          log.error("report card seasons failed", { classYear, err: msg });
          setLoaded({ key: `${classYear}:${userId ?? ""}`, data: null, missing: false, error: msg });
        }
      }
    })();
    return () => { cancelled = true; };
  }, [classYear, userId]);

  const fresh = loaded != null && loaded.key === key;
  return {
    data: fresh ? loaded.data : null,
    loading: classYear != null && !fresh,
    missing: fresh ? loaded.missing : false,
    error: fresh ? loaded.error : null,
  };
}
