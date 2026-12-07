import { describe, it, expect } from "vitest";
import { postDraftRanks, rankMove } from "@/lib/scouting/postDraftRanks";

type P = { id: string; name: string; position: string; draft_class_year: number; overall_rank: number | null; personal_rank: number | null };
const p = (id: string, position: string, ovr: number | null, pos: number | null, year = 2027): P =>
  ({ id, name: id.toUpperCase(), position, draft_class_year: year, overall_rank: ovr, personal_rank: pos });

const BOARD: P[] = [
  p("w1", "WR", 1, 1),
  p("q1", "QB", 2, 1),
  p("w2", "WR", 3, 2),
  p("r1", "RB", 4, 1),
  p("w3", "WR", 5, 3), // no Dynasty+: no post-draft rank
  p("w4", "WR", null, null), // Dynasty+ but unranked now: ranked after the draft
  p("x1", "WR", 1, 1, 2028), // another class: ranked on its own
];
const PLUS: Record<string, number> = { w1: 0.5, q1: 1.8, w2: 2.1, r1: -0.3, w4: 1.0, x1: 3 };

describe("postDraftRanks", () => {
  const ranks = postDraftRanks(BOARD, (id) => PLUS[id]);

  it("ranks each class by Dynasty+, every position together", () => {
    expect(["w2", "q1", "w4", "w1", "r1"].map((id) => ranks.get(id)!.overall)).toEqual([1, 2, 3, 4, 5]);
    expect(ranks.get("x1")!.overall).toBe(1);
  });

  it("ranks each position within its class by Dynasty+", () => {
    expect(["w2", "w4", "w1"].map((id) => ranks.get(id)!.position)).toEqual([1, 2, 3]);
    expect(ranks.get("q1")!.position).toBe(1);
    expect(ranks.get("r1")!.position).toBe(1);
    expect(ranks.get("x1")!.position).toBe(1);
  });

  it("leaves a prospect without Dynasty+ unranked", () => {
    expect(ranks.has("w3")).toBe(false);
    expect(postDraftRanks(BOARD, (id) => (id === "w1" ? Number.NaN : undefined)).size).toBe(0);
  });

  it("breaks a tie on the rank he holds now, then name", () => {
    const tied = postDraftRanks([p("b", "WR", 7, 3), p("a", "WR", 4, 2), p("c", "WR", null, null)], () => 1);
    expect(["a", "b", "c"].map((id) => tied.get(id)!.overall)).toEqual([1, 2, 3]);
  });
});

describe("rankMove", () => {
  it("is the rank he holds now less his post-draft rank: up is positive", () => {
    expect(rankMove(12, 4)).toBe(8);
    expect(rankMove(3, 9)).toBe(-6);
    expect(rankMove(5, 5)).toBe(0);
  });

  it("is blank without both ranks (0 is unranked)", () => {
    expect(rankMove(null, 4)).toBeNull();
    expect(rankMove(0, 4)).toBeNull();
    expect(rankMove(4, undefined)).toBeNull();
  });
});
