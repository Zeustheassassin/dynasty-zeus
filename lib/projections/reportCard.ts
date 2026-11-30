// ============================================================
// The projection report card (stage 3 of the 2026-11-29 prediction-model
// plan): grades any set of weekly projections against what happened, the
// same way for every source, so the model, RotoWire, ESPN, FantasyPros,
// numberFire, the app's blend and a naive last-4 average sit in one table.
// ============================================================
// Input: one GradeRow per player-week (his real line, whether he played,
// and each source's projection in points, optionally its stat line and a
// 20th / 80th percentile range). Points are scored by the caller with one
// scoring (computeLeagueFpts), so every source is graded in the same points.
//
// Which player-weeks count (the user's K1 call, 11/28):
//   played      offensive snaps or any stat that week. Points given he plays;
//               missed games are an availability question (stage 9) and are
//               counted on their own ("projected, didn't play").
//   pool        EVERY player who played (the user's call 11/29: dynasty
//               leagues roster 300–350 and the waiver wire is past that, so
//               nobody is left out; ~368 skill players take a snap a week).
//               A cap is optional (ReportOptions.depth: his position's top N
//               that week by ANY graded source's projection). Never by real
//               points: picking players by how they scored bends the
//               calibration reading (booms get in, busts don't).
//   graded      in the pool and listed by every source in the table (a source
//               that lists only some players, like FantasyPros' free top 10,
//               gets its own table, head to head on the players it lists)
//
// Slices (rank = the table's average projection at his position that week):
//   top 200     the headline (TOP_200: QB 32 / RB 56 / WR 80 / TE 32 a week,
//               the user's call 11/29: "the grades matter more for the top
//               200ish"), overall and by position; rookies / veterans apart
//               when the rows say who is a rookie; by season
//   everyone    the whole pool, overall and by position (per-stat misses)
//   deep        everyone past the top 200 (the waiver wire)
//   tiers       DEPTH_TIERS inside each position
// Measures per source and slice:
//   average miss (MAE, the headline), RMSE, bias (projection − real),
//   calibration line real = a + b × projection (b < 1: projections spread too
//   wide = too aggressive; b > 1: too bunched = too passive) and its buckets,
//   order within position (Spearman per week, averaged), per-stat misses for
//   the stats the source projects, range coverage when the source gives one,
//   and breakout catch-up: after a real usage jump that held, how many games
//   until the projection got halfway from his old level to his new one (his
//   rest-of-season average; 0 = it saw it coming from the news).
// Per pair of sources: start/sit calls won head to head: two players at a
//   position the two sources order differently, with the pair's average
//   projections within DECISION_BAND points (a real start/sit question):
//   whose call scored more? Only disagreements count, so the pick is the
//   same for both sides.
// ============================================================

export const REPORT_POSITIONS = ["QB", "RB", "WR", "TE"] as const;
export type ReportPosition = (typeof REPORT_POSITIONS)[number];

/** The headline slice: each position's top N that week by the table's average projection, 200 in all
 *  (about how dynasty rosters split: QB 16%, RB 28%, WR 40%, TE 16%). */
export const TOP_200: Readonly<Record<ReportPosition, number>> = { QB: 32, RB: 56, WR: 80, TE: 32 };
export type PoolGroup = "top200" | "deep";
const GROUP_LABEL: Record<PoolGroup, string> = { top200: "top 200", deep: "deep (past the top 200)" };

/** Tier breaks inside a position (rank = the table's average projection that week; players nobody
 *  projected rank last). The deep tiers end at RB 80, WR 100, TE 50 (the user's first numbers), then
 *  everyone else who played: the waiver wire. A deep tier's misses are smaller in points because its
 *  players score less, so compare sources within a tier, not one tier against another. */
export const DEPTH_TIERS: Readonly<Record<ReportPosition, readonly number[]>> = { QB: [12, 24], RB: [24, 48, 80], WR: [36, 72, 100], TE: [12, 24, 50] };

export interface Tier {
  from: number;
  /** Null = to the bottom of the pool. */
  to: number | null;
}

