// The Roster Crunch in the Finder (site revamp R9; the user, 2026-12-03).
import { describe, it, expect } from "vitest";
import { crunchWeight, cutLine, cutShift, rosterCutCost, CRUNCH_WEIGHT_FROM } from "@/lib/helpers/generator/rosterCuts";
import type { EngineAsset, ValueEngine } from "@/lib/helpers/valueEngine/engine";

// A roster of ten: values 100, 200 … 1,000 (p1 … p10).
const roster = Array.from({ length: 10 }, (_, i) => `p${i + 1}`);
const value = (id: string) => (id.startsWith("p") ? Number(id.slice(1)) * 100 : id === "star" ? 5000 : 800);
const engine = {
  team: () => ({ players: roster }),
  player: (id: string) => ({ kind: "player", id, market: value(id) }),
} as unknown as ValueEngine;
const player = (id: string) => ({ kind: "player", id, market: value(id) }) as unknown as EngineAsset;
const pick = (season: number) => ({ kind: "pick", season, market: 600 }) as unknown as EngineAsset;

describe("the crunch's weight", () => {
  it("rises from a quarter in week 1 to the whole at the deadline, and is whole out of season", () => {
    expect(crunchWeight({ week: 1, season_type: "regular" }, 11)).toBe(CRUNCH_WEIGHT_FROM);
    expect(crunchWeight({ week: 6, season_type: "regular" }, 11)).toBeCloseTo(0.25 + 0.75 * 0.5, 5);
    expect(crunchWeight({ week: 11, season_type: "regular" }, 11)).toBe(1);
    expect(crunchWeight({ week: 15, season_type: "regular" }, 11)).toBe(1);
    expect(crunchWeight({ week: 0, season_type: "off" }, 11)).toBe(1);
  });
});

describe("what a trade does to a roster's cuts", () => {
  // Three must be cut next season (p1, p2, p3 go).
  const crunch = { room: -3, draftSeason: 2027, weight: 1 };

  it("a 1-for-2 into a roster over its crunch costs the next cut up", () => {
    expect(rosterCutCost(engine, 1, [player("star")], [player("x1"), player("x2")], 5, crunch)).toBe(0 + 400);
  });

  it("taking on no body costs nothing; sending one out saves the last cut", () => {
    expect(rosterCutCost(engine, 1, [player("p9")], [player("star")], 0, crunch)).toBe(0);
    // p5 out for a 2028 pick (not a body next season): cuts 3 → 2, saving p3.
    expect(rosterCutCost(engine, 1, [player("p5")], [pick(2028)], 0, crunch)).toBe(-300);
    // A pick of the draft the crunch counts is a body.
    expect(rosterCutCost(engine, 1, [player("p5")], [pick(2027)], 0, crunch)).toBe(0);
  });

  it("counts at the week's weight, and today's lack of room is never less than it", () => {
    expect(rosterCutCost(engine, 1, [player("star")], [player("x1"), player("x2")], 5, { ...crunch, weight: 0.5 })).toBe(200);
    // No open spot today: the cheapest after the trade goes now (p1 = 100), the crunch reads 400 × 0.25.
    expect(rosterCutCost(engine, 1, [player("star")], [player("x1"), player("x2")], 0, { ...crunch, weight: 0.25 })).toBe(100);
  });

  it("a roster with room has no crunch cost", () => {
    expect(rosterCutCost(engine, 1, [player("star")], [player("x1"), player("x2")], 5, { ...crunch, room: 2 })).toBe(0);
  });

  it("the first pass reads it the same way", () => {
    const line = cutLine(engine, 1, crunch);
    expect(cutShift(line, 1)).toBe(400);
    expect(cutShift(line, -1)).toBe(-300);
    expect(cutShift(line, 0)).toBe(0);
    expect(cutShift(null, 1)).toBe(0);
  });
});
