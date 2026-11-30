// ============================================================
// Offline: the fit behind the per-game simulation (stage 10 of the
// 2026-11-29 prediction-model plan; lib/projections/gameSim.ts). Pure: the
// held-out projections of past games next to what happened in, the
// simulation's numbers out.
// ============================================================
// Everything is fitted on projection vs. real, so the spreads carry the
// projection's own misses, not just the game's luck:
//   yardShape   gamma shape per catch / carry by position: how far a
//               player's yards land from (his real touches × his projected
//               yards per touch × how his team's day went)
//   game numbers  per offense and game, real next to expected: the targets
//               and carries totals, the catch rate, yards per catch and per
//               carry (each as a ratio; its spread = the SD of the ratio's
//               log, except the catch rate's, which is what's left beyond
//               the binomial noise of the catches), and the passing and
//               rushing TD counts (Poisson on the projected total). Their
//               correlations, within an offense and against the opponent's,
//               are read straight off how the games came out (the TD counts'
//               corrected for being whole numbers). Each season's average
//               ratio is taken out first (a league-wide shift would read as
//               "everything moves together").
//   kappa       the Dirichlet concentration of the target and carry splits
//               (maximum likelihood: real counts given projected shares)
//   exit        the chance of a cut-short game by position, set so the real
//               bottom-5% games of each position's main volume stat (a QB's
//               attempts, an RB's carries, a WR's / TE's targets) happen 5%
//               of the time in the simulation (fitExit: by simulation)
//   tdPower     how far the TD hand-out leans to the player having the big
//               day (maximum likelihood on who really scored, given his real
//               yards ÷ his projected yards)
// ============================================================

import { FACTORS, TD_YARD_PAD, makeRng, normalCdf, poissonQuantile, simulateGame, type Factor, type RangesModel, type SimStat } from "../../lib/projections/gameSim";
import type { ModelPosition } from "../../lib/projections/playerLayer";

export interface FitPlayer {
  id: string;
  pos: ModelPosition;
  /** His projected line (Sleeper keys) and his real one. */
  proj: Readonly<Record<string, number>>;
  actual: Readonly<Record<string, number>>;
}

export interface FitTeamGame {
  gameId: string;
  season: number;
  week: number;
  team: string;
  players: FitPlayer[];
}

/** One game: one or both offenses. */
export interface FitGame {
  gameId: string;
  season: number;
  week: number;
  teams: FitTeamGame[];
}

const v = (s: Readonly<Record<string, number>>, k: string) => s[k] ?? 0;
const NF = FACTORS.length;

// ── Yards per touch ──────────────────────────────────────────

interface TouchKeys { n: string; yd: string }
const REC: TouchKeys = { n: "rec", yd: "rec_yd" };
const RUSH: TouchKeys = { n: "rush_att", yd: "rush_yd" };

/** A player's projected yards per touch (0 = none projected). */
const perTouch = (p: FitPlayer, k: TouchKeys) => (v(p.proj, k.n) > 0 ? v(p.proj, k.yd) / v(p.proj, k.n) : 0);

/**
 * Gamma shape per touch by position. A player's yards given his real touches = touches × projected yards per touch ×
 * the team's day (real ÷ expected over the team) + noise with variance touches × (yards per touch × day)² ÷ shape.
 */
export function fitYardShape(teams: readonly FitTeamGame[], k: TouchKeys, minPerTouch = 0.5): Partial<Record<ModelPosition, number>> {
  const num: Partial<Record<ModelPosition, number>> = {}, den: Partial<Record<ModelPosition, number>> = {};
  for (const t of teams) {
    const ps = t.players.filter((p) => v(p.actual, k.n) >= 1 && perTouch(p, k) > minPerTouch);
    if (ps.length < 2) continue;
    const exp = ps.map((p) => v(p.actual, k.n) * perTouch(p, k));
    const B = exp.reduce((s, x) => s + x, 0);
    const A = ps.reduce((s, p) => s + v(p.actual, k.yd), 0);
    if (!(B > 0) || !(A > 0)) continue;
    const day = A / B;
    ps.forEach((p, i) => {
      const e = v(p.actual, k.yd) - day * exp[i];
      const y = perTouch(p, k) * day;
      num[p.pos] = (num[p.pos] ?? 0) + e * e;
      den[p.pos] = (den[p.pos] ?? 0) + v(p.actual, k.n) * y * y * (1 - exp[i] / B);
    });
  }
  const out: Partial<Record<ModelPosition, number>> = {};
  for (const pos of Object.keys(num) as ModelPosition[]) {
    if (den[pos]! > 0 && num[pos]! > 0) out[pos] = Math.round((den[pos]! / num[pos]!) * 1000) / 1000;
  }
  return out;
}

