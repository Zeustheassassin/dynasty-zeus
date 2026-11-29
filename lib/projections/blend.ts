// ============================================================
// The consensus blend's weights and math, outside the hook (stage 3 of the
// 2026-11-29 prediction-model plan: grade "today's blend" from the saved
// source rows of stage 1).
// ============================================================
// useProjections.loadProjections builds the app's consensus as each source
// arrives; blendSourceProjections rebuilds the same number for one player
// from rows already in hand (projection_snapshot_rows). Same weights, same
// rules, so the report card grades what the app showed:
//
//   Sleeper (RotoWire), ESPN   stat line scored with the league's rules;
//                              a line worth 0 or less is left out
//   FantasyPros, numberFire    their own single number (FantasyPros PPR,
//                              numberFire its default) × the player's
//                              league ÷ default ratio from the stat-line
//                              sources (1 when neither has him), when > 0
//   consensus                  Σ weight × points ÷ Σ weight of the sources
//                              that have him, to 0.1
// ============================================================

import { computeLeagueFpts, DEFAULT_SCORING } from "../helpers/scoring";

// ── Projection sources (weights sum to 1.0) ────────────────────────────────
export const PROJ_SOURCES = [
  { id: "fantasypros" as const, label: "FantasyPros",     tier: 1, weight: 0.35 },
  { id: "numberfire"  as const, label: "numberFire",      tier: 1, weight: 0.25 },
  { id: "espn"        as const, label: "ESPN",            tier: 1, weight: 0.25 },
  { id: "sleeper"     as const, label: "RotoWire/Sleeper", tier: 2, weight: 0.15 },
];
export type ProjSourceId = typeof PROJ_SOURCES[number]["id"];

export const sourceWeight = (id: ProjSourceId): number => PROJ_SOURCES.find((s) => s.id === id)!.weight;

/** Raw stat categories kept on the consensus stat line (the Stat Detail tab + CSV export). Only
 *  the stat-line sources (Sleeper, ESPN) feed it. */
export const STAT_CATEGORIES = [
  "pass_yd", "pass_td", "pass_int",
  "rush_yd", "rush_td",
  "rec", "rec_yd", "rec_td",
] as const;

export function pickStatCategories(stats: Record<string, number> | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  if (!stats) return out;
  for (const key of STAT_CATEGORIES) {
    const v = stats[key];
    if (typeof v === "number" && v !== 0) out[key] = v;
  }
  return out;
}

/** One source's projection for one player, as saved (sourceRows.ts SourceProjectionRow). */
export interface BlendSourceInput {
  stats: Record<string, number>;
  /** The source's own points (FantasyPros / numberFire use it; Sleeper has none). */
  fpts: number | null;
}

export interface BlendResult {
  /** The consensus points, to 0.1 (ProjectionRow.fpts). */
  fpts: number;
  /** Each source's points as they entered the blend (league-scored or scaled). */
  sourceFpts: Partial<Record<ProjSourceId, number>>;
  /** The consensus stat line (STAT_CATEGORIES, Sleeper + ESPN weighted), or null. */
  stats: Record<string, number> | null;
}

const STAT_LINE_SOURCES = ["sleeper", "espn"] as const;
const SINGLE_NUMBER_SOURCES = ["fantasypros", "numberfire"] as const;

/** The app's consensus for one player from the sources that have him, or null when none counts. */
export function blendSourceProjections(
  perSource: Partial<Record<ProjSourceId, BlendSourceInput>>,
  position: string,
  scoring: Record<string, number> = DEFAULT_SCORING
): BlendResult | null {
  let weighted = 0;
  let totalWeight = 0;
  const sourceFpts: Partial<Record<ProjSourceId, number>> = {};
  let ratioSum = 0;
  let ratioWeight = 0;
  const statSums: Record<string, number> = {};
  let statWeight = 0;

  for (const id of STAT_LINE_SOURCES) {
    const row = perSource[id];
    if (!row) continue;
    const w = sourceWeight(id);
    const league = computeLeagueFpts(row.stats, scoring, position);
    if (league <= 0) continue;
    weighted += league * w;
    totalWeight += w;
    sourceFpts[id] = league;
    const base = computeLeagueFpts(row.stats, DEFAULT_SCORING, position);
    if (base > 0) {
      ratioSum += (league / base) * w;
      ratioWeight += w;
    }
    for (const [k, v] of Object.entries(pickStatCategories(row.stats))) statSums[k] = (statSums[k] ?? 0) + v * w;
    statWeight += w;
  }

  const ratio = ratioWeight > 0 ? ratioSum / ratioWeight : 1;
  for (const id of SINGLE_NUMBER_SOURCES) {
    const row = perSource[id];
    if (!row || row.fpts == null || !(row.fpts > 0)) continue;
    const w = sourceWeight(id);
    const scaled = row.fpts * ratio;
    weighted += scaled * w;
    totalWeight += w;
    sourceFpts[id] = scaled;
  }

  if (totalWeight <= 0) return null;
  return {
    fpts: Math.round((weighted / totalWeight) * 10) / 10,
    sourceFpts,
    stats: statWeight > 0
      ? Object.fromEntries(Object.entries(statSums).map(([k, v]) => [k, Math.round((v / statWeight) * 10) / 10]))
      : null,
  };
}
