// Tests for Power Rankings' model columns (prediction model stage 17): the best lineup each week still ahead, the
// fantasy-playoff weeks, and next season.

import { describe, it, expect } from "vitest";
import { modelLineupSlots, teamNextSeason, teamRestOfSeason } from "@/lib/projections/teamOutlook";
import type { NextSeasonRow, RosRow } from "@/lib/projections/outlook";
import { DEFAULT_SCORING } from "@/lib/helpers/scoring";
import type { ModelPosition } from "@/lib/projections/playerLayer";

const ros = (id: string, pos: ModelPosition, weeks: [number, number, number][]): RosRow => ({
  gsis: id, sleeperId: id, name: id, pos, team: "KC", played: null, weeks: weeks.map(([w, p, pts]) => ({ w, opp: null, p, st: { rec: pts } })),
});
const next = (id: string, pos: ModelPosition, ppg: number, games: number): NextSeasonRow => ({
  gsis: id, sleeperId: id, name: id, pos, team: "KC", age: 25, games, st: { rec: ppg }, base: {}, baseGames: 0, why: [],
});

describe("modelLineupSlots", () => {
  it("keeps offense and the offensive flexes", () => {
    expect(modelLineupSlots(["QB", "RB", "WR", "TE", "FLEX", "SUPER_FLEX", "REC_FLEX", "WRRB_FLEX", "K", "DEF", "DL", "BN", "IR"]))
      .toEqual(["QB", "RB", "WR", "TE", "FLEX", "SUPER_FLEX", "REC_FLEX", "WRRB_FLEX"]);
  });
});

describe("teamRestOfSeason", () => {
  const rows = [
    ros("w1", "WR", [[14, 1, 20], [15, 0.5, 20]]),
    ros("w2", "WR", [[14, 1, 10], [15, 1, 12]]),
    ros("w3", "WR", [[14, 1, 5], [15, 1, 5]]),
  ];
  it("sums the best lineup each week (chance × line) and the playoff weeks apart", () => {
    const res = teamRestOfSeason(new Map([[1, ["w1", "w2", "w3"]]]), rows, DEFAULT_SCORING, ["WR", "FLEX"], [15]);
    const t = res.get(1)!;
    // Week 14: 20 + 10; week 15: 12 + 10 (w1 at half) → 52.
    expect(t.total).toBeCloseTo(52, 6);
    expect(t.playoff).toBeCloseTo(22, 6);
    expect(t.byPlayer.get("w1")).toBeCloseTo(30, 6);
    expect(t.byPlayerPlayoff.get("w2")).toBeCloseTo(12, 6);
  });
  it("a team with nobody on the model's list scores 0", () => {
    expect(teamRestOfSeason(new Map([[2, ["x"]]]), rows, DEFAULT_SCORING, ["WR"]).get(2)!.total).toBe(0);
  });
});

describe("teamNextSeason", () => {
  it("the best lineup a week (points a game × games ÷ 17) × 17", () => {
    const res = teamNextSeason(new Map([[1, ["a", "b"]]]), [next("a", "RB", 17, 17), next("b", "RB", 10, 8.5)], DEFAULT_SCORING, ["RB"]);
    expect(res.get(1)!.total).toBeCloseTo(17 * 17, 6);
    expect(res.get(1)!.playoff).toBeNull();
    expect(res.get(1)!.byPlayer.get("b")).toBeCloseTo(85, 6);
  });
});