export function tiersFor(position: ReportPosition): Tier[] {
  const out: Tier[] = [];
  let from = 1;
  for (const to of DEPTH_TIERS[position]) {
    out.push({ from, to });
    from = to + 1;
  }
  out.push({ from, to: null });
  return out;
}

export const tierLabel = (t: Tier) => (t.to == null ? `ranks ${t.from}+` : `ranks ${t.from}–${t.to}`);
/** Start/sit calls: two players whose average projections (of the two sources) sit within this many points. */
export const DECISION_BAND = 4;
/** "Projected, didn't play": a projection at least this big for a player who didn't play. */
export const SAT_THRESHOLD = 5;
/** Calibration buckets: 0–3, 3–6, … 21–24, 24+. */
export const BUCKET_WIDTH = 3;
export const BUCKET_TOP = 24;

/** The stats graded at each position (when the source projects them). */
export const GRADED_STATS: Readonly<Record<ReportPosition, readonly string[]>> = {
  QB: ["pass_att", "pass_cmp", "pass_yd", "pass_td", "pass_int", "rush_att", "rush_yd", "rush_td"],
  RB: ["rush_att", "rush_yd", "rush_td", "rec_tgt", "rec", "rec_yd", "rec_td"],
  WR: ["rec_tgt", "rec", "rec_yd", "rec_td", "rush_att", "rush_yd"],
  TE: ["rec_tgt", "rec", "rec_yd", "rec_td"],
};

/** Breakout: the next 3 games' usage (attempts + carries + targets) at least this many times the
 *  previous games' and at least BREAKOUT_MIN_GAIN more, with every one of the 3 games up by 2+,
 *  and his rest-of-season points up by BREAKOUT_MIN_POINTS. Needs 3+ earlier games that season. */
export const BREAKOUT_RATIO = 1.5;
export const BREAKOUT_MIN_GAIN = 5;
export const BREAKOUT_MIN_POINTS = 4;

export const isReportPosition = (pos: string | null | undefined): pos is ReportPosition =>
  (REPORT_POSITIONS as readonly string[]).includes(pos ?? "");

export interface ProjectionPoint {
  fpts: number;
  stats?: Record<string, number>;
  p20?: number;
  p80?: number;
  /** Stage 11 (the model's saved ranges): the median, and the spike / dud lines with their chances given he plays
   *  (dud null when not rated). */
  p50?: number;
  spikeLine?: number;
  spike?: number;
  dudLine?: number | null;
  dud?: number | null;
}

export interface GradeRow {
  season: number;
  week: number;
  playerId: string;
  name?: string | null;
  position: ReportPosition;
  /** His first NFL season (K7: rookies graded apart). Undefined = unknown. */
  rookie?: boolean;
  played: boolean;
  /** His real points and line (0 and {} when he didn't play). */
  actual: { fpts: number; stats: Record<string, number> };
  /** Each source's projection, by source id. */
  proj: Partial<Record<string, ProjectionPoint>>;
}

export interface GradedSource {
  id: string;
  label: string;
  /** True when a player the source doesn't list was projected 0 by it (Sleeper lists nearly every
   *  player; a naive average covers everyone with a game). False = the source lists only some
   *  players, so it's graded on the ones it lists. */
  missingAsZero: boolean;
}

const ZERO: ProjectionPoint = { fpts: 0, stats: {} };

/** A source's projection for a row: its own, 0 when it lists everyone, else none. */
export const projectionFor = (row: GradeRow, source: GradedSource): ProjectionPoint | undefined =>
  row.proj[source.id] ?? (source.missingAsZero ? ZERO : undefined);

function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = out.get(k);
    if (list) list.push(item);
    else out.set(k, [item]);
  }
  return out;
}

const weekGroup = (r: GradeRow) => `${r.season}|${r.week}|${r.position}`;

/** A pool cap: a position's top N each week by any source's projection (a position left out = everyone). */
export type PoolDepth = Partial<Record<ReportPosition, number>>;

