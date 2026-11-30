// Tests for the availability model (prediction model stage 9): the report's codes, injury groups, the features,
// and the shipped model's chances, usage, misses ahead, returns and durability.

import { describe, it, expect } from "vitest";
import {
  applyHeldBack, availabilityFeatures, availabilityLine, backBucket, designationPlay, durabilityTag, heldBackFor, heldBackLine, injuryGroup,
  playProbability, postInactivesProbability, practiceCode, reportCell, reportCode, returnChance, UNLISTED_COUNT, UNLISTED_FAMILIES, UNLISTED_PHASES,
  UNLISTED_STATS, unlistedPhase, usageFactor, usageLine, weeklyMissRate, type AvailabilityInput,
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

describe("the share held back for players the live run doesn't list (stage 10b)", () => {
  const model = { unlisted: { pre: { tgt: { WR: 0.03, RB: 0.05 }, carry: { RB: 0.04, QB: 0.02 }, pass: { QB: 0.025 } }, post: { tgt: { WR: 0.01 }, carry: { RB: 0.02 } } } };
  const pre = { post: false }, post = { post: true };

  it("reads a position's shares before and after the inactives, 0 where none is fitted or the model has none", () => {
    expect(heldBackFor(model, pre, "RB")).toEqual({ tgt: 0.05, carry: 0.04, pass: 0 });
    expect(heldBackFor(model, post, "RB")).toEqual({ tgt: 0, carry: 0.02, pass: 0 });
    expect(heldBackFor(model, pre, "QB")).toEqual({ tgt: 0, carry: 0.02, pass: 0.025 });
    expect(heldBackFor(model, pre, "TE")).toEqual({ tgt: 0, carry: 0, pass: 0 });
    expect(heldBackFor({}, pre, "WR")).toEqual({ tgt: 0, carry: 0, pass: 0 });
    expect(heldBackFor(null, post, "WR")).toEqual({ tgt: 0, carry: 0, pass: 0 });
  });

  it("reads week 1's own shares (the list starts from last season), before or after the inactives; without them, the usual ones", () => {
    const withWeek1 = { unlisted: { ...model.unlisted, week1: { tgt: { WR: 0.12 } } } };
    expect(unlistedPhase(withWeek1, { post: false, week: 1 })).toBe("week1");
    expect(heldBackFor(withWeek1, { post: false, week: 1 }, "WR")).toEqual({ tgt: 0.12, carry: 0, pass: 0 });
    expect(heldBackFor(withWeek1, { post: true, week: 1 }, "WR")).toEqual({ tgt: 0.12, carry: 0, pass: 0 });
    expect(heldBackFor(withWeek1, { post: true, week: 2 }, "WR")).toEqual({ tgt: 0.01, carry: 0, pass: 0 });
    expect(unlistedPhase(model, { post: true, week: 1 })).toBe("post");
    expect(heldBackFor(model, { post: false, week: 1 }, "WR")).toEqual({ tgt: 0.03, carry: 0, pass: 0 });
  });

  it("scales each family's stats and leaves the rest of the line alone", () => {
    const line = { rec_tgt: 10, rec: 6, rec_yd: 80, rec_td: 0.5, rec_fd: 4, rush_att: 20, rush_yd: 90, rush_td: 0.6, pass_att: 30, pass_yd: 240, fum_lost: 0.1 };
    const out = applyHeldBack(line, { tgt: 0.1, carry: 0.2, pass: 0 });
    expect(out).toMatchObject({ rec_tgt: 9, rec: 5.4, rec_yd: 72, rec_td: 0.45, rec_fd: 3.6, rush_att: 16, rush_yd: 72, pass_att: 30, pass_yd: 240, fum_lost: 0.1 });
    expect(out.rush_td).toBeCloseTo(0.48, 10);
    expect(line.rec_tgt).toBe(10);
    expect(applyHeldBack(line, { tgt: 0, carry: 0, pass: 0.05 })).toMatchObject({ pass_att: 28.5, pass_yd: 228, rec_tgt: 10, rush_att: 20 });
    // Nothing held: the same line back.
    expect(applyHeldBack(line, { tgt: 0, carry: 0, pass: 0 })).toBe(line);
  });

  it("covers every stat the three families project", () => {
    expect(Object.keys(UNLISTED_STATS).sort()).toEqual([...UNLISTED_FAMILIES].sort());
    for (const f of UNLISTED_FAMILIES) expect(UNLISTED_STATS[f]).toContain(UNLISTED_COUNT[f]);
  });

  it("says what is held back in plain words", () => {
    expect(heldBackLine("RB", { tgt: 0.05, carry: 0.04, pass: 0 }, "pre"))
      .toBe("Held back for players not on this week's list (off injured reserve, a call-up, a signing): 5.0% of his targets, 4.0% of his carries (the listed players' lines ran that much high before the inactives, 2022–2025)");
    expect(heldBackLine("QB", { tgt: 0, carry: 0.02, pass: 0.025 }, "post"))
      .toBe("Held back for another QB (an injury, a blowout): 2.0% of his carries, 2.5% of his dropbacks (the listed players' lines ran that much high after the inactives, 2022–2025)");
    expect(heldBackLine("WR", { tgt: 0.15, carry: 0, pass: 0 }, "week1")).toMatch(/15\.0% of his targets \(the listed players' lines ran that much high in week 1, 2022–2025\)$/);
    expect(heldBackLine("WR", { tgt: 0, carry: 0, pass: 0 }, "pre")).toBeNull();
  });

  it("ships shares that hold a little back, never most of a line", () => {
    if (!M.unlisted) return;
    for (const phase of UNLISTED_PHASES) {
      for (const f of UNLISTED_FAMILIES) {
        for (const h of Object.values(M.unlisted[phase]?.[f] ?? {})) {
          expect(h).toBeGreaterThanOrEqual(0);
          expect(h).toBeLessThan(phase === "week1" ? 0.4 : 0.15);
        }
      }
    }
  });
});
