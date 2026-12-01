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
