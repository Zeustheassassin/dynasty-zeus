// Tests for the weekly model's rookie factors (prediction model stage 16): the draft bands, the parts of the season,
// who the factors cover, and the shipped numbers.

import { describe, it, expect } from "vitest";
import {
  applyRookieFactor, ROOKIE_BANDS, ROOKIE_PHASES, rookieBand, rookieFactorApplies, rookieFactorLine, rookiePhase, rookieWeekFactor, type RookieWeeklyModel,
} from "@/lib/projections/rookieWeekly";
import rookieWeeklyJson from "@/lib/projections/models/rookieWeekly.json";

const MODEL = rookieWeeklyJson as unknown as RookieWeeklyModel;

describe("rookieBand / rookiePhase", () => {
  it("bands a pick by round and a week by the part of the season", () => {
    expect([1, 32, 33, 105, 106, 257].map(rookieBand)).toEqual(["R1", "R1", "R2-3", "R2-3", "R4-7", "R4-7"]);
    expect(rookieBand(null)).toBe("UDFA");
    expect([1, 2, 3, 4, 5, 8, 9, 18].map(rookiePhase)).toEqual(["1-2", "1-2", "3-4", "3-4", "5-8", "5-8", "9+", "9+"]);
  });
});

describe("rookieWeekFactor", () => {
  const model: Pick<RookieWeeklyModel, "factor"> = {
    factor: {
      R1: { "1-2": 1.2, "3-4": 1.1, "5-8": 1.05, "9+": 1.08 }, "R2-3": { "1-2": 0.9, "3-4": 1.2, "5-8": 1.1, "9+": 1.05 },
      "R4-7": { "1-2": 0.9, "3-4": 1, "5-8": 1, "9+": 1 }, UDFA: { "1-2": 0.8, "3-4": 0.9, "5-8": 1, "9+": 1 },
    },
  };

  it("reads the cell for his round and the week", () => {
    expect(rookieWeekFactor(model, "WR", 8, 1)).toBe(1.2);
    expect(rookieWeekFactor(model, "RB", 50, 4)).toBe(1.2);
    expect(rookieWeekFactor(model, "TE", 200, 12)).toBe(1);
    expect(rookieWeekFactor(model, "WR", null, 2)).toBe(0.8);
  });

  it("covers first-round QBs only among QBs", () => {
    expect(rookieFactorApplies("QB", 2)).toBe(true);
    expect(rookieFactorApplies("QB", 40)).toBe(false);
    expect(rookieFactorApplies("QB", null)).toBe(false);
    expect(rookieFactorApplies("WR", null)).toBe(true);
    expect(rookieWeekFactor(model, "QB", 2, 10)).toBe(1.08);
    expect(rookieWeekFactor(model, "QB", 40, 4)).toBe(1);
  });

  it("is 1 without a model or with a broken cell", () => {
    expect(rookieWeekFactor(null, "WR", 8, 1)).toBe(1);
    expect(rookieWeekFactor({ factor: { ...model.factor, R1: { ...model.factor.R1, "1-2": Number.NaN } } }, "WR", 8, 1)).toBe(1);
  });
});

describe("applyRookieFactor / rookieFactorLine", () => {
  it("scales every stat but the bonuses, and hands the same line back at 1", () => {
    const stats = { rec_tgt: 6, rec_yd: 60, bonus_rec_yd_100: 0.2 };
    expect(applyRookieFactor(stats, 1)).toBe(stats);
    expect(applyRookieFactor(stats, 1.1)).toEqual({ rec_tgt: 6.6000000000000005, rec_yd: 66, bonus_rec_yd_100: 0.2 });
  });

  it("says what the factor is and where it comes from", () => {
    expect(rookieFactorLine(12, 10, 1.08)).toBe("Rookie, pick 12: ×1.08 (first-round rookies scored 8% more than projected from week 9 on)");
    expect(rookieFactorLine(null, 1, 0.81)).toBe("Rookie, undrafted: ×0.81 (undrafted rookies scored 19% less than projected in weeks 1–2)");
    expect(rookieFactorLine(150, 6, 1.002)).toBeNull();
  });
});

describe("the shipped factors", () => {
  it("have every cell, each backed by rookie games and within a sane distance of 1", () => {
    for (const band of ROOKIE_BANDS) {
      for (const phase of ROOKIE_PHASES) {
        expect(MODEL.factor[band][phase]).toBeGreaterThan(0.7);
        expect(MODEL.factor[band][phase]).toBeLessThan(1.35);
        expect(MODEL.n[band][phase]).toBeGreaterThan(0);
      }
    }
  });

  it("raise a first-round rookie's line all season, most in the first weeks", () => {
    for (const phase of ROOKIE_PHASES) expect(MODEL.factor.R1[phase]).toBeGreaterThan(1.03);
    expect(MODEL.factor.R1["1-2"]).toBeGreaterThan(MODEL.factor.R1["9+"]);
    // Later picks start slower than their line and catch up.
    expect(MODEL.factor["R2-3"]["1-2"]).toBeLessThan(1);
    expect(MODEL.factor["R2-3"]["3-4"]).toBeGreaterThan(1);
  });
});
