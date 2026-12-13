import { describe, it, expect } from "vitest";
import { lineupHolePush, lineupHoleRefs, lineupHoleSkip, lineupHoleText, lineupHoleUrl } from "@/lib/helpers/lineupHolesPush";
import { parseRoute } from "@/lib/siteNav";
import type { LineupStatusEmptySlot } from "@/lib/types";

// The Sunday lineup-holes push (stage W9 of the 2026-12-12 competitor sweep): which leagues are left out, what a
// push says, and the refs push_sent keeps so a hole goes out once.

const names: Record<string, string> = { k: "Travis Kelce", j: "Quinshon Judkins", b: "Bye Guy" };
const name = (id: string) => names[id] ?? id;
const status: Record<string, string> = { k: "Doubtful", j: "Out" };
const statusOf = (id: string) => status[id] ?? "";

describe("lineupHoleSkip", () => {
  it("leaves out a team with no game this week, then a tanking team", () => {
    expect(lineupHoleSkip({ tanking: false, hasGame: true })).toBeNull();
    expect(lineupHoleSkip({ tanking: true, hasGame: true })).toBe("tanking");
    expect(lineupHoleSkip({ tanking: true, hasGame: false })).toBe("no game");
    expect(lineupHoleSkip({ tanking: false, hasGame: false })).toBe("no game");
  });

  it("reads a league whose matchups couldn't be read (unknown is not 'no game')", () => {
    expect(lineupHoleSkip({ tanking: false, hasGame: null })).toBeNull();
  });
});

describe("lineupHoleRefs", () => {
  it("keys each hole as the To-Do does, with the league and week, numbering repeats", () => {
    const empty: LineupStatusEmptySlot[] = [
      { slot: "FLEX", playerId: null, reason: "none" },
      { slot: "FLEX", playerId: null, reason: "none" },
      { slot: "TE", playerId: "k", reason: "out" },
    ];
    expect(lineupHoleRefs("L1", "2026", 14, empty)).toEqual([
      "L1:2026:14:FLEX:none:0",
      "L1:2026:14:FLEX:none:1",
      "L1:2026:14:TE:k:0",
    ]);
  });

  it("gives another week's same hole another ref", () => {
    const empty: LineupStatusEmptySlot[] = [{ slot: "RB", playerId: "j", reason: "out" }];
    expect(lineupHoleRefs("L1", "2026", 14, empty)[0]).not.toBe(lineupHoleRefs("L1", "2026", 15, empty)[0]);
  });
});

describe("lineupHoleText / lineupHolePush", () => {
  it("says each hole in a few words, the tag only when it isn't plain Out", () => {
    expect(lineupHoleText({ slot: "FLEX", playerId: null, reason: "none" }, name, statusOf)).toBe("No one at FLEX");
    expect(lineupHoleText({ slot: "TE", playerId: "b", reason: "bye" }, name, statusOf)).toBe("Bye Guy on bye at TE");
    expect(lineupHoleText({ slot: "RB", playerId: "j", reason: "out" }, name, statusOf)).toBe("Quinshon Judkins out at RB");
    expect(lineupHoleText({ slot: "TE", playerId: "k", reason: "out" }, name, statusOf)).toBe("Travis Kelce out at TE (Doubtful)");
  });

  it("has no push without a hole", () => {
    expect(lineupHolePush({ leagueId: "L1", leagueName: "Easy Company", emptySlots: [], name, statusOf })).toBeNull();
  });

  it("names every hole in one push a league, tagged by league so a second push replaces the first", () => {
    const push = lineupHolePush({
      leagueId: "123", leagueName: "Easy Company", name, statusOf,
      emptySlots: [{ slot: "RB", playerId: "j", reason: "out" }, { slot: "SUPER_FLEX", playerId: null, reason: "none" }],
    })!;
    expect(push.title).toBe("2 lineup holes · Easy Company");
    expect(push.body).toContain("Quinshon Judkins out at RB · No one at ");
    expect(push.body).toContain("add a player in Sleeper");
    expect(push.tag).toBe("lineup-hole-123");
    expect(push.url).toBe(lineupHoleUrl("123"));
  });

  it("opens the league's page with Suggested Starters open, from a new visit too", () => {
    const url = lineupHoleUrl("998877");
    const route = parseRoute(url.slice(1));
    expect(route.hub).toBe("LEAGUES");
    expect(route.league).toBe("998877");
    expect(route.open).toBe("rosters.starters");
    expect(new URLSearchParams(url.slice(2)).get("via")).toBe("alert");
  });
});
