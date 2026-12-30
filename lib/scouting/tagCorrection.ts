// The per-play difficulty tags in the Above-Expected models (tape-grading
// expansion, Stage 4). Pure.
//
// Plays charted since Stage 3 carry tags (playEra.ts): red zone, 3rd/4th down,
// short yardage, and per position play action and tight window (QB), hit
// behind the line (RB), who the TE blocked. Some make a rep harder or easier
// than its charted situation says. They're fit as a CORRECTION on top of
// today's model, never inside it:
//
//   - today's model (difficultyModel.ts) is fit exactly as before, on every
//     play, without the tags;
//   - a second, small model is fit on the TAGGED plays only, with today's
//     logit as a fixed offset, so it learns only what the tags add. Ridge pulls
//     each tag's effect toward 0, so a thin tag barely moves anything;
//   - an old play is judged by today's model alone, exactly as before (the
//     user won't re-chart old games, and a tag must never change how an old
//     play is judged). A tagged play is judged by today's model + the
//     correction. The one exception is the user's own (2026-12-24): old RB
//     carries whose down and distance he had filled in from the play-by-play
//     (FILLED_SITUATION_CORRECTIONS below).
//
// The correction's own level is anchored, not fit: it's set so the tagged
// plays' expected total matches today's model on them. So the tags only move
// credit between tagged plays (a red-zone miss costs less, a clean-field one
// more), and the tagged era's overall level stays where today's model puts it.
// Whether that level has drifted from the older eras is the era scale check's
// question (eraResiduals below), with RECENTER_TAGGED as the fix if it has.
// The same anchoring keeps WR's coverage eras level (aggregateMerge.ts).
//
// Every tag starts switched OFF (ENABLED_TAG_CORRECTIONS). A tag is switched
// on only after it clears the full bar: the held-out test (heldOutTagTest)
// shows it improves predictions for prospects the fit never saw, in most
// folds, and the chance check (tagChanceRun) shows a tag shuffled across the
// tagged plays rarely does as well. It's the bar every other dimension had to
// clear (snap position failed it in 2026-10); TE-SAEB's tags are the user's
// exception (2026-10-21, see ENABLED_TAG_CORRECTIONS). Until there are enough
// tagged plays to run the test, tagReadiness says how far off it is.
import {
  makeDesign, fitDifficultyModel, logitFromModel, baseLogitFor, levelOffset,
  type DifficultyCorrection, type DifficultyDesign, type FittedDifficulty,
} from "./difficultyModel";
import type { PlayEra } from "./playEra";
import { shortYardageSituation } from "./rbCarry";

/** Which Above-Expected model a correction belongs to. */
export type CorrectionKey = "qb_aae" | "rb_srae" | "wr_sae" | "te_saer" | "te_saeb";
export const CORRECTION_KEYS: readonly CorrectionKey[] = ["qb_aae", "rb_srae", "wr_sae", "te_saer", "te_saeb"];
export const CORRECTION_LABEL: Record<CorrectionKey, string> = {
  qb_aae: "QB AAE", rb_srae: "RB SRAE", wr_sae: "WR SAE / cSAE", te_saer: "TE-SAER", te_saeb: "TE-SAEB",
};

/** A difficulty tag: its column, and the values that get a model column.
 *  The reference value (off, or a TE's pre-selected DL) gets none, so a tagged
 *  play with every tag at its default is judged by today's model alone, up to
 *  the anchor. */
export interface DifficultyTagSpec {
  column: string;
  label: string;
  /** Boolean tags: ["on"]. Text tags: the non-reference values. */
  buckets: readonly string[];
  /** A bucket read from more than the column (TE-SAEB's 3rd/4th down, split
   *  by pass or run block). Absent: the column's own value. */
  bucketOf?: (row: object) => string | null;
  /** The bucket a row is LEARNED with, when it isn't the one it is judged with (RB short yardage, below):
   *  the tag's effect is fit on these buckets, then applied, and the level anchored, on the row's own. */
  learnBucketOf?: (row: object) => string | null;
  /** A sub-route spec (subRouteSpecs below): the route family it splits. Its
   *  effects are re-centered within the family's split routes, so they only
   *  move credit between that family's routes. */
  family?: string;
  /** A sub-route family judged at its own level (OWN_LEVEL_FAMILIES): its split
   *  routes' expected total is what they actually won, not what today's model
   *  says, and they're left out of the correction's level. */
  ownLevel?: true;
  /** Buckets nobody tries to win (NEVER_WON_SUB_ROUTES): expected at 0%,
   *  left out of the fit, so they neither cost nor credit a player. */
  neverWon?: readonly string[];
}

const ON = ["on"] as const;
const RED_ZONE: DifficultyTagSpec = { column: "red_zone", label: "Red zone", buckets: ON };
const THIRD_FOURTH: DifficultyTagSpec = { column: "third_fourth_down", label: "3rd/4th down", buckets: ON };
const SHORT_YARDAGE: DifficultyTagSpec = { column: "short_yardage", label: "Short yardage / goal line", buckets: ON };
const SITUATIONS = [RED_ZONE, THIRD_FOURTH, SHORT_YARDAGE] as const;
// RB short yardage, by the user's rule of 2026-12-30 (rbCarry.ts): the tag is off on a short-yardage run that
// gained 4 or more ("i dont want a guy who has a 5 or 8 yard run to get penelised because it was 'technically
// short yardage' because he actually beat my normal metric ... you get the actuall success rate points and not
// the discounted short yardage success rate points"). So the tag now knows part of the result, and fit on
// itself it would say short yardage is no easier (the tagged runs are the failures and the conversions under 4
// yards: about 53% won, the 4+ gains that made it 73% are gone), which would hand the 2-yard conversion full
// credit: the opposite of what he uses the tag for. The effect is therefore learned from the SITUATION (3 or
// fewer to go, read off the saved yards to go, whatever the run gained) and applied to the carries that keep
// the tag: a conversion under 4 yards and a failure are judged against the short-yardage rate as before, and a
// 4+ gain is judged as any other run. The level is still anchored on the judged carries, so the tagged
// carries' expected total stays what today's model says: the credit the 4+ gains get back comes off the other
// tagged carries a little each, not out of thin air.
const RB_SHORT_YARDAGE: DifficultyTagSpec = {
  ...SHORT_YARDAGE,
  learnBucketOf: (row) => (shortYardageSituation(row) === true ? "on" : null),
};
// Doubled on a route, on top of its coverage (migration 072, WR and TE).
const DOUBLE_COVERAGE: DifficultyTagSpec = { column: "double_coverage", label: "Double coverage", buckets: ON };

// A TE block on 3rd/4th down, as a pass or a run block (the user, 2026-10-21:
// a pass block on 3rd down, when the defense is more likely to bring pressure,
// isn't the same rep as one on 1st or 2nd). 1st/2nd down is the reference.
const TE_BLOCK_THIRD_FOURTH: DifficultyTagSpec = {
  column: "third_fourth_down",
  label: "3rd/4th down (pass / run block)",
  buckets: ["pass_block", "run_block"],
  bucketOf: (row) => {
    const r = row as { third_fourth_down?: unknown; play_type?: unknown };
    return r.third_fourth_down === true && (r.play_type === "pass_block" || r.play_type === "run_block") ? r.play_type : null;
  },
};

