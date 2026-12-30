// A shared player page (/player/{token}, migration 135): one prospect's charts and the
// numbers behind them, for anyone with the link. A page per position, each with its own
// stats (the user, 2026-12-07: "obviously I'm not looking at the same stats for every other
// position"), all in one look, each from a mock-up the user approved:
//   WR  his two route trees, success rate vs coverage, every route against every coverage;
//   QB  on-target rate of his graded throws: by route, by depth and side, by situation;
//   RB  success rate of his carries: by run concept, formation, box and down, plus his routes;
//   TE  the WR page's routes and coverage, plus his blocks and where he lined up.
// Every rate carries the count behind it ("the quantity ... so its more transparent").
//
// A snapshot, like the shared Big Board (sharedBoard.ts): the app builds the
// report from the numbers on its own screens (lib/scouting/sharedPlayerBuild.ts and
// sharedPlayerPositions.ts) and saves it whenever Scouting is open and it changed. The
// public page only reads it, so the two always match. Nothing personal goes in: no notes,
// tags, grades, scores or prospect ids.
//
// Pure and light on purpose: the public page imports it, so it must not pull in
// the scoring code (the builders are their own files for that reason).

import type { RouteType } from "../types";
import type { RadarTier } from "./radarTier";
import { SHARE_TOKEN_RE } from "./sharedBoard";
import { RB_RUN_SPLITS, type RBRunSplitKey } from "./rbCarry";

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

/** A count and the hits in it (routes and routes open, throws and throws on target, carries and successes), with its colour. */
export interface SharedCount {
  n: number;
  open: number;
  tier: RadarTier;
}

/** A count ranked against the position: 1–99 among those with enough of a sample; null when he, or the pool, has too few. */
export interface SharedRanked<K extends string = string> {
  key: K;
  n: number;
  open: number;
  pctile: number | null;
}

/** One route of the tree, split by the columns of the page's grid. */
export interface SharedRouteRowOf<C extends string> {
  route: RouteType;
  n: number;
  open: number;
  /** His rate on the route against every charted prospect's at the position. */
  tier: RadarTier;
  /** The route's share of his routes against theirs ("none" where the page shows no share). */
  shareTier: RadarTier;
  cov: Record<C, SharedCount>;
}
export type SharedRouteRow = SharedRouteRowOf<SharedCoverageKey>;
export type SharedCoverageRow = SharedRanked<SharedCoverageKey>;

interface SharedBio {
  name: string;
  school: string;
  classYear: number | null;
  jersey: string | null;
  ht: string | null;
  wt: number | null;
  /** Sample games with something charted for the page. */
  games: number;
}

