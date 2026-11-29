// ============================================================
// Ridge regression for the projection model's links (team layer, stage 4;
// player layer, stage 5). Small, readable, pure TypeScript: features are
// standardized on the training rows, the intercept isn't penalized, and the
// fit is a dense solve of (ZᵀWZ + λI) β = ZᵀWy, a few dozen features at most.
// Coefficients come back on the standardized scale ("one standard deviation
// of this feature moves the target by β"), which is what the rules popout
// shows, plus the means and spreads needed to predict.
//
// makeDesign builds the standardized rows and ZᵀWZ once; fitDesign then
// fits any target and any λ on it cheaply (a grid search reuses one design).
// ============================================================

export interface LinearModel {
  features: string[];
  /** Training mean and standard deviation of each feature (sd 0 → the feature is ignored). */
  means: number[];
  sds: number[];
  /** Effect of one standard deviation of each feature. */
  beta: number[];
  /** Prediction at the training mean of every feature. */
  intercept: number;
  lambda: number;
  /** Training rows. */
  n: number;
}

/** Solves A x = b for a symmetric positive-definite A (Cholesky). Null when it isn't. */
export function solveSpd(A: readonly (readonly number[])[], b: readonly number[]): number[] | null {
  const n = b.length;
  const L: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = A[i][j];
      for (let k = 0; k < j; k++) sum -= L[i][k] * L[j][k];
      if (i === j) {
        if (!(sum > 1e-12)) return null;
        L[i][i] = Math.sqrt(sum);
      } else L[i][j] = sum / L[j][j];
    }
  }
  const y = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    let sum = b[i];
    for (let k = 0; k < i; k++) sum -= L[i][k] * y[k];
    y[i] = sum / L[i][i];
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = y[i];
    for (let k = i + 1; k < n; k++) sum -= L[k][i] * x[k];
    x[i] = sum / L[i][i];
  }
  return x;
}

/** Training rows standardized once, with ZᵀWZ, ready for fitDesign. */
export interface Design {
  features: string[];
  means: number[];
  sds: number[];
  /** Features with spread (the rest get β 0). */
  active: number[];
  /** Standardized active columns, row by row. */
  z: Float64Array[];
  w: number[];
  W: number;
  gram: number[][];
}

export function makeDesign(features: readonly string[], X: readonly (readonly number[])[], weights?: readonly number[]): Design {
  const p = features.length;
  const n = X.length;
  const w = weights ? [...weights] : new Array<number>(n).fill(1);
  const W = w.reduce((s, v) => s + v, 0) || 1;
  const means = new Array<number>(p).fill(0);
  for (let i = 0; i < n; i++) for (let j = 0; j < p; j++) means[j] += w[i] * X[i][j];
  for (let j = 0; j < p; j++) means[j] /= W;
  const sds = new Array<number>(p).fill(0);
  for (let i = 0; i < n; i++) for (let j = 0; j < p; j++) sds[j] += w[i] * (X[i][j] - means[j]) ** 2;
  for (let j = 0; j < p; j++) sds[j] = Math.sqrt(sds[j] / W);
  const active = [...Array(p).keys()].filter((j) => sds[j] > 1e-9);
  const q = active.length;
  const z = X.map((row) => {
    const out = new Float64Array(q);
    for (let a = 0; a < q; a++) out[a] = (row[active[a]] - means[active[a]]) / sds[active[a]];
    return out;
  });
  const gram: number[][] = Array.from({ length: q }, () => new Array<number>(q).fill(0));
  for (let i = 0; i < n; i++) {
    const zi = z[i];
    const wi = w[i];
    for (let a = 0; a < q; a++) {
      const v = wi * zi[a];
      const ga = gram[a];
      for (let c = 0; c <= a; c++) ga[c] += v * zi[c];
    }
  }
  for (let a = 0; a < q; a++) for (let c = 0; c < a; c++) gram[c][a] = gram[a][c];
  return { features: [...features], means, sds, active, z, w, W, gram };
}

/** Fits y (one value per design row) with ridge strength `lambda` (in rows' worth of weight). */
export function fitDesign(d: Design, y: readonly number[], lambda: number): LinearModel {
  const q = d.active.length;
  const ym = y.reduce((s, v, i) => s + d.w[i] * v, 0) / d.W;
  const b = new Array<number>(q).fill(0);
  for (let i = 0; i < y.length; i++) {
    const r = d.w[i] * (y[i] - ym);
    const zi = d.z[i];
    for (let a = 0; a < q; a++) b[a] += zi[a] * r;
  }
  const A = d.gram.map((row, a) => row.map((v, c) => (a === c ? v + lambda : v)));
  const solved = q > 0 ? solveSpd(A, b) : [];
  if (!solved) throw new Error("ridge solve failed");
  const beta = new Array<number>(d.features.length).fill(0);
  d.active.forEach((j, a) => { beta[j] = solved[a]; });
  return { features: [...d.features], means: [...d.means], sds: [...d.sds], beta, intercept: ym, lambda, n: y.length };
}

/** Fits y ≈ intercept + Σ β·(x − mean)/sd with ridge strength `lambda`. */
export function fitRidge(
  features: readonly string[],
  X: readonly (readonly number[])[],
  y: readonly number[],
  lambda: number,
  weights?: readonly number[]
): LinearModel {
  return fitDesign(makeDesign(features, X, weights), y, lambda);
}

export function predictLinear(model: LinearModel, x: readonly number[]): number {
  let y = model.intercept;
  for (let j = 0; j < model.beta.length; j++) {
    if (model.sds[j] > 1e-9) y += model.beta[j] * (x[j] - model.means[j]) / model.sds[j];
  }
  return y;
}
