// Tests for Direction's three seasons per player and team (Finder rework stage 20).

import { describe, it, expect } from "vitest";
import { bestLineup, fillStandInLines, isFading, marketHorizons, modelHorizons, oldCoreShare, teamStrength, type PlayerHorizon } from "@/lib/helpers/direction/horizons";
import type { ModelValueModel } from "@/lib/projections/modelValue";
import type { NextSeasonRow, RosRow } from "@/lib/projections/outlook";
import { DEFAULT_SCORING } from "@/lib/helpers/scoring";
import type { ModelPosition } from "@/lib/projections/playerLayer";

const ros = (id: string, pos: ModelPosition, weeks: [number, number, number][]): RosRow => ({
  gsis: id, sleeperId: id, name: id, pos, team: "KC", played: null, weeks: weeks.map(([w, p, pts]) => ({ w, opp: null, p, st: { rec: pts } })),
});
const next = (id: string, pos: ModelPosition, ppg: number, games: number, age = 25): NextSeasonRow => ({
  gsis: id, sleeperId: id, name: id, pos, team: "KC", age, games, st: { rec: ppg }, base: {}, baseGames: 0, why: [],
});
const flat = (k: number[]) => [{ age: 25, k }];
const MODEL: ModelValueModel = {
  builtAt: "test", trainedOn: [],
  pos: {
    QB: { later: flat([0.9, 0.8, 0.7]), sigmaNext: 0.6, sigmaYear: 0.5 },
    RB: { later: flat([0.5, 0.25, 0.1]), sigmaNext: 0.6, sigmaYear: 0.5 },
    WR: { later: flat([0.9, 0.8, 0.7]), sigmaNext: 0.6, sigmaYear: 0.5 },
    TE: { later: flat([0.9, 0.8, 0.7]), sigmaNext: 0.6, sigmaYear: 0.5 },
  },
};

describe("modelHorizons", () => {
  it("in season: the rest of this season a week, next season, and the season after", () => {
    const h = modelHorizons({
      ros: [ros("w", "WR", [[14, 1, 20], [15, 0.5, 20]])], next: [next("w", "WR", 17, 17)],
      nextSeason: 2027, scoring: DEFAULT_SCORING, model: MODEL,
    })!;
    expect(h.mode).toBe("ros");
    expect(h.season).toBe(2026);
    expect(h.source).toBe("model");
    const w = h.byId.get("w")!.w;
    expect(w[0]).toBeCloseTo(15, 6);          // (20 + 10) over two weeks
    expect(w[1]).toBeCloseTo(17, 6);          // 17 a game × 17 games ÷ 17
    expect(w[2]).toBeCloseTo(17 * 0.9, 6);
  });
  it("week 18 isn't a lineup week: with nothing else ahead the coming season is the first of the three", () => {
    const h = modelHorizons({
      ros: [ros("w", "WR", [[18, 1, 20]])], next: [next("w", "WR", 17, 17)], nextSeason: 2027, scoring: DEFAULT_SCORING, model: MODEL,
    })!;
    expect(h.mode).toBe("next");
    expect(h.season).toBe(2027);
    const w = h.byId.get("w")!.w;
    expect(w[0]).toBeCloseTo(17, 6);
    expect(w[1]).toBeCloseTo(17 * 0.9, 6);
    expect(w[2]).toBeCloseTo(17 * 0.8, 6);
  });
  it("a player with games ahead and no next-season line keeps his points now", () => {
    const h = modelHorizons({ ros: [ros("old", "RB", [[14, 1, 12]]), ros("w", "WR", [[14, 1, 8]])], next: [next("w", "WR", 10, 17)], nextSeason: 2027, scoring: DEFAULT_SCORING, model: MODEL })!;
    expect(h.byId.get("old")!.w).toEqual([12, 0, 0]);
  });
  it("null with no next-season save", () => {
    expect(modelHorizons({ ros: [], next: [], nextSeason: 2027, scoring: DEFAULT_SCORING, model: MODEL })).toBeNull();
  });
});

