// ============================================================
// The value engine's fitted numbers (stage 21 of the 2026-11-30 Trade Finder
// rework plan). The file is written by scripts/model/fit-value-engine.ts.
// ============================================================

import type { ModelPosition } from "../../projections/playerLayer";
import valueEngineJson from "./models/valueEngine.json";

/** 0 = not a starter, 1 = a starter, 2 = a top-third starter at his position. */
export type StartTier = 0 | 1 | 2;

export interface ValueEngineModel {
  builtAt: string;
  /** A package is worth (Σ vᵏ)^(1/k): the best piece counts for more than the pieces added up. The k at which
   *  completed trades come out even. */
  packageK: number;
  /** By position: the chance a player is a starter k seasons from now (k = 1 … chance[..].length), by what he is this
   *  season (tier) and his age on September 1 of it. `chance[tier][age − ageFrom][k − 1]`. */
  startable: Record<ModelPosition, { ageFrom: number; ageTo: number; chance: number[][][] }>;
  /** The starters counted per position when the chances were fitted (the best by points a game, 6+ games). */
  startableCut: Record<ModelPosition, number>;
  /** NFL draft classes: every QB / RB / WR / TE taken, as [position, overall pick]. The pick curve for a league's own
   *  format is built from these and the rookie model (./slotCurve.ts). */
  classes: Record<string, [ModelPosition, number][]>;
  /** What a rookie-draft pick turned out to be worth next to "the k-th best rookie by the model", by overall pick
   *  (the newest class's real rookie drafts; index 0 = the 1.01). Past the end: the last value. */
  draftOrderFactor: number[];
  notes?: Record<string, unknown>;
}

export const VALUE_ENGINE_MODEL = valueEngineJson as unknown as ValueEngineModel;
