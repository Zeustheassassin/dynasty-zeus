// ============================================================
// The acceptance model (stage 23 of the 2026-11-30 Trade Finder rework
// plan): the chance the other owner says yes to an offer as it stands. Pure;
// one place for the inputs the fit (scripts/model/fit-acceptance.ts) and the
// app both build, so the two can't drift.
// ============================================================
// Fitted on the user's own offers with the answers taken from Sleeper's
// record of completed trades (who proposed each one), not from the offer
// log's "accepted" rows: the Trade Log's button had written every completed
// trade as an accepted offer the user sent. What told a yes from a no on the
// clean rows, held out by owner:
//
//   edge       the two packages on the market with the best piece counting
//              for far more than it does when asking "is it even" (k = 3
//              here, 1.45 there): the plain sum says nothing about a yes
//   best       he gets the best single piece
//   tierUp     he would give fewer pieces than he gets (the user trading up)
//   onlyPicks  everything he gets back is a pick
//   ask        how much the best piece asked of him is worth
//   dealt      he has completed a trade with the user before
//   qbRoom     a QB going to a team that already holds 3 capable ones
//
// Tested and left out because they earned nothing held out: the owner's
// appetite, the asked player's move chance and "hard to pry" (stage 22's
// reading of them on the offers came from the mislabeled rows), his playoff
// odds and who takes the picks, earlier declines, his need at a position, and
// (stage 27b) whether he is asked for a pick two or more seasons out, the one
// his league's dues have to be paid ahead for: owners said yes to 12 of the
// 59 offers that asked for one (13.5% after the logging correction, 7.5% for
// all offers), and held out the input adds nothing, so it is no deterrent.
//
// The level (about 1 offer in 13) rests on one number the data can't give
// outright, the share of declined offers that reach the log: the user's own
// estimate (55–60%) is what the fit takes. The offers saved with their
// prediction from now on check it.
// ============================================================

import model from "./models/acceptance.json";

/** One piece of an offer. */
export interface AcceptPiece {
  /** Market value (FantasyCalc's scale). */
  value: number;
  pick: boolean;
  position: string | null;
}

/** An offer from the side of the owner who has to say yes. */
export interface AcceptFacts {
  /** What he would get, and what he would give. */
  gets: readonly AcceptPiece[];
  gives: readonly AcceptPiece[];
  /** Completed trades between him and the user before now, in every league the two share. */
  deals: number;
  /** How many of the 32 most valuable QBs he holds (null = not known). */
  capableQbs: number | null;
}

export const ACCEPT_FEATURES = ["edge", "best", "tierUp", "onlyPicks", "ask", "dealt", "qbRoom"] as const;
export type AcceptFeature = (typeof ACCEPT_FEATURES)[number];
export type AcceptVector = Record<AcceptFeature, number>;

/** A full QB room: this many of the league-wide top CAPABLE_QB_RANK. */
export const FULL_QB_ROOM = 3;
export const CAPABLE_QB_RANK = 32;
const EDGE_CAP = 1.2;
const ASK_FLOOR = 200;
const ASK_SCALE = 2500;
/** A reason is shown when it moves the odds by at least this factor either way. */
const REASON_FLOOR = 1.15;

/** (Σ vᵏ)^(1/k), never under the best piece and never over the plain sum (valueEngine/packageValue.ts's rule). */
export function packageAt(values: readonly number[], k: number): number {
  let total = 0, best = 0, sum = 0, count = 0;
  for (const v of values) {
    if (!(v > 0)) continue;
    total += Math.pow(v, k); sum += v; count++;
    if (v > best) best = v;
  }
  if (count === 0) return 0;
  if (count === 1) return best;
  return Math.min(sum, Math.max(best, Math.pow(total, 1 / k)));
}

const top = (pieces: readonly AcceptPiece[]): number => pieces.reduce((m, p) => Math.max(m, p.value || 0), 0);

/** One side of an offer, added up once (the generator reads thousands of offers built from the same few sides). */
export interface AcceptSide {
  /** The package at the model's exponent (packageAt). */
  pkg: number;
  /** The best single piece's value. */
  best: number;
  count: number;
  /** Every piece is a pick. */
  allPicks: boolean;
  qbs: number;
}