export interface SharedWRReport extends SharedBio {
  pos: "WR";
  /** Routes run and routes open (his sample games). */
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

// ── QB: on-target rate of his graded throws ──

/** The columns of the QB grids: the coverage and the pocket. */
export type QBSplitKey = "man" | "zone" | "clean" | "pressured";
export const QB_SPLITS: readonly QBSplitKey[] = ["man", "zone", "clean", "pressured"];
/** The rows of the QB situation table: the grids' columns, then his platform. */
export type QBSituationKey = QBSplitKey | "on" | "off" | "run";
export const QB_SITUATIONS: readonly QBSituationKey[] = ["man", "zone", "clean", "pressured", "on", "off", "run"];
export type QBDepth = "short" | "mid" | "deep";
export const QB_DEPTHS: readonly QBDepth[] = ["short", "mid", "deep"];
export type QBSide = "left" | "center" | "right";
export const QB_SIDES: readonly QBSide[] = ["left", "center", "right"];
export type QBFieldZone = `${QBDepth}_${QBSide}`;
export const QB_FIELD_ZONES: readonly QBFieldZone[] = QB_DEPTHS.flatMap((d) => QB_SIDES.map((sd) => `${d}_${sd}` as QBFieldZone));
/** Graded throws in a box before it gets a colour (the Charts tab's floor for a QB). */
export const QB_TIER_MIN = 5;
/** Graded throws before a rate is ranked: the prospect report's own floors (overviewStats.ts qbOverview). */
export const QB_RANK_MIN: Record<QBSituationKey | "all", number> = { all: 50, man: 20, zone: 20, clean: 20, pressured: 10, on: 10, off: 10, run: 10 };

export interface SharedQBReport extends SharedBio {
  pos: "QB";
  /** Graded throws (accuracy charted; throwaways, sacks, scrambles and tipped balls left out) and those on target. */
  throws: number;
  onTarget: number;
  pctile: number | null;
  /** Graded throws with no depth marked: in the totals, in no box of the field. */
  noDepth: number;
  /** By the route thrown to, in SHARED_ROUTES order. shareTier is unused ("none"). */
  routeRows: SharedRouteRowOf<QBSplitKey>[];
  depthRows: { depth: QBDepth; n: number; open: number; tier: RadarTier; cov: Record<QBSplitKey, SharedCount> }[];
  /** Three depths by three sides, in QB_FIELD_ZONES order. */
  field: { zone: QBFieldZone; n: number; open: number; tier: RadarTier }[];
  situations: SharedRanked<QBSituationKey>[];
}

// ── RB: success rate of his carries ──

export type RBConcept = "inside_zone" | "outside_zone" | "inside_man_gap" | "outside_man_gap";
export const RB_CONCEPTS: readonly RBConcept[] = ["inside_zone", "outside_zone", "inside_man_gap", "outside_man_gap"];
/** The columns of the RB grid: the formation and the box. */
export type RBSplitKey = "gun" | "pistol" | "uc" | "loaded" | "light";
export const RB_SPLITS: readonly RBSplitKey[] = ["gun", "pistol", "uc", "loaded", "light"];
/** The rows of the RB situation table: the grid's columns, then the down-and-distance tags. */
export type RBSituationKey = RBSplitKey | "rz" | "third" | "short";
export const RB_SITUATIONS: readonly RBSituationKey[] = ["gun", "pistol", "uc", "loaded", "light", "rz", "third", "short"];
/** Beyond the carry: stuffed runs (fewer is better), routes he got open on, routes he was targeted on, pass blocks won. */
export type RBExtraKey = "stuffed" | "open" | "targeted" | "passBlock";
export const RB_EXTRAS: readonly RBExtraKey[] = ["stuffed", "open", "targeted", "passBlock"];
/** The RB board's route buckets (rbRouteTree.ts). */
export type RBRouteKind = "flats" | "mid_curl" | "big_boy_route";
export const RB_ROUTE_KINDS: readonly RBRouteKind[] = ["flats", "mid_curl", "big_boy_route"];
/** Carries in a box before it gets a colour (the Charts tab's floor for an RB). */
export const RB_TIER_MIN = 5;
/** Carries before a rate is ranked: 25 overall (the report's floor for all runs), 10 in a situation. */
export const RB_RANK_MIN = { all: 25, situation: 10 } as const;
/** The report's floors where it has the number (stuffed, got open, pass blocks won); targets on charted routes take 30. */
export const RB_EXTRA_RANK_MIN: Record<RBExtraKey, number> = { stuffed: 25, open: 15, targeted: 30, passBlock: 10 };
/** The run splits, in the report's order: zone, man / gap, inside, outside (rbCarry.ts). */
export const RB_RUN_SPLIT_KEYS: readonly RBRunSplitKey[] = RB_RUN_SPLITS.map((s) => s.key);

/** One run split: his success rate on it and his yards per carry, each ranked on its own. */
export interface SharedRunSplit {
  key: RBRunSplitKey;
  /** Carries in the split and those marked a success. */
  n: number;
  open: number;
  pctile: number | null;
  /** The carries that have their yards from the play-by-play, and the yards on them (can be under 0). */
  yardCarries: number;
  yards: number;
  ypcPctile: number | null;
}

export interface SharedRBReport extends SharedBio {
  pos: "RB";
  /** Every charted snap, the carries among them, and the carries marked a success. */
  snaps: number;
  carries: number;
  success: number;
  pctile: number | null;
  /** Carries charted with the down-and-distance tags (migration 062). */
  tagged: number;
  /** One row per run concept, in RB_CONCEPTS order. */
  conceptRows: { concept: RBConcept; n: number; open: number; tier: RadarTier; shareTier: RadarTier; cov: Record<RBSplitKey, SharedCount> }[];
  situations: SharedRanked<RBSituationKey>[];
  extras: SharedRanked<RBExtraKey>[];
  /** In RB_RUN_SPLIT_KEYS order. A page saved before the splits reads every one as empty, and the card is left off. */
  splits: SharedRunSplit[];
  /** His routes by kind: run, open and targeted. */
  routeKinds: { kind: RBRouteKind; n: number; open: number; targeted: number }[];
}

// ── TE: the WR page's routes and coverage, plus his blocks ──

/** The rows of the TE block table: all, the play, the kind of block, who he blocked. */
export type TEBlockKey = "all" | "run" | "pass" | "inline" | "move" | "dl" | "lb" | "db";
export const TE_BLOCKS: readonly TEBlockKey[] = ["all", "run", "pass", "inline", "move", "dl", "lb", "db"];
/** Where he lined up; wing holds the backfield spots too, as on the report. */
export type TESpot = "inline" | "slot" | "wide" | "wing";
export const TE_SPOTS: readonly TESpot[] = ["inline", "slot", "wide", "wing"];
/** Blocks in a box before it gets a colour, and before a win rate is ranked (the report's floor). */
export const TE_BLOCK_TIER_MIN = 5;
export const TE_BLOCK_RANK_MIN = 15;

export interface SharedTEReport extends SharedBio {
  pos: "TE";
  routes: number;
  open: number;
  pctile: number | null;
  unmarked: number;
  routeRows: SharedRouteRow[];
  coverage: SharedCoverageRow[];
  /** Every charted snap (routes, blocks and decoys). */
  snaps: number;
  /** Blocks with the defender tagged. */
  blocksTagged: number;
  /** Blocks and blocks won, in TE_BLOCKS order. */
  blocks: SharedRanked<TEBlockKey>[];
  /** By alignment, in TE_SPOTS order: snaps there, routes (open), run blocks and pass blocks (won). */
  spots: { spot: TESpot; n: number; routes: SharedCount; run: SharedCount; pass: SharedCount }[];
}

export type SharedPlayerReport = SharedWRReport | SharedQBReport | SharedRBReport | SharedTEReport;

/** The colour a percentile reads as: thirds, like the route colours. */
export function tierOfPctile(p: number | null): RadarTier {
  if (p == null) return "none";
  return p >= 67 ? "top" : p >= 34 ? "mid" : "bot";
}

/** A value written the same whatever order its keys came in (jsonb doesn't keep key order). */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

/** What a save compares: the whole report. */
export const sharedPlayerKey = (r: SharedPlayerReport): string => stable(r);

const TIERS = new Set<string>(["top", "mid", "bot", "none"]);

const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: unknown, max: number): string | null => (typeof v === "string" ? v.slice(0, max) : null);
const tier = (v: unknown): RadarTier => (typeof v === "string" && TIERS.has(v) ? (v as RadarTier) : "none");
const pctile = (v: unknown): number | null => {
  const n = num(v);
  return n == null ? null : Math.max(1, Math.min(99, Math.round(n)));
};
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function parseCount(v: unknown): SharedCount {
  const o = obj(v);
  const n = count(o.n);
  return { n, open: Math.min(n, count(o.open)), tier: tier(o.tier) };
}

