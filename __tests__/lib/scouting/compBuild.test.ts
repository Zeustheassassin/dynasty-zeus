import { describe, it, expect } from "vitest";
import {
  BUILD_MIN_READ, FORTY_PROJECTED_WEIGHT, buildDistance, buildFortyText, buildModel, buildSizeText, buildText, compBuild, compBuilds,
  type BuildFields, type CompBuild,
} from "@/lib/scouting/compBuild";

// Player comps: a prospect's build (height, weight, the 40), the best on file, and two builds' distance.

const bio = (over: Partial<BuildFields> = {}): BuildFields => ({ height: "6'2\"", weight: 205, ...over });
const b = (height: number | null, weight: number | null, forty: number | null = null, fortyFrom: CompBuild["fortyFrom"] = forty == null ? null : "combine"): CompBuild =>
  ({ height, weight, forty, sizeSource: null, weighIn: false, fortyFrom, heightText: "" });

describe("the best build on file", () => {
  it("reads a listed size, and no 40 when there is none", () => {
    expect(compBuild(bio())).toEqual({ height: 74, weight: 205, forty: null, sizeSource: null, weighIn: false, fortyFrom: null, heightText: "6'2\"" });
  });

  it("keeps a measured height's eighths and says where it was measured", () => {
    const m = compBuild(bio({ height: "6'0 3/8\"", weight: 203, size_source: "combine" }));
    expect(m.height).toBe(72.375);
    expect(m.weight).toBe(203);
    expect(m.sizeSource).toBe("combine");
    expect(m.weighIn).toBe(false);
  });

  it("takes the weigh-in saved with his 40 over a listed weight, but never over a measured size", () => {
    const listed = compBuild(bio({ weight: 209, forty_time: 4.34, forty_source: "combine", forty_weight: 204 }));
    expect(listed).toMatchObject({ weight: 204, weighIn: true, forty: 4.34, fortyFrom: "combine" });
    const measured = compBuild(bio({ weight: 206, size_source: "senior_bowl", forty_time: 4.4, forty_source: "combine", forty_weight: 204 }));
    expect(measured).toMatchObject({ weight: 206, weighIn: false });
  });

  it("puts a pro-day 40 on the combine's scale, and falls back to a projected one", () => {
    expect(compBuild(bio({ forty_time: 4.45, forty_source: "pro_day" }))).toMatchObject({ forty: 4.5, fortyFrom: "pro_day" });
    expect(compBuild(bio({ forty_projected: 4.52 }))).toMatchObject({ forty: 4.52, fortyFrom: "projected" });
    // A timed 40 wins over a projection still on file.
    expect(compBuild(bio({ forty_time: 4.41, forty_source: "combine", forty_projected: 4.5 }))).toMatchObject({ forty: 4.41, fortyFrom: "combine" });
  });

  it("reads numeric columns that arrive as strings, and nothing from a blank bio", () => {
    const s = compBuild({ height: "6-1", weight: "198" as unknown as number, forty_time: "4.44" as unknown as number, forty_source: "combine" });
    expect(s).toMatchObject({ height: 73, weight: 198, forty: 4.44 });
    expect(compBuild({ height: "", weight: null })).toMatchObject({ height: null, weight: null, forty: null });
    expect(compBuilds([{ id: "a", ...bio() }]).get("a")?.weight).toBe(205);
  });
});

