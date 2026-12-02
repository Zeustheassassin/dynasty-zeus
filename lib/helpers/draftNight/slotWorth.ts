// ============================================================
// What a pick is worth to the user, next to what the market pays for it
// (stage 29 of the 2026-11-30 Trade Finder rework plan: the slot premium).
// Pure.
// ============================================================
// The user (7.2): "extreme value on a slot where a player far above
// consensus on their board should be there". And on V7 (the size): "about
// right", capped at 50% over the pick's price.
//
// A pick is worth the player it brings. The market's price of a pick is what
// a manager who drafts off the market's list gets there; the user drafts off
// their own board. So for every pick still to be made in a draft, two
// expectations over who is still on the board when it comes up:
//
//   the market's   the best player left by the market's order
//   the user's     the best player left by the user's board (in this
//                  league's order), each player counted at what the board
//                  says he is worth: the class's pick value at his place on
//                  it. A player who isn't on the board counts at the
//                  market's own read of him, so a prospect the user hasn't
//                  ranked yet is neither a premium nor a discount.
//
// The share is the user's expectation over the market's, less one: above 0
// the pick is worth more to the user than its price (one of their guys
// should be there), under 0 less (the players the market likes there are
// ones the user's board has lower: trade down). With a board that is the
// market's order it is exactly 0 at every pick.
//
// Who is still there: `stillThere`, measured on the 2026 class's completed
// rookie drafts (scripts/model/fit-draft-night.ts, 112 drafts, whole drafts
// held out): his place in the market's order among the players left, how
// many picks other teams make first, and how far he has already slid past
// his place in the class (a player the room keeps passing on keeps being
// passed on). The user's own earlier picks take players off their own
// board: a target they would already have taken isn't counted twice.
//
// Calls, not measured (models/draftNight.json): the cap (the user's 50%),
// the floor (a pick is never read more than 25% under its price), and no
// read at all under 5% either way.
// ============================================================

import modelJson from "./models/draftNight.json";

export interface DraftNightModel {
  fitted: string;
  /** The class the drafts behind `there` are from, and how many drafts. */
  classYear: number;
  drafts: number;
  /** The chance a player is still on the board: a logistic in ln(his place among those left), ln(picks by other
   *  teams before the pick) and ln(1 + picks already made past his place in the class's market order). */
  there: { intercept: number; lnPlace: number; lnAhead: number; slide: number };
  /** A pick is never read more than this far over its price, or this far under it. */
  cap: number;
  floor: number;
  /** A read smaller than this either way is not a read. */
  minShare: number;
  /** Targets listed for a pick on screen. */
  shown: number;
}

export const DRAFT_NIGHT_MODEL = modelJson as DraftNightModel;

const sigmoid = (z: number): number => 1 / (1 + Math.exp(-z));

/**
 * The chance a player is still on the board when a pick comes up. `place`: where the market has him among the
 * players left (1 = the next one expected to go). `ahead`: picks other teams make first (0 = the pick is on the
 * clock: everyone left is there). `slid`: picks already made past his place in the class's market order.
 */
export function stillThere(place: number, ahead: number, slid = 0, model: DraftNightModel = DRAFT_NIGHT_MODEL): number {
  if (!(ahead >= 1)) return 1;
  const t = model.there;
  return sigmoid(t.intercept + t.lnPlace * Math.log(Math.max(1, place)) + t.lnAhead * Math.log(ahead) + t.slide * Math.log(1 + Math.max(0, slid)));
}

export interface SlotCandidate {
  /** His Sleeper id, else `name:` + his normalized name. */
  key: string;
  name: string;
  position: string;
  /** What he is worth to the user: the class's pick value at his place on the user's board; off the board, the
   *  market's own read of him. */
  worth: number;
  /** His place on the user's board in this league's order (null: not on it, or not ranked). */
  boardPlace: number | null;
  /** His place in the market's order of the whole class (1 = first). */
  marketPlace: number;
  /** The class's pick value at that place: what the market says he is worth. */
  marketWorth: number;
}

export interface SlotTarget {
  key: string;
  name: string;
  position: string;
  boardPlace: number | null;
  marketPlace: number;
  /** The chance he is on the board when the pick comes up. */
  there: number;
  /** The chance he is the user's pick there (he is there, and nobody higher on the user's board is). */
  take: number;
}