/** Played rows, all of them, or with a cap only those in their position's top N that week by any source's projection. */
export function relevantRows(
  rows: readonly GradeRow[],
  sources: readonly GradedSource[],
  depth: Readonly<PoolDepth> | null = null
): GradeRow[] {
  const keep = new Set<GradeRow>();
  for (const group of groupBy(rows.filter((r) => r.played), weekGroup).values()) {
    const d = depth?.[group[0].position];
    if (d == null) {
      group.forEach((r) => keep.add(r));
      continue;
    }
    for (const s of sources) {
      group
        .filter((r) => (projectionFor(r, s)?.fpts ?? 0) > 0)
        .sort((a, b) => projectionFor(b, s)!.fpts - projectionFor(a, s)!.fpts)
        .slice(0, d)
        .forEach((r) => keep.add(r));
    }
  }
  return rows.filter((r) => keep.has(r));
}

// ── Point accuracy ───────────────────────────────────────────

export interface PointAccuracy {
  n: number;
  mae: number;
  rmse: number;
  /** Mean projection − real (> 0 = too high). */
  bias: number;
  /** real = intercept + slope × projection (least squares). Null with < 3 rows or no spread. */
  slope: number | null;
  intercept: number | null;
  /** Pearson correlation. */
  r: number | null;
}

export function pointAccuracy(pairs: readonly { p: number; a: number }[]): PointAccuracy {
  const n = pairs.length;
  if (n === 0) return { n: 0, mae: 0, rmse: 0, bias: 0, slope: null, intercept: null, r: null };
  let abs = 0, sq = 0, diff = 0, sp = 0, sa = 0;
  for (const { p, a } of pairs) {
    abs += Math.abs(p - a);
    sq += (p - a) ** 2;
    diff += p - a;
    sp += p;
    sa += a;
  }
  const mp = sp / n;
  const ma = sa / n;
  let cov = 0, vp = 0, va = 0;
  for (const { p, a } of pairs) {
    cov += (p - mp) * (a - ma);
    vp += (p - mp) ** 2;
    va += (a - ma) ** 2;
  }
  const slope = n >= 3 && vp > 0 ? cov / vp : null;
  return {
    n,
    mae: abs / n,
    rmse: Math.sqrt(sq / n),
    bias: diff / n,
    slope,
    intercept: slope == null ? null : ma - slope * mp,
    r: n >= 3 && vp > 0 && va > 0 ? cov / Math.sqrt(vp * va) : null,
  };
}

/** Ranks (1 = smallest), ties sharing their average rank. */
function ranks(values: readonly number[]): number[] {
  const idx = values.map((v, i) => [v, i] as const).sort((x, y) => x[0] - y[0]);
  const out = new Array<number>(values.length);
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) out[idx[k][1]] = avg;
    i = j + 1;
  }
  return out;
}

export function spearman(p: readonly number[], a: readonly number[]): number | null {
  if (p.length < 3) return null;
  const rp = ranks(p);
  const ra = ranks(a);
  return pointAccuracy(rp.map((x, i) => ({ p: x, a: ra[i] }))).r;
}

export interface CalibrationBucket {
  from: number;
  /** Null = open top bucket. */
  to: number | null;
  n: number;
  meanProj: number;
  meanActual: number;
}

/** Projections in BUCKET_WIDTH-point bins (below 0 joins the first, BUCKET_TOP+ is one open bin). */
export function calibrationBuckets(pairs: readonly { p: number; a: number }[]): CalibrationBucket[] {
  const bins = new Map<number, { n: number; sp: number; sa: number }>();
  for (const { p, a } of pairs) {
    const from = p >= BUCKET_TOP ? BUCKET_TOP : Math.max(0, Math.floor(p / BUCKET_WIDTH) * BUCKET_WIDTH);
    const bin = bins.get(from) ?? { n: 0, sp: 0, sa: 0 };
    bin.n++;
    bin.sp += p;
    bin.sa += a;
    bins.set(from, bin);
  }
  return [...bins.entries()]
    .sort((x, y) => x[0] - y[0])
    .map(([from, b]) => ({ from, to: from >= BUCKET_TOP ? null : from + BUCKET_WIDTH, n: b.n, meanProj: b.sp / b.n, meanActual: b.sa / b.n }));
}

