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
// Keep and Selling say nothing about a player on another roster: there the
// read stands. The multipliers are calls, not fits (no offer has been
// logged with a stance yet).
//
// Saved in finder_temp_blocks (no migration: the table has no rule on
// `kind`): league_id "ALL", kind STANCE_<stance>, block_key the player's id.
// A stance with no end takes a date far ahead (the column is NOT NULL).
// ============================================================

import type { EngineAsset } from "../valueEngine/engine";

export type Stance = "want" | "avoid" | "selling" | "keep" | "risk";

export interface StanceEntry {
  stance: Stance;
  /** When it stops applying (ISO). */
  until: string;
}

/** Player id → the user's stance on him. */
export type PlayerStances = Record<string, StanceEntry>;

export const STANCE_SHIFT: Readonly<Record<Stance, number>> = { want: 1.25, avoid: 0.6, selling: 0.8, keep: 1.4, risk: 0.5 };
export const AVOID_DAYS = 60;
/** The league_id stance rows are saved under: one stance covers every league. */
export const STANCE_LEAGUE = "ALL";
export const STANCE_KIND_PREFIX = "STANCE_";
/** "No end": the column needs a date. */
export const STANCE_NO_END = "2099-12-31T00:00:00.000Z";

export const STANCE_LABEL: Readonly<Record<Stance, string>> = { want: "Want", avoid: "Avoid", selling: "Selling", keep: "Keep", risk: "Job at risk" };
export const STANCE_HINT: Readonly<Record<Stance, string>> = {
  want: "Worth more to you than his price says, in every league: asked for more readily, given up less readily.",
  avoid: `Worth less to you than his price says, in every league, for ${AVOID_DAYS} days: rarely asked for, moved on readily.`,
  selling: "On your rosters: you would let him go for a little less than the read says.",
  keep: "On your rosters: he only goes in an offer that pays well over the read.",
  risk: "Close to losing his job: worth half to you in every league until the season ends, and left out of what the Finder offers from your rosters.",
};
/** The stances offered for a player on the user's roster, and for one on another roster. */
export const MY_STANCES: readonly Stance[] = ["keep", "selling", "want", "avoid", "risk"];
export const THEIR_STANCES: readonly Stance[] = ["want", "avoid", "risk"];

export const stanceKind = (stance: Stance): string => `${STANCE_KIND_PREFIX}${stance.toUpperCase()}`;
export function stanceOfKind(kind: string): Stance | null {
  if (!kind.startsWith(STANCE_KIND_PREFIX)) return null;
  const s = kind.slice(STANCE_KIND_PREFIX.length).toLowerCase();
  return s === "want" || s === "avoid" || s === "selling" || s === "keep" || s === "risk" ? s : null;
}

/** When the season in play is over for a mark that lasts "the rest of the season": the next February 15 (UTC), after
 *  the Super Bowl and before free agency. */
export function seasonEnd(now: number = Date.now()): string {
  const year = new Date(now).getUTCFullYear();
  const thisYear = Date.UTC(year, 1, 15);
  return new Date(thisYear > now ? thisYear : Date.UTC(year + 1, 1, 15)).toISOString();
}

/** When a stance set now stops applying. */
export const stanceUntil = (stance: Stance, now: number = Date.now()): string =>
  stance === "avoid" ? new Date(now + AVOID_DAYS * 24 * 60 * 60 * 1000).toISOString() : stance === "risk" ? seasonEnd(now) : STANCE_NO_END;

/** The players marked Job at risk while it holds: on the user's own roster they are left out of what the board
 *  offers (BoardInput.keep). */
export function riskPlayers(stances: PlayerStances | null | undefined, now: number = Date.now()): Set<string> {
  const out = new Set<string>();
  for (const id of Object.keys(stances ?? {})) if (activeStance(stances, id, now)?.stance === "risk") out.add(id);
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
    if ((stance === "keep" || stance === "selling") && !mine.has(asset.id)) return 1;
    return STANCE_SHIFT[stance];
  };
}
