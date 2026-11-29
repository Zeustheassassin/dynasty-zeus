// Prediction model stage 2 (2026-11-29): PFF NFL per-game report rows and read timing.

import { describe, it, expect } from "vitest";
import {
  facetRows, isFinalPffRead, matchPffGame, PFF_FRANCHISE_TEAM, PFF_GAME_REPORT_NAMES, pffGamesDue, slimPffRow,
} from "@/lib/pff/nflGameRows";

const H = 3_600_000;

describe("slimPffRow", () => {
  it("keeps counts, grades and averages; drops rates, ratios, identity fields, zeros and nulls", () => {
    const row = slimPffRow({
      player_id: 101106, franchise_id: 23, player: "Tre Tucker", position: "RWR", status: "S", jersey_number: "11",
      routes: 40, targets: 8, wide_snaps: 34, slot_snaps: 6, inline_snaps: 0, avg_depth_of_target: 12.345678, grades_pass_route: 51.6,
      yprr: 1.25, slot_rate: 15, caught_percent: 25, drop_rate: null, yards_per_reception: 25, yards_after_catch_per_reception: 2,
      man_yprr: 2, zone_targets_percent: 50, yco_attempt: 3.1, longest: 22,
    });
    expect(row).toEqual({
      playerId: 101106, franchiseId: 23, team: "LV", name: "Tre Tucker", position: "RWR",
      stats: { routes: 40, targets: 8, wide_snaps: 34, slot_snaps: 6, avg_depth_of_target: 12.346, grades_pass_route: 51.6, longest: 22 },
    });
    expect(slimPffRow({ player: "No id" })).toBeNull();
  });

  it("facetRows reads the one array in a response", () => {
    expect(facetRows({ coverage_summary: [{ player_id: 1 }, null] })).toEqual([{ player_id: 1 }]);
    expect(facetRows(null)).toEqual([]);
  });

  it("the franchise map covers 32 distinct teams; nine reports", () => {
    expect(new Set(Object.values(PFF_FRANCHISE_TEAM)).size).toBe(32);
    expect(PFF_FRANCHISE_TEAM[26]).toBe("LAR");
    expect(PFF_GAME_REPORT_NAMES).toHaveLength(9);
  });
});

describe("matchPffGame", () => {
  const games = [
    { gameId: "2026_11_LV_DEN", season: 2026, week: 11, awayTeam: "LV", homeTeam: "DEN", pffGameId: null },
    { gameId: "2026_05_X_Y", season: 2026, week: 5, awayTeam: "KC", homeTeam: "BUF", pffGameId: 30500 },
  ];
  it("by nflverse's pff id, else by season, week and teams", () => {
    expect(matchPffGame({ id: 30500 }, 2026, 5, games)?.gameId).toBe("2026_05_X_Y");
    expect(matchPffGame({ id: 30766, away_franchise_id: 23, home_franchise_id: 10 }, 2026, 11, games)?.gameId).toBe("2026_11_LV_DEN");
    expect(matchPffGame({ id: 1, away_franchise_id: 10, home_franchise_id: 23 }, 2026, 11, games)).toBeNull();
  });
});

describe("pffGamesDue", () => {
  const now = Date.parse("2026-11-29T12:00:00Z");
  const g = (pffGameId: number, hoursAgo: number, fetchedHoursAgo: number | null, final = false, week = 11) => ({
    pffGameId, season: 2026, week, kickoffAt: now - hoursAgo * H, fetchedAt: fetchedHoursAgo == null ? null : now - fetchedHoursAgo * H, final,
  });
  it("first read 36 h after kickoff, the final read 5 days after, newest week first", () => {
    const due = pffGamesDue([
      g(1, 10, null),            // in progress / too soon
      g(2, 40, null, false, 12), // first read
      g(3, 100, 60),             // read early, not 5 days yet
      g(4, 130, 90),             // read early, 5 days now
      g(5, 200, 10, true),       // final
    ], now);
    expect(due.map((x) => x.pffGameId)).toEqual([2, 4]);
    expect(isFinalPffRead(now - 121 * H, now)).toBe(true);
    expect(isFinalPffRead(now - 100 * H, now)).toBe(false);
  });
});