// ── One source on one set of rows ────────────────────────────

export interface StatAccuracy {
  n: number;
  mae: number;
  bias: number;
}

export interface SourceGrade extends PointAccuracy {
  /** Order within position: Spearman per week-position (5+ players), averaged by players. */
  rankCorr: number | null;
  buckets: CalibrationBucket[];
  /** Per-stat misses for the stats this source projects (position slices only). */
  stats: Record<string, StatAccuracy>;
  /** Share of real points under its 20th / over its 80th percentile (null = no ranges); stage 11: under its median
   *  (null when the ranges have none). Want 20% / 20% / 50%. */
  range: { n: number; below: number; above: number; belowMedian: number | null } | null;
  /** Stage 11: spikes and duds, the average chance said vs how often it happened (null = no spike / dud odds). */
  spikeDud: { spikes: OddsCheck; duds: OddsCheck | null } | null;
}

/** A set of chances next to what happened: n rows, the average chance said, the share that happened. */
export interface OddsCheck {
  n: number;
  said: number;
  happened: number;
}

/** Spike / dud odds said vs happened (rows with a spike line; duds only where rated). */
export function oddsChecks(rows: readonly { a: number; p: ProjectionPoint }[]): { spikes: OddsCheck; duds: OddsCheck | null } | null {
  const spiked = rows.filter((r) => r.p.spikeLine != null && r.p.spike != null);
  if (spiked.length === 0) return null;
  const rated = spiked.filter((r) => r.p.dudLine != null && r.p.dud != null);
  const check = (list: typeof spiked, said: (p: ProjectionPoint) => number, hit: (r: (typeof spiked)[number]) => boolean): OddsCheck => ({
    n: list.length, said: list.reduce((s, r) => s + said(r.p), 0) / list.length, happened: list.filter(hit).length / list.length,
  });
  return {
    spikes: check(spiked, (p) => p.spike!, (r) => r.a >= r.p.spikeLine!),
    duds: rated.length ? check(rated, (p) => p.dud!, (r) => r.a < r.p.dudLine!) : null,
  };
}

function gradeSource(
  rows: readonly GradeRow[],
  source: GradedSource,
  statKeys: readonly string[],
  reported: ReadonlySet<string>
): SourceGrade {
  const pairs = rows.map((r) => ({ p: projectionFor(r, source)!.fpts, a: r.actual.fpts }));
  const acc = pointAccuracy(pairs);

  let corrSum = 0, corrN = 0;
  for (const group of groupBy(rows, weekGroup).values()) {
    if (group.length < 5) continue;
    const rho = spearman(group.map((r) => projectionFor(r, source)!.fpts), group.map((r) => r.actual.fpts));
    if (rho != null) {
      corrSum += rho * group.length;
      corrN += group.length;
    }
  }

  const stats: Record<string, StatAccuracy> = {};
  for (const key of statKeys) {
    if (!reported.has(key)) continue;
    let abs = 0, diff = 0;
    for (const r of rows) {
      const p = projectionFor(r, source)!.stats?.[key] ?? 0;
      const a = r.actual.stats[key] ?? 0;
      abs += Math.abs(p - a);
      diff += p - a;
    }
    if (rows.length > 0) stats[key] = { n: rows.length, mae: abs / rows.length, bias: diff / rows.length };
  }

  const ranged = rows.filter((r) => {
    const p = projectionFor(r, source)!;
    return p.p20 != null && p.p80 != null;
  });
  const withMedian = ranged.filter((r) => projectionFor(r, source)!.p50 != null);
  const range = ranged.length === 0 ? null : {
    n: ranged.length,
    below: ranged.filter((r) => r.actual.fpts < projectionFor(r, source)!.p20!).length / ranged.length,
    above: ranged.filter((r) => r.actual.fpts > projectionFor(r, source)!.p80!).length / ranged.length,
    belowMedian: withMedian.length ? withMedian.filter((r) => r.actual.fpts < projectionFor(r, source)!.p50!).length / withMedian.length : null,
  };

  return {
    ...acc,
    rankCorr: corrN > 0 ? corrSum / corrN : null,
    buckets: calibrationBuckets(pairs),
    stats,
    range,
    spikeDud: oddsChecks(rows.map((r) => ({ a: r.actual.fpts, p: projectionFor(r, source)! }))),
  };
}