// ── Team factors ─────────────────────────────────────────────

/** One offense's game on one factor: real total, expected total, and the variance counting noise alone would give. */
export interface FactorObs { A: number; B: number; noise: number }

export function factorObs(t: FitTeamGame, yardShape: RangesModel["yardShape"]): Record<Factor, FactorObs> {
  const sum = (f: (p: FitPlayer) => number) => t.players.reduce((s, p) => s + f(p), 0);
  const count = (key: string, skipQb = false): FactorObs => {
    const on = (p: FitPlayer) => !(skipQb && p.pos === "QB");
    const B = sum((p) => (on(p) ? Math.max(0, v(p.proj, key)) : 0));
    return { A: sum((p) => (on(p) ? v(p.actual, key) : 0)), B, noise: B };
  };
  const catchRate = (p: FitPlayer) => (v(p.proj, "rec_tgt") > 0 ? Math.min(1, v(p.proj, "rec") / v(p.proj, "rec_tgt")) : 0);
  const yards = (k: TouchKeys, shapes: Partial<Record<ModelPosition, number>>, minPerTouch: number): FactorObs => {
    const ps = t.players.filter((p) => perTouch(p, k) > minPerTouch);
    let A = 0, B = 0, noise = 0;
    for (const p of ps) {
      const n = v(p.actual, k.n), y = perTouch(p, k);
      A += v(p.actual, k.yd);
      B += n * y;
      noise += (n * y * y) / (shapes[p.pos] ?? shapes.WR ?? 1);
    }
    return { A, B, noise };
  };
  return {
    tgt: count("rec_tgt"),
    car: count("rush_att", true),
    catch: {
      A: sum((p) => (catchRate(p) > 0 ? v(p.actual, "rec") : 0)),
      B: sum((p) => v(p.actual, "rec_tgt") * catchRate(p)),
      noise: sum((p) => v(p.actual, "rec_tgt") * catchRate(p) * (1 - catchRate(p))),
    },
    ypr: yards(REC, yardShape.rec, 0),
    ypc: yards(RUSH, yardShape.rush, 0.5),
    ptd: count("rec_td"),
    rtd: count("rush_td"),
  };
}

export const SIGMA_MIN = 0.03;
export const CORR_MAX = 0.9;
const COUNT_FACTORS: readonly Factor[] = ["ptd", "rtd"];
const isCount = (f: Factor) => COUNT_FACTORS.includes(f);

export interface FactorFit {
  sigma: RangesModel["sigma"];
  own: number[][];
  cross: number[][];
  /** Each season's real ÷ expected per factor (taken out before the spreads). */
  seasonRatio: Record<string, Record<Factor, number>>;
}

/** How much a Poisson count drawn through a normal (poissonQuantile(mean, Φ(z))) correlates with that normal. */
export function countAttenuation(mean: number): number {
  let m1 = 0, m2 = 0, mz = 0, w = 0;
  for (let z = -6; z <= 6; z += 0.01) {
    const phi = Math.exp(-0.5 * z * z);
    const q = poissonQuantile(mean, normalCdf(z));
    w += phi; m1 += phi * q; m2 += phi * q * q; mz += phi * q * z;
  }
  const variance = m2 / w - (m1 / w) ** 2;
  return variance > 0 ? mz / w / Math.sqrt(variance) : 1;
}