// The approved difficulty tags (plan, 2026-10-04), by the model they'd enter. Since 2026-12-16 only the
// situation tags each board still asks (playEra.ts LIVE_SITUATION_TAGS, the user: "Gives me less to click if
// they arent doing anything"): none for QB, 3rd/4th down and short yardage for RB, red zone for WR. A dropped
// tag isn't charted on new plays, so it's no longer tested or offered (Due now) for that model.
export const DIFFICULTY_TAGS: Record<CorrectionKey, readonly DifficultyTagSpec[]> = {
  qb_aae: [
    { column: "play_action", label: "Play action", buckets: ON },
    { column: "tight_window", label: "Tight window", buckets: ON },
  ],
  rb_srae: [{ column: "hit_behind_line", label: "Hit behind the line", buckets: ON }, THIRD_FOURTH, RB_SHORT_YARDAGE],
  wr_sae: [DOUBLE_COVERAGE, RED_ZONE],
  te_saer: [DOUBLE_COVERAGE, ...SITUATIONS],
  te_saeb: [{ column: "blocked_defender", label: "Blocked LB / DB (vs DL)", buckets: ["lb", "db"] }, RED_ZONE, TE_BLOCK_THIRD_FOURTH, SHORT_YARDAGE],
};

// Switched on per model, tag by tag, only after the held-out test shows the tag
// improves held-out predictions, except TE-SAEB (below). The Grading checks
// tab (Analysis) reports when each tag has enough plays to test and what the
// test says.
//
// First run on real tagged data, 2026-10-21 (RB 733 tagged runs from 32 RBs,
// QB 360 throws from 10, TE 309 blocks from 9), held to the game-context bar
// (contextEffects.ts): lower held-out error, in most of the 5 folds, and
// better than 95% of runs with the tag shuffled across plays.
//   - RB hit behind the line: 6.2% better, 5/5 folds, p .005 (29% success vs
//     51% expected). Short yardage: 1.5%, p .005 (73% vs 53%). 3rd/4th down:
//     1.0%, p .005, and still adds with short yardage (46 of their 86 plays
//     overlap). All three: 9.0%.
//   - QB play action: 0.5%, 4/5 folds, p .045 (87% accurate vs 79% expected).
//   - Failed: QB tight window, red zone for every model, 3rd/4th down for QB /
//     WR / TE routes. Too few to test: short yardage for QB / WR / TE, and
//     garbage time everywhere (7 tagged plays in all).
// TE-SAEB takes every block tag by the user's call (2026-10-21: "I want to take
// tons into account"): who he blocked, red zone, short yardage and 3rd/4th
// down by pass / run block. Held out it's level with today's model (+0.1%),
// so it costs nothing, and the ridge keeps a thin tag (5 tagged 3rd/4th-down
// pass blocks on that date) near 0 until it has the reps.
// Double coverage (WR SAE / cSAE, TE-SAER) is on from its first tagged route,
// also the user's call (2026-10-21): it replaced the Double coverage button,
// and elite WRs are doubled more than one coverage pick let him chart. 0
// tagged doubles on that date, so it moves nothing until he charts some.
//
// WR SAE / cSAE red zone, on 2026-12-03 (the user's OK): the first tag to
// clear the full bar since 2026-10-21. 248 tagged red-zone routes from 31
// WRs, open 60.9% against 67.7% expected with everything else on. Held out on
// top of Double coverage and the switched-on sub-routes: log loss per tagged
// route .50612 → .50428 (0.36%), better in 4 of 5 folds, and none of 200
// shuffles of the tag across the tagged routes did as well (p .005). Same
// day, still off: QB 3rd/4th down (120 throws, 3/5 folds, p .23), RB red zone
// (270 runs, 4/5, p .23), WR 3rd/4th down (206 routes, 3/5, p .24).
export const ENABLED_TAG_CORRECTIONS: Record<CorrectionKey, readonly string[]> = {
  qb_aae: ["play_action"],
  rb_srae: ["hit_behind_line", "short_yardage", "third_fourth_down"],
  wr_sae: ["double_coverage", "red_zone"],
  te_saer: ["double_coverage"],
  te_saeb: ["blocked_defender", "red_zone", "third_fourth_down", "short_yardage"],
};

// ── Sub-routes (routeVariants.ts) ────────────────────────────────────────
// A sub-route switched on judges its routes against their own expected rate
// instead of their route family's (the user, 2026-11-10: a WR who runs a lot
// of Love of the Game nines, clear-outs nobody wins, shouldn't pile up missed
// nines). It's a correction like a tag's, on top of today's model, with one
// more anchor: within each family, the split routes' expected total stays
// what today's model says. So switching Love of the Game on lowers its own
// expected open rate and raises the family's other split nines' to match:
// credit moves only between that family's routes (except a family judged at
// its own level, OWN_LEVEL_FAMILIES: WR nines from 2026-11-18). Unsplit
// routes (charted before sub-routes, 2026-10-23) and every other route are
// judged as before, and the user's raw win rates don't change.
//
// One sub-route at a time (the user's plan, 2026-11-10): the family's other
// sub-routes stay pooled as "rest" until each is switched on. Each is switched
// on only after its own held-out test (heldOutSubRouteTests) improves, the bar
// every tag clears.
//
// Love of the Game, WR SAE / cSAE and TE-SAER (the user's go, 2026-11-10):
// 0 open on 16 WR routes (6 WRs) and 6 TE routes (3 TEs), against 48% for
// the nines charted since the press redefinition. Held out by prospect on
// the real data that day, through this code: WR log loss per tagged route
// .56460 → .55880, better in 5 of 5 folds, and none of 200 shuffles of the
// label across the 88 split nines did as well (p .005). TE is under the test
// floor (6 routes, 3 TEs); run anyway it improves .60019 → .59711 in 4 of 5
// folds, and it's on with WR's, as the user asked. The ridge keeps a thin
// sub-route modest: WR Love of the Game's expected open rate went 38.5% →
// 20.7% and the other 72 split nines' 40.2% → 44.1% (TE 57.7% → 46.2% and
// 55.8% → 59.1%); both move toward the real rates as routes come in. cSAE
// leaves nines out, so for WRs it reaches SAE and the role buckets' route
// reads.
//
// The full bar, rerun 2026-11-10 afternoon on every testable sub-route (each
// against what's already on in its family; the user: "do the switch based on
// your recommendations"): lower held-out loss, better in most folds, and a
// chance check (200 shuffles of the label across the family's other split
// routes, p ≤ .05).
//   - Passed: WR Love of the Game again (18 routes, 7 WRs, 5/5 folds, p .005);
//     TE Flat, True Flat vs Quick Out (22 and 21 routes from 5 TEs, 68% vs
//     91% won, 4/5 folds, p .015 / .010). Flat has only those two, so it's
//     one split and both go on together: True Flat's expected 76.9% → 73.5%,
//     Quick Out's 74.2% → 77.8%, TE-SAER moves −0.14 to +0.15.
//   - Close, not yet (chance check): WR Curl Short and Curl Intermediate (74
//     and 35 routes, 84% vs 60% won, 4/5 folds, p .16 / .10).
//   - No gain: WR Nine once Love of the Game is on (0/5 folds; its first pass
//     was Love of the Game's own signal), Dig Intermediate, True Slant, Drag,
//     Post Deep.
//
// WR, the user's call (2026-11-18), not the bar: Nine, Back Shoulder Fade,
// Seam, Curl Short and Intermediate, True Slant, Drag, Quick Out, True Flat
// and Zig. That day's full bar (on top of Love of the Game) had none passing:
// Curl Short 190 routes 3/5 folds p .31, Curl Intermediate 128 3/5 p .13,
// Drag 76 5/5 p .10 improved but missed the chance check; Nine, True Slant,
// Quick Out, True Flat, Back Shoulder Fade and Seam showed no held-out gain; Zig
// (21 routes) had too few other Other routes to test. The ridge and the
// family anchor keep a wrong offset small, and the user's rule is that every
// sub-route goes on eventually. Each family's unswitched sub-routes stay
// pooled as "rest": Nine's Sluggo, Out and Up, Stop and Go; Slant's
// Slant Stop and Square In (Deep Slant merged into Post's Skinny Post on 2026-12-03; Dig's Short moved here as
// Square In on 2026-12-06); Curl's Deep; Other's Wheel, Block and Release,
// Texas, Option. TE-SAER unchanged.
//
// TE-SAER Curl Short (the board's "Smoke"; key "short") and Curl
// Intermediate, the user's call (2026-12-16: "turn on Curl Short as a sub
// route for TE's thats my decision", then "turn on curl intermediate also"),
// not the bar: 126 split TE curls Short from 12 TEs won 81.0%, 49 Curl
// Intermediate from 11 won 65.3% (72 older curls unsplit, 80.6%; no TE Curl
// Deep charted yet). Curl's Deep stays pooled as "rest"; the family anchor
// moves credit only between a TE's split curls.
export type SubRouteId = `${string}:${string}`;
export const SUB_ROUTE_REST = "rest";

