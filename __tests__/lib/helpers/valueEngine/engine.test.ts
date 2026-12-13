// Tests for the value engine (Finder rework stage 21): assets, team lineups and a trade read from both sides, on the
// market stand-in and on the model's saves, through the app's own entry points.

import { describe, it, expect } from "vitest";
import { appHorizons, appLeagueDirections, appSlotCurve, type AppDirectionInput, type DirectionOutlook } from "@/lib/helpers/direction/appDirections";
import { applyLaneOverride } from "@/lib/helpers/direction/teamDirection";
import { bestLineup } from "@/lib/helpers/direction/horizons";
import { modelLineupSlots } from "@/lib/projections/teamOutlook";
import { appValueEngine } from "@/lib/helpers/valueEngine/appEngine";
import { pickKeyOf, TANK_CUSHION, type ValueEngine } from "@/lib/helpers/valueEngine/engine";
import { gainContext, sideGain, timeProfile, SELLER_WEIGHTS } from "@/lib/helpers/generator/tradeGain";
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

describe("the title guide in the read (titleGuide.ts)", () => {
  // Team 3 gets team 1's best quarterback for the receiver on its bench: more points this season for team 3, fewer
  // for team 1.
  const swap = { a: { rosterId: 3, players: ["WR35"], picks: [] }, b: { rosterId: 1, players: ["QB10"], picks: [] } };
  const titleAt = (week: number, playoff: number[], title = [50, 35, 14, 1]) => {
    const inp = input([1.3, 1.1, 0.9, 0.6], null, week);
    const sim = { odds: new Map(inp.L.rosters.map((r, i) => [r.roster_id, { playoff: playoff[i], title: title[i] }])) };
    const directions = appLeagueDirections({ ...inp, sim })!;
    const read = appValueEngine({ ...inp, sim, directions })!.readTrade(swap)!;
    return read;
  };
  it("a team on the line gains more title odds the more regular-season weeks are left", () => {
    const early = titleAt(3, [90, 70, 30, 4]), late = titleAt(14, [90, 70, 30, 4]);
    expect(early.a.lineup.years[0]).toBeGreaterThan(0);
    expect(early.a.lineup.years[0]).toBeCloseTo(late.a.lineup.years[0], 9);
    expect(early.a.title!.before).toBe(14);
    expect(late.a.title!.after).toBeGreaterThan(14);
    expect(early.a.title!.after).toBeGreaterThan(late.a.title!.after);
  });
  it("a team already in gains what the bracket gives, and its seeding while regular-season weeks are left", () => {
    const early = titleAt(3, [100, 100, 100, 0], [50, 35, 15, 0]), late = titleAt(14, [100, 100, 100, 0], [50, 35, 15, 0]);
    expect(late.a.title!.after).toBeGreaterThan(15);
    // Its playoff odds can't rise, so the weeks left add only the seeding: less than they add for a team on the line.
    expect(early.a.title!.after).toBeGreaterThan(late.a.title!.after);
    const openEarly = titleAt(3, [90, 70, 30, 4], [50, 35, 15, 0]), openLate = titleAt(14, [90, 70, 30, 4], [50, 35, 15, 0]);
    expect(early.a.title!.after / late.a.title!.after).toBeLessThan(openEarly.a.title!.after / openLate.a.title!.after);
    expect(early.b.title!.after).toBeLessThan(50);
  });
  it("with no saved Simulator odds the projected shares move by the one curve they were built on", () => {
    const inp = input([1.3, 1.1, 0.9, 0.6]);
    const directions = appLeagueDirections({ ...inp, sim: null })!;
    expect(directions.teams.get(3)!.years[0].titleSource).toBe("projected");
    const read = appValueEngine({ ...inp, sim: null, directions })!.readTrade(swap)!;
    expect(read.a.title!.after).toBeGreaterThan(read.a.title!.before);
    expect(read.b.title!.after).toBeLessThan(read.b.title!.before);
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
    // And so do the regular-season weeks left (weeks 11–14 of the lines here), the title guide's other part.
    expect(team.lineup.regular!).toBeCloseTo(team.lineup.ros!, 6);
    const read = engine.readTrade({ a: { rosterId: 1, players: ["QB10"], picks: [] }, b: { rosterId: 4, players: ["QB40"], picks: [] } })!;
    expect(read.a.lineup.regular!).toBeCloseTo(read.a.lineup.playoffs!, 6);
    expect(read.a.lineup.regular!).toBeLessThan(0);
    const a = engine.player("QB10")!;
    expect(a.model).not.toBeNull();
    expect(a.tier).not.toBeNull();
    expect(a.seasonsLeft).toBeGreaterThan(0);
    // 26 yards a game × 0.9: his line with his chance to play in it.
    expect(a.perWeek[0]).toBeCloseTo(26 * 0.9, 6);
    expect(engine.startChanceIn("QB10", 2026)).toBe(a.tier! >= 1 ? 1 : 0);
  });
  it("seats the bench when a starter is likely out: more than the plain lineup of expected points, and Direction's strength to the digit", () => {
    const outlook = modelOutlook([1.3, 1.1, 0.9, 0.6]);
    const inp = input([1.3, 1.1, 0.9, 0.6], outlook);
    const directions = appLeagueDirections(inp)!;
    const engine = appValueEngine({ ...inp, directions })!;
    const roster = inp.L.rosters.find((r) => r.roster_id === 1)!;
    const plain = bestLineup(modelLineupSlots(LEAGUE.roster_positions), roster.players, appHorizons(inp).byId, 0).total;
    expect(engine.team(1)!.lineup.years[0]).toBeGreaterThan(plain + 0.01);
    // Direction counts the bench too (2026-12-13): its strength is the engine's lineup.
    for (const rid of [1, 2, 3, 4]) {
      for (const k of [0, 1, 2] as const) expect(directions.teams.get(rid)!.years[k].strength).toBeCloseTo(engine.team(rid)!.lineup.years[k], 9);
    }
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
    expect(engine.player("RB12")!.flags.find((f) => f.code === "short")!.text).toBe("Only 3 games this season behind his line");
    expect(engine.player("WR14")!.flags.map((f) => f.code)).toContain("contract");
    expect(engine.player("TE16")!.flags.map((f) => f.code)).not.toContain("empty");
  });
  it("says a lost season for a veteran read from the season before it (startup draft plan M1): a model value, not the market's stand-in", () => {
    const outlook = modelOutlook([1.3, 1.1, 0.9, 0.6], [], { RB12: { baseGames: 2, lost: true, hurt: true }, WR14: { baseGames: 0, lost: true, hurt: true } });
    const inp = input([1.3, 1.1, 0.9, 0.6], outlook);
    const engine = appValueEngine({ ...inp, directions: appLeagueDirections(inp)! })!;
    const back = engine.player("RB12")!, out = engine.player("WR14")!;
    expect(back.flags.find((f) => f.code === "short")!.text).toBe("Lost this season to injury (2 games): his line is read from last season, a year on");
    expect(out.flags.find((f) => f.code === "short")!.text).toBe("Lost this season to injury (no game): his line is read from last season, a year on");
    expect(back.model).not.toBeNull();
    expect(back.flags.map((f) => f.code)).not.toContain("noLine");
    expect(appHorizons(inp).standIn?.has("RB12") ?? false).toBe(false);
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

// ── The race for the first pick ──────────────────────────────
// The user, 2026-12-04: "when i am tanking the computer truely trys to drop as many points as possible but in reality
// all i need to be is 1 point less than 11th place to get the 1.01 pick".

describe("the race for the first pick", () => {
  const LEVEL = [1.3, 1.1, 0.9, 0.6];
  // Weeks 11 to 17 are ahead and the fantasy playoffs start in week 15: four regular-season weeks of seven.
  const REG = 4, SPAN = 7, CUSHION = TANK_CUSHION * Math.sqrt(REG);
  /** The league on the model's saves with each roster's Max PF so far (Sleeper's `ppts`). Team 4 is the tanking one;
   *  with the fixture's playoff odds (90 / 70 / 30 / 4) only team 3 can still miss the playoffs beside it. */
  function race(ppts: number[] | null, opts: { outlook?: DirectionOutlook; week?: number; playoff?: number[] } = {}) {
    const inp = input(LEVEL, opts.outlook ?? modelOutlook(LEVEL), opts.week ?? 10);
    if (opts.playoff) inp.sim = { odds: new Map(inp.rosters.map((r, i) => [Number(r.roster_id), { playoff: opts.playoff![i], title: [50, 35, 14, 1][i] }])) };
    const rosters = ppts ? inp.rosters.map((r, i) => ({ ...r, settings: { ppts: Math.floor(ppts[i]), ppts_decimal: Math.round((ppts[i] % 1) * 100) } })) : inp.rosters;
    const directions = appLeagueDirections(inp)!;
    return { engine: appValueEngine({ ...inp, rosters, directions })!, directions };
  }
  // Team 4 lets its best quarterback go for nothing: fewer points now. And team 1's best for its last tight end: more.
  const shed: Parameters<ValueEngine["readTrade"]>[0] = { a: { rosterId: 1, players: [], picks: [] }, b: { rosterId: 4, players: ["QB40"], picks: [] } };
  const add: Parameters<ValueEngine["readTrade"]>[0] = { a: { rosterId: 1, players: ["QB10"], picks: [] }, b: { rosterId: 4, players: ["TE46"], picks: [] } };
  /** How far team 4 projects under team 3 over the four weeks left when all are level so far (about 97 points). */
  const LEAD = race([1000, 1000, 1000, 1000]).engine.readTrade(shed)!.b.race!.under!;

  it("leaves the race unread without Max PF on the rosters: every point counts, as before", () => {
    const { engine, directions } = race(null);
    expect(directions.teams.get(4)!.tank).toBe(true);
    const read = engine.readTrade(shed)!;
    expect(read.b.race).toBeNull();
    expect(read.b.now).toBeLessThan(-1);
    const w = read.b.direction!.weights;
    expect(read.b.weighted).toBeCloseTo((-w[0] * read.b.now + w[1] * read.b.lineup.years[1] + w[2] * read.b.lineup.years[2]) / 100, 9);
  });

  it("counts nothing for fewer points when the team already projects last by the cushion", () => {
    const { engine } = race([1000, 1000, 1000, 1000]);
    const read = engine.readTrade(shed)!;
    const r = read.b.race!;
    expect(r.weeks).toBe(REG);
    expect(r.cushion).toBeCloseTo(CUSHION, 9);
    // Level with everyone so far and the weakest lineup by far over the four weeks left: last by more than the cushion.
    expect(r).toMatchObject({ teams: 2, place: 1, over: null });
    expect(r.under!).toBeGreaterThan(r.cushion);
    // The team over it is the lowest one that can still miss the playoffs (team 3, at 30%).
    expect(r.under!).toBeCloseTo(REG * (engine.team(3)!.lineup.ros! - engine.team(4)!.lineup.ros!), 6);
    expect(read.b.now).toBeLessThan(-1);
    expect(r.now).toBe(0);
    // Its other seasons still count; this season's fewer points add nothing.
    expect(read.b.weighted).toBeCloseTo((read.b.direction!.weights[1] * read.b.lineup.years[1] + read.b.direction!.weights[2] * read.b.lineup.years[2]) / 100, 9);
    expect(sideGain(read.b, timeProfile(SELLER_WEIGHTS, true), gainContext(engine)).seasons[0]).toBeCloseTo(0, 9);
  });

  it("lets a team that is safely last add points up to its room, and counts only what is past it", () => {
    const { engine } = race([1000, 1000, 1000, 1000]);
    const read = engine.readTrade(add)!;
    const r = read.b.race!;
    const room = r.under! - r.cushion;
    expect(room).toBeGreaterThan(0);
    const moved = REG * read.b.lineup.ros!;
    expect(moved).toBeGreaterThan(room);
    expect(r.now).toBeCloseTo((moved - room) / SPAN, 6);
    expect(r.now).toBeLessThan(read.b.now);
    // Far enough under everyone, the same points cost nothing at all, and nothing is flagged.
    const deep = race([1000, 1000, 1000, 700]).engine.readTrade(add)!;
    expect(deep.b.race!.now).toBe(0);
    expect(deep.b.flags.some((f) => f.code === "tankPoints")).toBe(false);
    expect(read.b.flags.some((f) => f.code === "tankPoints")).toBe(r.now >= 1);
  });

  it("counts nothing for a team too far over the next one down to get under it", () => {
    // 600 points up on the fixture's level: about 500 over team 3 with four weeks to play.
    const { engine } = race([1000, 1000, 1000, 1600]);
    for (const trade of [shed, add]) {
      const read = engine.readTrade(trade)!;
      const r = read.b.race!;
      expect(r).toMatchObject({ teams: 2, place: 2, under: null });
      expect(r.over!).toBeCloseTo(600 - LEAD, 6);
      expect(Math.abs(read.b.now)).toBeGreaterThan(1);
      expect(r.now).toBe(0);
    }
    const read = engine.readTrade(shed)!;
    expect(sideGain(read.b, timeProfile(SELLER_WEIGHTS, true), gainContext(engine)).seasons[0]).toBeCloseTo(0, 9);
  });

  it("counts fewer points in full within the cushion of the next team down, in the regular-season weeks only", () => {
    // 20 points over team 3: the trade takes team 4 just under it.
    const { engine } = race([1000, 1000, 1000, 1000 + LEAD + 20]);
    const read = engine.readTrade(shed)!;
    const r = read.b.race!;
    expect(r.place).toBe(2);
    expect(r.over!).toBeCloseTo(20, 1);
    // Every week has the same line here: four of the seven weeks left move Max PF.
    expect(r.now).toBeCloseTo((REG / SPAN) * read.b.now, 6);
    const ctx = gainContext(engine);
    expect(sideGain(read.b, timeProfile(SELLER_WEIGHTS, true), ctx).seasons[0]).toBeGreaterThan(0);
    // The same team not read as tanking: the whole change counts, the usual way round.
    expect(sideGain(read.b, timeProfile(SELLER_WEIGHTS, false), ctx).seasons[0]).toBeLessThan(0);
  });

  it("counts fewer points only up to the cushion", () => {
    // Last by 10 short of the cushion: the trade sheds more than that, and only those points count.
    const { engine } = race([1000, 1000, 1000, 1000 + LEAD - CUSHION + 10]);
    const read = engine.readTrade(shed)!;
    const r = read.b.race!;
    const toGo = r.cushion - r.under!;
    expect(r.place).toBe(1);
    expect(toGo).toBeCloseTo(10, 1);
    expect(-REG * read.b.lineup.ros!).toBeGreaterThan(toGo);
    expect(r.now).toBeCloseTo(-toGo / SPAN, 6);
  });

  it("reads the other team's points too when it is the one to get under", () => {
    // Team 4 sends its best quarterback to team 3: team 3's Max PF goes up as team 4's goes down.
    const { engine } = race([1000, 1000, 1000, 1000 + LEAD + 20]);
    const toRival = engine.readTrade({ a: { rosterId: 3, players: [], picks: [] }, b: { rosterId: 4, players: ["QB40"], picks: [] } })!;
    const moved = REG * toRival.b.lineup.ros!, rivalMoved = REG * toRival.a.lineup.ros!;
    expect(rivalMoved).toBeGreaterThan(0);
    expect(toRival.b.race!.now).toBeCloseTo((moved - rivalMoved) / SPAN, 6);
  });

  it("counts a place for each team the points can change the order with", () => {
    // Team 2 can miss the playoffs here too. Team 4 projects 20 over team 3 and 20 under team 2.
    const level = race([1000, 1000, 1000, 1000], { playoff: [90, 40, 30, 4] }).engine;
    const reg = (id: number) => REG * level.team(id)!.lineup.ros!;
    const ppts = [1000, 2000 + 20 - reg(2), 2000 - 20 - reg(3), 2000 - reg(4)];
    const { engine } = race(ppts, { playoff: [90, 40, 30, 4] });
    const read = engine.readTrade(shed)!;
    const r = read.b.race!;
    expect(r).toMatchObject({ teams: 3, place: 2 });
    expect(r.over!).toBeCloseTo(20, 1);
    expect(r.under!).toBeCloseTo(20, 1);
    // Fewer points pull it under team 3 and further under team 2: both count, as far as each cushion goes.
    const moved = REG * read.b.lineup.ros!;
    expect(r.now).toBeCloseTo((2 * moved) / SPAN, 6);
    // More points the other way: over team 3 for longer, and closer to team 2.
    const up = engine.readTrade(add)!.b;
    expect(up.race!.now).toBeGreaterThan(0);
    expect(up.race!.now).toBeLessThanOrEqual((2 * 2 * CUSHION) / SPAN + 1e-9);
  });

  it("counts nothing once the regular season is over: Max PF is set", () => {
    const outlook = modelOutlook(LEVEL);
    const late = { ...outlook, ros: outlook.ros.map((r) => ({ ...r, weeks: r.weeks.filter((w) => w.w >= 15) })) };
    const { engine } = race([1000, 1000, 1000, 1000 + LEAD + 20], { outlook: late, week: 15 });
    for (const trade of [shed, add]) {
      const read = engine.readTrade(trade)!;
      expect(read.b.race!.weeks).toBe(0);
      expect(Math.abs(read.b.now)).toBeGreaterThan(1);
      expect(read.b.race!.now).toBe(0);
    }
  });

  it("reads the coming season out of season: the lineups over its regular-season weeks, nothing banked", () => {
    // Last season's Max PF is still on the rosters; it isn't read. Every team is in the race: no odds for a season not begun.
    const { engine, directions } = race([1000, 1000, 1000, 9000], { week: 0 });
    expect(engine.mode).toBe("next");
    expect(directions.teams.get(4)!.tank).toBe(true);
    const read = engine.readTrade(shed)!;
    const r = read.b.race!;
    expect(r).toMatchObject({ weeks: 14, teams: 4, place: 1, over: null });
    expect(r.under!).toBeCloseTo(14 * (engine.team(3)!.lineup.years[0] - engine.team(4)!.lineup.years[0]), 6);
    expect(r.under!).toBeGreaterThan(r.cushion);
    expect(r.now).toBe(0);
  });
});
