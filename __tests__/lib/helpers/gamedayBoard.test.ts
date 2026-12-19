import { describe, it, expect } from "vitest";
import {
  anyGameStarted, boardGameOf, buildGamedayBoard, buildLeagueBoard, liveGameCount, starterPhase, BOARD_CLOSE_BAND,
} from "@/lib/helpers/gamedayBoard";
import type { GamedayDashboardEntry, GamedayMatchup, GamedayTeamView, SleeperLeague, TeamGameState } from "@/lib/types";
import type { BracketMatch } from "@/lib/helpers/money/payouts";

// Site revamp R15b: the Gameday board's counts and order.

const league = (id: string, name = id): SleeperLeague => ({ league_id: id, name } as SleeperLeague);

/** A team with `left` points still to come spread as `sd`, `done` finished starters and `live` / `upcoming` ones. */
function team(
  rosterId: number, actual: number, left: number,
  o: { sd?: number; done?: number; live?: number; upcoming?: number; name?: string } = {}
): GamedayTeamView {
  const { sd = left > 0 ? 8 : 0, done = 0, live = 0, upcoming = 0 } = o;
  return {
    rosterId, ownerId: `o${rosterId}`, ownerName: o.name ?? `Owner ${rosterId}`,
    actualPoints: actual, remainingProjection: left, projectedFinal: actual + left, remainingStdDev: sd,
    finishedStarters: done, liveStarters: live, upcomingStarters: upcoming, noGameStarters: 0,
    totalStarters: done + live + upcoming, starterRows: [], benchRows: [], taxiRows: [],
    benchRegret: { points: 0, optimalPoints: 0, swaps: [] },
  };
}

const entry = (id: string, my: GamedayTeamView | null, opp: GamedayTeamView | null, error = false): GamedayDashboardEntry =>
  ({ league: league(id), myTeam: my, oppTeam: opp, myRosterId: 1, myRecord: null, error });

describe("boardGameOf", () => {
  it("not started until a starter on either side kicks off", () => {
    const g = boardGameOf(league("a"), team(1, 0, 120, { upcoming: 9 }), team(2, 0, 100, { upcoming: 9 }));
    expect(g.state).toBe("notStarted");
    expect(g.started).toBe(false);
    expect(g.win).toBeGreaterThan(0.5);
  });

  it(`close when the win chance is within ${BOARD_CLOSE_BAND * 100} points of even; winning / losing past it`, () => {
    const close = boardGameOf(league("a"), team(1, 40, 60, { done: 4, upcoming: 5, sd: 20 }), team(2, 45, 57, { done: 4, upcoming: 5, sd: 20 }));
    expect(close.state).toBe("close");
    const ahead = boardGameOf(league("a"), team(1, 90, 40, { done: 6, upcoming: 3 }), team(2, 50, 40, { done: 6, upcoming: 3 }));
    expect(ahead.state).toBe("winning");
    const behind = boardGameOf(league("a"), team(1, 50, 40, { done: 6, upcoming: 3 }), team(2, 90, 40, { done: 6, upcoming: 3 }));
    expect(behind.state).toBe("losing");
  });

  it("final once every starter on both sides is done", () => {
    const won = boardGameOf(league("a"), team(1, 120, 0, { done: 9 }), team(2, 110, 0, { done: 9 }));
    expect(won).toMatchObject({ state: "won", final: true, win: 1 });
    const lost = boardGameOf(league("a"), team(1, 100, 0, { done: 9 }), team(2, 110, 0, { done: 9 }));
    expect(lost.state).toBe("lost");
  });

  it("with no spread to read (projections not loaded), the projected margin decides close", () => {
    const g = boardGameOf(league("a"), team(1, 30, 0, { done: 2, upcoming: 7, sd: 0 }), team(2, 25, 0, { done: 2, upcoming: 7, sd: 0 }));
    expect(g.win).toBeNull();
    expect(g.state).toBe("close");
  });
});

describe("buildGamedayBoard", () => {
  const games = [
    entry("blowout", team(1, 100, 30, { done: 6, upcoming: 3 }), team(2, 40, 30, { done: 6, upcoming: 3 })),
    entry("coinflip", team(1, 50, 50, { done: 4, upcoming: 5, sd: 20 }), team(2, 51, 50, { done: 4, upcoming: 5, sd: 20 })),
    entry("final", team(1, 90, 0, { done: 9 }), team(2, 120, 0, { done: 9 })),
    entry("later", team(1, 0, 110, { upcoming: 9 }), team(2, 0, 100, { upcoming: 9 })),
    entry("bye", null, null),
    entry("broken", null, null, true),
  ];

  it("counts every matchup once, and calls the week for each game's favorite", () => {
    const board = buildGamedayBoard(games);
    expect(board.counts).toEqual({ winning: 1, close: 1, losing: 1, notStarted: 1 });
    // blowout W, coinflip L (a point behind), final L, later W.
    expect(board.projected).toEqual({ wins: 2, losses: 2, ties: 0 });
    expect(board.noMatchup.map((l) => l.league_id)).toEqual(["bye"]);
    expect(board.failed.map((l) => l.league_id)).toEqual(["broken"]);
  });

  it("closest first, finished games last", () => {
    const order = buildGamedayBoard(games).games.map((g) => g.league.league_id);
    expect(order[0]).toBe("coinflip");
    expect(order[order.length - 1]).toBe("final");
    expect(order.indexOf("later")).toBeLessThan(order.indexOf("blowout"));
  });
});

