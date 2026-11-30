// Tests for the availability model (prediction model stage 9): the report's codes, injury groups, the features,
// and the shipped model's chances, usage, misses ahead, returns and durability.

import { describe, it, expect } from "vitest";
import {
  availabilityFeatures, availabilityLine, backBucket, designationPlay, durabilityTag, injuryGroup, playProbability, postInactivesProbability,
  practiceCode, reportCell, reportCode, returnChance, usageFactor, usageLine, weeklyMissRate, type AvailabilityInput,
} from "@/lib/projections/availability";
import { AVAILABILITY_MODEL as M } from "@/lib/projections/availabilityModel";

const x = (over: Partial<AvailabilityInput> = {}): AvailabilityInput => ({
  pos: "WR", starter: true, report: null, practice: null, injury: null, missed: 0, listedLastWeek: false, ...over,
});

describe("the report's codes", () => {
  it("reads game statuses, practice and injury text", () => {
    expect(["Out", "O", "Doubtful", "d", "Questionable", "Note", null].map(reportCode)).toEqual(["Out", "Out", "Doubtful", "Doubtful", "Questionable", null, null]);
    expect(["Full Participation in Practice", "Limited Participation in Practice", "Did Not Participate In Practice", null].map(practiceCode))
      .toEqual(["FP", "LP", "DNP", null]);
    expect(["Right Hamstring", "Not Injury Related - Resting Player", "Not Injury Related - Personal Matter", "Knee", "Toe", "Concussion", "Ribs", "Thumb", "Achilles", "Mystery", null]
      .map(injuryGroup)).toEqual(["hamstring", "rest", "personal", "knee", "foot", "concussion", "chest_ribs", "hand", "achilles", "other", null]);
    expect(reportCell("Questionable", "LP")).toBe("Q|LP");
    expect(reportCell(null, "DNP")).toBe("none|DNP");
    expect(reportCell("Doubtful", "FP")).toBe("D");
  });

  it("builds the named features the fit reads", () => {
    expect(availabilityFeatures(x())).toEqual({ "pos:WR": 1 });
    const f = availabilityFeatures(x({ pos: "RB", starter: true, report: "Questionable", practice: "LP", injury: "hamstring", missed: 1, listedLastWeek: true }));
    expect(f).toMatchObject({ "cell:Q|LP": 1, "pos:RB": 1, "Q*pos:RB": 1, "Q*starter": 1, missed1: 1, "Q*missed": 1, "Q*listedLast": 1, "Q*inj:hamstring": 1 });
    expect(availabilityFeatures(x({ starter: false, missed: 3 }))).toMatchObject({ backup: 1, "backup*healthy": 1, "missed2+": 1, "missed*unlisted": 1 });
  });
});

