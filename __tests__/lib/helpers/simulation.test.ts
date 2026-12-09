import { describe, it, expect } from "vitest";
import { simulateLeague, buildRostersWithTrade, playoffSimCount, type SimulateLeagueArgs, type PoolPlayer } from "@/lib/helpers/simulation";
import type { BracketMatch } from "@/lib/helpers/money/payouts";
import type { LeagueSimulation, SleeperMatchup, TeamGameState } from "@/lib/types";
import { createSeededRandom, mixSeed } from "@/lib/helpers/math";

// Characterization ("golden") tests for the season simulator, written BEFORE any refactor or
// Web Worker move (audit Batch 1 step 5). The RNG is seeded from league_id + simSalt, so every
// number below is deterministic. If a snapshot changes, the sim's output changed — that is only
// acceptable when the change is deliberate (also invalidates committed sim rows; see the RNG
// NOTE in simulation.ts).

const N_TEAMS = 6;
const POS = ["QB", "QB", "RB", "RB", "RB", "WR", "WR", "WR", "WR", "TE", "TE"];
const TEAMS = ["AAA", "BBB", "CCC", "DDD", "EEE", "FFF", "GGG", "HHH"];

function buildFixture() {
  const players: Record<string, unknown> = {};
  const rosters: unknown[] = [];
  let idx = 0;
  for (let r = 1; r <= N_TEAMS; r++) {
    const ids: string[] = [];
    for (const position of POS) {
      const id = String(100 + idx);
      ids.push(id);
      players[id] = {
        player_id: id,
        full_name: `Player ${id}`,
        position,
        team: TEAMS[idx % TEAMS.length],
        age: 21 + ((idx * 7) % 13),
        years_exp: idx % 9 === 0 ? 0 : 1 + (idx % 6),
        // every 4th player has an explicit bye; the rest exercise the team-bye / hash fallback
        bye_week: idx % 4 === 0 ? 5 + (idx % 9) : undefined,
        injury_status: idx === 3 ? "Questionable" : idx === 12 ? "Out" : idx === 20 ? "Doubtful" : null,
        value: 500 + ((idx * 131) % 4000),
      };
      idx++;
    }
    rosters.push({
      roster_id: r, owner_id: `owner${r}`, players: ids,
      settings: { wins: 0, losses: 0, fpts: 0, ppts: 0 },
    });
  }
  const users: Record<string, string> = {};
  for (let r = 1; r <= N_TEAMS; r++) users[`owner${r}`] = `Team ${String.fromCharCode(64 + r)}`;

  const allIds = Object.keys(players);
  const fc: Record<string, number> = {};
  const redraft: Record<string, number> = {};
  const proj: { sleeperId: string; fpts: number }[] = [];
  allIds.forEach((id, i) => {
    fc[id] = 400 + ((i * 97) % 5000);
    redraft[id] = i % 5 === 0 ? 0 : 200 + ((i * 53) % 1800); // some zero -> falls through to projections/FC
    if (i % 3 !== 0) proj.push({ sleeperId: id, fpts: 3 + ((i * 37) % 17) });
  });
  return { players, rosters, users, fc, redraft, proj };
}

const league = (extra: Record<string, unknown> = {}) => ({
  league_id: "1234567890",
  roster_positions: ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "SUPER_FLEX", "BN", "BN", "BN"],
  settings: { playoff_week_start: 10, playoff_teams: 4, ...extra },
});

function mkArgs(over: Partial<SimulateLeagueArgs> = {}): SimulateLeagueArgs {
  const f = buildFixture();
  return {
    selectedLeague: league() as never,
    rosters: f.rosters as never,
    players: f.players as never,
    nflState: null,
    projectionData: [],
    projectionWeek: 0,
    playerStats: null,
    leagueWeeklyMatchups: {},
    standings: [],
    users: f.users,
    leagueAdjustedFcValues: f.fc,
    leagueAdjustedRedraftValues: f.redraft,
    projectedRookiesByRoster: new Map<number, PoolPlayer[]>(),
    weeklyProjections: null,
    currentWeekGames: null,
    simSalt: 0,
    ...over,
  };
}

/** Compact, stable view of a simulation: everything a consumer reads, rounded. */
function summarize(sim: LeagueSimulation) {
  const r1 = (n: number) => Math.round(n * 10) / 10;
  return {
    meta: {
      currentWeek: sim.currentWeek, mode: sim.simulationMode, regularSeasonWeeks: sim.regularSeasonWeeks,
      playoffTeams: sim.playoffTeams, byeTeams: sim.byeTeams, weeksPlayed: sim.weeksPlayed, simCount: sim.simCount,
    },
    rows: sim.rows.map((x) => ({
      id: x.rosterId, lineup: r1(x.lineupScore), bench: r1(x.benchDepth), power: x.powerScore, sd: r1(x.weeklyStdDev),
      maxPf: x.projectedMaxPf, ew: x.expectedWins, fin: x.avgFinish, proj: x.projectedFinish, range: x.finishRange,
      po: x.playoffOdds, bye: x.byeOdds, title: x.titleOdds, first: x.oneOhOneOdds,
      luck: x.luckScore, apw: x.allPlayWins, opp: x.currentOpponent ?? null,
    })),
    weeks: sim.weeklyMatchups.map((w) => ({
      week: w.week, source: w.source,
      games: w.matchups.map((m) => `${m.aRosterId}v${m.bRosterId}@${Math.round(m.aWinProb * 1000) / 1000}`),
    })),
  };
}

const mkMatchups = (week: number, points: number[]): { week: number; matchups: SleeperMatchup[] } => ({
  week,
  matchups: points.map((p, i) => ({
    matchup_id: Math.floor(i / 2) + 1, roster_id: i + 1, points: p, custom_points: null,
    starters: [], players: [], starters_points: [], players_points: {},
  })),
});

function inSeasonArgs(over: Partial<SimulateLeagueArgs> = {}): SimulateLeagueArgs {
  const f = buildFixture();
  const history = [
    mkMatchups(1, [110, 95, 120, 100, 88, 105]),
    mkMatchups(2, [98, 115, 90, 108, 101, 97]),
    mkMatchups(3, [125, 92, 99, 111, 104, 87]),
  ];
  return mkArgs({
    nflState: { week: 4, season_type: "regular" } as never,
    projectionData: f.proj as never,
    projectionWeek: 4,
    leagueWeeklyMatchups: { "1234567890": history },
    standings: [
      { roster_id: 1, wins: 2, losses: 1, fpts: 355, max_pf: 380 },
      { roster_id: 2, wins: 1, losses: 2, fpts: 302, max_pf: 340 },
      { roster_id: 3, wins: 1, losses: 2, fpts: 309, max_pf: 350 },
      { roster_id: 4, wins: 2, losses: 1, fpts: 319, max_pf: 360 },
      { roster_id: 5, wins: 1, losses: 2, fpts: 293, max_pf: 330 },
      { roster_id: 6, wins: 1, losses: 2, fpts: 289, max_pf: 335 },
    ] as never,
    playerStats: {
      "101": { gamesPlayed: 3, avgTargets: 9, avgCarries: 0 },
      "102": { gamesPlayed: 3, avgTargets: 2, avgCarries: 16 },
    } as never,
    ...over,
  });
}

describe("simulateLeague — guards", () => {
  it("returns null with no league or no rosters", () => {
    expect(simulateLeague(mkArgs({ selectedLeague: null }))).toBeNull();
    expect(simulateLeague(mkArgs({ rosters: [] }))).toBeNull();
  });
});

describe("simulateLeague — determinism", () => {
  it("same inputs give identical output", () => {
    const a = summarize(simulateLeague(mkArgs())!);
    const b = summarize(simulateLeague(mkArgs())!);
    expect(a).toEqual(b);
  });

  it("a different simSalt changes the simulated odds but not the deterministic team strength", () => {
    const a = simulateLeague(mkArgs({ simSalt: 0 }))!;
    const b = simulateLeague(mkArgs({ simSalt: 1 }))!;
    const odds = (s: LeagueSimulation) => s.rows.map((r) => `${r.rosterId}:${r.playoffOdds}/${r.titleOdds}/${r.avgFinish}`).join(",");
    expect(odds(a)).not.toEqual(odds(b));
    const power = (s: LeagueSimulation) => [...s.rows].sort((x, y) => x.rosterId - y.rosterId).map((r) => r.powerScore);
    expect(power(a)).toEqual(power(b));
  });
});

