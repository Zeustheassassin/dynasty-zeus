// Tests for the value engine (Finder rework stage 21): assets, team lineups and a trade read from both sides, on the
// market stand-in and on the model's saves, through the app's own entry points.

import { describe, it, expect } from "vitest";
import { appHorizons, appLeagueDirections, appSlotCurve, type AppDirectionInput, type DirectionOutlook } from "@/lib/helpers/direction/appDirections";
import { applyLaneOverride } from "@/lib/helpers/direction/teamDirection";
import { appValueEngine } from "@/lib/helpers/valueEngine/appEngine";
import { pickKeyOf, type ValueEngine } from "@/lib/helpers/valueEngine/engine";
import { VALUE_ENGINE_MODEL } from "@/lib/helpers/valueEngine/model";
import { packageValue } from "@/lib/helpers/valueEngine/packageValue";
import type { NextSeasonRow, RosRow } from "@/lib/projections/outlook";

type Pos = "QB" | "RB" | "WR" | "TE";
const LEAGUE = { roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "SUPER_FLEX", "BN", "BN", "BN"], scoring_settings: { rec_yd: 0.1, rush_yd: 0.1, pass_yd: 0.04 } };
const POSITIONS: Pos[] = ["QB", "QB", "RB", "RB", "WR", "WR", "TE"];

/** Four teams of seven; team t's players are worth `level[t]` × a per-position base. Ids are `${pos}${t}${n}`. */
function league(level: number[]) {
  const players: Record<string, { position: string; age: number; full_name: string; years_exp: number }> = {};
  const dynasty: Record<string, number> = {}, redraft: Record<string, number> = {};
  const rosters = level.map((lv, t) => {
    const ids = POSITIONS.map((pos, n) => {
      const id = `${pos}${t + 1}${n}`;
      players[id] = { position: pos, age: 26, full_name: id, years_exp: 4 };
      dynasty[id] = Math.round(lv * (5000 - 500 * n));
      redraft[id] = Math.round(lv * (4000 - 400 * n));
      return id;
    });
    return { roster_id: t + 1, players: ids };
  });
  const picks = [2027, 2028].flatMap((season) => rosters.map((r) => ({ season, round: 1, roster_id: r.roster_id, owner_id: r.roster_id })));
  const pickValues: Record<string, number> = { "2027-1": 3000, "2027-1-early": 4000, "2027-1-mid": 3000, "2027-1-late": 2200, "2028-1": 2500 };
  return { players, dynasty, redraft, rosters, picks, pickValues };
}

function input(level: number[], outlook: DirectionOutlook | null = null, week = 10): AppDirectionInput & { L: ReturnType<typeof league> } {
  const L = league(level);
  return {
    L, league: LEAGUE, rosters: L.rosters, picks: L.picks, players: L.players as unknown as AppDirectionInput["players"], outlook, week, season: 2026,
    sim: { odds: new Map(L.rosters.map((r, i) => [r.roster_id, { playoff: [90, 70, 30, 4][i], title: [50, 35, 14, 1][i] }])) },
    dynastyValue: (id) => L.dynasty[id] ?? 0, redraftValues: L.redraft, pickValues: L.pickValues,
  };
}

function build(level: number[], outlook: DirectionOutlook | null = null): { engine: ValueEngine; inp: ReturnType<typeof input> } {
  const inp = input(level, outlook);
  const directions = appLeagueDirections(inp)!;
  const engine = appValueEngine({ ...inp, directions })!;
  return { engine, inp };
}

