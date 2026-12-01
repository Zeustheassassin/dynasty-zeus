// ============================================================
// Per-league, per-asset (player or draft pick) manual disposition helpers.
// See AssetDisposition in lib/types.ts for the value vocabulary.
// ============================================================
import type { AssetDisposition } from "../types";

/** Collapses the legacy WANT_TO_TRADE value onto its modern equivalent (SHOPPING). */
export const normalizeDisposition = (
  d: AssetDisposition | undefined
): Exclude<AssetDisposition, "WANT_TO_TRADE"> | undefined =>
  d === "WANT_TO_TRADE" ? "SHOPPING" : d;

/** Dispositions valid for assets on the user's own roster. */
export const MY_DISPOSITIONS: { value: Exclude<AssetDisposition, "WANT_TO_TRADE" | "SELL_NO" | "SELL_OK" | "DANGER">; label: string; hint: string }[] = [
  { value: "CORE", label: "Core", hint: "Do not sell" },
  { value: "PRICEY", label: "Pricey", hint: "Most likely not going to sell" },
  { value: "SHOPPING", label: "Shopping", hint: "Small interest in selling" },
  { value: "OFFLOAD", label: "Offload", hint: "Get off my roster ASAP" },
];

/** Dispositions valid for assets on another owner's roster. */
export const OPPONENT_DISPOSITIONS: { value: Extract<AssetDisposition, "SELL_NO" | "SELL_OK">; label: string; hint: string }[] = [
  { value: "SELL_NO", label: "Not Willing", hint: "Won't trade this away" },
  { value: "SELL_OK", label: "Open to Sell", hint: "Willing to move this" },
];

/** Minimal pick shape needed to build a stable disposition key for a draft pick.
 *  Same format as components/tradeHub/finderUtils.ts's finderPickKey — that
 *  function delegates here so the two never drift apart. */
interface PickKeyLike {
  season: string | number;
  round: number;
  roster_id: number;
}
export const pickDispositionKey = (p: PickKeyLike): string =>
  `${p.season}-${p.round}-${p.roster_id}`;

/** Composite key for opponent-side dispositions (SELL_NO/SELL_OK) — scopes a tag to the
 *  specific roster it was set against, so a trade to a new team never inherits the old
 *  team's tag. roster_id (not owner_id): always present, and already in scope at every
 *  call site (OppRostersTab's oppRoster, TradeFinder's oppRoster, finderPipeline's r.oppRosterId). */
export const opponentAssetKey = (assetId: string, oppRosterId: number | string): string =>
  `${assetId}::${oppRosterId}`;

// ============================================================
// Time-boxed Trade Finder suppressions (finder_temp_blocks table).
// See LeagueExpiringBlocks in lib/types.ts for the map shape.
// ============================================================

/** Duration choices offered by the "No Interest" picker (days, approximate for month/quarter/half-year). */
export const NO_INTEREST_DURATIONS: { days: number; label: string }[] = [
  { days: 7, label: "1 Week" },
  { days: 30, label: "1 Month" },
  { days: 90, label: "3 Months" },
  { days: 182, label: "6 Months" },
];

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
