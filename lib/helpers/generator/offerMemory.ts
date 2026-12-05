// ============================================================
// What the offer log tells the board to leave alone (stage 25 of the
// 2026-11-30 Trade Finder rework plan). Pure: the league's logged offers and
// the offers the user discarded in; the generator's `skip`, `avoid`,
// `avoidGive` and `priced` inputs out (./tradeBoard.ts).
// ============================================================
// The timers, by the reason the user tapped when an offer came back with a
// no (the 11/30 call on 12.4; the old Finder's decline memory, "Never Accept"
// tags and 28-day window are gone). Every one of them since 2026-12-05 is the
// same hold: 30 days, or until the league's fantasy playoffs are over if that
// comes first (./holds.ts declineHoldUntil; the user: "if someone rejects a
// trade it should only be held out of the finder for 30 days and or until the
// season roles over. So if it's like week 14 then right when the playoffs
// end"). It was 60 days for the first three and the picks tweak.
//
//   he won't sell him        that piece of his isn't asked for (for longer,
//                            the user sets the owner's hold on the player:
//                            holds.ts OwnerHold, read here as `avoid` too)
//   he doesn't want my guy   that piece of the user's isn't offered to him
//   the price                the same pieces of his only come back in a
//                            better offer (PRICED_STEP in tradeBoard.ts)
//   no reason, no answer,    the same offer isn't shown again
//   or a counter
//   a no or no answer to an  the same offer with only the user's picks
//   offer with picks in it   changed for ones no better isn't shown (`tweak`; the user, 2026-12-04: he sends a
//                            2028 2nd for a player and it is declined, "they
//                            probably wont take a different 2028 2nd or a
//                            2029 2nd or a 2029 3rd so stop suggesting it
//                            ... a super slight tweak and resending is just
//                            a way to end up on a users ignore list"). A
//                            better pick, one more pick or another player is
//                            a new offer. A counter isn't a no: that one is
//                            still being talked over.
//   discarded on the board   the same offer isn't shown again for 14 days
//                            (TRADE_DISCARD_DAYS, the store's own timer)
//   still out                never shown while it is pending
//
// The reasons live on the offer's own row, as JSON in `counter_details` (a
// text column that only ever held the old Never Accept tags on rows the
// Finder made up): no migration.
// ============================================================

import type { TradeAttempt } from "../../types";
import { packageAt } from "../acceptance/acceptanceModel";
import { tradeFingerprint } from "./tradeBoard";
import { activeOwnerHold, declineHoldUntil, DECLINE_HOLD_DAYS, DEFAULT_LAST_WEEK, type OwnerHoldEntry } from "./holds";

/** Each decline timer, at most (the league's fantasy season ending sooner cuts it short: holds.ts declineHoldUntil). */
export const WONT_SELL_DAYS = DECLINE_HOLD_DAYS;
export const DONT_WANT_DAYS = DECLINE_HOLD_DAYS;
export const PRICE_DAYS = DECLINE_HOLD_DAYS;
export const NO_REASON_DAYS = DECLINE_HOLD_DAYS;
export const TWEAK_DAYS = DECLINE_HOLD_DAYS;

const isPickKey = (key: string): boolean => key.startsWith("pick:");
/** A pick piece's round (`pick:<season>-<round>-<roster>`). */
const roundOfKey = (key: string): number => Number(key.split("-")[1]);
const roundsOf = (keys: readonly string[]): number[] => keys.filter(isPickKey).map(roundOfKey).sort((x, y) => x - y);
/** An offer but for the user's picks: the owner, the user's players in it, and everything asked for. */
const tweakKey = (partner: number, giveKeys: readonly string[], askKeys: readonly string[]): string =>
  `${partner}|${giveKeys.filter((k) => !isPickKey(k)).sort().join(",")}|${[...askKeys].sort().join(",")}`;

/** Why an offer came back with a no, a tap per piece (the user's 2.5 / 12.4 answers). */
export interface DeclineReasons {
  v: 1;
  /** His pieces he said he won't sell (piece keys: a player's id, `pick:<season>-<round>-<roster>`). */
  wontSell: string[];
  /** The user's pieces he said he doesn't want. */
  dontWant: string[];
  /** The price was the reason. */
  price: boolean;
}

