// ============================================================
// Sub-routes (the user, 2026-10-21): each of the 11 route buckets breaks down
// into the kind of route it was, so a WR who runs 12-yard curls all day can
// be told apart from one who runs 3-yard hitches. The bucket (route_type)
// stays the data driver; the sub-route (route_variant, migration 073) starts
// counting in the WR / TE route grading one sub-route at a time, each once
// its held-out test passes (the user's plan, 2026-11-10; tagCorrection.ts
// ENABLED_SUB_ROUTES, Love of the Game first). Every other sub-route is data
// collection only, tracked in Analysis → Grading checks → Sub-routes.
//
// WR, TE and QB boards (QB from 2026-10-22, the receiver's route on a throw),
// and RB from 2026-10-23 (lib/scouting/rbRouteTree.ts, migration 077).
// Picking a route starts it on its default sub-route
// (Other has none, so a pick is required). Depths are PFF's bands, by the
// user's call: Short 0–9, Intermediate 10–19, Deep 20+ yards (Post's Short
// is Skinny Post since 2026-12-03, with Slant's old Deep Slant merged in;
// Curl's Short is Smoke and Dig's old Short is Slant's Square In since
// 2026-12-06).
//
// NULL route_variant = charted before sub-routes existed (or a paste import,
// which writes none). Keys are per route: "short" on a Curl and "short" on
// a Dig share the key, so depth can later be read across routes.
// The database checks the same pairs against public.route_variant_options
// (migration 074): a new sub-route here needs an INSERT there in a new
// migration, which __tests__/lib/scouting/routeVariants.test.ts checks.
// ============================================================

import type { RouteType } from "../types";

export type RouteVariant =
  | "wr_screen" | "bubble" | "interior"
  | "true_flat" | "quick_out"
  | "drag" | "slant_stop" | "true_slant" | "square_in"
  | "short" | "intermediate" | "deep"
  | "post_dig" | "post_sit"
  | "nine" | "back_shoulder_fade" | "seam" | "love_of_the_game" | "sluggo" | "stop_and_go"
  | "option" | "texas" | "wheel" | "block_release" | "out_and_up" | "zig"
  | "called_scramble_drill";

/** The charting boards that log sub-routes. */
export type RouteVariantBoard = "WR" | "TE" | "QB" | "RB";

export interface RouteVariantSpec {
  key: RouteVariant;
  label: string;
  /** For the play list. */
  short: string;
  /** PFF depth band, on the depth sub-routes. */
  yards?: string;
  /** Only these boards offer it (unset: every board). The database list
   *  (route_variant_options) is shared, so this is the board's rule alone. */
  boards?: readonly RouteVariantBoard[];
}

const SHORT: RouteVariantSpec        = { key: "short",        label: "Short",        short: "Short", yards: "0–9" };
const INTERMEDIATE: RouteVariantSpec = { key: "intermediate", label: "Intermediate", short: "Int",   yards: "10–19" };
const DEEP: RouteVariantSpec         = { key: "deep",         label: "Deep",         short: "Deep",  yards: "20+" };

