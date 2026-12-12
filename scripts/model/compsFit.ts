// ============================================================
// The half-against-half test behind the player comps fingerprint, and the
// numbers it sets (player comps C1, 2026-12-11). Pure: fit-player-comps.ts
// feeds it the account's charting; the tests feed it made-up players.
// ============================================================
// A prospect's games are dealt at random into two halves, many times over.
// Whatever in a mix is the player shows up in both halves; whatever is the
// game plan or the opponent doesn't. So for each mix:
//
//   self    how far a prospect's own two halves sit apart (squared distance
//           between the two sets of shares, as charted)
//   other   how far one prospect's half sits from another's
//
//   half-sample reliability = 1 − self ÷ other
//   prior (plays)           = plays in a half × self ÷ (other − self)
//
// The prior is the number of plays at which a prospect's own shares and the
// pool's deserve equal say: with n plays his shares count n ÷ (n + prior).
// Because whole games are dealt, a mix that swings from game to game gets
// the large prior it should; counting plays as independent would not see it.
//
// With a dozen or two prospects a reliability is itself rough (leaveOneOut
// gives its standard error): the weights are a measured starting point, to
// be refitted as charting grows, not fine tuning.
//
// A mix's weight is its reliability at the pool's usual sample
// (n ÷ (n + prior) at the median plays), shared so each group counts once;
// under MIN_RELIABILITY it is not read at all, nor when under
// MIN_MEASURED_SHARE of the prospects could be measured on it.
//
// The check that the whole thing works: profile every prospect from one half,
// and see where his own other half ranks among everyone's other halves
// (identify). Chance is 1 in the number of prospects. heldOut does the same
// with the priors and weights measured on other prospects only.
// ============================================================
import {
  COMP_GROUPS, COMP_QUALITY, compDistance, compMeans, compMixes, compProfile, matchFromDistance, mixDistance, qualityDistance,
  qualityMeans, qualityMeasures, qualityModel, qualityProfile, sumQuality, sumTallies,
  type CompMixModel, type CompPosition, type CompPositionModel, type CompProfile, type CompQualityMeasureModel, type CompQualityModel,
  type CompTally, type QualityProfile, type QualityTally,
} from "../../lib/scouting/playerComps";

/** A prospect's games; `quality` is the same games' "how good" tallies in the same order (C3). */
export interface FitPlayer { id: string; games: CompTally[]; quality?: QualityTally[] }

/** A mix under this reliability at the pool's usual sample is left out. */
export const MIN_RELIABILITY = 0.3;
/**
 * And so is one that under this share of the position's prospects have the plays to be measured on (HALF_MIN in
 * both halves): a reliability from a handful of prospects is not a measurement. Found in C3 (2026-12-11): a back's
 * drops read 0.65 ± 0.75 on the 5 of 30 backs with enough targets, and a QB's play action (tagged plays only)
 * carried 10% of the QB weight on 5 of 11 QBs at 0.57 ± 0.45. A share, not a count, so a fold of the pool is held
 * to the same rule as the whole pool.
 */
export const MIN_MEASURED_SHARE = 0.5;
/** Prior and weight for a position with too few prospects to measure. */
export const DEFAULT_PRIOR = 40;
/** Plays a half needs in a mix to be measured. */
const HALF_MIN = 8;
const PRIOR_MAX = 5000;

/** Seeded random numbers in [0, 1) (mulberry32), so a rerun gives the same report. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(xs: readonly T[], rand: () => number): T[] {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

const total = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
const mean = (xs: readonly number[]): number => (xs.length ? total(xs) / xs.length : NaN);
export const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN;
};

export interface Halves { a: CompTally; b: CompTally; qa: QualityTally; qb: QualityTally }

/** Every prospect's games dealt into two halves (an odd game goes to either at random); a game's "how good" tally
 *  goes with it. */
