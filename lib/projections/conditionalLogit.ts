// ============================================================
// Conditional logit: how a team's targets (or carries) split among the
// players who suit up (stage 5 of the 2026-11-29 prediction-model plan, the
// share regression). Each player gets a score = Σ coefficient × feature;
// his share = e^score ÷ the sum over his teammates' (a softmax inside each
// team-game, so a constant on everyone changes nothing).
// ============================================================
// Fit by maximum likelihood on real counts (his targets out of the team's,
// multinomial), with a small ridge toward `prior` (0 by default), by
// Newton's method with step halving. The log-likelihood is concave, so the
// answer doesn't depend on where it starts. Features stay on their own
// scale: a coefficient on log(his estimate) is the power the estimate is
// raised to, a group dummy is that group's log multiplier.
// ============================================================

import { solveSpd } from "./linearModel";

export interface LogitData {
  /** Feature rows (all the same length). */
  X: readonly (readonly number[])[];
  /** Real counts (his targets). */
  y: readonly number[];
  /** Row indexes per team-game. */
  groups: readonly (readonly number[])[];
}

export interface LogitFit {
  coef: number[];
  /** Log-likelihood at the answer (without the ridge). */
  logLik: number;
  iterations: number;
}

/** Each player's share of his team-game: e^score over the group's sum. */
export function softmaxShares(scores: readonly number[]): number[] {
  if (!scores.length) return [];
  const max = Math.max(...scores);
  const e = scores.map((s) => Math.exp(s - max));
  const total = e.reduce((a, b) => a + b, 0);
  return e.map((v) => v / total);
}

export const scoreOf = (coef: readonly number[], x: readonly number[]) => {
  let s = 0;
  for (let k = 0; k < coef.length; k++) s += coef[k] * x[k];
  return s;
};

function logLikelihood(d: LogitData, coef: readonly number[]): number {
  let ll = 0;
  for (const g of d.groups) {
    const scores = g.map((i) => scoreOf(coef, d.X[i]));
    const max = Math.max(...scores);
    let total = 0;
    for (const s of scores) total += Math.exp(s - max);
    const logTotal = max + Math.log(total);
    g.forEach((i, j) => { if (d.y[i] > 0) ll += d.y[i] * (scores[j] - logTotal); });
  }
  return ll;
}

/**
 * The coefficients that make the counts most likely, with a ridge (λ / 2) Σ (coef − prior)². λ > 0 keeps
 * the solve stable when features overlap (a player's route share × his targets per route ≈ his target share).
 */
export function fitConditionalLogit(d: LogitData, opts: { lambda?: number; prior?: readonly number[]; maxIter?: number; tol?: number; start?: readonly number[] } = {}): LogitFit {
  const F = d.X[0]?.length ?? 0;
  const lambda = opts.lambda ?? 1;
  const prior = opts.prior ?? new Array<number>(F).fill(0);
  const penalized = (c: readonly number[]) => logLikelihood(d, c) - (lambda / 2) * c.reduce((s, v, k) => s + (v - prior[k]) ** 2, 0);
  let coef = opts.start ? [...opts.start] : [...prior];
  let value = penalized(coef);
  let it = 0;
  for (; it < (opts.maxIter ?? 50); it++) {
    // Gradient and (negative) Hessian of the log-likelihood.
    const grad = new Array<number>(F).fill(0);
    const H: number[][] = Array.from({ length: F }, () => new Array<number>(F).fill(0));
    for (const g of d.groups) {
      let Y = 0;
      for (const i of g) Y += d.y[i];
      if (!(Y > 0)) continue;
      const p = softmaxShares(g.map((i) => scoreOf(coef, d.X[i])));
      const mean = new Array<number>(F).fill(0);
      g.forEach((i, j) => {
        const x = d.X[i];
        for (let k = 0; k < F; k++) {
          grad[k] += (d.y[i] - Y * p[j]) * x[k];
          mean[k] += p[j] * x[k];
        }
      });
      g.forEach((i, j) => {
        const x = d.X[i], w = Y * p[j];
        if (w === 0) return;
        for (let a = 0; a < F; a++) {
          const xa = w * x[a];
          if (xa === 0) continue;
          for (let b = 0; b <= a; b++) H[a][b] += xa * x[b];
        }
      });
      for (let a = 0; a < F; a++) {
        const ma = Y * mean[a];
        if (ma === 0) continue;
        for (let b = 0; b <= a; b++) H[a][b] -= ma * mean[b];
      }
    }
    for (let a = 0; a < F; a++) {
      grad[a] -= lambda * (coef[a] - prior[a]);
      H[a][a] += lambda;
      for (let b = 0; b < a; b++) H[b][a] = H[a][b];
    }
    const step = solveSpd(H, grad);
    if (!step) break;
    let t = 1, next = coef, nextValue = -Infinity;
    for (let half = 0; half < 30; half++, t /= 2) {
      next = coef.map((c, k) => c + t * step[k]);
      nextValue = penalized(next);
      if (nextValue >= value - 1e-12) break;
    }
    const gain = nextValue - value;
    coef = next;
    value = nextValue;
    if (Math.abs(gain) < (opts.tol ?? 1e-8) * Math.max(1, Math.abs(value))) {
      it++;
      break;
    }
  }
  return { coef, logLik: logLikelihood(d, coef), iterations: it };
}
