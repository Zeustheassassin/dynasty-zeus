// ============================================================
// A draft pick's stable key, and the time-boxed choices saved in
// finder_temp_blocks (an offer discarded on the Trade Finder's board, the
// lane the user set for a league). The per-league tags and the No Interest
// block that used to live here went with the old Finder (stage 25 of the
// 2026-11-30 rework plan); the user's stances on players are in
// lib/helpers/generator/stances.ts.
// ============================================================

/** Minimal pick shape needed to build a stable key for a draft pick: `season-round-original roster`, the key the
 *  Calculator, the offer log and the value engine all use. */
interface PickKeyLike {
  season: string | number;
  round: number;
  roster_id: number;
}
export const pickDispositionKey = (p: PickKeyLike): string =>
  `${p.season}-${p.round}-${p.roster_id}`;

// ============================================================
// Time-boxed Trade Finder suppressions (finder_temp_blocks table).
// See LeagueExpiringBlocks in lib/types.ts for the map shape.
// ============================================================

/** Fixed suppression window for a discarded Finder trade suggestion — not user-configurable. */
export const TRADE_DISCARD_DAYS = 14;

/** Converts a duration in days to an absolute ISO expiry timestamp, from now. */
export const addDays = (days: number): string =>
  new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();

/** How long the user's own call on a league's direction holds (the user's D9 answer: 30 days). */
export const DIRECTION_LANE_DAYS = 30;
const DIRECTION_LANES = ["push", "retool", "build", "sell"] as const;

/** The lane the user set for a league, while it holds (null = the app's own read stands). */
export const activeDirectionLane = (
  choices: Record<string, string> | undefined
): { lane: (typeof DIRECTION_LANES)[number]; until: string } | null => {
  let best: { lane: (typeof DIRECTION_LANES)[number]; until: string } | null = null;
  for (const lane of DIRECTION_LANES) {
    const until = choices?.[lane];
    if (until && Date.parse(until) > Date.now() && (!best || Date.parse(until) > Date.parse(best.until))) best = { lane, until };
  }
  return best;
};

/** True if an expiry timestamp exists and hasn't passed yet. Undefined/missing = not blocked. */
export const isBlockActive = (expiresAt: string | undefined): boolean =>
  !!expiresAt && Date.parse(expiresAt) > Date.now();