export function dealHalves(position: CompPosition, players: readonly FitPlayer[], rand: () => number): Halves[] {
  return players.map((p) => {
    const order = shuffled(p.games.map((_, i) => i), rand);
    const cut = order.length % 2 === 0 ? order.length / 2 : Math.floor(order.length / 2) + (rand() < 0.5 ? 1 : 0);
    const first = order.slice(0, cut), rest = order.slice(cut);
    const q = p.quality ?? [];
    const results = (idx: readonly number[]) => sumQuality(position, idx.map((i) => q[i]).filter((t): t is QualityTally => t != null));
    return {
      a: sumTallies(position, first.map((i) => p.games[i])), b: sumTallies(position, rest.map((i) => p.games[i])),
      qa: results(first), qb: results(rest),
    };
  });
}

export interface MixMeasure {
  key: string;
  group: string;
  /** Prospects with HALF_MIN plays in both halves, on average over the deals. */
  players: number;
  /** Plays in a half (harmonic mean) and in a full sample (median). */
  halfPlays: number;
  fullPlays: number;
  self: number;
  other: number;
  /** 1 − self ÷ other. */
  halfReliability: number;
  prior: number;
  /** fullPlays ÷ (fullPlays + prior). */
  reliability: number;
  /** Each category: the pool's share, and the correlation of one half's share with the other's across prospects. */
  cats: { key: string; share: number; r: number | null }[];
}

function pearson(xs: readonly number[], ys: readonly number[]): number | null {
  const n = xs.length;
  if (n < 3) return null;
  const mx = mean(xs), my = mean(ys);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
}

const sqDist = (p: readonly number[], q: readonly number[]): number => p.reduce((s, x, i) => s + (x - q[i]) ** 2, 0);

/** Every mix of the position measured over `deals` random deals of each prospect's games. */
export function measureMixes(position: CompPosition, players: readonly FitPlayer[], deals: number, seed = 1): MixMeasure[] {
  const rand = seeded(seed);
  const full = players.map((p) => sumTallies(position, p.games));
  const acc = new Map(compMixes(position).map((m) => [m.key, {
    self: 0, selfN: 0, other: 0, otherN: 0, invHalf: 0, halfN: 0, players: 0, r: m.cats.map(() => ({ sum: 0, n: 0 })),
  }]));
  for (let d = 0; d < deals; d++) {
    const halves = dealHalves(position, players, rand);
    for (const m of compMixes(position)) {
      const a = acc.get(m.key)!;
      const rows: { a: number[]; b: number[] }[] = [];
      for (const h of halves) {
        const na = total(h.a[m.key]), nb = total(h.b[m.key]);
        if (na < HALF_MIN || nb < HALF_MIN) continue;
        rows.push({ a: h.a[m.key].map((c) => c / na), b: h.b[m.key].map((c) => c / nb) });
        a.invHalf += 1 / na + 1 / nb; a.halfN += 2;
      }
      a.players += rows.length;
      for (let i = 0; i < rows.length; i++) {
        a.self += sqDist(rows[i].a, rows[i].b); a.selfN++;
        for (let j = 0; j < rows.length; j++) if (j !== i) { a.other += sqDist(rows[i].a, rows[j].b); a.otherN++; }
      }
      m.cats.forEach((_, c) => {
        const r = pearson(rows.map((x) => x.a[c]), rows.map((x) => x.b[c]));
        if (r != null) { a.r[c].sum += r; a.r[c].n++; }
      });
    }
  }
  const groupOf = new Map(COMP_GROUPS[position].flatMap((g) => g.mixes.map((m) => [m.key, g.key] as const)));
  const means = compMeans(position, full);
  return compMixes(position).map((m) => {
    const a = acc.get(m.key)!;
    const self = a.selfN ? a.self / a.selfN : NaN, other = a.otherN ? a.other / a.otherN : NaN;
    const halfPlays = a.halfN ? a.halfN / a.invHalf : 0;
    const fullPlays = median(full.map((t) => total(t[m.key])).filter((n) => n >= m.min));
    const halfReliability = other > 0 ? 1 - self / other : NaN;
    const prior = !(halfReliability > 0) ? PRIOR_MAX : Math.min(PRIOR_MAX, (halfPlays * self) / (other - self));
    const reliability = fullPlays > 0 ? fullPlays / (fullPlays + prior) : 0;
    return {
      key: m.key, group: groupOf.get(m.key) ?? "", players: deals ? a.players / deals : 0, halfPlays, fullPlays: fullPlays || 0, self, other,
      halfReliability, prior, reliability,
      cats: m.cats.map(([key], c) => ({ key, share: means[m.key][c], r: a.r[c].n ? a.r[c].sum / a.r[c].n : null })),
    };
  });
}