// Route families whose split routes are judged at their own level (the user,
// 2026-11-18: "I almost guarantee clearouts effected the previous guys").
// Before sub-routes (2026-10-23), a clear-out was charted as a plain nine, so
// today's model reads nines as hard: the 2,542 older WR nines were won 39.4%.
// Split out, the nines a receiver is trying to win were won 60.3% (315, Love
// of the Game aside), and with every nine sub-route on the split nines still
// beat the model by ~10 points as a family (51% won vs ~41% expected), which
// the family anchor can't change: it only moves credit between sub-routes.
// So for WR nines the anchor is to what the split nines actually won: as a
// group they're judged at the charted pool's own rate, Love of the Game's
// clear-outs at theirs, and the rest of the WR level is set without them.
// Older nines are judged exactly as before (their clear-outs can't be told
// apart). TE shows the same pattern (61 older nines won 44%, 21 split
// nines 76% without Love of the Game) but has only 27 split nines to anchor
// to; left off until it has more.
export const OWN_LEVEL_FAMILIES: Record<CorrectionKey, readonly string[]> = {
  qb_aae: [], rb_srae: [], te_saeb: [], te_saer: [],
  wr_sae: ["nine"],
};

// Sub-routes nobody tries to win, judged at exactly 0% wherever they're on
// (the user, 2026-11-18: "I will never chart a love for the game route as
// WON. If a love for the game route is won then i consider it a Nine route as
// the reciever truely tried to win the route and didnt just jog"). There's no
// skill to measure, so no ridge: the ridge had held Love of the Game at 15%
// expected (21.6% once WR nines got their own level) on 0 of 57 won. Such a
// route neither costs nor credits a player; it's left out of the correction's
// fit, and in a family anchored to today's model its share of the family's
// expected total still moves to the family's other split routes.
// Since 2026-12-16 Love of the Game isn't graded at all (the user: "the same as if i marked No Route Run for everything
// except the Route Count"; routeVariants.ts COUNT_ONLY_SUB_ROUTES, migration 144): its routes never reach a cell, so it
// left ENABLED_SUB_ROUTES. It stays here so a stray one would still be judged at 0%, never as a missed nine.
export const NEVER_WON_SUB_ROUTES: readonly SubRouteId[] = ["nine:love_of_the_game"];
// The logit a never-won bucket carries: expected ~4e-18, 0% to any precision shown.
const NEVER_WON_LOGIT = -40;

export const ENABLED_SUB_ROUTES: Record<CorrectionKey, readonly SubRouteId[]> = {
  qb_aae: [], rb_srae: [], te_saeb: [],
  wr_sae: [
    "nine:nine", "nine:back_shoulder_fade", "nine:seam",
    "curl:short", "curl:intermediate",
    "slant:true_slant", "slant:drag",
    "flat:quick_out", "flat:true_flat",
    "other:zig",
  ],
  te_saer: ["flat:true_flat", "flat:quick_out", "curl:short", "curl:intermediate"],
};

/** A route or sub-route key as a label ("love_of_the_game" → "Love of the game"). */
const keyLabel = (k: string) => (k.charAt(0).toUpperCase() + k.slice(1)).replace(/_/g, " ");
export const subRouteLabel = (id: SubRouteId) => {
  const [route, variant] = id.split(":");
  return `${keyLabel(route)}: ${keyLabel(variant)}`;
};

/** The sub-route a row carries (route type + route_variant), or null when unsplit. */
export function subRouteOf(row: object): SubRouteId | null {
  const r = row as { route_type?: unknown; route_variant?: unknown };
  return typeof r.route_type === "string" && typeof r.route_variant === "string" && r.route_variant
    ? `${r.route_type}:${r.route_variant}` : null;
}

/**
 * One spec per route family with a sub-route switched on: a bucket per
 * switched-on sub-route, and "rest" for the family's other split routes.
 * Unsplit routes and other families carry no bucket. A family in `ownLevel`
 * is judged at its own level (OWN_LEVEL_FAMILIES).
 */
export function subRouteSpecs(ids: readonly SubRouteId[], ownLevel: readonly string[] = []): DifficultyTagSpec[] {
  const byFamily = new Map<string, string[]>();
  for (const id of ids) {
    const [route, variant] = id.split(":");
    const list = byFamily.get(route) ?? [];
    if (!list.includes(variant)) list.push(variant);
    byFamily.set(route, list);
  }
  return [...byFamily].map(([route, variants]) => ({
    column: `sub_route:${route}`,
    label: `${keyLabel(route)} sub-routes (${variants.map(keyLabel).join(", ")})`,
    buckets: [...variants, SUB_ROUTE_REST],
    family: route,
    ...(ownLevel.includes(route) ? { ownLevel: true as const } : {}),
    ...(variants.some((v) => NEVER_WON_SUB_ROUTES.includes(`${route}:${v}`))
      ? { neverWon: variants.filter((v) => NEVER_WON_SUB_ROUTES.includes(`${route}:${v}`)) }
      : {}),
    bucketOf: (row: object) => {
      const r = row as { route_type?: unknown; route_variant?: unknown };
      if (r.route_type !== route || typeof r.route_variant !== "string" || !r.route_variant) return null;
      return variants.includes(r.route_variant) ? r.route_variant : SUB_ROUTE_REST;
    },
  }));
}

// Re-center a model's tagged era on its older eras (the era scale check's fix):
// the tagged plays' mean residual is set to the older plays' instead of being
// left where today's model puts it. Off until the check shows a drift.
export const RECENTER_TAGGED: Record<CorrectionKey, boolean> = {
  qb_aae: false, rb_srae: false, wr_sae: false, te_saer: false, te_saeb: false,
};

// How much a garbage-time play counts in a prospect's own sample (1 = in full,
// 0 = left out). Garbage time was dropped from every board on 2026-12-16 (the
// user; 7 tagged plays in all by October, never enough to test), and its
// held-out test with it: the plays tagged before count in full. Untagged plays
// have no garbage-time flag, so this can only ever touch tagged plays.
export const GARBAGE_TIME_WEIGHT: Record<CorrectionKey, number> = {
  qb_aae: 1, rb_srae: 1, wr_sae: 1, te_saer: 1, te_saeb: 1,
};

// Ridge strength for the tag effects, in pseudo-plays: the most conservative
// of the base models' (QB / TE use 10), so a tag needs real volume to move.
export const TAG_CORRECTION_LAMBDA = 10;

// Readiness for the held-out test: enough prospects to hold out (5 folds),
// enough tagged plays, and enough of each tag's non-default value.
export const TEST_MIN_PROSPECTS = 5;
export const TEST_MIN_TAGGED_PLAYS = 200;
export const TEST_MIN_ON_PLAYS = 30;
const TEST_FOLDS = 5;

type Row = object;
const val = (row: Row, column: string): unknown => (row as Record<string, unknown>)[column];

/** The model bucket a row carries for a tag, or null (reference value or untagged). */
export function tagBucket(spec: DifficultyTagSpec, row: Row): string | null {
  if (spec.bucketOf) {
    const b = spec.bucketOf(row);
    return b != null && spec.buckets.includes(b) ? b : null;
  }
  const v = val(row, spec.column);
  if (v === true) return spec.buckets.includes("on") ? "on" : null;
  return typeof v === "string" && spec.buckets.includes(v) ? v : null;
}

