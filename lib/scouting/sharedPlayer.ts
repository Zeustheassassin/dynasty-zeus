// A shared player page (/player/{token}, migration 135): one WR's route charts and
// his success rate against each coverage, for anyone with the link.
//
// The user (2026-12-07), on a mock-up they approved: "a player page ... to share
// with friends ... super clean": page 1 the two route charts and success rate vs
// coverage, page 2 "the full Route Tree broken down by success rate" against each
// coverage, with "the quantity of routes ... so its more transparent".
//
// A snapshot, like the shared Big Board (sharedBoard.ts): the app builds the
// report from the numbers on its own screens (lib/scouting/sharedPlayerBuild.ts)
// and saves it whenever Scouting is open and it changed. The public page only
// reads it, so the two always match. Nothing personal goes in: no notes, tags,
// grades, scores or prospect ids.
//
// Pure and light on purpose: the public page imports it, so it must not pull in
// the scoring code (the builder is its own file for that reason).

import type { RouteType } from "../types";
import type { RadarTier } from "./radarTier";
import { SHARE_TOKEN_RE } from "./sharedBoard";

/** The routes of the tree, in the charting boards' order. */
export const SHARED_ROUTES: readonly RouteType[] = [
  "nine", "post", "dig", "curl", "slant", "screen", "flat", "comeback", "out", "corner", "other",
];

/** The coverages the page splits by. Man holds press too, as on the boards and the report. */
export type SharedCoverageKey = "man" | "zone" | "press" | "double";
export const SHARED_COVERAGES: readonly SharedCoverageKey[] = ["man", "zone", "press", "double"];
export const SHARED_COVERAGE_LABEL: Record<SharedCoverageKey, string> = { man: "Man", zone: "Zone", press: "Press", double: "Double" };

/** A route needs this many routes run for a colour on the charts and in the Overall column. */
export const ROUTE_TIER_MIN = 3;
/** One route against one coverage needs this many. */
export const CELL_TIER_MIN = 5;
/** Routes against a coverage before his rate is ranked: the prospect report's own floors (overviewStats.ts wrOverview). */
export const COVERAGE_RANK_MIN: Record<SharedCoverageKey, number> = { man: 15, zone: 15, press: 10, double: 10 };
/** Routes charted before his overall success rate is ranked (the report's floor for a rate over routes). */
export const OVERALL_RANK_MIN = 50;

/** Routes run and routes open, with the colour the page gives them. */
export interface SharedCount {
  n: number;
  open: number;
  tier: RadarTier;
}

export interface SharedRouteRow {
  route: RouteType;
  n: number;
  open: number;
  /** His success rate on the route against every charted WR's. */
  tier: RadarTier;
  /** The route's share of his routes against every charted WR's. */
  shareTier: RadarTier;
  cov: Record<SharedCoverageKey, SharedCount>;
}

export interface SharedCoverageRow {
  key: SharedCoverageKey;
  n: number;
  open: number;
  /** 1–99 among the charted WRs with enough routes against it; null when he, or the pool, has too few. */
  pctile: number | null;
}

export interface SharedPlayerReport {
  name: string;
  pos: string;
  school: string;
  classYear: number | null;
  jersey: string | null;
  ht: string | null;
  wt: number | null;
  /** Games with a charted route, routes run and routes open (his sample games). */
  games: number;
  routes: number;
  open: number;
  /** His overall success rate, 1–99 among the charted WRs; null under the floor. */
  pctile: number | null;
  /** Routes with no coverage marked: in the totals, in no coverage column. */
  unmarked: number;
  /** One row per route of the tree, in SHARED_ROUTES order (a route never run has n 0). */
  routeRows: SharedRouteRow[];
  /** Man (press included), zone, press, double. */
  coverage: SharedCoverageRow[];
}

/** The colour a percentile reads as: thirds, like the route colours. */
export function tierOfPctile(p: number | null): RadarTier {
  if (p == null) return "none";
  return p >= 67 ? "top" : p >= 34 ? "mid" : "bot";
}

