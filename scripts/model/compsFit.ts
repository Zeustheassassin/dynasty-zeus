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
// under MIN_RELIABILITY it is not read at all.
//
// The check that the whole thing works: profile every prospect from one half,
// and see where his own other half ranks among everyone's other halves
// (identify). Chance is 1 in the number of prospects. heldOut does the same
// with the priors and weights measured on other prospects only.
// ============================================================
import {
  COMP_GROUPS, compDistance, compMeans, compMixes, compProfile, matchFromDistance, mixDistance, sumTallies,
  type CompMixModel, type CompPosition, type CompPositionModel, type CompProfile, type CompTally,
} from "../../lib/scouting/playerComps";

export interface FitPlayer { id: string; games: CompTally[] }

/** A mix under this reliability at the pool's usual sample is left out. */
export const MIN_RELIABILITY = 0.3;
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

/** Every prospect's games dealt into two halves (an odd game goes to either at random). */
export function dealHalves(position: CompPosition, players: readonly FitPlayer[], rand: () => number): { a: CompTally; b: CompTally }[] {
  return players.map((p) => {
    const games = shuffled(p.games, rand);
    const cut = games.length % 2 === 0 ? games.length / 2 : Math.floor(games.length / 2) + (rand() < 0.5 ? 1 : 0);
    return { a: sumTallies(position, games.slice(0, cut)), b: sumTallies(position, games.slice(cut)) };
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

/** The model for a position from its measures: priors and reliability weights, each group counting once. */
export function modelFromMeasures(position: CompPosition, players: readonly FitPlayer[], measures: readonly MixMeasure[]): CompPositionModel {
  const by = new Map(measures.map((m) => [m.key, m]));
  const mixes: Record<string, CompMixModel> = {};
  for (const g of COMP_GROUPS[position]) {
    const kept = g.mixes.filter((m) => (by.get(m.key)?.reliability ?? 0) >= MIN_RELIABILITY);
    for (const m of g.mixes) {
      const ms = by.get(m.key);
      mixes[m.key] = { weight: kept.includes(m) && ms ? ms.reliability / kept.length : 0, prior: ms ? ms.prior : DEFAULT_PRIOR, scale: 0 };
    }
  }
  normalised(mixes);
  const model: CompPositionModel = { fitted: true, typical: 1, mixes };
  scaleModel(position, players, model);
  return model;
}

/** Every group once, its mixes even, at DEFAULT_PRIOR: a position with too few prospects to measure. */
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
  position: CompPosition, players: readonly FitPlayer[], modelOf: (index: number) => CompPositionModel, deals: number, seed = 2,
): Identified {
  const rand = seeded(seed);
  const means = compMeans(position, players.map((p) => sumTallies(position, p.games)));
  let n = 0, first = 0, top3 = 0, rankSum = 0, fieldSum = 0;
  const ownMatches: number[] = [];
  for (let d = 0; d < deals; d++) {
    const halves = dealHalves(position, players, rand);
    const profiles = new Map<CompPositionModel, { a: CompProfile[]; b: CompProfile[] }>();
    const under = (model: CompPositionModel) => {
      let p = profiles.get(model);
      if (!p) {
        p = {
          a: halves.map((h, i) => compProfile(position, players[i].id, 0, h.a, means, model)),
          b: halves.map((h, i) => compProfile(position, players[i].id, 0, h.b, means, model)),
        };
        profiles.set(model, p);
      }
      return p;
    };
    for (let i = 0; i < players.length; i++) {
      const model = modelOf(i);
      const { a, b } = under(model);
      const own = compDistance(position, model, a[i], b[i]);
      if (!own) continue;
      let ahead = 0, field = 1;
      for (let j = 0; j < players.length; j++) {
        if (j === i) continue;
        const other = compDistance(position, model, a[i], b[j]);
        if (!other) continue;
        field++;
        if (other.distance < own.distance) ahead++;
      }
      n++; rankSum += ahead + 1; fieldSum += field;
      ownMatches.push(matchFromDistance(own.distance, model.typical));
      if (ahead === 0) first++;
      if (ahead < 3) top3++;
    }
  }
  return { n, ownMatch: median(ownMatches), first: n ? first / n : NaN, top3: n ? top3 / n : NaN, meanRank: n ? rankSum / n : NaN, chance: fieldSum ? n / fieldSum : NaN };
}

/** identify with each prospect read by a model measured on the other folds' prospects only. */
export function heldOut(position: CompPosition, players: readonly FitPlayer[], folds: number, deals: number, seed = 3): Identified {
  const rand = seeded(seed);
  const order = shuffled(players.map((_, i) => i), rand);
  const foldOf = new Map(order.map((idx, k) => [idx, k % folds]));
  const models = Array.from({ length: folds }, (_, f) => {
    const train = players.filter((_, i) => foldOf.get(i) !== f);
    return modelFromMeasures(position, train, measureMixes(position, train, deals, seed + 10 + f));
  });
  return identify(position, players, (i) => models[foldOf.get(i) ?? 0], deals, seed + 1);
}
