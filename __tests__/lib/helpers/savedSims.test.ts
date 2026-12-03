import { describe, it, expect } from "vitest";
import { savedSimsByLeague, mergeSavedSims, committedFromSaved, leagueRunAt } from "@/lib/helpers/savedSims";
import type { CachedSimRow, CommittedSimsByLeague } from "@/lib/types";

const row = (league: string, roster: number, playoff: number, at: string): CachedSimRow => ({
  league_id: league, roster_id: roster, playoff_odds: playoff, title_odds: playoff / 4, expected_wins: 7, avg_finish: 4,
  finish_range: "2-6", one_oh_one_odds: 1, computed_at: at,
});

describe("saved odds in the browser (R6)", () => {
  const older = "2026-12-01T10:00:00Z";
  const newer = "2026-12-02T10:00:00Z";

  it("groups by league and roster; a league's run time is its newest row", () => {
    const by = savedSimsByLeague([row("L1", 1, 40, older), row("L1", 2, 60, newer), row("L2", 1, 10, older)]);
    expect(Object.keys(by)).toEqual(["L1", "L2"]);
    expect(leagueRunAt(by.L1)).toBe(Date.parse(newer));
  });

  it("merge: the newer run wins whole per league, and nothing changes returns the same object", () => {
    const prev = savedSimsByLeague([row("L1", 1, 40, newer), row("L2", 1, 10, older)]);
    const saved = savedSimsByLeague([row("L1", 1, 99, older), row("L2", 1, 30, newer), row("L3", 1, 5, newer)]);
    const next = mergeSavedSims(prev, saved);
    expect(next.L1[1].playoff_odds).toBe(40);
    expect(next.L2[1].playoff_odds).toBe(30);
    expect(next.L3[1].playoff_odds).toBe(5);
    expect(mergeSavedSims(next, saved)).toBe(next);
  });

  it("committed: a run saved elsewhere replaces this device's older (or pre-R6, untimed) copy", () => {
    const prev: CommittedSimsByLeague = {
      L1: { 1: { rosterId: 1, wins: 9, losses: 3, ties: 0, pointsFor: 1500, playoffOdds: 12 } },
      L2: { 1: { rosterId: 1, wins: 2, losses: 10, ties: 0, pointsFor: 900, playoffOdds: 3, savedAt: Date.parse(newer) + 1 } },
    };
    const saved = savedSimsByLeague([row("L1", 1, 88, newer), row("L2", 1, 50, newer)]);
    const next = committedFromSaved(prev, saved);
    expect(next.L1[1]).toMatchObject({ playoffOdds: 88, wins: 9, oneOhOneOdds: 1, savedAt: Date.parse(newer) });
    // This device's own Save is newer: kept.
    expect(next.L2[1].playoffOdds).toBe(3);
    expect(committedFromSaved(next, saved)).toBe(next);
  });
});