export function acceptSide(pieces: readonly AcceptPiece[], k: number = model.k): AcceptSide {
  return {
    pkg: packageAt(pieces.map((p) => p.value), k), best: top(pieces), count: pieces.length,
    allPicks: pieces.length > 0 && pieces.every((p) => p.pick),
    qbs: pieces.filter((p) => !p.pick && p.position === "QB").length,
  };
}

/** The model's inputs from the two sides as the deciding owner sees them. */
export function featuresFromSides(gets: AcceptSide, gives: AcceptSide, deals: number, capableQbs: number | null): AcceptVector {
  return {
    edge: Math.max(-EDGE_CAP, Math.min(EDGE_CAP, Math.log(Math.max(gets.pkg, 50) / Math.max(gives.pkg, 50)))),
    best: gets.best > gives.best ? 1 : 0,
    tierUp: gives.count < gets.count ? 1 : 0,
    onlyPicks: gets.allPicks ? 1 : 0,
    ask: Math.log(Math.max(gives.best, ASK_FLOOR) / ASK_SCALE),
    dealt: deals > 0 ? 1 : 0,
    qbRoom: gets.qbs > gives.qbs && (capableQbs ?? 0) >= FULL_QB_ROOM ? 1 : 0,
  };
}

export function acceptFeatures(f: AcceptFacts, k: number = model.k): AcceptVector {
  return featuresFromSides(acceptSide(f.gets, k), acceptSide(f.gives, k), f.deals, f.capableQbs);
}

export interface AcceptModel {
  fitted: string;
  k: number;
  intercept: number;
  coef: Record<string, number>;
  /** The average offer in the fit: reasons are told against it. */
  typical: Record<string, number>;
  /** The fit redone on resampled owners, each [intercept, …coefficients in ACCEPT_FEATURES order]. */
  draws: number[][];
  base: { rate: number; lo: number; hi: number; logRate: number };
}

export const ACCEPT_MODEL = model as unknown as AcceptModel;

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
const quantile = (sorted: readonly number[], p: number) => {
  if (!sorted.length) return NaN;
  const i = p * (sorted.length - 1), lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
};

export interface AcceptReason {
  feature: AcceptFeature;
  /** What the offer has, in plain words. */
  text: string;
  /** How many times it multiplies the odds of a yes next to a typical offer (under 1 = it hurts). */
  factor: number;
}

export interface AcceptRead {
  /** The chance of a yes, 0–1, and the range the fit's own uncertainty gives it (10th to 90th percentile). */
  chance: number;
  lo: number;
  hi: number;
  /** A typical offer's chance: what "about average" means. */
  base: number;
  features: AcceptVector;
  /** What moves it most, biggest first. */
  reasons: AcceptReason[];
  /** The fit this came from (acceptance.json's `fitted`). */
  version: string;
}

const num = (x: number) => Math.round(x).toLocaleString("en-US");

function reasonText(feature: AcceptFeature, facts: AcceptFacts, x: AcceptVector, helps: boolean): string {
  switch (feature) {
    case "edge": return helps
      ? "With the best piece counting most, he comes out ahead on the market"
      : "With the best piece counting most, he comes out behind on the market";
    case "best": return x.best ? "He gets the best single piece" : "You get the best single piece";
    case "tierUp": return x.tierUp
      ? "He gives fewer pieces than he gets: you would be trading up"
      : "Not a trade-up: he gives at least as many pieces as he gets";
    case "onlyPicks": return x.onlyPicks ? "All he gets back is picks" : "He gets a player back";
    case "ask": return `The best piece asked of him is worth ${num(top(facts.gives))}`;
    case "dealt": return x.dealt ? "He has made a trade with you before" : "No trade with you on record";
    case "qbRoom": return x.qbRoom ? `A QB going to a team that already holds ${facts.capableQbs ?? FULL_QB_ROOM} capable QBs` : "No QB added to a full room";
  }
}

/** The chance alone, from the model's inputs: no range and no reasons (the generator's first pass). */
export function chanceOf(x: AcceptVector, m: AcceptModel = ACCEPT_MODEL): number {
  let z = m.intercept;
  for (const f of ACCEPT_FEATURES) z += (m.coef[f] ?? 0) * x[f];
  return sigmoid(z);
}

