// ============================================================
// The team each pick of a draft started with, for the draft cache (D8d of the
// 2026-12-13 depth chart picks plan) — SERVER-ONLY. Reads the final order from
// the nflverse schedule of the season before the draft (D8b's
// lib/nflDraftOrder.ts) and the owners from Wikipedia's draft page (cached a
// day, lib/server/nflDraftPicks.ts); lib/draftPickOriginals.ts matches them.
// The schedule is read once per call of the returned function, which the draft
// loader makes only when it writes picks (lib/cfd/draftPicks.ts).
// ============================================================

import type { OriginalsOf } from "../cfd/draftPicks";
import { pickOriginals } from "../draftPickOriginals";
import { draftOrderFrom } from "../nflDraftOrder";
import { gamesFromTable } from "../nflverse/weekly";
import { fetchDraftCapital } from "./nflDraftPicks";
import { loadNflverseTable, NFLVERSE_FILES } from "./nflverse";

const SCHEDULE_COLUMNS = ["game_id", "season", "game_type", "week", "away_team", "home_team", "away_score", "home_score"] as const;

/** Original teams for `year`'s picks; null when the season's games don't give a final order (the Super Bowl unplayed).
 *  A failed Wikipedia read leaves the order alone to tell them (exact slots only). */
export function draftOriginals(year: number, fetchFn: typeof fetch = fetch): OriginalsOf {
  return async (rows) => {
    const games = gamesFromTable(await loadNflverseTable(NFLVERSE_FILES.schedule(), SCHEDULE_COLUMNS, fetchFn), new Set([year - 1]));
    const order = draftOrderFrom(games, year - 1);
    if (!order || order.basis !== "final") return null;
    const capital = await fetchDraftCapital(year, fetchFn).catch(() => null);
    return pickOriginals(rows, order, capital, year);
  };
}
