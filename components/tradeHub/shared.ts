import type { SleeperPlayer, AugmentedPick } from "../../lib/types";
import type { EngineAsset, PickAsset } from "../../lib/helpers/valueEngine/engine";

/** An engine pick as the league names it: "2027 1.04" once the slot is set, else "2028 Rd 2", and "(via Sam)" when the
 *  team holding it isn't the one it came from. */
export function enginePickLabel(asset: PickAsset, holderRosterId: number, ownerName: (rosterId: number) => string): string {
  const slot = asset.slot;
  const base = slot && slot.source === "set"
    ? `${asset.season} ${asset.round}.${String(Math.round(slot.slot)).padStart(2, "0")}`
    : `${asset.season} Rd ${asset.round}`;
  return Number(asset.rosterId) !== Number(holderRosterId) ? `${base} (via ${ownerName(asset.rosterId)})` : base;
}

/** A list of engine pieces in words: "Bijan Robinson + 2027 Rd 1". */
export function engineAssetNames(assets: readonly EngineAsset[], holderRosterId: number, ownerName: (rosterId: number) => string): string {
  return assets.map((a) => (a.kind === "player" ? a.name : enginePickLabel(a, holderRosterId, ownerName))).join(" + ");
}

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

