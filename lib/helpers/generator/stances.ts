// ============================================================
// The user's stance on a player (stage 25 of the 2026-11-30 Trade Finder
// rework plan): one per player, the same in every league, tapped on any
// trade card or roster row. It replaces the old per-league tags (Core,
// Pricey, Shopping, Offload, Not Willing, Open to Sell), the No Interest
// block, Never Accept and the personal-rankings signal: the user asked to
// start clean (F3).
// ============================================================
// A stance is a price, not a wall (the 11/30 call on 12.1; the user: no hard
// nos on the board). The board counts a piece at the user's own price for it
// on the user's side of a trade only (tradeGain.ts stanceValue):
//
//   Want     worth a quarter more to the user than the read says, wherever
//            he is: asked for more readily, given up less readily
//   Avoid    worth 40% less: rarely asked for, moved on readily. Runs out
//            after AVOID_DAYS (F4: "Avoid expires"), and is listed on the
//            Finder so it can be taken off sooner
//   Keep     on the user's own roster: giving him up costs 40% more than
//            the read says, so he only goes in an offer that pays for it
//   Selling  on the user's own roster: giving him up costs a fifth less
//
//   Job at risk  close to losing his job (2026-12-04, set from a card's
//            "Makes no sense" menu or any stance picker): worth half to the
//            user wherever he is, so he is rarely asked for, and on the
//            user's own roster he is left out of what the board offers (the
//            other owner's read can't be marked down, and an offer built on
//            him is one the user called senseless). It runs out when the
//            season does (seasonEnd): the user asked for "the rest of the
//            season".
//
//   Holds    on the user's own roster (2026-12-05, ./holds.ts): no interest
//            in trading him for 30 days (hold30), this season (holdseason:
//            to the end of its fantasy playoffs), until round 3 of the next
//            NFL draft is over (holddraft), or until the next NFL season
//            starts (holdnext). The Finder never offers him, in any league
//            (BoardInput.keep); in an offer someone else sends he costs what
//            a Keep does, so only a clear overpay reads as worth taking.
//   Lower than market  (low) the user is well under the public on him: the
//            Finder never asks for him, in any league (BoardInput.noAsk), and
//            he counts for 40% less to the user wherever he is. No end.
//
// Keep, Selling and the holds say nothing about a player on another roster:
// there the read stands. The multipliers are calls, not fits (no offer has been
// logged with a stance yet).
//
// Saved in finder_temp_blocks (no migration: the table has no rule on
// `kind`): league_id "ALL", kind STANCE_<stance>, block_key the player's id.
// A stance with no end takes a date far ahead (the column is NOT NULL).
// ============================================================

import type { EngineAsset } from "../valueEngine/engine";
import { afterDraftRound3, fantasySeasonEnd, nextSeasonStart, HOLD_NOW_DAYS } from "./holds";

export type Stance = "want" | "avoid" | "selling" | "keep" | "risk" | "hold30" | "holdseason" | "holddraft" | "holdnext" | "low";
/** The user's holds on his own players: never offered by the Finder while they hold. */
export const HOLD_STANCES: readonly Stance[] = ["hold30", "holdseason", "holddraft", "holdnext"];
export const isHoldStance = (s: Stance): boolean => HOLD_STANCES.includes(s);
const ALL_STANCES: readonly Stance[] = ["want", "avoid", "selling", "keep", "risk", "hold30", "holdseason", "holddraft", "holdnext", "low"];

export interface StanceEntry {
  stance: Stance;
  /** When it stops applying (ISO). */
  until: string;
}

/** Player id → the user's stance on him. */
export type PlayerStances = Record<string, StanceEntry>;

export const STANCE_SHIFT: Readonly<Record<Stance, number>> = {
  want: 1.25, avoid: 0.6, selling: 0.8, keep: 1.4, risk: 0.5,
  hold30: 1.4, holdseason: 1.4, holddraft: 1.4, holdnext: 1.4, low: 0.6,
};
export const AVOID_DAYS = 60;
/** The league_id stance rows are saved under: one stance covers every league. */
export const STANCE_LEAGUE = "ALL";
export const STANCE_KIND_PREFIX = "STANCE_";
/** "No end": the column needs a date. */
export const STANCE_NO_END = "2099-12-31T00:00:00.000Z";