/** The saved rows named by `field`, one for each of `keys` in that order; a row that isn't there reads through `row` as empty. */
function rowsOf<K extends string, R>(raw: unknown, field: string, keys: readonly K[], row: (key: K, o: Record<string, unknown>) => R): R[] {
  const by = new Map<string, Record<string, unknown>>();
  if (Array.isArray(raw)) {
    for (const v of raw) {
      const o = obj(v);
      if (typeof o[field] === "string") by.set(o[field], o);
    }
  }
  return keys.map((k) => row(k, by.get(k) ?? {}));
}

const covOf = <C extends string>(v: unknown, keys: readonly C[]): Record<C, SharedCount> => {
  const o = obj(v);
  return Object.fromEntries(keys.map((k) => [k, parseCount(o[k])])) as Record<C, SharedCount>;
};
const routeRowsOf = <C extends string>(raw: unknown, cols: readonly C[]): SharedRouteRowOf<C>[] =>
  rowsOf(raw, "route", SHARED_ROUTES, (route, o) => ({ route, ...parseCount(o), shareTier: tier(o.shareTier), cov: covOf(o.cov, cols) }));
const rankedOf = <K extends string>(raw: unknown, keys: readonly K[]): SharedRanked<K>[] =>
  rowsOf(raw, "key", keys, (key, o) => {
    const n = count(o.n);
    return { key, n, open: Math.min(n, count(o.open)), pctile: pctile(o.pctile) };
  });