export function correctionDesign<T extends Row>(specs: readonly DifficultyTagSpec[]): DifficultyDesign<T> {
  return makeDesign<T>(specs.map((s) => [s.buckets, (row: T) => tagBucket(s, row)] as const));
}

/** The enabled specs for a model: its tags (by column, in DIFFICULTY_TAGS
 *  order), then its switched-on sub-routes (one spec per route family). */
export function enabledSpecs(
  key: CorrectionKey,
  enabled: readonly string[] = ENABLED_TAG_CORRECTIONS[key],
  subRoutes: readonly SubRouteId[] = ENABLED_SUB_ROUTES[key],
): DifficultyTagSpec[] {
  return [...DIFFICULTY_TAGS[key].filter((s) => enabled.includes(s.column)), ...subRouteSpecs(subRoutes, OWN_LEVEL_FAMILIES[key])];
}

type WithModel<T> = FittedDifficulty<T> & { model: Float64Array };

export interface CorrectionInputs<T> {
  /** The base model's training rows (raw plays, or WR route cells). */
  rows: readonly T[];
  outcome: (row: T) => number;
  /** Whether a row is a tagged play (or a cell of tagged routes). */
  tagged: (row: T) => boolean;
  /** Plays a row stands for (1 for a raw play, n for a cell). */
  countOf?: (row: T) => number;
}

/**
 * Fit the correction on the tagged rows, today's logit as the offset. Null
 * with no specs and no re-centering, or no tagged rows.
 * `recenterTo`: the older eras' mean residual (a fraction); when given, the
 * level is set so the tagged rows' mean residual matches it. Otherwise the
 * tagged rows' expected total matches today's model on them.
 */
export function fitTagCorrection<T extends Row>(
  base: WithModel<T>,
  inp: CorrectionInputs<T>,
  specs: readonly DifficultyTagSpec[],
  { lambda = TAG_CORRECTION_LAMBDA, recenterTo }: { lambda?: number; recenterTo?: number } = {},
): DifficultyCorrection<T> | null {
  if (specs.length === 0 && recenterTo == null) return null;
  const tagged = inp.rows.filter(inp.tagged);
  if (tagged.length === 0) return null;
  const count = inp.countOf ?? (() => 1);
  const design = correctionDesign<T>(specs);
  const zBase = tagged.map((r) => baseLogitFor(base, r));
  const colsOf = tagged.map((r) => design.cols(r));
  // A spec learned on other buckets than it is judged with (learnBucketOf): the fit reads those, and
  // everything after it (the level, the families, the judging) the row's own.
  const learnDesign = specs.some((sp) => sp.learnBucketOf)
    ? correctionDesign<T>(specs.map((sp) => (sp.learnBucketOf ? { ...sp, bucketOf: sp.learnBucketOf } : sp)))
    : design;
  const learnCols = learnDesign === design ? colsOf : tagged.map((r) => learnDesign.cols(r));
  // Never-won buckets' columns: their routes are pinned at 0% (below), so they
  // stay out of the fit.
  const neverWonCols = new Set<number>();
  for (let s = 0, col = 1; s < specs.length; col += specs[s].buckets.length, s++) {
    for (const b of specs[s].neverWon ?? []) {
      const k = specs[s].buckets.indexOf(b);
      if (k >= 0) neverWonCols.add(col + k);
    }
  }
  const pinned = colsOf.map((cs) => cs.some((c) => neverWonCols.has(c)));
  const fitRows = tagged.flatMap((r, i) => (pinned[i] ? [] : [{ cols: learnCols[i], y: inp.outcome(r), w: count(r), offset: zBase[i] }]));
  const fitted = fitRows.length ? fitDifficultyModel(fitRows, design.size, lambda) : new Float64Array(design.size);
  if (!fitted) return null;
  // Sub-route specs' columns (each family's buckets), kept out of the level:
  // their own anchor below holds each family's total where the rest of the
  // correction puts it.
  const families: { from: number; to: number; ownLevel: boolean }[] = [];
  let col = 1;
  for (const s of specs) {
    if (s.family) families.push({ from: col, to: col + s.buckets.length, ownLevel: s.ownLevel === true });
    col += s.buckets.length;
  }
  const isFamilyCol = (c: number) => families.some((f) => c >= f.from && c < f.to);
  // Each row's logit without the level and without any sub-route column.
  const zTags = tagged.map((_, i) => colsOf[i].reduce((z, c) => (isFamilyCol(c) ? z : z + fitted[c]), zBase[i]));
  // A family at its own level sets its own total, so its split routes stay
  // out of the level: what they win can't move every other tagged play.
  const inLevel = tagged.map((_, i) => !families.some((f) => f.ownLevel && colsOf[i].some((c) => c >= f.from && c < f.to)));
  // The anchor: the level that makes the tagged rows' expected total what
  // today's model says (or, re-centered, what the older eras' level says).
  let target = 0;
  if (recenterTo != null) {
    tagged.forEach((r, i) => { if (inLevel[i]) target += count(r) * (inp.outcome(r) - recenterTo); });
  } else {
    tagged.forEach((r, i) => { if (inLevel[i]) target += count(r) / (1 + Math.exp(-zBase[i])); });
  }
  const model = Float64Array.from(fitted);
  model[0] = levelOffset(tagged.flatMap((r, i) => (inLevel[i] ? [{ n: count(r), z: zTags[i] }] : [])), target);
  // Each family's anchor: one shift on all its buckets, so its split routes'
  // expected total is what it'd be without them (the level above is then
  // still exact, since no family's total moved), or, at its own level, what
  // they actually won. A never-won route counts toward that total but takes
  // no shift: it's pinned at 0%, so the family's other routes carry its share.
  for (const f of families) {
    const rows: { n: number; z: number }[] = [];
    let familyTarget = 0;
    tagged.forEach((r, i) => {
      const c = colsOf[i].find((x) => x >= f.from && x < f.to);
      if (c == null) return;
      const n = count(r), z = zTags[i] + model[0];
      familyTarget += f.ownLevel ? n * inp.outcome(r) : n / (1 + Math.exp(-z));
      if (!pinned[i]) rows.push({ n, z: z + fitted[c] });
    });
    const shift = rows.length ? levelOffset(rows, familyTarget) : 0;
    for (let c = f.from; c < f.to; c++) model[c] = fitted[c] + shift;
  }
  for (const c of neverWonCols) model[c] = NEVER_WON_LOGIT;
  return { design, model, applies: inp.tagged };
}

