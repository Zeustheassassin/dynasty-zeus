import { describe, it, expect } from "vitest";
import { fitDesign, fitRidge, makeDesign, predictLinear, solveSpd } from "@/lib/projections/linearModel";

describe("solveSpd", () => {
  it("solves a symmetric positive-definite system and refuses a singular one", () => {
    expect(solveSpd([[4, 2], [2, 3]], [10, 8])!.map((v) => Math.round(v * 1e9) / 1e9)).toEqual([1.75, 1.5]);
    expect(solveSpd([[1, 1], [1, 1]], [1, 1])).toBeNull();
  });
});

describe("fitRidge", () => {
  // y = 3 + 2·x1 − x2, exactly.
  const X = [[0, 0], [1, 0], [0, 1], [2, 3], [5, 1], [3, 4]];
  const y = X.map(([a, b]) => 3 + 2 * a - b);

  it("recovers an exact line with a tiny ridge, coefficients per standard deviation", () => {
    const m = fitRidge(["x1", "x2"], X, y, 1e-9);
    expect(predictLinear(m, [10, -2])).toBeCloseTo(3 + 20 + 2, 6);
    expect(m.beta[0]).toBeCloseTo(2 * m.sds[0], 6);
    expect(m.beta[1]).toBeCloseTo(-1 * m.sds[1], 6);
    expect(m.intercept).toBeCloseTo(y.reduce((s, v) => s + v, 0) / y.length, 10);
  });

  it("a strong ridge pulls every effect toward 0 (the prediction toward the average)", () => {
    const weak = fitRidge(["x1", "x2"], X, y, 0.01);
    const strong = fitRidge(["x1", "x2"], X, y, 1e6);
    expect(Math.abs(strong.beta[0])).toBeLessThan(Math.abs(weak.beta[0]) / 100);
    expect(predictLinear(strong, [10, -2])).toBeCloseTo(strong.intercept, 1);
  });

  it("ignores a feature with no spread, and one design fits several targets", () => {
    const d = makeDesign(["x1", "flat"], X.map(([a]) => [a, 7]));
    expect(d.active).toEqual([0]);
    const m1 = fitDesign(d, X.map(([a]) => 2 * a), 1e-9);
    const m2 = fitDesign(d, X.map(([a]) => -a + 1), 1e-9);
    expect(m1.beta[1]).toBe(0);
    expect(predictLinear(m1, [4, 999])).toBeCloseTo(8, 6);
    expect(predictLinear(m2, [4, 999])).toBeCloseTo(-3, 6);
  });

  it("weights rows", () => {
    // Two rows disagree at x = 1; the heavy one wins.
    const m = fitRidge(["x"], [[0], [1], [1]], [0, 10, 0], 1e-9, [1, 9, 1]);
    expect(predictLinear(m, [1])).toBeCloseTo(9, 6);
  });
});
