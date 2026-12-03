import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/supabaseclient", () => ({ supabase: {} }));

import {
  ownerTradesFromRows, ownerAddsFromRows, ownerAskKey, parseOwnerAskKey, overviewLeagues, ownerTradesSince,
  ownerNeedKey, parseOwnerNeedKey, tradeBlockKey, parseTradeBlockKey,
} from "../../hooks/useOwnerBook";
import type { LeagueOverviewEntry } from "../../lib/types";

describe("ownerTradesFromRows", () => {
  it("keeps completed trades once each, timed by when they went through", () => {
    const row = { transaction_id: "t1", league_id: "L", created: 100, updated: 500, rosters: [1, 2], adds: { a: 1 }, drops: { a: 2 }, picks: null, creator: "u1", status: "complete" };
    const out = ownerTradesFromRows([row, { ...row }, { ...row, transaction_id: "t2", status: "failed" }, { ...row, transaction_id: "t3", updated: null }]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ leagueId: "L", at: 500, rosters: [1, 2], creator: "u1", picks: [] });
    expect(out[1].at).toBe(100);
  });
});

describe("owner ask keys", () => {
  it("round-trips, including a pick label with spaces", () => {
    const key = ownerAskKey(4, "asked", "2027 Round 1");
    expect(parseOwnerAskKey("L", key, "2027-01-01T00:00:00Z")).toEqual({ leagueId: "L", rosterId: 4, kind: "asked", ref: "2027 Round 1", expires: "2027-01-01T00:00:00Z" });
    expect(parseOwnerAskKey("L", "4|bogus|x", "z")).toBeNull();
    expect(parseOwnerAskKey("L", "x|move|y", "z")).toBeNull();
  });
});

describe("overviewLeagues", () => {
  it("finds the startup draft's end and the owners", () => {
    const entry = {
      league: { league_id: "L", name: "League" },
      rosters: [{ roster_id: 1, owner_id: "o1", co_owners: null, players: ["p1"] }],
      picks: [],
      userMap: { o1: "Owner" },
      drafts: [{ settings: { rounds: 25 }, last_picked: 1000, start_time: 10 }, { settings: { rounds: 4 }, last_picked: 9000, start_time: 8000 }],
    } as unknown as LeagueOverviewEntry;
    const [l] = overviewLeagues({ L: entry });
    expect(l.startupEnd).toBe(1000);
    expect(l.rosters[0]).toEqual({ rosterId: 1, ownerId: "o1", coOwners: null, players: ["p1"] });
    expect(l.names.o1).toBe("Owner");
  });
});

describe("needs and the trade block keys (site revamp R8)", () => {
  it("round-trips a one-tap need, free text and a block entry with the owner's id", () => {
    expect(ownerNeedKey(4, "o9", "WR2")).toBe("4|o9|WR2");
    expect(parseOwnerNeedKey("L1", "4|o9|WR2", "2027-01-01")).toEqual({ leagueId: "L1", rosterId: 4, ownerId: "o9", need: "WR2", text: "", expires: "2027-01-01" });
    const free = ownerNeedKey(4, "o9", null, "wants it done by Sunday");
    expect(parseOwnerNeedKey("L1", free, "x")).toMatchObject({ need: null, text: "wants it done by Sunday" });
    expect(parseOwnerNeedKey("L1", "4|o9|NOT_A_NEED", "x")).toBeNull();
    expect(parseOwnerNeedKey("L1", "4|o9|NOTE|", "x")).toBeNull();
    expect(parseOwnerNeedKey("L1", "x|o9|WR2", "x")).toBeNull();
    const block = tradeBlockKey(4, "o9", "pick:2027-1-4", "a first and change");
    expect(parseTradeBlockKey("L1", block, "x")).toEqual({ leagueId: "L1", rosterId: 4, ownerId: "o9", ref: "pick:2027-1-4", note: "a first and change", expires: "x" });
    expect(parseTradeBlockKey("L1", tradeBlockKey(4, "o9", "1234"), "x")).toMatchObject({ ref: "1234", note: "" });
    expect(parseTradeBlockKey("L1", "4|o9", "x")).toBeNull();
  });
  it("reads the players a waiver move put on a roster (what closes a need)", () => {
    const row = { transaction_id: "w1", league_id: "L1", created: 5, updated: 9, rosters: [2], adds: { p1: 2, p2: 2 }, drops: null, picks: null, creator: null, status: "complete", type: "waiver" };
    expect(ownerAddsFromRows([row])).toEqual([{ leagueId: "L1", at: 9, rosterId: 2, players: ["p1", "p2"] }]);
    expect(ownerAddsFromRows([{ ...row, type: "trade" }, { ...row, status: "failed" }])).toEqual([]);
    expect(ownerTradesFromRows([row])).toEqual([]);
  });
});

describe("ownerTradesSince", () => {
  it("reaches back over the grade's overall window (two years), past the season's start and the 180-day read", () => {
    const now = Date.UTC(2026, 11, 1);
    expect(ownerTradesSince(now)).toBe(now - 730 * 86_400_000);
    expect(ownerTradesSince(now)).toBeLessThan(Date.UTC(2026, 1, 15));
  });
});
