// ============================================================
// Offline: ridge regression with a log or a logit link (the rookie model's
// fits, stage 16). Iteratively reweighted least squares on standardized
// features; the intercept isn't penalized. The result has linearModel.ts's
// shape: predictLinear gives the linear predictor, and the caller applies
// the link (e^x for "log", 1 / (1 + e^−x) for "logit").
//   log    a count or a rate that can't go below zero (targets a game), where
//          a feature multiplies the line instead of adding to it
//   logit  a share between 0 and 1 (games of 17, a yes / no)
// ============================================================

import { solveSpd, type LinearModel } from "../../lib/projections/linearModel";

export type GlmLink = "log" | "logit";

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

/**
 * `y`: the rate (log link, ≥ 0) or the share (logit link, 0–1) per row; `weights`: the games or trials behind it.
 * `lambda`: ridge strength in rows' worth of weight, as fitRidge's.
 */
export function fitGlmRidge(
  features: readonly string[], X: readonly (readonly number[])[], y: readonly number[], lambda: number, link: GlmLink, weights?: readonly number[]
): LinearModel {
  const n = X.length, p = features.length;
  const w = weights ? [...weights] : new Array<number>(n).fill(1);
  const W = w.reduce((s, v) => s + v, 0) || 1;
  const means = new Array<number>(p).fill(0), sds = new Array<number>(p).fill(0);
  for (let i = 0; i < n; i++) for (let j = 0; j < p; j++) means[j] += w[i] * X[i][j];
  for (let j = 0; j < p; j++) means[j] /= W;
  for (let i = 0; i < n; i++) for (let j = 0; j < p; j++) sds[j] += w[i] * (X[i][j] - means[j]) ** 2;
  for (let j = 0; j < p; j++) sds[j] = Math.sqrt(sds[j] / W);
  const active = [...Array(p).keys()].filter((j) => sds[j] > 1e-9);
  const q = active.length;
  const Z = X.map((row) => active.map((j) => (row[j] - means[j]) / sds[j]));
  const ybar = y.reduce((s, v, i) => s + w[i] * v, 0) / W;
  const y0 = link === "log" ? Math.max(ybar, 1e-6) : clamp(ybar, 1e-4, 1 - 1e-4);
  let b0 = link === "log" ? Math.log(y0) : Math.log(y0 / (1 - y0));
  let beta = new Array<number>(q).fill(0);
  // The penalty in rows' worth of weight, on the working weights of the intercept-only fit (fixed, so every step
  // lowers one objective).
  const pen = lambda * (link === "log" ? y0 : y0 * (1 - y0));
  const etaOf = (i: number, c0: number, c: readonly number[]) => {
    let eta = c0;
    for (let k = 0; k < q; k++) eta += c[k] * Z[i][k];
    return clamp(eta, -20, 20);
  };
  /** The penalized negative log (quasi-)likelihood. */
  const objective = (c0: number, c: readonly number[]) => {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const eta = etaOf(i, c0, c);
      v += w[i] * (link === "log" ? Math.exp(eta) - y[i] * eta : Math.log1p(Math.exp(eta)) - y[i] * eta);
    }
    return v + (pen / 2) * c.reduce((t, x) => t + x * x, 0);
  };
  let current = objective(b0, beta);
  for (let iter = 0; iter < 100; iter++) {
    const A: number[][] = Array.from({ length: q + 1 }, () => new Array<number>(q + 1).fill(0));
    const rhs = new Array<number>(q + 1).fill(0);
    for (let i = 0; i < n; i++) {
      const eta = etaOf(i, b0, beta);
      let mu: number, dmu: number;
      if (link === "log") { mu = Math.exp(eta); dmu = mu; } else { mu = 1 / (1 + Math.exp(-eta)); dmu = Math.max(mu * (1 - mu), 1e-9); }
      const omega = w[i] * dmu;
      const z = eta + (y[i] - mu) / Math.max(dmu, 1e-9);
      const row = [1, ...Z[i]];
      for (let k = 0; k <= q; k++) {
        const v = omega * row[k];
        rhs[k] += v * z;
        for (let c = 0; c <= k; c++) A[k][c] += v * row[c];
      }
    }
    for (let k = 1; k <= q; k++) A[k][k] += pen;
    for (let k = 0; k <= q; k++) for (let c = 0; c < k; c++) A[c][k] = A[k][c];
    const solved = solveSpd(A, rhs);
    if (!solved) throw new Error("glm solve failed");
    // Step-halving: a full Newton step can overshoot on a small, lopsided sample.
    let step = 1, next0 = solved[0], next = solved.slice(1), value = objective(next0, next);
    while (value > current + 1e-12 && step > 1e-4) {
      step /= 2;
      next0 = b0 + step * (solved[0] - b0);
      next = beta.map((v, k) => v + step * (solved[k + 1] - v));
      value = objective(next0, next);
    }
    const delta = Math.abs(next0 - b0) + next.reduce((t, v, k) => t + Math.abs(v - beta[k]), 0);
    b0 = next0;
    beta = next;
    current = value;
    if (delta < 1e-8) break;
  }
  const full = new Array<number>(p).fill(0);
  active.forEach((j, a) => { full[j] = beta[a]; });
  return { features: [...features], means, sds, beta: full, intercept: b0, lambda, n };
}