/** A saved report back from the database, each field checked; null when it isn't one. A report with no position is a WR's. */
export function parseSharedPlayerReport(raw: unknown): SharedPlayerReport | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const name = text(o.name, 120);
  if (!name) return null;
  const bio: SharedBio = {
    name,
    school: text(o.school, 120) ?? "",
    classYear: num(o.classYear),
    jersey: text(o.jersey, 8) || null,
    ht: text(o.ht, 16) || null,
    wt: num(o.wt),
    games: count(o.games),
  };
  const total = (n: unknown, hits: unknown): [number, number] => [count(n), Math.min(count(n), count(hits))];

  if (o.pos === "QB") {
    if (!Array.isArray(o.routeRows) || !Array.isArray(o.situations)) return null;
    const [throws, onTarget] = total(o.throws, o.onTarget);
    return {
      ...bio, pos: "QB", throws, onTarget, pctile: pctile(o.pctile), noDepth: count(o.noDepth),
      routeRows: routeRowsOf(o.routeRows, QB_SPLITS),
      depthRows: rowsOf(o.depthRows, "depth", QB_DEPTHS, (depth, r) => ({ depth, ...parseCount(r), cov: covOf(r.cov, QB_SPLITS) })),
      field: rowsOf(o.field, "zone", QB_FIELD_ZONES, (zone, r) => ({ zone, ...parseCount(r) })),
      situations: rankedOf(o.situations, QB_SITUATIONS),
    };
  }
  if (o.pos === "RB") {
    if (!Array.isArray(o.conceptRows) || !Array.isArray(o.situations)) return null;
    const [carries, success] = total(o.carries, o.success);
    return {
      ...bio, pos: "RB", snaps: count(o.snaps), carries, success, pctile: pctile(o.pctile), tagged: count(o.tagged),
      conceptRows: rowsOf(o.conceptRows, "concept", RB_CONCEPTS, (concept, r) => ({ concept, ...parseCount(r), shareTier: tier(r.shareTier), cov: covOf(r.cov, RB_SPLITS) })),
      situations: rankedOf(o.situations, RB_SITUATIONS),
      extras: rankedOf(o.extras, RB_EXTRAS),
      splits: rowsOf(o.splits, "key", RB_RUN_SPLIT_KEYS, (key, r) => {
        const n = count(r.n);
        const yardCarries = Math.min(n, count(r.yardCarries));
        return {
          key, n, open: Math.min(n, count(r.open)), pctile: pctile(r.pctile),
          yardCarries, yards: yardCarries > 0 ? Math.round(num(r.yards) ?? 0) : 0, ypcPctile: yardCarries > 0 ? pctile(r.ypcPctile) : null,
        };
      }),
      routeKinds: rowsOf(o.routeKinds, "kind", RB_ROUTE_KINDS, (kind, r) => {
        const n = count(r.n);
        return { kind, n, open: Math.min(n, count(r.open)), targeted: Math.min(n, count(r.targeted)) };
      }),
    };
  }
  if (!Array.isArray(o.routeRows) || !Array.isArray(o.coverage)) return null;
  const [routes, open] = total(o.routes, o.open);
  const receiving = {
    routes, open, pctile: pctile(o.pctile), unmarked: count(o.unmarked),
    routeRows: routeRowsOf(o.routeRows, SHARED_COVERAGES),
    coverage: rankedOf(o.coverage, SHARED_COVERAGES),
  };
  if (o.pos === "TE") {
    return {
      ...bio, pos: "TE", ...receiving, snaps: count(o.snaps), blocksTagged: count(o.blocksTagged),
      blocks: rankedOf(o.blocks, TE_BLOCKS),
      spots: rowsOf(o.spots, "spot", TE_SPOTS, (spot, r) => ({ spot, n: count(r.n), routes: parseCount(r.routes), run: parseCount(r.run), pass: parseCount(r.pass) })),
    };
  }
  return { ...bio, pos: "WR", ...receiving };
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
