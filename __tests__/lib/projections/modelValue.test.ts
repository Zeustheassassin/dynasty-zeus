// Tests for the projection model's own player values (prediction model stage 17): seasons from the saves and the
// fitted later-season ratios, points above replacement with the spread, the market scale, ranks and buy / sell lists.

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  buySellLists, expectedAbove, gapWorthListing, laterRatios, modelValues, normalCdf, playerSeasons, rankModelVsMarket,
  type ModelValueModel, type PlayerSeasons,
} from "@/lib/projections/modelValue";
import type { NextSeasonRow, RosRow } from "@/lib/projections/outlook";
import { DEFAULT_SCORING } from "@/lib/helpers/scoring";
import { MODEL_POSITIONS, type ModelPosition } from "@/lib/projections/playerLayer";

const SHIPPED = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../lib/projections/models/modelValue.json"), "utf8")) as ModelValueModel;

const flat = (k: number[]): ModelValueModel["pos"][ModelPosition] => ({
  later: [{ age: 22, k }, { age: 30, k: k.map((x) => x / 2) }], sigmaNext: 0.5, sigmaYear: 0.4,
});
const MODEL: ModelValueModel = {
  builtAt: "2026-12-01T00:00:00Z", trainedOn: [2014, 2025],
  pos: { QB: flat([0.9, 0.8, 0.7]), RB: flat([0.9, 0.8, 0.7]), WR: flat([0.9, 0.8, 0.7]), TE: flat([0.9, 0.8, 0.7]) },
};

// 1 reception = 1 point in default (PPR) scoring.
const rec = (n: number) => ({ rec: n });
const nextRow = (id: string, pos: ModelPosition, age: number | null, ppg: number, games: number, extra: Partial<NextSeasonRow> = {}): NextSeasonRow => ({
  gsis: `g${id}`, sleeperId: id, name: `P${id}`, pos, team: "KC", age, games, st: rec(ppg), base: rec(ppg), baseGames: 12, why: [], ...extra,
});
const rosRow = (id: string, pos: ModelPosition, weeks: { w: number; p: number; pts: number }[]): RosRow => ({
  gsis: `g${id}`, sleeperId: id, name: `P${id}`, pos, team: "KC", played: null, weeks: weeks.map((x) => ({ w: x.w, opp: "BUF", p: x.p, st: rec(x.pts) })),
});

describe("normalCdf / expectedAbove", () => {
  it("matches the normal CDF at known points", () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 3);
    expect(normalCdf(-1)).toBeCloseTo(0.1587, 3);
  });
  it("is max(0, P − R) with no spread, P with no replacement, 0 with no points", () => {
    expect(expectedAbove(150, 100, 0)).toBe(50);
    expect(expectedAbove(80, 100, 0)).toBe(0);
    expect(expectedAbove(80, 0, 0.5)).toBe(80);
    expect(expectedAbove(0, 100, 0.5)).toBe(0);
  });
  it("gives a player at replacement some value, and never more than his points", () => {
    const atRepl = expectedAbove(100, 100, 0.6);
    expect(atRepl).toBeGreaterThan(10);
    expect(expectedAbove(300, 100, 0.6)).toBeGreaterThanOrEqual(200);
    expect(expectedAbove(300, 100, 0.6)).toBeLessThan(300);
  });
});

describe("laterRatios", () => {
  it("reads the age's row, clamped to the fitted ends; an unknown age reads the middle", () => {
    expect(laterRatios(MODEL, "RB", 22.4)).toEqual([0.9, 0.8, 0.7]);
    expect(laterRatios(MODEL, "RB", 19)).toEqual([0.9, 0.8, 0.7]);
    expect(laterRatios(MODEL, "RB", 36)).toEqual([0.45, 0.4, 0.35]);
    expect(laterRatios(null, "RB", 25)).toBeNull();
  });
  it("the shipped file: every age has 3 later seasons, each at most the one before, older players fading at RB / WR", () => {
    for (const p of MODEL_POSITIONS) {
      for (const row of SHIPPED.pos[p].later) {
        expect(row.k).toHaveLength(3);
        expect(row.k[1]).toBeLessThanOrEqual(row.k[0]);
        expect(row.k[2]).toBeLessThanOrEqual(row.k[1]);
      }
      expect(SHIPPED.pos[p].sigmaNext).toBeGreaterThan(0);
    }
    for (const p of ["RB", "WR"] as const) {
      const young = laterRatios(SHIPPED, p, 24)!, old = laterRatios(SHIPPED, p, 31)!;
      expect(old[2]).toBeLessThan(young[2]);
    }
  });
});

