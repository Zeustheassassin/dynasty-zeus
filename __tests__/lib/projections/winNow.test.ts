// Tests for the model's win-now values (prediction model stage 15): replacement level from the league's own lineup,
// points above it on the market's redraft scale, and which save the lines come from.

import { describe, it, expect } from "vitest";
import { DEFAULT_SCORING } from "@/lib/helpers/scoring";
import type { NextSeasonRow, RosRow } from "@/lib/projections/outlook";
import {
  nextWinNowLines, replacementLevels, rosWinNowLines, startingSlots, winNowHorizon, winNowValues, type WinNowLine,
} from "@/lib/projections/winNow";

const lines = (pos: WinNowLine["pos"], points: number[]): WinNowLine[] => points.map((p, i) => ({ id: `${pos}${i + 1}`, pos, points: p }));
const POOL = [
  ...lines("QB", [300, 280, 260, 240, 220, 200]),
  ...lines("RB", [250, 220, 190, 160, 130, 100]),
  ...lines("WR", [240, 210, 180, 150, 120, 90]),
  ...lines("TE", [150, 110, 70, 30]),
];

describe("startingSlots", () => {
  it("drops the bench, injured reserve and taxi", () => {
    expect(startingSlots(["QB", "RB", "FLEX", "SUPER_FLEX", "BN", "BN", "IR", "TAXI"])).toEqual(["QB", "RB", "FLEX", "SUPER_FLEX"]);
    expect(startingSlots(null)).toEqual([]);
  });
});

describe("replacementLevels", () => {
  it("is the best player left once every team's lineup is filled", () => {
    // Two teams, QB / RB / WR / TE: the third at each position is the replacement.
    expect(replacementLevels(POOL, ["QB", "RB", "WR", "TE"], 2)).toEqual({ QB: 260, RB: 190, WR: 180, TE: 70 });
  });

  it("moves with the league's lineup: a Superflex seats more quarterbacks", () => {
    const oneQb = replacementLevels(POOL, ["QB", "RB", "WR", "TE"], 2);
    const superflex = replacementLevels(POOL, ["QB", "RB", "WR", "TE", "SUPER_FLEX"], 2);
    expect(superflex.QB).toBe(220);
    expect(superflex.QB).toBeLessThan(oneQb.QB);
    // The flex takes the best players left of any position it holds.
    const flex = replacementLevels(POOL, ["QB", "RB", "WR", "TE", "FLEX", "FLEX"], 2);
    expect(flex.RB + flex.WR).toBeLessThan(oneQb.RB + oneQb.WR);
  });

  it("reads 0 at a position with nobody left over", () => {
    expect(replacementLevels(lines("TE", [100]), ["TE"], 2).TE).toBe(0);
  });
});

describe("winNowValues", () => {
  const market: Record<string, number> = { rookie: 900 };
  for (const l of POOL) market[l.id] = 1000;
  const slots = ["QB", "RB", "WR", "TE"];

  it("spreads the market's total over points above replacement", () => {
    const out = winNowValues({ lines: POOL, slots, teams: 2, redraftValues: market });
    const modeled = POOL.reduce((s, l) => s + out.values[l.id], 0);
    // The same total as the market gave these players (rounding aside), held by the starters.
    expect(Math.abs(modeled - POOL.length * 1000)).toBeLessThan(POOL.length);
    expect(out.values.QB3).toBe(0);
    expect(out.values.RB6).toBe(0);
    expect(out.values.RB1).toBeGreaterThan(out.values.RB2);
    // 60 points above replacement is worth the same at any position.
    expect(out.values.RB1).toBe(out.values.WR1);
    expect(out.values.TE1).toBeGreaterThan(out.values.QB1);
    expect(out.modeled).toBe(POOL.length);
    expect(out.scale).toBeGreaterThan(0);
  });

  it("leaves a player without a line at the market's value", () => {
    expect(winNowValues({ lines: POOL, slots, teams: 2, redraftValues: market }).values.rookie).toBe(900);
  });

  it("hands back the market's values when nothing can be scaled", () => {
    const none = winNowValues({ lines: [], slots, teams: 2, redraftValues: market });
    expect(none.values).toEqual(market);
    expect(none.scale).toBe(0);
    // Nobody above replacement (one player a position, no bench).
    const flat = winNowValues({ lines: lines("TE", [100, 100, 100]), slots: ["TE"], teams: 2, redraftValues: { TE1: 500, TE2: 500, TE3: 500 } });
    expect(flat.scale).toBe(0);
    expect(flat.values.TE1).toBe(500);
  });
});

describe("the lines", () => {
  const WR = { rec: 6, rec_yd: 80, rec_td: 0.5 };
  const ros = (id: string | null, weeks: number): RosRow => ({
    gsis: `g-${id}`, sleeperId: id, name: id, pos: "WR", team: "KC", played: null,
    weeks: Array.from({ length: weeks }, (_, i) => ({ w: 14 + i, opp: "LV", p: 0.5, st: WR })),
  });
  const next = (id: string | null): NextSeasonRow => ({ gsis: `g-${id}`, sleeperId: id, name: id, pos: "WR", team: "KC", age: 26, games: 15, st: WR, base: WR, baseGames: 12, why: [] });
  const perGame = 6 * DEFAULT_SCORING.rec + 80 * DEFAULT_SCORING.rec_yd + 0.5 * DEFAULT_SCORING.rec_td;

  it("counts what's still to come this season, chance to play included", () => {
    const out = rosWinNowLines([ros("a", 4), ros("done", 0), ros(null, 4)], DEFAULT_SCORING);
    expect(out.map((l) => l.id)).toEqual(["a"]);
    expect(out[0].points).toBeCloseTo(4 * 0.5 * perGame, 6);
  });

  it("counts next season as points per game times expected games", () => {
    const out = nextWinNowLines([next("a"), next(null)], DEFAULT_SCORING);
    expect(out.map((l) => l.id)).toEqual(["a"]);
    expect(out[0].points).toBeCloseTo(15 * perGame, 6);
  });

  it("reads the rest of the season while a game is ahead, then next season", () => {
    expect(winNowHorizon([ros("a", 2)], [next("a")])).toBe("ros");
    expect(winNowHorizon([ros("a", 0)], [next("a")])).toBe("next");
    expect(winNowHorizon([], [])).toBeNull();
  });
});