/**
 * How sure each mix's half-sample reliability is: its standard error from
 * measuring again with each prospect left out in turn (a jackknife). With a
 * dozen prospects a reliability can be a few tenths either way, which is why
 * the report prints it: a mix near MIN_RELIABILITY may cross it at the next fit.
 */
export function leaveOneOut(position: CompPosition, players: readonly FitPlayer[], deals: number, seed = 4): Map<string, number> {
  const n = players.length;
  const runs = players.map((_, i) => measureMixes(position, players.filter((_p, j) => j !== i), deals, seed));
  const out = new Map<string, number>();
  for (const m of compMixes(position)) {
    const xs = runs.map((r) => r.find((x) => x.key === m.key)!.halfReliability).filter((x) => Number.isFinite(x));
    if (xs.length < 3) { out.set(m.key, NaN); continue; }
    const mu = mean(xs);
    out.set(m.key, Math.sqrt(((n - 1) / n) * total(xs.map((x) => (x - mu) ** 2))));
  }
  return out;
}

/** Full-sample profiles of the players under a model (the pool's shares from the same players). */
function fullProfiles(position: CompPosition, players: readonly FitPlayer[], model: CompPositionModel): CompProfile[] {
  const tallies = players.map((p) => sumTallies(position, p.games));
  const means = compMeans(position, tallies);
  return players.map((p, i) => compProfile(position, p.id, p.games.length, tallies[i], means, model));
}

/** The pool's usual squared distance per mix, and the distance of a usual pair, under the model's priors and weights. */
function scaleModel(position: CompPosition, players: readonly FitPlayer[], model: CompPositionModel): void {
  const profiles = fullProfiles(position, players, model);
  for (const m of compMixes(position)) {
    const ds: number[] = [];
    for (let i = 0; i < profiles.length; i++) for (let j = i + 1; j < profiles.length; j++) {
      if (profiles[i].n[m.key] < m.min || profiles[j].n[m.key] < m.min) continue;
      ds.push(mixDistance(profiles[i].share[m.key], profiles[j].share[m.key]));
    }
    const scale = mean(ds);
    model.mixes[m.key].scale = scale > 0 ? scale : 0;
  }
  const pairs: number[] = [];
  for (let i = 0; i < profiles.length; i++) for (let j = i + 1; j < profiles.length; j++) {
    const d = compDistance(position, model, profiles[i], profiles[j]);
    if (d) pairs.push(d.distance);
  }
  model.typical = pairs.length ? median(pairs) : 1;
}

const normalised = (mixes: Record<string, CompMixModel>): void => {
  const sum = total(Object.values(mixes).map((m) => m.weight));
  if (sum > 0) for (const m of Object.values(mixes)) m.weight /= sum;
};

/** A mix or measure is read: reliable enough at the usual sample, and measured on enough of the pool. */
export function isRead(m: { reliability: number; players: number } | undefined, pool: number): boolean {
  return !!m && m.reliability >= MIN_RELIABILITY && m.players >= MIN_MEASURED_SHARE * pool;
}

/** A fitted model, with what the report needs beside it: the results' say were a comp ranked on use and results
 *  together (the app doesn't; see bothDistance). */
export type FitModel = CompPositionModel & { resultsShare?: number; typicalBoth?: number };

/** The model for a position from its measures: priors and reliability weights, each group counting once. With
 *  `quality` (measureQuality), the "how good" side is set the same way and attached. */
