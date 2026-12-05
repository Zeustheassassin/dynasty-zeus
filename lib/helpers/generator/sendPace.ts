// ============================================================
// How often the user has sent offers to one owner (the user, 2026-12-05: "a
// counter that shows how many offers I have made to someone in past 7,14,31
// days. And limit to 3-5-10 so I don't annoy people ... don't remove from
// finder just limit that owner to 1 suggestion. And have the note that I
// have sent x many offers this week to that owner"). Pure: the offer log and
// who owns each roster in; each owner's count and whether he is at a limit
// out.
// ============================================================
// An owner is the person, not the roster: offers to him in every league the
// two share count together (his Sleeper user id; a roster whose owner isn't
// known counts by itself). An offer is a row the user sent from the Finder or
// the Calculator, whatever its answer: never the Trade Log's completed
// trades or the old Finder's made-up Never Accept rows. Counted by when it
// was sent.
//
// At a limit (3 in 7 days, or 5 in 14, or 10 in 31) the Finder shows one
// offer to him at a time (BoardInput.partnerCap) instead of up to three; he
// is never left off the board. Choosing him as the one owner to trade with
// lifts it, as with every other cap: the user asked for him.
// ============================================================

import type { TradeAttempt } from "../../types";
import { isTradeLogRow } from "../acceptance/offerLog";

const DAY = 24 * 60 * 60 * 1000;

/** The limits, shortest window first. */
export const SEND_LIMITS: readonly { days: number; max: number }[] = [
  { days: 7, max: 3 },
  { days: 14, max: 5 },
  { days: 31, max: 10 },
];
/** Offers to an owner at a limit shown on one board. */
export const AT_LIMIT_OFFERS = 1;

export interface SendPace {
  /** Offers sent to him in the last 7, 14 and 31 days. */
  counts: { days: number; sent: number; max: number }[];
  /** The first limit he is at or past (null: none). */
  limit: { days: number; max: number } | null;
}

/** Who owns a roster in a league (a Sleeper user id; null: not known). */
export type OwnerOf = (leagueId: string, rosterId: number) => string | null;

/** An offer the user sent that counts toward the limits. */
export const countsAsSent = (a: Pick<TradeAttempt, "initiated_by" | "source" | "status" | "resolved_at">): boolean =>
  a.initiated_by === "ME" && (a.source === "FINDER" || a.source === "CALCULATOR") && !isTradeLogRow(a);

const keyOf = (ownerOf: OwnerOf, leagueId: string, rosterId: number): string =>
  ownerOf(leagueId, rosterId) ?? `${leagueId}:${rosterId}`;

/** Each owner's pace from the log, read on `now`. `paceOf(leagueId, rosterId)` answers for the owner of that roster. */
export function sendPace(attempts: readonly TradeAttempt[], ownerOf: OwnerOf, now: number): (leagueId: string, rosterId: number) => SendPace {
  const longest = SEND_LIMITS[SEND_LIMITS.length - 1].days;
  const ages = new Map<string, number[]>();
  for (const a of attempts) {
    if (!countsAsSent(a)) continue;
    const t = Date.parse(a.attempted_at);
    if (!Number.isFinite(t) || now - t >= longest * DAY || t > now + DAY) continue;
    const key = keyOf(ownerOf, String(a.league_id), Number(a.partner_roster_id));
    const list = ages.get(key) ?? [];
    list.push(Math.max(0, now - t));
    ages.set(key, list);
  }
  return (leagueId, rosterId) => {
    const list = ages.get(keyOf(ownerOf, leagueId, Number(rosterId))) ?? [];
    const counts = SEND_LIMITS.map(({ days, max }) => ({ days, max, sent: list.filter((age) => age < days * DAY).length }));
    const hit = counts.find((c) => c.sent >= c.max) ?? null;
    return { counts, limit: hit ? { days: hit.days, max: hit.max } : null };
  };
}

/** "2 this week · 4 in 14 days · 6 in 31 days" (null: none in 31 days). */
export function paceText(pace: SendPace | null | undefined): string | null {
  if (!pace || pace.counts.every((c) => c.sent === 0)) return null;
  const [week, ...rest] = pace.counts;
  return [`${week.sent} this week`, ...rest.map((c) => `${c.sent} in ${c.days} days`)].join(" · ");
}

/** The line a card shows when he is at a limit. */
export function limitText(pace: SendPace | null | undefined): string | null {
  if (!pace?.limit) return null;
  return `At your limit (${pace.limit.max} in ${pace.limit.days} days): the Finder shows one offer to him at a time.`;
}
