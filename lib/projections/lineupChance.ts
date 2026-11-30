// ============================================================
// A model line's chance to play in the lineup tools (stage 12; the rest is
// lineupModel.ts). Kept apart and small: Gameday and the Lineup Coach's
// scoring read it on every render.
// ============================================================
//   the saved chance until the inactives are out (90 minutes before his
//   kickoff); then he plays unless a save made after them says otherwise
//   (the fresh injury tags, which the tools read on their own, rule out
//   who's inactive). A plays / sits call holds all week.
// ============================================================

import { recomputeConsensusFpts } from "../helpers/scoring";
import { INACTIVES_OUT_MS } from "./availabilityModel";
import type { ModelRowMeta, ProjectionRow } from "../types";

export type ChanceInput = Pick<ModelRowMeta, "pPlay" | "kickoffAt" | "savedAt" | "fixedChance">;

/** His chance to play as the lineup tools use it at `now`. */
export function liveChance(line: ChanceInput, now: number): number {
  const p = Math.min(1, Math.max(0, Number.isFinite(line.pPlay) ? line.pPlay : 1));
  if (line.fixedChance || line.kickoffAt == null) return p;
  const settleAt = line.kickoffAt - INACTIVES_OUT_MS;
  if (now < settleAt) return p;
  // A save made after the inactives already read them: keep its "he's out" (a healthy scratch has no tag to read).
  if (line.savedAt >= settleAt && p < 0.5) return p;
  return 1;
}

/** A row's chance to play at `now` (1 for the consensus, which has none). */
export const projectionChance = (row: Pick<ProjectionRow, "model"> | null | undefined, now: number): number =>
  row?.model ? liveChance(row.model, now) : 1;

const round1 = (x: number) => Math.round(x * 10) / 10;

/**
 * A row's expected points with one league's scoring at `now`: the consensus as always (recomputeConsensusFpts), a
 * model line × his chance to play.
 */
export function expectedProjectionFpts(row: ProjectionRow, scoring: Record<string, number>, now: number): number {
  const fpts = recomputeConsensusFpts(row, scoring);
  return row.model ? round1(fpts * liveChance(row.model, now)) : fpts;
}