export function modelFromMeasures(
  position: CompPosition, players: readonly FitPlayer[], measures: readonly MixMeasure[], quality?: readonly QualityMeasure[],
): FitModel {
  const by = new Map(measures.map((m) => [m.key, m]));
  const mixes: Record<string, CompMixModel> = {};
  for (const g of COMP_GROUPS[position]) {
    const kept = g.mixes.filter((m) => isRead(by.get(m.key), players.length));
    for (const m of g.mixes) {
      const ms = by.get(m.key);
      mixes[m.key] = { weight: kept.includes(m) && ms ? ms.reliability / kept.length : 0, prior: ms ? ms.prior : DEFAULT_PRIOR, scale: 0 };
    }
  }
  // Each group's say before the weights are shared out to 1: what the results' share is set against.
  const useWeight = total(Object.values(mixes).map((m) => m.weight));
  normalised(mixes);
  const model: FitModel = { fitted: true, typical: 1, mixes };
  scaleModel(position, players, model);
  if (quality) {
    const side = qualityModelFromMeasures(position, players, quality);
    model.quality = side.model;
    model.resultsShare = side.weight + useWeight > 0 ? side.weight / (side.weight + useWeight) : 0;
    model.typicalBoth = typicalBoth(position, players, model);
  }
  return model;
}

/**
 * Use and results as one distance, for the report's test only: each over its own usual pair (so 1 = a usual pair
 * in it), the results at `share` (their summed group weights against the fingerprint's, so each group counts once
 * across both). A pair with no results to compare counts as a usual pair in them. The app ranks on use alone:
 * measured 2026-12-11, this found a back's own other half less often than use alone.
 */
export function bothDistance(model: FitModel, use: number, results: number | null): number {
  const q = model.quality;
  const u = model.typical > 0 ? use / model.typical : 0;
  const r = results != null && q && q.typical > 0 ? results / q.typical : 1;
  const share = Math.min(1, Math.max(0, model.resultsShare ?? 0));
  return Math.sqrt((1 - share) * u * u + share * r * r);
}

/** The combined distance of a usual pair on full samples. */
function typicalBoth(position: CompPosition, players: readonly FitPlayer[], model: FitModel): number {
  const q = qualityModel(model);
  if (!q) return 1;
  const usage = fullProfiles(position, players, model), results = fullQuality(position, players, q);
  const ds: number[] = [];
  for (let i = 0; i < usage.length; i++) for (let j = i + 1; j < usage.length; j++) {
    const u = compDistance(position, model, usage[i], usage[j]);
    if (u) ds.push(bothDistance(model, u.distance, qualityDistance(position, q, results[i], results[j])?.distance ?? null));
  }
  return ds.length ? median(ds) : 1;
}

// ── The "how good" side (player comps C3) ────────────────────
// The same test on one number per prospect instead of a mix: his number in
// one half of his games (sum ÷ reps) against his other half's, and against
// other prospects' halves. Reliability, the prior and the weight read exactly
// as they do for a mix. A slice of another measure's plays is measured too
// (it is shown when it repeats on its own) but never weighted.

export interface QualityMeasure {
  key: string;
  group: string;
  slice: boolean;
  /** Prospects with HALF_MIN reps in both halves, on average over the deals. */
  players: number;
  halfPlays: number;
  fullPlays: number;
  self: number;
  other: number;
  halfReliability: number;
  prior: number;
  reliability: number;
  /** Across prospects, one half's number against the other's. */
  r: number | null;
  /** The pool's number, and the SD of the prospects' full-sample numbers (fractions; those with the minimum reps). */
  mean: number;
  sd: number;
}

