// ============================================================
// The shipped ranges model (stage 10; scripts/model/fit-ranges.ts →
// models/ranges.json, 5 KB), typed, for the projection cron and the browser
// (the Projections Hub re-runs the simulation with a league's scoring; the
// Lineup Coach and the Simulator read it in stages 12–13). Client-safe.
// ============================================================

import type { RangesModel } from "./gameSim";
import rangesJson from "./models/ranges.json";

export const RANGES_MODEL = rangesJson as unknown as RangesModel;

/** Simulated games per run in the browser (the cron saves at DEFAULT_SIMS; fewer here keeps a week under ~half a second). */
export const BROWSER_SIMS = 1000;
