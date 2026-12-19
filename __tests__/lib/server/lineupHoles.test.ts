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

  // 12/19: a league archived in Sleeper is one he has left ("the only way you 'leave the league' is by archiving it").
  it("leaves out a league he archived in Sleeper without reading it", async () => {
    const { fetch, urls } = fakeSleeper(routes);
    const out = await accountLineupHoles({ sleeper: fetch, week, sleeperUserId: ME, overrides: {}, tanking: new Set(), scoreFn: () => 0, archived: new Set(["A"]), now: NOW });
    expect(out.leagues.map((l) => l.leagueId)).toEqual(["B"]);
    expect(urls.some((u) => u.includes("/league/A/"))).toBe(false);
  });

  it("follows his own Out call: a healthy starter he marked out with no one behind him is a hole", async () => {
    const { fetch } = fakeSleeper(routes);
    const out = await accountLineupHoles({ sleeper: fetch, week, sleeperUserId: ME, overrides: { qb: "OUT" }, tanking: new Set(), scoreFn: () => 0, now: NOW });
    expect(out.leagues.find((l) => l.leagueId === "A")!.emptySlots).toContainEqual({ slot: "QB", playerId: "qb", reason: "out" });
  });

  // 12/18: in a league's playoffs (Sleeper's status "post_season") a push only for a week with a game that counts.
  describe("in the playoffs", () => {
    const week15 = { ...week, week: 15 };
    const playoffLeague = (id: string, name: string, previous: string | null = null) =>
      ({ ...league(id, name, "post_season"), previous_league_id: previous, settings: { playoff_week_start: 15, playoff_round_type: 0 } });
    // Six playoff teams: 1 and 2 on a bye, 4 v 5 and 6 v 3 play; 7–12 are in the losers bracket (9 v 10 play, 7 waits).
    const winners = [
      { m: 1, r: 1, t1: 4, t2: 5 }, { m: 2, r: 1, t1: 6, t2: 3 },
      { m: 3, r: 2, t1: 1, t2: null, t2_from: { w: 1 } }, { m: 4, r: 2, t1: 2, t2: null, t2_from: { w: 2 } },
      { m: 5, r: 2, p: 5, t1_from: { l: 1 }, t2_from: { l: 2 } },
      { m: 6, r: 3, p: 1, t1_from: { w: 3 }, t2_from: { w: 4 } }, { m: 7, r: 3, p: 3, t1_from: { l: 3 }, t2_from: { l: 4 } },
    ];
    const losers = [
      { m: 1, r: 1, t1: 9, t2: 10 }, { m: 2, r: 1, t1: 11, t2: 12 },
      { m: 3, r: 2, t1: 7, t2: null, t2_from: { w: 1 } }, { m: 4, r: 2, t1: 8, t2: null, t2_from: { w: 2 } },
      { m: 5, r: 2, p: 5, t1_from: { l: 1 }, t2_from: { l: 2 } },
      { m: 6, r: 3, p: 1, t1_from: { w: 3 }, t2_from: { w: 4 } }, { m: 7, r: 3, p: 3, t1_from: { l: 3 }, t2_from: { l: 4 } },
    ];
    const mine = (rid: number) => ({ ...myRoster, roster_id: rid });
    const playoffRoutes = {
      [`/user/${ME}/leagues/nfl/2026`]: [playoffLeague("P", "Plays"), playoffLeague("Y", "Bye"), playoffLeague("M", "Missed"), playoffLeague("T", "Toilet", "T0"), playoffLeague("U", "Unread")],
      "/league/P/rosters": [mine(4)], "/league/P/winners_bracket": winners,
      "/league/Y/rosters": [mine(1)], "/league/Y/winners_bracket": winners,
      // Missed the playoffs: Sleeper still gives the team a consolation matchup.
      "/league/M/rosters": [mine(9)], "/league/M/winners_bracket": winners, "/league/M/matchups/15": [{ roster_id: 9, matchup_id: 5 }],
      "/league/T/rosters": [mine(9)], "/league/T/winners_bracket": winners, "/league/T/losers_bracket": losers,
      // No bracket read: the matchup decides, as in the regular season.
      "/league/U/rosters": [mine(9)], "/league/U/matchups/15": [{ roster_id: 9, matchup_id: 5 }],
    };
    const run = async (losersBracket?: { losersBracketLeagues: string[] }) => {
      const { fetch, urls } = fakeSleeper(playoffRoutes);
      const out = await accountLineupHoles({ sleeper: fetch, week: week15, sleeperUserId: ME, overrides: {}, tanking: new Set(), scoreFn: () => 0, now: NOW, losersBracket });
      return { skip: Object.fromEntries(out.leagues.map((l) => [l.leagueId, l.skip])), urls };
    };

    it("reads a playoff league, and pushes only where he has a winners-bracket game", async () => {
      const { skip, urls } = await run();
      expect(skip).toEqual({ P: null, Y: "no game", M: "no game", T: "no game", U: null });
      expect(urls.some((u) => u.includes("losers_bracket"))).toBe(false);
    });

    it("pushes for a losers-bracket game where that bracket counts (the switch follows a renewed league)", async () => {
      const { skip, urls } = await run({ losersBracketLeagues: ["T0"] });
      expect(skip).toEqual({ P: null, Y: "no game", M: "no game", T: null, U: null });
      expect(urls.filter((u) => u.includes("losers_bracket"))).toEqual([expect.stringContaining("/league/T/losers_bracket")]);
    });

    it("asks for no bracket in the regular season", async () => {
      const { fetch, urls } = fakeSleeper(routes);
      await accountLineupHoles({ sleeper: fetch, week, sleeperUserId: ME, overrides: {}, tanking: new Set(), scoreFn: () => 0, now: NOW });
      expect(urls.some((u) => u.includes("bracket"))).toBe(false);
    });
  });

  it("counts a league whose rosters can't be read, and says when the list itself failed", async () => {
    const { fetch } = fakeSleeper({ ...routes, "/league/A/rosters": null });
    const out = await accountLineupHoles({ sleeper: fetch, week, sleeperUserId: ME, overrides: {}, tanking: new Set(), scoreFn: () => 0, now: NOW });
    expect(out.unread).toBe(1);
    const none = await accountLineupHoles({ sleeper: fakeSleeper({}).fetch, week, sleeperUserId: ME, overrides: {}, tanking: new Set(), scoreFn: () => 0, now: NOW });
    expect(none.listFailed).toBe(true);
  });
});
