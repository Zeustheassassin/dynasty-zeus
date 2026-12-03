import { describe, it, expect } from "vitest";
import { likedYoungIds, rowGrade, LIKED_GRADE_MIN } from "@/lib/helpers/likedYoung";

// Site revamp R15b: the young players the user's scouting grade likes are held off every drop list.

const row = (sleeper_id: string | null, draft_class_year: number, pre: number | string | null, post: number | string | null = null) =>
  ({ sleeper_id, draft_class_year, pre_draft_grade: pre, post_draft_grade: post });

describe("likedYoungIds", () => {
  it("keeps a graded player of Rotational or better through his second season", () => {
    const players = { a: { years_exp: 0 }, b: { years_exp: 1 }, c: { years_exp: 2 }, d: { years_exp: 0 } };
    const ids = likedYoungIds([row("a", 2026, 80), row("b", 2025, LIKED_GRADE_MIN), row("c", 2024, 90), row("d", 2026, 74.9)], players, 2026);
    expect([...ids].sort()).toEqual(["a", "b"]);
  });

  it("reads the post-draft grade first, then the pre-draft one; numeric strings count", () => {
    expect(rowGrade(row("a", 2026, 90, 70))).toBe(70);
    expect(rowGrade(row("a", 2026, "81.5"))).toBe(81.5);
    expect(rowGrade(row("a", 2026, null))).toBeNull();
    const ids = likedYoungIds([row("a", 2026, 90, 70), row("b", 2026, "81.5")], { a: { years_exp: 0 }, b: { years_exp: 0 } }, 2026);
    expect([...ids]).toEqual(["b"]);
  });

  it("falls back to the draft class with no years_exp, and skips unlinked rows", () => {
    const ids = likedYoungIds([row("a", 2025, 85), row("b", 2024, 85), row(null, 2026, 99)], {}, 2026);
    expect([...ids]).toEqual(["a"]);
  });

  it("the newest class wins when one player is linked twice", () => {
    const ids = likedYoungIds([row("a", 2025, 90), row("a", 2026, 60)], { a: { years_exp: 0 } }, 2026);
    expect(ids.size).toBe(0);
  });
});
