// @vitest-environment jsdom
// Another owner's roster (league values alignment V2, 2026-12-07): the league's own values, the number the user's
// roster shows for the same player, with each room ranked from the baseline the user's roster is ranked from. Until
// then it read the market's value off the player map: values, the order inside a room, room totals and ranks.
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import type { SleeperPlayer } from "@/lib/types";

// The market (the value on the player map) has the receivers ahead; this league pays tight ends a premium.
const PLAYERS = {
  te1: { player_id: "te1", full_name: "Tate End", position: "TE", age: 26, value: 3000 },
  te2: { player_id: "te2", full_name: "Tom Tight", position: "TE", age: 24, value: 3200 },
  te3: { player_id: "te3", full_name: "Mine Tight", position: "TE", age: 25, value: 5500 },
  wr1: { player_id: "wr1", full_name: "Wes Wideout", position: "WR", age: 25, value: 5000 },
  wr2: { player_id: "wr2", full_name: "Walt Wing", position: "WR", age: 27, value: 4000 },
  wr3: { player_id: "wr3", full_name: "Mine Wide", position: "WR", age: 23, value: 8000 },
  new1: { player_id: "new1", full_name: "New Guy", position: "WR", age: 21, value: 700 },
} as unknown as Record<string, SleeperPlayer>;
const LEAGUE_VALUES: Record<string, number> = { te1: 6100, te2: 2900, te3: 5600, wr1: 4700, wr2: 3800, wr3: 7600 };
const ROSTERS = [
  { roster_id: 1, owner_id: "me", players: ["te3", "wr3"], starters: [], settings: {} },
  { roster_id: 2, owner_id: "o2", players: ["te1", "te2", "wr1", "wr2", "new1"], starters: [], settings: {} },
  { roster_id: 3, owner_id: "o3", players: [], starters: [], settings: {} },
];
const values = vi.hoisted(() => ({ league: {} as Record<string, number> }));

vi.mock("@/lib/PlayersContext", () => ({ usePlayers: () => PLAYERS }));
vi.mock("@/lib/LeagueContext", () => ({
  useLeague: () => ({ selectedLeague: { league_id: "L1", name: "Home League" }, rosters: ROSTERS, users: { o2: "Busy Bob", 2: "Busy Bob" } }),
}));
vi.mock("@/lib/ValuesContext", () => ({ useValues: () => ({ leagueAdjustedFcValues: values.league }) }));
vi.mock("@/components/contracts/ContractSituation", () => ({ ContractChips: () => null }));
vi.mock("@/lib/PlayerCardContext", () => ({ PlayerName: ({ name }: { name: string }) => <span>{name}</span> }));

import OppRostersTab from "@/components/LeagueHub/OppRostersTab";

afterEach(cleanup);

const show = (league: Record<string, number>) => {
  values.league = league;
  render(<OppRostersTab user={null} allPicks={[]} oppRosterOwnerId="o2" setOppRosterOwnerId={() => {}} embedded />);
  const room = (name: string) => screen.getByRole("region", { name });
  const names = (name: string) => within(room(name)).getAllByRole("listitem").map((li) => li.textContent ?? "");
  return { room, names };
};

describe("OppRostersTab", () => {
  it("shows each player's value in this league, and orders a room by it", () => {
    const { room, names } = show(LEAGUE_VALUES);
    const te = names("TE room");
    // On the market's values Tom Tight (3,200) sat above Tate End (3,000).
    expect(te[0]).toContain("Tate End");
    expect(te[0]).toContain("6,100");
    expect(te[1]).toContain("Tom Tight");
    expect(te[1]).toContain("2,900");
    expect(room("TE room").textContent).toContain("Value 9,000");
    expect(room("WR room").textContent).toContain("4,700");
  });

  it("ranks a room against the league on those values", () => {
    const { room } = show(LEAGUE_VALUES);
    // 9,000 of tight ends here against the user's 5,600.
    expect(within(room("TE room")).getByText("#1")).toBeTruthy();
    cleanup();
    // A league that rates the user's tight end far higher drops this room to 2nd.
    const { room: again } = show({ ...LEAGUE_VALUES, te3: 9500 });
    expect(within(again("TE room")).getByText("#2")).toBeTruthy();
    expect(within(again("TE room")).getByTitle("2nd most TE value of 3 teams")).toBeTruthy();
  });

  it("a player the league doesn't price reads the value on the player map", () => {
    const { names, room } = show(LEAGUE_VALUES);
    expect(names("WR room").find((t) => t.includes("New Guy"))).toContain("700");
    expect(room("WR room").textContent).toContain("Value 9,200");
  });

  it("before the league's values are in, it reads the player map's", () => {
    const { names } = show({});
    expect(names("TE room")[0]).toContain("Tom Tight");
  });
});
