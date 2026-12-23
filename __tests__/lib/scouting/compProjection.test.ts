import { describe, it, expect } from "vitest";
import {
  PROJECTION_MIN_COVERAGE, PROJECTION_MODEL, canBeProjectionComp, projectionDistance, projectionMeasures, projectionValues, prospectProjection,
  type ProjectionModel,
} from "@/lib/scouting/compProjection";
import { COMP_MIN_POOL, COMP_POSITIONS } from "@/lib/scouting/playerComps";
import { BUILD_SHARE, type CompBuild } from "@/lib/scouting/compBuild";
import { buildRoleFit, type Feature, type FeatureSet, type RoleFit } from "@/lib/scouting/roleFit";
import { WR_RECIPES } from "@/lib/scouting/roleFitWR";

// Player comps C4: "projects like", a prospect's profile for the next level from his role buckets.

const skill = (label: string, fit: number, n = 100): Feature => ({ label, kind: "skill", fit, display: `${label} ${fit.toFixed(2)}`, n });

/** A receiver's role buckets from made-up skill readings (0.5 = average), with one usage reading beside them. */
function wr(fits: Record<string, number> = {}, routes = 150): RoleFit {
  const base: Record<string, number> = { press: 0.5, man: 0.5, xWin: 0.5, tree: 0.5, zone: 0.5, slotRoutes: 0.5, yac: 0.5, yacMtf: 0.5 };
  const features: FeatureSet = Object.fromEntries(Object.entries({ ...base, ...fits }).map(([k, v]) => [k, skill(k, v)]));
  features.slotShare = { label: "Lined up in the slot", kind: "usage", fit: 0.9, display: "80% of snaps" };
  return buildRoleFit({ pos: "WR", recipes: WR_RECIPES, features, heightIn: 74, weightLb: 205, sample: { n: routes, unit: "routes" }, confidenceAt: { medium: 100, high: 200 } });
}

/** Every reading at the same weight, a usual squared gap of 0.04, a usual pair at distance 1. */
function evenModel(over: Partial<ProjectionModel> = {}): ProjectionModel {
  const ms = projectionMeasures("WR");
  return { fitted: true, typical: 1, measures: Object.fromEntries(ms.map((m) => [m.key, { weight: 1 / ms.length, scale: 0.04, reliability: 0.5 }])), ...over };
}

