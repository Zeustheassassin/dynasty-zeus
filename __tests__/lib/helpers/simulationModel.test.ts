import { describe, it, expect } from "vitest";
import {
  simulateLeague, modelHistWeight, MODEL_HIST_MIN_WEEKS, MODEL_HIST_WEIGHT, buildRostersWithTrade,
  type SimulateLeagueArgs, type PoolPlayer,
} from "@/lib/helpers/simulation";
import type { SimLeagueModel } from "@/lib/projections/simModel";
import type { DrawSet } from "@/lib/projections/lineupSim";
import type { SleeperMatchup } from "@/lib/types";
import { mixSeed } from "@/lib/helpers/math";

// Stage 13: the Simulator on the projection model. A fake SimLeagueModel stands in for the simulated games (the real
// one is tested in simModel.test.ts): each player's line, his points per simulated game around it, and whether he plays.

const POS = ["QB", "RB", "RB", "WR", "WR", "TE", "WR"];
const N_TEAMS = 4;
const SIMS = 400;

function fixture() {
  const players: Record<string, unknown> = {};
  const rosters: unknown[] = [];
  let idx = 0;
  for (let r = 1; r <= N_TEAMS; r++) {
    const ids: string[] = [];
    for (const position of POS) {
      const id = `p${idx}`;
      ids.push(id);
      players[id] = { player_id: id, full_name: id, position, team: `T${idx % 8}`, age: 25, years_exp: 3, injury_status: null };
      idx++;
    }
    rosters.push({ roster_id: r, owner_id: `o${r}`, players: ids, settings: { wins: 0, losses: 0, fpts: 0, ppts: 0 } });
  }
  return { players, rosters };
}

const mk = (week: number, pts: number[]): { week: number; matchups: SleeperMatchup[] } => ({
  week,
  matchups: pts.map((p, i) => ({
    matchup_id: Math.floor(i / 2) + 1, roster_id: i + 1, points: p, custom_points: null,
    starters: [], players: [], starters_points: [], players_points: {},
  })),
});

function args(over: Partial<SimulateLeagueArgs> = {}): SimulateLeagueArgs {
  const f = fixture();
  return {
    selectedLeague: {
      league_id: "777", roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "BN", "BN"],
      settings: { playoff_week_start: 9, playoff_teams: 2 },
    } as never,
    rosters: f.rosters as never,
    players: f.players as never,
    // A season no durability file is built for, so the injury roll is the plain fitted rate.
    nflState: { season: "2099", week: 5, season_type: "regular" } as never,
    projectionData: [],
    projectionWeek: 5,
    playerStats: null,
    leagueWeeklyMatchups: { 777: [1, 2, 3, 4, 5, 6, 7, 8].map((w) => mk(w, w < 5 ? [100, 100, 100, 100] : [0, 0, 0, 0])) },
    standings: [],
    users: { o1: "A", o2: "B", o3: "C", o4: "D" },
    leagueAdjustedFcValues: {},
    leagueAdjustedRedraftValues: {},
    projectedRookiesByRoster: new Map<number, PoolPlayer[]>(),
    weeklyProjections: null,
    currentWeekGames: null,
    simSalt: 1,
    ...over,
  };
}

/** A fake model: `line(id)` points given he plays (null: no line), `sits(id)` = never plays this week. */
function fakeModel(line: (id: string) => number | null, sits: (id: string) => boolean = () => false, week = 5): SimLeagueModel {
  // Independent per player and simulated game, mean 1.
  const shape = (id: string, s: number) => {
    let h = 0;
    for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
    return 0.4 + 1.2 * (mixSeed(h, s) / 2 ** 32);
  };
  const sets = new Map<string, DrawSet | null>();
  return {
    week,
    currentLine: (id) => line(id),
    current: (id) => {
      const l = line(id);
      if (l == null) return null;
      if (!sets.has(id)) {
        const pts = new Float32Array(SIMS), played = new Uint8Array(SIMS);
        for (let s = 0; s < SIMS; s++) { played[s] = sits(id) ? 0 : 1; pts[s] = played[s] ? l * shape(id, s) : 0; }
        sets.set(id, { pts, played });
      }
      return sets.get(id)!;
    },
    laterLine: (id) => line(id),
    later: (id) => {
      const l = line(id);
      if (l == null) return null;
      return Float32Array.from({ length: SIMS }, (_, s) => l * shape(id, s + 1));
    },
    weekScale: () => 1,
    weekLine: () => null,
  };
}

const evenLines = (id: string) => 10 + (Number(id.slice(1)) % 7);

