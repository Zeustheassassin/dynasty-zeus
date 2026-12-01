// Tests for one league's Direction assembled from rosters, picks, lines and odds, the tank read, and the app's
// shapes on top of it (Finder rework stage 20).

import { describe, it, expect } from "vitest";
import { buildLeagueDirections } from "@/lib/helpers/direction/leagueDirection";
import { appLeagueDirections, oddsFromSaved, oddsFromSimulation } from "@/lib/helpers/direction/appDirections";
import { bestLineup, type Horizons, type PlayerHorizon } from "@/lib/helpers/direction/horizons";
import { slotKey } from "@/lib/helpers/direction/pickSlots";
import { tankTells } from "@/lib/helpers/direction/tankRead";
import type { DirectionModel } from "@/lib/helpers/direction/teamDirection";
import type { CachedSimRow, LeagueSimulation, SimRow } from "@/lib/types";

const MODEL: DirectionModel = {
  builtAt: "test", beta: { now: 12, next: [6, 5, 4] }, tau: { ros: 0.01, next: [0.01, 0.01, 0.01] },
  slotCurve: [{ par: [8, 9, 10] }, { par: [6, 7, 8] }, { par: [4, 5, 6] }, { par: [2, 3, 4] }],
};
const SLOTS = ["QB", "RB", "WR"];

/** Four teams, one QB / RB / WR each; team k's players give `now[k]` points apiece this season and hold it. */
function fourTeams(now: number[], later: number[] = now) {
  const byId = new Map<string, PlayerHorizon>();
  const rosters = now.map((pts, i) => {
    const id = i + 1;
    const players = (["QB", "RB", "WR"] as const).map((pos) => {
      const pid = `${pos}${id}`;
      byId.set(pid, { pos, w: [pts, later[i], later[i]] });
      return pid;
    });
    return { roster_id: id, players };
  });
  const horizons: Horizons = { byId, season: 2026, mode: "ros", source: "model" };
  return { rosters, horizons };
}
const base = (now: number[], later?: number[]) => {
  const { rosters, horizons } = fourTeams(now, later);
  return { rosters, horizons, slots: SLOTS, week: 6, picks: [], marketValue: () => 1000, pickValue: () => 500, nameOf: (id: string) => id, model: MODEL };
};

describe("buildLeagueDirections", () => {
  it("ranks each season by the best lineup and reads this season from strength when no odds are passed", () => {
    const d = buildLeagueDirections(base([30, 25, 20, 10]));
    expect(d.season).toBe(2026);
    expect(d.teams.get(1)!.years[0].rank).toBe(1);
    expect(d.teams.get(1)!.years[0].strength).toBe(90);
    expect(d.teams.get(1)!.years[0].titleSource).toBe("projected");
    expect(d.teams.get(4)!.years[0].rank).toBe(4);
  });
  it("uses the Simulator's odds only when every team has them", () => {
    const odds = new Map([[1, { playoff: 90, title: 40 }], [2, { playoff: 80, title: 35 }], [3, { playoff: 60, title: 20 }]]);
    expect(buildLeagueDirections({ ...base([30, 25, 20, 10]), odds }).teams.get(1)!.years[0].titleSource).toBe("projected");
    odds.set(4, { playoff: 20, title: 5 });
    const d = buildLeagueDirections({ ...base([30, 25, 20, 10]), odds });
    expect(d.teams.get(1)!.years[0].titleSource).toBe("sim");
    expect(d.teams.get(1)!.years[0].title).toBe(40);
    expect(d.teams.get(4)!.playoffOdds).toBe(20);
  });
  it("projects each class's slots from the season before it: the weakest team picks first", () => {
    const d = buildLeagueDirections(base([30, 25, 20, 10]));
    expect(Math.round(d.pickSlots.get(slotKey(2027, 4))!.slot)).toBe(1);
    expect(Math.round(d.pickSlots.get(slotKey(2027, 1))!.slot)).toBe(4);
    // The class after is read from next season's strengths, the one after that from the third season's.
    expect(d.pickSlots.has(slotKey(2028, 2))).toBe(true);
    expect(d.pickSlots.has(slotKey(2029, 2))).toBe(true);
  });
  it("the Simulator's slot odds place next year's class when every team has them", () => {
    const simSlots = new Map([[1, [0, 1, 0, 0, 0]], [2, [0, 0, 1, 0, 0]], [3, [0, 0, 0, 1, 0]], [4, [0, 0, 0, 0, 1]]]);
    const d = buildLeagueDirections({ ...base([30, 25, 20, 10]), simSlots });
    expect(d.pickSlots.get(slotKey(2027, 1))).toEqual({ slot: 1, lo: 1, hi: 1, source: "sim" });
  });
  it("a pick adds to its owner's lineup in the seasons its rookie plays", () => {
    // Team 1 owns team 4's 2027 first (projected 1.01): nothing this season, 8 next season, 9 the season after.
    const picks = [{ season: "2027", round: 1, roster_id: 4, owner_id: 1 }];
    const d = buildLeagueDirections({ ...base([30, 25, 20, 10]), picks });
    const mine = d.teams.get(1)!;
    expect(mine.years[0].fromPicks).toBe(0);
    expect(mine.years[1].fromPicks).toBeCloseTo(8, 1);
    expect(mine.years[2].fromPicks).toBeCloseTo(9, 1);
    expect(mine.years[1].strength).toBeCloseTo(98, 1);
    expect(d.teams.get(4)!.years[1].fromPicks).toBe(0);
  });
  it("market value counts players and picks", () => {
    const picks = [{ season: "2027", round: 1, roster_id: 4, owner_id: 4 }, { season: "2028", round: 1, roster_id: 4, owner_id: 4 }];
    const d = buildLeagueDirections({ ...base([30, 25, 20, 10]), picks, pickValue: () => 5000 });
    expect(d.teams.get(4)!.marketRank).toBe(1);
  });
});

