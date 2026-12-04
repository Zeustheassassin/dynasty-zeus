import { describe, it, expect } from "vitest";
import { buildInjuryReport, buildOwnedPlayers, type AllLeagueDataEntry } from "@/lib/helpers/ownedPlayers";
import type { SleeperLeagueSettings, SleeperPlayer, SleeperRoster, TeamGameState } from "@/lib/types";

// Both calculations moved out of useAppState whole (follow-up F8, 2026-12-04). These pin what they returned there.

const player = (id: string, over: Partial<SleeperPlayer> = {}) =>
  ({ player_id: id, full_name: `Player ${id}`, position: "WR", team: "KC", value: 1000, ...over } as SleeperPlayer);
const players: Record<string, SleeperPlayer> = {
  a: player("a", { value: 9000 }),
  b: player("b", { value: 3000, injury_status: "Out" }),
  c: player("c", { value: 5000, injury_status: "Questionable" }),
  d: player("d", { value: 100, injury_status: "IR", team: "BUF" }),
  k: player("k", { position: "K", injury_status: "Out" }),
  ghost: { player_id: "ghost" } as SleeperPlayer,
};
const league = (leagueId: string, leagueName: string, roster: Partial<SleeperRoster>, settings: Partial<SleeperLeagueSettings> = {}): AllLeagueDataEntry =>
  ({ leagueId, leagueName, roster: roster as SleeperRoster, settings: settings as SleeperLeagueSettings });
const game = (state: TeamGameState["state"]): TeamGameState => ({ kickoffAt: 0, state });

describe("buildOwnedPlayers", () => {
  it("counts a player once per league, keeps same-named leagues apart, and sorts by value", () => {
    const owned = buildOwnedPlayers([
      league("1", "Dynasty", { players: ["b", "a", "ghost"] }),
      league("2", "Dynasty", { players: ["a"] }),
      { leagueId: "3", leagueName: "No roster", roster: null },
    ], players);
    expect(owned.map((o) => o.player_id)).toEqual(["a", "b"]);
    expect(owned[0].shareCount).toBe(2);
    expect(owned[0].leagues).toEqual([{ id: "1", name: "Dynasty" }, { id: "2", name: "Dynasty" }]);
  });
});

describe("buildInjuryReport", () => {
  const data = [
    league("1", "One", { players: ["a", "b", "c", "d", "k"], starters: ["a", "c", "0"], reserve: ["d"], taxi: [] }, { reserve_slots: 2, reserve_allow_out: 1 }),
    league("2", "Two", { players: ["b"], starters: ["b"], reserve: [] }, { reserve_slots: 0, reserve_allow_out: 1 }),
  ];
  const report = (schedule: Record<string, TeamGameState> = {}) =>
    buildInjuryReport(data, buildOwnedPlayers(data, players), players, schedule);

  it("lists skill players only, worst status first", () => {
    expect(report().map((r) => r.playerId)).toEqual(["d", "b", "c", "a"]);
  });

  it("tells where each player starts and where he sits on IR", () => {
    const byId = Object.fromEntries(report().map((r) => [r.playerId, r]));
    expect(byId.c.startingLeagues).toEqual([{ id: "1", name: "One" }]);
    expect(byId.b.startingLeagues).toEqual([{ id: "2", name: "Two" }]);
    expect(byId.d.irLeagues).toEqual([{ id: "1", name: "One" }]);
  });

  it("counts a league as IR-eligible only where the status is allowed, a spot is open and his game hasn't started", () => {
    // b is Out: league One allows it and has a spot open; league Two has no IR spots.
    expect(report().find((r) => r.playerId === "b")?.irEligibleLeagues).toEqual([{ id: "1", name: "One" }]);
    // Once his game kicks off Sleeper locks him until the week turns over.
    expect(report({ KC: game("Live") }).find((r) => r.playerId === "b")?.irEligibleLeagues).toEqual([]);
    // A player already on IR stays counted whatever his game's state.
    expect(report({ BUF: game("Final") }).find((r) => r.playerId === "d")?.irEligibleLeagues).toEqual([{ id: "1", name: "One" }]);
  });
});