/** Each route's sub-routes, in button order (the user's order). */
export const ROUTE_VARIANTS: Record<RouteType, readonly RouteVariantSpec[]> = {
  screen: [
    { key: "wr_screen", label: "WR Screen",       short: "WR" },
    { key: "bubble",    label: "Bubble Screen",   short: "Bubble" },
    { key: "interior",  label: "Interior Screen", short: "Interior" },
  ],
  flat: [
    { key: "true_flat", label: "True Flat", short: "True" },
    { key: "quick_out", label: "Quick Out", short: "Quick Out" },
  ],
  slant: [
    { key: "drag",       label: "Drag",       short: "Drag" },
    { key: "slant_stop", label: "Slant Stop", short: "Stop" },
    { key: "true_slant", label: "True Slant", short: "True" },
    // The user, 2026-12-06: Dig's Short moved here as Square In, with the plays charted as Short Digs (migration 134).
    { key: "square_in",  label: "Square In",  short: "Square In" },
  ],
  comeback: [SHORT, INTERMEDIATE, DEEP],
  // The user, 2026-12-06: Curl's Short reads Smoke (no depth band shown); the key stays "short" (charted plays use it).
  curl:     [{ key: "short", label: "Smoke", short: "Smoke" }, INTERMEDIATE, DEEP],
  out:      [INTERMEDIATE, DEEP],
  dig:      [INTERMEDIATE, DEEP, { key: "post_dig", label: "Post Dig", short: "Post Dig" }],
  corner:   [SHORT, INTERMEDIATE, DEEP],
  // The user, 2026-12-03: Deep Slant merged into Post's Short, which reads Skinny Post (no depth band shown); the
  // key stays "short" (charted plays use it). The charted Deep Slants moved here in migration 127.
  post:     [{ key: "short", label: "Skinny Post", short: "Skinny" }, INTERMEDIATE, DEEP, { key: "post_sit", label: "Post Sit", short: "Post Sit" }],
  nine: [
    { key: "nine",               label: "Nine",               short: "Nine" },
    { key: "back_shoulder_fade", label: "Back Shoulder Fade", short: "BSF" },
    { key: "seam",               label: "Seam Route",         short: "Seam" },
    { key: "love_of_the_game",   label: "Love of the Game",   short: "LOTG" },
    { key: "sluggo",             label: "Sluggo",             short: "Sluggo" },
    { key: "stop_and_go",        label: "Stop and Go",        short: "Stop & Go" },
    // Moved here from Other (the user, 2026-11-11), with the plays charted under
    // Other (migration 095). A double move like Sluggo and Stop and Go.
    { key: "out_and_up",         label: "Out and Up",         short: "Out & Up" },
  ],
  other: [
    { key: "option",        label: "Option",            short: "Option" },
    { key: "texas",         label: "Texas",             short: "Texas" },
    { key: "wheel",         label: "Wheel",             short: "Wheel" },
    { key: "block_release", label: "Block and Release", short: "Blk & Rel" },
    { key: "zig",           label: "Zig",               short: "Zig" },
    // QB only (the user, 2026-10-22): a designed scramble, not a receiver's route. Shown as
    // "Scramble Drill" (the user); the key keeps its first name, saved plays use it.
    { key: "called_scramble_drill", label: "Scramble Drill", short: "Scramble Drill", boards: ["QB"] },
  ],
};

/** A route's sub-routes as one board offers them, in button order. */
export function routeVariantsFor(route: RouteType, board: RouteVariantBoard): readonly RouteVariantSpec[] {
  return ROUTE_VARIANTS[route].filter((v) => !v.boards || v.boards.includes(board));
}

/** The sub-route a route starts on (the user's defaults). Other has none: it's picked every time. */
export const DEFAULT_ROUTE_VARIANT: Record<RouteType, RouteVariant | null> = {
  screen: "wr_screen",
  flat: "true_flat",
  slant: "true_slant",
  comeback: "intermediate",
  curl: "short",
  out: "intermediate",
  dig: "intermediate",
  corner: "intermediate",
  post: "intermediate",
  nine: "nine",
  other: null,
};

export function defaultRouteVariant(route: RouteType | null): RouteVariant | null {
  return route ? DEFAULT_ROUTE_VARIANT[route] : null;
}

/** A throw's depth row on the QB board (qb_plays.depth_zone's first half). The rows are the sub-routes' own bands
 *  (the user, 2026-12-30: under 10 Short, 10–19 Mid, 20+ Deep). */
export type ThrowDepthRow = "short" | "mid" | "deep";
const DEPTH_ROW_KEY: Record<ThrowDepthRow, RouteVariant> = { short: "short", mid: "intermediate", deep: "deep" };

