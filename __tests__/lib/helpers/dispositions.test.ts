import { describe, it, expect } from "vitest";
import {
  pickDispositionKey,
  TRADE_DISCARD_DAYS,
  addDays,
  isBlockActive,
  activeDirectionLane,
  DIRECTION_LANE_DAYS,
} from "@/lib/helpers/dispositions";

describe("activeDirectionLane (the user's own call on a league's direction)", () => {
  it("returns the lane while it holds", () => {
    const until = addDays(DIRECTION_LANE_DAYS);
    expect(activeDirectionLane({ sell: until })).toEqual({ lane: "sell", until });
  });
  it("null when nothing is set, the call has run out, or the key isn't a lane", () => {
    expect(activeDirectionLane(undefined)).toBeNull();
    expect(activeDirectionLane({})).toBeNull();
    expect(activeDirectionLane({ push: new Date(Date.now() - 1000).toISOString() })).toBeNull();
    expect(activeDirectionLane({ tank: addDays(5) })).toBeNull();
  });
  it("with two saved, the one that holds longest wins", () => {
    const later = addDays(20);
    expect(activeDirectionLane({ push: addDays(3), build: later })).toEqual({ lane: "build", until: later });
  });
});

describe("pickDispositionKey", () => {
  it("is season-round-original roster, the key the Calculator and the offer log use", () => {
    expect(pickDispositionKey({ season: "2027", round: 1, roster_id: 4 })).toBe("2027-1-4");
  });
});

describe("addDays / isBlockActive (finder_temp_blocks expiry)", () => {
  it("addDays produces a future ISO timestamp isBlockActive treats as active", () => {
    const expiresAt = addDays(7);
    expect(Date.parse(expiresAt)).toBeGreaterThan(Date.now());
    expect(isBlockActive(expiresAt)).toBe(true);
  });

  it("isBlockActive is false for a past timestamp", () => {
    const past = new Date(Date.now() - 1000).toISOString();
    expect(isBlockActive(past)).toBe(false);
  });

  it("isBlockActive is false for undefined (no block set)", () => {
    expect(isBlockActive(undefined)).toBe(false);
  });

  it("TRADE_DISCARD_DAYS is the fixed 2-week window", () => {
    expect(TRADE_DISCARD_DAYS).toBe(14);
  });
});
