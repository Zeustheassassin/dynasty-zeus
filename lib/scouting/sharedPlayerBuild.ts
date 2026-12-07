// Builds a WR's shared player page (lib/scouting/sharedPlayer.ts) from the numbers
// the app already holds: the per-game route cells (migration 058: route, coverage,
// routes run, routes open) and the tagged routes (064, for the Double tag).
//
// One source for every count on the page, so a row always adds up to its total:
// his routes in his sample games (sampleGames.ts), which is what the Charts tab,
// the Analysis table and the prospect report read. Checked against
// prospect_route_stats on 2026-12-07: the cells give every WR's routes by route
// and by coverage exactly (the view only leaves out routes with no coverage
// marked, which the page counts apart).
//
// Coverage as the boards and the report count it: press is a kind of man, so Man
// holds both and Press is press alone; Double is a route charted Double plus any
// route tagged Double on top of its coverage (migration 072), so those sit in
// their own coverage's column too.
//
// Colours: thirds against every charted WR with enough routes in the same box
// (computeRadarTier, the Charts tab's rule). Percentiles against coverage are the
// prospect report's own (wrOverview + percentileRanks), so the page and the
// report can't disagree.

import type { ProspectWithStats, RouteType, ScoutingGame } from "../types";
import { parseTagCells, type ProspectGameRouteCellsRow, type ProspectGameRouteTagCellsRow } from "./aggregateMerge";
import { PERCENTILE_MIN_POOL, percentileRanks, wrOverview, type OverviewPage } from "./overviewStats";
import { computeRadarTier } from "./radarTier";
import { inSample, setAsideGameIds } from "./sampleGames";
import {
  CELL_TIER_MIN, OVERALL_RANK_MIN, ROUTE_TIER_MIN, SHARED_COVERAGES, SHARED_ROUTES,
  type SharedCoverageKey, type SharedPlayerReport, type SharedRouteRow,
} from "./sharedPlayer";

export interface SharedPlayerInputs {
  prospects: readonly ProspectWithStats[];
  /** prospect_game_route_cells (migration 058). */
  gameCells: readonly ProspectGameRouteCellsRow[];
  /** prospect_game_route_tag_cells (migration 064). */
  tagCells: readonly ProspectGameRouteTagCellsRow[];
  games: readonly Pick<ScoutingGame, "id" | "count_in_sample">[];
}

interface Count { n: number; open: number }
type ByCoverage = Record<SharedCoverageKey, Count>;

/** One WR's routes in his sample games, by route and by coverage. */
export interface PlayerRouteCounts {
  /** Games with at least one charted route. */
  games: number;
  total: Count;
  /** Routes with no coverage marked. */
  unmarked: number;
  byRoute: Map<RouteType, { all: Count; cov: ByCoverage }>;
  cov: ByCoverage;
}

const ROUTES = new Set<string>(SHARED_ROUTES);
const zero = (): Count => ({ n: 0, open: 0 });
const zeroCov = (): ByCoverage => ({ man: zero(), zone: zero(), press: zero(), double: zero() });
const add = (c: Count, n: number, open: number) => { c.n += n; c.open += open; };
const rate = (c: Count) => (c.n > 0 ? (c.open / c.n) * 100 : 0);

/** Every prospect's routes by route and coverage, over the games in his sample. */
export function routeCountsByProspect(
  { gameCells, tagCells, games }: Pick<SharedPlayerInputs, "gameCells" | "tagCells" | "games">,
): Map<string, PlayerRouteCounts> {
  const aside = setAsideGameIds(games);
  const out = new Map<string, PlayerRouteCounts>();
  const of = (id: string): PlayerRouteCounts => {
    let c = out.get(id);
    if (!c) { c = { games: 0, total: zero(), unmarked: 0, byRoute: new Map(), cov: zeroCov() }; out.set(id, c); }
    return c;
  };
  const routeOf = (c: PlayerRouteCounts, raw: string) => {
    // A route type the tree doesn't know (none charted so far) counts with Other.
    const route = (ROUTES.has(raw) ? raw : "other") as RouteType;
    let r = c.byRoute.get(route);
    if (!r) { r = { all: zero(), cov: zeroCov() }; c.byRoute.set(route, r); }
    return r;
  };

  for (const row of inSample(gameCells, aside)) {
    let any = false;
    for (const [key, counts] of Object.entries(row.cells ?? {})) {
      const parts = key.split("|");
      if (parts.length !== 4 || !Array.isArray(counts)) continue;
      const [n, open] = counts;
      if (!(n > 0)) continue;
      any = true;
      const c = of(row.prospect_id);
      const r = routeOf(c, parts[0]);
      add(c.total, n, open);
      add(r.all, n, open);
      const coverage = parts[1];
      const into = (k: SharedCoverageKey) => { add(c.cov[k], n, open); add(r.cov[k], n, open); };
      if (coverage === "man") into("man");
      else if (coverage === "press") { into("man"); into("press"); }
      else if (coverage === "zone") into("zone");
      else if (coverage === "double") into("double");
      else c.unmarked += n;
    }
    if (any) of(row.prospect_id).games += 1;
  }

  // Routes tagged Double on top of their coverage (072). One charted as Double coverage is already counted above.
  for (const row of inSample(tagCells, aside)) {
    for (const t of parseTagCells(row.cells)) {
      if (!t.double_coverage || t.coverage === "double") continue;
      const c = out.get(row.prospect_id);
      if (!c) continue;
      add(c.cov.double, t.n, t.open);
      add(routeOf(c, t.route_type).cov.double, t.n, t.open);
    }
  }
  return out;
}

