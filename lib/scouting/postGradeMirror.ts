// The post-draft grade mirrors Dynasty+ (the user, 2026-12-11) on the curve in
// prospectGrade.ts (gradeFromDynastyPlus), once he is drafted.
//
// Like the Pre grade (preGradeMirror.ts), the Big Board computes it from the
// live Dynasty+ and writes it to prospects.post_draft_grade (migration 138),
// so every surface that reads the column (the prospect report, the charting
// header and Bio panel, the player card, liked young players, shared boards)
// shows the same grade. It mirrors only on a real pick: a Dynasty+ projected
// from the consensus board is a guess at the draft, not its result, so a class
// still to be drafted has no Post grade. Undrafted counts as a result once his
// round is set to Undrafted. A prospect without a Dynasty+ (no AE Score, or no
// round set) keeps the grade typed by hand.

import type { Prospect } from "../types";
import { gradeFromDynastyPlus } from "./prospectGrade";
import { changedMirroredGrades } from "./preGradeMirror";

/** The grade his Dynasty+ maps to, or null without one or while it is projected (his typed grade stands). */
export function mirroredPostGrade(plus: number | null | undefined, projected: boolean): number | null {
  if (projected || plus == null || !Number.isFinite(plus)) return null;
  return gradeFromDynastyPlus(plus);
}

/**
 * Off the Big Board: whether a prospect's Post grade is the mirror, judged from
 * the Dynasty+ the board last saved (board_scores), so a form doesn't offer to
 * type over it.
 */
export function postGradeIsMirrored(p: Pick<Prospect, "board_scores">): boolean {
  const s = p.board_scores;
  return mirroredPostGrade(s?.plus, s?.plus_projected === true) != null;
}

/** The Post grades to write: changedPreGrades for post_draft_grade. */
export function changedPostGrades(
  prospects: readonly Pick<Prospect, "id" | "post_draft_grade">[],
  mirrored: ReadonlyMap<string, number>,
  tried: ReadonlyMap<string, number>,
): Map<string, number> {
  return changedMirroredGrades(prospects, "post_draft_grade", mirrored, tried);
}