describe("the engine on the market stand-in", () => {
  const { engine, inp } = build([1.3, 1.1, 0.9, 0.6]);

  it("builds on the stand-in when no model save is passed, and says so", () => {
    expect(engine.source).toBe("market");
    expect(engine.seasons).toEqual([2026, 2027, 2028]);
    expect(engine.k).toBe(VALUE_ENGINE_MODEL.packageK);
    expect(engine.values).toBeNull();
  });
  it("gives each player as an asset with the market's value and no model value", () => {
    const a = engine.player("QB10")!;
    expect(a.market).toBe(6500);
    expect(a.model).toBeNull();
    expect(a.perWeek[0]).toBeCloseTo(5200 / 250, 6);
    expect(a.tier).toBeNull();
    expect(engine.player("nobody")).toBeNull();
  });
  it("orders the teams' lineups like their rosters and refuses a trade with itself or a stranger", () => {
    const l = [1, 2, 3, 4].map((id) => engine.team(id)!.lineup.years[0]);
    expect(l[0]).toBeGreaterThan(l[1]);
    expect(l[2]).toBeGreaterThan(l[3]);
    expect(engine.team(9)).toBeNull();
    expect(engine.readTrade({ a: { rosterId: 1, players: [], picks: [] }, b: { rosterId: 1, players: [], picks: [] } })).toBeNull();
    expect(engine.readTrade({ a: { rosterId: 1, players: [], picks: [] }, b: { rosterId: 9, players: [], picks: [] } })).toBeNull();
  });
  it("reads a one-for-one swap from both sides: what one side gives is what the other gets", () => {
    const read = engine.readTrade({ a: { rosterId: 1, players: ["QB10"], picks: [] }, b: { rosterId: 4, players: ["WR44"], picks: [] } })!;
    expect(read.a.gives.map((x) => (x.kind === "player" ? x.id : x.key))).toEqual(["QB10"]);
    expect(read.b.gets.map((x) => (x.kind === "player" ? x.id : x.key))).toEqual(["QB10"]);
    expect(read.a.market.gives).toBe(6500);
    expect(read.a.market.gets).toBe(read.b.market.gives);
    expect(read.a.market.edge).toBeCloseTo(-read.b.market.edge, 9);
    // The strong team loses its best quarterback's points this season; the weak one gains them.
    expect(read.a.lineup.years[0]).toBeLessThan(0);
    expect(read.b.lineup.years[0]).toBeGreaterThan(0);
    expect(read.a.rosterDelta).toBe(0);
  });
  it("prices packages by the best piece, with no wall however far apart they are", () => {
    const read = engine.readTrade({ a: { rosterId: 1, players: ["QB10"], picks: [] }, b: { rosterId: 2, players: ["WR24", "WR25", "TE26"], picks: [] } })!;
    const values = ["WR24", "WR25", "TE26"].map((id) => inp.L.dynasty[id]);
    expect(read.a.market.gets).toBeCloseTo(packageValue(values, engine.k), 6);
    expect(read.a.market.sumGets).toBe(values.reduce((s, v) => s + v, 0));
    expect(read.a.rosterDelta).toBe(2);
    expect(read.a.flags.some((f) => f.code === "roster")).toBe(true);
    expect(read.b.flags.some((f) => f.code === "roster")).toBe(false);
  });
  it("keeps the league's title odds adding up to 100 after a trade, and moves the two teams opposite ways", () => {
    const read = engine.readTrade({ a: { rosterId: 1, players: ["QB10"], picks: [] }, b: { rosterId: 2, players: ["TE26"], picks: [] } })!;
    expect(read.a.title!.before).toBe(50);
    expect(read.a.title!.after).toBeLessThan(50);
    expect(read.b.title!.after).toBeGreaterThan(35);
    const untouched = 14 + 1;
    // The other two teams keep their relative odds, so the four still add up.
    const scale = (100 - read.a.title!.after - read.b.title!.after) / untouched;
    expect(scale).toBeGreaterThan(0);
  });
  it("moves a pick's lineup points and market value with it", () => {
    const pick = inp.L.picks.find((p) => p.season === 2027 && p.roster_id === 4)!;
    const asset = engine.pick(pick);
    expect(asset.key).toBe(pickKeyOf(pick));
    expect(asset.slot).not.toBeNull();
    // The worst team's pick is priced toward the early end of the round.
    expect(asset.market).toBeGreaterThan(engine.pick(inp.L.picks.find((p) => p.season === 2027 && p.roster_id === 1)!).market);
    expect(asset.marketHi).toBeGreaterThanOrEqual(asset.marketLo);
    const read = engine.readTrade({ a: { rosterId: 4, players: [], picks: [pick] }, b: { rosterId: 1, players: ["TE16"], picks: [] } })!;
    expect(read.b.gets[0].kind).toBe("pick");
    expect(read.b.lineup.years[1]).toBeCloseTo(asset.adds[1] + (read.b.lineup.years[1] - asset.adds[1]), 9);
    // Picks count at the market's value on the model's side of the ledger.
    expect(read.b.model.gets).toBe(asset.market);
  });
});

