import { describe, it, expect } from "vitest";
import { accountLineupHoles, type HolesFetch, type LineupHolesWeek } from "@/lib/server/lineupHoles";
import type { SleeperPlayer, TeamGameState } from "@/lib/types";

// The server's read of every league's holes (stage W9 of the 2026-12-12 competitor sweep), on a fake Sleeper: the
// app's own Lineup Coach run, the user's team found as the app finds it, the leagues left out.

const NOW = Date.parse("2026-12-13T15:00:00Z"); // Sunday 10 am Eastern
const LATER = Date.parse("2026-12-13T18:00:00Z"); // the 1 pm games
const EARLIER = Date.parse("2026-12-13T14:30:00Z"); // a London game, under way

const mk = (id: string, position: string, team: string, injury: string | null = null): SleeperPlayer =>
  ({ player_id: id, full_name: `Player ${id}`, position, team, injury_status: injury, status: "Active" } as SleeperPlayer);

const players: Record<string, SleeperPlayer> = {
  qb: mk("qb", "QB", "KC"),
  rbOut: mk("rbOut", "RB", "CLE", "Out"),
  rbUp: mk("rbUp", "RB", "KC"),
  wr1: mk("wr1", "WR", "KC"),
  wrBye: mk("wrBye", "WR", "ARI"),
  teLive: mk("teLive", "TE", "LON", "Out"),
};
const game = (kickoffAt: number, state: TeamGameState["state"] = "Upcoming") => ({ kickoffAt, state } as TeamGameState);
const week: LineupHolesWeek = {
  season: "2026", week: 14, players, sleeperPlayers: players, injuries: [], injuriesFresh: true,
  // ARI is on bye: missing from a complete scoreboard (the rest of the slate fills it out, as ESPN's does).
  scheduleByTeam: {
    KC: game(LATER), CLE: game(LATER), LON: game(EARLIER, "Live"),
    ...Object.fromEntries(["BUF", "MIA", "NYJ", "NE", "BAL", "PIT", "CIN", "HOU", "IND", "JAX"].map((t) => [t, game(LATER)])),
  },
};

const ME = "111";
const league = (id: string, name: string, status = "in_season") =>
  ({ league_id: id, name, status, roster_positions: ["QB", "RB", "RB", "WR", "WR", "TE", "BN"] });
const roster = (rid: number, owner: string, starters: string[], ids: string[], taxi: string[] = []) =>
  ({ roster_id: rid, owner_id: owner, starters, players: ids, taxi });

function fakeSleeper(routes: Record<string, unknown>): { fetch: HolesFetch; urls: string[] } {
  const urls: string[] = [];
  const fetch: HolesFetch = async <T,>(url: string) => {
    urls.push(url);
    const key = Object.keys(routes).find((k) => url.endsWith(k));
    return (key ? routes[key] : null) as T | null;
  };
  return { fetch, urls };
}

describe("accountLineupHoles", () => {
  const myRoster = roster(1, ME, ["qb", "rbOut", "rbUp", "wr1", "wrBye", "teLive"], ["qb", "rbOut", "rbUp", "wr1", "wrBye", "teLive"]);
  const routes = {
    [`/user/${ME}/leagues/nfl/2026`]: [league("A", "Alpha"), league("B", "Bravo"), league("C", "Charlie"), league("D", "Done", "complete")],
    "/league/A/rosters": [roster(2, "999", [], []), myRoster],
    "/league/A/matchups/14": [{ roster_id: 1, matchup_id: 3 }, { roster_id: 2, matchup_id: 3 }],
    "/league/B/rosters": [myRoster],
    "/league/B/matchups/14": [{ roster_id: 1, matchup_id: null }],
    // Charlie: his team is a co-owned one, which the app doesn't read as his.
    "/league/C/rosters": [{ ...roster(1, "999", [], []), co_owners: [ME] }],
    "/league/C/matchups/14": [],
  };

  it("reads each in-season league where he owns a team through the Lineup Coach, and leaves out the others", async () => {
    const { fetch, urls } = fakeSleeper(routes);
    const out = await accountLineupHoles({ sleeper: fetch, week, sleeperUserId: ME, overrides: {}, tanking: new Set(), scoreFn: () => 0, now: NOW });
    expect(out.listFailed).toBe(false);
    expect(out.leagues.map((l) => l.leagueId)).toEqual(["A", "B"]);
    expect(urls.some((u) => u.includes("/league/D/"))).toBe(false);

    const alpha = out.leagues.find((l) => l.leagueId === "A")!;
    // RB: the Out back has no healthy RB behind him; WR: the bye receiver has no one; TE: his game is under way
    // (past fixing), so it isn't a hole.
    expect(alpha.emptySlots).toEqual([
      { slot: "RB", playerId: "rbOut", reason: "out" },
      { slot: "WR", playerId: "wrBye", reason: "bye" },
    ]);
    expect(alpha.skip).toBeNull();
    expect(alpha.refs).toEqual(["A:2026:14:RB:rbOut:0", "A:2026:14:WR:wrBye:0"]);
    expect(alpha.push?.title).toBe("2 lineup holes · Alpha");

    // Bravo: no game this week (out of the playoffs): read, but left out.
    expect(out.leagues.find((l) => l.leagueId === "B")!.skip).toBe("no game");
  });

  it("leaves out a league the To-Do reads as tanking", async () => {
    const { fetch } = fakeSleeper(routes);
    const out = await accountLineupHoles({ sleeper: fetch, week, sleeperUserId: ME, overrides: {}, tanking: new Set(["A"]), scoreFn: () => 0, now: NOW });
    expect(out.leagues.find((l) => l.leagueId === "A")!.skip).toBe("tanking");
  });

  it("follows his own Out call: a healthy starter he marked out with no one behind him is a hole", async () => {
    const { fetch } = fakeSleeper(routes);
    const out = await accountLineupHoles({ sleeper: fetch, week, sleeperUserId: ME, overrides: { qb: "OUT" }, tanking: new Set(), scoreFn: () => 0, now: NOW });
    expect(out.leagues.find((l) => l.leagueId === "A")!.emptySlots).toContainEqual({ slot: "QB", playerId: "qb", reason: "out" });
  });

  it("counts a league whose rosters can't be read, and says when the list itself failed", async () => {
    const { fetch } = fakeSleeper({ ...routes, "/league/A/rosters": null });
    const out = await accountLineupHoles({ sleeper: fetch, week, sleeperUserId: ME, overrides: {}, tanking: new Set(), scoreFn: () => 0, now: NOW });
    expect(out.unread).toBe(1);
    const none = await accountLineupHoles({ sleeper: fakeSleeper({}).fetch, week, sleeperUserId: ME, overrides: {}, tanking: new Set(), scoreFn: () => 0, now: NOW });
    expect(none.listFailed).toBe(true);
  });
});
