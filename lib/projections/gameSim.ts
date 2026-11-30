// ============================================================
// The per-game simulation (stage 10 of the 2026-11-29 prediction-model
// plan: ranges + correlation). Pure and seeded: the week's projected stat
// lines in (modelRun.ts rows, or any lines in Sleeper keys grouped by game),
// thousands of simulated games out, so every player gets a range around his
// projection and teammates / opponents move together the way they really do.
// ============================================================
// One simulated game, both offenses at once:
//   game numbers   seven per offense, drawn together from the fitted
//                  correlation of how real games came out next to their
//                  projections: the team's targets and carries (totals),
//                  catch rate, yards per catch and per carry (each × a
//                  multiplier that averages 1), passing and rushing TDs
//                  (counts). So a shootout lifts both pass games, a team
//                  that runs more throws less, and yards and TDs come on
//                  the same days.
//   who plays      each player by his chance to play (a starting QB and his
//                  backup: one or the other); the rest absorb his share
//   targets        the team's total split by each player's projected share,
//                  the shares jittered (Dirichlet, fitted concentration)
//   catches        binomial on his targets at his projected catch rate × the
//                  team's catch factor
//   yards          the team's yards (its catches × projected yards per catch
//                  × the game's multiplier) split by a gamma draw per player
//                  (fitted shape per position: a WR's catches vary more than
//                  an RB's)
//   TDs            the team's count, each one handed to a player by his
//                  projected TD share, tilted toward who is having the
//                  bigger day (fitted power on his yards ÷ his projected
//                  yards; no catch, no TD)
//   rushing        the same chain on carries (a QB's carries are his own
//                  Poisson: scrambles and keepers don't come out of the
//                  backs' share)
//   early exits    each player has a small fitted chance of a cut-short game
//                  (an injury, a benching: a random part of it played); his
//                  share goes to the teammates who stay
//   QBs            attempts from the team's targets, completions / yards /
//                  TDs = his receivers' (so a QB and his WR rise together),
//                  INTs a Poisson on his attempts
// Small things (2-pt tries, fumbles) follow his touches at their projected rate.
// After the draws each player's stats are scaled so their averages equal his
// projected line: the range sits around the projection, never off it.
//
// Scoring is done per draw with any league's rules (scoreDraws), so yardage
// bonuses (100 receiving yards, 300 passing…) are real: paid in the draws
// that reach them. bonusExpectations gives their chances as stat keys for
// the projected line. Long-play and TD-length bonuses are left out (the
// user's B2 / L2 call: nothing here draws single plays).
// ============================================================

import type { ModelPosition } from "./playerLayer";

// ── The model (scripts/model/fit-ranges.ts → models/ranges.json) ──

export const FACTORS = ["tgt", "car", "catch", "ypr", "ypc", "ptd", "rtd"] as const;
export type Factor = (typeof FACTORS)[number];
export const FACTOR_LABEL: Readonly<Record<Factor, string>> = {
  tgt: "Targets (pass volume)", car: "Carries (run volume)", catch: "Catch rate", ypr: "Yards per catch", ypc: "Yards per carry",
  ptd: "Passing TDs", rtd: "Rushing TDs",
};
const NF = FACTORS.length;

export interface RangesModel {
  builtAt: string;
  trainedOn: number[];
  /** Spread of each multiplier: the SD of its log (lognormal, mean 1). Targets, carries and yards per catch / carry:
   *  the game's real total next to the expected one; catch rate: beyond the binomial noise of the catches. The TD
   *  counts are Poisson on the projected team total (no spread of their own). */
  sigma: Record<Exclude<Factor, "ptd" | "rtd">, number>;
  /** Correlation of one offense's factors (FACTORS order, 7 × 7). */
  own: number[][];
  /** Correlation of an offense's factors (rows) with its opponent's (columns). */
  cross: number[][];
  /** Lower-triangular Cholesky factor of the 14 × 14 matrix [[own, cross], [cross, own]]. */
  chol: number[][];
  /** Dirichlet concentration of the target and carry splits (higher = shares closer to projected). */
  kappa: { tgt: number; carry: number };
  /** Gamma shape per catch / per carry, by position (higher = steadier yards per touch). */
  yardShape: { rec: Partial<Record<ModelPosition, number>>; rush: Partial<Record<ModelPosition, number>> };
  /** Gamma shape of a QB's carry rate around his projection (his carries are Poisson on that rate: scramble-heavy
   *  games give a longer right tail than a plain Poisson; missing = plain Poisson). */
  qbCarryShape?: number;
  /** Chance a player's game is cut short (he plays a random fraction of it), by position. */
  exit: Partial<Record<ModelPosition, number>>;
  /** TD hand-out: weight = projected TD share × ((his yards + TD_YARD_PAD) ÷ (projected + pad))^power. */
  tdPower: { rec: number; rush: number };
}