export function measureQuality(position: CompPosition, players: readonly FitPlayer[], deals: number, seed = 1): QualityMeasure[] {
  const rand = seeded(seed);
  const specs = qualityMeasures(position);
  const full = players.map((p) => sumQuality(position, p.quality ?? []));
  const acc = new Map(specs.map((m) => [m.key, { self: 0, selfN: 0, other: 0, otherN: 0, invHalf: 0, halfN: 0, players: 0, r: 0, rN: 0 }]));
  for (let d = 0; d < deals; d++) {
    const halves = dealHalves(position, players, rand);
    for (const m of specs) {
      const a = acc.get(m.key)!;
      const rows: { a: number; b: number }[] = [];
      for (const h of halves) {
        const [na, sa] = h.qa[m.key], [nb, sb] = h.qb[m.key];
        if (na < HALF_MIN || nb < HALF_MIN) continue;
        rows.push({ a: sa / na, b: sb / nb });
        a.invHalf += 1 / na + 1 / nb; a.halfN += 2;
      }
      a.players += rows.length;
      for (let i = 0; i < rows.length; i++) {
        a.self += (rows[i].a - rows[i].b) ** 2; a.selfN++;
        for (let j = 0; j < rows.length; j++) if (j !== i) { a.other += (rows[i].a - rows[j].b) ** 2; a.otherN++; }
      }
      const r = pearson(rows.map((x) => x.a), rows.map((x) => x.b));
      if (r != null) { a.r += r; a.rN++; }
    }
  }
  const groupOf = new Map(COMP_QUALITY[position].flatMap((g) => g.measures.map((m) => [m.key, g.key] as const)));
  const means = qualityMeans(position, full);
  return specs.map((m) => {
    const a = acc.get(m.key)!;
    const self = a.selfN ? a.self / a.selfN : NaN, other = a.otherN ? a.other / a.otherN : NaN;
    const halfPlays = a.halfN ? a.halfN / a.invHalf : 0;
    const have = full.map((t) => t[m.key]).filter(([n]) => n >= m.min);
    const fullPlays = median(have.map(([n]) => n));
    const halfReliability = other > 0 ? 1 - self / other : NaN;
    const prior = !(halfReliability > 0) ? PRIOR_MAX : Math.min(PRIOR_MAX, (halfPlays * self) / (other - self));
    const own = have.map(([n, x]) => x / n);
    const mu = mean(own);
    return {
      key: m.key, group: groupOf.get(m.key) ?? "", slice: m.sliceOf != null, players: deals ? a.players / deals : 0, halfPlays,
      fullPlays: fullPlays || 0, self, other, halfReliability, prior, reliability: fullPlays > 0 ? fullPlays / (fullPlays + prior) : 0,
      r: a.rN ? a.r / a.rN : null, mean: means[m.key],
      sd: own.length > 1 ? Math.sqrt(total(own.map((x) => (x - mu) ** 2)) / (own.length - 1)) : 0,
    };
  });
}

/** leaveOneOut for the "how good" measures: each half-sample reliability's standard error. */
export function leaveOneOutQuality(position: CompPosition, players: readonly FitPlayer[], deals: number, seed = 4): Map<string, number> {
  const n = players.length;
  const runs = players.map((_, i) => measureQuality(position, players.filter((_p, j) => j !== i), deals, seed));
  const out = new Map<string, number>();
  for (const m of qualityMeasures(position)) {
    const xs = runs.map((r) => r.find((x) => x.key === m.key)!.halfReliability).filter((x) => Number.isFinite(x));
    if (xs.length < 3) { out.set(m.key, NaN); continue; }
    const mu = mean(xs);
    out.set(m.key, Math.sqrt(((n - 1) / n) * total(xs.map((x) => (x - mu) ** 2))));
  }
  return out;
}

function fullQuality(position: CompPosition, players: readonly FitPlayer[], q: CompQualityModel): QualityProfile[] {
  const tallies = players.map((p) => sumQuality(position, p.quality ?? []));
  const means = qualityMeans(position, tallies);
  return tallies.map((t) => qualityProfile(position, t, means, q));
}

/**
 * The "how good" side from its measures. A measure counts when it is not a slice and is read (isRead), each group
 * once; a slice is shown when it is read too and the measure it is a slice of counts. `weight` is the summed
 * group weights before they are shared out to 1 (what the report sets against the fingerprint's). With nothing
 * counted every weight is 0 and the app shows no results side.
 */
