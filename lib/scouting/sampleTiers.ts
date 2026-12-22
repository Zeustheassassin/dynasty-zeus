// The sample dot's tiers (sampleSize.ts has the rest), on their own so the
// Draft Hub's board can draw saved dots, and the Prospect board's Fully
// Charted can read the full samples, without loading the scoring code.
//
// The user's tiers: green full, yellow 50–99.9%, orange 25–49.9%, red under 25%.

export type SampleTier = "full" | "half" | "quarter" | "low";

export const SAMPLE_TIERS: { tier: SampleTier; label: string; dot: string }[] = [
  { tier: "full",    label: "Full",      dot: "bg-emerald-400" },
  { tier: "half",    label: "50–99.9%",  dot: "bg-yellow-400" },
  { tier: "quarter", label: "25–49.9%",  dot: "bg-hue-orange" },
  { tier: "low",     label: "Under 25%", dot: "bg-red-500" },
];

/**
 * A full sample, in the plays the position's headline AE metric reads: QB
 * graded throws, RB runs with a known run type, WR routes, TE rated routes.
 * The user's (2026-10-09). RB 125 → 100 on 2026-11-19 ("a lot of these backs
 * are only getting 120 carries in a full season as these college programs run
 * split backfields a ton"). WR 160 → 155 on 2026-12-22 (the user's ask).
 */
export const SAMPLE_FULL_PLAYS: Record<"QB" | "RB" | "WR" | "TE", number> = { QB: 180, RB: 100, WR: 155, TE: 140 };

/** Plays a half sample needs, rounded up: QB 90, RB 50, WR 78, TE 70 (Chart Next's 61–150
 *  goal, and the imported-game "Count in sample" switch's in-app floor). */
export function halfSamplePlays(pos: "QB" | "RB" | "WR" | "TE"): number {
  return Math.ceil(SAMPLE_FULL_PLAYS[pos] / 2);
}

/** Whole percent of a full sample, rounded down and capped at 100: 100 of 150
 *  routes is 66%. Integer maths, so 29 of 100 is 29 (0.29 × 100 is 28.999…). */
export function samplePct(n: number, full: number): number {
  if (!(full > 0) || !(n > 0)) return 0;
  return Math.min(100, Math.floor((n * 100) / full));
}

export function sampleTier(n: number, full: number): SampleTier {
  if (n >= full) return "full";
  if (n >= full * 0.5) return "half";
  if (n >= full * 0.25) return "quarter";
  return "low";
}