/** What a save compares, field by field (jsonb doesn't keep key order). */
export function sharedPlayerKey(r: SharedPlayerReport): string {
  return JSON.stringify([
    r.name, r.pos, r.school, r.classYear, r.jersey, r.ht, r.wt, r.games, r.routes, r.open, r.pctile, r.unmarked,
    r.routeRows.map((x) => [x.route, x.n, x.open, x.tier, x.shareTier, SHARED_COVERAGES.map((c) => [x.cov[c].n, x.cov[c].open, x.cov[c].tier])]),
    r.coverage.map((c) => [c.key, c.n, c.open, c.pctile]),
  ]);
}

const TIERS = new Set<string>(["top", "mid", "bot", "none"]);
const ROUTES = new Set<string>(SHARED_ROUTES);

const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: unknown, max: number): string | null => (typeof v === "string" ? v.slice(0, max) : null);
const tier = (v: unknown): RadarTier => (typeof v === "string" && TIERS.has(v) ? (v as RadarTier) : "none");
const pctile = (v: unknown): number | null => {
  const n = num(v);
  return n == null ? null : Math.max(1, Math.min(99, Math.round(n)));
};

function parseCount(v: unknown): SharedCount {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const n = count(o.n);
  return { n, open: Math.min(n, count(o.open)), tier: tier(o.tier) };
}

/** A saved report back from the database, each field checked; null when it isn't one. */
export function parseSharedPlayerReport(raw: unknown): SharedPlayerReport | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const name = text(o.name, 120);
  if (!name || !Array.isArray(o.routeRows) || !Array.isArray(o.coverage)) return null;

  const byRoute = new Map<string, SharedRouteRow>();
  for (const v of o.routeRows) {
    if (!v || typeof v !== "object") continue;
    const r = v as Record<string, unknown>;
    if (typeof r.route !== "string" || !ROUTES.has(r.route)) continue;
    const c = (r.cov && typeof r.cov === "object" ? r.cov : {}) as Record<string, unknown>;
    const all = parseCount(r);
    byRoute.set(r.route, {
      route: r.route as RouteType, n: all.n, open: all.open, tier: all.tier, shareTier: tier(r.shareTier),
      cov: { man: parseCount(c.man), zone: parseCount(c.zone), press: parseCount(c.press), double: parseCount(c.double) },
    });
  }
  const none = (): SharedCount => ({ n: 0, open: 0, tier: "none" });
  const routeRows = SHARED_ROUTES.map((route) => byRoute.get(route)
    ?? { route, n: 0, open: 0, tier: "none" as const, shareTier: "none" as const, cov: { man: none(), zone: none(), press: none(), double: none() } });

  const byCov = new Map<string, SharedCoverageRow>();
  for (const v of o.coverage) {
    if (!v || typeof v !== "object") continue;
    const c = v as Record<string, unknown>;
    if (typeof c.key !== "string" || !(c.key in COVERAGE_RANK_MIN)) continue;
    const n = count(c.n);
    byCov.set(c.key, { key: c.key as SharedCoverageKey, n, open: Math.min(n, count(c.open)), pctile: pctile(c.pctile) });
  }
  const coverage = SHARED_COVERAGES.map((key) => byCov.get(key) ?? { key, n: 0, open: 0, pctile: null });

  const routes = count(o.routes);
  return {
    name,
    pos: text(o.pos, 8) ?? "",
    school: text(o.school, 120) ?? "",
    classYear: num(o.classYear),
    jersey: text(o.jersey, 8) || null,
    ht: text(o.ht, 16) || null,
    wt: num(o.wt),
    games: count(o.games),
    routes,
    open: Math.min(routes, count(o.open)),
    pctile: pctile(o.pctile),
    unmarked: count(o.unmarked),
    routeRows,
    coverage,
  };
}

/** A shared player page as the public page reads it. */
export interface SharedPlayer {
  report: SharedPlayerReport;
  updatedAt: string;
}

export type SharedPlayerResult =
  | { status: "ready"; player: SharedPlayer }
  | { status: "missing" }
  | { status: "error" };

/** One player's link as the owner's hub holds it. */
export interface PlayerShare {
  prospectId: string;
  token: string;
  report: SharedPlayerReport;
  updatedAt: string;
}

/** The link tokens are the shared Big Board's shape: 32 lowercase hex characters. */
export const PLAYER_TOKEN_RE = SHARE_TOKEN_RE;

/** The page's two views; the second is `?view=tree`. */
export type SharedPlayerView = "charts" | "tree";

export const playerSharePath = (token: string) => `/player/${token}`;