// ── Start/sit head to head ───────────────────────────────────

export interface HeadToHead {
  a: string;
  b: string;
  /** Start/sit questions the two called differently. */
  pairs: number;
  /** Share a's call won (a tie in real points = half). */
  aWon: number;
}

/** Every pair of sources: the start/sit questions they disagree on, and who won them. */
export function headToHead(rows: readonly GradeRow[], sources: readonly GradedSource[], band: number = DECISION_BAND): HeadToHead[] {
  const out: HeadToHead[] = [];
  const groups = [...groupBy(rows, weekGroup).values()];
  for (let x = 0; x < sources.length; x++) {
    for (let y = x + 1; y < sources.length; y++) {
      const A = sources[x];
      const B = sources[y];
      let pairs = 0;
      let won = 0;
      for (const group of groups) {
        const pa = group.map((r) => projectionFor(r, A)!.fpts);
        const pb = group.map((r) => projectionFor(r, B)!.fpts);
        for (let i = 0; i < group.length; i++) {
          for (let j = i + 1; j < group.length; j++) {
            const da = pa[i] - pa[j];
            const db = pb[i] - pb[j];
            if (!(da * db < 0)) continue;
            if (Math.abs((pa[i] + pb[i]) / 2 - (pa[j] + pb[j]) / 2) > band) continue;
            pairs++;
            const real = group[i].actual.fpts - group[j].actual.fpts;
            won += real === 0 ? 0.5 : (da > 0) === (real > 0) ? 1 : 0;
          }
        }
      }
      out.push({ a: A.id, b: B.id, pairs, aWon: pairs > 0 ? won / pairs : 0 });
    }
  }
  return out;
}

// ── Breakout catch-up ────────────────────────────────────────

export interface BreakoutEvent {
  season: number;
  playerId: string;
  name: string | null;
  position: ReportPosition;
  /** The first game of the new role. */
  week: number;
  oldUsage: number;
  /** The 3 games that flagged it. */
  newUsage: number;
  oldPoints: number;
  /** His average from that game to the end of his season. */
  newPoints: number;
}

const usage = (stats: Record<string, number>) => (stats.pass_att ?? 0) + (stats.rush_att ?? 0) + (stats.rec_tgt ?? 0);
const mean = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

/** Each player-season's first usage jump that held for 3 games (played rows only). */
export function findBreakouts(rows: readonly GradeRow[]): BreakoutEvent[] {
  const events: BreakoutEvent[] = [];
  const seasons = groupBy(rows.filter((r) => r.played), (r) => `${r.season}|${r.playerId}`);
  for (const games of seasons.values()) {
    games.sort((a, b) => a.week - b.week);
    for (let i = 3; i + 3 <= games.length; i++) {
      const before = games.slice(Math.max(0, i - 4), i);
      const after = games.slice(i, i + 3);
      const oldUsage = mean(before.map((g) => usage(g.actual.stats)));
      const afterUsage = after.map((g) => usage(g.actual.stats));
      const newUsage = mean(afterUsage);
      if (newUsage < Math.max(BREAKOUT_RATIO * oldUsage, oldUsage + BREAKOUT_MIN_GAIN)) continue;
      if (Math.min(...afterUsage) < oldUsage + 2) continue;
      const oldPoints = mean(before.map((g) => g.actual.fpts));
      const newPoints = mean(games.slice(i).map((g) => g.actual.fpts));
      if (newPoints - oldPoints < BREAKOUT_MIN_POINTS) continue;
      const g = games[i];
      events.push({ season: g.season, playerId: g.playerId, name: g.name ?? null, position: g.position, week: g.week, oldUsage, newUsage, oldPoints, newPoints });
      break;
    }
  }
  return events.sort((a, b) => a.season - b.season || a.week - b.week || a.playerId.localeCompare(b.playerId));
}

