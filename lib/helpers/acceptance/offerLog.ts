// ============================================================
// Reading the offer log (trade_attempts) without being fooled by it
// (stage 23 of the 2026-11-30 Finder rework plan).
// ============================================================
// Until 2026-12-01 the Trade Log's "Log in Attempted Trades" button wrote
// every completed trade as an accepted Finder offer sent by the user,
// whoever had proposed it (Sleeper's record says the other owner proposed
// 41 of the 73 that could be matched). Those rows are completed trades, not
// offers that went out and came back with a yes: anything that counts
// "offers accepted" has to leave them out. New rows carry source TRADE_LOG;
// the old ones are known by their shape (an accepted Finder row with no
// answer date: an offer marked accepted from the Attempts tab always has
// one).
// ============================================================

import type { TradeAttempt } from "../../types";

export function isTradeLogRow(a: Pick<TradeAttempt, "source" | "status" | "initiated_by" | "resolved_at">): boolean {
  if (a.source === "TRADE_LOG") return true;
  return a.source === "FINDER" && a.status === "ACCEPTED" && a.initiated_by === "ME" && !a.resolved_at;
}

/** An offer the user sent that the model's chance belongs on: marked as it went out, from the Calculator or the Finder. */
export function isPredictableOffer(a: Pick<TradeAttempt, "source" | "status" | "initiated_by">): boolean {
  return a.initiated_by === "ME" && a.status === "PENDING" && (a.source === "FINDER" || a.source === "CALCULATOR");
}

/**
 * How long an offer the user sent waits before it is marked No Response (site revamp R9; the user's T-12: "2 days in
 * season, 7 in the offseason"; his own offers carry a 7-day timer then). In season = Sleeper's regular season.
 */
export const NO_RESPONSE_DAYS = { season: 2, offseason: 7 } as const;

export function noResponseDays(nflState: { season_type?: string | null } | null | undefined): number {
  return nflState?.season_type === "regular" ? NO_RESPONSE_DAYS.season : NO_RESPONSE_DAYS.offseason;
}

/** When a pending offer of the user's turns into No Response (ms), or null for any other row. */
export function noResponseAt(a: Pick<TradeAttempt, "status" | "initiated_by" | "attempted_at">, days: number): number | null {
  if (a.status !== "PENDING" || a.initiated_by !== "ME") return null;
  const sent = Date.parse(a.attempted_at);
  return Number.isFinite(sent) ? sent + days * 86_400_000 : null;
}
