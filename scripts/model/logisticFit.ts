// ============================================================
// Offline: a ridge logistic regression on named sparse features (the
// availability fit, stage 9). Newton's method on the penalized log
// likelihood; the intercept isn't penalized. Small: ~40 features.
// ============================================================

export interface LogisticRow {
  /** Feature name → value (absent = 0). */
  x: Record<string, number>;
  y: 0 | 1;
  /** Row weight (default 1). */
  w?: number;
}

export interface LogisticFit {
  intercept: number;
  features: string[];
  coef: number[];
  iterations: number;
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
const softplus = (z: number) => Math.max(z, 0) + Math.log1p(Math.exp(-Math.abs(z)));

/** Solves A x = b (A symmetric positive definite, small) by Cholesky. */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const L = A.map(() => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = A[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      L[i][j] = i === j ? Math.sqrt(Math.max(s, 1e-12)) : s / L[j][j];
    }
  }
  const y = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= L[i][k] * y[k];
    y[i] = s / L[i][i];
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < n; k++) s -= L[k][i] * x[k];
    x[i] = s / L[i][i];
  }
  return x;
}

/** Features seen at least `minCount` times (weighted) in the rows, sorted. */
export function featureList(rows: readonly LogisticRow[], minCount = 20): string[] {
  const n = new Map<string, number>();
  for (const r of rows) for (const [k, v] of Object.entries(r.x)) if (v) n.set(k, (n.get(k) ?? 0) + (r.w ?? 1));
  return [...n].filter(([, c]) => c >= minCount).map(([k]) => k).sort();
}

export function fitLogistic(rows: readonly LogisticRow[], features: readonly string[], lambda = 1, maxIter = 50): LogisticFit {
  const p = features.length + 1; // [intercept, ...features]
  const index = new Map(features.map((f, k) => [f, k + 1]));
  const sparse = rows.map((r) => {
    const idx: number[] = [0], val: number[] = [1];
    for (const [k, v] of Object.entries(r.x)) {
      const i = index.get(k);
      if (i != null && v) { idx.push(i); val.push(v); }
    }
    return { idx, val, y: r.y, w: r.w ?? 1 };
  });
  const yBar = sparse.reduce((s, r) => s + r.w * r.y, 0) / Math.max(1e-9, sparse.reduce((s, r) => s + r.w, 0));
  const beta = new Array<number>(p).fill(0);
  beta[0] = Math.log(Math.max(1e-6, yBar) / Math.max(1e-6, 1 - yBar));
  /** Penalized log likelihood at b. */
  const objective = (b: readonly number[]) => {
    let ll = 0;
    for (const r of sparse) {
      let z = 0;
      for (let a = 0; a < r.idx.length; a++) z += b[r.idx[a]] * r.val[a];
      // log σ(z) = −softplus(−z), log(1 − σ(z)) = −softplus(z), without overflow.
      ll -= r.w * softplus(r.y ? -z : z);
    }
    let pen = 0;
    for (let i = 1; i < p; i++) pen += b[i] * b[i];
    return ll - 0.5 * lambda * pen;
  };
  let current = objective(beta);
  let iterations = 0;
  for (; iterations < maxIter; iterations++) {
    const g = new Array<number>(p).fill(0);
    const H = Array.from({ length: p }, () => new Array<number>(p).fill(0));
    for (const r of sparse) {
      let z = 0;
      for (let a = 0; a < r.idx.length; a++) z += beta[r.idx[a]] * r.val[a];
      const mu = sigmoid(z);
      const res = r.w * (r.y - mu), wt = r.w * mu * (1 - mu);
      for (let a = 0; a < r.idx.length; a++) {
        g[r.idx[a]] += res * r.val[a];
        for (let b = 0; b <= a; b++) {
          const h = wt * r.val[a] * r.val[b];
          H[r.idx[a]][r.idx[b]] += h;
          if (r.idx[a] !== r.idx[b]) H[r.idx[b]][r.idx[a]] += h;
        }
      }
    }
    for (let i = 1; i < p; i++) { g[i] -= lambda * beta[i]; H[i][i] += lambda; }
    H[0][0] += 1e-9;
    const step = solve(H, g);
    // Step halving: never accept a step that lowers the penalized likelihood.
    let t = 1, next = beta.map((b, i) => b + step[i]), value = objective(next);
    while (!(value >= current - 1e-12) && t > 1e-6) {
      t /= 2;
      next = beta.map((b, i) => b + t * step[i]);
      value = objective(next);
    }
    let maxStep = 0;
    for (let i = 0; i < p; i++) { maxStep = Math.max(maxStep, Math.abs(next[i] - beta[i])); beta[i] = next[i]; }
    current = value;
    if (maxStep < 1e-7) break;
  }
  return { intercept: beta[0], features: [...features], coef: beta.slice(1), iterations };
}

export function predictLogistic(fit: Pick<LogisticFit, "intercept" | "features" | "coef">, x: Record<string, number>): number {
  let z = fit.intercept;
  fit.features.forEach((f, k) => { if (x[f]) z += fit.coef[k] * x[f]; });
  return sigmoid(z);
}

/** Mean log loss (probabilities clipped to [eps, 1 − eps]) and Brier score. */
export function probabilityScores(pairs: readonly { p: number; y: 0 | 1 }[], eps = 0.005): { n: number; logLoss: number; brier: number } {
  let ll = 0, br = 0;
  for (const { p, y } of pairs) {
    const q = Math.min(1 - eps, Math.max(eps, p));
    ll -= y ? Math.log(q) : Math.log(1 - q);
    br += (p - y) ** 2;
  }
  const n = pairs.length || 1;
  return { n: pairs.length, logLoss: ll / n, brier: br / n };
}