describe("playerSeasons", () => {
  it("joins this season's rest with next season and the later seasons", () => {
    const ros = [rosRow("1", "WR", [{ w: 14, p: 1, pts: 10 }, { w: 15, p: 0.5, pts: 10 }])];
    const next = [nextRow("1", "WR", 22, 10, 16)];
    const [p] = playerSeasons(ros, next, DEFAULT_SCORING, MODEL);
    expect(p.ros).toBeCloseTo(15, 6);
    expect(p.seasons.map((s) => Math.round(s))).toEqual([160, 144, 128, 112]);
    expect(p.age).toBe(22);
    expect(p.baseGames).toBe(12);
  });
  it("a rookie's years 2-3 come from the rookie model, the season after keeps the fitted step", () => {
    const next = [nextRow("r", "RB", 22, 10, 10, { baseGames: 0, rookie: { classYear: 2027, pick: 10, hit: 0.5, hitCut: 24, range: [0.6, 1, 1.4], later: [{ mult: 1.2, games: 14 }, { mult: 1.3, games: 15 }] } })];
    const [p] = playerSeasons([], next, DEFAULT_SCORING, MODEL);
    expect(p.seasons[0]).toBeCloseTo(100, 6);
    expect(p.seasons[1]).toBeCloseTo(168, 6);
    expect(p.seasons[2]).toBeCloseTo(195, 6);
    expect(p.seasons[3]).toBeCloseTo(195 * (0.7 / 0.8), 6);
    expect(p.rookie).toBe(true);
    expect(p.baseGames).toBeNull();
  });
  it("without the fitted file only next season is counted; players without a Sleeper id are left out", () => {
    const next = [nextRow("1", "TE", 26, 8, 15), { ...nextRow("2", "TE", 26, 8, 15), sleeperId: null }];
    const out = playerSeasons([], next, DEFAULT_SCORING, null);
    expect(out).toHaveLength(1);
    expect(out[0].seasons).toHaveLength(1);
  });
});

describe("modelValues", () => {
  // A one-team "league" of one TE slot: the best TE starts, the second-best is replacement.
  const players: PlayerSeasons[] = [
    { id: "a", pos: "TE", name: "A", team: null, age: 25, ros: null, seasons: [200, 180, 160, 140], nextPpg: 12, nextGames: 16, baseGames: 12, rookie: false },
    { id: "b", pos: "TE", name: "B", team: null, age: 25, ros: null, seasons: [100, 90, 80, 70], nextPpg: 6, nextGames: 16, baseGames: 12, rookie: false },
    { id: "c", pos: "TE", name: "C", team: null, age: 25, ros: null, seasons: [50, 45, 40, 35], nextPpg: 3, nextGames: 16, baseGames: 12, rookie: false },
  ];
  const market = { a: 6000, b: 3000, c: 1000 };

  it("puts the modeled players' total on the market's, best player first", () => {
    const res = modelValues({ players, slots: ["TE"], teams: 1, marketDynasty: market, marketRedraft: market, model: MODEL });
    const v = (id: string) => res.values.get(id)!;
    expect(v("a").dynasty + v("b").dynasty + v("c").dynasty).toBeCloseTo(10000, -1);
    expect(v("a").dynasty).toBeGreaterThan(v("b").dynasty);
    expect(v("b").dynasty).toBeGreaterThan(v("c").dynasty);
    // B is replacement next season, but the spread still leaves him some value.
    expect(v("b").dynasty).toBeGreaterThan(0);
    expect(res.redraftHorizon).toBe("next");
    expect(res.replacement.next!.TE).toBe(100);
  });
  it("with no spread a player at or below replacement is worth nothing", () => {
    const res = modelValues({ players, slots: ["TE"], teams: 1, marketDynasty: market, marketRedraft: market, model: null });
    expect(res.values.get("b")!.dynasty).toBe(0);
    expect(res.values.get("a")!.dynasty).toBe(10000);
  });
  it("redraft is this season's rest while any game is ahead", () => {
    const withRos = players.map((p, i) => ({ ...p, ros: [60, 30, 10][i] }));
    const res = modelValues({ players: withRos, slots: ["TE"], teams: 1, marketDynasty: market, marketRedraft: market, model: MODEL });
    expect(res.redraftHorizon).toBe("ros");
    expect(res.replacement.ros!.TE).toBe(30);
    expect(res.values.get("a")!.rosAbove).toBeGreaterThan(res.values.get("b")!.rosAbove);
  });
});

describe("rankModelVsMarket / buySellLists", () => {
  const model = new Map<string, { pos: ModelPosition; value: number }>([
    ["a", { pos: "WR", value: 9000 }], ["b", { pos: "WR", value: 2000 }], ["c", { pos: "RB", value: 5000 }], ["d", { pos: "RB", value: 900 }],
  ]);
  const market = { a: 5000, b: 6000, c: 5200, d: 1000, prospect: 4000, pick: 3000 };
  const posOf = (id: string): ModelPosition | null => (id === "prospect" ? "WR" : id === "pick" ? null : null);
  const rows = rankModelVsMarket(model, market, posOf);
  const row = (id: string) => rows.find((r) => r.id === id)!;

  it("ranks both sides over the same players; a market-only player has no model rank, a non-player is left out", () => {
    expect(row("a").modelRank).toBe(1);
    expect(row("b").marketRank).toBe(1);
    expect(row("a").modelPosRank).toBe(1);
    expect(row("prospect").modelRank).toBeNull();
    expect(row("prospect").marketRank).toBe(4);
    expect(rows.some((r) => r.id === "pick")).toBe(false);
    expect(row("a").gap).toBe(4000);
  });
  it("lists gaps of 500+ and 25% of the larger side on players worth 1,000+, biggest first, model-ranked only", () => {
    expect(gapWorthListing({ model: 5000, market: 5200, gap: -200 })).toBe(false);
    expect(gapWorthListing({ model: 900, market: 300, gap: 600 })).toBe(false);
    const { buy, sell } = buySellLists(rows);
    expect(buy.map((r) => r.id)).toEqual(["a"]);
    expect(sell.map((r) => r.id)).toEqual(["b"]);
  });
});