export interface BreakoutGrade {
  /** Events this source could be graded on (it listed the player for the first game). */
  events: number;
  /** Projection already halfway to the new level for the first game (from the news). */
  caughtAt0: number;
  within1: number;
  within2: number;
  /** Never got halfway before his season ended. */
  notCaught: number;
  /** Median games to get halfway (null when most never did). */
  medianLag: number | null;
}

export function gradeBreakouts(rows: readonly GradeRow[], events: readonly BreakoutEvent[], source: GradedSource): BreakoutGrade {
  const byPlayerSeason = groupBy(rows.filter((r) => r.played), (r) => `${r.season}|${r.playerId}`);
  const lags: number[] = [];
  for (const e of events) {
    const games = (byPlayerSeason.get(`${e.season}|${e.playerId}`) ?? []).filter((g) => g.week >= e.week).sort((a, b) => a.week - b.week);
    if (games.length === 0 || projectionFor(games[0], source) === undefined) continue;
    const target = e.oldPoints + 0.5 * (e.newPoints - e.oldPoints);
    const k = games.findIndex((g) => (projectionFor(g, source)?.fpts ?? -Infinity) >= target);
    lags.push(k < 0 ? Infinity : k);
  }
  const sorted = [...lags].sort((a, b) => a - b);
  const median = sorted.length === 0 ? null : sorted[Math.floor((sorted.length - 1) / 2)];
  return {
    events: lags.length,
    caughtAt0: lags.filter((l) => l === 0).length,
    within1: lags.filter((l) => l <= 1).length,
    within2: lags.filter((l) => l <= 2).length,
    notCaught: lags.filter((l) => l === Infinity).length,
    medianLag: median == null || median === Infinity ? null : median,
  };
}

// ── The card ─────────────────────────────────────────────────

export type Cohort = "rookies" | "veterans";

export interface GradeSlice {
  season: number | null;
  position: ReportPosition | null;
  /** Rookies or veterans only (null = both). */
  cohort: Cohort | null;
  /** One depth tier of the position (null = the whole pool). */
  tier: Tier | null;
  /** The top 200 or the rest (null = the whole pool). */
  group: PoolGroup | null;
  n: number;
  grades: Record<string, SourceGrade>;
  headToHead: HeadToHead[];
}

export interface ReportCard {
  sources: GradedSource[];
  /** The pool cap, or null = every player who played. */
  depth: PoolDepth | null;
  band: number;
  counts: { played: number; relevant: number; graded: number };
  /** Relevant rows each source lists (missingAsZero sources: all of them). */
  coverage: Record<string, number>;
  slices: GradeSlice[];
  /** Projected SAT_THRESHOLD+ for a player who didn't play. */
  sat: Record<string, { n: number; meanProj: number }>;
  breakouts: { events: number; bySource: Record<string, BreakoutGrade> };
}

export interface ReportOptions {
  /** Cap the pool (default: every player who played). */
  depth?: Readonly<PoolDepth> | null;
  band?: number;
}

