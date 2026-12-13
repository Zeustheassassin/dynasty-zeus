// Tests for an offer season by season and a roster's age picture (competitor sweep W6), through the app's own entry
// points on the market stand-in: the table after a trade is Direction's own read of the rosters after it, and the
// age picture's lineups, points and fading share are Direction's own.

import { describe, it, expect } from "vitest";
import { appLeagueDirections, type AppDirectionInput } from "@/lib/helpers/direction/appDirections";
import { myDirectionsByLeague, myReadsByLeague } from "@/lib/helpers/direction/myDirections";
import { leagueThreeYears } from "@/lib/helpers/direction/threeYears";
import { leagueAgePictures } from "@/lib/helpers/valueEngine/agePicture";
import { appValueEngine } from "@/lib/helpers/valueEngine/appEngine";
import { engineOfferYears, offerYears, strengthChange } from "@/lib/helpers/valueEngine/offerYears";
import type { LeagueOverviewEntry, SleeperPlayer } from "@/lib/types";

type Pos = "QB" | "RB" | "WR" | "TE";
const LEAGUE = { roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "SUPER_FLEX", "BN", "BN", "BN"], scoring_settings: { rec_yd: 0.1, rush_yd: 0.1, pass_yd: 0.04 } };
const POSITIONS: Pos[] = ["QB", "QB", "RB", "RB", "WR", "WR", "TE"];
const LEVEL = [1.3, 1.1, 0.9, 0.6];
/** Team t's players are `AGES[t]` years old: the weakest team is the youngest. */
const AGES = [30, 27, 25, 22];

function league() {
  const players: Record<string, { position: string; age: number; full_name: string; years_exp: number; value: number }> = {};
  const dynasty: Record<string, number> = {}, redraft: Record<string, number> = {};
  const rosters = LEVEL.map((lv, t) => ({
    roster_id: t + 1, owner_id: `u${t + 1}`,
    players: POSITIONS.map((pos, n) => {
      const id = `${pos}${t + 1}${n}`;
      dynasty[id] = Math.round(lv * (5000 - 500 * n));
      redraft[id] = Math.round(lv * (4000 - 400 * n));
      players[id] = { position: pos, age: AGES[t], full_name: id, years_exp: 4, value: dynasty[id] };
      return id;
    }),
  }));
  const picks = [2027, 2028].flatMap((season) => rosters.map((r) => ({ season, round: 1, roster_id: r.roster_id, owner_id: r.roster_id })));
  const pickValues: Record<string, number> = { "2027-1": 3000, "2027-1-early": 4000, "2027-1-mid": 3000, "2027-1-late": 2200, "2028-1": 2500 };
  return { players, dynasty, redraft, rosters, picks, pickValues };
}

const L = league();
const sim = { odds: new Map(L.rosters.map((r, i) => [r.roster_id, { playoff: [90, 70, 30, 4][i], title: [50, 35, 14, 1][i] }])) };
const input: AppDirectionInput = {
  league: LEAGUE, rosters: L.rosters, picks: L.picks, players: L.players as unknown as AppDirectionInput["players"], outlook: null, week: 10, season: 2026,
  sim, dynastyValue: (id) => L.dynasty[id] ?? 0, redraftValues: L.redraft, pickValues: L.pickValues,
};
const directions = appLeagueDirections(input)!;
const engine = appValueEngine({ ...input, directions })!;
const IDS = [1, 2, 3, 4];

/** The long way round: Direction built again on the rosters after a swap of one player each. */
const rebuilt = (aId: number, give: string, bId: number, get: string) => appLeagueDirections({
  ...input,
  rosters: L.rosters.map((r) => r.roster_id === aId ? { ...r, players: [...r.players.filter((p) => p !== give), get] }
    : r.roster_id === bId ? { ...r, players: [...r.players.filter((p) => p !== get), give] } : r),
})!;

