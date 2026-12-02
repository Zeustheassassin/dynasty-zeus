// ============================================================
// Whether a league is open for trades (stage 25 of the 2026-11-30 Trade
// Finder rework plan; the user's answer on 10.4: the Finder goes quiet after
// a league's trade deadline until week 17 ends). Pure.
// ============================================================

/** The last week of the fantasy season: trading reopens once it is over. */
export const LAST_FANTASY_WEEK = 17;
/** Sleeper's "no deadline". */
export const NO_DEADLINE = 99;

export interface TradeWindow {
  open: boolean;
  /** The league's deadline week (null: none set). */
  deadline: number | null;
}

/**
 * Closed from the week after the league's deadline through week 17 of the same season. Sleeper's
 * `trade_deadline` is the last week trades go through; 99 or nothing = no deadline.
 */
export function tradeWindow(
  league: { season?: string | number | null; settings?: { trade_deadline?: number | null } | null } | null | undefined,
  nflState: { week: number; season_type: string; season: string } | null | undefined
): TradeWindow {
  const raw = Number(league?.settings?.trade_deadline);
  const deadline = Number.isFinite(raw) && raw > 0 && raw < NO_DEADLINE ? raw : null;
  if (deadline == null || !nflState || !league) return { open: true, deadline };
  if (nflState.season_type !== "regular" || String(league.season ?? "") !== String(nflState.season)) return { open: true, deadline };
  const week = Number(nflState.week);
  return { open: !(week > deadline && week <= LAST_FANTASY_WEEK), deadline };
}
