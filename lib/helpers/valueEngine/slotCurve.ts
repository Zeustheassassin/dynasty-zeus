// ============================================================
// What a rookie-draft pick adds, in one league's own format (stage 21 of the
// 2026-11-30 Trade Finder rework plan). Pure. Stage 20 shipped one curve for a
// 12-team Superflex league at default scoring (direction.json `slotCurve`);
// this builds the same curve from the league's scoring, lineup and size.
// ============================================================
//   who goes where   each NFL draft class on file (valueEngine.json
//                    `classes`), every QB / RB / WR / TE pick's first three
//                    seasons from the rookie model (pick alone: average room,
//                    average age), scored with the league's rules
//   above            points a week above the league's replacement starter at
//                    his position, counted over the rookie model's own range
//                    (bust / median / boom at 30 / 40 / 30%)
//   the curve        each class ordered by its three seasons added up; the
//                    k-th of every class averaged; made non-increasing. Then
//                    × `draftOrderFactor`: real rookie drafts don't take the
//                    players in the model's order, so the k-th pick is worth
//                    less than the k-th best rookie (measured on the newest
//                    class's real drafts)
//   hit              the chance the rookie taken there has a top season at
//                    his position within three years (the rookie model's
//                    `hit`), the same average
// ============================================================

import { computeLeagueFpts } from "../scoring";
import { MODEL_POSITIONS, type ModelPosition } from "../../projections/playerLayer";
import { EARLY_PICK, projectRookie, type RookieModel } from "../../projections/rookieModel";
import type { ValueEngineModel } from "./model";

export interface SlotCurvePoint {
  /** Points a week above a replacement starter in his 1st / 2nd / 3rd season. */
  par: [number, number, number];
  /** P(a top season at his position within three years). */
  hit: number;
}

/** The rookie model's range as three outcomes (bust 20th / median / boom 80th percentile). */
export const RANGE_WEIGHTS: readonly number[] = [0.3, 0.4, 0.3];
export const CURVE_PICKS = 72;
const SEASON_WEEKS = 17;

/** Non-increasing by pick (pool adjacent violators). */
export function nonIncreasing(values: readonly number[]): number[] {
  const blocks: { sum: number; n: number }[] = [];
  for (const v of values) {
    blocks.push({ sum: v, n: 1 });
    while (blocks.length >= 2 && blocks[blocks.length - 2].sum / blocks[blocks.length - 2].n < blocks[blocks.length - 1].sum / blocks[blocks.length - 1].n) {
      const b = blocks.pop()!;
      blocks[blocks.length - 1].sum += b.sum; blocks[blocks.length - 1].n += b.n;
    }
  }
  return blocks.flatMap((b) => new Array<number>(b.n).fill(b.sum / b.n));
}

export interface ClassProspect { pos: ModelPosition; pick: number; par: [number, number, number]; total: number; hit: number }

/** One class's prospects with what each adds above replacement, best first. */
export function classProspects(
  picks: readonly (readonly [ModelPosition, number])[], rookies: RookieModel,
  scoring: Record<string, number>, replacementPerWeek: Readonly<Record<ModelPosition, number>>
): ClassProspect[] {
  const out: ClassProspect[] = [];
  for (const [pos, pick] of picks) {
    if (!MODEL_POSITIONS.includes(pos)) continue;
    const line = projectRookie(rookies, { pos, pick, age: null, ahead: 0, room: null });
    // The league's points a game for his line; later seasons move with the rookie model's own multipliers.
    const ppg = computeLeagueFpts(line.st, scoring, pos);
    const range = pick <= EARLY_PICK ? rookies.pos[pos].range.early : rookies.pos[pos].range.late;
    const weekly = [ppg * line.games, ...line.later.map((l) => ppg * l.mult * l.games)].map((pts) => pts / SEASON_WEEKS);
    const par = [0, 1, 2].map((k) => range.reduce((s, mult, j) => s + RANGE_WEIGHTS[j] * Math.max(0, (weekly[k] ?? 0) * mult - replacementPerWeek[pos]), 0)) as [number, number, number];
    out.push({ pos, pick, par, total: par[0] + par[1] + par[2], hit: line.hit });
  }
  return out.sort((a, b) => b.total - a.total || a.pick - b.pick);
}

const factorAt = (factor: readonly number[] | undefined, k: number): number =>
  !factor || factor.length === 0 ? 1 : factor[Math.min(k, factor.length - 1)];

/** The curve for one league: index 0 = the 1.01. */
export function leagueSlotCurve(input: {
  model: Pick<ValueEngineModel, "classes" | "draftOrderFactor">;
  rookies: RookieModel;
  scoring: Record<string, number>;
  /** A replacement starter's points a week, by position, in this league (next season's lines). */
  replacementPerWeek: Readonly<Record<ModelPosition, number>>;
  picks?: number;
  /** false = the k-th best rookie by the model, with no allowance for how drafts really go. */
  draftOrder?: boolean;
}): SlotCurvePoint[] {
  const count = input.picks ?? CURVE_PICKS;
  const classes = Object.values(input.model.classes).map((c) => classProspects(c, input.rookies, input.scoring, input.replacementPerWeek));
  if (classes.length === 0) return [];
  const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : 0);
  const raw: number[][] = [[], [], []];
  const hit: number[] = [];
  for (let k = 0; k < count; k++) {
    const at = classes.map((list) => list[k]).filter(Boolean);
    for (let y = 0; y < 3; y++) raw[y].push(mean(at.map((p) => p.par[y])));
    hit.push(mean(at.map((p) => p.hit)));
  }
  const smooth = raw.map(nonIncreasing);
  const hitSmooth = nonIncreasing(hit);
  return smooth[0].map((_, k) => {
    const f = input.draftOrder === false ? 1 : factorAt(input.model.draftOrderFactor, k);
    return {
      par: [smooth[0][k] * f, smooth[1][k] * f, smooth[2][k] * f] as [number, number, number],
      hit: hitSmooth[k] * Math.min(1, f),
    };
  });
}