export function fitFactors(games: readonly FitGame[], yardShape: RangesModel["yardShape"]): FactorFit {
  const obs = games.map((g) => ({ season: g.season, teams: g.teams.map((t) => factorObs(t, yardShape)) }));
  const seasonRatio: Record<string, Record<Factor, number>> = {};
  for (const season of new Set(obs.map((o) => o.season))) {
    const r = {} as Record<Factor, number>;
    for (const f of FACTORS) {
      let A = 0, B = 0;
      for (const o of obs) if (o.season === season) for (const t of o.teams) { A += t[f].A; B += t[f].B; }
      r[f] = B > 0 ? A / B : 1;
    }
    seasonRatio[String(season)] = r;
  }
  // Each team-game's score per factor: the log of real ÷ expected (ratios), or (real − expected) ÷ √expected (counts).
  // NaN = nothing to read (no expected amount).
  const rows = obs.map((o) => o.teams.map((t) => FACTORS.map((f) => {
    const E = seasonRatio[String(o.season)][f] * t[f].B;
    if (isCount(f)) return E > 0.05 ? (t[f].A - E) / Math.sqrt(E) : NaN;
    return E > 0 ? Math.log(Math.min(20, Math.max(0.05, t[f].A / E))) : NaN;
  })));
  const all = rows.flat();
  const stat = (q: number) => {
    const xs = all.map((r) => r[q]).filter((x) => Number.isFinite(x));
    const mean = xs.reduce((s, x) => s + x, 0) / (xs.length || 1);
    const sd = Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / (xs.length || 1));
    return { mean, sd: sd || 1 };
  };
  const stats = FACTORS.map((_, q) => stat(q));
  const z = (r: readonly number[], q: number) => (r[q] - stats[q].mean) / stats[q].sd;
  // The catch rate's spread beyond binomial noise.
  let num = 0, den = 0;
  for (const o of obs) for (const t of o.teams) {
    const m = seasonRatio[String(o.season)].catch;
    const E = m * t.catch.B;
    num += (t.catch.A - E) ** 2 - m * t.catch.noise;
    den += E * E;
  }
  const sd = (f: Factor) => Math.max(SIGMA_MIN, stats[FACTORS.indexOf(f)].sd);
  const sigma: RangesModel["sigma"] = {
    tgt: sd("tgt"), car: sd("car"), ypr: sd("ypr"), ypc: sd("ypc"),
    catch: Math.max(SIGMA_MIN, Math.sqrt(Math.log(1 + Math.max(0, den > 0 ? num / den : 0)))),
  };
  // Whole-number TD counts carry less of the normal behind them: their correlations are divided back up.
  const atten = FACTORS.map((f) => {
    if (!isCount(f)) return 1;
    let E = 0, n = 0;
    for (const o of obs) for (const t of o.teams) { E += seasonRatio[String(o.season)][f] * t[f].B; n++; }
    return countAttenuation(n > 0 ? E / n : 1);
  });
  const corr = (pairs: Iterable<readonly [number, number]>) => {
    let n = 0, sxy = 0, sx = 0, sy = 0, sxx = 0, syy = 0;
    for (const [x, y] of pairs) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      n++; sxy += x * y; sx += x; sy += y; sxx += x * x; syy += y * y;
    }
    const v = (n * sxx - sx * sx) * (n * syy - sy * sy);
    return n > 2 && v > 0 ? (n * sxy - sx * sy) / Math.sqrt(v) : 0;
  };
  const clamp = (r: number) => Math.max(-CORR_MAX, Math.min(CORR_MAX, r));
  const own = FACTORS.map(() => new Array<number>(NF).fill(0));
  const cross = FACTORS.map(() => new Array<number>(NF).fill(0));
  for (let a = 0; a < NF; a++) {
    for (let b = 0; b < NF; b++) {
      const ownPairs: [number, number][] = [], crossPairs: [number, number][] = [];
      for (const g of rows) {
        g.forEach((t, ti) => {
          ownPairs.push([z(t, a), z(t, b)]);
          if (g.length === 2) crossPairs.push([z(t, a), z(g[1 - ti], b)]);
        });
      }
      own[a][b] = a === b ? 1 : clamp(corr(ownPairs) / (atten[a] * atten[b]));
      cross[a][b] = clamp(corr(crossPairs) / (atten[a] * atten[b]));
    }
  }
  // The opponent block is symmetric by construction up to rounding (every pair is counted from both sides).
  for (let a = 0; a < NF; a++) for (let b = a + 1; b < NF; b++) cross[a][b] = cross[b][a] = (cross[a][b] + cross[b][a]) / 2;
  return { sigma, own, cross, seasonRatio };
}

// ── Matrix helpers ───────────────────────────────────────────