export const NO_REASONS: DeclineReasons = { v: 1, wontSell: [], dontWant: [], price: false };

export const hasReasons = (r: DeclineReasons): boolean => r.price || r.wontSell.length > 0 || r.dontWant.length > 0;

export const encodeDeclineReasons = (r: DeclineReasons): string =>
  JSON.stringify({ v: 1, wontSell: [...r.wontSell].sort(), dontWant: [...r.dontWant].sort(), price: !!r.price });

/** The reasons saved on a row (null: none, or the column holds something else: old Never Accept tags, free text). */
export function parseDeclineReasons(raw: string | null | undefined): DeclineReasons | null {
  if (!raw || raw[0] !== "{") return null;
  try {
    const parsed = JSON.parse(raw) as Partial<DeclineReasons> | null;
    if (!parsed || parsed.v !== 1 || !Array.isArray(parsed.wontSell) || !Array.isArray(parsed.dontWant)) return null;
    return { v: 1, wontSell: parsed.wontSell.map(String), dontWant: parsed.dontWant.map(String), price: !!parsed.price };
  } catch {
    return null;
  }
}

type AttemptPieces = Pick<TradeAttempt, "give_players" | "give_picks" | "receive_players" | "receive_picks">;

/** A logged pick's key as the generator names the piece. */
export const pickPieceKey = (key: string): string => `pick:${key}`;

/** A logged offer's pieces as the generator names them: what the user gives, what the user gets. */
export function attemptPieceKeys(a: AttemptPieces): { give: string[]; get: string[] } {
  return {
    give: [...(a.give_players ?? []).map((p) => String(p.player_id)), ...(a.give_picks ?? []).map((p) => pickPieceKey(p.key))],
    get: [...(a.receive_players ?? []).map((p) => String(p.player_id)), ...(a.receive_picks ?? []).map((p) => pickPieceKey(p.key))],
  };
}

/** The same offer's key on the board (tradeBoard.ts tradeFingerprint). */
export function attemptFingerprint(a: AttemptPieces & Pick<TradeAttempt, "partner_roster_id">): string {
  const { give, get } = attemptPieceKeys(a);
  return tradeFingerprint(Number(a.partner_roster_id), give, get);
}

const askSetKey = (partner: number, keys: readonly string[]): string => `${partner}|${[...keys].sort().join(",")}`;

export interface OfferMemory {
  /** Offers not shown again for now: still out, lately answered, or discarded (tradeFingerprint). */
  skip: Set<string>;
  /** His piece he said he won't sell. */
  avoid: (partnerRosterId: number, key: string) => boolean;
  /** The user's piece he said he doesn't want. */
  avoidGive: (partnerRosterId: number, key: string) => boolean;
  /** The package he turned down for exactly these pieces of his, over the price (null: none on its timer). */
  priced: (partnerRosterId: number, askKeys: readonly string[]) => number | null;
  /** When he last said no (or nothing) to this offer but for the user's picks, the ones in it now being no better
   *  than the ones he turned down: no more of them, and round for round no earlier (ms; null: he didn't, or it is
   *  off its timer). */
  tweak: (partnerRosterId: number, giveKeys: readonly string[], askKeys: readonly string[]) => number | null;
  /** What is held back right now, for the screen's note. */
  counts: { out: number; quiet: number; discarded: number; wontSell: number; dontWant: number; priced: number; tweaks: number; ownerHolds: number };
}

export interface OfferMemoryInput {
  leagueId: string;
  /** The offer log (any league's rows may be in it; only this league's are read). */
  attempts: readonly TradeAttempt[];
  /** The league's discarded offers: tradeFingerprint → the time it stops applying (ISO). */
  discards?: Readonly<Record<string, string>> | null;
  /** The even exponent the packages are priced at (the engine's `k`). */
  k: number;
  /** The league's last fantasy week (holds.ts leagueLastWeek): a decline's hold ends with the season at the latest. */
  lastWeek?: number;
  /** The owners' holds on their players in this league ("<roster>:<player>" → the hold; holds.ts). */
  ownerHolds?: Readonly<Record<string, OwnerHoldEntry>> | null;
  now?: number;
}

