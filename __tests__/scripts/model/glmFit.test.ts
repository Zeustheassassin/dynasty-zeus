// Tests for the ridge fits with a log or a logit link (the rookie model's fitter, prediction model stage 16).

import { describe, it, expect } from "vitest";
import { predictLinear } from "@/lib/projections/linearModel";
import { fitGlmRidge } from "@/scripts/model/glmFit";

/** A small deterministic generator. */
function lcg(seed: number) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

describe("fitGlmRidge", () => {
  it("recovers a rate that multiplies with its inputs (log link)", () => {
    const rnd = lcg(7);
    const X: number[][] = [], y: number[] = [], w: number[] = [];
    for (let i = 0; i < 600; i++) {
      const a = rnd() * 4, b = rnd() < 0.5 ? 1 : 0;
      X.push([a, b]);
      // The rate itself (no noise): 6 × e^(−0.5 a) × 1.3 with b.
      y.push(6 * Math.exp(-0.5 * a + Math.log(1.3) * b));
      w.push(1 + Math.floor(rnd() * 16));
    }
    const fit = fitGlmRidge(["a", "b"], X, y, 0, "log", w);
    const at = (a: number, b: number) => Math.exp(predictLinear(fit, [a, b]));
    expect(at(0, 0)).toBeCloseTo(6, 3);
    expect(at(2, 0)).toBeCloseTo(6 * Math.exp(-1), 3);
    expect(at(2, 1) / at(2, 0)).toBeCloseTo(1.3, 3);
  });

  it("recovers a share (logit link) from fractional outcomes", () => {
    const rnd = lcg(11);
    const X: number[][] = [], y: number[] = [];
    for (let i = 0; i < 800; i++) {
      const a = rnd() * 6 - 3;
      X.push([a]);
      y.push(1 / (1 + Math.exp(-(0.4 + 0.9 * a))));
    }
    const fit = fitGlmRidge(["a"], X, y, 0, "logit");
    const at = (a: number) => 1 / (1 + Math.exp(-predictLinear(fit, [a])));
    expect(at(0)).toBeCloseTo(1 / (1 + Math.exp(-0.4)), 3);
    expect(at(2)).toBeCloseTo(1 / (1 + Math.exp(-2.2)), 3);
  });

  it("stays finite on a lopsided yes / no sample, and the ridge pulls the slope in", () => {
    const X: number[][] = [], y: number[] = [];
    // Perfectly separated: every low value a 0, every high one a 1.
    for (let i = 0; i < 40; i++) { X.push([i < 20 ? i / 20 : 2 + i / 20]); y.push(i < 20 ? 0 : 1); }
    const loose = fitGlmRidge(["a"], X, y, 1, "logit"), tight = fitGlmRidge(["a"], X, y, 50, "logit");
    for (const f of [loose, tight]) expect(Number.isFinite(f.intercept) && f.beta.every(Number.isFinite)).toBe(true);
    expect(Math.abs(tight.beta[0])).toBeLessThan(Math.abs(loose.beta[0]));
    expect(loose.beta[0]).toBeGreaterThan(0);
  });

  it("ignores a feature with no spread", () => {
    const fit = fitGlmRidge(["flat", "a"], [[1, 0], [1, 1], [1, 2], [1, 3]], [1, 2, 4, 8], 0, "log");
    expect(fit.beta[0]).toBe(0);
    expect(Math.exp(predictLinear(fit, [1, 4]))).toBeCloseTo(16, 2);
  });
});
