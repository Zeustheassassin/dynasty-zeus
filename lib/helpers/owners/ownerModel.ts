// ============================================================
// The owner model's features (stage 22 of the 2026-11-30 Finder rework
// plan). One place for the numbers the fit (scripts/model/fit-owners.ts)
// and the app both build, so the two can't drift.
//
//   appetite     how often an owner trades next to a typical owner in his
//                leagues: e^(fit) × the league's pace = trades expected in
//                the next 60 days
//   move chance  the chance a rostered player leaves the team in a trade
//                within 60 days
// ============================================================

import model from "./models/owners.json";

/** Past this age a starter is on the way down (Direction's fitted fade ages, rounded). */
export const FADE_AGE: Record<string, number> = { QB: 34, RB: 27, WR: 28, TE: 30 };

export const APPETITE_FEATURES = ["lown", "lrecent", "lother", "hasOther", "lleague"];

/** Trades per 60 days; `otherPace` NaN / `otherLeagues` 0 when the owner has no other league on hand. */
export interface AppetiteInput {
  ownPace: number;
  recentPace: number;
  otherPace: number;
  otherLeagues: number;
  leaguePace: number;
}

const lp = (x: number) => Math.log(Math.max(0, x) + 0.25);

export function appetiteFeatures(i: AppetiteInput): number[] {
  const hasOther = i.otherLeagues > 0 && Number.isFinite(i.otherPace);
  return [lp(i.ownPace), lp(i.recentPace), hasOther ? lp(i.otherPace) : 0, hasOther ? 1 : 0, lp(i.leaguePace)];
}

/** How many times a typical owner's trades this owner is expected to make (1 = typical). */
export function appetiteMultiplier(i: AppetiteInput): number {
  const m = model.appetite;
  const x = appetiteFeatures(i);
  let y = m.intercept;
  for (let j = 0; j < m.beta.length; j++) if (m.sds[j] > 1e-9) y += m.beta[j] * (x[j] - m.means[j]) / m.sds[j];
  return Math.exp(y);
}

export interface MoveInput {
  /** Dynasty value: the market's in the fit; in the app his value in the league being read where the caller has it
   *  (ownerBook.ts leagueValues), which is the market's moved by the league's scoring. */
  value: number;
  /** 1 = the most valuable player on his roster. */
  rank: number;
  topValue: number;
  position: string;
  age: number;
  yearsExp: number;
  /** Days since a trade brought him to this roster; null = he didn't arrive by trade in the data. */
  daysSinceTradedFor: number | null;
  /** This team picked him in this league's rookie draft. */
  draftedHere: boolean;
  /** The owner's other leagues on hand that have him on the owner's roster, and how many leagues that is out of. */
  heldElsewhere: number;
  otherLeagues: number;
  /** appetiteMultiplier for this owner here. */
  appetite: number;
  /** The team's playoff odds (0–1), null when there is no saved reading. */
  playoffOdds: number | null;
  /** The league's trades a team per 60 days lately (how busy the league is). */
  leaguePace: number;
}

export function moveFeatures(i: MoveInput): Record<string, number> {
  const lv = Math.log(Math.max(i.value, 50) / 2000);
  const fade = FADE_AGE[i.position] ?? 28;
  const over = Math.max(0, i.age - fade);
  const x: Record<string, number> = {
    lv, lv2: lv * lv,
    lrank: Math.log(Math.max(1, i.rank)),
    top1: i.rank === 1 ? 1 : 0,
    top3: i.rank <= 3 ? 1 : 0,
    share: i.topValue > 0 ? Math.min(1, i.value / i.topValue) : 0,
    over,
    young: i.age > 0 && i.age <= 24 ? 1 : 0,
    rookie: i.yearsExp <= 0 ? 1 : 0,
    tradedFor30: i.daysSinceTradedFor != null && i.daysSinceTradedFor < 30 ? 1 : 0,
    tradedFor120: i.daysSinceTradedFor != null && i.daysSinceTradedFor >= 30 && i.daysSinceTradedFor < 120 ? 1 : 0,
    drafted: i.draftedHere ? 1 : 0,
    held: i.heldElsewhere > 0 ? 1 : 0,
    heldShare: i.otherLeagues > 0 ? i.heldElsewhere / i.otherLeagues : 0,
    lapp: Math.log(Math.max(0.05, i.appetite)),
    lleague: lp(i.leaguePace),
  };
  if (i.position === "RB") x.posRB = 1;
  if (i.position === "WR") x.posWR = 1;
  if (i.position === "TE") x.posTE = 1;
  if (i.playoffOdds != null) {
    const seller = i.playoffOdds < 0.15 ? 1 : 0, buyer = i.playoffOdds >= 0.6 ? 1 : 0;
    x.oddsKnown = 1;
    x.seller = seller;
    x.buyer = buyer;
    x.sellerOver = seller * over;
    x.buyerYoung = buyer * x.young;
  }
  return x;
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

/** The chance he leaves the team in a trade within 60 days. */
export function moveChance(i: MoveInput): number {
  const x = moveFeatures(i);
  const coef = model.move.coef as Record<string, number>;
  let z = model.move.intercept;
  for (const [k, v] of Object.entries(x)) z += (coef[k] ?? 0) * v;
  return sigmoid(z);
}

/** The same chance for an average player of his market value (nothing else known). */
export function valueOnlyChance(value: number): number {
  const lv = Math.log(Math.max(value, 50) / 2000);
  const m = model.moveValueOnly;
  return sigmoid(m.intercept + (m.coef.lv ?? 0) * lv + (m.coef.lv2 ?? 0) * lv * lv);
}

/**
 * The parts of the move fit that are about the time of year and the league's pace, not the owner or the player:
 * in season (odds known) and in a busy stretch every player is likelier to move. The owner's appetite and his
 * team's spot stay in: a quiet owner's players and a contender's young core really are harder to get, and that
 * is what tells a yes from a no on the user's offers (fit-owners.ts §4).
 */
export const TEAM_FEATURES = ["lleague", "oddsKnown"] as const;

/**
 * His chance next to a same-value player's at the same time of year: the value-only chance moved by how far the
 * league's pace and the season (TEAM_FEATURES) sit from the average row of the fit. Under OWNER_MODEL.hard.rel =
 * hard to pry. Without this every player reads easier in a busy week or late in the season.
 */
export function relativeMoveFrom(
  x: Record<string, number>, chance: number, valueChance: number,
  coef: Record<string, number>, teamMeans: Record<string, number>,
): number {
  let shift = 0;
  for (const k of TEAM_FEATURES) shift += (coef[k] ?? 0) * ((x[k] ?? 0) - (teamMeans[k] ?? 0));
  const z = Math.log(valueChance / (1 - valueChance)) + shift;
  return chance / Math.max(1e-6, sigmoid(z));
}

export function relativeMove(i: MoveInput, chance = moveChance(i)): number {
  const m = model.move as { coef: Record<string, number>; teamMeans?: Record<string, number> };
  return relativeMoveFrom(moveFeatures(i), chance, valueOnlyChance(i.value), m.coef, m.teamMeans ?? {});
}

/** Fitted constants the owner book reads. */
export const OWNER_MODEL = {
  windowDays: model.windowDays,
  lookbackDays: model.lookbackDays,
  /** Hard to pry: under `rel` × a same-value player's chance, among the team's `top` most valuable. */
  hard: model.hard,
  /** A player the owner offered the user moved `moveLift` × as often as the model expected; asks stay open
   *  `moveDays` (a player he'll move) and `positionDays` (a player or position he asked for). */
  asks: model.asks,
  fitted: model.fitted,
} as const;
