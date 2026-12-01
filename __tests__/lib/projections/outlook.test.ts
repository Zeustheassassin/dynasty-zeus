// Tests for the model's longer views (prediction model stage 14): one league's rest-of-season numbers, the season
// simulation behind the finish odds, and the next-season summary.

import { describe, it, expect } from "vitest";
import { computeLeagueFpts, DEFAULT_SCORING } from "@/lib/helpers/scoring";
import { makeRng } from "@/lib/projections/gameSim";
import {
  aheadBucket, aheadScaleOf, compactLine, FINISH_CUTS, nextSeasonSummary, normalInv, qbJobFactor, rosSummary, simulateFinish, simulatePlays,
  type NextSeasonRow, type RosRow, type SeasonSimModel,
} from "@/lib/projections/outlook";

const WR = { rec_tgt: 8, rec: 5, rec_yd: 70, rec_td: 0.5 };
const wrPts = computeLeagueFpts(WR, DEFAULT_SCORING, "WR");
const SIM: SeasonSimModel = {
  builtAt: "", trainedOn: [2025], phi: 0.85,
  pos: { QB: { talentSd: 0.2, weekSd: [4, 0.2] }, RB: { talentSd: 0.3, weekSd: [3, 0.3] }, WR: { talentSd: 0.3, weekSd: [3, 0.35] }, TE: { talentSd: 0.25, weekSd: [3, 0.3] } },
};

const wr = (gsis: string, scale: number, over: Partial<RosRow> = {}): RosRow => ({
  gsis, sleeperId: `s-${gsis}`, name: gsis, pos: "WR", team: "KC",
  weeks: [14, 15, 16, 17, 18].map((w) => ({ w, opp: "LV", p: 0.9, st: Object.fromEntries(Object.entries(WR).map(([k, v]) => [k, v * scale])), mu: w === 15 ? 1.2 : 1 })),
  played: { g: 12, st: Object.fromEntries(Object.entries(WR).map(([k, v]) => [k, v * scale * 12])) },
  ...over,
});

describe("rosSummary", () => {
  it("adds up expected games, points, the playoff weeks and what he has scored", () => {
    const s = rosSummary(wr("a", 1), DEFAULT_SCORING);
    expect(s.games).toBeCloseTo(4.5, 6);
    expect(s.total).toBeCloseTo(4.5 * wrPts, 6);
    expect(s.ppg).toBeCloseTo(wrPts, 6);
    expect(s.playoffGames).toBeCloseTo(2.7, 6);
    expect(s.playoffTotal).toBeCloseTo(2.7 * wrPts, 6);
    expect(s.banked).toBeCloseTo(12 * wrPts, 6);
    expect(s.bankedGames).toBe(12);
    expect(s.season).toBeCloseTo(16.5 * wrPts, 6);
  });

  it("reads schedule strength as expected points ÷ the same against average opponents", () => {
    const s = rosSummary(wr("a", 1), DEFAULT_SCORING);
    // One week of five at ×1.2: 5 ÷ (4 + 1 / 1.2).
    expect(s.sos).toBeCloseTo(5 / (4 + 1 / 1.2), 6);
    expect(s.playoffSos).toBeCloseTo(3 / (2 + 1 / 1.2), 6);
    const none = rosSummary(wr("a", 1, { weeks: [{ w: 14, opp: "LV", p: 1, st: WR }] }), DEFAULT_SCORING);
    expect(none.sos).toBeNull();
  });

  it("handles a player with no game ahead", () => {
    const s = rosSummary(wr("a", 1, { weeks: [] }), DEFAULT_SCORING);
    expect(s.games).toBe(0);
    expect(s.ppg).toBe(0);
    expect(s.season).toBeCloseTo(12 * wrPts, 6);
  });
});

describe("compactLine and the scale buckets", () => {
  it("keeps two decimals and drops zeros and bonus keys", () => {
    expect(compactLine({ rec: 4.126, rec_td: 0.004, bonus_rec_yd_100: 0.2, bad: NaN })).toEqual({ rec: 4.13 });
  });

  it("buckets weeks ahead as 1, 2–4, 5–8, 9+", () => {
    expect([1, 2, 4, 5, 8, 9, 15].map(aheadBucket)).toEqual([0, 1, 1, 2, 2, 3, 3]);
    const scale = { QB: [1, 1, 1, 1], RB: [1, 1, 1, 1], WR: [0.99, 0.98, 0.95, 0.9], TE: [1, 1, 1, 1] };
    expect(aheadScaleOf(scale, "WR", 6)).toBe(0.95);
    // The week whose games are next is never scaled; no scale = 1.
    expect(aheadScaleOf(scale, "WR", 0)).toBe(1);
    expect(aheadScaleOf(null, "WR", 6)).toBe(1);
  });
});

