import type { StrategicBucket } from "../../types";

/**
 * Maps (dynasty rank, redraft rank, leagueSize) → a strategic bucket label + Tailwind color.
 *
 * Uses percentile-based thresholds so the grid scales correctly for 8-team
 * and 14-team leagues alike:
 *   top20 = top-20% = ceil(n × 0.20)   — "Elite" cut
 *   top33 = top-33% = ceil(n × 0.33)   — upper-tier cut
 *   bot33 = bottom-33% cut = ceil(n × 0.67)  (ranks > bot33 are bottom third)
 *
 * 3×3 grid:
 *
 *              │ redRank ≤ top33  │ top33 < red ≤ bot33 │ redRank > bot33
 * ─────────────┼──────────────────┼─────────────────────┼─────────────────
 * dyn ≤ top33  │ Elite / True Con │ Almost There        │ Rebuilder
 * mid dynasty  │ Fading Contender │ Purgatory           │ Stranded
 * dyn > bot33  │ Window Closing   │ Fading Out          │ Hopeless
 *
 * Elite is the sub-case where BOTH ranks land in the top-20%.
 */
/** Directions are neutral outline chips (site revamp R0 / R2): no colour of their own. */
const DIRECTION_CHIP = "text-ink-2 bg-transparent border-line-strong";

export const getLeagueDirectionBucket = (dynRank: number, redRank: number, leagueSize = 12): { bucket: StrategicBucket; bucketColor: string } => {
  const n     = leagueSize;
  const top20 = Math.ceil(n * 0.20);
  const top33 = Math.ceil(n * 0.33);
  const bot33 = Math.ceil(n * 0.67);

  // ── Top-third dynasty ─────────────────────────────────────
  if (dynRank <= top33) {
    if (redRank <= top33) {
      // Elite: both in top-20%
      if (dynRank <= top20 && redRank <= top20)
        return { bucket: "Elite",          bucketColor: DIRECTION_CHIP };
      return   { bucket: "True Contender", bucketColor: DIRECTION_CHIP };
    }
    if (redRank <= bot33)
      return   { bucket: "Almost There",   bucketColor: DIRECTION_CHIP };
    return     { bucket: "Rebuilder",      bucketColor: DIRECTION_CHIP };
  }

  // ── Middle-third dynasty ──────────────────────────────────
  if (dynRank <= bot33) {
    if (redRank <= top33)
      return { bucket: "Fading Contender", bucketColor: DIRECTION_CHIP };
    if (redRank <= bot33)
      return { bucket: "Purgatory",        bucketColor: DIRECTION_CHIP };
    return   { bucket: "Stranded",         bucketColor: DIRECTION_CHIP };
  }

  // ── Bottom-third dynasty ──────────────────────────────────
  if (redRank <= top33)
    return { bucket: "Window Closing", bucketColor: DIRECTION_CHIP };
  if (redRank <= bot33)
    return { bucket: "Fading Out",     bucketColor: DIRECTION_CHIP };
  return   { bucket: "Hopeless",       bucketColor: DIRECTION_CHIP };
};

export type DynastyTier = "Contender" | "Middle" | "Rebuilding";

/** Coarse 3-band grouping of dynasty rank, same top33/bot33 thresholds as
 *  the bucket grid above — feeds Phase D's tiered standings bands (D3),
 *  which color-code by dynasty direction without needing the full 10-label
 *  bucket grid. */
export const getDynastyTier = (dynRank: number, leagueSize = 12): DynastyTier => {
  const n = leagueSize;
  const top33 = Math.ceil(n * 0.33);
  const bot33 = Math.ceil(n * 0.67);
  if (dynRank <= top33) return "Contender";
  if (dynRank <= bot33) return "Middle";
  return "Rebuilding";
};

/** Detached color lookup — lets adjusted buckets get the right colour
 *  without needing to re-derive ranks. */
export const getBucketColor = (bucket: string): string => {
  const map: Record<string, string> = {
    "Elite":            DIRECTION_CHIP,
    "True Contender":   DIRECTION_CHIP,
    "Almost There":     DIRECTION_CHIP,
    "Rebuilder":        DIRECTION_CHIP,
    "Fading Contender": DIRECTION_CHIP,
    "Window Closing":   DIRECTION_CHIP,
    "Purgatory":        DIRECTION_CHIP,
    "Stranded":         DIRECTION_CHIP,
    "Fading Out":       DIRECTION_CHIP,
    "Hopeless":         DIRECTION_CHIP,
  };
  return map[bucket] ?? DIRECTION_CHIP;
};
