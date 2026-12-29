import { describe, it, expect } from "vitest";
import { allClassRanks } from "@/lib/scouting/allClassRanks";

type P = { id: string; name: string; position: string; draft_class_year: number; overall_rank: number | null; personal_rank: number | null };
const p = (id: string, position: string, year: number, ovr: number | null, pos: number | null): P =>
  ({ id, name: id.toUpperCase(), position, draft_class_year: year, overall_rank: ovr, personal_rank: pos });

// Two classes, each with its own #1, #2: the ladder across them goes by grade.
const BOARD: P[] = [
  p("w27", "WR", 2027, 1, 1),
  p("t27", "TE", 2027, 2, 1),
  p("q27", "QB", 2027, 3, 1),
  p("w26", "WR", 2026, 1, 1),
  p("w26b", "WR", 2026, 2, 2),
  p("r26", "RB", 2026, 3, 1), // no grade: no place on the ladder
  p("w28", "WR", 2028, null, null), // graded but unranked in his class: still placed
];
const GRADE: Record<string, number> = { w27: 97.8, t27: 91, q27: 88, w26: 86.7, w26b: 85.9, w28: 89.5 };

describe("allClassRanks", () => {
  const ranks = allClassRanks(BOARD, (x) => GRADE[x.id]);

  it("ranks every class together by grade, every position together", () => {
    expect(["w27", "t27", "w28", "q27", "w26", "w26b"].map((id) => ranks.get(id)!.overall)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("ranks each position across the classes", () => {
    expect(["w27", "w28", "w26", "w26b"].map((id) => ranks.get(id)!.position)).toEqual([1, 2, 3, 4]);
    expect(ranks.get("t27")!.position).toBe(1);
    expect(ranks.get("q27")!.position).toBe(1);
  });

  it("leaves a prospect without a grade off the ladder", () => {
    expect(ranks.has("r26")).toBe(false);
    expect(allClassRanks(BOARD, (x) => (x.id === "w27" ? Number.NaN : null)).size).toBe(0);
  });

  it("breaks a tie on the rank he holds in his class, then name", () => {
    const tied = allClassRanks(
      [p("b", "WR", 2027, 7, 3), p("a", "WR", 2026, 4, 2), p("d", "WR", 2028, null, null), p("c", "WR", 2029, null, null)],
      () => 80,
    );
    expect(["a", "b", "c", "d"].map((id) => tied.get(id)!.overall)).toEqual([1, 2, 3, 4]);
    expect(["a", "b", "c", "d"].map((id) => tied.get(id)!.position)).toEqual([1, 2, 3, 4]);
  });
});