describe("qbJobFactor", () => {
  const job = { edges: [14, 17], hazard: [0.04, 0.015, 0.007] };
  it("compounds his weekly chance of losing the job, read from his line", () => {
    expect(qbJobFactor(job, 12, 3)).toBeCloseTo(0.96 ** 3, 9);
    expect(qbJobFactor(job, 14, 2)).toBeCloseTo(0.985 ** 2, 9);
    expect(qbJobFactor(job, 22, 10)).toBeCloseTo(0.993 ** 10, 9);
    // The week that's next and a model without the fit: no change.
    expect(qbJobFactor(job, 12, 0)).toBe(1);
    expect(qbJobFactor(null, 12, 5)).toBe(1);
  });
});

describe("normalInv and simulatePlays", () => {
  it("inverts the normal curve", () => {
    expect(normalInv(0.5)).toBeCloseTo(0, 6);
    expect(normalInv(0.975)).toBeCloseTo(1.959964, 4);
    expect(normalInv(0.01)).toBeCloseTo(-2.326348, 4);
    expect(normalInv(0)).toBe(-Infinity);
    expect(normalInv(1)).toBe(Infinity);
  });

  it("keeps each week's chance and makes missed weeks come in runs", () => {
    const chances = [0.9, 0.8, 0.7, 0.9, 0.85, 0.6];
    const thr = chances.map(normalInv);
    const tally = (phi: number) => {
      const rng = makeRng(3);
      const out = new Uint8Array(chances.length);
      const played = chances.map(() => 0);
      let both = 0;
      const N = 20000;
      for (let i = 0; i < N; i++) {
        simulatePlays(thr, phi, rng.normal, out);
        out.forEach((v, k) => { played[k] += v; });
        if (!out[1] && !out[2]) both++;
      }
      return { rate: played.map((n) => n / N), bothOut: both / N };
    };
    const tied = tally(0.85), loose = tally(0);
    tied.rate.forEach((r, k) => expect(r).toBeCloseTo(chances[k], 1));
    expect(loose.bothOut).toBeCloseTo(0.2 * 0.3, 1);
    expect(tied.bothOut).toBeGreaterThan(loose.bothOut * 1.5);
  });
});

describe("simulateFinish", () => {
  const rows = [wr("a", 1.6), wr("b", 1.3), wr("c", 1), wr("d", 0.98), wr("e", 0.5), wr("out", 1.2, { weeks: [] })];
  const odds = simulateFinish(rows, DEFAULT_SCORING, SIM, { sims: 800, seed: 5 });

  it("ranks each position in every simulated season", () => {
    expect(odds.get("a")!.rank).toBe(1);
    expect(odds.get("a")!.medianRank).toBe(1);
    expect(odds.get("a")!.top[FINISH_CUTS.indexOf(5)]).toBeGreaterThan(0.99);
    // Two players projected alike trade places; the far-behind one almost never passes the leader.
    const c = odds.get("c")!, d = odds.get("d")!;
    expect(Math.abs(c.medianRank - d.medianRank)).toBeLessThanOrEqual(1);
    expect(odds.get("e")!.medianRank).toBe(6);
    expect(odds.get("a")!.p20).toBeLessThan(odds.get("a")!.median);
    expect(odds.get("a")!.median).toBeLessThan(odds.get("a")!.p80);
  });

  it("counts what a player with no game ahead has already scored, as a fixed total", () => {
    const o = odds.get("out")!;
    expect(o.p20).toBeCloseTo(o.p80, 6);
    expect(o.median).toBeCloseTo(12 * 1.2 * wrPts, 4);
  });

  it("is the same every time for one seed, and leaves banked points out of a weeks-only run", () => {
    const again = simulateFinish(rows, DEFAULT_SCORING, SIM, { sims: 800, seed: 5 });
    expect(again.get("b")).toEqual(odds.get("b"));
    const playoffs = simulateFinish(rows, DEFAULT_SCORING, SIM, { sims: 400, weeks: [15, 16, 17] });
    expect(playoffs.has("out")).toBe(false);
    expect(playoffs.get("a")!.median).toBeLessThan(4 * 1.6 * wrPts);
  });
});

describe("nextSeasonSummary", () => {
  it("scores his per-game line and this season's with one league's rules", () => {
    const row: NextSeasonRow = {
      gsis: "a", sleeperId: "s-a", name: "a", pos: "WR", team: "KC", age: 27, games: 14.5, st: WR,
      base: { ...WR, rec_yd: 90 }, baseGames: 11, why: [],
    };
    const s = nextSeasonSummary(row, DEFAULT_SCORING);
    expect(s.ppg).toBeCloseTo(wrPts, 6);
    expect(s.total).toBeCloseTo(14.5 * wrPts, 6);
    expect(s.basePpg).toBeCloseTo(wrPts + 2, 6);
  });
});
