// How much of a full sample each prospect has charted: the Big Board's
// sample dot. A prospect's share is his plays over his position's full sample,
// capped at 100%.
//
// Full samples are the user's (sampleTiers.ts SAMPLE_FULL_PLAYS): QB 180
// throws, RB 100 runs (125 until 2026-11-19), WR 155 routes (160 until
// 2026-12-22), TE 140 routes.
// They set the dots and the Prospect board's Fully Charted (deriveChartingDecision,
// 2026-11-19), nothing else. The AE Score keeps its own full-trust ceilings
// (aeComposite.ts trustAt), which these don't touch. Each counts the plays the
// position's headline AE metric reads: graded throws (AAE), runs with a known
// run type (SRAE), routes (SAE; every WR's equals his total routes) and rated
// TE routes (TE-SAER).
//
// A count-only route (Love of the Game, routeVariants.ts COUNT_ONLY_SUB_ROUTES)
// is on the count too, though SAE / TE-SAER never grade it: the user,
// 2026-12-16, "should not have made a prospect go from a full sample to a
// almost full sample". So a WR / TE's count is the headline sample's routes
// plus his count-only ones; the floor (null n) is still the score's own.
//
// The user's tiers: green full, yellow 50–99.9%, orange 25–49.9%, red under
// 25%. Every sample floor (25 throws, 15 runs or routes) is 15% of its full
// sample or less, so a prospect under the floor is red.

import type { ProspectWithStats } from "../types";
import type { CompositePos } from "./aeComposite";
import { isCompositePos, SAMPLE_UNIT, type CompositeInputs } from "./prospectScores";
import { SAMPLE_FULL_PLAYS, sampleTier, type SampleTier } from "./sampleTiers";

export { SAMPLE_TIERS, samplePct, sampleTier, type SampleTier } from "./sampleTiers";

/** A position's full sample: the metric whose plays count, and how many. */
export interface SampleFull {
  key: string;
  label: string;
  input: Exclude<keyof CompositeInputs, "extra" | "spreadFrom">;
  full: number;
}

export const SAMPLE_FULL: Record<CompositePos, SampleFull> = {
  QB: { key: "aae",     label: "AAE",     input: "qb",      full: SAMPLE_FULL_PLAYS.QB },
  RB: { key: "srae",    label: "SRAE",    input: "rb",      full: SAMPLE_FULL_PLAYS.RB },
  WR: { key: "sae",     label: "SAE",     input: "wr",      full: SAMPLE_FULL_PLAYS.WR },
  TE: { key: "te_saer", label: "TE-SAER", input: "teRoute", full: SAMPLE_FULL_PLAYS.TE },
};

export interface SampleSize extends SampleFull {
  /** Plays charted; null under the metric's sample floor. */
  n: number | null;
  /** Share of full, 0–1. */
  share: number;
  tier: SampleTier;
}

/** Every QB / RB / WR / TE prospect's sample against his position's full sample.
 *  `countOnly`: each WR / TE's count-only routes (prospectScores.ts AEScores.countOnlyRoutes). */
export function sampleSizes(
  prospects: readonly ProspectWithStats[],
  inputs: CompositeInputs,
  countOnly?: ReadonlyMap<string, number>,
): Map<string, SampleSize> {
  const out = new Map<string, SampleSize>();
  for (const p of prospects) {
    if (!isCompositePos(p.position)) continue;
    const f = SAMPLE_FULL[p.position];
    const graded = inputs[f.input].get(p.id)?.n ?? null;
    const n = graded == null ? null : graded + (countOnly?.get(p.id) ?? 0);
    out.set(p.id, { ...f, n, share: Math.min(1, (n ?? 0) / f.full), tier: sampleTier(n ?? 0, f.full) });
  }
  return out;
}

/** "120 of 180 throws", "200 throws (full at 180)", or why there's no count. */
export function sampleText(s: SampleFull & { n: number | null }): string {
  const unit = SAMPLE_UNIT[s.key] ?? "plays";
  if (s.n == null) return `under the ${s.label} sample floor (full at ${s.full} ${unit})`;
  return s.n >= s.full ? `${s.n} ${unit} (full at ${s.full})` : `${s.n} of ${s.full} ${unit}`;
}