// ── Carries whose down and distance were filled in later ─────────────────
// 2026-12-24 (the user: "Lets mark all those carries"): the RB carries charted
// before the tags (April to September 2026) got 3rd/4th down and Short yardage
// from ESPN's play-by-play, by the rule the pre-marks use (playByPlay.ts
// runMarks). Hit behind the line can't be read off a play-by-play (the user:
// "plenty of time a runner is hit behind the line breaks the tackle and then
// gains yards and the automatic system won't know that happened"), so it stays
// NULL on them: not known, which is not the same as not hit. The board writes
// it on every carry it charts with the tags, so a tagged carry with it NULL is
// one of these.
//
// Such a carry is never in the model's own correction: not in its fit, its
// level, its held-out tests or its tagged era, so the carries charted with
// every tag are judged exactly as they were before the fill. The filled
// carries get a correction of their own instead (FILLED_SITUATION_CORRECTIONS):
// fit on them alone, with only the tags they carry, and anchored on them alone,
// so their expected total stays what today's model says. The fill then only
// moves credit between these carries (a short-yardage conversion counts for
// less, a 1st-and-10 success for more). A tag listed here went through the
// bar on the filled carries themselves, like any other; with none listed, a
// filled carry is judged by today's model alone, as it was before the fill.
//
// The bar, 2026-12-24, on the 1,417 filled carries (34 RBs; 280 short yardage,
// 182 3rd/4th down, 124 both), held out by prospect, on the base model without
// unblocked defender (taken out the same day, aboveExpected.ts):
//   - Short yardage: on. Won 69.3% against 56.5% expected (the carries charted
//     with every tag: 69.8%). Alone .67759 → .67268 (0.73%), 4/5 folds, p .005;
//     on top of 3rd/4th down still 0.43%, 4/5 folds, p .005.
//   - 3rd/4th down: off. Alone it passes (0.27%, 3/5 folds, p .010), but on top
//     of short yardage the held-out loss gets worse (−0.03%; 124 of its 182
//     carries are short yardage too). The marks are kept and shown; the score
//     doesn't read them on these carries.
// What it moved: 31 of the 61 RBs with an SRAE, 1.55 pts at most (Jonah
// Coleman, 16 of his 46 filled carries short yardage), four by a point or
// more; no back without a filled carry moved at all. Without this split (a
// blank Hit behind the line read as "not hit") the same fill moved 51 backs by
// a point or more, 7.1 at most, 28 of them backs with no filled carry.
// The tags on the carries charted with every tag still help held out on the
// new base, each on top of the other two: hit behind the line 11.5% (5/5
// folds), short yardage 1.2% (5/5), 3rd/4th down 0.2% (4/5).
export const FILLED_SITUATION_CORRECTIONS: Record<CorrectionKey, readonly string[]> = {
  qb_aae: [], rb_srae: ["short_yardage"], wr_sae: [], te_saer: [], te_saeb: [],
};

/** A tagged row whose situation tags were filled in later (see above). Only
 *  ever asked about a row the model's `tagged` test already passed. */
export function situationFilled(key: CorrectionKey, row: object): boolean {
  return key === "rb_srae" && (row as { hit_behind_line?: unknown }).hit_behind_line == null;
}

/**
 * Two corrections as one. They never share a row (`a` wins if both claim
 * one), and each keeps its own level and effects: the joined model lays `a`'s
 * columns (its level first) and then `b`'s after a level of 0.
 */
export function joinCorrections<T extends Row>(
  a: DifficultyCorrection<T> | null,
  b: DifficultyCorrection<T> | null,
): DifficultyCorrection<T> | null {
  if (!a || !b) return a ?? b;
  const aAt = 1, bAt = 1 + a.design.size;
  const model = new Float64Array(bAt + b.design.size);
  model.set(a.model, aAt);
  model.set(b.model, bAt);
  return {
    design: {
      size: model.length,
      cols: (row) => (a.applies(row) ? [aAt, ...a.design.cols(row).map((c) => c + aAt)]
        : b.applies(row) ? [bAt, ...b.design.cols(row).map((c) => c + bAt)] : []),
    },
    model,
    applies: (row) => a.applies(row) || b.applies(row),
  };
}

/** The correction a model uses: its enabled tags, re-centered if switched on,
 *  and the filled carries' own (above) beside it. */
export function correctionFor<T extends Row>(
  key: CorrectionKey,
  base: FittedDifficulty<T>,
  inp: CorrectionInputs<T>,
  { enabled = ENABLED_TAG_CORRECTIONS[key], recenter = RECENTER_TAGGED[key], filled = FILLED_SITUATION_CORRECTIONS[key] }:
    { enabled?: readonly string[]; recenter?: boolean; filled?: readonly string[] } = {},
): DifficultyCorrection<T> | null {
  if (!base.model) return null;
  const withModel = { ...base, model: base.model };
  const specs = enabledSpecs(key, enabled);
  const own = { ...inp, tagged: (row: T) => inp.tagged(row) && !situationFilled(key, row) };
  const recenterTo = recenter ? olderMeanResidual(withModel, own) : undefined;
  const main = fitTagCorrection(withModel, own, specs, { recenterTo: recenterTo ?? undefined });
  const filledSpecs = DIFFICULTY_TAGS[key].filter((s) => filled.includes(s.column));
  if (!filledSpecs.length) return main;
  const theirs = { ...inp, tagged: (row: T) => inp.tagged(row) && situationFilled(key, row) };
  return joinCorrections(main, fitTagCorrection(withModel, theirs, filledSpecs));
}

/** The untagged rows' mean residual under today's model (a fraction), or null. */
function olderMeanResidual<T extends Row>(base: WithModel<T>, inp: CorrectionInputs<T>): number | null {
  const count = inp.countOf ?? (() => 1);
  let n = 0, r = 0;
  for (const row of inp.rows) {
    if (inp.tagged(row)) continue;
    const c = count(row);
    n += c;
    r += c * (inp.outcome(row) - 1 / (1 + Math.exp(-baseLogitFor(base, row))));
  }
  return n > 0 ? r / n : null;
}

/** A prospect's sample weight for a play: its season weight, times the
 *  garbage-time weight on a play tagged garbage time. */
export function withGarbageWeight<T extends Row>(key: CorrectionKey, weightOf: (row: T) => number, gtWeight = GARBAGE_TIME_WEIGHT[key]): (row: T) => number {
  if (gtWeight === 1) return weightOf;
  return (row) => weightOf(row) * (val(row, "garbage_time") === true ? gtWeight : 1);
}

// ── Readiness and the held-out test ──────────────────────────────────────

export interface TagReadiness {
  column: string;
  label: string;
  /** Tagged rows (plays) in the model's training set. */
  taggedPlays: number;
  /** Tagged plays carrying each non-reference value, e.g. { on: 41 }. */
  onPlays: Record<string, number>;
  /** Prospects with tagged plays. */
  prospects: number;
  /** Enough to run the held-out test. */
  testable: boolean;
  /** What's missing, when not testable. */
  short: string | null;
  enabled: boolean;
}

export function tagReadiness<T extends Row>(
  key: CorrectionKey,
  inp: CorrectionInputs<T>,
  prospectOf: (row: T) => string | undefined,
): TagReadiness[] {
  const count = inp.countOf ?? (() => 1);
  const tagged = inp.rows.filter(inp.tagged);
  const taggedPlays = tagged.reduce((s, r) => s + count(r), 0);
  const prospects = new Set(tagged.map(prospectOf).filter(Boolean)).size;
  return DIFFICULTY_TAGS[key].map((spec) => {
    const onPlays: Record<string, number> = {};
    for (const b of spec.buckets) onPlays[b] = 0;
    for (const r of tagged) { const b = tagBucket(spec, r); if (b) onPlays[b] += count(r); }
    const thinnest = Math.min(...Object.values(onPlays));
    const gaps = [
      prospects < TEST_MIN_PROSPECTS ? `${prospects}/${TEST_MIN_PROSPECTS} prospects` : null,
      taggedPlays < TEST_MIN_TAGGED_PLAYS ? `${taggedPlays}/${TEST_MIN_TAGGED_PLAYS} tagged plays` : null,
      thinnest < TEST_MIN_ON_PLAYS ? `${thinnest}/${TEST_MIN_ON_PLAYS} ${spec.label.toLowerCase()} plays` : null,
    ].filter((g): g is string => g != null);
    return {
      column: spec.column, label: spec.label, taggedPlays, onPlays, prospects,
      testable: gaps.length === 0,
      short: gaps.length ? gaps.join(" · ") : null,
      enabled: ENABLED_TAG_CORRECTIONS[key].includes(spec.column),
    };
  });
}

export interface TagTestResult {
  column: string;
  label: string;
  /** Held-out log loss per tagged play: today's model, and with this tag. */
  baseLoss: number;
  withLoss: number;
  /** The tag's fitted effect on all the data (log-odds per bucket). */
  effects: Record<string, number>;
  improves: boolean;
  /** Folds where it lowered the held-out loss, of the folds with test plays it touches. */
  foldsBetter: number;
  foldsRun: number;
}