describe("a position's build numbers", () => {
  const pool = Array.from({ length: 12 }, (_, i) => b(70 + (i % 6), 180 + 5 * i, i < 10 ? 4.4 + 0.01 * i : null));

  it("scales each reading by the pool's usual squared gap (twice the variance)", () => {
    const m = buildModel(pool)!;
    const heights = pool.map((p) => p.height!);
    const mean = heights.reduce((s, x) => s + x, 0) / heights.length;
    const variance = heights.reduce((s, x) => s + (x - mean) ** 2, 0) / (heights.length - 1);
    expect(m.scale.height).toBeCloseTo(2 * variance, 10);
    expect(m.scale.weight).toBeGreaterThan(0);
    expect(m.scale.forty).toBeGreaterThan(0);
    expect(m.typical).toBeGreaterThan(0);
    expect(m.have).toMatchObject({ pool: 12, height: 12, weight: 12, forty: 10, timed: 10, projected: 0, measured: 0 });
  });

  it("doesn't read a reading too few of the pool have, and has nothing to say with none", () => {
    const few = pool.map((p, i) => (i < BUILD_MIN_READ - 1 ? p : { ...p, forty: null, fortyFrom: null }));
    const m = buildModel(few)!;
    expect(m.scale.forty).toBe(0);
    expect(buildDistance(m.scale, few[0], few[1])!.read).toEqual(["height", "weight"]);
    expect(buildModel(pool.slice(0, BUILD_MIN_READ - 1))).toBeNull();
    expect(buildModel(Array.from({ length: 12 }, () => b(null, null)))).toBeNull();
  });

  it("counts how the pool's builds stand", () => {
    const mixed = pool.map((p, i): CompBuild => ({ ...p, sizeSource: i < 3 ? "combine" : null, fortyFrom: p.forty == null ? null : i < 4 ? "projected" : "combine" }));
    expect(buildModel(mixed)!.have).toMatchObject({ measured: 3, projected: 4, timed: 6 });
  });
});

describe("two builds' distance", () => {
  const scale = { height: 10, weight: 400, forty: 0.01 };

  it("is 0 for the same build and grows with the square of the gap", () => {
    const me = b(74, 205, 4.45);
    expect(buildDistance(scale, me, me)).toEqual({ distance: 0, read: ["height", "weight", "forty"] });
    const near = buildDistance(scale, me, b(73, 200, 4.47))!.distance;
    const far = buildDistance(scale, me, b(68, 170, 4.35))!.distance;
    expect(near).toBeGreaterThan(0);
    // A 6'2" 205 receiver against a 5'8" 170 one: many times a near pair's distance.
    expect(far).toBeGreaterThan(5 * near);
  });

  it("compares a pair on what both have, and not at all with nothing in common", () => {
    const d = buildDistance(scale, b(74, 205, 4.45), b(72, 205))!;
    expect(d.read).toEqual(["height", "weight"]);
    expect(d.distance).toBeCloseTo(Math.sqrt((4 / 10 + 0) / 2), 10);
    expect(buildDistance(scale, b(74, null), b(null, 200))).toBeNull();
    expect(buildDistance({ height: 0, weight: 0, forty: 0.01 }, b(74, 205), b(70, 190))).toBeNull();
  });

  it("counts a projected 40 less than a timed one", () => {
    const me = b(74, 205, 4.4), timed = b(74, 205, 4.6), projected = b(74, 205, 4.6, "projected");
    const full = buildDistance(scale, me, timed)!.distance, part = buildDistance(scale, me, projected)!.distance;
    expect(full).toBeCloseTo(Math.sqrt((0.04 / 0.01) / 3), 10);
    expect(part).toBeCloseTo(Math.sqrt((FORTY_PROJECTED_WEIGHT * 0.04 / 0.01) / (2 + FORTY_PROJECTED_WEIGHT)), 10);
    expect(part).toBeLessThan(full);
  });
});

describe("a build in words", () => {
  it("says the size, where it is from, and the 40", () => {
    expect(buildText(compBuild(bio()))).toBe("6'2\" 205 (listed) · no 40 yet");
    expect(buildText(compBuild(bio({ height: "6'0 3/8\"", weight: 203, size_source: "combine", forty_time: 4.42, forty_source: "combine" })))).toBe("6'0 3/8\" 203 (combine) · 40 4.42 (combine)");
    expect(buildText(compBuild(bio({ size_source: "pro_day", forty_time: 4.45, forty_source: "pro_day" })))).toBe("6'2\" 205 (pro day) · 40 4.50 (pro day, on the combine's scale)");
    expect(buildText(compBuild(bio({ forty_projected: 4.5 })))).toBe("6'2\" 205 (listed) · 40 ~4.50 (projected)");
    expect(buildSizeText(compBuild(bio({ weight: 209, forty_time: 4.34, forty_weight: 204 })))).toBe("6'2\" 204 (listed height, weigh-in weight)");
    expect(buildText(compBuild({ height: "", weight: null }))).toBe("no size on file · no 40 yet");
    expect(buildFortyText(compBuild(bio()))).toBeNull();
  });
});