describe("simulateLeague — invariants", () => {
  for (const [label, args] of [["offseason", () => mkArgs()], ["in-season", () => inSeasonArgs()]] as const) {
    it(`${label}: probabilities are internally consistent`, () => {
      const sim = simulateLeague(args())!;
      expect(sim.rows).toHaveLength(N_TEAMS);
      const sum = (f: (r: LeagueSimulation["rows"][number]) => number) => sim.rows.reduce((t, r) => t + f(r), 0);
      // odds are rounded to 0.1% per team, so allow a small rounding envelope
      expect(sum((r) => r.playoffOdds)).toBeCloseTo(sim.playoffTeams * 100, -1);
      expect(Math.abs(sum((r) => r.playoffOdds) - sim.playoffTeams * 100)).toBeLessThanOrEqual(1);
      expect(Math.abs(sum((r) => r.titleOdds) - 100)).toBeLessThanOrEqual(1);
      expect(Math.abs(sum((r) => r.oneOhOneOdds) - 100)).toBeLessThanOrEqual(1);
      sim.rows.forEach((r) => {
        expect(r.finishProbabilities.reduce((t, p) => t + p, 0)).toBeCloseTo(1, 6);
        expect(r.slotProbabilities.reduce((t, p) => t + p, 0)).toBeCloseTo(1, 6);
        expect(r.titleOdds).toBeLessThanOrEqual(r.playoffOdds);
        expect(r.byeOdds).toBeLessThanOrEqual(r.playoffOdds);
        expect(sim.rowByRosterId.get(r.rosterId)).toBe(r);
      });
      // ranked by playoff odds desc
      for (let i = 1; i < sim.rows.length; i++) expect(sim.rows[i - 1].playoffOdds).toBeGreaterThanOrEqual(sim.rows[i].playoffOdds);
    });
  }

  // 10/27: every league the user is in sets the rookie draft by reverse max PF for teams outside
  // the playoffs and by playoff result for teams in them. A finished regular season (week 10 here,
  // playoffs start week 10) leaves nothing to simulate, so the standings and max PF below decide
  // the non-playoff slots outright; only the bracket is still random.
  it("orders non-playoff teams by reverse max PF (1.01 = lowest, not the worst record) and playoff teams by playoff result", () => {
    const sim = simulateLeague(mkArgs({
      nflState: { week: 10, season_type: "regular" } as never,
      standings: [
        { roster_id: 1, wins: 8, losses: 1, fpts: 900, max_pf: 990 },
        { roster_id: 2, wins: 7, losses: 2, fpts: 880, max_pf: 960 },
        { roster_id: 3, wins: 6, losses: 3, fpts: 700, max_pf: 750 }, // lowest max PF, but a playoff team
        { roster_id: 4, wins: 5, losses: 4, fpts: 860, max_pf: 940 },
        { roster_id: 5, wins: 3, losses: 6, fpts: 790, max_pf: 820 }, // non-playoff, lower max PF
        { roster_id: 6, wins: 1, losses: 8, fpts: 850, max_pf: 930 }, // worst record
      ] as never,
    }))!;
    const row = (id: number) => sim.rowByRosterId.get(id)!;
    expect(row(5).oneOhOneOdds).toBe(100);
    expect(row(6).oneOhOneOdds).toBe(0);
    expect(row(3).oneOhOneOdds).toBe(0);
    expect(row(6).slotProbabilities[2]).toBe(1);

    // Playoff teams (1–4) fill slots 3–6 by playoff result: the champion picks last (slot 6).
    const playoffIds = [1, 2, 3, 4];
    for (const id of playoffIds) {
      expect(row(id).slotProbabilities[1] + row(id).slotProbabilities[2]).toBe(0);
      expect(Math.round(row(id).slotProbabilities[6] * 1000) / 10).toBe(row(id).titleOdds);
    }
    for (const slot of [3, 4, 5, 6]) {
      expect(playoffIds.reduce((t, id) => t + row(id).slotProbabilities[slot], 0)).toBeCloseTo(1, 6);
    }
    // Semifinal losers play for 3rd, so the top seed can land 3rd (slot 4) or 4th (slot 3) —
    // not just whichever of the two its seed would give.
    expect(row(1).slotProbabilities[3]).toBeGreaterThan(0);
    expect(row(1).slotProbabilities[4]).toBeGreaterThan(0);
  });

  it("with byes, the opening-round losers play for 5th and pick 1st/2nd; bye teams never do", () => {
    // Finished season, all 6 teams in: seeds are fixed (roster 1 = 1 seed … roster 6 = 6 seed).
    const sim = simulateLeague(mkArgs({
      selectedLeague: league({ playoff_teams: 6 }) as never,
      nflState: { week: 10, season_type: "regular" } as never,
      standings: [8, 7, 6, 5, 3, 1].map((wins, i) => ({ roster_id: i + 1, wins, losses: 9 - wins, fpts: 800, max_pf: 900 })) as never,
    }))!;
    expect(sim.byeTeams).toBe(2);
    const row = (id: number) => sim.rowByRosterId.get(id)!;
    const firstTwo = (id: number) => row(id).slotProbabilities[1] + row(id).slotProbabilities[2];
    expect(firstTwo(1)).toBe(0);
    expect(firstTwo(2)).toBe(0);
    expect([3, 4, 5, 6].reduce((t, id) => t + firstTwo(id), 0)).toBeCloseTo(2, 6);
    // the 5th-place game: the 6 seed sometimes wins it (slot 2) and sometimes loses it (slot 1)
    expect(row(6).slotProbabilities[1]).toBeGreaterThan(0);
    expect(row(6).slotProbabilities[2]).toBeGreaterThan(0);
    sim.rows.forEach((r) => expect(Math.round(r.slotProbabilities[6] * 1000) / 10).toBe(r.titleOdds));
  });

  it("offseason uses 350 sims, in-season 250", () => {
    expect(simulateLeague(mkArgs())!.simCount).toBe(350);
    expect(simulateLeague(inSeasonArgs())!.simCount).toBe(250);
  });
});

// 10/30: in-season, Sleeper's projection for each remaining week decides who plays it — a bye, an
// injury until the week Sleeper expects him back, a backup who won't play. inSeasonArgs is week 4
// of a 9-week regular season, so weeks 4–9 are left. Player "100" is roster 1's first QB and has
// no this-week projection in the fixture, so his strength comes from his weekly projections.
describe("simulateLeague — weekly availability", () => {
  const WEEKS = [4, 5, 6, 7, 8, 9];
  const ids = Object.keys(buildFixture().players);
  /** Every player projected at 10 every remaining week, except where `qb100` says otherwise. */
  const weekly = (qb100: (week: number) => number, weeks = WEEKS) =>
    Object.fromEntries(weeks.map((week) => [week, Object.fromEntries(
      ids.map((id) => [id, id === "100" ? qb100(week) : 10] as const).filter(([, pts]) => pts > 0),
    )]));
  const row1 = (sim: LeagueSimulation) => sim.rowByRosterId.get(1)!;

  it("drops a player projected for none of the remaining weeks from his team", () => {
    const healthy = simulateLeague(inSeasonArgs({ weeklyProjections: weekly(() => 40) }))!;
    const outForSeason = simulateLeague(inSeasonArgs({ weeklyProjections: weekly(() => 0) }))!;
    expect(row1(outForSeason).lineupScore).toBeLessThan(row1(healthy).lineupScore - 15);
    expect(row1(outForSeason).expectedWins).toBeLessThan(row1(healthy).expectedWins);
  });

  it("counts a player only from the week Sleeper projects him back", () => {
    const backWeek6 = simulateLeague(inSeasonArgs({ weeklyProjections: weekly((w) => (w >= 6 ? 40 : 0)) }))!;
    // Same full-strength team either way: his strength is his projection in the weeks he plays.
    const healthy = simulateLeague(inSeasonArgs({ weeklyProjections: weekly(() => 40) }))!;
    expect(row1(backWeek6).lineupScore).toBeCloseTo(row1(healthy).lineupScore, 6);
    // The schedule preview shows him missing weeks 4–5 and back in 6–7.
    const preview = Object.fromEntries(row1(backWeek6).upcomingSchedule.map((g) => [g.week, g.projectedPoints]));
    expect(preview[4]).toBeLessThan(preview[6]);
    expect(preview[5]).toBeLessThan(preview[7]);
    expect(preview[6]).toBeCloseTo(Math.round(row1(backWeek6).lineupScore * 10) / 10, 6);
    // …and the sims see the two missed weeks.
    expect(row1(backWeek6).expectedWins).toBeLessThan(row1(healthy).expectedWins);
  });

  it("with every player projected every week, nobody sits out a hashed bye", () => {
    const sim = simulateLeague(inSeasonArgs({ weeklyProjections: weekly(() => 40) }))!;
    sim.rows.forEach((row) => row.upcomingSchedule.forEach((g) => {
      expect(g.projectedPoints).toBeCloseTo(Math.round(row.lineupScore * 10) / 10, 6);
    }));
  });

  it("falls back to the old rules when any remaining week is missing", () => {
    const missingWeek9 = simulateLeague(inSeasonArgs({ weeklyProjections: weekly(() => 0, [4, 5, 6, 7, 8]) }))!;
    const none = simulateLeague(inSeasonArgs())!;
    expect(summarize(missingWeek9)).toEqual(summarize(none));
  });
});

// 10/30: games already played this week count their real points; only the rest of the week is
// simulated. inSeasonArgs is week 4. Roster r's players are ids 100 + (r-1)*11 + k, k = 0..10 in POS
// order, on NFL team TEAMS[(r-1)*11 + k % 8]; each roster starts k = 0,2,3,5,6,9,4,1 in the league's
// QB, RB, RB, WR, WR, TE, FLEX, SUPER_FLEX slots and benches k = 7, 8, 10.
describe("simulateLeague — this week's games already played", () => {
  const STARTER_KS = [0, 2, 3, 5, 6, 9, 4, 1];
  const ids = (r: number) => Array.from({ length: 11 }, (_, k) => String(100 + (r - 1) * 11 + k));
  const week4 = (points: (r: number, k: number) => number): { week: number; matchups: SleeperMatchup[] } => ({
    week: 4,
    matchups: [1, 2, 3, 4, 5, 6].map((r) => ({
      matchup_id: Math.ceil(r / 2), roster_id: r, custom_points: null,
      points: STARTER_KS.reduce((sum, k) => sum + points(r, k), 0),
      starters: STARTER_KS.map((k) => ids(r)[k]),
      starters_points: STARTER_KS.map((k) => points(r, k)),
      players: ids(r),
      players_points: Object.fromEntries(ids(r).map((id, k) => [id, points(r, k)])),
    })),
  });
  const games = (state: (team: string) => TeamGameState | null) =>
    Object.fromEntries(TEAMS.map((t) => [t, state(t)]).filter(([, g]) => g !== null));
  const final = { kickoffAt: 0, state: "Final" } as TeamGameState;
  const upcoming = { kickoffAt: 0, state: "Upcoming" } as TeamGameState;
  const args = (points: (r: number, k: number) => number, gameState: (team: string) => TeamGameState | null) => {
    const base = inSeasonArgs();
    return inSeasonArgs({
      leagueWeeklyMatchups: { "1234567890": [...base.leagueWeeklyMatchups["1234567890"], week4(points)] },
      currentWeekGames: games(gameState),
    });
  };
  const week4Game = (sim: LeagueSimulation, rosterId: number) =>
    sim.rowByRosterId.get(rosterId)!.upcomingSchedule.find((g) => g.week === 4)!;

  it("a finished week counts the real scores: the result is settled", () => {
    const sim = simulateLeague(args((r) => (r === 1 ? 40 : 5), () => final))!;
    expect(week4Game(sim, 1).projectedPoints).toBe(320);
    expect(week4Game(sim, 1).winProb).toBe(1);
    expect(week4Game(sim, 2).projectedPoints).toBe(40);
    const notPlayed = simulateLeague(args((r) => (r === 1 ? 40 : 5), () => upcoming))!;
    expect(sim.rowByRosterId.get(1)!.expectedWins).toBeGreaterThan(notPlayed.rowByRosterId.get(1)!.expectedWins + 0.2);
  });

  it("max PF takes the best lineup in hindsight, bench points included", () => {
    const benchQuiet = simulateLeague(args((r, k) => (r === 1 && k === 7 ? 0 : 40), () => final))!;
    const benchBig = simulateLeague(args((r, k) => (r === 1 && k === 7 ? 100 : 40), () => final))!;
    // The benched WR's 100 replaces a 40 in the best lineup; points for and the result don't move.
    expect(benchBig.rowByRosterId.get(1)!.projectedMaxPf - benchQuiet.rowByRosterId.get(1)!.projectedMaxPf).toBeCloseTo(60, 6);
    expect(benchBig.rowByRosterId.get(1)!.expectedWins).toBe(benchQuiet.rowByRosterId.get(1)!.expectedWins);
  });

  it("a partly played week keeps the points already scored and simulates only the rest", () => {
    // Team AAA has played: roster 1's starting QB (k = 0) is on it.
    const aaaOnly = (team: string) => (team === "AAA" ? final : upcoming);
    const qbQuiet = simulateLeague(args((r, k) => (r === 1 && k === 0 ? 0 : 10), aaaOnly))!;
    const qbBig = simulateLeague(args((r, k) => (r === 1 && k === 0 ? 50 : 10), aaaOnly))!;
    expect(week4Game(qbBig, 1).projectedPoints - week4Game(qbQuiet, 1).projectedPoints).toBeCloseTo(50, 1);
    expect(week4Game(qbBig, 1).winProb).toBeGreaterThan(0);
    expect(week4Game(qbBig, 1).winProb).toBeLessThan(1);
  });

  it("a live game adds the rest of its expected points to what's scored so far", () => {
    const live = { kickoffAt: 0, state: "Live", period: 3, clockSeconds: 450 } as TeamGameState; // 37.5% left
    const points = (r: number, k: number) => (r === 1 && k === 0 ? 20 : 10);
    const done = simulateLeague(args(points, (t) => (t === "AAA" ? final : upcoming)))!;
    const midGame = simulateLeague(args(points, (t) => (t === "AAA" ? live : upcoming)))!;
    expect(week4Game(midGame, 1).projectedPoints).toBeGreaterThan(week4Game(done, 1).projectedPoints);
  });

  it("until a game kicks off, or without this week's scoreboard, the week is simulated whole as before", () => {
    const points = (r: number) => (r === 1 ? 40 : 5);
    const nothingPlayed = summarize(simulateLeague(args(points, () => upcoming))!);
    const noScoreboard = summarize(simulateLeague({ ...args(points, () => upcoming), currentWeekGames: null })!);
    expect(nothingPlayed).toEqual(noScoreboard);
  });
});

