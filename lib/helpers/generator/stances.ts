// ============================================================
// The user's stance on a player (stage 25 of the 2026-11-30 Trade Finder
// rework plan): one per player, the same in every league, tapped on any
// trade card or roster row. It replaces the old per-league tags (Core,
// Pricey, Shopping, Offload, Not Willing, Open to Sell), the No Interest
// block, Never Accept and the personal-rankings signal: the user asked to
// start clean (F3).
// ============================================================
// A stance is a price (the 11/30 call on 12.1) and, since 2026-12-05, says
// which side of an offer the Finder may put the player on. The user's set
// (2026-12-05: "Want and Keep merge together as Want ... Avoid Merge with
// Selling and Job at Risk"):
//
//   Want     he would buy at 15% over the price: worth 15% more to the user
//            wherever he is. One of the user's own is never offered by the
//            Finder ("probably not worth listing in finder on the sell
//            side"; BoardInput.keep).
//   Lower than market  (low) he would sell at 15% under the price and won't
//            buy at it: worth 15% less to the user, and never asked for by
//            the Finder (BoardInput.noAsk). No end.
//   Avoid    he would sell at 30% under and won't buy: worth 30% less, never
//            asked for (BoardInput.noAsk). Runs out after AVOID_DAYS (F4:
//            "Avoid expires"); also what a card's "losing his job" answer
//            sets.
//   Holds    on the user's own roster (./holds.ts): no interest in trading
//            him for 30 days (hold30), this season (holdseason: to the end of
//            its fantasy playoffs), until round 3 of the next NFL draft is
//            over (holddraft), or until the next NFL season starts
//            (holdnext). The Finder never offers him, in any league
//            (BoardInput.keep); in an offer someone else sends he costs 40%
//            more than his price, so only a clear overpay reads as worth
//            taking. Nothing for a player on another roster.
//
// The old stances are read as the new ones (LEGACY_STANCE): Keep as Want,
// Selling and Job at risk as Avoid, each keeping the end it was saved with. A
// row is rewritten under its new kind the next time that player's stance is
// set. The multipliers are the user's, not fits.
//
// Saved in finder_temp_blocks (no migration: the table has no rule on
// `kind`): league_id "ALL", kind STANCE_<stance>, block_key the player's id.
// A stance with no end takes a date far ahead (the column is NOT NULL).
// ============================================================

import type { EngineAsset } from "../valueEngine/engine";
import { afterDraftRound3, fantasySeasonEnd, nextSeasonStart, HOLD_NOW_DAYS } from "./holds";

export type Stance = "want" | "avoid" | "low" | "hold30" | "holdseason" | "holddraft" | "holdnext";
/** The user's holds on his own players: never offered by the Finder while they hold. */
export const HOLD_STANCES: readonly Stance[] = ["hold30", "holdseason", "holddraft", "holdnext"];
export const isHoldStance = (s: Stance): boolean => HOLD_STANCES.includes(s);
const ALL_STANCES: readonly Stance[] = ["want", "avoid", "low", "hold30", "holdseason", "holddraft", "holdnext"];
/** The stances retired 2026-12-05, read as the ones they merged into. */
export const LEGACY_STANCE: Readonly<Record<string, Stance>> = { keep: "want", selling: "avoid", risk: "avoid" };

export interface StanceEntry {
  stance: Stance;
  /** When it stops applying (ISO). */
  until: string;
}

/** Player id → the user's stance on him. */
export type PlayerStances = Record<string, StanceEntry>;

export const STANCE_SHIFT: Readonly<Record<Stance, number>> = {
  want: 1.15, low: 0.85, avoid: 0.7,
  hold30: 1.4, holdseason: 1.4, holddraft: 1.4, holdnext: 1.4,
};
export const AVOID_DAYS = 60;
/** The league_id stance rows are saved under: one stance covers every league. */
export const STANCE_LEAGUE = "ALL";
export const STANCE_KIND_PREFIX = "STANCE_";
/** "No end": the column needs a date. */
export const STANCE_NO_END = "2099-12-31T00:00:00.000Z";

export const STANCE_LABEL: Readonly<Record<Stance, string>> = {
  want: "Want", avoid: "Avoid", low: "Lower than market",
  hold30: "Not trading: 30 days", holdseason: "Not trading: this season", holddraft: "Not trading: till after the draft",
  holdnext: "Not trading: till next season",
};
const HELD = "An offer someone sends you still reads, with him at 40% over his price.";
const AVOID_HINT = "You'd sell him at 30% under his price and won't buy: the Finder never asks for him, in any league, and moves him on readily.";
export const STANCE_HINT: Readonly<Record<Stance, string>> = {
  want: "You'd buy him at 15% over his price, in every league: the Finder asks for him more readily, and never offers him from your rosters.",
  low: "You're under the market on him: you'd sell at 15% under his price and won't buy at it. The Finder never asks for him, in any league. No end.",
  avoid: `${AVOID_HINT} Runs out in ${AVOID_DAYS} days.`,
  hold30: `No interest in trading him for ${HOLD_NOW_DAYS} days: the Finder never offers him, in any league. ${HELD}`,
  holdseason: `No interest in trading him this season: the Finder never offers him, in any league, until the fantasy season's playoffs are over. ${HELD}`,
  holddraft: `No interest in trading him until after the NFL draft: the Finder never offers him, in any league, until round 3 of the draft is over. ${HELD}`,
  holdnext: `No interest in trading him until the next NFL season starts: the Finder never offers him, in any league, until opening week. ${HELD}`,
};
/** The stances offered for a player on the user's roster, and for one on another roster. */
export const MY_STANCES: readonly Stance[] = ["hold30", "holdseason", "holddraft", "holdnext", "want", "avoid", "low"];
export const THEIR_STANCES: readonly Stance[] = ["want", "avoid", "low"];

