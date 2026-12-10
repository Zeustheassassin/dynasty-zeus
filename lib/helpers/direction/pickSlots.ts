// ============================================================
// Where future picks should land, and what they should add (stage 20 of the
// 2026-11-30 Trade Finder rework plan; the user's D6: "rough projected slots
// for future picks from how each team is built"). Pure.
// ============================================================
//   slot      a class is drafted in the reverse order of the season before
//             it. The season in play: the Simulator's slot odds (or its
//             average finish). A later season: every team's projected lineup
//             strength that season, weakest first, shaken SLOT_DRAWS times by
//             how far a team's strength lands from its projection (the
//             model's `tau`, wider each season out), which gives the range.
//             A pick whose slot is already set keeps it.
//   adds      by overall pick, the points a week above a replacement starter
//             a rookie taken there gives in his first, second and third
//             seasons (the model's `slotCurve`: the rookie model's lines for
//             who goes there, scripts/model/fit-direction.ts), averaged over
//             the slot's range. Added to the lineup strength of the season he
//             plays it in.
// The value engine (the rework's stage 21) prices picks from these slots.
// ============================================================

import type { DirectionModel } from "./teamDirection";

export interface DirectionPick {
  season: string | number;
  round: number;
  /** The roster the pick came from (its slot follows this team's season). */
  roster_id: number | string;
  owner_id: number | string;
  /** "1.06" once the order is set. */
  slot?: string | null;
  /** A kicker pick (startup draft plan S3): the kicker's name. Its slot is set and `roster_id` is its place in the
   *  round, not a team it came from. */
  kicker?: string | null;
}

export interface SlotRead {
  /** Expected place in the round (1 = first). */
  slot: number;
  /** The range it should fall in (10th to 90th percentile). */
  lo: number;
  hi: number;
  source: "set" | "sim" | "projected";
}

export const SLOT_DRAWS = 300;

/** Deterministic normals (mulberry32 + Box–Muller): the same league reads the same slots every time. */
function normals(seed: number): () => number {
  let a = seed >>> 0;
  const uniform = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return () => Math.sqrt(-2 * Math.log(Math.max(uniform(), 1e-12))) * Math.cos(2 * Math.PI * uniform());
}

const quantileOf = (sorted: readonly number[], q: number): number => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];

/** Each team's draft slot the year after a season, from its projected lineup strength that season (weakest = slot 1). */
export function slotsFromStrength(strength: ReadonlyMap<number, number>, tau: number, seed = 20): Map<number, SlotRead> {
  const ids = [...strength.keys()].sort((a, b) => a - b);
  const n = ids.length;
  const out = new Map<number, SlotRead>();
  if (n === 0) return out;
  const normal = normals(seed + n);
  const hits = new Map<number, number[]>(ids.map((id) => [id, []]));
  for (let d = 0; d < SLOT_DRAWS; d++) {
    const drawn = ids.map((id) => ({ id, s: (strength.get(id) ?? 0) * (1 + tau * normal()) }));
    drawn.sort((a, b) => a.s - b.s || a.id - b.id);
    drawn.forEach((t, k) => hits.get(t.id)!.push(k + 1));
  }
  for (const id of ids) {
    const list = hits.get(id)!.sort((a, b) => a - b);
    out.set(id, { slot: list.reduce((s, v) => s + v, 0) / list.length, lo: quantileOf(list, 0.1), hi: quantileOf(list, 0.9), source: "projected" });
  }
  return out;
}

/** The same from the Simulator's slot odds (index = slot, 1-based; the app's SimulationTeamRow.slotProbabilities). */
export function slotsFromSim(slotOdds: ReadonlyMap<number, readonly number[]>, n: number): Map<number, SlotRead> {
  const out = new Map<number, SlotRead>();
  for (const [id, odds] of slotOdds) {
    let total = 0, mean = 0;
    for (let s = 1; s <= n; s++) { const p = odds[s] ?? 0; total += p; mean += p * s; }
    if (!(total > 0)) continue;
    let acc = 0, lo = 1, hi = n, loSet = false;
    for (let s = 1; s <= n; s++) {
      acc += (odds[s] ?? 0) / total;
      if (!loSet && acc >= 0.1) { lo = s; loSet = true; }
      if (acc >= 0.9) { hi = s; break; }
    }
    out.set(id, { slot: mean / total, lo, hi, source: "sim" });
  }
  return out;
}

