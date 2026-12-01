import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/supabaseclient", () => ({ supabase: {} }));

import { ownerTradesFromRows, ownerAskKey, parseOwnerAskKey, overviewLeagues, ownerTradesSince } from "../../hooks/useOwnerBook";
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

describe("ownerTradesSince", () => {
  it("reaches back to the season's start or the 180-day read, whichever is earlier", () => {
    const now = Date.UTC(2026, 11, 1);
    expect(ownerTradesSince(now)).toBe(Date.UTC(2026, 1, 15));
    const march = Date.UTC(2026, 2, 1);
    expect(ownerTradesSince(march)).toBeLessThan(Date.UTC(2025, 8, 1));
  });
});