/** Eigen-decomposition of a symmetric matrix (cyclic Jacobi): values and vectors (columns). */
export function jacobiEigen(matrix: readonly (readonly number[])[]): { values: number[]; vectors: number[][] } {
  const n = matrix.length;
  const a = matrix.map((r) => [...r]);
  const vec: number[][] = a.map((_, i) => a.map((__, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += a[i][j] * a[i][j];
    if (off < 1e-18) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-15) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k][p], akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p][k], aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = vec[k][p], vkq = vec[k][q];
          vec[k][p] = c * vkp - s * vkq;
          vec[k][q] = s * vkp + c * vkq;
        }
      }
    }
  }
  return { values: a.map((r, i) => r[i]), vectors: vec };
}

/** The nearest usable correlation matrix: eigenvalues floored at `minEigen`, the diagonal back to 1. */
export function nearestCorrelation(matrix: readonly (readonly number[])[], minEigen = 0.02): number[][] {
  const n = matrix.length;
  const { values, vectors } = jacobiEigen(matrix);
  if (values.every((x) => x >= minEigen)) return matrix.map((r) => [...r]);
  const out = matrix.map(() => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    let s = 0;
    for (let k = 0; k < n; k++) s += vectors[i][k] * Math.max(minEigen, values[k]) * vectors[j][k];
    out[i][j] = s;
  }
  const d = out.map((r, i) => Math.sqrt(r[i]));
  return out.map((r, i) => r.map((x, j) => (i === j ? 1 : x / (d[i] * d[j]))));
}

/** Lower-triangular L with L·Lᵀ = the matrix (positive definite). */
export function cholesky(matrix: readonly (readonly number[])[]): number[][] {
  const n = matrix.length;
  const L = matrix.map(() => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = matrix[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      if (i === j) {
        if (!(s > 0)) throw new Error(`cholesky: not positive definite at ${i}`);
        L[i][i] = Math.sqrt(s);
      } else L[i][j] = s / L[j][j];
    }
  }
  return L;
}

/** [[own, cross], [cross, own]]. */
export const jointCorrelation = (own: readonly (readonly number[])[], cross: readonly (readonly number[])[]): number[][] => {
  const n = own.length;
  return Array.from({ length: 2 * n }, (_, i) => Array.from({ length: 2 * n }, (__, j) =>
    i < n === j < n ? own[i % n][j % n] : i < n ? cross[i][j - n] : cross[j][i - n]));
};

// ── Split concentration ──────────────────────────────────────