const logLoss = (y: number, p: number) => {
  const q = Math.min(Math.max(p, 1e-9), 1 - 1e-9);
  return -(y * Math.log(q) + (1 - y) * Math.log(1 - q));
};

/** One held-out comparison: the correction with `base` specs (none = today's
 *  model alone) against the correction with `with` specs. `probe` is the spec
 *  being tested, one of `with`: its rows are the ones it touches, and its
 *  buckets are the reported effects. */
interface SpecTest {
  column: string;
  label: string;
  base: readonly DifficultyTagSpec[];
  with: readonly DifficultyTagSpec[];
  probe: DifficultyTagSpec;
}

interface Fold<T> { test: T[]; train: T[]; base: WithModel<T> }

/** The folds of a held-out test: the prospects with tagged plays, dealt into
 *  TEST_FOLDS by id, and today's model refit without each fold's prospects. */
function heldOutFolds<T extends Row>(
  inp: CorrectionInputs<T>,
  prospectOf: (row: T) => string | undefined,
  buildBase: (rows: readonly T[]) => FittedDifficulty<T>,
): Fold<T>[] {
  const ids = [...new Set(inp.rows.filter(inp.tagged).map(prospectOf).filter((x): x is string => !!x))].sort();
  const foldOf = new Map(ids.map((id, i) => [id, i % TEST_FOLDS]));
  const folds: Fold<T>[] = [];
  for (let fold = 0; fold < TEST_FOLDS; fold++) {
    const inFold = (row: T) => foldOf.get(prospectOf(row) ?? "") === fold;
    const test = inp.rows.filter((row) => inp.tagged(row) && inFold(row));
    if (!test.length) continue;
    const train = inp.rows.filter((row) => !inFold(row));
    const base = buildBase(train);
    if (base.model) folds.push({ test, train, base: { ...base, model: base.model } });
  }
  return folds;
}

const logitWith = <T extends Row>(corr: DifficultyCorrection<T> | null, row: T, z: number) =>
  (corr ? logitFromModel(corr.model, corr.design.cols(row), z) : z);

/**
 * K-fold held out by prospect: for each fold, today's model is refit without
 * the fold's prospects (`buildBase`, once per fold for every test), both
 * corrections are fit on the other prospects' tagged plays, and both are
 * scored on the fold's tagged plays. A test improves when the `with` side's
 * held-out log loss is lower.
 */
function heldOutSpecTests<T extends Row>(
  tests: readonly SpecTest[],
  inp: CorrectionInputs<T>,
  prospectOf: (row: T) => string | undefined,
  buildBase: (rows: readonly T[]) => FittedDifficulty<T>,
): TagTestResult[] {
  if (!tests.length) return [];
  const count = inp.countOf ?? (() => 1);
  const folds = heldOutFolds(inp, prospectOf, buildBase);
  const full = buildBase(inp.rows);
  const out: TagTestResult[] = [];
  for (const t of tests) {
    let baseLoss = 0, withLoss = 0, n = 0, foldsBetter = 0, foldsRun = 0;
    for (const { test, train, base } of folds) {
      const trainInp = { ...inp, rows: train };
      const corrBase = t.base.length ? fitTagCorrection(base, trainInp, t.base) : null;
      const corrWith = fitTagCorrection(base, trainInp, t.with);
      let b = 0, w = 0, touched = false;
      for (const row of test) {
        const y = inp.outcome(row), c = count(row);
        const z = baseLogitFor(base, row);
        b += c * logLoss(y, 1 / (1 + Math.exp(-logitWith(corrBase, row, z))));
        w += c * logLoss(y, 1 / (1 + Math.exp(-logitWith(corrWith, row, z))));
        n += c;
        if (tagBucket(t.probe, row) != null) touched = true;
      }
      baseLoss += b; withLoss += w;
      if (touched) { foldsRun++; if (w < b) foldsBetter++; }
    }
    if (n === 0) continue;
    const corr = full.model ? fitTagCorrection({ ...full, model: full.model }, inp, t.with) : null;
    // The probe's columns sit after the buckets of the specs before it.
    let first = 1;
    for (const s of t.with) { if (s === t.probe) break; first += s.buckets.length; }
    const effects: Record<string, number> = {};
    t.probe.buckets.forEach((b, i) => { effects[b] = corr ? corr.model[first + i] : 0; });
    out.push({ column: t.column, label: t.label, baseLoss: baseLoss / n, withLoss: withLoss / n, effects, improves: withLoss < baseLoss, foldsBetter, foldsRun });
  }
  return out;
}

/** A tag's comparison: everything switched on without it against everything
 *  switched on with it, so the test reads what switching it on (or, for one
 *  that's on, off) changes. Until 2026-12-03 each tag was tested alone against
 *  today's model, which let a tag pass on a signal another tag already held. */
function tagSpecTest(key: CorrectionKey, spec: DifficultyTagSpec, enabled: readonly string[], subRoutes: readonly SubRouteId[]): SpecTest {
  return {
    column: spec.column, label: spec.label,
    base: enabledSpecs(key, enabled.filter((c) => c !== spec.column), subRoutes),
    with: enabledSpecs(key, enabled.includes(spec.column) ? enabled : [...enabled, spec.column], subRoutes),
    probe: spec,
  };
}

/** The held-out test for a model's testable tags (tagReadiness), each on top
 *  of the tags and sub-routes already on (tagSpecTest). */
export function heldOutTagTest<T extends Row>(
  key: CorrectionKey,
  inp: CorrectionInputs<T>,
  prospectOf: (row: T) => string | undefined,
  buildBase: (rows: readonly T[]) => FittedDifficulty<T>,
  enabled: readonly string[] = ENABLED_TAG_CORRECTIONS[key],
  subRoutes: readonly SubRouteId[] = ENABLED_SUB_ROUTES[key],
): TagTestResult[] {
  const ready = new Set(tagReadiness(key, inp, prospectOf).filter((r) => r.testable).map((r) => r.column));
  const tests = DIFFICULTY_TAGS[key].filter((s) => ready.has(s.column)).map((spec) => tagSpecTest(key, spec, enabled, subRoutes));
  return heldOutSpecTests(tests, inp, prospectOf, buildBase);
}

/** Better held out, and in most of the folds it touches: the cheap part of the
 *  bar, read off a test's result. The chance check (below) is the rest. */
export const clearsFolds = (t: Pick<TagTestResult, "improves" | "foldsBetter" | "foldsRun">) =>
  t.improves && t.foldsBetter > t.foldsRun / 2;

// ── Sub-route readiness and test ─────────────────────────────────────────
// Every sub-route charted on a model's tagged routes, how far it is from a
// test, and the test once it's there. The test can run early (15 routes from
// 5 prospects, with 15 of the family's other split routes to compare): a big
// gap like Love of the Game's passes on that; a gap of ~8 pts needs ~100
// routes from ~15 prospects (SUB_ROUTE_FULL_REPS, the 2026-11-10 estimate),
// shown as the progress bar to watch.
export const SUB_ROUTE_TEST_MIN_REPS = 15;
export const SUB_ROUTE_TEST_MIN_PROSPECTS = 5;
export const SUB_ROUTE_FULL_REPS = 100;
export const SUB_ROUTE_FULL_PROSPECTS = 15;

export interface SubRouteReadiness {
  id: SubRouteId;
  label: string;
  /** Its tagged routes, and how many were won (open / block success). */
  reps: number;
  wins: number;
  prospects: number;
  /** The family's other split routes. */
  restReps: number;
  restWins: number;
  testable: boolean;
  short: string | null;
  enabled: boolean;
}