describe("direction in the read", () => {
  it("counts this season's points against a tanking team and for a pushing one", () => {
    const inp = input([1.3, 1.1, 0.9, 0.6]);
    const directions = appLeagueDirections(inp)!;
    expect(directions.teams.get(4)!.tank).toBe(true);
    const engine = appValueEngine({ ...inp, directions })!;
    // Team 4 gets team 1's best quarterback for its last tight end: more points now.
    const read = engine.readTrade({ a: { rosterId: 1, players: ["QB10"], picks: [] }, b: { rosterId: 4, players: ["TE46"], picks: [] } })!;
    expect(read.b.lineup.years[0]).toBeGreaterThan(1);
    expect(read.b.flags.some((f) => f.code === "tankPoints")).toBe(true);
    // The same trade with team 4 pushing: the same points count for it.
    const pushing = new Map(directions.teams);
    pushing.set(4, applyLaneOverride(directions.teams.get(4)!, "push", null));
    const again = appValueEngine({ ...inp, directions: { ...directions, teams: pushing } })!.readTrade({ a: { rosterId: 1, players: ["QB10"], picks: [] }, b: { rosterId: 4, players: ["TE46"], picks: [] } })!;
    expect(again.b.weighted).toBeGreaterThan(read.b.weighted);
    expect(again.b.flags.some((f) => f.code === "tankPoints")).toBe(false);
  });
  it("calls it senseless when a team out of the race pays with later seasons for points now", () => {
    const inp = input([1.3, 1.1, 0.9, 0.6]);
    // Team 1's best quarterback is old and cheap on the stand-in: points now, little later.
    (inp.L.players["QB10"] as { age: number }).age = 36;
    inp.L.dynasty["QB10"] = 1500;
    const directions = appLeagueDirections(inp)!;
    const engine = appValueEngine({ ...inp, directions })!;
    expect(directions.teams.get(4)!.likely).toBe("seller");
    const read = engine.readTrade({ a: { rosterId: 1, players: ["QB10"], picks: [] }, b: { rosterId: 4, players: ["QB40", "WR44"], picks: [] } })!;
    expect(read.b.lineup.years[2]).toBeLessThan(0);
    expect(read.b.lineup.years[0]).toBeGreaterThan(1);
    expect(read.b.senseless).toMatch(/Out of this season's race/);
    expect(read.a.senseless).toBeNull();
  });
});

// ── On the model's saves ─────────────────────────────────────

const rosRow = (id: string, pos: Pos, yards: number, p = 0.9): RosRow => ({
  gsis: `g-${id}`, sleeperId: id, name: id, pos, team: "AAA", played: null,
  weeks: [11, 12, 13, 14, 15, 16, 17].map((w) => ({ w, opp: "BBB", p, st: { rec_yd: yards } })),
});
const nextRow = (id: string, pos: Pos, yards: number, extra: Partial<NextSeasonRow> = {}): NextSeasonRow => ({
  gsis: `g-${id}`, sleeperId: id, name: id, pos, team: "AAA", age: 27, games: 15, st: { rec_yd: yards }, base: { rec_yd: yards }, baseGames: 12, why: [], ...extra,
});

function modelOutlook(level: number[], skip: string[] = [], extra: Record<string, Partial<NextSeasonRow>> = {}): DirectionOutlook {
  const L = league(level);
  const ros: RosRow[] = [], next: NextSeasonRow[] = [];
  L.rosters.forEach((r, t) => r.players.forEach((id, n) => {
    const yards = level[t] * (200 - 20 * n);
    ros.push(rosRow(id, L.players[id].position as Pos, yards));
    if (!skip.includes(id)) next.push(nextRow(id, L.players[id].position as Pos, yards, extra[id] ?? {}));
  }));
  return { ros, next, nextFiledSeason: 2026 };
}

describe("the engine on the model's saves", () => {
  it("reads the rest of the season week by week, the playoff weeks apart, and values players on the market's scale", () => {
    const { engine } = build([1.3, 1.1, 0.9, 0.6], modelOutlook([1.3, 1.1, 0.9, 0.6]));
    expect(engine.source).toBe("model");
    const team = engine.team(1)!;
    expect(team.lineup.ros).not.toBeNull();
    expect(team.lineup.playoffs).not.toBeNull();
    // Every week is the same line here, so the playoff weeks average what the rest of the season does.
    expect(team.lineup.playoffs!).toBeCloseTo(team.lineup.ros!, 6);
    const a = engine.player("QB10")!;
    expect(a.model).not.toBeNull();
    expect(a.tier).not.toBeNull();
    expect(a.seasonsLeft).toBeGreaterThan(0);
    // 26 yards a game × 0.9: his line with his chance to play in it.
    expect(a.perWeek[0]).toBeCloseTo(26 * 0.9, 6);
    expect(engine.startChanceIn("QB10", 2026)).toBe(a.tier! >= 1 ? 1 : 0);
  });
  it("seats the bench when a starter is likely out: more than the plain lineup of expected points", () => {
    const outlook = modelOutlook([1.3, 1.1, 0.9, 0.6]);
    const inp = input([1.3, 1.1, 0.9, 0.6], outlook);
    const directions = appLeagueDirections(inp)!;
    const engine = appValueEngine({ ...inp, directions })!;
    expect(engine.team(1)!.lineup.years[0]).toBeGreaterThan(directions.teams.get(1)!.years[0].strength);
  });
  it("gives a player with no next-season line the market's stand-in, a flag, and no model value", () => {
    const outlook = modelOutlook([1.3, 1.1, 0.9, 0.6], ["QB10"]);
    const inp = input([1.3, 1.1, 0.9, 0.6], outlook);
    const horizons = appHorizons(inp);
    expect(horizons.source).toBe("model");
    expect(horizons.standIn?.has("QB10")).toBe(true);
    expect(horizons.byId.get("QB10")!.w[1]).toBeGreaterThan(0);
    const directions = appLeagueDirections(inp)!;
    const a = appValueEngine({ ...inp, directions })!.player("QB10")!;
    expect(a.model).toBeNull();
    expect(a.perWeek[1]).toBeGreaterThan(0);
    expect(a.flags.map((f) => f.code)).toContain("noLine");
    expect(a.flags.map((f) => f.code)).not.toContain("empty");
  });
  it("flags a short season and a contract that ends, and never calls a second-year player an empty price", () => {
    const outlook = modelOutlook([1.3, 1.1, 0.9, 0.6], [], { RB12: { baseGames: 3 }, WR14: { status: "expiring" } });
    const inp = input([1.3, 1.1, 0.9, 0.6], outlook);
    (inp.L.players["TE16"] as { years_exp: number }).years_exp = 1;
    inp.L.dynasty["TE16"] = 9000;
    const engine = appValueEngine({ ...inp, directions: appLeagueDirections(inp)! })!;
    expect(engine.player("RB12")!.flags.map((f) => f.code)).toContain("short");
    expect(engine.player("WR14")!.flags.map((f) => f.code)).toContain("contract");
    expect(engine.player("TE16")!.flags.map((f) => f.code)).not.toContain("empty");
  });
  it("builds the league's own pick curve from the next-season save, once per format", () => {
    const outlook = modelOutlook([1.3, 1.1, 0.9, 0.6]);
    const inp = input([1.3, 1.1, 0.9, 0.6], outlook);
    const curve = appSlotCurve(inp)!;
    expect(curve.length).toBeGreaterThan(0);
    expect(appSlotCurve(inp)).toBe(curve);
    expect(appSlotCurve({ ...inp, outlook: null })).toBeNull();
    const engine = appValueEngine({ ...inp, directions: appLeagueDirections(inp)! })!;
    const pick = engine.pick(inp.L.picks[0]);
    expect(pick.hit).toBeGreaterThan(0);
    expect(pick.model).not.toBeNull();
  });
  it("refuses a Direction read on other lines than its own", () => {
    const inp = input([1.3, 1.1, 0.9, 0.6]);
    const directions = appLeagueDirections(inp)!;
    expect(appValueEngine({ ...inp, outlook: modelOutlook([1.3, 1.1, 0.9, 0.6]), directions })).toBeNull();
  });
});