// The user, 12/19: "make sure my winners bracket playoff matches are at the top of gameday during the playoffs. They
// are priority and i want to see those first before any other games".
describe("buildGamedayBoard in the playoffs (12/19)", () => {
  // Sleeper's six-team bracket in its second week (roster id = seed): 1 v 4 and 2 v 3 for the final, 5 v 6 for 5th.
  const round2 = (): BracketMatch[] => [
    { m: 1, r: 1, w: 4, l: 5, t1: 4, t2: 5 },
    { m: 2, r: 1, w: 3, l: 6, t1: 6, t2: 3 },
    { m: 3, r: 2, w: null, l: null, t1: 1, t2: 4, t2_from: { w: 1 } },
    { m: 4, r: 2, w: null, l: null, t1: 2, t2: 3, t2_from: { w: 2 } },
    { m: 5, r: 2, p: 5, w: null, l: null, t1: 5, t2: 6, t1_from: { l: 1 }, t2_from: { l: 2 } },
    { m: 6, r: 3, p: 1, w: null, l: null, t1: null, t2: null, t1_from: { w: 3 }, t2_from: { w: 4 } },
    { m: 7, r: 3, p: 3, w: null, l: null, t1: null, t2: null, t1_from: { l: 3 }, t2_from: { l: 4 } },
  ];
  // The week before: the first round still to play, so the second has only its two bye teams.
  const round1 = (): BracketMatch[] => round2().map((match) =>
    match.r === 1 ? { ...match, w: null, l: null } : match.r === 2 ? { ...match, t1: match.m === 5 ? null : match.t1, t2: null } : match);
  const playoffLeague = (id: string): SleeperLeague =>
    ({ league_id: id, name: id, settings: { playoff_week_start: 15, playoff_round_type: 0 } } as SleeperLeague);
  const as = (id: string, rosterId: number, my: GamedayTeamView | null, opp: GamedayTeamView | null): GamedayDashboardEntry =>
    ({ league: playoffLeague(id), myTeam: my, oppTeam: opp, myRosterId: rosterId, myRecord: null, error: false });
  const blowout = () => [team(1, 100, 30, { done: 6, upcoming: 3 }), team(2, 40, 30, { done: 6, upcoming: 3 })] as const;
  const coinflip = () => [team(1, 50, 50, { done: 4, upcoming: 5, sd: 20 }), team(2, 51, 50, { done: 4, upcoming: 5, sd: 20 })] as const;
  const over = () => [team(1, 90, 0, { done: 9 }), team(2, 120, 0, { done: 9 })] as const;

  const entries = [
    as("consolation-coinflip", 9, ...coinflip()),   // outside the winners bracket: the closest game of the week
    as("fifth-place", 5, ...coinflip()),            // a winners-bracket placement game
    as("semifinal-blowout", 1, ...blowout()),       // on the road to the title, one-sided
    as("semifinal-over", 2, ...over()),             // on the road to the title, finished
    as("regular-season", 3, ...blowout()),          // no bracket in hand
    as("no-game", 9, null, null),
  ];
  const winnersBrackets = {
    "consolation-coinflip": round2(), "fifth-place": round2(), "semifinal-blowout": round2(), "semifinal-over": round2(),
    "no-game": round2(),
  };

  it("puts the winners-bracket games first, the road to the title ahead of a placement game, whatever the scores", () => {
    const board = buildGamedayBoard(entries, { week: 16, winnersBrackets });
    expect(board.games.map((g) => g.league.league_id)).toEqual([
      "semifinal-blowout", "semifinal-over", "fifth-place", "consolation-coinflip", "regular-season",
    ]);
    expect(board.playoffGames).toBe(3);
    expect(board.games.map((g) => g.playoff?.label ?? null)).toEqual(["Semifinal", "Semifinal", "5th place game", null, null]);
    // The counts and the projected week read every game, as before.
    expect(board.counts).toEqual({ winning: 2, close: 2, losing: 1, notStarted: 0 });
  });

  it("names a playoff bye apart from a league with no matchup", () => {
    const week15 = buildGamedayBoard(
      [as("bye", 1, null, null), as("missed", 9, null, null), as("quarterfinal", 4, ...blowout())],
      { week: 15, winnersBrackets: { bye: round1(), missed: round1(), quarterfinal: round1() } },
    );
    expect(week15.byes.map((l) => l.league_id)).toEqual(["bye"]);
    expect(week15.noMatchup.map((l) => l.league_id)).toEqual(["missed"]);
    expect(week15.games[0].playoff).toEqual({ title: true, label: "Quarterfinal" });
  });

  it("orders every game as always with no brackets, before the playoffs, or after them", () => {
    const plain = buildGamedayBoard(entries).games.map((g) => g.league.league_id);
    expect(plain[plain.length - 1]).toBe("semifinal-over");
    expect(buildGamedayBoard(entries).playoffGames).toBe(0);
    for (const week of [14, 18]) {
      const board = buildGamedayBoard(entries, { week, winnersBrackets });
      expect(board.playoffGames).toBe(0);
      expect(board.byes).toEqual([]);
      expect(board.games.map((g) => g.league.league_id)).toEqual(plain);
    }
  });
});