/** The chance the other owner says yes. `m`: a fit other than the shipped one (the fit script's own). */
export function acceptChance(facts: AcceptFacts, m: AcceptModel = ACCEPT_MODEL): AcceptRead {
  const x = acceptFeatures(facts, m.k);
  let z = m.intercept;
  for (const f of ACCEPT_FEATURES) z += (m.coef[f] ?? 0) * x[f];
  const chance = sigmoid(z);
  const each = m.draws.map((d) => {
    let zd = d[0];
    ACCEPT_FEATURES.forEach((f, i) => { zd += (d[i + 1] ?? 0) * x[f]; });
    return sigmoid(zd);
  }).sort((a, b) => a - b);
  const lo = each.length ? Math.min(chance, quantile(each, 0.1)) : chance;
  const hi = each.length ? Math.max(chance, quantile(each, 0.9)) : chance;
  const reasons: AcceptReason[] = [];
  for (const f of ACCEPT_FEATURES) {
    const effect = (m.coef[f] ?? 0) * (x[f] - (m.typical[f] ?? 0));
    const factor = Math.exp(effect);
    if (factor >= REASON_FLOOR || factor <= 1 / REASON_FLOOR) reasons.push({ feature: f, text: reasonText(f, facts, x, effect > 0), factor });
  }
  reasons.sort((a, b) => Math.abs(Math.log(b.factor)) - Math.abs(Math.log(a.factor)));
  return { chance, lo, hi, base: m.base.rate, features: x, reasons, version: m.fitted };
}

// ── From an offer as the app logs it ─────────────────────────

/** What is kept with a logged offer (trade_attempts.prediction, migration 122). */
export interface AcceptPrediction {
  /** The fit's date. */
  v: string;
  /** Chance of a yes, 0–1, and its range. */
  p: number;
  lo: number;
  hi: number;
  /** The model's inputs as they stood, so a later fit can use the offer without rebuilding the day. */
  x: AcceptVector;
  /** Completed trades with this owner before (−1 = the league's trades hadn't been read yet, counted as none);
   *  the capable QBs he held (null = not known). */
  deals: number;
  qbs: number | null;
  /** The set lift for meeting something the owner asked for or put up, and why (site revamp R8,
   *  ../owners/ownerWants.ts). `p` is the model's chance before it; absent = no lift. Kept to measure the lift once
   *  enough answers are in. */
  lift?: number;
  fits?: string[];
}

interface OfferPiece {
  value?: number | null; position?: string | null;
  /** Which piece it is, when the caller knows (a player's id; a pick's key and label): what the owner's asks and
   *  trade block are matched on. */
  player_id?: string | null; key?: string | null; label?: string | null; name?: string | null;
}
export interface OfferShape {
  give_players: readonly OfferPiece[];
  give_picks: readonly OfferPiece[];
  receive_players: readonly OfferPiece[];
  receive_picks: readonly OfferPiece[];
}

/** The other owner's side of an offer the user sends: he gets what the user gives. */
export function factsFromOffer(offer: OfferShape, owner: { deals: number; capableQbs: number | null }): AcceptFacts {
  const players = (list: readonly OfferPiece[]): AcceptPiece[] => list.map((p) => ({ value: Number(p.value) || 0, pick: false, position: p.position || null }));
  const picks = (list: readonly OfferPiece[]): AcceptPiece[] => list.map((p) => ({ value: Number(p.value) || 0, pick: true, position: null }));
  return {
    gets: [...players(offer.give_players), ...picks(offer.give_picks)],
    gives: [...players(offer.receive_players), ...picks(offer.receive_picks)],
    deals: owner.deals, capableQbs: owner.capableQbs,
  };
}

const round = (x: number, digits: number) => { const f = Math.pow(10, digits); return Math.round(x * f) / f; };

export function toPrediction(read: AcceptRead, facts: AcceptFacts): AcceptPrediction {
  const x = {} as AcceptVector;
  for (const f of ACCEPT_FEATURES) x[f] = round(read.features[f], 3);
  return { v: read.version, p: round(read.chance, 4), lo: round(read.lo, 4), hi: round(read.hi, 4), x, deals: facts.deals, qbs: facts.capableQbs };
}

/** "1 in 12" for a chance. */
export function oneIn(chance: number): string {
  if (!(chance > 0)) return "almost never";
  if (chance >= 0.5) return `${Math.round(chance * 100)}%`;
  return `1 in ${Math.max(2, Math.round(1 / chance))}`;
}