describe("strengthChange", () => {
  it("is Direction's own strength on the rosters after the trade, less the strength before", () => {
    const read = engine.readTrade({ a: { rosterId: 1, players: ["QB10"], picks: [] }, b: { rosterId: 4, players: ["WR44"], picks: [] } })!;
    const long = rebuilt(1, "QB10", 4, "WR44");
    const a = strengthChange(engine, read.a)!, b = strengthChange(engine, read.b)!;
    for (const k of [0, 1, 2] as const) {
      // Players only: the long way also moves the projected slots of the picks, which this holds.
      expect(a[k]).toBeCloseTo(long.teams.get(1)!.years[k].fromPlayers - directions.teams.get(1)!.years[k].fromPlayers, 9);
      expect(b[k]).toBeCloseTo(long.teams.get(4)!.years[k].fromPlayers - directions.teams.get(4)!.years[k].fromPlayers, 9);
    }
    expect(a[0]).toBeLessThan(0);
    expect(b[0]).toBeGreaterThan(0);
  });
  it("is the engine's change, bench and all; a player who never plays for the team moves nothing; a pick moves what it adds", () => {
    // The weakest team's tight end starts nowhere on the strongest team, whose starters here always play.
    const bench = engine.readTrade({ a: { rosterId: 4, players: ["TE46"], picks: [] }, b: { rosterId: 1, players: [], picks: [] } })!;
    expect(strengthChange(engine, bench.b)).toEqual(bench.b.lineup.years);
    expect(strengthChange(engine, bench.b)).toEqual([0, 0, 0]);
    expect(strengthChange(engine, bench.a)![0]).toBeLessThan(0);
    const pick = L.picks.find((p) => p.season === 2027 && p.roster_id === 4)!;
    const read = engine.readTrade({ a: { rosterId: 4, players: [], picks: [pick] }, b: { rosterId: 1, players: [], picks: [] } })!;
    const adds = engine.pick(pick).adds;
    strengthChange(engine, read.b)!.forEach((x, k) => expect(x).toBeCloseTo(adds[k], 9));
    strengthChange(engine, read.a)!.forEach((x, k) => expect(x).toBeCloseTo(-adds[k], 9));
    expect(adds[1]).toBeGreaterThan(0);
  });
});

describe("offerYears", () => {
  // The weakest team gets the strongest team's best quarterback for a receiver.
  const read = engine.readTrade({ a: { rosterId: 1, players: ["QB10"], picks: [] }, b: { rosterId: 4, players: ["WR44"], picks: [] } })!;
  const offer = offerYears(directions, engine, read)!;

  it("carries the engine's change and the table before the trade", () => {
    expect(offer.seasons).toEqual([2026, 2027, 2028]);
    expect(offer.a.change).toEqual(read.a.lineup.years);
    expect(offer.b.change).toEqual(read.b.lineup.years);
    const table = leagueThreeYears(directions);
    expect(offer.a.before).toEqual(table.teams.get(1));
    expect(offer.b.before).toEqual(table.teams.get(4));
  });
  it("moves each team's strength by Direction's own change, and the rank and title share with it", () => {
    for (const k of [0, 1, 2] as const) {
      expect(offer.a.after.years[k].strength).toBeCloseTo(offer.a.before.years[k].strength + offer.a.strength[k], 9);
      expect(offer.b.after.years[k].strength).toBeCloseTo(offer.b.before.years[k].strength + offer.b.strength[k], 9);
    }
    expect(offer.b.strength).toEqual(strengthChange(engine, read.b));
    expect(offer.b.after.years[1].title).toBeGreaterThan(offer.b.before.years[1].title);
    expect(offer.a.after.years[1].title).toBeLessThan(offer.a.before.years[1].title);
  });
  it("reads the later seasons as Direction built again on the rosters after would, where no pick's slot moves", () => {
    const long = rebuilt(1, "QB10", 4, "WR44");
    for (const [side, id] of [[offer.a, 1], [offer.b, 4]] as const) {
      for (const k of [1, 2] as const) {
        const y = long.teams.get(id)!.years[k];
        expect(side.after.years[k].rank).toBe(y.rank);
        // The long way's strength also carries the picks at their new slots.
        expect(side.after.years[k].strength - side.before.years[k].fromPicks).toBeCloseTo(y.fromPlayers, 9);
      }
    }
  });
  it("takes this season's title odds after from the engine's guide", () => {
    expect(offer.a.before.years[0].titleSource).toBe("sim");
    expect(offer.a.after.years[0].title).toBe(read.a.title!.after);
    expect(offer.b.after.years[0].title).toBe(read.b.title!.after);
  });
  it("refuses a Direction that isn't the engine's", () => {
    expect(offerYears({ ...directions, season: 2027 }, engine, read)).toBeNull();
    expect(offerYears({ ...directions, mode: "next" }, engine, read)).toBeNull();
    expect(offerYears({ ...directions, source: "model" }, engine, read)).toBeNull();
    const short = new Map(directions.teams);
    short.delete(4);
    expect(offerYears({ ...directions, teams: short }, engine, read)).toBeNull();
  });
  it("reads on the engine's own Direction (W8's screens), the same table each time", () => {
    expect(engine.directions).toBe(directions);
    expect(engineOfferYears(engine, read)).toEqual(offer);
    expect(engineOfferYears(engine, null)).toBeNull();
    // The table before is read once a Direction, and an offer after it doesn't change it.
    const again = engineOfferYears(engine, engine.readTrade({ a: { rosterId: 2, players: ["RB22"], picks: [] }, b: { rosterId: 3, players: ["RB32"], picks: [] } })!)!;
    expect(again.a.before).toEqual(leagueThreeYears(directions).teams.get(2));
    expect(offerYears(directions, engine, read)!.a.before).toEqual(leagueThreeYears(directions).teams.get(1));
  });
});