/** Yards added to both sides of the TD hand-out's ratio (keeps a 3-yard projection from swinging it). */
export const TD_YARD_PAD = 10;
/** A projected yards-per-carry under this is carried as is (a QB whose carries are mostly kneel-downs). */
const MIN_YPC = 0.5;
/** The most a stat's draws are scaled to land on the projected average. */
const RECENTER_MAX = 2;

// ── Random numbers (seeded, so a week's ranges are the same every time) ──

export interface Rng {
  uniform(): number;
  normal(): number;
  gamma(shape: number): number;
  poisson(mean: number): number;
  binomial(n: number, p: number): number;
}

export function makeRng(seed: number): Rng {
  let s = seed >>> 0;
  const uniform = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let spare = 0, hasSpare = false;
  const normal = () => {
    if (hasSpare) { hasSpare = false; return spare; }
    let u = 0, v = 0, r = 0;
    do {
      u = 2 * uniform() - 1;
      v = 2 * uniform() - 1;
      r = u * u + v * v;
    } while (r >= 1 || r === 0);
    const f = Math.sqrt((-2 * Math.log(r)) / r);
    spare = v * f;
    hasSpare = true;
    return u * f;
  };
  const gamma = (shape: number): number => {
    if (!(shape > 0)) return 0;
    if (shape < 1) return gamma(shape + 1) * Math.pow(uniform() || 1e-12, 1 / shape);
    const d = shape - 1 / 3, c = 1 / Math.sqrt(9 * d);
    for (;;) {
      const x = normal();
      const v0 = 1 + c * x;
      if (v0 <= 0) continue;
      const v = v0 * v0 * v0;
      const u = uniform();
      if (u < 1 - 0.0331 * x * x * x * x || Math.log(u || 1e-300) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
    }
  };
  const poisson = (mean: number): number => {
    if (!(mean > 0)) return 0;
    if (mean > 30) return Math.max(0, Math.round(mean + Math.sqrt(mean) * normal()));
    const limit = Math.exp(-mean);
    let k = 0, p = uniform();
    while (p > limit) { k++; p *= uniform(); }
    return k;
  };
  const binomial = (n: number, p: number): number => {
    if (n <= 0 || !(p > 0)) return 0;
    if (p >= 1) return n;
    if (p > 0.5) return n - binomial(n, 1 - p);
    if (n * p > 25) return Math.min(n, Math.max(0, Math.round(n * p + Math.sqrt(n * p * (1 - p)) * normal())));
    // Inversion: expected n·p + 1 steps.
    const r = p / (1 - p);
    let q = Math.pow(1 - p, n), u = uniform(), x = 0;
    while (u > q && x < n) {
      u -= q;
      x++;
      q *= ((n - x + 1) * r) / x;
    }
    return x;
  };
  return { uniform, normal, gamma, poisson, binomial };
}

/** A stable 32-bit hash of a string (a game's seed never depends on which other games are simulated with it). */
export function hashSeed(text: string, seed = 0): number {
  let h = (2166136261 ^ seed) >>> 0;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return h;
}

/** The standard normal's CDF (Abramowitz–Stegun 7.1.26, error under 1.5e-7). */
export function normalCdf(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/** The Poisson count at probability u (the smallest k whose CDF reaches u). */
export function poissonQuantile(mean: number, u: number): number {
  if (!(mean > 0)) return 0;
  let k = 0, p = Math.exp(-mean), cdf = p;
  while (u > cdf && k < 60) {
    k++;
    p *= mean / k;
    cdf += p;
  }
  return k;
}

// ── Inputs and draws ─────────────────────────────────────────

export interface SimPlayerInput {
  id: string;
  pos: ModelPosition;
  /** His projected line given he plays (Sleeper keys). */
  stats: Readonly<Record<string, number>>;
  /** His chance to play (1 when absent). */
  pPlay?: number;
}

export interface SimGameInput {
  gameId: string;
  /** One or both offenses. */
  teams: readonly { team: string; players: readonly SimPlayerInput[] }[];
}

/** The stats drawn per simulated game (everything else in a line is derived from these or enters at its average). */
export const SIM_STATS = ["rec_tgt", "rec", "rec_yd", "rec_td", "rush_att", "rush_yd", "rush_td", "pass_att", "pass_cmp", "pass_yd", "pass_td", "pass_int"] as const;
export type SimStat = (typeof SIM_STATS)[number];

export interface PlayerDraws {
  id: string;
  team: string;
  gameId: string;
  pos: ModelPosition;
  /** His projected line (the draws' averages over the games he plays equal it). */
  mean: Readonly<Record<string, number>>;
  /** 1 in the simulated games he plays. */
  played: Uint8Array;
  draws: Record<SimStat, Float32Array>;
}

const st = (s: Readonly<Record<string, number>>, k: string) => s[k] ?? 0;

interface TeamWork {
  team: string;
  players: readonly SimPlayerInput[];
  n: number;
  pPlay: number[];
  qbs: number[];
  qbExclusive: boolean;
  exit: number[];
  /** The part of his game he plays in the current simulated game (1, or less on an early exit). */
  frac: Float64Array;
  tgt: number[]; catchRate: number[]; ypr: number[]; recYd: number[]; recTd: number[]; recShape: number[];
  /** Carries in the team's split (0 for QBs, whose carries are their own). */
  carSplit: number[];
  car: number[]; ypc: number[]; rushYd: number[]; rushTd: number[]; rushShape: number[];
  att: number[]; int: number[];
  /** Expected team totals (each player's mean × his chance to play). */
  tgtTotal: number; carTotal: number; recTdTotal: number; rushTdTotal: number; attPerTgt: number;
  out: Record<SimStat, Float32Array>[];
  recTdOut: Float32Array[];
  rushTdOut: Float32Array[];
  played: Uint8Array[];
}

function teamWork(model: RangesModel, t: SimGameInput["teams"][number], sims: number): TeamWork {
  const players = t.players;
  const n = players.length;
  const pPlay = players.map((p) => Math.min(1, Math.max(0, p.pPlay ?? 1)));
  const qbs = players.map((p, i) => (p.pos === "QB" ? i : -1)).filter((i) => i >= 0);
  const qbSum = qbs.reduce((s, i) => s + pPlay[i], 0);
  const m = (k: string) => players.map((p) => Math.max(0, st(p.stats, k)));
  const tgt = m("rec_tgt"), rec = m("rec"), recYd = m("rec_yd"), car = m("rush_att"), att = m("pass_att");
  const rushYd = players.map((p) => st(p.stats, "rush_yd"));
  const exp = (v: number[]) => v.reduce((s, x, i) => s + x * pPlay[i], 0);
  const tgtTotal = exp(tgt), attTotal = exp(att);
  const carSplit = car.map((x, i) => (players[i].pos === "QB" ? 0 : x));
  const shapeOf = (table: Partial<Record<ModelPosition, number>>, pos: ModelPosition) => table[pos] ?? table.WR ?? table.RB ?? 1;
  const out = players.map(() => Object.fromEntries(SIM_STATS.map((k) => [k, new Float32Array(sims)])) as Record<SimStat, Float32Array>);
  return {
    team: t.team, players, n, pPlay, qbs, qbExclusive: qbs.length > 1 && qbSum <= 1.02,
    exit: players.map((p) => model.exit?.[p.pos] ?? 0), frac: new Float64Array(n), carSplit,
    tgt, catchRate: tgt.map((x, i) => (x > 0 ? Math.min(1, rec[i] / x) : 0)), ypr: rec.map((x, i) => (x > 0 ? recYd[i] / x : 0)), recYd, recTd: m("rec_td"),
    recShape: players.map((p) => shapeOf(model.yardShape.rec, p.pos)),
    car, ypc: car.map((x, i) => (x > 0 ? rushYd[i] / x : 0)), rushYd, rushTd: m("rush_td"), rushShape: players.map((p) => shapeOf(model.yardShape.rush, p.pos)),
    att, int: m("pass_int"),
    tgtTotal, carTotal: exp(carSplit), recTdTotal: exp(m("rec_td")), rushTdTotal: exp(m("rush_td")), attPerTgt: tgtTotal > 0 ? attTotal / tgtTotal : 0,
    out, recTdOut: out.map((o) => o.rec_td), rushTdOut: out.map((o) => o.rush_td),
    played: players.map(() => new Uint8Array(sims)),
  };
}

/** Hands `count` TDs to players by weight (0 weights get none). */
function handOut(rng: Rng, count: number, weights: Float64Array, n: number, into: Float32Array[], sim: number) {
  if (count <= 0) return;
  let total = 0;
  for (let i = 0; i < n; i++) total += weights[i];
  if (!(total > 0)) return;
  for (let c = 0; c < count; c++) {
    let u = rng.uniform() * total, i = 0;
    for (; i < n - 1; i++) {
      u -= weights[i];
      if (u < 0) break;
    }
    while (i > 0 && weights[i] <= 0) i--;
    into[i][sim] += 1;
  }
}

/** Splits a team total among the players who play: Dirichlet shares around the projected ones, then a multinomial. */
function splitTotal(rng: Rng, total: number, mean: readonly number[], plays: Uint8Array, frac: Float64Array, kappa: number, n: number, g: Float64Array, counts: Float64Array) {
  let base = 0;
  for (let i = 0; i < n; i++) {
    counts[i] = 0;
    if (plays[i]) base += mean[i] * frac[i];
  }
  if (!(base > 0) || total <= 0) return;
  let gs = 0;
  for (let i = 0; i < n; i++) {
    g[i] = plays[i] && mean[i] > 0 ? rng.gamma((kappa * mean[i] * frac[i]) / base) : 0;
    gs += g[i];
  }
  if (!(gs > 0)) return;
  let left = total;
  for (let i = 0; i < n && left > 0; i++) {
    if (!(g[i] > 0)) continue;
    const x = gs - g[i] <= 1e-12 * gs ? left : rng.binomial(left, g[i] / gs);
    counts[i] = x;
    left -= x;
    gs -= g[i];
  }
}

/** z: the game's correlated standard normals; this offense's seven start at `off` (FACTORS order). */
function simulateTeam(model: RangesModel, w: TeamWork, z: Float64Array, off: number, rng: Rng, sim: number, plays: Uint8Array, wt: Float64Array, g: Float64Array, counts: Float64Array) {
  const { n } = w;
  // Who plays.
  for (let i = 0; i < n; i++) plays[i] = w.pPlay[i] >= 1 ? 1 : 0;
  if (w.qbExclusive) {
    let u = rng.uniform();
    for (const i of w.qbs) {
      plays[i] = 0;
      if (u >= 0 && u < w.pPlay[i]) plays[i] = 1;
      u -= w.pPlay[i];
      if (plays[i]) u = -1;
    }
  }
  for (let i = 0; i < n; i++) {
    if (w.pPlay[i] < 1 && !(w.qbExclusive && w.players[i].pos === "QB")) plays[i] = rng.uniform() < w.pPlay[i] ? 1 : 0;
    w.played[i][sim] = plays[i];
    w.frac[i] = plays[i] && w.exit[i] > 0 && rng.uniform() < w.exit[i] ? Math.max(0.02, rng.uniform()) : 1;
  }
  const frac = w.frac;
  const S = model.sigma;
  const mult = (s: number, zq: number) => Math.exp(s * zq - (s * s) / 2);
  const mCatch = mult(S.catch, z[off + 2]), mYpr = mult(S.ypr, z[off + 3]), mYpc = mult(S.ypc, z[off + 4]);

  // Targets → catches → yards.
  splitTotal(rng, Math.round(w.tgtTotal * mult(S.tgt, z[off])), w.tgt, plays, frac, model.kappa.tgt, n, g, counts);
  let recSum = 0, tgtSum = 0, expYd = 0, rawSum = 0;
  for (let i = 0; i < n; i++) {
    wt[i] = 0;
    g[i] = 0;
    const tgt = counts[i];
    if (tgt === 0) continue;
    const rec = rng.binomial(tgt, Math.min(1, w.catchRate[i] * mCatch));
    const o = w.out[i];
    o.rec_tgt[sim] = tgt;
    o.rec[sim] = rec;
    tgtSum += tgt;
    recSum += rec;
    if (rec > 0 && w.ypr[i] > 0) {
      g[i] = (rng.gamma(w.recShape[i] * rec) * w.ypr[i]) / w.recShape[i];
      rawSum += g[i];
      expYd += rec * w.ypr[i];
    }
  }
  const ydScale = rawSum > 0 ? (expYd * mYpr) / rawSum : 0;
  let recYdSum = 0;
  for (let i = 0; i < n; i++) {
    if (!(g[i] > 0)) continue;
    const yd = g[i] * ydScale;
    w.out[i].rec_yd[sim] = yd;
    recYdSum += yd;
    if (w.recTd[i] > 0) wt[i] = model.tdPower.rec === 0 ? w.recTd[i] : w.recTd[i] * Math.pow((yd + TD_YARD_PAD) / (w.recYd[i] + TD_YARD_PAD), model.tdPower.rec);
  }
  const recTdOut = w.recTdOut;
  handOut(rng, poissonQuantile(w.recTdTotal, normalCdf(z[off + 5])), wt, n, recTdOut, sim);
  let tdSum = 0;
  for (let i = 0; i < n; i++) tdSum += recTdOut[i][sim];

  // QBs: the receivers' numbers, split by projected attempts among the QBs who play.
  let qbBase = 0;
  for (const i of w.qbs) if (plays[i]) qbBase += w.att[i];
  if (qbBase > 0) {
    const attempts = tgtSum * w.attPerTgt;
    for (const i of w.qbs) {
      if (!plays[i] || !(w.att[i] > 0)) continue;
      const share = (w.att[i] / qbBase) * frac[i];
      const o = w.out[i];
      o.pass_att[sim] = attempts * share;
      o.pass_cmp[sim] = recSum * share;
      o.pass_yd[sim] = recYdSum * share;
      o.pass_td[sim] = tdSum * share;
      o.pass_int[sim] = rng.poisson((w.int[i] * attempts * share) / w.att[i]);
    }
  }

  // Carries → yards → TDs.
  splitTotal(rng, Math.round(w.carTotal * mult(S.car, z[off + 1])), w.carSplit, plays, frac, model.kappa.carry, n, g, counts);
  const qa = model.qbCarryShape ?? 0;
  for (const i of w.qbs) if (plays[i] && w.car[i] > 0) counts[i] = rng.poisson(w.car[i] * frac[i] * (qa > 0 ? rng.gamma(qa) / qa : 1));
  expYd = 0;
  rawSum = 0;
  for (let i = 0; i < n; i++) {
    wt[i] = 0;
    g[i] = 0;
    const car = counts[i];
    if (car === 0) continue;
    const o = w.out[i];
    o.rush_att[sim] = car;
    if (w.ypc[i] > MIN_YPC) {
      g[i] = (rng.gamma(w.rushShape[i] * car) * w.ypc[i]) / w.rushShape[i];
      rawSum += g[i];
      expYd += car * w.ypc[i];
    } else {
      o.rush_yd[sim] = car * w.ypc[i];
      if (w.rushTd[i] > 0) wt[i] = w.rushTd[i];
    }
  }
  const rushScale = rawSum > 0 ? (expYd * mYpc) / rawSum : 0;
  for (let i = 0; i < n; i++) {
    if (!(g[i] > 0)) continue;
    const yd = g[i] * rushScale;
    w.out[i].rush_yd[sim] = yd;
    if (w.rushTd[i] > 0) wt[i] = model.tdPower.rush === 0 ? w.rushTd[i] : w.rushTd[i] * Math.pow((yd + TD_YARD_PAD) / (Math.max(0, w.rushYd[i]) + TD_YARD_PAD), model.tdPower.rush);
  }
  handOut(rng, poissonQuantile(w.rushTdTotal, normalCdf(z[off + 6])), wt, n, w.rushTdOut, sim);
}

/** Scales each stat's draws so its average over the games he plays equals his projected line. */
function recenter(w: TeamWork, sims: number) {
  for (let i = 0; i < w.n; i++) {
    const played = w.played[i];
    let games = 0;
    for (let s = 0; s < sims; s++) games += played[s];
    if (games === 0) continue;
    for (const k of SIM_STATS) {
      const target = st(w.players[i].stats, k);
      const d = w.out[i][k];
      let sum = 0;
      for (let s = 0; s < sims; s++) sum += d[s];
      const avg = sum / games;
      if (!(avg > 0) || !(target > 0)) continue;
      const scale = Math.min(RECENTER_MAX, Math.max(1 / RECENTER_MAX, target / avg));
      if (Math.abs(scale - 1) < 1e-6) continue;
      for (let s = 0; s < sims; s++) d[s] *= scale;
    }
  }
}

export interface SimOptions {
  /** Simulated games (2,000 puts a 20th / 80th percentile within about a point of percentile). */
  sims: number;
  /** Mixed with the game id: the same seed gives the same draws. */
  seed?: number;
}

export const DEFAULT_SIMS = 2000;

/** Simulates one game: every listed player's draws (aligned by simulated game across both teams). */
export function simulateGame(model: RangesModel, game: SimGameInput, opts: SimOptions): PlayerDraws[] {
  const sims = Math.max(1, Math.floor(opts.sims));
  const rng = makeRng(hashSeed(game.gameId, opts.seed ?? 0));
  const teams = game.teams.slice(0, 2).map((t) => teamWork(model, t, sims));
  const dim = teams.length * NF;
  const z = new Float64Array(dim), nrm = new Float64Array(dim);
  const maxN = Math.max(1, ...teams.map((t) => t.n));
  const plays = new Uint8Array(maxN), wt = new Float64Array(maxN), g = new Float64Array(maxN), counts = new Float64Array(maxN);
  for (let sim = 0; sim < sims; sim++) {
    for (let j = 0; j < dim; j++) nrm[j] = rng.normal();
    for (let j = 0; j < dim; j++) {
      let v = 0;
      const row = model.chol[j];
      for (let k = 0; k <= j; k++) v += row[k] * nrm[k];
      z[j] = v;
    }
    for (let ti = 0; ti < teams.length; ti++) simulateTeam(model, teams[ti], z, ti * NF, rng, sim, plays, wt, g, counts);
  }
  const out: PlayerDraws[] = [];
  for (const t of teams) {
    recenter(t, sims);
    t.players.forEach((p, i) => out.push({ id: p.id, team: t.team, gameId: game.gameId, pos: p.pos, mean: p.stats, played: t.played[i], draws: t.out[i] }));
  }
  return out;
}

// ── Scoring the draws ────────────────────────────────────────

/** Yardage / volume bonuses paid in the draws that reach them (Sleeper's scoring keys). */
export const THRESHOLD_BONUSES: Readonly<Record<string, { stats: readonly SimStat[]; min: number }>> = {
  bonus_pass_yd_300: { stats: ["pass_yd"], min: 300 },
  bonus_pass_yd_400: { stats: ["pass_yd"], min: 400 },
  bonus_pass_cmp_25: { stats: ["pass_cmp"], min: 25 },
  bonus_rush_yd_100: { stats: ["rush_yd"], min: 100 },
  bonus_rush_yd_200: { stats: ["rush_yd"], min: 200 },
  bonus_rush_att_20: { stats: ["rush_att"], min: 20 },
  bonus_rec_yd_100: { stats: ["rec_yd"], min: 100 },
  bonus_rec_yd_200: { stats: ["rec_yd"], min: 200 },
  bonus_rush_rec_yd_100: { stats: ["rush_yd", "rec_yd"], min: 100 },
  bonus_rush_rec_yd_200: { stats: ["rush_yd", "rec_yd"], min: 200 },
};

/** Stats that follow a drawn one in proportion (his projected ratio): first downs, sacks. */
const FOLLOWERS: readonly { key: string; of: SimStat }[] = [
  { key: "rec_fd", of: "rec" }, { key: "rush_fd", of: "rush_att" }, { key: "pass_fd", of: "pass_cmp" }, { key: "pass_sack", of: "pass_att" },
];
const DRAWN = new Set<string>([...SIM_STATS, ...FOLLOWERS.map((x) => x.key), "pass_inc", ...Object.keys(THRESHOLD_BONUSES)]);
const POSITION_REC_BONUS: Readonly<Record<string, string>> = { TE: "bonus_rec_te", RB: "bonus_rec_rb", WR: "bonus_rec_wr" };

/** His points in every simulated game with one league's scoring (0 where he doesn't play). */
export function scoreDraws(d: PlayerDraws, scoring: Readonly<Record<string, number>>): Float32Array {
  const sims = d.played.length;
  const out = new Float32Array(sims);
  const sc = (k: string) => scoring[k] || 0;
  // Per drawn stat: its own weight + the weights of what follows it.
  const weight = Object.fromEntries(SIM_STATS.map((k) => [k, sc(k)])) as Record<SimStat, number>;
  weight.rec += sc(POSITION_REC_BONUS[d.pos] ?? "");
  for (const { key, of } of FOLLOWERS) {
    const base = st(d.mean, of);
    if (sc(key) && base > 0) weight[of] += (sc(key) * st(d.mean, key)) / base;
  }
  weight.pass_att += sc("pass_inc");
  weight.pass_cmp -= sc("pass_inc");
  // Everything else in his line (2-pt tries, fumbles) follows his main touch stat, so a game without a touch scores 0.
  const main = (["pass_att", "rush_att", "rec"] as const).reduce((a, b) => (st(d.mean, b) > st(d.mean, a) ? b : a));
  let constant = 0;
  for (const [k, v] of Object.entries(d.mean)) {
    if (DRAWN.has(k) || !sc(k)) continue;
    if (st(d.mean, main) > 0) weight[main] += (sc(k) * v) / st(d.mean, main);
    else constant += sc(k) * v;
  }
  const used = SIM_STATS.filter((k) => weight[k] !== 0);
  const bonuses = Object.entries(THRESHOLD_BONUSES).filter(([k]) => sc(k)).map(([k, b]) => ({ pts: sc(k), ...b }));
  for (let s = 0; s < sims; s++) {
    if (!d.played[s]) continue;
    let v = constant;
    for (const k of used) v += weight[k] * d.draws[k][s];
    for (const b of bonuses) {
      let x = 0;
      for (const k of b.stats) x += d.draws[k][s];
      if (x >= b.min) v += b.pts;
    }
    out[s] = v;
  }
  return out;
}

/** The chance of each threshold bonus given he plays, as stat keys (so any scoring with the bonus counts it). */
export function bonusExpectations(d: PlayerDraws): Record<string, number> {
  const sims = d.played.length;
  let games = 0;
  for (let s = 0; s < sims; s++) games += d.played[s];
  const out: Record<string, number> = {};
  if (games === 0) return out;
  for (const [key, b] of Object.entries(THRESHOLD_BONUSES)) {
    if (b.stats.reduce((sum, k) => sum + st(d.mean, k), 0) < b.min * 0.2) continue;
    let hits = 0;
    for (let s = 0; s < sims; s++) {
      if (!d.played[s]) continue;
      let x = 0;
      for (const k of b.stats) x += d.draws[k][s];
      if (x >= b.min) hits++;
    }
    const p = Math.round((hits / games) * 1000) / 1000;
    if (p > 0) out[key] = p;
  }
  return out;
}

// ── Ranges ───────────────────────────────────────────────────

/** A spike week: this many times his projection or more… */
export const SPIKE_RATIO = 1.5;
/** …and never under this many points (a 2-point projection that scores 8 isn't a spike). */
export const SPIKE_MIN_POINTS = 15;
/** A dud: under this share of his projection… */
export const DUD_RATIO = 0.5;
/** …rated only for a player projected at least this many points (a 0 from a 2-point projection isn't a dud). */
export const DUD_MIN_PROJECTION = 8;

/** The points a spike week starts at for a projection (in the same scoring). */
export const spikeLine = (projection: number) => Math.max(SPIKE_MIN_POINTS, SPIKE_RATIO * projection);
/** The points a dud ends at (anything under it), or null for a projection too small to rate. */
export const dudLine = (projection: number): number | null => (projection >= DUD_MIN_PROJECTION ? DUD_RATIO * projection : null);

export interface PlayerRange {
  /** Average points given he plays (the projection's own number, + any bonuses the league pays). */
  mean: number;
  /** Bust line (20th percentile), median and boom line (80th), given he plays. */
  p20: number;
  p50: number;
  p80: number;
  /** A spike = spikeLine or more: 1.5× his average here, at least 15 points. Its chance given he plays. */
  spikeLine: number;
  spike: number;
  /** A dud = under dudLine: half his average here. Both null when he's projected under 8 (not rated). */
  dudLine: number | null;
  dud: number | null;
}

const round1 = (x: number) => Math.round(x * 10) / 10;
const round3 = (x: number) => Math.round(x * 1000) / 1000;

/** Sorted points of the simulated games he plays. */
export function playedPoints(fpts: Float32Array, played: Uint8Array): Float32Array {
  let n = 0;
  for (let s = 0; s < played.length; s++) n += played[s];
  const out = new Float32Array(n);
  let j = 0;
  for (let s = 0; s < played.length; s++) if (played[s]) out[j++] = fpts[s];
  return out.sort();
}

/** The q-th quantile of sorted values (linear between neighbours). */
export function quantileSorted(sorted: ArrayLike<number>, q: number): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const at = Math.min(n - 1, Math.max(0, q * (n - 1)));
  const lo = Math.floor(at), hi = Math.min(n - 1, lo + 1);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo);
}

