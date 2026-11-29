import { describe, it, expect } from "vitest";
import { blendSourceProjections, PROJ_SOURCES, sourceWeight } from "@/lib/projections/blend";
import { DEFAULT_SCORING } from "@/lib/helpers/scoring";

describe("blendSourceProjections", () => {
  it("weights each source that has the player, renormalized over those present", () => {
    // Sleeper 10 pts (100 rush yd), ESPN 15 pts (150): (10 × .15 + 15 × .25) / .40 = 13.125 → 13.1
    const b = blendSourceProjections({ sleeper: { stats: { rush_yd: 100 }, fpts: null }, espn: { stats: { rush_yd: 150 }, fpts: 99 } }, "RB")!;
    expect(b.fpts).toBe(13.1);
    expect(b.sourceFpts).toEqual({ sleeper: 10, espn: 15 });
    expect(b.stats).toEqual({ rush_yd: 131.3 });
  });

  it("scales FantasyPros / numberFire's own number by the league ÷ default ratio of the stat-line sources", () => {
    // Half PPR: Sleeper 5 rec + 50 yd → 7.5 league / 10 default → ratio .75; FantasyPros 12 → 9.
    const halfPpr = { ...DEFAULT_SCORING, rec: 0.5 };
    const b = blendSourceProjections({
      sleeper: { stats: { rec: 5, rec_yd: 50 }, fpts: null },
      fantasypros: { stats: { rec: 9, rec_yd: 99 }, fpts: 12 },
    }, "WR", halfPpr)!;
    expect(b.sourceFpts.fantasypros).toBeCloseTo(9, 6);
    expect(b.fpts).toBe(Math.round(((7.5 * 0.15 + 9 * 0.35) / 0.5) * 10) / 10);
  });

  it("leaves out a stat line worth 0 and a single number of 0, and is null with nothing left", () => {
    expect(blendSourceProjections({ sleeper: { stats: { gp: 1 }, fpts: null }, numberfire: { stats: {}, fpts: 0 } }, "WR")).toBeNull();
    const onlyFp = blendSourceProjections({ fantasypros: { stats: {}, fpts: 11 } }, "TE")!;
    expect(onlyFp.fpts).toBe(11); // no stat-line source: ratio 1
    expect(onlyFp.stats).toBeNull();
  });

  it("keeps the app's weights", () => {
    expect(PROJ_SOURCES.reduce((s, x) => s + x.weight, 0)).toBeCloseTo(1, 10);
    expect([sourceWeight("fantasypros"), sourceWeight("numberfire"), sourceWeight("espn"), sourceWeight("sleeper")]).toEqual([0.35, 0.25, 0.25, 0.15]);
  });
});