export const STANCE_LABEL: Readonly<Record<Stance, string>> = {
  want: "Want", avoid: "Avoid", selling: "Selling", keep: "Keep", risk: "Job at risk",
  hold30: "Not trading: 30 days", holdseason: "Not trading: this season", holddraft: "Not trading: till after the draft",
  holdnext: "Not trading: till next season", low: "Lower than market",
};
export const STANCE_HINT: Readonly<Record<Stance, string>> = {
  want: "Worth more to you than his price says, in every league: asked for more readily, given up less readily.",
  avoid: `Worth less to you than his price says, in every league, for ${AVOID_DAYS} days: rarely asked for, moved on readily.`,
  selling: "On your rosters: you would let him go for a little less than the read says.",
  keep: "On your rosters: he only goes in an offer that pays well over the read.",
  risk: "Close to losing his job: worth half to you in every league until the season ends, and left out of what the Finder offers from your rosters.",
  hold30: `No interest in trading him for ${HOLD_NOW_DAYS} days: the Finder never offers him, in any league. An offer someone sends you still reads, at a Keep's price.`,
  holdseason: "No interest in trading him this season: the Finder never offers him, in any league, until the fantasy season's playoffs are over. An offer someone sends you still reads, at a Keep's price.",
  holddraft: "No interest in trading him until after the NFL draft: the Finder never offers him, in any league, until round 3 of the draft is over. An offer someone sends you still reads, at a Keep's price.",
  holdnext: "No interest in trading him until the next NFL season starts: the Finder never offers him, in any league, until opening week. An offer someone sends you still reads, at a Keep's price.",
  low: "You are well under the market on him: the Finder never asks for him, in any league, and he counts for 40% less to you (an offer that sends him to you, or takes him off your hands, reads that way). No end.",
};
/** The stances offered for a player on the user's roster, and for one on another roster. */
export const MY_STANCES: readonly Stance[] = ["keep", "selling", "hold30", "holdseason", "holddraft", "holdnext", "want", "avoid", "low", "risk"];
export const THEIR_STANCES: readonly Stance[] = ["want", "avoid", "low", "risk"];

export const stanceKind = (stance: Stance): string => `${STANCE_KIND_PREFIX}${stance.toUpperCase()}`;
export function stanceOfKind(kind: string): Stance | null {
  if (!kind.startsWith(STANCE_KIND_PREFIX)) return null;
  const s = kind.slice(STANCE_KIND_PREFIX.length).toLowerCase();
  return (ALL_STANCES as readonly string[]).includes(s) ? (s as Stance) : null;
}

/** When the season in play is over for a mark that lasts "the rest of the season": the next February 15 (UTC), after
 *  the Super Bowl and before free agency. */
export function seasonEnd(now: number = Date.now()): string {
  const year = new Date(now).getUTCFullYear();
  const thisYear = Date.UTC(year, 1, 15);
  return new Date(thisYear > now ? thisYear : Date.UTC(year + 1, 1, 15)).toISOString();
}

/** When a stance set now stops applying. */
export function stanceUntil(stance: Stance, now: number = Date.now()): string {
  const iso = (t: number) => new Date(t).toISOString();
  switch (stance) {
    case "avoid": return iso(now + AVOID_DAYS * 24 * 60 * 60 * 1000);
    case "risk": return seasonEnd(now);
    case "hold30": return iso(now + HOLD_NOW_DAYS * 24 * 60 * 60 * 1000);
    case "holdseason": return iso(fantasySeasonEnd(now));
    case "holddraft": return iso(afterDraftRound3(now));
    case "holdnext": return iso(nextSeasonStart(now));
    default: return STANCE_NO_END;
  }
}

/** The players the Finder never offers from the user's rosters while the stance holds (BoardInput.keep): Job at risk
 *  and the user's holds. */
export function keptPlayers(stances: PlayerStances | null | undefined, now: number = Date.now()): Set<string> {
  const out = new Set<string>();
  for (const id of Object.keys(stances ?? {})) {
    const s = activeStance(stances, id, now)?.stance;
    if (s === "risk" || (s && isHoldStance(s))) out.add(id);
  }
  return out;
}
/** The players the Finder never asks for, from any roster (BoardInput.noAsk): the "lower than market" list. */
export function lowPlayers(stances: PlayerStances | null | undefined, now: number = Date.now()): Set<string> {
  const out = new Set<string>();
  for (const id of Object.keys(stances ?? {})) if (activeStance(stances, id, now)?.stance === "low") out.add(id);
  return out;
}

/** The stance on a player while it holds. */
export function activeStance(stances: PlayerStances | null | undefined, playerId: string, now: number = Date.now()): StanceEntry | null {
  const entry = stances?.[playerId];
  return entry && Date.parse(entry.until) > now ? entry : null;
}

/** Days left on a stance that runs out (null: no end). */
export function stanceDaysLeft(entry: StanceEntry, now: number = Date.now()): number | null {
  if (entry.until >= STANCE_NO_END) return null;
  return Math.max(1, Math.ceil((Date.parse(entry.until) - now) / (24 * 60 * 60 * 1000)));
}

/**
 * The stances as the board's `shift` (tradeBoard.ts BoardInput): the user's price multiplier for a piece. `mine`:
 * the players on the user's roster in this league (Keep and Selling apply to them only). Null with nothing set, so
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
    if ((stance === "keep" || stance === "selling" || isHoldStance(stance)) && !mine.has(asset.id)) return 1;
    return STANCE_SHIFT[stance];
  };
}