/** log Γ(x) (Lanczos). */
export function lgamma(x: number): number {
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lgamma(1 - x);
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  const y = x - 1;
  let a = c[0];
  const t = y + 7.5;
  for (let i = 1; i < 9; i++) a += c[i] / (y + i);
  return 0.5 * Math.log(2 * Math.PI) + (y + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Dirichlet-multinomial log-likelihood of each team's real counts given its projected shares and κ. */
export function splitLogLik(kappa: number, teams: readonly { shares: readonly number[]; counts: readonly number[] }[]): number {
  let ll = 0;
  for (const t of teams) {
    const N = t.counts.reduce((s, x) => s + x, 0);
    if (N <= 0) continue;
    ll += lgamma(kappa) - lgamma(kappa + N);
    t.shares.forEach((s, i) => {
      if (s > 0) ll += lgamma(kappa * s + t.counts[i]) - lgamma(kappa * s);
    });
  }
  return ll;
}

/** Each offense's projected shares and real counts of one stat (players projected none of it are left out). */
export function splitRows(teams: readonly FitTeamGame[], key: string, skipQb = false): { shares: number[]; counts: number[] }[] {
  const out: { shares: number[]; counts: number[] }[] = [];
  for (const t of teams) {
    const ps = t.players.filter((p) => v(p.proj, key) > 0 && !(skipQb && p.pos === "QB"));
    const total = ps.reduce((s, p) => s + v(p.proj, key), 0);
    if (ps.length < 2 || !(total > 0)) continue;
    out.push({ shares: ps.map((p) => v(p.proj, key) / total), counts: ps.map((p) => Math.max(0, Math.round(v(p.actual, key)))) });
  }
  return out;
}

/** Maximizes f over [lo, hi] (golden section). */
export function goldenMax(f: (x: number) => number, lo: number, hi: number, iters = 60): number {
  const phi = (Math.sqrt(5) - 1) / 2;
  let a = lo, b = hi, c = b - phi * (b - a), d = a + phi * (b - a), fc = f(c), fd = f(d);
  for (let i = 0; i < iters; i++) {
    if (fc > fd) { b = d; d = c; fd = fc; c = b - phi * (b - a); fc = f(c); }
    else { a = c; c = d; fc = fd; d = a + phi * (b - a); fd = f(d); }
  }
  return (a + b) / 2;
}

export function fitKappa(teams: readonly FitTeamGame[], key: string, skipQb = false): number {
  const rows = splitRows(teams, key, skipQb);
  const logK = goldenMax((x) => splitLogLik(Math.exp(x), rows), Math.log(2), Math.log(5000));
  return Math.round(Math.exp(logK) * 10) / 10;
}

/** Gamma shape of a QB's carry rate: real carries vary around the projection by its Poisson noise + rate² ÷ shape. */
export function fitQbCarryShape(teams: readonly FitTeamGame[], minProj = 1): number {
  let num = 0, den = 0;
  for (const t of teams) for (const p of t.players) {
    const mu = v(p.proj, "rush_att");
    if (p.pos !== "QB" || mu < minProj) continue;
    num += (v(p.actual, "rush_att") - mu) ** 2 - mu;
    den += mu * mu;
  }
  const inv = den > 0 ? num / den : 0;
  return inv > 0.01 ? Math.round((1 / inv) * 100) / 100 : 100;
}

// ── TD hand-out ──────────────────────────────────────────────

/** Log-likelihood of who scored, given each player's projected TDs and his real yards ÷ projected, at one power. */
export function tdLogLik(power: number, teams: readonly FitTeamGame[], k: { td: string; yd: string; n: string }): number {
  let ll = 0;
  for (const t of teams) {
    const ps = t.players.filter((p) => v(p.actual, k.n) >= 1 && v(p.proj, k.td) > 0);
    if (ps.length < 2) continue;
    const scored = ps.reduce((s, p) => s + v(p.actual, k.td), 0);
    if (scored <= 0) continue;
    const w = ps.map((p) => v(p.proj, k.td) * Math.pow(Math.max(1, v(p.actual, k.yd) + TD_YARD_PAD) / (Math.max(0, v(p.proj, k.yd)) + TD_YARD_PAD), power));
    const total = w.reduce((s, x) => s + x, 0);
    ps.forEach((p, i) => { if (v(p.actual, k.td) > 0) ll += v(p.actual, k.td) * Math.log(w[i] / total); });
  }
  return ll;
}

export function fitTdPower(teams: readonly FitTeamGame[], k: { td: string; yd: string; n: string }): number {
  let best = 0, bestLl = -Infinity;
  for (let p = 0; p <= 2.0001; p += 0.05) {
    const ll = tdLogLik(p, teams, k);
    if (ll > bestLl) { bestLl = ll; best = p; }
  }
  return Math.round(best * 100) / 100;
}

// ── The whole fit ────────────────────────────────────────────

const round4 = (x: number) => Math.round(x * 10000) / 10000;

export function fitRanges(games: readonly FitGame[], trainedOn: number[], builtAt = new Date().toISOString()): RangesModel & { seasonRatio: FactorFit["seasonRatio"] } {
  const teams = games.flatMap((g) => g.teams);
  const yardShape = { rec: fitYardShape(teams, REC, 0), rush: fitYardShape(teams, RUSH, 0.5) };
  const f = fitFactors(games, yardShape);
  const joint = nearestCorrelation(jointCorrelation(f.own, f.cross));
  const own = joint.slice(0, NF).map((r) => r.slice(0, NF).map(round4));
  const cross = joint.slice(0, NF).map((r) => r.slice(NF).map(round4));
  const chol = cholesky(nearestCorrelation(jointCorrelation(own, cross))).map((r) => r.map((x) => Math.round(x * 1e6) / 1e6));
  return {
    builtAt, trainedOn,
    sigma: Object.fromEntries(Object.entries(f.sigma).map(([k, x]) => [k, round4(x)])) as RangesModel["sigma"],
    own, cross, chol,
    kappa: { tgt: fitKappa(teams, "rec_tgt"), carry: fitKappa(teams, "rush_att", true) },
    yardShape,
    qbCarryShape: fitQbCarryShape(teams),
    exit: {},
    tdPower: {
      rec: fitTdPower(teams, { td: "rec_td", yd: "rec_yd", n: "rec" }),
      rush: fitTdPower(teams, { td: "rush_td", yd: "rush_yd", n: "rush_att" }),
    },
    seasonRatio: f.seasonRatio,
  };
}

/** fitRanges + the exit chances (by simulation: slower). */
export function fitRangesWithExit(games: readonly FitGame[], trainedOn: number[], sims = 300): ReturnType<typeof fitRanges> {
  const model = fitRanges(games, trainedOn);
  return { ...model, exit: fitExit(model, games, sims) };
}

// ── Early exits ──────────────────────────────────────────────

/** Each position's main volume stat and the least projection that counts (a regular's game, not a bit part). */
export const EXIT_STAT: Readonly<Record<ModelPosition, { stat: SimStat; min: number }>> = {
  QB: { stat: "pass_att", min: 15 }, RB: { stat: "rush_att", min: 6 }, WR: { stat: "rec_tgt", min: 3 }, TE: { stat: "rec_tgt", min: 2.5 },
};
export const EXIT_GRID = [0, 0.04, 0.08, 0.12, 0.16] as const;
export const EXIT_TAIL = 0.05;

/** Share of real main-stat values in the simulation's bottom 5%, by position, at one exit chance for everyone. */
export function lowTailShare(model: RangesModel, games: readonly FitGame[], exit: number, sims: number): Record<ModelPosition, number> {
  const rng = makeRng(4242);
  const hit: Record<ModelPosition, number> = { QB: 0, RB: 0, WR: 0, TE: 0 }, n: Record<ModelPosition, number> = { QB: 0, RB: 0, WR: 0, TE: 0 };
  const m = { ...model, exit: { QB: exit, RB: exit, WR: exit, TE: exit } };
  for (const g of games) {
    const draws = simulateGame(m, { gameId: g.gameId, teams: g.teams.map((t) => ({ team: t.team, players: t.players.map((p) => ({ id: p.id, pos: p.pos, stats: p.proj })) })) }, { sims, seed: 3 });
    const byKey = new Map(draws.map((d) => [`${d.team}|${d.id}`, d]));
    for (const t of g.teams) for (const p of t.players) {
      const { stat, min } = EXIT_STAT[p.pos];
      if (v(p.proj, stat) < min) continue;
      const d = byKey.get(`${t.team}|${p.id}`)!.draws[stat];
      const real = v(p.actual, stat);
      let below = 0, equal = 0;
      for (let i = 0; i < d.length; i++) { if (d[i] < real - 1e-6) below++; else if (d[i] <= real + 1e-6) equal++; }
      n[p.pos]++;
      if ((below + equal * rng.uniform()) / d.length < EXIT_TAIL) hit[p.pos]++;
    }
  }
  return { QB: hit.QB / (n.QB || 1), RB: hit.RB / (n.RB || 1), WR: hit.WR / (n.WR || 1), TE: hit.TE / (n.TE || 1) };
}

/** The exit chance at which the tail share crosses EXIT_TAIL (linear between grid points; 0 when it's already under). */
export function exitFromCurve(grid: readonly number[], shares: readonly number[]): number {
  if (shares[0] <= EXIT_TAIL) return 0;
  for (let i = 1; i < grid.length; i++) {
    if (shares[i] <= EXIT_TAIL) {
      const t = (shares[i - 1] - EXIT_TAIL) / (shares[i - 1] - shares[i] || 1);
      return Math.round((grid[i - 1] + t * (grid[i] - grid[i - 1])) * 1000) / 1000;
    }
  }
  return grid[grid.length - 1];
}

export function fitExit(model: RangesModel, games: readonly FitGame[], sims = 300): RangesModel["exit"] {
  const curves = EXIT_GRID.map((e) => lowTailShare(model, games, e, sims));
  const out: RangesModel["exit"] = {};
  for (const pos of ["QB", "RB", "WR", "TE"] as const) out[pos] = exitFromCurve(EXIT_GRID, curves.map((c) => c[pos]));
  return out;
}