export function subRouteReadiness<T extends Row>(
  key: CorrectionKey,
  inp: CorrectionInputs<T>,
  prospectOf: (row: T) => string | undefined,
): SubRouteReadiness[] {
  const count = inp.countOf ?? (() => 1);
  const own = new Map<SubRouteId, { reps: number; wins: number; prospects: Set<string> }>();
  const family = new Map<string, { reps: number; wins: number }>();
  for (const row of inp.rows) {
    if (!inp.tagged(row)) continue;
    const id = subRouteOf(row);
    if (!id) continue;
    const c = count(row), won = c * inp.outcome(row);
    const a = own.get(id) ?? { reps: 0, wins: 0, prospects: new Set<string>() };
    a.reps += c; a.wins += won;
    const pid = prospectOf(row);
    if (pid) a.prospects.add(pid);
    own.set(id, a);
    const route = id.split(":")[0];
    const f = family.get(route) ?? { reps: 0, wins: 0 };
    f.reps += c; f.wins += won;
    family.set(route, f);
  }
  return [...own].map(([id, a]) => {
    const f = family.get(id.split(":")[0])!;
    const restReps = f.reps - a.reps, restWins = f.wins - a.wins;
    const gaps = [
      a.reps < SUB_ROUTE_TEST_MIN_REPS ? `${Math.round(a.reps)}/${SUB_ROUTE_TEST_MIN_REPS} routes` : null,
      a.prospects.size < SUB_ROUTE_TEST_MIN_PROSPECTS ? `${a.prospects.size}/${SUB_ROUTE_TEST_MIN_PROSPECTS} prospects` : null,
      restReps < SUB_ROUTE_TEST_MIN_REPS ? `${Math.round(restReps)}/${SUB_ROUTE_TEST_MIN_REPS} other split routes to compare` : null,
    ].filter((g): g is string => g != null);
    return {
      id, label: subRouteLabel(id), reps: a.reps, wins: a.wins, prospects: a.prospects.size, restReps, restWins,
      testable: gaps.length === 0, short: gaps.length ? gaps.join(" · ") : null,
      enabled: ENABLED_SUB_ROUTES[key].includes(id),
    };
  }).sort((x, y) => y.reps - x.reps || x.id.localeCompare(y.id));
}

/**
 * Each testable sub-route's held-out test: what it adds on top of the
 * sub-routes already switched on in its family (2026-11-10: a Nine tested
 * alone against the rest of the nines just re-found Love of the Game, which
 * the rest held). With none on in the family, against today's model. An
 * already-on sub-route is tested against its family's others. `column` is
 * its id.
 */
export function heldOutSubRouteTests<T extends Row>(
  key: CorrectionKey,
  inp: CorrectionInputs<T>,
  prospectOf: (row: T) => string | undefined,
  buildBase: (rows: readonly T[]) => FittedDifficulty<T>,
  ready: readonly SubRouteReadiness[] = subRouteReadiness(key, inp, prospectOf),
  enabled: readonly SubRouteId[] = ENABLED_SUB_ROUTES[key],
): TagTestResult[] {
  const tests = ready.filter((r) => r.testable).map((r) => subRouteSpecTest(key, r.id, r.label, enabled));
  return heldOutSpecTests(tests, inp, prospectOf, buildBase);
}

/** A sub-route's comparison: its family's other switched-on sub-routes, without and with it. */
function subRouteSpecTest(key: CorrectionKey, id: SubRouteId, label: string, enabled: readonly SubRouteId[]): SpecTest {
  const family = id.split(":")[0];
  const others = enabled.filter((x) => x !== id && x.split(":")[0] === family);
  const withSpecs = subRouteSpecs([...others, id], OWN_LEVEL_FAMILIES[key]);
  return { column: id, label, base: subRouteSpecs(others, OWN_LEVEL_FAMILIES[key]), with: withSpecs, probe: withSpecs[0] };
}

// ── The chance check ─────────────────────────────────────────────────────
// A lower held-out loss alone isn't the bar: a label that carries nothing
// still "improves" by a hair about half the time (2026-12-03: seven tests on
// the page read as passing on gains of .0000 to .0005, and one was real). So
// a tag or sub-route also has to beat chance, the same check the game context
// inputs clear (contextEffects.ts): its held-out gain must be matched by at
// most 5% of runs with its label shuffled across the plays that could carry
// it. For a tag that's every tagged play (the other tags stay put); for a
// sub-route, its family's split routes that aren't another switched-on
// sub-route. Seeded, so the same data always gives the same answer.
//
// It's slow (each shuffle refits the correction in every fold), so it's a run
// stepped one shuffle at a time: the page spreads it over idle ticks, and it
// stops as soon as enough shuffles have matched the real gain that p can no
// longer come in under the line.
export const CHANCE_SHUFFLES = 200;
export const CHANCE_P_MAX = 0.05;

export interface ChanceResult {
  /** Shuffles run, and how many did at least as well as the real labels. */
  shuffles: number;
  atLeast: number;
  /** (1 + atLeast) / (1 + CHANCE_SHUFFLES). Stopped early, it's the least p could have ended at. */
  p: number;
  /** Stopped before CHANCE_SHUFFLES: p was already past the line (or there was no gain to test). */
  stoppedEarly: boolean;
  /** Lower held-out loss, better in most folds, and p ≤ CHANCE_P_MAX. */
  passes: boolean;
}

export interface ChanceRun {
  /** Run one more shuffle (the first call also fits the real labels). True once finished. */
  step(): boolean;
  /** The result; final once step() has returned true. */
  result(): ChanceResult;
}

interface ChanceFold<T> { base: WithModel<T>; testIdx: number[]; trainIdx: number[] }

/** A model's tagged plays, one row per play, and its held-out folds: shared by
 *  every chance run on the model, built on first use. */
export interface ChanceContext<T> {
  inp: CorrectionInputs<T>;
  get(): { units: T[]; folds: ChanceFold<T>[] };
}

/**
 * `unitsOf` splits a row that stands for several plays into one row per play
 * (a WR cell of n routes), so a label can be shuffled play by play; rows that
 * are single plays need none. The folds are heldOutSpecTests' own.
 */
export function chanceContext<T extends Row>(
  inp: CorrectionInputs<T>,
  prospectOf: (row: T) => string | undefined,
  buildBase: (rows: readonly T[]) => FittedDifficulty<T>,
  unitsOf: (row: T) => readonly T[] = (row) => [row],
): ChanceContext<T> {
  let built: { units: T[]; folds: ChanceFold<T>[] } | null = null;
  return {
    inp,
    get() {
      if (built) return built;
      const units = inp.rows.filter(inp.tagged).flatMap((row) => [...unitsOf(row)]);
      const ids = [...new Set(units.map(prospectOf).filter((x): x is string => !!x))].sort();
      const foldOf = new Map(ids.map((id, i) => [id, i % TEST_FOLDS]));
      const folds: ChanceFold<T>[] = [];
      for (let fold = 0; fold < TEST_FOLDS; fold++) {
        const inFold = (row: T) => foldOf.get(prospectOf(row) ?? "") === fold;
        const testIdx = units.flatMap((u, i) => (inFold(u) ? [i] : []));
        if (!testIdx.length) continue;
        const base = buildBase(inp.rows.filter((row) => !inFold(row)));
        if (!base.model) continue;
        folds.push({ base: { ...base, model: base.model }, testIdx, trainIdx: units.flatMap((u, i) => (inFold(u) ? [] : [i])) });
      }
      built = { units, folds };
      return built;
    },
  };
}

