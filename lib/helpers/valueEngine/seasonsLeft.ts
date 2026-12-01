// ============================================================
// Seasons left as a starter (stage 21 of the 2026-11-30 Trade Finder rework
// plan; the user's 6.1: fitted seasons left instead of age cutoffs). Pure.
// ============================================================
// valueEngine.json `startable`: the chance a player is a starter k seasons
// from now, by position, what he is this season (not a starter / a starter /
// a top-third starter) and his age (scripts/model/fit-value-engine.ts on
// 2014-2025). The old Finder's lines (RB 25+, QB 31+, WR / TE 29+ = "old")
// are replaced by reading the chance for the season a team is built for.
// ============================================================

import type { ModelPosition } from "../../projections/playerLayer";
import type { StartTier, ValueEngineModel } from "./model";

/** The chances for k = 1 … (the fit's reach) seasons from now. Empty without a fit for the position. */
export function startChances(model: ValueEngineModel, pos: ModelPosition, tier: StartTier, age: number | null): number[] {
  const table = model.startable?.[pos];
  if (!table) return [];
  const a = Math.round(Math.min(table.ageTo, Math.max(table.ageFrom, age ?? (table.ageFrom + table.ageTo) / 2)));
  return table.chance[tier]?.[a - table.ageFrom] ?? [];
}

/** The chance he is a starter `k` seasons from now (k = 0: what he is today). Past the fit's reach the last step repeats. */
export function startChance(model: ValueEngineModel, pos: ModelPosition, tier: StartTier, age: number | null, k: number): number {
  if (k <= 0) return tier >= 1 ? 1 : 0;
  const list = startChances(model, pos, tier, age);
  if (list.length === 0) return 0;
  if (k <= list.length) return list[k - 1];
  const last = list[list.length - 1], before = list[list.length - 2] ?? last;
  const step = before > 0 ? Math.min(1, last / before) : 0;
  return last * Math.pow(step, k - list.length);
}

/** Expected seasons as a starter after this one, over the fit's reach. */
export function seasonsLeft(model: ValueEngineModel, pos: ModelPosition, tier: StartTier, age: number | null): number {
  return startChances(model, pos, tier, age).reduce((s, v) => s + v, 0);
}
