// ============================================================
// Player comps C4: how the "projects like" numbers are measured
// (lib/scouting/compProjection.ts). The method only; the runner that reads
// the charting is fit-comp-projection.ts.
// ============================================================
// The same half test as the "used like" side (compsFit.ts), on a prospect's
// role buckets instead of his usage: his games are dealt at random into two
// halves and his buckets worked out on each. A reading (a role's match %, or a
// skill under it) is the player as far as his own two halves agree more than
// two prospects' halves do:
//
//   half reliability = 1 - (his own halves' squared gap / two prospects')
//   at the full sample = 2r / (1 + r)   (twice the games)
//
// Under MIN_RELIABILITY at the full sample a reading is not read; nor when
// under MIN_MEASURED_SHARE of the pool has it in both halves. Each of the two
// groups (projected role, how he wins) counts once, a reading inside its
// group as far as it is reliable.
// ============================================================
import { COMP_MIN_POOL, matchFromDistance, type CompPosition } from "../../lib/scouting/playerComps";
import {
  PROJECTION_GROUPS, projectionDistance, projectionMeasures, type ProjectionGroup, type ProjectionModel,
} from "../../lib/scouting/compProjection";
import { MIN_MEASURED_SHARE, MIN_RELIABILITY, median, seeded } from "./compsFit";
import {
  buildProspectsWithStats, type ProspectGameAlignmentRow, type ProspectGameRouteCellsRow, type ProspectGameRouteTagCellsRow,
  type ProspectRouteStatsRow, type WRDifficultyModel,
} from "../../lib/scouting/aggregateMerge";
import { buildPffTotals } from "../../lib/pff/totals";
import type { PffGameRow, PffSeasonRow } from "../../lib/pff/stats";
import { computeRoleFits } from "../../lib/scouting/roleFits";
import type { RoleFit } from "../../lib/scouting/roleFit";
import type { Prospect, QBPlay, RBPlay, ScoutingGame, TEPlay } from "../../lib/types";

/** A prospect's readings (compProjection.ts projectionValues). */
export type Values = Readonly<Record<string, number>>;
/** One deal at one position: every prospect's readings on each half of his games (only those with buckets on both). */
export interface HalfDeal { a: ReadonlyMap<string, Values>; b: ReadonlyMap<string, Values> }

export interface ProjectionMeasured {
  key: string;
  group: ProjectionGroup;
  /** Prospects with the reading in both halves, a deal's average. */
  players: number;
  /** Mean squared gap between a prospect's own halves, and between two prospects' halves. */
  self: number;
  other: number;
  halfReliability: number;
  /** At the full sample. */
  reliability: number;
}

const both = (deal: HalfDeal, only?: ReadonlySet<string>): string[] =>
  [...deal.a.keys()].filter((id) => deal.b.has(id) && (!only || only.has(id)));

/** Each reading's reliability over the deals, and the pool (prospects with buckets on both halves, a deal's average). */
export function measureProjection(
  position: CompPosition, deals: readonly HalfDeal[], only?: ReadonlySet<string>,
): { pool: number; measures: ProjectionMeasured[] } {
  const pools = deals.map((d) => both(d, only));
  const pool = pools.reduce((s, ids) => s + ids.length, 0) / Math.max(1, deals.length);
  const measures = projectionMeasures(position).map((m): ProjectionMeasured => {
    let self = 0, nSelf = 0, other = 0, nOther = 0, players = 0;
    deals.forEach((deal, k) => {
      const xs: number[] = [], ys: number[] = [];
      for (const id of pools[k]) {
        const x = deal.a.get(id)![m.key], y = deal.b.get(id)![m.key];
        if (x == null || y == null) continue;
        xs.push(x); ys.push(y);
      }
      const n = xs.length;
      players += n;
      if (n < 3) return;
      let own = 0, sx = 0, sy = 0, sxx = 0, syy = 0;
      for (let i = 0; i < n; i++) { own += (xs[i] - ys[i]) ** 2; sx += xs[i]; sy += ys[i]; sxx += xs[i] ** 2; syy += ys[i] ** 2; }
      // Every a against every b, less the own pairs.
      const cross = n * sxx + n * syy - 2 * sx * sy - own;
      self += own; nSelf += n;
      other += cross; nOther += n * (n - 1);
    });
    const s = nSelf ? self / nSelf : 0, o = nOther ? other / nOther : 0;
    const half = o > 0 ? 1 - s / o : 0;
    return {
      key: m.key, group: m.group, players: players / Math.max(1, deals.length), self: s, other: o,
      halfReliability: half, reliability: half > 0 ? (2 * half) / (1 + half) : 0,
    };
  });
  return { pool, measures };
}