export function summarizeRange(fpts: Float32Array, played: Uint8Array): PlayerRange | null {
  const pts = playedPoints(fpts, played);
  if (pts.length === 0) return null;
  let sum = 0;
  for (let i = 0; i < pts.length; i++) sum += pts[i];
  const mean = sum / pts.length;
  const sLine = spikeLine(mean), dLine = dudLine(mean);
  let spike = 0, dud = 0;
  for (let i = 0; i < pts.length; i++) {
    if (pts[i] >= sLine) spike++;
    if (dLine != null && pts[i] < dLine) dud++;
  }
  return {
    mean: round1(mean), p20: round1(quantileSorted(pts, 0.2)), p50: round1(quantileSorted(pts, 0.5)), p80: round1(quantileSorted(pts, 0.8)),
    spikeLine: round1(sLine), spike: round3(spike / pts.length), dudLine: dLine == null ? null : round1(dLine), dud: dLine == null ? null : round3(dud / pts.length),
  };
}

// ── A week ───────────────────────────────────────────────────

export interface WeekSimRow extends SimPlayerInput {
  gameId: string;
  team: string;
}

export const weekRowKey = (gameId: string, id: string) => `${gameId}|${id}`;

/** Groups the week's rows into games (both offenses of a game simulate together), teams and players in a fixed
 *  order: the same rows give the same draws whatever order they arrive in. */