/** Grades every source on the same player-weeks (see the header for which ones count). */
export function buildReportCard(rows: readonly GradeRow[], sources: readonly GradedSource[], opts: ReportOptions = {}): ReportCard {
  const depth = opts.depth && Object.keys(opts.depth).length > 0 ? { ...opts.depth } : null;
  const band = opts.band ?? DECISION_BAND;
  const relevant = relevantRows(rows, sources, depth);
  const graded = relevant.filter((r) => sources.every((s) => projectionFor(r, s) !== undefined));

  const reported = new Map<string, Set<string>>();
  for (const s of sources) {
    const keys = new Set<string>();
    for (const r of rows) for (const [k, v] of Object.entries(r.proj[s.id]?.stats ?? {})) if (v) keys.add(k);
    reported.set(s.id, keys);
  }

  const seasons = [...new Set(graded.map((r) => r.season))].sort((a, b) => a - b);
  const slices: GradeSlice[] = [];
  // Each graded row's rank at his position that week by the table's average projection (depth tiers).
  const rankOf = new Map<GradeRow, number>();
  const avgProj = (r: GradeRow) => sources.reduce((sum, src) => sum + projectionFor(r, src)!.fpts, 0) / sources.length;
  for (const group of groupBy(graded, weekGroup).values()) {
    [...group].sort((a, b) => avgProj(b) - avgProj(a)).forEach((r, i) => rankOf.set(r, i + 1));
  }

  const inTop200 = (r: GradeRow) => rankOf.get(r)! <= TOP_200[r.position];

  interface SliceKey { season?: number | null; position?: ReportPosition | null; cohort?: Cohort | null; tier?: Tier | null; group?: PoolGroup | null }
  const addSlice = ({ season = null, position = null, cohort = null, tier = null, group = null }: SliceKey) => {
    const subset = graded.filter((r) => (season == null || r.season === season) && (position == null || r.position === position)
      && (cohort == null || (cohort === "rookies" ? r.rookie === true : r.rookie === false))
      && (tier == null || (rankOf.get(r)! >= tier.from && (tier.to == null || rankOf.get(r)! <= tier.to)))
      && (group == null || (group === "top200") === inTop200(r)));
    if (subset.length === 0) return;
    const statKeys = position ? GRADED_STATS[position] : [];
    const grades: Record<string, SourceGrade> = {};
    for (const s of sources) grades[s.id] = gradeSource(subset, s, statKeys, reported.get(s.id)!);
    slices.push({ season, position, cohort, tier, group, n: subset.length, grades, headToHead: headToHead(subset, sources, band) });
  };
  for (const group of ["top200", null, "deep"] as const) {
    addSlice({ group });
    for (const position of REPORT_POSITIONS) addSlice({ group, position });
  }
  for (const position of REPORT_POSITIONS) for (const tier of tiersFor(position)) addSlice({ position, tier });
  if (graded.some((r) => r.rookie !== undefined)) {
    for (const cohort of ["rookies", "veterans"] as const) {
      addSlice({ group: "top200", cohort });
      for (const position of REPORT_POSITIONS) addSlice({ group: "top200", cohort, position });
    }
  }
  if (seasons.length > 1) {
    for (const season of seasons) {
      addSlice({ group: "top200", season });
      for (const position of REPORT_POSITIONS) addSlice({ group: "top200", season, position });
    }
  }

  const coverage: Record<string, number> = {};
  const sat: Record<string, { n: number; meanProj: number }> = {};
  for (const s of sources) {
    coverage[s.id] = relevant.filter((r) => projectionFor(r, s) !== undefined).length;
    const missed = rows.filter((r) => !r.played && (r.proj[s.id]?.fpts ?? 0) >= SAT_THRESHOLD);
    sat[s.id] = { n: missed.length, meanProj: missed.length ? mean(missed.map((r) => r.proj[s.id]!.fpts)) : 0 };
  }

  const events = findBreakouts(rows);
  const bySource: Record<string, BreakoutGrade> = {};
  for (const s of sources) bySource[s.id] = gradeBreakouts(rows, events, s);

  return {
    sources: [...sources],
    depth,
    band,
    counts: { played: rows.filter((r) => r.played).length, relevant: relevant.length, graded: graded.length },
    coverage,
    slices,
    sat,
    breakouts: { events: events.length, bySource },
  };
}

// ── Text tables (scripts, logs) ──────────────────────────────

const fmt = (x: number | null | undefined, digits = 2) => (x == null || !Number.isFinite(x) ? "–" : x.toFixed(digits));