// xorshift32, as contextEffects.ts seeds its shuffles.
function seededRandom(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

function shuffleInPlace<V>(xs: V[], rand: () => number): V[] {
  for (let i = xs.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [xs[i], xs[j]] = [xs[j], xs[i]];
  }
  return xs;
}

/** One chance run: `relabel` returns the context's plays with the tested label shuffled. */
function chanceRun<T extends Row>(
  ctx: ChanceContext<T>,
  t: SpecTest,
  relabel: (units: readonly T[], rand: () => number) => T[],
  { shuffles = CHANCE_SHUFFLES, seed = 20261203 }: { shuffles?: number; seed?: number } = {},
): ChanceRun {
  const count = ctx.inp.countOf ?? (() => 1);
  const rand = seededRandom(seed);
  // The most shuffles that may match the real gain with p still at the line.
  const maxAtLeast = Math.floor(CHANCE_P_MAX * (1 + shuffles) - 1);
  let real: { gain: number; mostFolds: boolean } | null = null;
  let ran = 0, atLeast = 0, done = false;

  // Each fold's held-out loss on `labelled` plays under `specs` (none = today's model alone).
  const losses = (labelled: readonly T[], specs: readonly DifficultyTagSpec[]): number[] =>
    ctx.get().folds.map(({ base, testIdx, trainIdx }) => {
      const corr = specs.length
        ? fitTagCorrection(base, { rows: trainIdx.map((i) => labelled[i]), outcome: ctx.inp.outcome, tagged: () => true, countOf: ctx.inp.countOf }, specs)
        : null;
      let loss = 0;
      for (const i of testIdx) {
        const row = labelled[i];
        loss += count(row) * logLoss(ctx.inp.outcome(row), 1 / (1 + Math.exp(-logitWith(corr, row, baseLogitFor(base, row)))));
      }
      return loss;
    });
  const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
  // The base side never reads the shuffled label, so its loss is the same for every shuffle.
  let baseTotal = 0;

  const result = (): ChanceResult => {
    const p = (1 + atLeast) / (1 + shuffles);
    return {
      shuffles: ran, atLeast, p, stoppedEarly: ran < shuffles,
      passes: done && ran === shuffles && real != null && real.gain > 0 && real.mostFolds && p <= CHANCE_P_MAX,
    };
  };
  return {
    step() {
      if (done) return true;
      const { units, folds } = ctx.get();
      if (!real) {
        const b = losses(units, t.base), w = losses(units, t.with);
        let better = 0, touched = 0;
        folds.forEach((f, k) => {
          if (!f.testIdx.some((i) => tagBucket(t.probe, units[i]) != null)) return;
          touched++;
          if (w[k] < b[k]) better++;
        });
        baseTotal = sum(b);
        real = { gain: baseTotal - sum(w), mostFolds: better > touched / 2 };
        // Nothing to beat chance with: no shuffle would change the answer.
        if (!(real.gain > 0) || !real.mostFolds) { atLeast = shuffles; done = true; }
        return done;
      }
      const gain = baseTotal - sum(losses(relabel(units, rand), t.with));
      ran++;
      if (gain >= real.gain) atLeast++;
      if (ran >= shuffles || atLeast > maxAtLeast) done = true;
      return done;
    },
    result,
  };
}

/** The chance run for a tag on top of what's on (tagSpecTest): its column's
 *  values shuffled across the model's tagged plays. Null for an unknown tag. */
export function tagChanceRun<T extends Row>(
  ctx: ChanceContext<T>,
  key: CorrectionKey,
  column: string,
  opts: { shuffles?: number; seed?: number; enabled?: readonly string[]; subRoutes?: readonly SubRouteId[] } = {},
): ChanceRun | null {
  const spec = DIFFICULTY_TAGS[key].find((s) => s.column === column);
  if (!spec) return null;
  const t = tagSpecTest(key, spec, opts.enabled ?? ENABLED_TAG_CORRECTIONS[key], opts.subRoutes ?? ENABLED_SUB_ROUTES[key]);
  return chanceRun(ctx, t, (units, rand) => {
    const vals = shuffleInPlace(units.map((u) => val(u, column)), rand);
    return units.map((u, i) => (vals[i] === val(u, column) ? u : { ...u, [column]: vals[i] }));
  }, opts);
}

// A stand-in sub-route for a shuffled route that isn't the tested one: it falls in its family's "rest".
const SHUFFLED_OTHER = "shuffled_other";

/** The chance run for a sub-route on top of its family's switched-on ones
 *  (subRouteSpecTest): its label shuffled across the family's split routes
 *  that aren't another switched-on sub-route. */
export function subRouteChanceRun<T extends Row>(
  ctx: ChanceContext<T>,
  key: CorrectionKey,
  id: SubRouteId,
  opts: { shuffles?: number; seed?: number; enabled?: readonly SubRouteId[] } = {},
): ChanceRun {
  const [family, variant] = id.split(":");
  const enabled = opts.enabled ?? ENABLED_SUB_ROUTES[key];
  const others = enabled.filter((x) => x !== id && x.split(":")[0] === family).map((x) => x.split(":")[1]);
  const t = subRouteSpecTest(key, id, subRouteLabel(id), enabled);
  const variantOf = (u: T) => val(u, "route_variant");
  return chanceRun(ctx, t, (units, rand) => {
    const pool = units.flatMap((u, i) => {
      const v = variantOf(u);
      return val(u, "route_type") === family && typeof v === "string" && v && !others.includes(v) ? [i] : [];
    });
    const k = pool.filter((i) => variantOf(units[i]) === variant).length;
    const chosen = new Set(shuffleInPlace([...pool], rand).slice(0, k));
    const inPool = new Set(pool);
    return units.map((u, i) => (inPool.has(i) ? { ...u, route_variant: chosen.has(i) ? variant : SHUFFLED_OTHER } : u));
  }, opts);
}


// ── Era scale check ──────────────────────────────────────────────────────

export interface EraResidual { n: number; mean: number; se: number | null }
export type EraResiduals = Partial<Record<PlayEra, EraResidual>>;

/** Mean residual (actual − expected) of each era's plays under the model, in
 *  the residual's units. `residual` is the row's sum over its `countOf` plays. */
export function eraResiduals<T extends Row>(
  rows: readonly T[],
  eraOf: (row: T) => PlayEra,
  residual: (row: T) => number,
  countOf: (row: T) => number = () => 1,
  /** Per-row sum of squared residuals (a cell's), for the SE; default r². */
  sqOf?: (row: T) => number,
): EraResiduals {
  const acc: Partial<Record<PlayEra, { n: number; s: number; sq: number }>> = {};
  for (const row of rows) {
    const e = eraOf(row);
    const a = (acc[e] ??= { n: 0, s: 0, sq: 0 });
    const r = residual(row);
    a.n += countOf(row);
    a.s += r;
    a.sq += sqOf ? sqOf(row) : r * r;
  }
  const out: EraResiduals = {};
  for (const [era, a] of Object.entries(acc) as [PlayEra, { n: number; s: number; sq: number }][]) {
    const mean = a.s / a.n;
    const variance = a.n > 1 ? Math.max(0, (a.sq - a.n * mean * mean) / (a.n - 1)) : null;
    out[era] = { n: a.n, mean, se: variance != null ? Math.sqrt(variance / a.n) : null };
  }
  return out;
}

// The tagged era needs this many plays before a drift is called.
export const ERA_CHECK_MIN_TAGGED = 300;

export interface EraDrift {
  /** Tagged minus in-app untagged, pts (null without both). */
  drift: number | null;
  se: number | null;
  /** Enough tagged plays, and the drift is beyond 2 SE. */
  flagged: boolean;
  enough: boolean;
}

export function eraDrift(r: EraResiduals): EraDrift {
  const t = r.tagged, o = r.in_app;
  const enough = (t?.n ?? 0) >= ERA_CHECK_MIN_TAGGED;
  if (!t || !o || t.se == null || o.se == null) return { drift: null, se: null, flagged: false, enough };
  const drift = t.mean - o.mean;
  const se = Math.sqrt(t.se ** 2 + o.se ** 2);
  return { drift, se, flagged: enough && Math.abs(drift) > 2 * se, enough };
}