describe("the shipped model", () => {
  it("orders the chances the way the report reads", () => {
    const p = (over: Partial<AvailabilityInput>) => playProbability(M, x(over));
    const healthy = p({});
    const qFull = p({ report: "Questionable", practice: "FP" });
    const qLimited = p({ report: "Questionable", practice: "LP" });
    const qNone = p({ report: "Questionable", practice: "DNP" });
    const doubtful = p({ report: "Doubtful", practice: "DNP" });
    expect(healthy).toBeGreaterThan(0.95);
    expect(healthy).toBeGreaterThan(qFull);
    expect(qFull).toBeGreaterThan(qLimited);
    expect(qLimited).toBeGreaterThan(qNone);
    expect(qNone).toBeGreaterThan(doubtful);
    expect(doubtful).toBeLessThan(0.1);
    expect(p({ report: "Out" })).toBe(M.outRate);
    expect(M.outRate).toBeLessThan(0.01);
    // A healthy backup sits more often than a healthy starter (healthy scratches).
    expect(p({ starter: false })).toBeLessThan(healthy);
  });

  it("reads the designation alone for the browser, and the active rates after the inactives", () => {
    expect(designationPlay(M, "Questionable")).toBe(M.designation.Questionable);
    expect(designationPlay(M, "Q")).toBe(M.designation.Questionable);
    expect(designationPlay(M, "Doubtful")).toBeLessThan(0.05);
    expect(designationPlay(M, "Out")).toBeLessThan(0.01);
    expect([null, "", "Active", "Probable"].map((s) => designationPlay(M, s))).toEqual([1, 1, 1, 1]);
    expect(["IR", "PUP", "Sus", "NFI", "COV"].map((s) => designationPlay(M, s))).toEqual([0, 0, 0, 0, 0]);
    expect(postInactivesProbability(M, true, true)).toBe(0);
    expect(postInactivesProbability(M, false, true)).toBe(M.active.starter);
    expect(M.active.starter).toBeGreaterThan(M.active.backup);
  });

  it("scales usage for a first game back and a tag, and says so", () => {
    expect(backBucket(0)).toBeNull();
    expect([1, 2, 3, 4, 9].map(backBucket)).toEqual(["1", "2-3", "2-3", "4+", "4+"]);
    expect(usageFactor(M, x())).toBe(1);
    const back = usageFactor(M, x({ missed: 1 }));
    expect(back).toBe(M.usage.back["1"]?.WR ?? 1);
    const hurt = usageFactor(M, x({ report: "Questionable", practice: "LP" }));
    expect(hurt).toBe(M.usage.hurt["Q|LP"]?.WR ?? 1);
    expect(hurt).toBeLessThan(1);
    expect(usageLine(x({ report: "Questionable", practice: "LP" }), M)).toMatch(/^His share of the targets \/ carries when he plays: playing through a Questionable tag ×0\.\d\d/);
    expect(usageLine(x(), M)).toBeNull();
  });

  it("piles up misses further ahead, and brings a player back by injury type", () => {
    const curve = [1, 2, 4, 8].map((k) => weeklyMissRate(M, "RB", k, 26));
    expect(curve[0]).toBeGreaterThan(0.02);
    for (let i = 1; i < curve.length; i++) expect(curve[i]).toBeGreaterThan(curve[i - 1]);
    // Older WRs miss more often than young ones.
    expect(weeklyMissRate(M, "WR", 1, 32)).toBeGreaterThan(weeklyMissRate(M, "WR", 1, 23));
    expect(weeklyMissRate(M, "WR", 1, 26, "often")).toBeGreaterThan(weeklyMissRate(M, "WR", 1, 26, "durable"));
    const back = [1, 2, 4].map((k) => returnChance(M, "hamstring", 1, k));
    expect(back[0]).toBeGreaterThan(0.1);
    expect(back[1]).toBeGreaterThan(back[0]);
    expect(back[2]).toBeGreaterThan(back[1]);
    expect(returnChance(M, "concussion", 1, 1)).toBeGreaterThan(returnChance(M, "knee", 1, 1));
    // A thin or unknown group falls back to every spell's.
    expect(returnChance(M, null, 1, 2)).toBeCloseTo(returnChance({ returnHazard: { all: M.returnHazard.all } }, "eye" as never, 1, 2), 10);
  });

  it("tags durability by the share of games missed hurt", () => {
    expect(durabilityTag(M, 0, 5)).toBeNull();
    expect(durabilityTag(M, 0, 34)).toBe("durable");
    expect(durabilityTag(M, 4, 34)).toBe("some");
    expect(durabilityTag(M, 12, 34)).toBe("often");
  });

  it("explains a chance in plain words", () => {
    expect(availabilityLine(x(), 0.98)).toBeNull();
    expect(availabilityLine(x({ report: "Questionable", practice: "LP", injury: "hamstring" }), 0.71))
      .toBe("Questionable (hamstring), last practice: limited in practice → plays 71% of the time like this (2018–2025)");
    expect(availabilityLine(x({ missed: 3 }), 0.82)).toBe("missed his team's last 3 games → plays 82% of the time like this (2018–2025)");
    expect(availabilityLine(x(), 0, { postInactives: true })).toBe("Inactive");
  });
});
