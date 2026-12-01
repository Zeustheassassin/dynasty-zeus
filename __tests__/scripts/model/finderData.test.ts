// Tests for the Trade Finder measurement's rebuilds (Finder rework stage 19): a league's rosters and pick
// ownership as they stood on a past date, and the package-value formula.

import { describe, it, expect } from "vitest";
import { LeagueHistory } from "@/scripts/model/finderData";
import type { LeagueFile, Tx } from "@/scripts/model/finderData";
import { packageValue } from "@/scripts/model/finderFeatures";

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 3, 1); // April 1

/** Three teams today; roster 1 holds A (traded for on day 20), R (drafted on day 40) and W (claimed on day 60). */
function league(): LeagueFile {
  return {
    fetchedAt: new Date(T0 + 200 * DAY).toISOString(),
    league: { league_id: "L", name: "Test", season: "2026", total_rosters: 3, roster_positions: ["QB", "RB", "WR", "SUPER_FLEX"], settings: { draft_rounds: 2 } },
    rosters: [
      { roster_id: 1, owner_id: "u1", co_owners: ["u9"], players: ["A", "R", "W"] },
      { roster_id: 2, owner_id: "u2", players: ["B"] },
      { roster_id: 3, owner_id: "u3", players: ["C"] },
    ],
    users: [{ user_id: "u1", display_name: "one" }, { user_id: "u2", display_name: "two" }, { user_id: "u3", display_name: "three" }],
    // Roster 1 owns roster 2's 2027 first today (from the day-20 trade).
    tradedPicks: [{ season: "2027", round: 1, roster_id: 2, owner_id: 1, previous_owner_id: 2 }],
    drafts: [{
      draft_id: "D", season: "2026", status: "complete", type: "linear", start_time: T0 + 40 * DAY, last_picked: T0 + 42 * DAY,
      settings: { rounds: 2, teams: 3 }, slot_to_roster_id: { "1": 3, "2": 2, "3": 1 },
    }],
    draftPicks: {
      D: [
        // Roster 1 made the first pick of the draft with roster 3's slot (it had traded for that pick on day 30).
        { player_id: "R", roster_id: 1, round: 1, draft_slot: 1, pick_no: 1 },
        { player_id: "S", roster_id: 2, round: 1, draft_slot: 2, pick_no: 2 },
      ],
    },
  };
}

const tx = (over: Partial<Tx>): Tx => ({
  transaction_id: "t", type: "trade", leagueId: "L", created: 0, status_updated: 0, adds: null, drops: null, draft_picks: null, roster_ids: [], ...over,
});

const TXS: Tx[] = [
  // Day 20: roster 1 sends B to roster 2 for A and roster 2's 2027 first.
  tx({ transaction_id: "t1", created: T0 + 19 * DAY, status_updated: T0 + 20 * DAY, roster_ids: [1, 2],
    adds: { A: 1, B: 2 }, drops: { A: 2, B: 1 },
    draft_picks: [{ season: "2027", round: 1, roster_id: 2, owner_id: 1, previous_owner_id: 2 }] }),
  // Day 30: roster 1 gets roster 3's 2026 first for nothing but a pick swap on paper.
  tx({ transaction_id: "t2", created: T0 + 30 * DAY, status_updated: T0 + 30 * DAY, roster_ids: [1, 3],
    draft_picks: [{ season: "2026", round: 1, roster_id: 3, owner_id: 1, previous_owner_id: 3 }] }),
  // Day 60: roster 1 claims W and drops X; roster 2 had dropped S (its rookie) on day 50.
  tx({ transaction_id: "t3", type: "free_agent", created: T0 + 50 * DAY, status_updated: T0 + 50 * DAY, roster_ids: [2], drops: { S: 2 } }),
  tx({ transaction_id: "t4", type: "waiver", created: T0 + 59 * DAY, status_updated: T0 + 60 * DAY, roster_ids: [1], adds: { W: 1 }, drops: { X: 1 } }),
];

const sorted = (set: Set<string> | undefined) => [...(set ?? [])].sort();