describe("simulateLeague — golden output", () => {
  it("offseason (no projections, redraft-value fallback)", () => {
    expect(summarize(simulateLeague(mkArgs())!)).toMatchInlineSnapshot(`
      {
        "meta": {
          "byeTeams": 0,
          "currentWeek": 0,
          "mode": "offseason",
          "playoffTeams": 4,
          "regularSeasonWeeks": 9,
          "simCount": 350,
          "weeksPlayed": 0,
        },
        "rows": [
          {
            "apw": 0,
            "bench": 0.6,
            "bye": 0,
            "ew": 4.5,
            "fin": 3.1,
            "first": 15.7,
            "id": 3,
            "lineup": 5.9,
            "luck": 0,
            "maxPf": 360,
            "opp": null,
            "po": 74.6,
            "power": 6.1,
            "proj": 1,
            "range": "1-5",
            "sd": 8,
            "title": 19.4,
          },
          {
            "apw": 0,
            "bench": 0,
            "bye": 0,
            "ew": 4.5,
            "fin": 3.3,
            "first": 14,
            "id": 6,
            "lineup": 5.6,
            "luck": 0,
            "maxPf": 360,
            "opp": null,
            "po": 72.3,
            "power": 5.6,
            "proj": 2,
            "range": "2-5",
            "sd": 8,
            "title": 18.3,
          },
          {
            "apw": 0,
            "bench": 0.7,
            "bye": 0,
            "ew": 4.5,
            "fin": 3.4,
            "first": 14.6,
            "id": 5,
            "lineup": 4.6,
            "luck": 0,
            "maxPf": 360,
            "opp": null,
            "po": 68.6,
            "power": 4.9,
            "proj": 3,
            "range": "2-5",
            "sd": 8,
            "title": 17.7,
          },
          {
            "apw": 0,
            "bench": 0.3,
            "bye": 0,
            "ew": 4.5,
            "fin": 3.6,
            "first": 17.7,
            "id": 2,
            "lineup": 3.8,
            "luck": 0,
            "maxPf": 360,
            "opp": null,
            "po": 66.3,
            "power": 3.9,
            "proj": 4,
            "range": "2-5",
            "sd": 8,
            "title": 14.6,
          },
          {
            "apw": 0,
            "bench": 0.1,
            "bye": 0,
            "ew": 4.5,
            "fin": 3.8,
            "first": 22.6,
            "id": 4,
            "lineup": 2.4,
            "luck": 0,
            "maxPf": 360,
            "opp": null,
            "po": 60,
            "power": 2.4,
            "proj": 5,
            "range": "2-5",
            "sd": 8,
            "title": 13.1,
          },
          {
            "apw": 0,
            "bench": 0.1,
            "bye": 0,
            "ew": 4.5,
            "fin": 3.8,
            "first": 15.4,
            "id": 1,
            "lineup": 1.7,
            "luck": 0,
            "maxPf": 360,
            "opp": null,
            "po": 58.3,
            "power": 1.7,
            "proj": 6,
            "range": "2-6",
            "sd": 8,
            "title": 16.9,
          },
        ],
        "weeks": [
          {
            "games": [
              "1v6@0.431",
              "2v5@0.482",
              "3v4@0.566",
            ],
            "source": "generated",
            "week": 1,
          },
          {
            "games": [
              "1v5@0.443",
              "6v4@0.557",
              "2v3@0.461",
            ],
            "source": "generated",
            "week": 2,
          },
          {
            "games": [
              "1v4@0.488",
              "5v3@0.479",
              "6v2@0.53",
            ],
            "source": "generated",
            "week": 3,
          },
          {
            "games": [
              "1v3@0.422",
              "4v2@0.473",
              "5v6@0.488",
            ],
            "source": "generated",
            "week": 4,
          },
        ],
      }
    `);
  });

  it("offseason with projected rookies added to rosters", () => {
    const rookies = new Map<number, PoolPlayer[]>([
      [1, [{ id: "r1", position: "WR", nflTeam: "AAA", score: 14 }]],
      [3, [{ id: "r2", position: "QB", nflTeam: "BBB", score: 18 }, { id: "r3", position: "RB", nflTeam: "CCC", score: 12 }]],
    ]);
    expect(summarize(simulateLeague(mkArgs({ projectedRookiesByRoster: rookies }))!)).toMatchInlineSnapshot(`
      {
        "meta": {
          "byeTeams": 0,
          "currentWeek": 0,
          "mode": "offseason",
          "playoffTeams": 4,
          "regularSeasonWeeks": 9,
          "simCount": 350,
          "weeksPlayed": 0,
        },
        "rows": [
          {
            "apw": 0,
            "bench": 1.9,
            "bye": 0,
            "ew": 4.5,
            "fin": 3.1,
            "first": 11.1,
            "id": 3,
            "lineup": 7.9,
            "luck": 0,
            "maxPf": 360,
            "opp": null,
            "po": 78.3,
            "power": 8.6,
            "proj": 1,
            "range": "1-5",
            "sd": 8,
            "title": 22.9,
          },
          {
            "apw": 0,
            "bench": 0,
            "bye": 0,
            "ew": 4.5,
            "fin": 3.2,
            "first": 11.4,
            "id": 6,
            "lineup": 5.6,
            "luck": 0,
            "maxPf": 360,
            "opp": null,
            "po": 74.6,
            "power": 5.6,
            "proj": 1,
            "range": "1-5",
            "sd": 8,
            "title": 15.1,
          },
          {
            "apw": 0,
            "bench": 0.7,
            "bye": 0,
            "ew": 4.5,
            "fin": 3.4,
            "first": 16.6,
            "id": 5,
            "lineup": 4.6,
            "luck": 0,
            "maxPf": 360,
            "opp": null,
            "po": 69.7,
            "power": 4.9,
            "proj": 2,
            "range": "2-5",
            "sd": 8,
            "title": 17.1,
          },
          {
            "apw": 0,
            "bench": 0.3,
            "bye": 0,
            "ew": 4.5,
            "fin": 3.6,
            "first": 23.1,
            "id": 2,
            "lineup": 3.8,
            "luck": 0,
            "maxPf": 360,
            "opp": null,
            "po": 63.1,
            "power": 3.9,
            "proj": 5,
            "range": "2-5",
            "sd": 8,
            "title": 14.6,
          },
          {
            "apw": 0,
            "bench": 0.2,
            "bye": 0,
            "ew": 4.5,
            "fin": 3.7,
            "first": 20.3,
            "id": 1,
            "lineup": 3.1,
            "luck": 0,
            "maxPf": 360,
            "opp": null,
            "po": 59.4,
            "power": 3.2,
            "proj": 5,
            "range": "2-6",
            "sd": 8,
            "title": 14.9,
          },
          {
            "apw": 0,
            "bench": 0.1,
            "bye": 0,
            "ew": 4.5,
            "fin": 4,
            "first": 17.4,
            "id": 4,
            "lineup": 2.4,
            "luck": 0,
            "maxPf": 360,
            "opp": null,
            "po": 54.9,
            "power": 2.4,
            "proj": 6,
            "range": "2-6",
            "sd": 8,
            "title": 15.4,
          },
        ],
        "weeks": [
          {
            "games": [
              "1v6@0.457",
              "2v5@0.482",
              "3v4@0.609",
            ],
            "source": "generated",
            "week": 1,
          },
          {
            "games": [
              "1v5@0.47",
              "6v4@0.557",
              "2v3@0.417",
            ],
            "source": "generated",
            "week": 2,
          },
          {
            "games": [
              "1v4@0.514",
              "5v3@0.434",
              "6v2@0.53",
            ],
            "source": "generated",
            "week": 3,
          },
          {
            "games": [
              "1v3@0.405",
              "4v2@0.473",
              "5v6@0.488",
            ],
            "source": "generated",
            "week": 4,
          },
        ],
      }
    `);
  });

  it("in-season week 4 with history, standings, usage stats", () => {
    expect(summarize(simulateLeague(inSeasonArgs())!)).toMatchInlineSnapshot(`
      {
        "meta": {
          "byeTeams": 0,
          "currentWeek": 4,
          "mode": "in_season",
          "playoffTeams": 4,
          "regularSeasonWeeks": 9,
          "simCount": 250,
          "weeksPlayed": 3,
        },
        "rows": [
          {
            "apw": 7,
            "bench": 9,
            "bye": 0,
            "ew": 4.9,
            "fin": 2.6,
            "first": 0.4,
            "id": 3,
            "lineup": 97.4,
            "luck": -0.4,
            "maxPf": 991.3,
            "opp": "Team A",
            "po": 89.6,
            "power": 100.6,
            "proj": 1,
            "range": "1-4",
            "sd": 15.5,
            "title": 34.8,
          },
          {
            "apw": 4,
            "bench": 12.6,
            "bye": 0,
            "ew": 5.2,
            "fin": 2.5,
            "first": 0,
            "id": 6,
            "lineup": 104,
            "luck": 0.2,
            "maxPf": 998.6,
            "opp": "Team E",
            "po": 88.8,
            "power": 108.4,
            "proj": 1,
            "range": "1-4",
            "sd": 13.7,
            "title": 50,
          },
          {
            "apw": 11,
            "bench": 4.4,
            "bye": 0,
            "ew": 4.2,
            "fin": 3.3,
            "first": 6,
            "id": 1,
            "lineup": 83.7,
            "luck": -0.2,
            "maxPf": 962.5,
            "opp": "Team C",
            "po": 76.4,
            "power": 85.3,
            "proj": 2,
            "range": "2-5",
            "sd": 13.2,
            "title": 5.6,
          },
          {
            "apw": 10,
            "bench": 5.6,
            "bye": 0,
            "ew": 4.5,
            "fin": 3.4,
            "first": 0.8,
            "id": 4,
            "lineup": 67.8,
            "luck": 0,
            "maxPf": 970.1,
            "opp": "Team B",
            "po": 72,
            "power": 69.8,
            "proj": 2,
            "range": "2-5",
            "sd": 10.5,
            "title": 0.8,
          },
          {
            "apw": 7,
            "bench": 6.3,
            "bye": 0,
            "ew": 3.8,
            "fin": 4.5,
            "first": 28,
            "id": 2,
            "lineup": 85.9,
            "luck": -0.4,
            "maxPf": 946.8,
            "opp": "Team D",
            "po": 42.8,
            "power": 88.1,
            "proj": 6,
            "range": "3-6",
            "sd": 13.6,
            "title": 4.8,
          },
          {
            "apw": 6,
            "bench": 13.2,
            "bye": 0,
            "ew": 3.4,
            "fin": 4.8,
            "first": 64.8,
            "id": 5,
            "lineup": 86.2,
            "luck": -0.2,
            "maxPf": 939.4,
            "opp": "Team F",
            "po": 30.4,
            "power": 90.8,
            "proj": 6,
            "range": "4-6",
            "sd": 13.1,
            "title": 4,
          },
        ],
        "weeks": [
          {
            "games": [
              "1v3@0.251",
              "4v2@0.213",
              "5v6@0.221",
            ],
            "source": "generated",
            "week": 4,
          },
          {
            "games": [
              "1v2@0.45",
              "3v6@0.364",
              "4v5@0.182",
            ],
            "source": "generated",
            "week": 5,
          },
          {
            "games": [
              "1v6@0.161",
              "2v5@0.452",
              "3v4@0.9",
            ],
            "source": "generated",
            "week": 6,
          },
          {
            "games": [
              "1v5@0.403",
              "6v4@0.94",
              "2v3@0.291",
            ],
            "source": "generated",
            "week": 7,
          },
        ],
      }
    `);
  });

  it("in-season with Sleeper league-median scoring on", () => {
    const withMedian = inSeasonArgs({ selectedLeague: league({ league_average_match: 1 }) as never });
    const noMedian = simulateLeague(inSeasonArgs())!;
    const sim = simulateLeague(withMedian)!;
    // median bonus adds up to one extra win per projected week -> strictly more expected wins overall
    const total = (s: LeagueSimulation) => s.rows.reduce((t, r) => t + r.expectedWins, 0);
    expect(total(sim)).toBeGreaterThan(total(noMedian));
    expect(summarize(sim)).toMatchInlineSnapshot(`
      {
        "meta": {
          "byeTeams": 0,
          "currentWeek": 4,
          "mode": "in_season",
          "playoffTeams": 4,
          "regularSeasonWeeks": 9,
          "simCount": 250,
          "weeksPlayed": 3,
        },
        "rows": [
          {
            "apw": 4,
            "bench": 12.6,
            "bye": 0,
            "ew": 8.6,
            "fin": 1.7,
            "first": 0,
            "id": 6,
            "lineup": 104,
            "luck": 0.2,
            "maxPf": 998.6,
            "opp": "Team E",
            "po": 97.2,
            "power": 108.4,
            "proj": 1,
            "range": "1-2",
            "sd": 13.7,
            "title": 53.6,
          },
          {
            "apw": 7,
            "bench": 9,
            "bye": 0,
            "ew": 7.5,
            "fin": 2.1,
            "first": 0.8,
            "id": 3,
            "lineup": 97.4,
            "luck": -0.4,
            "maxPf": 991.3,
            "opp": "Team A",
            "po": 95.6,
            "power": 100.6,
            "proj": 2,
            "range": "1-3",
            "sd": 15.5,
            "title": 31.2,
          },
          {
            "apw": 11,
            "bench": 4.4,
            "bye": 0,
            "ew": 4.8,
            "fin": 3.8,
            "first": 9.2,
            "id": 1,
            "lineup": 83.7,
            "luck": -0.2,
            "maxPf": 962.5,
            "opp": "Team C",
            "po": 68,
            "power": 85.3,
            "proj": 3,
            "range": "3-5",
            "sd": 13.2,
            "title": 5.6,
          },
          {
            "apw": 10,
            "bench": 5.6,
            "bye": 0,
            "ew": 4.6,
            "fin": 4.2,
            "first": 1.2,
            "id": 4,
            "lineup": 67.8,
            "luck": 0,
            "maxPf": 970.1,
            "opp": "Team B",
            "po": 54.4,
            "power": 69.8,
            "proj": 5,
            "range": "3-5",
            "sd": 10.5,
            "title": 2.4,
          },
          {
            "apw": 6,
            "bench": 13.2,
            "bye": 0,
            "ew": 4.5,
            "fin": 4.5,
            "first": 53.2,
            "id": 5,
            "lineup": 86.2,
            "luck": -0.2,
            "maxPf": 939.4,
            "opp": "Team F",
            "po": 44.4,
            "power": 90.8,
            "proj": 6,
            "range": "3-6",
            "sd": 13.1,
            "title": 4,
          },
          {
            "apw": 7,
            "bench": 6.3,
            "bye": 0,
            "ew": 4.2,
            "fin": 4.7,
            "first": 35.6,
            "id": 2,
            "lineup": 85.9,
            "luck": -0.4,
            "maxPf": 946.8,
            "opp": "Team D",
            "po": 40.4,
            "power": 88.1,
            "proj": 6,
            "range": "4-6",
            "sd": 13.6,
            "title": 3.2,
          },
        ],
        "weeks": [
          {
            "games": [
              "1v3@0.251",
              "4v2@0.213",
              "5v6@0.221",
            ],
            "source": "generated",
            "week": 4,
          },
          {
            "games": [
              "1v2@0.45",
              "3v6@0.364",
              "4v5@0.182",
            ],
            "source": "generated",
            "week": 5,
          },
          {
            "games": [
              "1v6@0.161",
              "2v5@0.452",
              "3v4@0.9",
            ],
            "source": "generated",
            "week": 6,
          },
          {
            "games": [
              "1v5@0.403",
              "6v4@0.94",
              "2v3@0.291",
            ],
            "source": "generated",
            "week": 7,
          },
        ],
      }
    `);
  });

  it("projection week mismatch ignores projectionData (falls back to values)", () => {
    const sim = simulateLeague(inSeasonArgs({ projectionWeek: 9 }))!;
    const withProj = simulateLeague(inSeasonArgs())!;
    const power = (s: LeagueSimulation) => s.rows.map((r) => `${r.rosterId}:${r.powerScore}`).sort().join(",");
    expect(power(sim)).not.toEqual(power(withProj));
  });
});