describe("what a profile reads", () => {
  it("every role with a recipe and every skill a recipe counts, once", () => {
    const keys = projectionMeasures("WR").map((m) => m.key);
    expect(keys.slice(0, 4)).toEqual(["role.x", "role.z", "role.slot", "role.gadget"]);
    expect(keys).not.toContain("role.special_teams");
    expect(keys).toEqual(expect.arrayContaining(["skill.press", "skill.man", "skill.tree", "skill.zone", "skill.slotRoutes", "skill.yac"]));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("leaves out a back's readings that only restate another one", () => {
    const keys = projectionMeasures("RB").map((m) => m.key);
    for (const k of ["skill.passProWeak", "skill.recvWeak", "skill.stuffed", "skill.schemeMin"]) expect(keys).not.toContain(k);
    expect(keys).toEqual(expect.arrayContaining(["skill.passProAll", "skill.notStuffed", "skill.zoneAE"]));
  });

  it("leaves a back's build to the Build part, so his weight counts once", () => {
    expect(projectionMeasures("RB").map((m) => m.key)).not.toContain("skill.build");
    const fit = wr();
    fit.features.build = { label: "Build", kind: "body", fit: 0.9, display: "225 lb" };
    expect(Object.keys(projectionValues("WR", fit))).not.toContain("skill.build");
  });

  it("reads his match at each role and his skills, never where he lined up", () => {
    const fit = wr({ press: 0.8 });
    const v = projectionValues("WR", fit);
    expect(v["role.x"]).toBeCloseTo(fit.matches.find((m) => m.role === "x")!.pct / 100, 10);
    expect(v["skill.press"]).toBe(0.8);
    // slotShare is in the Slot recipe, and a usage reading: left to "used like".
    expect(projectionMeasures("WR").map((m) => m.key)).toContain("skill.slotShare");
    expect(v["skill.slotShare"]).toBeUndefined();
    // No tagged press reps: no release reading at all.
    expect(v["skill.release"]).toBeUndefined();
  });
});

describe("two profiles' distance", () => {
  const model = evenModel();
  const a = projectionValues("WR", wr({ press: 0.8, man: 0.7 }));

  it("is 0 for the same profile and grows with the gap", () => {
    expect(projectionDistance("WR", model, a, a)!.distance).toBe(0);
    const near = projectionDistance("WR", model, a, projectionValues("WR", wr({ press: 0.75, man: 0.7 })))!;
    const far = projectionDistance("WR", model, a, projectionValues("WR", wr({ press: 0.3, man: 0.3 })))!;
    expect(near.distance).toBeGreaterThan(0);
    expect(far.distance).toBeGreaterThan(near.distance);
    expect(far.byGroup.role).toBeGreaterThan(0);
    expect(far.byGroup.skill).toBeGreaterThan(0);
  });

  it("compares a pair on the readings both have, and not at all under the coverage floor", () => {
    const d = projectionDistance("WR", model, a, a)!;
    // The usage readings and the release are in the model's weight and in neither profile.
    expect(d.coverage).toBeLessThan(1);
    expect(d.coverage).toBeGreaterThanOrEqual(PROJECTION_MIN_COVERAGE);
    expect(projectionDistance("WR", model, a, { "role.x": 0.5 })).toBeNull();
  });

  it("reads nothing at a weight of 0", () => {
    const onlyRoles = evenModel({ measures: Object.fromEntries(projectionMeasures("WR").map((m) => [m.key, { weight: m.group === "role" ? 0.25 : 0, scale: 0.04, reliability: 0.5 }])) });
    const d = projectionDistance("WR", onlyRoles, a, projectionValues("WR", wr({ press: 0.8, man: 0.7 })))!;
    expect(d.byGroup.skill).toBeNull();
    expect(d.coverage).toBe(1);
  });
});

describe("a prospect's comps", () => {
  /** Ten average receivers a step apart, a press winner ("me"), his look-alike and his opposite. */
  function pool(extra: [string, RoleFit][] = []): Map<string, RoleFit> {
    const fits = new Map<string, RoleFit>();
    for (let i = 0; i < 10; i++) fits.set(`avg${i}`, wr({ zone: 0.4 + 0.02 * i }));
    fits.set("me", wr({ press: 0.85, man: 0.75, tree: 0.7 }));
    fits.set("twin", wr({ press: 0.82, man: 0.72, tree: 0.68 }));
    fits.set("opposite", wr({ press: 0.2, man: 0.25, tree: 0.3 }));
    for (const [id, f] of extra) fits.set(id, f);
    return fits;
  }

  it("puts the most similar profile first, with his role and what the two share", () => {
    const s = prospectProjection("WR", pool(), "me", evenModel());
    expect(s.kind).toBe("comps");
    if (s.kind !== "comps") return;
    expect(s.pool).toBe(13);
    expect(s.thin).toBe(false);
    expect(s.sample).toEqual({ n: 150, unit: "routes" });
    expect(s.comps).toHaveLength(5);
    expect(s.comps[0].id).toBe("twin");
    expect(s.comps[0].match).toBeGreaterThan(90);
    expect(s.comps[0].tier).toBe("Elite");
    expect(s.comps.map((c) => c.id)).not.toContain("opposite");
    expect(s.comps[0].role).toBe(s.role);
    expect(s.comps[0].groups.map((g) => g.label).sort()).toEqual(["How he wins", "Projected role"]);
    // Both clear of average on the same side: a shared strength, the strongest first.
    expect(s.comps[0].shared[0]).toMatchObject({ key: "skill.press", side: 1, his: "press 0.85", theirs: "press 0.82" });
    expect(s.comps[0].differs).toEqual([]);
    // His match at the roles, his highest first.
    const his = s.comps[0].roles.map((r) => r.his);
    expect([...his].sort((x, y) => y - x)).toEqual(his);
    expect(s.comps.map((c) => c.match)).toEqual([...s.comps.map((c) => c.match)].sort((x, y) => y - x));
  });

  it("offers only the ones asked for, without moving their matches or the pool (C5: the ones in the NFL)", () => {
    const all = prospectProjection("WR", pool(), "me", evenModel(), 20);
    const some = prospectProjection("WR", pool(), "me", evenModel(), 5, (id) => id === "opposite" || id === "avg3" || id === "me");
    if (all.kind !== "comps" || some.kind !== "comps") throw new Error("no comps");
    expect(some.pool).toBe(all.pool);
    expect(some.comps.map((c) => c.id)).toEqual(["avg3", "opposite"]);
    for (const c of some.comps) expect(c.match).toBe(all.comps.find((x) => x.id === c.id)!.match);
    expect(prospectProjection("WR", pool(), "me", evenModel(), 5, () => false)).toEqual({ kind: "none", pool: 13 });
  });

  it("says where two part", () => {
    const s = prospectProjection("WR", pool(), "me", evenModel(), 20);
    if (s.kind !== "comps") throw new Error("no comps");
    const far = s.comps.find((c) => c.id === "opposite")!;
    expect(far.match).toBeLessThan(50);
    expect(far.differs[0]).toMatchObject({ key: "skill.press", side: 1 });
    expect(far.shared).toEqual([]);
  });

  it("never offers a prospect on a thin sample as a comp, but gives him comps as a first look", () => {
    const thin = wr({ press: 0.84, man: 0.74, tree: 0.69 }, 60);
    expect(canBeProjectionComp(thin)).toBe(false);
    const fits = pool([["thin", thin]]);
    const mine = prospectProjection("WR", fits, "me", evenModel(), 20);
    if (mine.kind !== "comps") throw new Error("no comps");
    expect(mine.pool).toBe(13);
    expect(mine.comps.map((c) => c.id)).not.toContain("thin");
    const his = prospectProjection("WR", fits, "thin", evenModel());
    expect(his).toMatchObject({ kind: "comps", thin: true, pool: 13 });
    if (his.kind === "comps") expect(his.comps[0].id).toBe("me");
  });

  it("says why not, in the order it is checked", () => {
    const few = new Map([...pool()].slice(0, COMP_MIN_POOL - 1));
    expect(prospectProjection("WR", few, "avg0", evenModel())).toEqual({ kind: "pool_small", pool: COMP_MIN_POOL - 1 });
    expect(prospectProjection("WR", pool(), "me", null)).toEqual({ kind: "not_fitted", pool: 13 });
    expect(prospectProjection("WR", pool(), "me", evenModel({ fitted: false }))).toEqual({ kind: "not_fitted", pool: 13 });
    expect(prospectProjection("WR", pool(), "nobody", evenModel())).toEqual({ kind: "no_role", pool: 13 });
    // Another position's buckets are not his pool.
    expect(prospectProjection("RB", pool(), "me", evenModel())).toEqual({ kind: "pool_small", pool: 0 });
  });
});

describe("the build part", () => {
  const build = (height: number | null, weight: number | null, forty: number | null = null): CompBuild =>
    ({ height, weight, forty, sizeSource: null, weighIn: false, fortyFrom: forty == null ? null : "combine", heightText: height == null ? "" : `${Math.floor(height / 12)}'${height % 12}"` });
  /** The pool of "a prospect's comps", with a near twin on the charting ("twin") and one a step further ("cousin"). */
  function pool(): Map<string, RoleFit> {
    const fits = new Map<string, RoleFit>();
    for (let i = 0; i < 10; i++) fits.set(`avg${i}`, wr({ zone: 0.4 + 0.02 * i }));
    fits.set("me", wr({ press: 0.85, man: 0.75, tree: 0.7 }));
    fits.set("twin", wr({ press: 0.84, man: 0.74, tree: 0.69 }));
    fits.set("cousin", wr({ press: 0.8, man: 0.7, tree: 0.66 }));
    return fits;
  }
  /** Ten usual builds; "me" and "cousin" are big receivers, "twin" a 5'8" 170 one. */
  function builds(over: Record<string, CompBuild> = {}): Map<string, CompBuild> {
    const out = new Map<string, CompBuild>();
    for (let i = 0; i < 10; i++) out.set(`avg${i}`, build(70 + (i % 5), 185 + 4 * i, 4.4 + 0.015 * i));
    out.set("me", build(77, 225, 4.5));
    out.set("cousin", build(76, 220, 4.52));
    out.set("twin", build(68, 170, 4.35));
    for (const [id, b] of Object.entries(over)) out.set(id, b);
    return out;
  }
  const comps = (b?: Map<string, CompBuild>) => {
    const s = prospectProjection("WR", pool(), "me", evenModel(), 20, undefined, b);
    if (s.kind !== "comps") throw new Error("no comps");
    return s;
  };

  it("is not there without builds: the match is the charting alone", () => {
    const s = comps();
    expect(s.build).toBeUndefined();
    expect(s.comps[0].id).toBe("twin");
    for (const c of s.comps) { expect(c.match).toBe(c.charting); expect(c.build).toBeUndefined(); }
  });

  it("puts a like-built prospect ahead of a closer profile in a different body", () => {
    const plain = comps(), s = comps(builds());
    expect(s.comps[0].id).toBe("cousin");
    const twin = s.comps.find((c) => c.id === "twin")!, cousin = s.comps[0];
    // The charting says what it said before; the build is what moved the match.
    expect(twin.charting).toBe(plain.comps.find((c) => c.id === "twin")!.match);
    expect(twin.charting).toBeGreaterThan(cousin.charting);
    expect(twin.match).toBeLessThan(twin.charting / 2);
    expect(twin.tier).toBe("Loose");
    expect(cousin.match).toBeGreaterThan(80);
    expect(cousin.build).toMatchObject({ read: ["height", "weight", "forty"], his: { height: 77 }, theirs: { height: 76 } });
    expect(cousin.build!.match).toBeGreaterThan(90);
    expect(twin.build!.match).toBeLessThan(5);
    expect(cousin.groups.map((g) => g.label).sort()).toEqual(["Build", "How he wins", "Projected role"]);
    expect(s.build).toMatchObject({ his: { height: 77, weight: 225 }, read: ["height", "weight", "forty"], have: { pool: 13, timed: 13 } });
  });

  it("stays second to the charting: the same build can't make an opposite profile a comp", () => {
    const fits = pool();
    fits.set("opposite", wr({ press: 0.2, man: 0.25, tree: 0.3 }));
    const s = prospectProjection("WR", fits, "me", evenModel(), 20, undefined, builds({ opposite: build(77, 225, 4.5) }));
    if (s.kind !== "comps") throw new Error("no comps");
    const far = s.comps.find((c) => c.id === "opposite")!;
    expect(far.build!.match).toBe(100);
    expect(far.match).toBeLessThan(50);
    expect(s.comps.findIndex((c) => c.id === "opposite")).toBeGreaterThan(s.comps.findIndex((c) => c.id === "cousin"));
    expect(BUILD_SHARE).toBeLessThan(0.5);
  });

  it("keeps 50 as a usual pair", () => {
    const fits = pool(), b = builds();
    const matches: number[] = [];
    for (const id of fits.keys()) {
      const s = prospectProjection("WR", fits, id, evenModel(), 100, undefined, b);
      if (s.kind === "comps") matches.push(...s.comps.map((c) => c.match));
    }
    matches.sort((x, y) => x - y);
    // The usual total is the mean of the two middle pairs', so the two middle matches sit either side of 50.
    expect((matches[matches.length / 2 - 1] + matches[matches.length / 2]) / 2).toBeCloseTo(50, 2);
  });

  it("counts a usual gap for a comp with no size on file, and compares on size alone without a 40 on both", () => {
    const s = comps(builds({ cousin: build(null, null), avg0: build(70, 185) }));
    const cousin = s.comps.find((c) => c.id === "cousin")!;
    expect(cousin.build).toBeUndefined();
    expect(cousin.groups.map((g) => g.label)).not.toContain("Build");
    // Neither the lift a like build gives nor the cost of a far one.
    const like = comps(builds()).comps.find((c) => c.id === "cousin")!;
    expect(cousin.match).toBeLessThan(like.match);
    expect(cousin.match).toBeGreaterThan(s.comps.find((c) => c.id === "twin")!.match);
    expect(s.comps.find((c) => c.id === "avg0")!.build!.read).toEqual(["height", "weight"]);
  });

  it("offers the NFL ones at the same matches", () => {
    const b = builds();
    const all = prospectProjection("WR", pool(), "me", evenModel(), 20, undefined, b);
    const some = prospectProjection("WR", pool(), "me", evenModel(), 5, (id) => id === "twin" || id === "avg3", b);
    if (all.kind !== "comps" || some.kind !== "comps") throw new Error("no comps");
    for (const c of some.comps) expect(c.match).toBe(all.comps.find((x) => x.id === c.id)!.match);
  });
});

describe("the saved numbers", () => {
  it("cover readings the profile has, add to 1 where fitted, and count only what repeats", () => {
    for (const pos of COMP_POSITIONS) {
      const model = PROJECTION_MODEL[pos];
      if (!model) continue;
      const keys = new Set(projectionMeasures(pos).map((m) => m.key));
      const read = Object.entries(model.measures).filter(([, m]) => m.weight > 0);
      for (const [k, m] of Object.entries(model.measures)) {
        expect(keys.has(k)).toBe(true);
        expect(m.reliability).toBeLessThanOrEqual(1);
        if (m.weight > 0) { expect(m.reliability).toBeGreaterThanOrEqual(0.3); expect(m.scale).toBeGreaterThan(0); }
      }
      if (!model.fitted) continue;
      expect(read.reduce((s, [, m]) => s + m.weight, 0)).toBeCloseTo(1, 2);
      expect(model.typical).toBeGreaterThan(0);
      // Shown only where a prospect's own other half is found well more often than a guess.
      expect(model.fit!.first!).toBeGreaterThanOrEqual(1.5 * model.fit!.chance!);
    }
  });

  it("show receivers, backs and quarterbacks today", () => {
    expect(PROJECTION_MODEL.WR?.fitted).toBe(true);
    expect(PROJECTION_MODEL.RB?.fitted).toBe(true);
    expect(PROJECTION_MODEL.QB?.fitted).toBe(true);
  });
});