/** Read = reliable enough at the full sample, on enough of the pool. */
export function projectionRead(m: ProjectionMeasured, pool: number): boolean {
  return m.reliability >= MIN_RELIABILITY && m.players >= MIN_MEASURED_SHARE * pool;
}

/** The standard error of each reading's half reliability: every prospect left out in turn. */
export function leaveOneOutProjection(position: CompPosition, deals: readonly HalfDeal[], ids: readonly string[]): Map<string, number> {
  const runs = ids.map((out) => {
    const keep = new Set(ids.filter((id) => id !== out));
    return new Map(measureProjection(position, deals, keep).measures.map((m) => [m.key, m.halfReliability]));
  });
  const se = new Map<string, number>();
  for (const m of projectionMeasures(position)) {
    const xs = runs.map((r) => r.get(m.key) ?? 0);
    const mean = xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
    se.set(m.key, Math.sqrt(((xs.length - 1) / Math.max(1, xs.length)) * xs.reduce((a, x) => a + (x - mean) ** 2, 0)));
  }
  return se;
}

/** The model from the measured readings and the pool's full-sample readings (for each reading's usual gap). */
export function projectionModelFrom(
  position: CompPosition, full: ReadonlyMap<string, Values>, measured: { pool: number; measures: readonly ProjectionMeasured[] },
): ProjectionModel {
  const rows = [...full.values()];
  const read = measured.measures.filter((m) => projectionRead(m, measured.pool));
  const groups = PROJECTION_GROUPS.filter((g) => read.some((m) => m.group === g.key));
  const measures: ProjectionModel["measures"] = {};
  for (const m of measured.measures) {
    const on = read.includes(m);
    const within = read.filter((x) => x.group === m.group).reduce((s, x) => s + x.reliability, 0);
    let gap = 0, pairs = 0;
    for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
      const x = rows[i][m.key], y = rows[j][m.key];
      if (x == null || y == null) continue;
      gap += (x - y) ** 2; pairs++;
    }
    const scale = pairs ? gap / pairs : 0;
    measures[m.key] = { weight: on && within > 0 && scale > 0 ? m.reliability / within / groups.length : 0, scale, reliability: m.reliability };
  }
  const model: ProjectionModel = { fitted: false, typical: 1, measures };
  const dists: number[] = [];
  for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
    const d = projectionDistance(position, model, rows[i], rows[j]);
    if (d) dists.push(d.distance);
  }
  model.typical = dists.length ? median(dists) : 1;
  model.fitted = rows.length >= COMP_MIN_POOL && Object.values(measures).some((m) => m.weight > 0);
  return model;
}

export interface ProjectionIdentified {
  /** Prospect-deals ranked. */
  n: number;
  first: number;
  top3: number;
  meanPlace: number;
  chance: number;
  /** What a prospect's own two halves read with each other (median match). */
  ownMatch: number;
}

/** Profile a prospect from one half and rank everyone's other halves: where does his own come? `modelFor` gives the
 *  numbers to read a prospect with (held out: measured without him); `subjects` limits who is ranked. */