describe("isFading / oldCoreShare", () => {
  const horizons = new Map<string, PlayerHorizon>([
    ["young", { pos: "WR", w: [15, 16, 15] }],
    ["oldRb", { pos: "RB", w: [15, 12, 6] }],     // the season after next at half of next
    ["hurt", { pos: "WR", w: [0, 14, 5] }],       // gives nothing now: not counted
    ["leaving", { pos: "WR", w: [10, 0, 0] }],    // points now, no line after
  ]);
  it("compares two full seasons, never a healthy week now with a season that has missed games in it", () => {
    expect(isFading(horizons.get("young"), "ros")).toBe(false);
    expect(isFading(horizons.get("oldRb"), "ros")).toBe(true);
    expect(isFading(horizons.get("hurt"), "ros")).toBe(false);
    expect(isFading(horizons.get("leaving"), "ros")).toBe(true);
    // A star whose next season has missed games in it but holds the season after isn't fading.
    expect(isFading({ pos: "WR", w: [20, 14, 13] }, "ros")).toBe(false);
  });
  it("outside the season the coming season and the one after are compared", () => {
    expect(isFading({ pos: "RB", w: [15, 11, 9] }, "next")).toBe(true);
    expect(isFading({ pos: "RB", w: [15, 13, 5] }, "next")).toBe(false);
  });
  it("the share of this season's lineup points from fading starters, most points first", () => {
    const lineup = bestLineup(["WR", "RB", "FLEX"], ["young", "oldRb", "leaving"], horizons, 0);
    expect(lineup.total).toBe(40);
    const old = oldCoreShare(lineup, horizons, "ros");
    expect(old.share).toBeCloseTo(25 / 40, 6);
    expect(old.fading).toEqual(["oldRb", "leaving"]);
  });
});

describe("bestLineup", () => {
  const horizons = new Map<string, PlayerHorizon>([
    ["q1", { pos: "QB", w: [20, 20, 20] }], ["q2", { pos: "QB", w: [16, 0, 0] }],
    ["r1", { pos: "RB", w: [12, 12, 12] }], ["w1", { pos: "WR", w: [14, 14, 14] }], ["w2", { pos: "WR", w: [9, 9, 9] }],
  ]);
  it("fills the league's slots best first, a second QB only in Superflex", () => {
    expect(bestLineup(["QB", "RB", "WR", "FLEX"], ["q1", "q2", "r1", "w1", "w2"], horizons, 0).total).toBe(20 + 12 + 14 + 9);
    expect(bestLineup(["QB", "RB", "WR", "SUPER_FLEX"], ["q1", "q2", "r1", "w1", "w2"], horizons, 0).total).toBe(20 + 12 + 14 + 16);
  });
  it("each season on its own lines", () => {
    expect(bestLineup(["QB", "SUPER_FLEX"], ["q1", "q2", "w1"], horizons, 1).starters).toEqual(["q1", "w1"]);
  });
});

describe("marketHorizons (the stand-in)", () => {
  const h = marketHorizons({
    playerIds: ["young", "old", "k"],
    positionOf: (id) => (id === "k" ? "K" : id === "old" ? "RB" : "WR"),
    ageOf: (id) => (id === "old" ? 29 : 23),
    redraft: { young: 2500, old: 2500 }, dynasty: (id) => (id === "young" ? 8500 : 1700), season: 2026, mode: "ros",
  });
  it("redraft ÷ 250 now, dynasty ÷ 425 later, skill positions only", () => {
    expect(h.source).toBe("market");
    expect(h.byId.has("k")).toBe(false);
    expect(h.byId.get("young")!.w[0]).toBe(10);
    expect(h.byId.get("young")!.w[2]).toBe(20);
  });
  it("an old producer fades, a young one doesn't, whatever the two value scales say", () => {
    expect(isFading(h.byId.get("old"), "ros")).toBe(true);
    expect(isFading(h.byId.get("young"), "ros")).toBe(false);
    const cheapYoung = marketHorizons({ playerIds: ["a"], positionOf: () => "WR", ageOf: () => 24, redraft: { a: 3000 }, dynasty: () => 1000, season: 2026, mode: "ros" });
    expect(isFading(cheapYoung.byId.get("a"), "ros")).toBe(false);
  });
});