describe("leagueAgePictures", () => {
  const pictures = leagueAgePictures(engine, IDS);

  it("fills the lineups Direction fills: a season's points are its strength from players, the fading share its old-core share", () => {
    for (const id of IDS) {
      const d = directions.teams.get(id)!, p = pictures.get(id)!;
      p.years.forEach((y, k) => {
        expect(y.season).toBe(2026 + k);
        expect(y.points).toBeCloseTo(d.years[k].fromPlayers, 9);
        expect(y.starters.reduce((s, x) => s + x.perWeek, 0)).toBeCloseTo(y.points, 9);
        expect(y.starters.reduce((s, x) => s + x.share, 0)).toBeCloseTo(1, 9);
      });
      expect(p.fadingShare).toBeCloseTo(d.oldShare, 9);
    }
  });
  it("ages the lineup a year a season and ranks the league youngest first", () => {
    const strong = pictures.get(1)!, weak = pictures.get(4)!;
    expect(strong.years[0].age).toBeCloseTo(30, 9);
    expect(strong.years[2].age).toBeCloseTo(32, 9);
    expect(strong.years[2].starters.every((s) => s.age === 32)).toBe(true);
    expect(weak.years[0].ageRank).toBe(1);
    expect(strong.years[0].ageRank).toBe(4);
    expect(strong.years[0].leagueAge).toBeCloseTo(26, 9);
  });
  it("lists starters most points first, and the core in all three lineups", () => {
    const p = pictures.get(2)!;
    const pts = p.years[0].starters.map((s) => s.perWeek);
    expect([...pts].sort((a, b) => b - a)).toEqual(pts);
    expect(p.years[0].starters).toHaveLength(6);
    for (const id of p.core) for (const y of p.years) expect(y.starters.some((s) => s.id === id)).toBe(true);
    expect(p.core.length).toBeGreaterThan(0);
  });
  it("has no seasons-left read on the market stand-in and skips a team the engine doesn't hold", () => {
    expect(pictures.get(1)!.seasonsLeft).toBeNull();
    expect(leagueAgePictures(engine, [1, 9]).size).toBe(1);
  });
});

describe("myReadsByLeague", () => {
  const entry = { league: { ...LEAGUE, league_id: "A", name: "A" }, rosters: L.rosters, picks: L.picks, userMap: {} } as unknown as LeagueOverviewEntry;
  const base = {
    leagueOverviewData: { A: entry, B: entry }, myRosterIdByLeague: { A: 1, B: 4 },
    committedSimsByLeague: {}, leagueSimCache: {}, shared: { A: sim, B: sim }, outlook: null, week: 10, season: 2026,
    players: L.players as unknown as Record<string, SleeperPlayer>, pickFcValues: L.pickValues,
    valuesByLeague: { A: { dynasty: L.dynasty, redraft: L.redraft, source: "player" as const }, B: { dynasty: L.dynasty, redraft: L.redraft, source: "player" as const } },
    directionLanes: {},
  };

  it("gives the Direction myDirectionsByLeague gives, with the team's three seasons beside it", () => {
    const reads = myReadsByLeague(base), plain = myDirectionsByLeague(base);
    expect(Object.keys(reads).sort()).toEqual(["A", "B"]);
    expect(reads.A.direction).toEqual(plain.A);
    expect(reads.B.direction).toEqual(plain.B);
    expect(reads.A.years.rosterId).toBe(1);
    expect(reads.B.years.rosterId).toBe(4);
    expect(reads.A.years).toEqual(leagueThreeYears(directions).teams.get(1));
    expect(reads.A.years.years.map((y) => y.rank)).toEqual(plain.A.years.map((y) => y.rank));
  });
  it("reads a league marked Leaving as the season in play only", () => {
    const reads = myReadsByLeague({ ...base, leavingLeagues: new Set(["A"]) });
    expect(reads.A.direction.leaving).toBe(true);
    expect(reads.A.years.window.kind).toBe("leaving");
    expect(reads.B.years.window.kind).not.toBe("leaving");
  });
});