describe("LeagueHistory.rostersAt", () => {
  it("is today's roster with nothing to undo", () => {
    const lg = new LeagueHistory(league(), TXS);
    expect(sorted(lg.rostersAt(T0 + 100 * DAY).get(1))).toEqual(["A", "R", "W"]);
  });

  it("undoes a waiver claim: the dropped player is back, the claimed one gone", () => {
    const lg = new LeagueHistory(league(), TXS);
    expect(sorted(lg.rostersAt(T0 + 55 * DAY).get(1))).toEqual(["A", "R", "X"]);
    // …and roster 2's dropped rookie is back before his drop.
    expect(sorted(lg.rostersAt(T0 + 45 * DAY).get(2))).toEqual(["B", "S"]);
  });

  it("undoes draft picks before the draft and a trade before it went through", () => {
    const lg = new LeagueHistory(league(), TXS);
    const before = lg.rostersAt(T0 + 10 * DAY);
    expect(sorted(before.get(1))).toEqual(["B", "X"]);
    expect(sorted(before.get(2))).toEqual(["A"]);
    // The trade takes effect when it's accepted (status_updated), not when it was proposed.
    expect(sorted(lg.rostersAt(T0 + 19.5 * DAY).get(1))).toEqual(["B", "X"]);
    expect(lg.mismatches).toBe(0);
  });

  it("counts an undo step that doesn't fit (a hole in the saved transactions)", () => {
    const file = league();
    file.rosters[0].players = ["R", "W"]; // A is gone today, though the saved trade says roster 1 got him
    const lg = new LeagueHistory(file, TXS);
    lg.rostersAt(T0);
    expect(lg.mismatches).toBeGreaterThan(0);
  });
});

describe("LeagueHistory.picksAt", () => {
  const ownerOf = (lg: LeagueHistory, at: number, season: string, round: number, orig: number) =>
    lg.picksAt(at).find((p) => p.season === season && p.round === round && p.roster_id === orig)?.owner_id;

  it("gives a traded future pick back to its owner before the trade", () => {
    const lg = new LeagueHistory(league(), TXS);
    expect(ownerOf(lg, T0 + 100 * DAY, "2027", 1, 2)).toBe(1);
    expect(ownerOf(lg, T0 + 10 * DAY, "2027", 1, 2)).toBe(2);
  });

  it("knows this season's picks by slot before the draft, and drops them once it starts", () => {
    const lg = new LeagueHistory(league(), TXS);
    const day35 = lg.picksAt(T0 + 35 * DAY).find((p) => p.season === "2026" && p.round === 1 && p.roster_id === 3);
    expect(day35?.owner_id).toBe(1);
    expect(day35?.slot).toBe("1.01");
    expect(ownerOf(lg, T0 + 25 * DAY, "2026", 1, 3)).toBe(3);
    expect(lg.picksAt(T0 + 41 * DAY).some((p) => p.season === "2026")).toBe(false);
  });

  it("opens the third year out only after the draft", () => {
    const lg = new LeagueHistory(league(), TXS);
    expect(lg.picksAt(T0 + 10 * DAY).some((p) => p.season === "2029")).toBe(false);
    expect(lg.picksAt(T0 + 100 * DAY).some((p) => p.season === "2029")).toBe(true);
  });
});

describe("LeagueHistory owners", () => {
  it("finds a co-owner's roster", () => {
    const lg = new LeagueHistory(league(), TXS);
    expect(lg.rosterOfUser("u9")).toBe(1);
    expect(lg.rosterOfUser("nobody")).toBeNull();
    expect(lg.isSuperflex).toBe(true);
  });
});

describe("packageValue", () => {
  it("is the plain sum at k = 1 and leans on the best piece as k grows", () => {
    expect(packageValue([3000, 2000], 1)).toBeCloseTo(5000, 6);
    expect(packageValue([3000, 4000], 2)).toBeCloseTo(5000, 6);
    expect(packageValue([5000, 1000], 3)).toBeLessThan(packageValue([5000, 1000], 1.5));
    expect(packageValue([5000], 2)).toBeCloseTo(5000, 6);
    expect(packageValue([], 2)).toBe(0);
  });
});
