// The league's free agents are the ones its own values rate highest (league values alignment V2, 2026-12-07): until
// then the names were chosen on the market's value and only the order was the league's.

import { describe, it, expect } from "vitest";
import { topFreeAgents } from "@/lib/helpers/freeAgents";

const players = {
  a: { player_id: "a", value: 900 }, b: { player_id: "b", value: 800 }, c: { player_id: "c", value: 700 },
  te: { player_id: "te", value: 600 }, held: { player_id: "held", value: 9000 }, none: { player_id: "none" },
};
const rosters = [{ players: ["held"] }, { players: null }];

describe("topFreeAgents", () => {
  it("leaves out rostered players and orders the rest by the league's values", () => {
    const out = topFreeAgents(rosters, players, { a: 900, b: 800, c: 700, te: 1200 });
    expect(out.map((p) => p.player_id)).toEqual(["te", "a", "b", "c", "none"]);
  });
  it("chooses the names on the league's values, not the market's", () => {
    // On the market's value the tight end is fourth and misses a list of three; this league rates him first.
    expect(topFreeAgents(rosters, players, {}, 3).map((p) => p.player_id)).toEqual(["a", "b", "c"]);
    expect(topFreeAgents(rosters, players, { a: 900, b: 800, c: 700, te: 1200 }, 3).map((p) => p.player_id)).toEqual(["te", "a", "b"]);
  });
  it("a player the league doesn't price reads the value on the player map", () => {
    expect(topFreeAgents(rosters, players, { te: 850 }, 2).map((p) => p.player_id)).toEqual(["a", "te"]);
  });
  it("no rosters read, no list", () => {
    expect(topFreeAgents([], players, {})).toEqual([]);
    expect(topFreeAgents(rosters, null, {})).toEqual([]);
  });
});
