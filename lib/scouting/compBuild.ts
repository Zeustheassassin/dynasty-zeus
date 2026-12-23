// Player comps: build (2026-12-23). A prospect's height, weight and 40 as a
// part of "projects like" (compProjection.ts).
//
// The user, 2026-12-23, reversing his call of 12/11 ("no i dont think it
// should be about size and speed"): "I think it needs to pair the prospects by
// Height Weight and Speed after the combine results pro day results etc come
// in. I still think we primarily want to pair the players by the charting
// results (what they are good at) but I dont need a 6'5" Power slot paired in
// with a 5'8" Speed Slot even if they have success at the same routes. Its a
// completly different proto type WR. It can use whatever a prospect currently
// has available to it from a height weight speed standpoint but it becomes
// most true after the combine and pro days".
//
// What is read, the best on file for each:
//   - Height and weight: the measured ones once a combine, pro day or all-star
//     measurement is saved (measuredSize.ts writes them over the listed ones),
//     else the listed ones. Without a measured size, a weigh-in saved with his
//     40 is his weight (bio weights run 5 to 9 lb heavy: speedFloor.ts).
//   - The 40: his timed one, a pro day's on the combine's scale (+0.05), else
//     a projected one (Fill 40s) at FORTY_PROJECTED_WEIGHT: it is a site's
//     guess. No 40 on either side: the pair is compared on height and weight.
//
// Two builds' distance: each reading's squared gap over the pool's usual one
// (the mean over every pair at the position), averaged over the readings both
// have. The scales and the usual pair's distance come from the pool as it
// stands (`buildModel`), not from a saved file, so a measurement counts from
// the moment it is saved, with no refit.
//
// How much it counts: BUILD_SHARE of the match, the charting the rest. That
// share is CHOSEN, not measured: the half test that weighs the charting
// readings can't weigh a build (a prospect's height is the same in both halves
// of his games, so it would read as perfectly reliable whatever it is worth).
// The gap is squared, so two builds a little apart cost almost nothing and two
// prototypes apart (a 6'5" 225 receiver and a 5'8" 170 one) cost nearly all of
// the match.
//
// Pure. It feeds no score.
import type { FortySource, Prospect, SizeSource } from "../types";
import { parseMeasuredHeight, sizeSourceInfo } from "./measuredSize";
import { parseHeightInches } from "./prospectAge";
import { combineEquivalent } from "./speedFloor";

/** The build's share of a "projects like" match; the charting is the rest. Chosen (see the head of the file). */
export const BUILD_SHARE = 0.25;
/** A projected 40 counts this much of a timed one, in a pair where either's is projected. Chosen. */
export const FORTY_PROJECTED_WEIGHT = 0.5;
/** A reading is read once this many of the position's pool have it. */
export const BUILD_MIN_READ = 10;

export type BuildKey = "height" | "weight" | "forty";
export const BUILD_KEYS: readonly BuildKey[] = ["height", "weight", "forty"];

export type BuildFields = Pick<
  Prospect, "height" | "weight" | "size_source" | "forty_time" | "forty_source" | "forty_weight" | "forty_projected"
>;

export interface CompBuild {
  /** Inches, to the eighth when measured. */
  height: number | null;
  /** Pounds. */
  weight: number | null;
  /** Seconds, on the combine's scale. */
  forty: number | null;
  /** Where his height was measured (and his weight, unless `weighIn`); null = listed. */
  sizeSource: SizeSource | null;
  /** His weight is the weigh-in saved with his 40, beside a listed height. */
  weighIn: boolean;
  fortyFrom: FortySource | "projected" | null;
  /** His height as it is on file, for the card. */
  heightText: string;
}

const num = (v: number | string | null | undefined): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** The best height, weight and 40 on file for him. Numeric columns can arrive as strings. */
export function compBuild(p: BuildFields): CompBuild {
  const heightText = (p.height ?? "").trim();
  const eighths = parseMeasuredHeight(heightText);
  const sizeSource = p.size_source ?? null;
  const bio = num(p.weight), ranAt = num(p.forty_weight);
  const weighIn = sizeSource == null && ranAt != null;
  const timed = num(p.forty_time), projected = num(p.forty_projected);
  const source: FortySource = p.forty_source ?? "combine";
  return {
    height: eighths != null ? eighths / 8 : parseHeightInches(heightText),
    weight: weighIn ? ranAt : bio,
    forty: timed != null ? combineEquivalent(timed, source) : projected,
    sizeSource,
    weighIn,
    fortyFrom: timed != null ? source : projected != null ? "projected" : null,
    heightText,
  };
}