export function qualityModelFromMeasures(
  position: CompPosition, players: readonly FitPlayer[], measures: readonly QualityMeasure[],
): { model: CompQualityModel; weight: number } {
  const by = new Map(measures.map((m) => [m.key, m]));
  const read = (key: string) => isRead(by.get(key), players.length);
  const out: Record<string, CompQualityMeasureModel> = {};
  for (const g of COMP_QUALITY[position]) {
    const kept = g.measures.filter((m) => !m.sliceOf && read(m.key));
    for (const m of g.measures) {
      const ms = by.get(m.key);
      out[m.key] = {
        weight: kept.includes(m) && ms ? ms.reliability / kept.length : 0,
        prior: ms ? ms.prior : DEFAULT_PRIOR,
        scale: 0,
        shown: read(m.key) && (!m.sliceOf || read(m.sliceOf)),
        reliability: ms ? ms.reliability : 0,
      };
    }
  }
  const weight = total(Object.values(out).map((m) => m.weight));
  if (weight > 0) for (const m of Object.values(out)) m.weight /= weight;
  const q: CompQualityModel = { typical: 1, measures: out };
  const profiles = fullQuality(position, players, q);
  for (const m of qualityMeasures(position)) {
    const ds: number[] = [];
    for (let a = 0; a < profiles.length; a++) for (let b = a + 1; b < profiles.length; b++) {
      if (profiles[a].n[m.key] < m.min || profiles[b].n[m.key] < m.min) continue;
      ds.push((profiles[a].value[m.key] - profiles[b].value[m.key]) ** 2);
    }
    const scale = mean(ds);
    out[m.key].scale = scale > 0 ? scale : 0;
  }
  const pairs: number[] = [];
  for (let a = 0; a < profiles.length; a++) for (let b = a + 1; b < profiles.length; b++) {
    const d = qualityDistance(position, q, profiles[a], profiles[b]);
    if (d) pairs.push(d.distance);
  }
  q.typical = pairs.length ? median(pairs) : 1;
  return { model: q, weight };
}

/** Every group once, its mixes even, at DEFAULT_PRIOR: a position with too few prospects to measure. No "how good" side. */
export function defaultModel(position: CompPosition, players: readonly FitPlayer[]): CompPositionModel {
  const mixes: Record<string, CompMixModel> = {};
  for (const g of COMP_GROUPS[position]) for (const m of g.mixes) mixes[m.key] = { weight: 1 / g.mixes.length, prior: DEFAULT_PRIOR, scale: 0 };
  normalised(mixes);
  const model: CompPositionModel = { fitted: false, typical: 1, mixes };
  scaleModel(position, players, model);
  return model;
}

/** The same priors with other weights (the test's comparisons): `weightOf` per mix, then rescaled. */
export function reweighted(
  position: CompPosition, players: readonly FitPlayer[], model: CompPositionModel, weightOf: (mixKey: string, groupKey: string, groupSize: number) => number,
): CompPositionModel {
  const mixes: Record<string, CompMixModel> = {};
  for (const g of COMP_GROUPS[position]) for (const m of g.mixes) mixes[m.key] = { ...model.mixes[m.key], weight: Math.max(0, weightOf(m.key, g.key, g.mixes.length)) };
  normalised(mixes);
  const out: CompPositionModel = { fitted: model.fitted, typical: 1, mixes };
  scaleModel(position, players, out);
  return out;
}

/** What a prospect's other half is looked for on: the fingerprint, the results alone, or both as one distance. */
export type RankedOn = "use" | "results" | "both";

export interface Identified {
  /** Prospect-deals ranked. */
  n: number;
  /** The median match of a prospect's own two halves (the model's typical distance as the yardstick). */
  ownMatch: number;
  /** His own other half came first / in the first three. */
  first: number;
  top3: number;
  /** The mean place of his own other half (1 = first). */
  meanRank: number;
  /** 1 ÷ the prospects ranked. */
  chance: number;
}

/**
 * Profile every prospect from one half and rank everyone's other halves by
 * distance: where does his own come? `modelOf` gives the model a prospect is
 * read with (one for all, or his fold's in heldOut).
 */