describe("tankTells", () => {
  it("flags an emptied room, a stripped bench and picks taken for points", () => {
    const byId = new Map<string, PlayerHorizon>();
    const mk = (id: string, pos: "QB" | "RB" | "WR", pts: number) => { byId.set(id, { pos, w: [pts, pts, pts] }); return id; };
    const teams = [1, 2, 3, 4].map((id) => {
      const tanker = id === 4;
      const playerIds = [mk(`q${id}`, "QB", 18), mk(`r${id}`, "RB", tanker ? 1 : 12), mk(`w${id}`, "WR", 12),
        ...(tanker ? [] : [mk(`b${id}a`, "WR", 12), mk(`b${id}b`, "RB", 12)])];
      return { rosterId: id, playerIds, lineup: bestLineup(SLOTS, playerIds, byId, 0), recentTrades: tanker ? { picksIn: 3, picksOut: 0 } : null };
    });
    const tells = tankTells(teams, SLOTS, byId);
    expect(tells.get(1)).toEqual([]);
    expect(tells.get(4)!.length).toBe(3);
    expect(tells.get(4)![0]).toMatch(/RB room emptied/);
    expect(tells.get(4)![1]).toMatch(/bench/);
    expect(tells.get(4)![2]).toMatch(/3 more picks/);
    // Outside the season only the trades tell is read.
    expect(tankTells(teams, SLOTS, byId, false).get(4)).toHaveLength(1);
  });
});

describe("oddsFromSaved / oddsFromSimulation", () => {
  it("saved rows give title odds and average finish; the committed run's playoff odds win", () => {
    const cached = { 1: { league_id: "L", roster_id: 1, playoff_odds: 60, title_odds: 12, expected_wins: 8, avg_finish: 4.2, finish_range: null, computed_at: null } } as Record<number, CachedSimRow>;
    const committed = { 1: { rosterId: 1, wins: 0, losses: 0, ties: 0, pointsFor: 0, playoffOdds: 64 } } as Record<number, SimRow>;
    const sim = oddsFromSaved(cached, committed)!;
    expect(sim.odds.get(1)).toEqual({ playoff: 64, title: 12 });
    expect(sim.avgFinish!.get(1)).toBe(4.2);
    expect(oddsFromSaved(undefined)).toBeNull();
    expect(oddsFromSaved({})).toBeNull();
  });
  it("a live run gives odds and slot odds", () => {
    const sim = oddsFromSimulation({ rows: [{ rosterId: 2, playoffOdds: 70, titleOdds: 15, slotProbabilities: [0, 0.1, 0.9] }] } as unknown as LeagueSimulation)!;
    expect(sim.odds.get(2)).toEqual({ playoff: 70, title: 15 });
    expect(sim.simSlots!.get(2)).toEqual([0, 0.1, 0.9]);
    expect(oddsFromSimulation(null)).toBeNull();
  });
});

describe("appLeagueDirections", () => {
  const players = Object.fromEntries([1, 2, 3, 4].flatMap((id) => (["QB", "RB", "WR"] as const).map((pos) => [`${pos}${id}`, { position: pos, age: 25, full_name: `${pos} ${id}` }])));
  const rosters = [1, 2, 3, 4].map((id) => ({ roster_id: id, players: [`QB${id}`, `RB${id}`, `WR${id}`] }));
  const redraft = Object.fromEntries(Object.keys(players).map((pid) => [pid, 2500 * (5 - Number(pid.slice(2)))]));
  const input = {
    league: { roster_positions: ["QB", "RB", "WR", "BN", "BN"], scoring_settings: {} }, rosters, picks: [], players, outlook: null,
    week: 5, season: 2026, dynastyValue: (id: string) => redraft[id], redraftValues: redraft, pickValues: {},
  };
  it("falls back to the market stand-in when no model save is passed", () => {
    const d = appLeagueDirections(input)!;
    expect(d.source).toBe("market");
    expect(d.mode).toBe("ros");
    expect(d.teams.get(1)!.years[0].rank).toBe(1);
    expect(d.teams.get(4)!.years[0].rank).toBe(4);
  });
  it("outside the season the coming season is the first of the three and nothing is slim", () => {
    const d = appLeagueDirections({ ...input, week: 0 })!;
    expect(d.mode).toBe("next");
    expect([...d.teams.values()].some((t) => t.slim)).toBe(false);
  });
  it("null for a league with no slots the model can fill", () => {
    expect(appLeagueDirections({ ...input, league: { roster_positions: ["K", "DEF", "BN"] } })).toBeNull();
  });
});
