import { describe, it, expect } from "vitest";
import { changedPostGrades, mirroredPostGrade, postGradeIsMirrored } from "@/lib/scouting/postGradeMirror";
import { gradeFromDynasty, gradeFromDynastyPlus } from "@/lib/scouting/prospectGrade";
import type { BoardScores } from "@/lib/types";

const scores = (plus: number | null, projected?: boolean) => ({ dynasty: 0, plus, plus_projected: projected }) as BoardScores;

describe("gradeFromDynastyPlus", () => {
  it("sets Dynasty+ on Dynasty's scale, then reads the Pre curve", () => {
    // 0.676 × 2.51 + 0.292 = 1.989 → 89.9 (Jeremiyah Love, 1.03, 2026: Pre 86.9).
    expect(gradeFromDynastyPlus(2.51)).toBe(89.9);
    // The 2026 class's average Dynasty+ lands at its average Dynasty: −1.07 → −0.431.
    expect(gradeFromDynastyPlus(-1.07)).toBe(gradeFromDynasty(-0.431));
  });

  it("doesn't push a top prospect who's already the 1.01 far past his Pre grade", () => {
    // Jeremiah Smith, 2027, 12/11: Dynasty 2.53 (Pre 96.9), Dynasty+ 3.06 on a projected 1.01.
    const pre = gradeFromDynasty(2.53);
    const post = gradeFromDynastyPlus(3.06);
    expect(post).toBeLessThanOrEqual(pre + 1);
    expect(post).toBeLessThan(100);
  });

  it("raises a first-rounder and lowers an undrafted rookie against his Pre grade", () => {
    // Carnell Tate, 1.04: Dynasty 0.80, Dynasty+ 1.78. O'Mega Blake, undrafted: 1.27 and −0.86.
    expect(gradeFromDynastyPlus(1.78)).toBeGreaterThan(gradeFromDynasty(0.8));
    expect(gradeFromDynastyPlus(-0.86)).toBeLessThan(gradeFromDynasty(1.27) - 10);
  });
});

describe("mirroredPostGrade", () => {
  it("mirrors a Dynasty+ on a real pick", () => {
    expect(mirroredPostGrade(2.51, false)).toBe(89.9);
  });

  it("gives none while Dynasty+ is projected, or without one", () => {
    expect(mirroredPostGrade(2.51, true)).toBeNull();
    expect(mirroredPostGrade(null, false)).toBeNull();
    expect(mirroredPostGrade(undefined, false)).toBeNull();
    expect(mirroredPostGrade(NaN, false)).toBeNull();
  });
});

describe("postGradeIsMirrored", () => {
  it("reads the Dynasty+ the Big Board last saved, and only a real pick's", () => {
    expect(postGradeIsMirrored({ board_scores: scores(1.2) })).toBe(true);
    expect(postGradeIsMirrored({ board_scores: scores(1.2, false) })).toBe(true);
    expect(postGradeIsMirrored({ board_scores: scores(1.2, true) })).toBe(false);
    expect(postGradeIsMirrored({ board_scores: scores(null) })).toBe(false);
    expect(postGradeIsMirrored({ board_scores: null })).toBe(false);
  });
});

describe("changedPostGrades", () => {
  const rows = [
    { id: "a", post_draft_grade: 80 },
    { id: "b", post_draft_grade: null },
    { id: "c", post_draft_grade: "71.5" as unknown as number },
  ];

  it("writes the mirrored grades that differ from the stored ones, and not one already tried", () => {
    const mirrored = new Map([["a", 80], ["b", 85.2], ["c", 71.5]]);
    expect([...changedPostGrades(rows, mirrored, new Map())]).toEqual([["b", 85.2]]);
    expect(changedPostGrades(rows, mirrored, new Map([["b", 85.2]])).size).toBe(0);
  });
});