describe("teamStrength (the bench counted, 2026-12-13)", () => {
  const SLOTS = ["QB", "WR"];
  it("keeps each week left as its own period, and each later season as a line and a chance to play", () => {
    const h = modelHorizons({
      ros: [ros("w", "WR", [[14, 1, 20], [15, 0.5, 20]])], next: [next("w", "WR", 17, 8.5)],
      nextSeason: 2027, scoring: DEFAULT_SCORING, model: MODEL,
    })!;
    expect(h.periods).toEqual([{ year: 0, week: 14 }, { year: 0, week: 15 }, { year: 1, week: null }, { year: 2, week: null }]);
    const lines = h.lines!.get("w")!;
    expect(lines[0]).toEqual({ line: 20, p: 1 });
    expect(lines[1]).toEqual({ line: 20, p: 0.5 });
    // 17 a game over 8.5 games: 17 when he plays, half the weeks.
    expect(lines[2]!.line).toBeCloseTo(17, 6);
    expect(lines[2]!.p).toBeCloseTo(0.5, 6);
    expect(lines[2]!.line * lines[2]!.p).toBeCloseTo(h.byId.get("w")!.w[1], 9);
  });
  it("a bench player fills in the weeks a starter is out: more than the best lineup of expected points", () => {
    const h = modelHorizons({
      ros: [ros("a", "WR", [[14, 1, 20], [15, 0, 20]]), ros("b", "WR", [[14, 1, 10], [15, 1, 10]]), ros("q", "QB", [[14, 1, 5], [15, 1, 5]])],
      next: [next("a", "WR", 20, 17), next("b", "WR", 10, 17), next("q", "QB", 5, 17)],
      nextSeason: 2027, scoring: DEFAULT_SCORING, model: MODEL,
    })!;
    const ids = ["a", "b", "q"];
    // Week 14: a plays (20); week 15 he is out and b plays (10). The best lineup by expected points has a (10 a week)
    // and nobody in his place when he is out.
    expect(bestLineup(SLOTS, ids, h.byId, 0).total).toBeCloseTo(5 + 10, 9);
    expect(teamStrength(SLOTS, ids, h, 0)).toBeCloseTo(5 + (20 + 10) / 2, 9);
    // Next season everyone plays every game: the same as the best lineup.
    expect(teamStrength(SLOTS, ids, h, 1)).toBeCloseTo(bestLineup(SLOTS, ids, h.byId, 1).total, 9);
  });
  it("on the stand-in (no lines) every player always plays: the best lineup's points", () => {
    const m = marketHorizons({
      playerIds: ["a", "b", "q"], positionOf: (id) => (id === "q" ? "QB" : "WR"), ageOf: () => 25,
      redraft: { a: 5000, b: 2500, q: 1000 }, dynasty: () => 4250, season: 2026, mode: "next",
    });
    for (const k of [0, 1, 2] as const) expect(teamStrength(SLOTS, ["a", "b", "q"], m, k)).toBeCloseTo(bestLineup(SLOTS, ["a", "b", "q"], m.byId, k).total, 9);
  });
  it("a stand-in player's later seasons become lines he always plays, where the model has none", () => {
    const h = modelHorizons({ ros: [ros("x", "RB", [[14, 1, 10]])], next: [], nextSeason: 2027, scoring: DEFAULT_SCORING, model: MODEL });
    expect(h).toBeNull();
    const g = modelHorizons({ ros: [ros("x", "RB", [[14, 1, 10]])], next: [next("y", "WR", 10, 17)], nextSeason: 2027, scoring: DEFAULT_SCORING, model: MODEL })!;
    g.byId.set("x", { pos: "RB", w: [10, 6, 4] });
    fillStandInLines(g, "x");
    expect(g.lines!.get("x")).toEqual([{ line: 10, p: 1 }, { line: 6, p: 1 }, { line: 4, p: 1 }]);
  });
});