/** The same from a saved average finish alone (1 = champion): the order, with a fixed two-slot range either side. */
export function slotsFromFinish(avgFinish: ReadonlyMap<number, number>): Map<number, SlotRead> {
  const order = [...avgFinish].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const n = order.length;
  return new Map(order.map(([id], k) => [id, { slot: k + 1, lo: Math.max(1, k - 1), hi: Math.min(n, k + 3), source: "sim" as const }]));
}

const setSlot = (pick: DirectionPick): number | null => {
  const raw = String(pick.slot ?? "");
  if (!raw.includes(".")) return null;
  const place = Number(raw.split(".")[1]);
  return Number.isFinite(place) && place > 0 ? place : null;
};

/** A rookie taken at an overall pick: points a week above a replacement starter in his 1st / 2nd / 3rd season. */
export function curveAt(curve: DirectionModel["slotCurve"], overall: number, year: 0 | 1 | 2): number {
  if (curve.length === 0 || !(overall >= 1) || overall > curve.length) return 0;
  const lo = Math.floor(overall), hi = Math.min(curve.length, lo + 1);
  const a = curve[lo - 1].par[year], b = curve[hi - 1].par[year];
  return a + (b - a) * (overall - lo);
}

/** What a pick adds to its owner's lineup in each of the three seasons (index 0 = the season in play). */
export function pickAdds(
  pick: DirectionPick, read: SlotRead | null, n: number, firstSeason: number, curve: DirectionModel["slotCurve"]
): [number, number, number] {
  const out: [number, number, number] = [0, 0, 0];
  const rookieYear = Number(pick.season) - firstSeason;
  if (!Number.isFinite(rookieYear) || rookieYear < 0 || rookieYear > 2 || !read) return out;
  const overall = (place: number) => (Number(pick.round) - 1) * n + place;
  for (let year = rookieYear; year <= 2; year++) {
    const k = (year - rookieYear) as 0 | 1 | 2;
    // The curve bends, so the range's ends count: a quarter each, the expected slot half.
    out[year] = 0.25 * curveAt(curve, overall(read.lo), k) + 0.5 * curveAt(curve, overall(read.slot), k) + 0.25 * curveAt(curve, overall(read.hi), k);
  }
  return out;
}

/**
 * A slot read as odds for each place in the round (index 0 = the first pick), for the screens that show a pick's
 * spread: a bell around the expected slot, as wide as the read's 10th-to-90th range (2.56 standard deviations).
 */
export function slotOddsFromRead(read: SlotRead, n: number): number[] {
  const sd = Math.max(0.6, (read.hi - read.lo) / 2.56);
  const raw = Array.from({ length: Math.max(1, n) }, (_, i) => Math.exp(-0.5 * ((i + 1 - read.slot) / sd) ** 2));
  const total = raw.reduce((s, v) => s + v, 0);
  return total > 0 ? raw.map((v) => v / total) : raw.map(() => 1 / raw.length);
}

/** The key a pick's slot read is kept under: its class and the roster it came from. */
export const slotKey = (season: string | number, rosterId: number | string): string => `${season}|${Number(rosterId)}`;

/** A pick's read: its set slot if it has one, else the projection for its class and original roster. */
export function readOf(pick: DirectionPick, projected: ReadonlyMap<string, SlotRead>): SlotRead | null {
  const place = setSlot(pick);
  if (place != null) return { slot: place, lo: place, hi: place, source: "set" };
  return projected.get(slotKey(pick.season, pick.roster_id)) ?? null;
}