describe("schedule reads", () => {
  const sched: Record<string, TeamGameState> = {
    KC: { kickoffAt: 1, state: "Live" }, BUF: { kickoffAt: 1, state: "Live" },
    SF: { kickoffAt: 2, state: "Upcoming" }, LAR: { kickoffAt: 2, state: "Upcoming" },
  };
  it("counts live games, not teams", () => {
    expect(liveGameCount(sched)).toBe(1);
    expect(anyGameStarted(sched)).toBe(true);
    expect(anyGameStarted({ SF: { kickoffAt: 2, state: "Upcoming" } })).toBe(false);
  });

  it("starter phase: Final, live readout, Bye, else the kickoff with its day", () => {
    expect(starterPhase({ gameState: "Final", gameDetail: "", kickoffAt: 1 })).toBe("Final");
    expect(starterPhase({ gameState: "Live", gameDetail: "Q3 4:12 · SF 17-10", kickoffAt: 1 })).toBe("Q3 4:12 · SF 17-10");
    expect(starterPhase({ gameState: "No game", gameDetail: "", kickoffAt: null })).toBe("Bye");
    expect(starterPhase({ gameState: "Upcoming", gameDetail: "", kickoffAt: null })).toBe("Upcoming");
    expect(starterPhase({ gameState: "Upcoming", gameDetail: "", kickoffAt: Date.UTC(2026, 11, 6, 21, 25) })).toMatch(/Sun/);
  });
});

describe("buildLeagueBoard (F3: the League tab)", () => {
  const lg = league("L", "The League");
  const m = (matchupId: number, a: GamedayTeamView, b: GamedayTeamView): GamedayMatchup => ({ matchupId, teams: [a, b], sortKickoff: 0 });
  const matchups = [
    m(1, team(4, 100, 30, { done: 6, upcoming: 3 }), team(3, 40, 30, { done: 6, upcoming: 3 })), // under way, one-sided
    m(2, team(5, 90, 0, { done: 9, name: "Ann" }), team(6, 120, 0, { done: 9, name: "Bo" })), // final
    m(3, team(7, 0, 110, { upcoming: 9 }), team(8, 0, 100, { upcoming: 9 })), // not started
    m(4, team(9, 50, 50, { done: 4, upcoming: 5, sd: 20 }), team(10, 51, 50, { done: 4, upcoming: 5, sd: 20 })), // coin flip
    m(5, team(2, 0, 100, { upcoming: 9, name: "Them" }), team(1, 0, 95, { upcoming: 9, name: "Me" })), // mine, not started
  ];

  it("puts the user's game first with the user on top, then games under way (closest first), not started, finals", () => {
    const board = buildLeagueBoard(lg, matchups, 1);
    expect(board.games.map((g) => g.matchupId)).toEqual([5, 4, 1, 3, 2]);
    const mine = board.games[0];
    expect(mine.mine).toBe(true);
    expect(mine.a.rosterId).toBe(1);
    expect(mine.myState).toBe("notStarted");
    expect(board.games[1].mine).toBe(false);
    expect(board.games[1].myState).toBeNull();
  });

  it("keeps each row's two teams in roster order whatever the score, so live scores never swap the lines", () => {
    const board = buildLeagueBoard(lg, matchups, 1);
    const oneSided = board.games.find((g) => g.matchupId === 1)!;
    expect([oneSided.a.rosterId, oneSided.b.rosterId]).toEqual([3, 4]);
    expect(oneSided.winA).toBeLessThan(0.5);
  });

  it("buckets every game once (Close is a game under way near even), and finds the high score", () => {
    const board = buildLeagueBoard(lg, matchups, 1);
    expect(board.counts).toEqual({ live: 1, close: 1, final: 1, notStarted: 2 });
    expect(board.high).toEqual({ ownerName: "Bo", points: 120, mine: false });
  });

  it("no user roster: no pinned game; no points yet: no high score; a one-team matchup is left out", () => {
    const board = buildLeagueBoard(lg, [matchups[2], { matchupId: 9, teams: [team(11, 0, 90, { upcoming: 9 })], sortKickoff: 0 }], null);
    expect(board.games.map((g) => g.matchupId)).toEqual([3]);
    expect(board.games[0].mine).toBe(false);
    expect(board.high).toBeNull();
  });
});