/** Every prospect's build by id. */
export function compBuilds(prospects: readonly (BuildFields & { id: string })[]): Map<string, CompBuild> {
  return new Map(prospects.map((p) => [p.id, compBuild(p)]));
}

export interface BuildModel {
  /** The pool's usual squared gap in each reading (0 = not read: under BUILD_MIN_READ of the pool have it). */
  scale: Record<BuildKey, number>;
  /** The distance of a usual pair (the pool's median). */
  typical: number;
  /** How the pool's builds stand: how many have each reading, a measured size, a timed 40, a projected one. */
  have: Record<BuildKey, number> & { pool: number; measured: number; timed: number; projected: number };
}

export interface BuildDistance {
  /** 0 = the same build. */
  distance: number;
  /** The readings both have. */
  read: BuildKey[];
}

/** Two builds' distance on the readings both have, or null when they share none that is read. */
export function buildDistance(scale: Readonly<Record<BuildKey, number>>, a: CompBuild, b: CompBuild): BuildDistance | null {
  let sum = 0, weight = 0;
  const read: BuildKey[] = [];
  for (const k of BUILD_KEYS) {
    const x = a[k], y = b[k];
    if (x == null || y == null || !(scale[k] > 0)) continue;
    const w = k === "forty" && (a.fortyFrom === "projected" || b.fortyFrom === "projected") ? FORTY_PROJECTED_WEIGHT : 1;
    sum += w * (x - y) ** 2 / scale[k];
    weight += w;
    read.push(k);
  }
  return weight > 0 ? { distance: Math.sqrt(sum / weight), read } : null;
}

/** The scales and the usual pair's distance for a position's pool, or null when no reading is on enough of it. */
export function buildModel(pool: readonly CompBuild[]): BuildModel | null {
  const scale: Record<BuildKey, number> = { height: 0, weight: 0, forty: 0 };
  const have = { height: 0, weight: 0, forty: 0, pool: pool.length, measured: 0, timed: 0, projected: 0 };
  for (const b of pool) {
    if (b.sizeSource != null) have.measured++;
    if (b.fortyFrom === "projected") have.projected++;
    else if (b.fortyFrom != null) have.timed++;
  }
  for (const k of BUILD_KEYS) {
    const xs = pool.flatMap((b) => (b[k] == null ? [] : [b[k] as number]));
    have[k] = xs.length;
    if (xs.length < BUILD_MIN_READ) continue;
    // The mean squared gap over every pair = twice the variance.
    const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
    scale[k] = (2 * xs.reduce((s, x) => s + (x - mean) ** 2, 0)) / (xs.length - 1);
  }
  if (!BUILD_KEYS.some((k) => scale[k] > 0)) return null;
  const dists: number[] = [];
  for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) {
    const d = buildDistance(scale, pool[i], pool[j]);
    if (d) dists.push(d.distance);
  }
  if (!dists.length) return null;
  dists.sort((x, y) => x - y);
  const mid = dists.length >> 1;
  const typical = dists.length % 2 ? dists[mid] : (dists[mid - 1] + dists[mid]) / 2;
  return typical > 0 ? { scale, typical, have } : null;
}

/** "6'2 3/8" 203 (combine)", "6'3" 215 (listed)", "6'4" 200 (listed height, weigh-in weight)"; null with neither. */
export function buildSizeText(b: CompBuild): string | null {
  if (b.height == null && b.weight == null) return null;
  const size = [b.heightText || null, b.weight != null ? `${b.weight}` : null].filter(Boolean).join(" ");
  const from = b.sizeSource != null
    ? (sizeSourceInfo(b.sizeSource)?.label ?? b.sizeSource).toLowerCase()
    : b.weighIn ? (b.height != null ? "listed height, weigh-in weight" : "weigh-in") : "listed";
  return `${size} (${from})`;
}

/** "4.42 (combine)", "4.53 (pro day, on the combine's scale)", "~4.50 (projected)"; null with none. */
export function buildFortyText(b: CompBuild): string | null {
  if (b.forty == null) return null;
  if (b.fortyFrom === "projected") return `~${b.forty.toFixed(2)} (projected)`;
  if (b.fortyFrom === "pro_day") return `${b.forty.toFixed(2)} (pro day, on the combine's scale)`;
  return `${b.forty.toFixed(2)} (combine)`;
}

/** One prospect's build in words: "6'3" 215 (listed) · 40 ~4.50 (projected)"; "no 40 yet" without one. */
export function buildText(b: CompBuild): string {
  const size = buildSizeText(b), forty = buildFortyText(b);
  return [size ?? "no size on file", forty ? `40 ${forty}` : "no 40 yet"].join(" · ");
}