export function gamesOf(rows: readonly WeekSimRow[]): SimGameInput[] {
  const games = new Map<string, Map<string, SimPlayerInput[]>>();
  for (const r of rows) {
    let g = games.get(r.gameId);
    if (!g) games.set(r.gameId, (g = new Map()));
    const t = g.get(r.team);
    if (t) t.push(r);
    else g.set(r.team, [r]);
  }
  const byId = (a: SimPlayerInput, b: SimPlayerInput) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return [...games].map(([gameId, teams]) => ({
    gameId, teams: [...teams].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([team, players]) => ({ team, players: [...players].sort(byId) })),
  }));
}

/** Every row's range with one scoring, and its bonus chances: weekRowKey → {range, bonus}. */
export function weekRanges(
  model: RangesModel, rows: readonly WeekSimRow[], scoring: Readonly<Record<string, number>>, opts: SimOptions
): Map<string, { range: PlayerRange; bonus: Record<string, number> }> {
  const out = new Map<string, { range: PlayerRange; bonus: Record<string, number> }>();
  for (const game of gamesOf(rows)) {
    for (const d of simulateGame(model, game, opts)) {
      const range = summarizeRange(scoreDraws(d, scoring), d.played);
      if (range) out.set(weekRowKey(d.gameId, d.id), { range, bonus: bonusExpectations(d) });
    }
  }
  return out;
}