export function offerMemory(input: OfferMemoryInput): OfferMemory {
  const now = input.now ?? Date.now();
  const skip = new Set<string>();
  const wontSell = new Set<string>(), dontWant = new Set<string>();
  const priced = new Map<string, number>();
  /** tweakKey → the picks (rounds, earliest first) of each offer he turned down, and when. */
  const turned = new Map<string, { rounds: number[]; at: number }[]>();
  const counts = { out: 0, quiet: 0, discarded: 0, wontSell: 0, dontWant: 0, priced: 0, tweaks: 0, ownerHolds: 0 };
  const lastWeek = input.lastWeek ?? DEFAULT_LAST_WEEK;
  // A decline is held 30 days, or to the end of the league's fantasy season if that is sooner.
  const held = (iso: string | null | undefined): boolean => {
    const t = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(t) && now < declineHoldUntil(t, lastWeek);
  };

  for (const a of input.attempts) {
    if (String(a.league_id) !== input.leagueId) continue;
    // The old Finder's Never Accept rows were never sent: they are not offers.
    if (a.source === "PREDICTED_DECLINE") continue;
    const partner = Number(a.partner_roster_id);
    if (a.status === "PENDING") {
      // Out, whoever sent it: an offer of his waiting on the user isn't proposed back to him.
      skip.add(attemptFingerprint(a));
      if (a.initiated_by === "ME") counts.out++;
      continue;
    }
    if (a.status === "ACCEPTED" || a.initiated_by !== "ME") continue;
    const answered = a.resolved_at ?? a.attempted_at;
    // Whatever the reason: the same offer with other picks no better is the same offer to him.
    if (a.status !== "COUNTERED" && (a.give_picks ?? []).length > 0 && held(answered)) {
      const { give, get } = attemptPieceKeys(a);
      const key = tweakKey(partner, give, get);
      const list = turned.get(key) ?? [];
      list.push({ rounds: roundsOf(give), at: Date.parse(answered) });
      turned.set(key, list);
      counts.tweaks++;
    }
    const reasons = a.status === "DECLINED" ? parseDeclineReasons(a.counter_details) : null;
    if (reasons && hasReasons(reasons)) {
      if (held(answered)) for (const key of reasons.wontSell) wontSell.add(`${partner}|${key}`);
      if (held(answered)) for (const key of reasons.dontWant) dontWant.add(`${partner}|${key}`);
      if (reasons.price && held(answered)) {
        const { get } = attemptPieceKeys(a);
        const gave = packageAt([...a.give_players, ...a.give_picks].map((p) => Number(p.value) || 0), input.k);
        const key = askSetKey(partner, get);
        priced.set(key, Math.max(priced.get(key) ?? 0, gave));
        // The same offer is by definition not a better one.
        skip.add(attemptFingerprint(a));
      }
      // A reason about a piece already keeps the offer off the board (one of its pieces is held back).
      continue;
    }
    if (held(answered)) { skip.add(attemptFingerprint(a)); counts.quiet++; }
  }
  for (const [fingerprint, until] of Object.entries(input.discards ?? {})) {
    if (Date.parse(until) > now) { skip.add(fingerprint); counts.discarded++; }
  }
  const holds = input.ownerHolds ?? null;
  for (const key of Object.keys(holds ?? {})) {
    const [roster, player] = key.split(":");
    if (activeOwnerHold(holds, Number(roster), player, now)) counts.ownerHolds++;
  }
  counts.wontSell = wontSell.size;
  counts.dontWant = dontWant.size;
  counts.priced = priced.size;

  return {
    skip,
    avoid: (partner, key) => wontSell.has(`${partner}|${key}`) || (counts.ownerHolds > 0 && !key.startsWith("pick:") && activeOwnerHold(holds, partner, key, now) != null),
    avoidGive: (partner, key) => dontWant.has(`${partner}|${key}`),
    priced: (partner, askKeys) => priced.get(askSetKey(partner, askKeys)) ?? null,
    tweak: (partner, giveKeys, askKeys) => {
      const list = turned.size > 0 ? turned.get(tweakKey(partner, giveKeys, askKeys)) : undefined;
      if (!list) return null;
      const rounds = roundsOf(giveKeys);
      let at: number | null = null;
      for (const t of list) {
        if (rounds.length > t.rounds.length || rounds.some((r, i) => r < t.rounds[i])) continue;
        at = Math.max(at ?? 0, t.at);
      }
      return at;
    },
    counts,
  };
}