describe("simulateLeague on the projection model (stage 13)", () => {
  it("says which projections it used and counts starters the model has no line for", () => {
    const sim = simulateLeague(args({ model: fakeModel((id) => (id === "p0" ? null : evenLines(id))) }))!;
    expect(sim.projectionSource).toBe("model");
    // p0 (team 1's only QB) reads the consensus chain (nothing here: 0), but the QB slot still seats him.
    expect(sim.modelFallbackStarters).toBe(1);
    expect(simulateLeague(args())!.projectionSource).toBe("consensus");
  });

  it("is deterministic for the same inputs and seed", () => {
    const a = simulateLeague(args({ model: fakeModel(evenLines) }))!;
    const b = simulateLeague(args({ model: fakeModel(evenLines) }))!;
    expect(a.rows.map((r) => [r.rosterId, r.playoffOdds, r.expectedWins])).toEqual(b.rows.map((r) => [r.rosterId, r.playoffOdds, r.expectedWins]));
  });

  it("reads strengths from the model's lines, not the consensus", () => {
    // The consensus says team 4 is best; the model says team 1.
    const projectionData = Object.keys(fixture().players).map((id) => ({ sleeperId: id, fpts: Number(id.slice(1)) >= 21 ? 30 : 5 })) as never;
    const strong = (id: string) => (Number(id.slice(1)) < 7 ? 25 : 8);
    const sim = simulateLeague(args({ projectionData, model: fakeModel(strong) }))!;
    const r1 = sim.rowByRosterId.get(1)!, r4 = sim.rowByRosterId.get(4)!;
    expect(r1.expectedWins).toBeGreaterThan(r4.expectedWins);
    expect(r1.playoffOdds).toBeGreaterThan(80);
    const consensus = simulateLeague(args({ projectionData }))!;
    expect(consensus.rowByRosterId.get(4)!.expectedWins).toBeGreaterThan(consensus.rowByRosterId.get(1)!.expectedWins);
  });

  it("a starter who sits in every simulated game this week costs his team that week", () => {
    // Team 1's QB (p0) is its only QB: sitting this week leaves the QB slot empty for week 5.
    const plays = simulateLeague(args({ model: fakeModel(evenLines) }))!;
    const sits = simulateLeague(args({ model: fakeModel(evenLines, (id) => id === "p0") }))!;
    expect(sits.rowByRosterId.get(1)!.expectedWins).toBeLessThan(plays.rowByRosterId.get(1)!.expectedWins);
    // His team's max PF loses about his line for the week (10 points).
    const lost = plays.rowByRosterId.get(1)!.projectedMaxPf - sits.rowByRosterId.get(1)!.projectedMaxPf;
    expect(lost).toBeGreaterThan(6);
    expect(lost).toBeLessThan(14);
  });

  it("keeps the team's simulated spread and blends 30% toward its past mean from 2 weeks played", () => {
    expect(modelHistWeight(MODEL_HIST_MIN_WEEKS - 1)).toBe(0);
    expect(modelHistWeight(MODEL_HIST_MIN_WEEKS)).toBe(MODEL_HIST_WEIGHT);
    expect(modelHistWeight(12)).toBe(MODEL_HIST_WEIGHT);
    const sim = simulateLeague(args({ model: fakeModel(evenLines) }))!;
    const row = sim.rowByRosterId.get(1)!;
    // Raw lineup: QB + RB + WR + TE + FLEX from team 1's lines; past mean 100.
    const ids = ["p0", "p1", "p2", "p3", "p4", "p5", "p6"];
    const byPos = (pos: string) => ids.filter((_, i) => POS[i] === pos).map(evenLines).sort((a, b) => b - a);
    const rb = byPos("RB"), wr = byPos("WR");
    const raw = byPos("QB")[0] + rb[0] + wr[0] + byPos("TE")[0] + Math.max(rb[1], wr[1]);
    expect(row.lineupScore).toBeCloseTo(raw * 0.7 + 100 * 0.3, 5);
    // Not the consensus floor of 8 and not the past scores' SD (0 here): the draws' spread.
    expect(row.weeklyStdDev).toBeGreaterThan(0);
    expect(row.weeklyStdDev).toBeLessThan(raw);
  });

  it("is ignored in the offseason", () => {
    const sim = simulateLeague(args({ nflState: { season: "2099", week: 0, season_type: "off" } as never, model: fakeModel(evenLines) }))!;
    expect(sim.projectionSource).toBe("consensus");
    expect(sim.simulationMode).toBe("offseason");
  });

  it("measures a do-nothing trade as no change", () => {
    const base = args({ model: fakeModel(evenLines) });
    const impact = { trials: 120, historyRosters: base.rosters };
    const before = simulateLeague({ ...base, impact })!;
    const after = simulateLeague({ ...base, rosters: buildRostersWithTrade(base.rosters, 1, 2, [], []), impact })!;
    expect(after.rows.map((r) => [r.rosterId, r.playoffOdds, r.titleOdds])).toEqual(before.rows.map((r) => [r.rosterId, r.playoffOdds, r.titleOdds]));
  });

  it("a player on bye in the last regular-season week plays in the playoffs (12/08)", () => {
    // Week 8 of 8, teams 1 and 2 already in the two-team playoffs (week 9). Team 1's only QB, its best player, is
    // on bye: no line this week, his newest line for later, and Sleeper projects him in week 9 alone.
    const ids = Object.keys(fixture().players);
    const line = (id: string) => (id === "p0" ? 40 : evenLines(id));
    const base = fakeModel(line, () => false, 8);
    const model: SimLeagueModel = {
      ...base,
      currentLine: (id) => (id === "p0" ? null : base.currentLine(id)),
      current: (id) => (id === "p0" ? null : base.current(id)),
    };
    const week = (noQb: boolean) => Object.fromEntries(ids.filter((id) => !(noQb && id === "p0")).map((id) => [id, 10] as const));
    const last = (weeklyProjections: SimulateLeagueArgs["weeklyProjections"]) => simulateLeague(args({
      nflState: { season: "2099", week: 8, season_type: "regular" } as never,
      projectionWeek: 8,
      leagueWeeklyMatchups: { 777: [1, 2, 3, 4, 5, 6, 7, 8].map((w) => mk(w, w < 8 ? [100, 100, 100, 100] : [0, 0, 0, 0])) },
      standings: [7, 6, 1, 0].map((wins, i) => ({ roster_id: i + 1, wins, losses: 7 - wins, fpts: 700, max_pf: 800 })) as never,
      model, weeklyProjections,
    }))!;
    const withPlayoffWeek = last({ 8: week(true), 9: week(false) });
    const regularOnly = last({ 8: week(true) });
    const r1 = withPlayoffWeek.rowByRosterId.get(1)!;
    expect(r1.playoffOdds).toBe(100);
    // He is part of the team again, and the final is played with him; this week still isn't.
    expect(r1.lineupScore).toBeGreaterThan(regularOnly.rowByRosterId.get(1)!.lineupScore + 15);
    expect(r1.titleOdds).toBeGreaterThan(regularOnly.rowByRosterId.get(1)!.titleOdds + 15);
    expect(r1.upcomingSchedule[0].projectedPoints).toBeLessThan(r1.lineupScore - 15);
  });

  it("a player out for the playoff week sits the final on the model too (12/08)", () => {
    const ids = Object.keys(fixture().players);
    const line = (id: string) => (id === "p0" ? 40 : evenLines(id));
    const week = (noQb: boolean) => Object.fromEntries(ids.filter((id) => !(noQb && id === "p0")).map((id) => [id, 10] as const));
    const last = (weeklyProjections: SimulateLeagueArgs["weeklyProjections"]) => simulateLeague(args({
      nflState: { season: "2099", week: 8, season_type: "regular" } as never,
      projectionWeek: 8,
      leagueWeeklyMatchups: { 777: [1, 2, 3, 4, 5, 6, 7, 8].map((w) => mk(w, w < 8 ? [100, 100, 100, 100] : [0, 0, 0, 0])) },
      standings: [7, 6, 1, 0].map((wins, i) => ({ roster_id: i + 1, wins, losses: 7 - wins, fpts: 700, max_pf: 800 })) as never,
      model: fakeModel(line, () => false, 8), weeklyProjections,
    }))!;
    const healthy = last({ 8: week(false), 9: week(false) });
    const outForFinal = last({ 8: week(false), 9: week(true) });
    expect(outForFinal.rowByRosterId.get(1)!.lineupScore).toBeCloseTo(healthy.rowByRosterId.get(1)!.lineupScore, 6);
    expect(outForFinal.rowByRosterId.get(1)!.titleOdds).toBeLessThan(healthy.rowByRosterId.get(1)!.titleOdds - 15);
  });

  it("counts real points of games already played and draws only the rest", () => {
    // Week 5 under way: team 1's starters all played (locked); everyone else's game hasn't started.
    const f = fixture();
    const starters = ["p0", "p1", "p3", "p5", "p2"];
    const week5: SleeperMatchup[] = [1, 2, 3, 4].map((rid) => ({
      matchup_id: Math.ceil(rid / 2), roster_id: rid, points: 0, custom_points: null,
      starters: rid === 1 ? starters : [], players: rid === 1 ? ((f.rosters[0] as { players: string[] }).players) : [],
      starters_points: [], players_points: rid === 1 ? Object.fromEntries(starters.map((id) => [id, 40])) : {},
    }));
    const games = Object.fromEntries(["T0", "T1", "T2", "T3", "T5"].map((t) => [t, { state: "Final" }])) as never;
    const history = { 777: [1, 2, 3, 4].map((w) => mk(w, [100, 100, 100, 100])).concat([{ week: 5, matchups: week5 }], [6, 7, 8].map((w) => mk(w, [0, 0, 0, 0]))) };
    const sim = simulateLeague(args({ leagueWeeklyMatchups: history, currentWeekGames: games, model: fakeModel(evenLines) }))!;
    // 200 real points locked in week 5 against a ~60-point opponent: team 1 wins its week 5 every time.
    const wk5 = sim.weeklyMatchups.find((w) => w.week === 5)!.matchups.find((m) => m.aRosterId === 1 || m.bRosterId === 1)!;
    const p1 = wk5.aRosterId === 1 ? wk5.aWinProb : wk5.bWinProb;
    expect(p1).toBeGreaterThan(0.99);
  });
});