export function identify(
  position: CompPosition, players: readonly FitPlayer[], modelOf: (index: number) => FitModel, deals: number, seed = 2, by: RankedOn = "use",
): Identified {
  const rand = seeded(seed);
  const means = compMeans(position, players.map((p) => sumTallies(position, p.games)));
  const resultMeans = qualityMeans(position, players.map((p) => sumQuality(position, p.quality ?? [])));
  const withResults = (model: FitModel, profile: CompProfile, tally: QualityTally): CompProfile => {
    const q = qualityModel(model);
    return q ? { ...profile, quality: qualityProfile(position, tally, resultMeans, q) } : profile;
  };
  // Two halves' distance, and the distance of a usual pair, on what is being ranked.
  const distance = (model: FitModel, x: CompProfile, y: CompProfile): number | null => {
    const use = by === "results" ? null : compDistance(position, model, x, y);
    if (by === "use") return use ? use.distance : null;
    const q = qualityModel(model);
    if (!q || !x.quality || !y.quality) return null;
    const r = qualityDistance(position, q, x.quality, y.quality);
    if (by === "results") return r ? r.distance : null;
    return use ? bothDistance(model, use.distance, r ? r.distance : null) : null;
  };
  const typicalOf = (model: FitModel): number =>
    by === "use" ? model.typical : by === "results" ? qualityModel(model)?.typical ?? 1 : model.typicalBoth ?? 1;
  let n = 0, first = 0, top3 = 0, rankSum = 0, fieldSum = 0;
  const ownMatches: number[] = [];
  for (let d = 0; d < deals; d++) {
    const halves = dealHalves(position, players, rand);
    const profiles = new Map<FitModel, { a: CompProfile[]; b: CompProfile[] }>();
    const under = (model: FitModel) => {
      let p = profiles.get(model);
      if (!p) {
        p = {
          a: halves.map((h, i) => withResults(model, compProfile(position, players[i].id, 0, h.a, means, model), h.qa)),
          b: halves.map((h, i) => withResults(model, compProfile(position, players[i].id, 0, h.b, means, model), h.qb)),
        };
        profiles.set(model, p);
      }
      return p;
    };
    for (let i = 0; i < players.length; i++) {
      const model = modelOf(i);
      const { a, b } = under(model);
      const own = distance(model, a[i], b[i]);
      if (own == null) continue;
      let ahead = 0, field = 1;
      for (let j = 0; j < players.length; j++) {
        if (j === i) continue;
        const other = distance(model, a[i], b[j]);
        if (other == null) continue;
        field++;
        if (other < own) ahead++;
      }
      n++; rankSum += ahead + 1; fieldSum += field;
      ownMatches.push(matchFromDistance(own, typicalOf(model)));
      if (ahead === 0) first++;
      if (ahead < 3) top3++;
    }
  }
  return { n, ownMatch: median(ownMatches), first: n ? first / n : NaN, top3: n ? top3 / n : NaN, meanRank: n ? rankSum / n : NaN, chance: fieldSum ? n / fieldSum : NaN };
}

/** Each fold's model, measured on the other folds' prospects only (the "how good" side too, when the players
 *  carry their results), and which fold each prospect is in. */
export function foldModels(
  position: CompPosition, players: readonly FitPlayer[], folds: number, deals: number, seed = 3,
): { models: FitModel[]; foldOf: (index: number) => number } {
  const rand = seeded(seed);
  const order = shuffled(players.map((_, i) => i), rand);
  const fold = new Map(order.map((idx, k) => [idx, k % folds]));
  const results = players.some((p) => p.quality);
  const models = Array.from({ length: folds }, (_, f) => {
    const train = players.filter((_, i) => fold.get(i) !== f);
    return modelFromMeasures(
      position, train, measureMixes(position, train, deals, seed + 10 + f), results ? measureQuality(position, train, deals, seed + 10 + f) : undefined,
    );
  });
  return { models, foldOf: (i) => fold.get(i) ?? 0 };
}

/** identify with each prospect read by a model measured on the other folds' prospects only. */
export function heldOut(
  position: CompPosition, players: readonly FitPlayer[], folds: number, deals: number, seed = 3, by: RankedOn = "use",
): Identified {
  const { models, foldOf } = foldModels(position, players, folds, deals, seed);
  return identify(position, players, (i) => models[foldOf(i)], deals, seed + 1, by);
}