export const stanceKind = (stance: Stance): string => `${STANCE_KIND_PREFIX}${stance.toUpperCase()}`;
export function stanceOfKind(kind: string): Stance | null {
  if (!kind.startsWith(STANCE_KIND_PREFIX)) return null;
  const s = kind.slice(STANCE_KIND_PREFIX.length).toLowerCase();
  return (ALL_STANCES as readonly string[]).includes(s) ? (s as Stance) : LEGACY_STANCE[s] ?? null;
}
/** A device's saved stances, the retired ones read as their new names (and anything unknown dropped). */
export function normalizeStances(saved: Record<string, { stance: string; until: string }> | null | undefined): PlayerStances {
  const out: PlayerStances = {};
  for (const [id, e] of Object.entries(saved ?? {})) {
    const stance = e?.stance ? stanceOfKind(stanceKind(e.stance as Stance)) : null;
    if (stance && e.until) out[id] = { stance, until: e.until };
  }
  return out;
}

/** When a stance set now stops applying. */
export function stanceUntil(stance: Stance, now: number = Date.now()): string {
  const iso = (t: number) => new Date(t).toISOString();
  switch (stance) {
    case "avoid": return iso(now + AVOID_DAYS * 24 * 60 * 60 * 1000);
    case "hold30": return iso(now + HOLD_NOW_DAYS * 24 * 60 * 60 * 1000);
    case "holdseason": return iso(fantasySeasonEnd(now));
    case "holddraft": return iso(afterDraftRound3(now));
    case "holdnext": return iso(nextSeasonStart(now));
    default: return STANCE_NO_END;
  }
}

/** The players the Finder never offers from the user's rosters while the stance holds (BoardInput.keep): Want and the
 *  user's holds. */
export function keptPlayers(stances: PlayerStances | null | undefined, now: number = Date.now()): Set<string> {
  const out = new Set<string>();
  for (const id of Object.keys(stances ?? {})) {
    const s = activeStance(stances, id, now)?.stance;
    if (s === "want" || (s && isHoldStance(s))) out.add(id);
  }
  return out;
}
/** The players the Finder never asks for, from any roster (BoardInput.noAsk): Avoid and "lower than market". */
export function lowPlayers(stances: PlayerStances | null | undefined, now: number = Date.now()): Set<string> {
  const out = new Set<string>();
  for (const id of Object.keys(stances ?? {})) {
    const s = activeStance(stances, id, now)?.stance;
    if (s === "low" || s === "avoid") out.add(id);
  }
  return out;
}

/** The stance on a player while it holds. */
export function activeStance(stances: PlayerStances | null | undefined, playerId: string, now: number = Date.now()): StanceEntry | null {
  const entry = stances?.[playerId];
  return entry && Date.parse(entry.until) > now ? entry : null;
}

/** Days left on a stance that runs out (null: no end). The end is read as a time: the account's copy comes back
 *  from the database written another way ("2099-12-31T00:00:00+00:00"), which as text sorts before STANCE_NO_END. */
export function stanceDaysLeft(entry: StanceEntry, now: number = Date.now()): number | null {
  const at = Date.parse(entry.until);
  if (!(at < Date.parse(STANCE_NO_END))) return null;
  return Math.max(1, Math.ceil((at - now) / (24 * 60 * 60 * 1000)));
}

/** A set stance's hint with what is left on it. An Avoid read from a retired stance kept that one's end, which may
 *  be none. */
export function stanceHintFor(entry: StanceEntry, now: number = Date.now()): string {
  const days = stanceDaysLeft(entry, now);
  if (days != null) return `${STANCE_HINT[entry.stance]} ${days} days left.`;
  return entry.stance === "avoid" ? `${AVOID_HINT} This one has no end: it was set before Avoid ran out.` : STANCE_HINT[entry.stance];
}

/**
 * The stances as the board's `shift` (tradeBoard.ts BoardInput): the user's price multiplier for a piece. `mine`:
 * the players on the user's roster in this league (the holds apply to them only). Null with nothing set, so
 * the board skips the work.
 */
export function stanceShift(
  stances: PlayerStances | null | undefined, mine: ReadonlySet<string>, now: number = Date.now()
): ((asset: EngineAsset) => number) | undefined {
  if (!stances) return undefined;
  const live = new Map<string, Stance>();
  for (const id of Object.keys(stances)) {
    const entry = activeStance(stances, id, now);
    if (entry) live.set(id, entry.stance);
  }
  if (live.size === 0) return undefined;
  return (asset) => {
    if (asset.kind !== "player") return 1;
    const stance = live.get(asset.id);
    if (!stance) return 1;
    if (isHoldStance(stance) && !mine.has(asset.id)) return 1;
    return STANCE_SHIFT[stance];
  };
}
