import { describe, it, expect } from "vitest";
import type { SleeperPlayer } from "@/lib/types";
import {
  computePosTotals,
  computeLeagueRank,
} from "@/components/tradeHub/calculatorUtils";

const sp = (position: string) => ({ position }) as unknown as SleeperPlayer;

// ── computePosTotals ─────────────────────────────────────────────────

describe("computePosTotals", () => {
  const players: Record<string, SleeperPlayer> = {
    qb1: sp("QB"),
    rb1: sp("RB"),
    rb2: sp("RB"),
    wr1: sp("WR"),
    k1:  sp("K"),
  };
  const val = (id: string) => ({ qb1: 3000, rb1: 1500, rb2: 1000, wr1: 2000, k1: 500 }[id] ?? 0);

  it("returns all-zero record for empty playerIds", () => {
    expect(computePosTotals([], players, val)).toEqual({ QB: 0, RB: 0, WR: 0, TE: 0 });
  });

  it("sums values by position and ignores non-skill positions", () => {
    const result = computePosTotals(["qb1", "rb1", "rb2", "wr1", "k1"], players, val);
    expect(result.QB).toBe(3000);
    expect(result.RB).toBe(2500); // 1500 + 1000
    expect(result.WR).toBe(2000);
    expect(result.TE).toBe(0);
    expect(result["K"]).toBeUndefined(); // not tracked
  });

  it("ignores player IDs not found in the players map", () => {
    const result = computePosTotals(["unknown1"], players, val);
    expect(Object.values(result).every((v) => v === 0)).toBe(true);
  });
});

// ── computeLeagueRank ────────────────────────────────────────────────

describe("computeLeagueRank", () => {
  const teams = [
    { QB: 3000, RB: 2000 },
    { QB: 2500, RB: 1500 },
    { QB: 2000, RB: 1000 },
  ];

  it("returns 1 for the highest QB total", () => {
    expect(computeLeagueRank(teams, "QB", 3000, 3)).toBe(1);
  });

  it("returns 2 for the second-highest QB total", () => {
    expect(computeLeagueRank(teams, "QB", 2500, 3)).toBe(2);
  });

  it("returns 3 for the lowest QB total", () => {
    expect(computeLeagueRank(teams, "QB", 2000, 3)).toBe(3);
  });

  it("clamps to rosterCount when total is below all teams", () => {
    expect(computeLeagueRank(teams, "QB", 100, 3)).toBe(3);
  });

  it("returns 1 for empty allTeamsPos (no competitors)", () => {
    expect(computeLeagueRank([], "QB", 500, 1)).toBe(1);
  });

  it("handles a position not present in any team (defaults to 0)", () => {
    // All teams have TE=0; total=0 → ties with everyone → rank=1 (0 >= 0 immediately)
    expect(computeLeagueRank(teams, "TE", 0, 3)).toBe(1);
  });

  it("uses the specified position key correctly", () => {
    expect(computeLeagueRank(teams, "RB", 2000, 3)).toBe(1);
    expect(computeLeagueRank(teams, "RB", 1000, 3)).toBe(3);
  });
});