/** Where `mine` ranks among `all` (his own value included): percentileRanks' rule (mid-rank, 1–99, a pool of 10). */
function midRank(mine: number, all: readonly number[]): number | null {
  if (all.length < PERCENTILE_MIN_POOL) return null;
  let worse = 0, tied = -1; // his own value is in `all`
  for (const v of all) {
    if (v < mine) worse++;
    else if (v === mine) tied++;
  }
  const p = ((worse + tied / 2) / (all.length - 1)) * 100;
  return Math.max(1, Math.min(99, Math.round(p)));
}

/**
 * The shared page of every WR with charted routes (open or not charted on each), by prospect id.
 * A WR whose games only carry counts (a paste import with no open data) has none.
 */
export function buildSharedPlayerReports(inputs: SharedPlayerInputs): Map<string, SharedPlayerReport> {
  const counts = routeCountsByProspect(inputs);
  const wrs = inputs.prospects.filter((p) => p.position === "WR");
  const pool = wrs.filter((p) => p.has_charted_open_data && (counts.get(p.id)?.total.n ?? 0) > 0);

  // What each WR's box reads, for the thirds: a route's success rate and share, and a route against a coverage.
  const routeRates = new Map<string, number[]>();
  const routeShares = new Map<string, number[]>();
  const cellRates = new Map<string, number[]>();
  const push = (m: Map<string, number[]>, k: string, v: number) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
  for (const p of pool) {
    const c = counts.get(p.id)!;
    for (const [route, r] of c.byRoute) {
      if (r.all.n >= ROUTE_TIER_MIN) {
        push(routeRates, route, rate(r.all));
        push(routeShares, route, (r.all.n / c.total.n) * 100);
      }
      for (const k of SHARED_COVERAGES) if (r.cov[k].n >= CELL_TIER_MIN) push(cellRates, `${route}|${k}`, rate(r.cov[k]));
    }
  }

  // Against coverage: the prospect report's percentiles, from its own pages (PFF's numbers aren't read here).
  const pages = new Map<string, OverviewPage>(wrs.map((p) => [p.id, wrOverview(p, {}, null)]));
  const ranks = percentileRanks(pages);
  const overallPool = pool.filter((p) => counts.get(p.id)!.total.n >= OVERALL_RANK_MIN).map((p) => rate(counts.get(p.id)!.total));

  const out = new Map<string, SharedPlayerReport>();
  for (const p of pool) {
    const c = counts.get(p.id)!;
    const routeRows: SharedRouteRow[] = SHARED_ROUTES.map((route) => {
      const r = c.byRoute.get(route) ?? { all: zero(), cov: zeroCov() };
      const ranked = r.all.n >= ROUTE_TIER_MIN;
      const cell = (k: SharedCoverageKey) => ({
        n: r.cov[k].n, open: r.cov[k].open,
        tier: r.cov[k].n >= CELL_TIER_MIN ? computeRadarTier(rate(r.cov[k]), cellRates.get(`${route}|${k}`) ?? []) : "none" as const,
      });
      return {
        route, n: r.all.n, open: r.all.open,
        tier: ranked ? computeRadarTier(rate(r.all), routeRates.get(route) ?? []) : "none",
        shareTier: ranked ? computeRadarTier((r.all.n / c.total.n) * 100, routeShares.get(route) ?? []) : "none",
        cov: { man: cell("man"), zone: cell("zone"), press: cell("press"), double: cell("double") },
      };
    });
    out.set(p.id, {
      name: p.name,
      pos: p.position,
      school: p.school ?? "",
      classYear: p.draft_class_year ?? null,
      jersey: p.jersey_number || null,
      ht: p.height || null,
      wt: p.weight ?? null,
      games: c.games,
      routes: c.total.n,
      open: c.total.open,
      pctile: c.total.n >= OVERALL_RANK_MIN ? midRank(rate(c.total), overallPool) : null,
      unmarked: c.unmarked,
      routeRows,
      coverage: SHARED_COVERAGES.map((key) => ({
        key, n: c.cov[key].n, open: c.cov[key].open, pctile: ranks.get(`cv_${key}`)?.get(p.id) ?? null,
      })),
    });
  }
  return out;
}