/** One slice as a fixed-width table: a line per source. */
export function formatSlice(card: ReportCard, slice: GradeSlice): string {
  const title = `${slice.group ? `${GROUP_LABEL[slice.group]} · ` : "everyone · "}${slice.season ?? "all seasons"} · ${slice.position ?? "all positions"}${slice.tier ? ` · ${tierLabel(slice.tier)}` : ""}${slice.cohort ? ` · ${slice.cohort}` : ""} · ${slice.n} player-weeks`;
  const head = "source".padEnd(18) + ["MAE", "RMSE", "bias", "slope", "r", "order"].map((h) => h.padStart(10)).join("");
  const lines = card.sources.map((s) => {
    const g = slice.grades[s.id];
    return s.label.slice(0, 17).padEnd(18) + [fmt(g.mae), fmt(g.rmse), fmt(g.bias), fmt(g.slope), fmt(g.r), fmt(g.rankCorr)]
      .map((v) => v.padStart(10)).join("");
  });
  const label = (id: string) => card.sources.find((s) => s.id === id)?.label ?? id;
  const h2h = slice.headToHead
    .filter((h) => h.pairs > 0)
    .map((h) => `  start/sit: ${label(h.a)} ${(h.aWon * 100).toFixed(1)}% vs ${label(h.b)} ${((1 - h.aWon) * 100).toFixed(1)}% on ${h.pairs} calls they split`);
  return [title, head, ...lines, ...h2h].join("\n");
}

/** The per-stat misses of one position slice, a line per source. */
export function formatStatSlice(card: ReportCard, slice: GradeSlice): string {
  if (!slice.position) return "";
  const keys = GRADED_STATS[slice.position];
  const head = "  stat MAE".padEnd(18) + keys.map((k) => k.padStart(10)).join("");
  const lines = card.sources.map((s) => "  " + s.label.slice(0, 15).padEnd(16) + keys.map((k) => fmt(slice.grades[s.id].stats[k]?.mae).padStart(10)).join(""));
  return [head, ...lines].join("\n");
}

/** The whole card as text: every slice, per-stat misses by position, breakouts, sat, calibration. */
export function formatReportCard(card: ReportCard): string {
  const out: string[] = [];
  out.push(`Played ${card.counts.played} · relevant ${card.counts.relevant} · graded ${card.counts.graded} player-weeks`);
  const pool = card.depth
    ? `top ${REPORT_POSITIONS.map((p) => `${p} ${card.depth?.[p] ?? "all"}`).join(" / ")} by any source's projection`
    : "every player who played";
  out.push(`Pool = ${pool}; top 200 = ${REPORT_POSITIONS.map((p) => `${p} ${TOP_200[p]}`).join(" / ")} a week by the table's average projection; start/sit calls within ${card.band} pts`);
  out.push(`Listed (of the relevant): ${card.sources.map((s) => `${s.label} ${card.coverage[s.id]}`).join(" · ")}`);
  for (const slice of card.slices) {
    out.push("");
    out.push(formatSlice(card, slice));
    if (slice.position && slice.group === "top200" && slice.season == null && slice.cohort == null) out.push(formatStatSlice(card, slice));
  }
  out.push("");
  out.push(`Breakouts (usage jump held 3 games): ${card.breakouts.events} events; games until the projection got halfway to his rest-of-season level`);
  for (const s of card.sources) {
    const b = card.breakouts.bySource[s.id];
    out.push(`  ${s.label.slice(0, 15).padEnd(16)} graded ${b.events} · at game 0: ${b.caughtAt0} · by game 1: ${b.within1} · by game 2: ${b.within2} · never: ${b.notCaught} · median ${b.medianLag ?? "–"}`);
  }
  out.push("");
  out.push(`Projected ${SAT_THRESHOLD}+ but didn't play:`);
  for (const s of card.sources) out.push(`  ${s.label.slice(0, 15).padEnd(16)} ${card.sat[s.id].n} (avg ${card.sat[s.id].meanProj.toFixed(1)} pts)`);
  const all = card.slices[0];
  if (all) {
    out.push("");
    out.push("Calibration (top 200): projection bucket → avg projection / avg real (rows)");
    for (const s of card.sources) {
      out.push(`  ${s.label.slice(0, 15).padEnd(16)} ` + all.grades[s.id].buckets
        .map((b) => `${b.from}${b.to == null ? "+" : `–${b.to}`}: ${b.meanProj.toFixed(1)}/${b.meanActual.toFixed(1)} (${b.n})`).join("  "));
    }
  }
  return out.join("\n");
}