describe("buildRostersWithTrade", () => {
  const rosters = [
    { roster_id: 1, players: ["a", "b", "c"] },
    { roster_id: 2, players: ["x", "y"] },
    { roster_id: 3, players: ["z"] },
  ] as never;

  it("swaps assets between the two rosters and leaves others untouched", () => {
    const out = buildRostersWithTrade(rosters, 1, 2, ["a"], ["x", "y"]) as unknown as { roster_id: number; players: string[] }[];
    expect(out.find((r) => r.roster_id === 1)!.players.sort()).toEqual(["b", "c", "x", "y"]);
    expect(out.find((r) => r.roster_id === 2)!.players.sort()).toEqual(["a"]);
    expect(out.find((r) => r.roster_id === 3)!.players).toEqual(["z"]);
  });

  it("returns the same array for an empty trade and does not mutate the input", () => {
    expect(buildRostersWithTrade(rosters, 1, 2, [], [])).toBe(rosters);
    buildRostersWithTrade(rosters, 1, 2, ["a"], ["x"]);
    expect((rosters as unknown as { players: string[] }[])[0].players).toEqual(["a", "b", "c"]);
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Measuring a trade (TradeImpactMeasure, 2026-11-04). The measured gains are only worth ranking on
// if a do-nothing trade reads as nothing and a real one reads at full size.
// ─────────────────────────────────────────────────────────────────────────

describe("simulateLeague — measuring a trade", () => {
  const WEEKS = 8;
  const f = buildFixture();
  const rosters = f.rosters as { roster_id: number; players: string[] }[];
  const realRosters = f.rosters as never;
  const args = (over: Partial<SimulateLeagueArgs> = {}) => inSeasonArgs({
    selectedLeague: league({ playoff_week_start: 15 }) as never,
    nflState: { week: WEEKS + 1, season_type: "regular" } as never,
    projectionWeek: WEEKS + 1,
    leagueWeeklyMatchups: {
      "1234567890": Array.from({ length: WEEKS }, (_, w) =>
        mkMatchups(w + 1, [110, 95, 120, 100, 88, 105].map((p, i) => p + ((w * 7 + i * 11) % 23) - 11))),
    },
    ...over,
  });
  const impact = { trials: 500, historyRosters: realRosters };
  const measure = (over: Partial<SimulateLeagueArgs> = {}) => simulateLeague(args({ ...over, impact }))!;
  const traded = (give: string[], receive: string[], me = 2, opp = 5) =>
    buildRostersWithTrade(realRosters, me, opp, give, receive) as never;
  const odds = (sim: LeagueSimulation, id: number) => sim.rowByRosterId.get(id)!;

  // A star for the worst player on the team: big enough that no one could miss it.
  const star = rosters[4].players[5];
  const dud = rosters[1].players[8];
  const withStar = {
    projectionData: [...(f.proj as { sleeperId: string; fpts: number }[]).filter((p) => p.sleeperId !== star), { sleeperId: star, fpts: 45 }] as never,
  };

  it("gives the same answer every time for the same input", () => {
    const a = measure();
    const b = measure();
    expect(a.rows.map((r) => [r.rosterId, r.playoffOdds, r.titleOdds])).toEqual(
      b.rows.map((r) => [r.rosterId, r.playoffOdds, r.titleOdds]),
    );
  });

  it("reads a swap of two players nobody starts as nothing, on every team", () => {
    const benchA = rosters[1].players[10];
    const benchB = rosters[4].players[10];
    const bench = {
      projectionData: [
        ...(f.proj as { sleeperId: string; fpts: number }[]).filter((p) => p.sleeperId !== benchA && p.sleeperId !== benchB),
        { sleeperId: benchA, fpts: 0.1 }, { sleeperId: benchB, fpts: 0.1 },
      ] as never,
    };
    const before = measure(bench);
    const after = measure({ ...bench, rosters: traded([benchA], [benchB]) });
    before.rows.forEach((row) => {
      expect(Math.abs(odds(after, row.rosterId).playoffOdds - row.playoffOdds)).toBeLessThan(0.5);
      expect(Math.abs(odds(after, row.rosterId).titleOdds - row.titleOdds)).toBeLessThan(0.5);
    });
  });

  it("the same swap in a normal run moves odds by chance, which is why this mode exists", () => {
    const benchA = rosters[1].players[10];
    const benchB = rosters[4].players[10];
    const before = simulateLeague(args())!;
    const after = simulateLeague(args({ rosters: traded([benchA], [benchB]) }))!;
    const moved = before.rows.some((row) => odds(after, row.rosterId).playoffOdds !== row.playoffOdds);
    expect(moved).toBe(true);
  });

  it("a real upgrade raises the buyer's odds and lowers the seller's", () => {
    const before = measure(withStar);
    const after = measure({ ...withStar, rosters: traded([dud], [star]) });
    expect(odds(after, 2).titleOdds).toBeGreaterThan(odds(before, 2).titleOdds);
    expect(odds(after, 2).playoffOdds).toBeGreaterThan(odds(before, 2).playoffOdds);
    expect(odds(after, 5).titleOdds).toBeLessThan(odds(before, 5).titleOdds);
  });

  it("counts a trade's full projected change, where a normal run keeps only 35% of it after 8 games", () => {
    const fullChange = odds(measure({ ...withStar, rosters: traded([dud], [star]) }), 2).lineupScore - odds(measure(withStar), 2).lineupScore;
    const damped = odds(simulateLeague(args({ ...withStar, rosters: traded([dud], [star]) }))!, 2).lineupScore
      - odds(simulateLeague(args(withStar))!, 2).lineupScore;
    expect(fullChange).toBeGreaterThan(10);
    expect(damped).toBeCloseTo(fullChange * 0.35, 5);
  });

  it("past scores still count on the real rosters: a no-trade run sees the same team strength as a normal run", () => {
    const measured = measure();
    const normal = simulateLeague(args())!;
    measured.rows.forEach((row) => {
      expect(row.lineupScore).toBeCloseTo(odds(normal, row.rosterId).lineupScore, 8);
    });
  });

  it("title odds are a real share: they add up to 100 and agree with playing the brackets out", () => {
    const exact = measure();
    const total = exact.rows.reduce((sum, row) => sum + row.titleOdds, 0);
    expect(Math.abs(total - 100)).toBeLessThan(0.5);
    const RUNS = 20; // 5,000 played-out seasons
    const playedOut = new Map<number, number>();
    for (let salt = 0; salt < RUNS; salt++) {
      simulateLeague(args({ simSalt: salt * 37 + 3 }))!.rows.forEach((row) => {
        playedOut.set(row.rosterId, (playedOut.get(row.rosterId) || 0) + row.titleOdds / RUNS);
      });
    }
    exact.rows.forEach((row) => {
      expect(Math.abs(row.titleOdds - (playedOut.get(row.rosterId) || 0))).toBeLessThan(3);
    });
  }, 30000);

  it("its own dice don't lean any team's way: playoff odds agree with a normal run", () => {
    const measured = simulateLeague(args({ impact: { trials: 3000, historyRosters: realRosters } }))!;
    const RUNS = 20;
    const normal = new Map<number, number>();
    for (let salt = 0; salt < RUNS; salt++) {
      simulateLeague(args({ simSalt: salt * 41 + 9 }))!.rows.forEach((row) => {
        normal.set(row.rosterId, (normal.get(row.rosterId) || 0) + row.playoffOdds / RUNS);
      });
    }
    measured.rows.forEach((row) => {
      expect(Math.abs(row.playoffOdds - (normal.get(row.rosterId) || 0))).toBeLessThan(3);
    });
  }, 30000);

  it("works in the offseason, with no past scores to weigh", () => {
    const sim = simulateLeague(mkArgs({ impact }))!;
    const total = sim.rows.reduce((sum, row) => sum + row.titleOdds, 0);
    expect(sim.simCount).toBe(500);
    expect(Math.abs(total - 100)).toBeLessThan(0.5);
  });
});

describe("the offseason on next season's lines (prediction model stage 15)", () => {
  const strongest = (sim: LeagueSimulation) => [...sim.rows].sort((a, b) => b.lineupScore - a.lineupScore)[0].rosterId;

  it("reads a player's next-season line as his strength, and the consensus for anyone without one", () => {
    const base = simulateLeague(mkArgs())!;
    // Roster 4's players get a line far above anything the redraft values give.
    const f = buildFixture();
    const roster4 = (f.rosters as { roster_id: number; players: string[] }[]).find((r) => r.roster_id === 4)!;
    const lines = new Map(roster4.players.map((id) => [id, 40]));
    const sim = simulateLeague(mkArgs({ offseasonLines: lines }))!;
    expect(strongest(sim)).toBe(4);
    const row = (s: LeagueSimulation, id: number) => s.rows.find((r) => r.rosterId === id)!;
    expect(row(sim, 4).lineupScore).toBeGreaterThan(row(base, 4).lineupScore);
    // Teams with no line are scored exactly as before.
    for (const id of [1, 2, 3, 5, 6]) expect(row(sim, id).lineupScore).toBe(row(base, id).lineupScore);
  });

  it("reads a projected rookie's rookie-model line by his pool id (stage 16), and FC ÷ 425 without one", () => {
    const rookie = (id: string, score: number) => ({ id, position: "RB", nflTeam: "KC", score });
    const rookies = new Map([[4, [rookie("rookie_archrunner", 1)]], [1, [rookie("9001", 1)]]]);
    const base = simulateLeague(mkArgs({ projectedRookiesByRoster: rookies }))!;
    const row = (s: LeagueSimulation, id: number) => s.rows.find((r) => r.rosterId === id)!;
    // On the model, roster 4's rookie has a line far above the pool; roster 1's rookie has none and keeps his score.
    const lines = new Map([["rookie_archrunner", 60]]);
    const sim = simulateLeague(mkArgs({ projectedRookiesByRoster: rookies, offseasonLines: lines }))!;
    expect(row(sim, 4).lineupScore).toBeGreaterThan(row(base, 4).lineupScore);
    expect(row(sim, 1).lineupScore).toBe(row(base, 1).lineupScore);
    // Off the model the rookies are untouched.
    expect(summarize(simulateLeague(mkArgs({ projectedRookiesByRoster: rookies, offseasonLines: null }))!)).toEqual(summarize(base));
  });

  it("changes nothing when no lines are passed, and nothing in season", () => {
    expect(summarize(simulateLeague(mkArgs({ offseasonLines: null }))!)).toEqual(summarize(simulateLeague(mkArgs())!));
    const lines = new Map([["100", 99]]);
    expect(summarize(simulateLeague(inSeasonArgs({ offseasonLines: lines }))!)).toEqual(summarize(simulateLeague(inSeasonArgs())!));
  });
});

describe("mixSeed", () => {
  it("is repeatable and sensitive to every part", () => {
    expect(mixSeed(1, 2, 3)).toBe(mixSeed(1, 2, 3));
    expect(mixSeed(1, 2, 3)).not.toBe(mixSeed(1, 2, 4));
    expect(mixSeed(1, 2, 3)).not.toBe(mixSeed(3, 2, 1));
  });

  it("gives even first draws from nearby seeds, which the raw generator doesn't", () => {
    const firstDraws = (seedOf: (i: number) => number) =>
      Array.from({ length: 2000 }, (_, i) => createSeededRandom(seedOf(i))());
    const closeToNext = (draws: number[]) =>
      draws.slice(1).filter((d, i) => Math.abs(d - draws[i]) < 0.001).length / (draws.length - 1);
    // Consecutive raw seeds nearly always draw almost the same number, so two players' injury rolls
    // would move together; mixed seeds are as independent as chance would have them.
    expect(closeToNext(firstDraws((i) => 1000 + i))).toBeGreaterThan(0.9);
    const mixed = firstDraws((i) => mixSeed(1000, i));
    expect(closeToNext(mixed)).toBeLessThan(0.01);
    expect(Math.abs(mixed.reduce((a, b) => a + b, 0) / mixed.length - 0.5)).toBeLessThan(0.03);
    // An injury rate of 6.5% should come up about 6.5% of the time.
    const injured = mixed.filter((d) => d < 0.065).length / mixed.length;
    expect(Math.abs(injured - 0.065)).toBeLessThan(0.02);
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Playoff brackets. Ten identical teams, with records far enough apart that the seeds can't change
// in the one week left, so every playoff game is a coin flip and each seed's title odds are simple:
// a seed with a bye needs fewer wins.
// ─────────────────────────────────────────────────────────────────────────

describe("simulateLeague — playoff brackets", () => {
  const TEAMS = 10;
  const POSITIONS = ["QB", "QB", "RB", "RB", "WR", "WR", "WR", "TE"];
  const bracketArgs = (
    playoffTeams: number,
    over: Partial<SimulateLeagueArgs> = {},
    { seedType, strengths }: { seedType?: number; strengths?: number[] } = {},
  ) => {
    const players: Record<string, unknown> = {};
    const projections: { sleeperId: string; fpts: number }[] = [];
    const rosters = Array.from({ length: TEAMS }, (_, t) => {
      const ids = POSITIONS.map((position, slot) => {
        const id = String(1000 + t * 100 + slot);
        players[id] = { player_id: id, full_name: id, position, team: "AAA", age: 25, years_exp: 3, injury_status: null };
        projections.push({ sleeperId: id, fpts: strengths?.[t] ?? 15 });
        return id;
      });
      return { roster_id: t + 1, owner_id: `o${t + 1}`, players: ids, settings: { wins: 0, losses: 0, fpts: 0, ppts: 0 } };
    });
    return mkArgs({
      selectedLeague: {
        league_id: "1234567890",
        roster_positions: ["QB", "RB", "RB", "WR", "WR", "TE", "SUPER_FLEX", "BN"],
        settings: { playoff_week_start: 15, playoff_teams: playoffTeams, playoff_seed_type: seedType },
      } as never,
      rosters: rosters as never,
      players: players as never,
      users: Object.fromEntries(rosters.map((r) => [r.owner_id, r.owner_id])),
      nflState: { week: 14, season_type: "regular" } as never,
      projectionData: projections as never,
      projectionWeek: 14,
      leagueAdjustedFcValues: {},
      leagueAdjustedRedraftValues: {},
      // Roster 1 is the 1 seed, roster 2 the 2 seed, and so on.
      standings: rosters.map((r, i) => ({ roster_id: r.roster_id, wins: 30 - i * 3, losses: i * 3, fpts: 1000, max_pf: 1100 })) as never,
      ...over,
    });
  };
  const titleOdds = (sim: LeagueSimulation) =>
    Array.from({ length: TEAMS }, (_, i) => sim.rowByRosterId.get(i + 1)!.titleOdds);
  const measured = (playoffTeams: number) => {
    const args = bracketArgs(playoffTeams);
    return simulateLeague({ ...args, impact: { trials: 50, historyRosters: args.rosters } })!;
  };

  it.each([
    [4, 0, [25, 25, 25, 25, 0, 0, 0, 0, 0, 0]],
    [6, 2, [25, 25, 12.5, 12.5, 12.5, 12.5, 0, 0, 0, 0]],
    [7, 1, [25, 12.5, 12.5, 12.5, 12.5, 12.5, 12.5, 0, 0, 0]],
    [8, 0, [12.5, 12.5, 12.5, 12.5, 12.5, 12.5, 12.5, 12.5, 0, 0]],
    [10, 6, [12.5, 12.5, 12.5, 12.5, 12.5, 12.5, 6.2, 6.2, 6.2, 6.2]],
  ])("%i playoff teams: %i byes, and every seed has its fair chance", (playoffTeams, byes, expected) => {
    const sim = measured(playoffTeams);
    expect(sim.byeTeams).toBe(byes);
    expect(titleOdds(sim)).toEqual(expected);
  });

  describe("bracket type", () => {
    // Seeds 1 and 2 are equals, 4 and 5 are strong, 3 and 6 are weak. In a fixed bracket the 1 seed
    // always draws the strong 4/5 winner and the 2 seed the weak 3/6 winner, so the 2 seed has the
    // easier road. Re-seeded, the 1 seed draws whoever's lowest: the strong team when 3 beats 6, the
    // weak one when 6 beats 3. Those even out, so the two top seeds have the same chance.
    const strengths = [20, 20, 10, 25, 25, 10, 10, 10, 10, 10];
    const exact = (seedType: number) => {
      const args = bracketArgs(6, {}, { seedType, strengths });
      return titleOdds(simulateLeague({ ...args, impact: { trials: 50, historyRosters: args.rosters } })!);
    };

    it("re-seeded (1): the best seed left plays the worst", () => {
      const odds = exact(1);
      expect(Math.abs(odds[0] - odds[1])).toBeLessThanOrEqual(0.1);
    });

    it("fixed (0): the 1 seed draws the 4/5 winner, the 2 seed the 3/6 winner", () => {
      const odds = exact(0);
      expect(odds[1] - odds[0]).toBeGreaterThan(3);
    });

    it("both brackets are a real share of 100", () => {
      [0, 1].forEach((seedType) => {
        expect(Math.abs(exact(seedType).reduce((sum, odds) => sum + odds, 0) - 100)).toBeLessThan(0.5);
      });
    });

    it("playing a fixed bracket out agrees", () => {
      const RUNS = 12; // 3,000 seasons
      const totals = Array.from({ length: TEAMS }, () => 0);
      for (let salt = 0; salt < RUNS; salt++) {
        titleOdds(simulateLeague(bracketArgs(6, { simSalt: salt * 61 + 2 }, { seedType: 0, strengths }))!)
          .forEach((odds, i) => { totals[i] += odds / RUNS; });
      }
      exact(0).forEach((odds, i) => expect(Math.abs(totals[i] - odds)).toBeLessThan(3));
      expect(totals[1] - totals[0]).toBeGreaterThan(1);
    }, 30000);

    it("a fixed 7-team bracket: 1 bye, then 2 v 7, 3 v 6, 4 v 5, as The Dynasty League really played", () => {
      const args = bracketArgs(7, {}, { seedType: 0 });
      const sim = simulateLeague({ ...args, impact: { trials: 50, historyRosters: args.rosters } })!;
      expect(sim.byeTeams).toBe(1);
      expect(titleOdds(sim)).toEqual([25, 12.5, 12.5, 12.5, 12.5, 12.5, 12.5, 0, 0, 0]);
    });
  });

  // 12/08: a playoff round is played by who Sleeper projects that week. bracketArgs is the last regular-season week
  // (14) of a league whose playoffs start in week 15, the seeding already settled (three wins between neighbors),
  // every player worth 15, so a team's title chance is its bracket alone. Roster t's players are 1000 + t × 100 + k;
  // k = 0 (QB), 2 (RB), 4 (WR) are three of its seven starters.
  describe("who plays each round", () => {
    const WEEKS = [14, 15, 16, 17];
    const three = (t: number) => [0, 2, 4].map((k) => String(1000 + t * 100 + k));
    /** Every player projected 15 every week, except `ids`, who are projected only in `inWeeks`. */
    const weekly = (ids: string[], inWeeks: number[], weeks = WEEKS) => {
      const all = Object.keys(bracketArgs(4).players);
      return Object.fromEntries(weeks.map((week) => [week, Object.fromEntries(
        all.filter((id) => !ids.includes(id) || inWeeks.includes(week)).map((id) => [id, 15] as const),
      )]));
    };
    /** `ids` aren't projected in `weeks`' first week: Sleeper's this-week projections don't list them either. */
    const run = (playoffTeams: number, ids: string[], inWeeks: number[], over: Partial<SimulateLeagueArgs> = {}, weeks = WEEKS) => {
      const args = bracketArgs(playoffTeams);
      return {
        ...args,
        projectionData: (args.projectionData as { sleeperId: string }[]).filter((p) => !ids.includes(p.sleeperId) || inWeeks.includes(14)) as never,
        weeklyProjections: weekly(ids, inWeeks, weeks),
        ...over,
      };
    };
    const exact = (args: SimulateLeagueArgs) => simulateLeague({ ...args, impact: { trials: 50, historyRosters: args.rosters } })!;

    it("a player on bye in the last regular-season week plays in the bracket", () => {
      const sim = exact(run(4, three(0), [15, 16, 17]));
      const row = sim.rowByRosterId.get(1)!;
      // The team is whole (7 starters × 15) and so is its title chance, but this week it fields five.
      expect(row.lineupScore).toBeCloseTo(105, 6);
      expect(titleOdds(sim)).toEqual([25, 25, 25, 25, 0, 0, 0, 0, 0, 0]);
      expect(row.upcomingSchedule[0].week).toBe(14);
      expect(row.upcomingSchedule[0].projectedPoints).toBeCloseTo(75, 6);
    });

    it("without the playoff weeks' projections he is still left out of it, as before", () => {
      const sim = exact(run(4, three(0), [15, 16, 17], {}, [14]));
      expect(sim.rowByRosterId.get(1)!.lineupScore).toBeCloseTo(75, 6);
      expect(titleOdds(sim)[0]).toBeLessThan(5);
    });

    it("a fill-in who only plays this week isn't there for the bracket", () => {
      const sim = exact(run(4, three(1), [14]));
      expect(sim.rowByRosterId.get(2)!.lineupScore).toBeCloseTo(105, 6);
      expect(titleOdds(sim)[1]).toBeLessThan(5);
      expect(titleOdds(sim).reduce((sum, odds) => sum + odds, 0)).toBeCloseTo(100, 0);
    });

    it("a player back for the final counts there and not in the round before it", () => {
      const out = titleOdds(exact(run(4, three(2), [14])))[2];
      const backForFinal = titleOdds(exact(run(4, three(2), [16])))[2];
      const healthy = titleOdds(exact(run(4, [], [])))[2];
      expect(healthy).toBe(25);
      expect(backForFinal).toBeGreaterThan(out);
      expect(backForFinal).toBeLessThan(healthy - 10);
    });

    it("a team with a first-round bye doesn't miss a player who is only out that week", () => {
      // Six playoff teams: seeds 1 and 2 sit out week 15. Seed 3 plays it, and misses the same absence.
      expect(titleOdds(exact(run(6, three(0), [14, 16, 17])))[0]).toBe(25);
      expect(titleOdds(exact(run(6, three(2), [14, 16, 17])))[2]).toBeLessThan(5);
    });

    it("a round whose week has no projections is played by the whole team", () => {
      // Week 15 is in hand and week 16 isn't: out in week 15 costs the first round, and the final is read whole.
      const sim = exact(run(4, three(2), [14, 16], {}, [14, 15]));
      const odds = titleOdds(sim)[2];
      expect(odds).toBeGreaterThan(0);
      expect(odds).toBeLessThan(15);
    });

    // 12/09: a measurement keeps what each team fields in the two parts of what is left of the season (the title
    // guide is fitted on them). The full lineup (lineupScore, 105) is neither for a player who plays only some weeks.
    describe("what a measurement keeps of the two parts (fielded)", () => {
      it("on bye this week, back for the bracket: the regular-season week is short, the rounds are whole", () => {
        const sim = exact(run(4, three(0), [15, 16, 17]));
        expect(sim.fielded!.get(1)!.regular).toBeCloseTo(75, 6);
        expect(sim.fielded!.get(1)!.bracket).toBeCloseTo(105, 6);
        expect(sim.fielded!.get(2)!.regular).toBeCloseTo(105, 6);
        expect(sim.fielded!.get(2)!.bracket).toBeCloseTo(105, 6);
      });

      it("a fill-in who only plays this week: the week is whole, the rounds are short", () => {
        const sim = exact(run(4, three(1), [14]));
        expect(sim.rowByRosterId.get(2)!.lineupScore).toBeCloseTo(105, 6);
        expect(sim.fielded!.get(2)!.regular).toBeCloseTo(105, 6);
        expect(sim.fielded!.get(2)!.bracket).toBeCloseTo(75, 6);
      });

      it("back for the final alone: each round counts once", () => {
        // Four playoff teams play weeks 15 and 16: short in week 14 and in the first round, whole in the final.
        const sim = exact(run(4, three(2), [16]));
        expect(sim.fielded!.get(3)!.regular).toBeCloseTo(75, 6);
        expect(sim.fielded!.get(3)!.bracket).toBeCloseTo((75 + 105) / 2, 6);
      });

      it("a normal run keeps none, and it changes no odds", () => {
        const args = run(4, three(2), [16]);
        expect(simulateLeague(args)!.fielded).toBeUndefined();
        expect(titleOdds(exact(args)).reduce((sum, odds) => sum + odds, 0)).toBeCloseTo(100, 0);
      });
    });

    it("playing the brackets out agrees with the exact share", () => {
      const RUNS = 12; // 3,000 seasons
      const totals = Array.from({ length: TEAMS }, () => 0);
      for (let salt = 0; salt < RUNS; salt++) {
        titleOdds(simulateLeague(run(4, three(2), [16], { simSalt: salt * 47 + 3 }))!).forEach((odds, i) => { totals[i] += odds / RUNS; });
      }
      titleOdds(exact(run(4, three(2), [16]))).forEach((odds, i) => expect(Math.abs(totals[i] - odds)).toBeLessThan(3));
    }, 30000);
  });

  // 12/09: from a league's first playoff week the run is Sleeper's bracket from where it stands. bracketArgs with
  // the week moved on: roster 1 is the 1 seed, …, the brackets are Sleeper's own shapes (match 1 is 4 v 5, match 2
  // is 6 v 3, the two byes wait in matches 3 and 4).
  describe("in the playoffs, from Sleeper's bracket", () => {
    const linked = (reseeded = false): BracketMatch[] => [
      { m: 1, r: 1, w: null, l: null, t1: 4, t2: 5 },
      { m: 2, r: 1, w: null, l: null, t1: 6, t2: 3 },
      { m: 3, r: 2, w: null, l: null, t1: 1, t2: null, ...(reseeded ? {} : { t2_from: { w: 1 } }) },
      { m: 4, r: 2, w: null, l: null, t1: 2, t2: null, ...(reseeded ? {} : { t2_from: { w: 2 } }) },
      { m: 5, r: 2, p: 5, w: null, l: null, t1: null, t2: null, ...(reseeded ? {} : { t1_from: { l: 1 }, t2_from: { l: 2 } }) },
      { m: 6, r: 3, p: 1, w: null, l: null, t1: null, t2: null, t1_from: { w: 3 }, t2_from: { w: 4 } },
      { m: 7, r: 3, p: 3, w: null, l: null, t1: null, t2: null, t1_from: { l: 3 }, t2_from: { l: 4 } },
    ];
    const decided = (results: Record<number, [number, number]>, reseeded = false): BracketMatch[] =>
      linked(reseeded).map((match) => (results[match.m!] ? { ...match, w: results[match.m!][0], l: results[match.m!][1] } : match));
    const FIRST_ROUND: Record<number, [number, number]> = { 1: [5, 4], 2: [3, 6] };
    const SEMIS: Record<number, [number, number]> = { ...FIRST_ROUND, 3: [1, 5], 4: [2, 3], 5: [4, 6] };
    const inWeek = (week: number, winnersBracket: BracketMatch[] | null, over: Partial<SimulateLeagueArgs> = {}, opts: { seedType?: number; strengths?: number[] } = {}) =>
      bracketArgs(6, { nflState: { week, season_type: "regular" } as never, projectionWeek: week, winnersBracket, ...over }, opts);
    const exact = (args: SimulateLeagueArgs) => simulateLeague({ ...args, impact: { trials: 50, historyRosters: args.rosters } })!;
    const row = (sim: LeagueSimulation, rosterId: number) => sim.rowByRosterId.get(rosterId)!;

    it("the first playoff week: the bracket's teams are in, the byes are its byes, every seed has its fair chance", () => {
      const sim = exact(inWeek(15, linked()));
      expect(titleOdds(sim)).toEqual([25, 25, 12.5, 12.5, 12.5, 12.5, 0, 0, 0, 0]);
      expect(sim.rows.map((r) => r.playoffOdds).sort((a, b) => b - a)).toEqual([100, 100, 100, 100, 100, 100, 0, 0, 0, 0]);
      expect([1, 2, 3, 7].map((id) => row(sim, id).byeOdds)).toEqual([100, 100, 0, 0]);
      expect(sim.playoffs).toEqual({ rounds: 3, round: 1, champion: null });
      expect(row(sim, 4).playoffStatus).toBe("alive");
      expect(row(sim, 7).playoffStatus).toBeUndefined();
      // A measurement's two parts: no regular-season week is left, the bracket is the lineup in the games' weeks.
      expect(sim.fielded!.get(1)).toEqual({ regular: null, bracket: row(sim, 1).lineupScore });
    });

    it("plays the bracket out many more times than a season, and nothing of the regular season again", () => {
      const sim = simulateLeague(inWeek(15, linked()))!;
      // The fewer games left, the more brackets: seven games, the semifinals on (five), the last week (two).
      expect(sim.simCount).toBe(1000);
      expect([7, 5, 2, 0].map(playoffSimCount)).toEqual([1000, 1400, 3000, 3000]);
      expect(simulateLeague(inWeek(17, decided(SEMIS)))!.simCount).toBe(3000);
      // Records are final: expected wins are the real ones, and the finish is the seed.
      expect(row(sim, 1).expectedWins).toBe(30);
      expect([1, 2, 3, 4, 5, 6, 7].map((id) => row(sim, id).projectedFinish)).toEqual([1, 2, 3, 4, 5, 6, 7]);
      [25, 25, 12.5, 12.5, 12.5, 12.5].forEach((expected, i) => expect(Math.abs(titleOdds(sim)[i] - expected)).toBeLessThan(3.5));
    });

    it("a team knocked out stays out: no title odds in the week after", () => {
      const sim = exact(inWeek(16, decided(FIRST_ROUND)));
      expect(titleOdds(sim)).toEqual([25, 25, 25, 0, 25, 0, 0, 0, 0, 0]);
      expect(sim.playoffs).toEqual({ rounds: 3, round: 2, champion: null });
      expect([row(sim, 4).playoffStatus, row(sim, 4).playoffOutRound]).toEqual(["out", 1]);
      expect(row(sim, 5).playoffStatus).toBe("alive");
      const playedOut = simulateLeague(inWeek(16, decided(FIRST_ROUND)))!;
      expect(titleOdds(playedOut)[3]).toBe(0);
      expect(titleOdds(playedOut)[5]).toBe(0);
      expect(titleOdds(playedOut).reduce((sum, odds) => sum + odds, 0)).toBeCloseTo(100, 0);
    });

    it("without the bracket the old reading stands: the whole bracket again from the seeding", () => {
      const sim = exact(inWeek(16, null));
      expect(titleOdds(sim)).toEqual([25, 25, 12.5, 12.5, 12.5, 12.5, 0, 0, 0, 0]);
      expect(sim.playoffs).toBeUndefined();
      // A bracket Sleeper hasn't set (a first round with no teams) is no bracket.
      const unset = linked().map((match) => (match.r === 1 ? { ...match, t1: null, t2: null } : match));
      expect(titleOdds(exact(inWeek(16, unset)))).toEqual([25, 25, 12.5, 12.5, 12.5, 12.5, 0, 0, 0, 0]);
    });

    it("before the playoffs the bracket isn't read: Sleeper fills it in with the seeds as they stand that day", () => {
      const withBracket = summarize(simulateLeague(bracketArgs(6, { winnersBracket: decided(FIRST_ROUND) }))!);
      expect(withBracket).toEqual(summarize(simulateLeague(bracketArgs(6))!));
    });

    it("the final: two teams left, and the third-place game doesn't touch the title", () => {
      const sim = exact(inWeek(17, decided(SEMIS)));
      expect(titleOdds(sim)).toEqual([50, 50, 0, 0, 0, 0, 0, 0, 0, 0]);
      expect(sim.playoffs).toEqual({ rounds: 3, round: 3, champion: null });
      expect(row(sim, 3).playoffStatus).toBe("out");
      expect(row(sim, 3).playoffOutRound).toBe(2);
      // The preview is the bracket's games this week: the final and the game for third.
      expect(sim.weeklyMatchups.map((w) => [w.week, w.source, w.matchups.map((m) => `${m.aRosterId}v${m.bRosterId}`)])).toEqual([[17, "playoffs", ["1v2", "5v3"]]]);
      expect(row(sim, 1).currentOpponent).toBe("o2");
      expect(row(sim, 1).currentWeekWinProb).toBeCloseTo(0.5, 6);
    });

    it("a stronger finalist is the favorite, and the played-out brackets say the same as the game's own odds", () => {
      const strengths = [22, 15, 15, 15, 15, 15, 15, 15, 15, 15];
      const measured = exact(inWeek(17, decided(SEMIS), {}, { strengths }));
      const sim = simulateLeague(inWeek(17, decided(SEMIS), {}, { strengths }))!;
      expect(titleOdds(measured)[0]).toBeGreaterThan(70);
      expect(Math.abs(titleOdds(sim)[0] - titleOdds(measured)[0])).toBeLessThan(4);
      // This week's odds for the final are the share of the brackets played out that team won: the title odds.
      expect(row(sim, 1).currentWeekWinProb! * 100).toBeCloseTo(titleOdds(sim)[0], 0);
    });

    it("the season over: the champion reads 100, and the draft order's back end is settled", () => {
      const sim = simulateLeague(inWeek(18, decided({ ...SEMIS, 6: [2, 1], 7: [5, 3] })))!;
      expect(titleOdds(sim)).toEqual([0, 100, 0, 0, 0, 0, 0, 0, 0, 0]);
      expect(sim.playoffs).toEqual({ rounds: 3, round: null, champion: 2 });
      expect(row(sim, 2).playoffStatus).toBe("champion");
      expect(row(sim, 1).playoffStatus).toBe("out");
      // Ten teams: the champion picks 10th, the runner-up 9th, third place 8th, … sixth place 5th.
      const slot = (rosterId: number) => row(sim, rosterId).slotProbabilities.findIndex((p) => p === 1);
      expect([2, 1, 5, 3, 4, 6].map(slot)).toEqual([10, 9, 8, 7, 6, 5]);
      expect(sim.weeklyMatchups).toEqual([]);
    });

    it("a round Sleeper hasn't settled yet is decided from that week's scores", () => {
      // Week 16, the bracket still blank, but week 15's scores are in: 5 beat 4 and 3 beat 6.
      const week15 = mkMatchups(15, [0, 0, 120, 95, 110, 90, 0, 0, 0, 0]);
      const sim = exact(inWeek(16, linked(), { leagueWeeklyMatchups: { "1234567890": [week15] } }));
      expect(titleOdds(sim)).toEqual([25, 25, 25, 0, 25, 0, 0, 0, 0, 0]);
      expect(sim.playoffs?.round).toBe(2);
      // Two-week rounds: a week's scores aren't the round's, so nothing is decided from them.
      const twoWeek = inWeek(16, linked(), { leagueWeeklyMatchups: { "1234567890": [week15] } });
      const settings = { ...(twoWeek.selectedLeague as { settings: object }).settings, playoff_round_type: 2 };
      const late = exact({ ...twoWeek, selectedLeague: { ...twoWeek.selectedLeague, settings } as never });
      expect(titleOdds(late)).toEqual([25, 25, 12.5, 12.5, 12.5, 12.5, 0, 0, 0, 0]);
    });

    it("re-seeded: the 1 seed draws the worst seed left, so two equal top seeds have the same chance", () => {
      const strengths = [20, 20, 10, 25, 25, 10, 10, 10, 10, 10];
      const reseeded = titleOdds(exact(inWeek(15, linked(true), {}, { seedType: 1, strengths })));
      expect(Math.abs(reseeded[0] - reseeded[1])).toBeLessThanOrEqual(0.1);
      const fixed = titleOdds(exact(inWeek(15, linked(), {}, { seedType: 0, strengths })));
      expect(fixed[1] - fixed[0]).toBeGreaterThan(3);
      [reseeded, fixed].forEach((odds) => expect(odds.reduce((sum, o) => sum + o, 0)).toBeCloseTo(100, 0));
    });

    describe("each game is played by who is projected that week", () => {
      const three = (t: number) => [0, 2, 4].map((k) => String(1000 + t * 100 + k));
      /** Every player projected 15 in weeks 15–17, except `ids`, who are projected only in `inWeeks`. */
      const weekly = (ids: string[], inWeeks: number[]) => {
        const all = Object.keys(bracketArgs(6).players);
        return Object.fromEntries([15, 16, 17].map((week) => [week, Object.fromEntries(
          all.filter((id) => !ids.includes(id) || inWeeks.includes(week)).map((id) => [id, 15] as const),
        )]));
      };
      const run = (week: number, bracket: BracketMatch[], ids: string[], inWeeks: number[]) => {
        const args = inWeek(week, bracket);
        return exact({
          ...args,
          projectionData: (args.projectionData as { sleeperId: string }[]).filter((p) => !ids.includes(p.sleeperId) || inWeeks.includes(week)) as never,
          weeklyProjections: weekly(ids, inWeeks),
        });
      };

      it("a bye team missing players only in the week it sits out loses nothing", () => {
        expect(titleOdds(run(15, linked(), three(0), [16, 17]))[0]).toBe(25);
      });

      it("missing them in its semifinal costs it the title", () => {
        const odds = titleOdds(run(15, linked(), three(0), [15, 17]));
        expect(odds[0]).toBeLessThan(5);
        expect(odds.reduce((sum, o) => sum + o, 0)).toBeCloseTo(100, 0);
      });

      it("a first-round team missing players this week is the underdog now and whole again if it gets through", () => {
        const odds = titleOdds(run(15, linked(), three(3), [16, 17]));
        expect(odds[3]).toBeGreaterThan(0);
        expect(odds[3]).toBeLessThan(3);
        expect(odds[4]).toBeGreaterThan(20);
      });

      it("a player gone for the rest of the playoffs is off the team", () => {
        const sim = run(16, decided(FIRST_ROUND), three(0), []);
        expect(row(sim, 1).lineupScore).toBeCloseTo(75, 6);
        expect(titleOdds(sim)[0]).toBeLessThan(5);
      });
    });

    it("points already scored this week count: a final that is over is settled", () => {
      // Week 17, the final 1 v 2, every NFL game done: roster 1's starters scored 30 each, roster 2's 10 each.
      const starters = (t: number) => [0, 2, 3, 4, 5, 7, 1].map((k) => String(1000 + t * 100 + k));
      const everyone = (t: number) => Array.from({ length: 8 }, (_, k) => String(1000 + t * 100 + k));
      const entry = (t: number, each: number) => ({
        matchup_id: 1, roster_id: t + 1, custom_points: null, points: each * 7,
        starters: starters(t), starters_points: starters(t).map(() => each),
        players: everyone(t), players_points: Object.fromEntries(everyone(t).map((id) => [id, each])),
      });
      const week17 = { week: 17, matchups: [entry(0, 30), entry(1, 10)] as never };
      const games = { AAA: { kickoffAt: 0, state: "Final" } as TeamGameState };
      const over = { leagueWeeklyMatchups: { "1234567890": [week17] }, currentWeekGames: games };
      expect(titleOdds(exact(inWeek(17, decided(SEMIS), over)))).toEqual([100, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
      expect(titleOdds(simulateLeague(inWeek(17, decided(SEMIS), over))!)).toEqual([100, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    });

    it("playing the bracket out agrees with the exact share", () => {
      const strengths = [18, 15, 12, 20, 16, 14, 10, 10, 10, 10];
      const measured = titleOdds(exact(inWeek(15, linked(), {}, { strengths })));
      const sim = titleOdds(simulateLeague(inWeek(15, linked(), {}, { strengths }))!);
      // These rosters have one bench player for seven starters, so an injury roll is rarely covered and the played-out
      // games are more spread out than a real league's, which the exact share's spread is fitted to
      // (BRACKET_SPREAD_SCALE): the two agree on the order and within a few points, not to the point.
      measured.forEach((odds, i) => expect(Math.abs(sim[i] - odds)).toBeLessThan(7));
      const order = (odds: number[]) => odds.map((o, i) => [o, i]).sort((a, b) => b[0] - a[0]).slice(0, 3).map(([, i]) => i);
      expect(order(sim)).toEqual(order(measured));
      expect(measured.reduce((sum, o) => sum + o, 0)).toBeCloseTo(100, 0);
    });

    it("a trade measured in the playoffs moves only the teams it touches, on the same dice", () => {
      const args = inWeek(16, decided(FIRST_ROUND));
      const impact = { trials: 50, historyRosters: args.rosters };
      const before = simulateLeague({ ...args, impact })!;
      // Roster 1 gives two starters to roster 7 (out of the playoffs) for nothing: six players for seven slots.
      const after = simulateLeague({ ...args, rosters: buildRostersWithTrade(args.rosters, 1, 7, ["1000", "1002"], []), impact })!;
      expect(titleOdds(after)[0]).toBeLessThan(titleOdds(before)[0]);
      expect(titleOdds(after)[3]).toBe(0);
      expect(titleOdds(after).reduce((sum, o) => sum + o, 0)).toBeCloseTo(100, 0);
    });
  });

  it("7 playoff teams: only the 1 seed sits out the first round", () => {
    const sim = simulateLeague(bracketArgs(7))!;
    expect(sim.rowByRosterId.get(1)!.byeOdds).toBe(100);
    expect(sim.rowByRosterId.get(2)!.byeOdds).toBe(0);
  });

  it("7 playoff teams: playing the brackets out agrees, and no seed is dropped without a game", () => {
    const RUNS = 12; // 3,000 seasons
    const totals = Array.from({ length: TEAMS }, () => 0);
    for (let salt = 0; salt < RUNS; salt++) {
      titleOdds(simulateLeague(bracketArgs(7, { simSalt: salt * 53 + 1 }))!).forEach((odds, i) => { totals[i] += odds / RUNS; });
    }
    [25, 12.5, 12.5, 12.5, 12.5, 12.5, 12.5, 0, 0, 0].forEach((expected, i) => {
      expect(Math.abs(totals[i] - expected)).toBeLessThan(3);
    });
    expect(totals[4]).toBeGreaterThan(8); // the 5 seed, the one the old bracket eliminated
  }, 30000);
});
