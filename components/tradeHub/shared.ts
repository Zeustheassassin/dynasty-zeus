import type { SleeperPlayer, AugmentedPick } from "../../lib/types";

export type PlayerWithValue = SleeperPlayer & { value: number };
export type PickWithValue = AugmentedPick & { value: number };

// Re-export the NFL-season-year window from the single source of truth so the
// trade hub can't drift from the corrected (March, not Jan-1) season rollover.
export { YEARS } from "../../lib/helpers/season";

export const buildTradeFingerprint = (
  leagueId: string,
  partnerRosterId: number | string,
  givePids: string[],
  receiveIds: string[],
) => `${leagueId}|${partnerRosterId}|${[...givePids].sort().join(",")}|${[...receiveIds].sort().join(",")}`;