export function identifyProjection(
  position: CompPosition, deals: readonly HalfDeal[], modelFor: (id: string) => ProjectionModel | null, subjects?: ReadonlySet<string>,
): ProjectionIdentified {
  let n = 0, first = 0, top3 = 0, place = 0, chance = 0;
  const own: number[] = [];
  for (const deal of deals) {
    const ids = both(deal);
    for (const id of ids) {
      if (subjects && !subjects.has(id)) continue;
      const model = modelFor(id);
      if (!model) continue;
      const mine = projectionDistance(position, model, deal.a.get(id)!, deal.b.get(id)!);
      if (!mine) continue;
      let ahead = 0, others = 0;
      for (const o of ids) {
        if (o === id) continue;
        const d = projectionDistance(position, model, deal.a.get(id)!, deal.b.get(o)!);
        if (!d) continue;
        others++;
        if (d.distance < mine.distance) ahead++;
      }
      if (!others) continue;
      n++;
      if (ahead === 0) first++;
      if (ahead < 3) top3++;
      place += ahead + 1;
      chance += 1 / (others + 1);
      own.push(matchFromDistance(mine.distance, model.typical));
    }
  }
  return { n, first: n ? first / n : 0, top3: n ? top3 / n : 0, meanPlace: n ? place / n : 0, chance: n ? chance / n : 0, ownMatch: own.length ? median(own) : 0 };
}

/** The same check with every prospect read on numbers measured without him (`folds` groups). */
export function heldOutProjection(
  position: CompPosition, full: ReadonlyMap<string, Values>, deals: readonly HalfDeal[], folds: number, seed = 3,
): ProjectionIdentified {
  const rand = seeded(seed);
  const ids = [...full.keys()].sort().map((id) => ({ id, r: rand() })).sort((a, b) => a.r - b.r).map((x) => x.id);
  const foldOf = new Map(ids.map((id, i) => [id, i % folds]));
  const models: (ProjectionModel | null)[] = [];
  for (let f = 0; f < folds; f++) {
    const train = new Set(ids.filter((id) => foldOf.get(id) !== f));
    const model = projectionModelFrom(position, new Map([...full].filter(([id]) => train.has(id))), measureProjection(position, deals, train));
    models.push(Object.values(model.measures).some((m) => m.weight > 0) ? model : null);
  }
  return identifyProjection(position, deals, (id) => (foldOf.has(id) ? models[foldOf.get(id)!] : null), new Set(ids));
}

// ── The role buckets, offline ────────────────────────────────

/** What roleFits.ts reads, as compsData.ts saves it. */
export interface RoleSources {
  prospects: Prospect[];
  games: ScoutingGame[];
  routeStats: ProspectRouteStatsRow[];
  pffGames: PffGameRow[];
  pffSeasons: PffSeasonRow[];
  rbPlays: RBPlay[];
  qbPlays: QBPlay[];
  tePlays: TEPlay[];
  routeCells: ProspectGameRouteCellsRow[];
  alignment: ProspectGameAlignmentRow[];
  routeTagCells: ProspectGameRouteTagCellsRow[];
}

/**
 * Every prospect's role buckets over the games `keep` lets through, worked out as the Scouting hub does
 * (buildProspectsWithStats for the WRs, roleFits.ts for the rest, PFF over the same games). The WR difficulty model
 * is the caller's (fitted on every game), so a half of the games is judged against the same baseline; the RB, QB and
 * TE models are refitted on the plays kept, as their code fits them on what it is given.
 */
export function roleFitsOver(src: RoleSources, wrModel: WRDifficultyModel, keep: (gameId: string) => boolean = () => true): Map<string, RoleFit> {
  const games = src.games.filter((g) => keep(g.id));
  const byGame = <T extends { game_id: string }>(rows: readonly T[]): T[] => rows.filter((r) => keep(r.game_id));
  const pff = buildPffTotals(games, src.pffGames, src.pffSeasons);
  const withStats = buildProspectsWithStats(
    src.prospects, src.routeStats, byGame(src.routeCells), games, {}, wrModel, byGame(src.alignment), byGame(src.routeTagCells), pff,
  );
  return computeRoleFits(withStats, games, byGame(src.rbPlays), byGame(src.qbPlays), byGame(src.tePlays), pff);
}