export interface SlotWorth {
  pickNo: number;
  /** Picks other teams make before it (0 = on the clock). */
  ahead: number;
  /** The user's own pick. */
  mine: boolean;
  /** What the pick should bring a manager who drafts off the market's list, and what it should bring the user. */
  market: number;
  worth: number;
  /** worth ÷ market − 1, before the cap, the floor and the smallest read. */
  raw: number;
  /** The read: 0, or between −floor and +cap. */
  share: number;
  /** The user's likeliest picks there, likeliest first. */
  targets: SlotTarget[];
}

export interface SlotWorthInput {
  /** Every player of the class not drafted here yet, in any order. */
  candidates: readonly SlotCandidate[];
  /** Picks made so far in this draft, and its last pick's number. */
  made: number;
  total: number;
  /** The numbers of the picks still to make that are the user's. */
  mine: ReadonlySet<number>;
  model?: DraftNightModel;
}

/** The read a raw share becomes: capped, floored, and nothing at all when small. */
export function slotShare(raw: number, model: DraftNightModel = DRAFT_NIGHT_MODEL): number {
  if (!Number.isFinite(raw)) return 0;
  const s = Math.min(model.cap, Math.max(-model.floor, raw));
  return Math.abs(s) < model.minShare ? 0 : s;
}

/** The chance past which the rest of a list can't change an expectation worth printing. */
const DONE = 0.002;

/**
 * Every pick still to be made in a draft, read for the user: what it should bring them against what it should bring
 * a manager who drafts off the market's list. Keyed by pick number.
 */
export function slotWorths(input: SlotWorthInput): Map<number, SlotWorth> {
  const model = input.model ?? DRAFT_NIGHT_MODEL;
  const out = new Map<number, SlotWorth>();
  const list = [...input.candidates].sort((a, b) => a.marketPlace - b.marketPlace || a.key.localeCompare(b.key));
  if (list.length === 0) return out;
  // Where the market has each player among those left, and how far he has slid.
  const placeLeft = new Map<SlotCandidate, number>(list.map((c, i) => [c, i + 1]));
  const slid = (c: SlotCandidate) => input.made + 1 - c.marketPlace;
  const byUser = [...list].sort((a, b) => b.worth - a.worth || (a.boardPlace ?? Infinity) - (b.boardPlace ?? Infinity) || a.marketPlace - b.marketPlace || a.key.localeCompare(b.key));
  // The chance the user (and the manager drafting off the market's list in the user's seat) already took a player
  // with an earlier pick of their own.
  const tookUser = new Map<SlotCandidate, number>(), tookMarket = new Map<SlotCandidate, number>();

  const expect = (order: readonly SlotCandidate[], ahead: number, took: Map<SlotCandidate, number>, worthOf: (c: SlotCandidate) => number, own: boolean) => {
    let left = 1, total = 0;
    const takes: Array<[SlotCandidate, number, number]> = [];
    for (const c of order) {
      if (left < DONE) break;
      const there = stillThere(placeLeft.get(c)!, ahead, slid(c), model) * (1 - (took.get(c) ?? 0));
      const take = left * there;
      total += take * worthOf(c);
      takes.push([c, there, take]);
      left *= 1 - there;
    }
    if (own) for (const [c, , take] of takes) took.set(c, Math.min(1, (took.get(c) ?? 0) + take));
    // What is left over (nobody listed is there) reads as the last player looked at.
    const tail = takes.length ? worthOf(takes[takes.length - 1][0]) : 0;
    return { value: total + left * tail, takes };
  };

  let ahead = 0;
  for (let pickNo = input.made + 1; pickNo <= input.total; pickNo++) {
    const mine = input.mine.has(pickNo);
    const market = expect(list, ahead, tookMarket, (c) => c.marketWorth, mine);
    const user = expect(byUser, ahead, tookUser, (c) => c.worth, mine);
    const raw = market.value > 0 ? user.value / market.value - 1 : 0;
    const targets = user.takes
      .filter(([, , take]) => take >= 0.02)
      .sort((a, b) => b[2] - a[2])
      .slice(0, model.shown)
      .map(([c, there, take]): SlotTarget => ({ key: c.key, name: c.name, position: c.position, boardPlace: c.boardPlace, marketPlace: c.marketPlace, there, take }));
    out.set(pickNo, { pickNo, ahead, mine, market: market.value, worth: user.value, raw, share: slotShare(raw, model), targets });
    if (!mine) ahead++;
  }
  return out;
}
