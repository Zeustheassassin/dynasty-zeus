import { describe, it, expect } from "vitest";
import { nextSeasonLines } from "@/lib/projections/nextSeasonSave";
import { nextSeasonSummary, rookieStrength, type NextSeasonRow } from "@/lib/projections/outlook";

const row = (over: Partial<NextSeasonRow>): NextSeasonRow => ({
  gsis: "g", sleeperId: "s", name: "N", pos: "WR", team: "KC", age: 25, games: 17,
  st: { rec: 5, rec_yd: 60, rec_td: 0.4 }, base: {}, baseGames: 0, why: [], ...over,
} as NextSeasonRow);

describe("nextSeasonLines", () => {
  const ppr = { rec: 1, rec_yd: 0.1, rec_td: 6 };
  it("a veteran's next-season points per game under the league's scoring; no Sleeper id, no line", () => {
    const lines = nextSeasonLines([row({ sleeperId: "v1" }), row({ sleeperId: null })], ppr);
    expect(lines.size).toBe(1);
    expect(lines.get("v1")).toBeCloseTo(5 + 6 + 2.4);
  });
  it("a rookie counts the games he's expected to play", () => {
    const r = row({ sleeperId: "r1", games: 8, rookie: {} as never });
    const s = nextSeasonSummary(r, ppr);
    expect(nextSeasonLines([r], ppr).get("r1")).toBeCloseTo(rookieStrength(s.ppg, s.games));
    expect(nextSeasonLines([r], ppr).get("r1")!).toBeLessThan(s.ppg);
  });
});