/**
 * The depth sub-route a route starts on for a throw to this depth row (the user, 2026-12-31: "If it picks a mid
 * throw when i go and change it to Curl it automatically selects the intermediate curl"): the route's sub-route
 * with that yard band. Null when the route has none for the row (a Slant; a Short Out; Curl's Smoke and Post's
 * Skinny Post are routes by name, not a depth), which leaves the route's usual default.
 */
export function depthRouteVariant(route: RouteType | null, row: ThrowDepthRow | null | undefined): RouteVariant | null {
  if (!route || !row) return null;
  return ROUTE_VARIANTS[route].find((v) => v.key === DEPTH_ROW_KEY[row] && v.yards)?.key ?? null;
}

export function routeVariantSpec(route: RouteType | null | undefined, variant: string | null | undefined): RouteVariantSpec | null {
  if (!route || !variant) return null;
  return ROUTE_VARIANTS[route]?.find((v) => v.key === variant) ?? null;
}

/**
 * True while a route still needs its sub-route picked (blocks Log Play /
 * Save Edit): only Other starts empty. `legacy` = editing a route charted
 * before sub-routes, left on its route: it may stay blank.
 */
export function routeVariantMissing(route: RouteType | null, variant: RouteVariant | null, legacy: boolean): boolean {
  if (!route || legacy) return false;
  return variant === null || routeVariantSpec(route, variant) === null;
}

export interface RouteVariantSplit<P> {
  spec: RouteVariantSpec;
  plays: P[];
}

/**
 * One route's plays (all `route`) split by sub-route, for the breakdown
 * tables: the sub-routes charted (button order), then the routes charted
 * before sub-routes (`unsplit`). Empty `splits` when none has a sub-route.
 */
export function splitByRouteVariant<P extends { route_variant?: RouteVariant | null }>(
  route: RouteType,
  routePlays: readonly P[],
): { splits: RouteVariantSplit<P>[]; unsplit: P[] } {
  const splits = ROUTE_VARIANTS[route]
    .map((spec) => ({ spec, plays: routePlays.filter((p) => p.route_variant === spec.key) }))
    .filter((s) => s.plays.length > 0);
  const known = new Set(splits.map((s) => s.spec.key));
  return { splits, unsplit: routePlays.filter((p) => !p.route_variant || !known.has(p.route_variant)) };
}

/** Love of the Game: a go route thrown up for the receiver to win, so the WR, TE and RB boards set Got Open to No when it
 *  is picked (the user, 2026-12-10: "when i select Love of the game route it automatically makes it a Got open No").
 *  Still changeable after. */
export const NOT_OPEN_SUB_ROUTES: ReadonlySet<string> = new Set(["love_of_the_game"]);

/** Sub-routes that count as a route run and nothing else (the user, 2026-12-16: Love of the Game "is just a route on
 *  the guy's Route count that doesn't effect anything ... the same as if i marked No Route Run for everything except
 *  the Route Count"). The play adds one to his routes; every rate, coverage split, chart, cell and score reads it as
 *  if no route was run. QB throws aren't touched (a throw on one is a real throw). The views do the same in SQL
 *  (migration 144: route_variant IS DISTINCT FROM 'love_of_the_game'). */
export const COUNT_ONLY_SUB_ROUTES: ReadonlySet<string> = new Set(["love_of_the_game"]);

/** True for a play whose sub-route only counts toward the route count (COUNT_ONLY_SUB_ROUTES). */
export const isCountOnlyRoute = (p: { route_variant?: string | null }): boolean =>
  p.route_variant != null && COUNT_ONLY_SUB_ROUTES.has(p.route_variant);

/** A WR's count-only routes: his routes less his graded ones (migration 144's graded_routes; 0 before it). His sample
 *  (the Big Board dot, Fully Charted, Chart Next) counts them, as it counts every route he ran (the user, 2026-12-16:
 *  a count-only route "should not have made a prospect go from a full sample to a almost full sample"). */
export const countOnlyRoutesOf = (row: { total_routes?: number | null; graded_routes?: number | null }): number =>
  Math.max(0, (row.total_routes ?? 0) - (row.graded_routes ?? row.total_routes ?? 0));
