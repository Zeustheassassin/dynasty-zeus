import { describe, it, expect } from "vitest";
import { compareKind, compareRank, postDraftRanks, rankMove } from "@/lib/scouting/postDraftRanks";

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

// The user, 2026-12-08: "the PostRk should be PostRk before the Draft starts and then PreRank after the draft ends".
describe("compareRank", () => {
  const before = new Date("2027-04-24T22:59:00Z"); // the 2027 draft's last day, a minute before it ends (6 pm Central)
  const after = new Date("2027-04-24T23:00:00Z");
  const him = { draft_class_year: 2027, overall_rank: 8, personal_rank: 3, draft_record: { ovr: 12, pos_rank: 5 } };
  const post = { overall: 5, position: 2 };

  it("switches from PostRk to PreRk when his class's draft is over", () => {
    expect(compareKind(2027, before)).toBe("post");
    expect(compareKind(2027, after)).toBe("pre");
    expect(compareKind(2026, before)).toBe("pre");
  });

  it("before: the post-draft rank, and the rank now less it", () => {
    expect(compareRank(him, post, "overall", before)).toEqual({ kind: "post", rank: 5, move: 3 });
    expect(compareRank(him, post, "position", before)).toEqual({ kind: "post", rank: 2, move: 1 });
    expect(compareRank(him, undefined, "overall", before)).toEqual({ kind: "post", rank: null, move: null });
  });

  it("after: the rank he held at round 1, and it less the rank now (up is a climb)", () => {
    expect(compareRank(him, post, "overall", after)).toEqual({ kind: "pre", rank: 12, move: 4 });
    expect(compareRank(him, post, "position", after)).toEqual({ kind: "pre", rank: 5, move: 2 });
    expect(compareRank({ ...him, overall_rank: 20 }, post, "overall", after).move).toBe(-8);
  });

  it("after: blank without a draft-eve record, or unranked then or now (0 is unranked)", () => {
    expect(compareRank({ ...him, draft_record: null }, post, "overall", after)).toEqual({ kind: "pre", rank: null, move: null });
    expect(compareRank({ ...him, draft_record: { ovr: 0 } }, post, "overall", after).rank).toBeNull();
    expect(compareRank({ ...him, overall_rank: 0 }, post, "overall", after)).toEqual({ kind: "pre", rank: 12, move: null });
  });
});
