// Startup draft plan S4 (2026-12-10): the startup pool and the blend. The user, 12/09: "a blend that essentially shows
// the best players available based on my model and the actual fantasy calc value", half and half to start; before the
// NFL draft a kicker is a rookie pick ("Kicker number 1 is 1.01 ... Kicker number 14 is 2.02"); after it rookies go
// "how i always do a rookie draft at that point" (his board in the league's order).

import { describe, it, expect } from "vitest";
import {
  buildStartupPool, peerRatio, sleeperAdpMap, startupAdpKey, startupAvailable, startupBoardRookies, startupModelValues,
  PEER_NEIGHBORS, STARTUP_MODEL_SHARE, type StartupPoolInput, type StartupPoolRow,
} from "@/lib/helpers/startupPool";
import { modelValues, playerSeasons, type ModelValueModel } from "@/lib/projections/modelValue";
import type { NextSeasonRow } from "@/lib/projections/outlook";
import type { ModelPosition } from "@/lib/projections/playerLayer";
import { modelLineupSlots } from "@/lib/projections/teamOutlook";
import { DEFAULT_SCORING } from "@/lib/helpers/scoring";
import type { PickCurve } from "@/lib/helpers/leagueBoard";

const player = (name: string, position: string, extra: { team?: string; age?: number } = {}) => ({ full_name: name, position, team: extra.team ?? "KC", age: extra.age ?? 25 });
const PLAYERS = {
  a: player("Alpha Back", "RB"), b: player("Bravo Wide", "WR"), c: player("Charlie Pass", "QB"), d: player("Delta End", "TE"),
  k: player("Kicker One", "K"), x: player("Nobody Listed", "WR"),
};
const base = (over: Partial<StartupPoolInput> = {}): StartupPoolInput => ({
  kind: "rookies", players: PLAYERS, market: { a: 8000, b: 6000, c: 4000, d: 2000 }, model: new Map([["a", 6000], ["b", 9000], ["c", 4000], ["d", 1000]]), ...over,
});
const byKey = (rows: readonly StartupPoolRow[]) => new Map(rows.map((r) => [r.key, r]));

describe("buildStartupPool: a veteran is half the model's value and half FantasyCalc's", () => {
  it("blends the two, orders by the blend and ranks each side", () => {
    expect(STARTUP_MODEL_SHARE).toBe(0.5);
    const pool = buildStartupPool(base());
    expect(pool.rows.map((r) => [r.key, r.blend])).toEqual([["b", 7500], ["a", 7000], ["c", 4000], ["d", 1500]]);
    const rows = byKey(pool.rows);
    expect(rows.get("b")).toMatchObject({ kind: "player", basis: "both", market: 6000, model: 9000, gap: 3000, rank: 1, posRank: 1, marketRank: 2, modelRank: 1, own: null, taken: false });
    expect(rows.get("a")).toMatchObject({ rank: 2, marketRank: 1, modelRank: 2, gap: -2000 });
    expect(pool.counts).toMatchObject({ both: 4, peers: 0, model: 0, own: 0, picks: 0, rookies: 0, heldOut: 0 });
    expect(pool.modelShare).toBe(0.5);
  });

  it("takes another weight when given one, held to 0..1", () => {
    expect(byKey(buildStartupPool(base({ modelShare: 0.25 })).rows).get("b")!.blend).toBe(6750);
    expect(byKey(buildStartupPool(base({ modelShare: 0 })).rows).get("b")!.blend).toBe(6000);
    expect(buildStartupPool(base({ modelShare: 7 })).modelShare).toBe(1);
  });

  it("lists only QB / RB / WR / TE, and nobody neither side has a number for", () => {
    const pool = buildStartupPool(base({ market: { a: 8000, k: 500, x: 0, ghost: 900 }, model: new Map([["a", 6000]]) }));
    expect(pool.rows.map((r) => r.key)).toEqual(["a"]);
  });

  it("the order never depends on the order the values came in", () => {
    const one = buildStartupPool(base({ market: { a: 5000, b: 5000, c: 5000 }, model: new Map([["a", 5000], ["b", 5000], ["c", 5000]]) }));
    const two = buildStartupPool(base({ market: { c: 5000, b: 5000, a: 5000 }, model: new Map([["c", 5000], ["a", 5000], ["b", 5000]]) }));
    expect(one.rows.map((r) => r.key)).toEqual(two.rows.map((r) => r.key));
  });

  it("puts Sleeper's ADP beside a player and never in the blend", () => {
    const withAdp = buildStartupPool(base({ adp: new Map([["a", 3.4], ["d", 1.1]]) }));
    expect(byKey(withAdp.rows).get("a")!.adp).toBe(3.4);
    expect(byKey(withAdp.rows).get("b")!.adp).toBeNull();
    expect(withAdp.rows.map((r) => [r.key, r.blend])).toEqual(buildStartupPool(base()).rows.map((r) => [r.key, r.blend]));
  });

  it("marks who is taken, by Sleeper id or by name, and keeps their place", () => {
    const pool = buildStartupPool(base({ drafted: new Set(["b", "name:charliepass"]) }));
    expect(pool.rows.filter((r) => r.taken).map((r) => r.key)).toEqual(["b", "c"]);
    expect(byKey(pool.rows).get("a")!.rank).toBe(2);
    expect(startupAvailable(pool).map((r) => r.key)).toEqual(["a", "d"]);
  });
});

describe("buildStartupPool: a player one side has no number for", () => {
  // Seven receivers both sides know, the model at 0.4 of the market; one the model has no line for at 1,000.
  const wrs = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`w${i}`, player(`Wide ${i}`, "WR")]));
  const market = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`w${i}`, 700 + i * 100]));
  const model = new Map(Array.from({ length: 7 }, (_, i) => [`w${i}`, (700 + i * 100) * 0.4] as [string, number]));

  it("no model line: he moves as the players at his position priced nearest him do, not as the market alone", () => {
    const pool = buildStartupPool(base({ players: { ...wrs, hurt: player("Hurt Wide", "WR") }, market: { ...market, hurt: 1000 }, model }));
    const hurt = byKey(pool.rows).get("hurt")!;
    // 0.5 × (1000 × 0.4) + 0.5 × 1000: exactly what a modeled receiver at 1,000 reads.
    expect(hurt).toMatchObject({ basis: "peers", model: null, gap: null, market: 1000, blend: 700 });
    expect(hurt.blend).toBe(byKey(pool.rows).get("w3")!.blend);
    expect(pool.counts.peers).toBe(1);
  });

  it("reads his own position's peers, and the market alone when his position has none", () => {
    const pool = buildStartupPool(base({
      players: { ...wrs, qb: player("Lone Pass", "QB") }, market: { ...market, qb: 1000 }, model,
    }));
    expect(byKey(pool.rows).get("qb")).toMatchObject({ basis: "peers", blend: 1000 });
  });

  it("not listed by FantasyCalc: the model's share of the model's value", () => {
    const pool = buildStartupPool(base({ market: { a: 8000 }, model: new Map([["a", 6000], ["x", 600]]) }));
    expect(byKey(pool.rows).get("x")).toMatchObject({ basis: "model", market: 0, model: 600, blend: 300, gap: 600, marketRank: null });
  });
});

describe("peerRatio", () => {
  const known = [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000].map((market, i) => ({ market, ratio: i < 5 ? 0.2 : 1.2 }));
  it("is the middle ratio of the nearest PEER_NEIGHBORS by market value", () => {
    expect(PEER_NEIGHBORS).toBe(7);
    expect(peerRatio(known, 150)).toBe(0.2);
    expect(peerRatio(known, 950)).toBe(1.2);
    expect(peerRatio(known, 5000)).toBe(1.2);
    expect(peerRatio(known, 0)).toBe(0.2);
  });
  it("is 1 with nobody to read", () => {
    expect(peerRatio([], 500)).toBe(1);
  });
});

describe("buildStartupPool: a kicker startup's rookie picks", () => {
  const values: Record<string, number> = { "2027-1": 3000, "2027-2": 1500 };
  for (let i = 1; i <= 12; i++) values[`2027-1.${String(i).padStart(2, "0")}`] = 8000 - i * 400;
  const marketValues = { "2027-1": 2900, "2027-2": 1700 };
  const picks = { season: "2027", teams: 12, rounds: 2, taken: 0, values, marketValues };

  it("one row for each pick, at the user's Pick Values for its exact slot, FantasyCalc's price beside it", () => {
    const pool = buildStartupPool(base({ kind: "kickers", picks }));
    const rows = byKey(pool.rows);
    expect(pool.counts.picks).toBe(24);
    expect(rows.get("pick:1.01")).toMatchObject({ kind: "pick", pos: "PICK", name: "Rookie pick 1.01", basis: "own", own: 7600, blend: 7600, market: 2900, model: null, gap: 4700, adp: null, playerId: null });
    expect(rows.get("pick:1.01")!.pick).toEqual({ n: 1, slot: "1.01", round: 1, inRound: 1, next: true });
    // Kicker 14 of 12 teams is 2.02 (the user, 12/09); a round priced by the round alone reads the round.
    expect(rows.get("pick:2.02")).toMatchObject({ own: 1500, blend: 1500, market: 1700, gap: -200 });
    expect(rows.get("pick:2.02")!.pick).toMatchObject({ n: 14, round: 2, inRound: 2, next: false });
    // Among the veterans by value: 1.01 (7,600) over Alpha Back (7,000), under Bravo Wide (7,500)? No: 7,600 leads.
    expect(pool.rows.slice(0, 3).map((r) => r.key)).toEqual(["pick:1.01", "b", "pick:1.02"]);
    expect(rows.get("pick:1.02")!.posRank).toBe(2);
    expect(pool.picksUnpriced).toBe(false);
  });

  it("picks already taken are marked, the next kicker's is the only one to take", () => {
    const pool = buildStartupPool(base({ kind: "kickers", picks: { ...picks, taken: 13 } }));
    const rows = byKey(pool.rows);
    expect(pool.rows.filter((r) => r.kind === "pick" && r.taken)).toHaveLength(13);
    expect(rows.get("pick:2.01")).toMatchObject({ taken: true });
    expect(rows.get("pick:2.02")!.pick!.next).toBe(true);
    const open = startupAvailable(pool);
    expect(open.filter((r) => r.kind === "pick").map((r) => r.key)).toEqual(["pick:2.02"]);
    expect(open.filter((r) => r.kind === "player")).toHaveLength(4);
    // Every pick taken: none left to take.
    expect(startupAvailable(buildStartupPool(base({ kind: "kickers", picks: { ...picks, taken: 24 } }))).some((r) => r.kind === "pick")).toBe(false);
  });

  it("a pick goes ahead of a player at the same value", () => {
    const pool = buildStartupPool(base({ kind: "kickers", market: { a: 7600 }, model: new Map([["a", 7600]]), picks }));
    expect(pool.rows.slice(0, 2).map((r) => r.key)).toEqual(["pick:1.01", "a"]);
  });

  it("leaves out the class's prospects Sleeper lists: the kickers stand for them", () => {
    const pool = buildStartupPool(base({ kind: "kickers", picks, classRookies: [{ playerId: "b", name: "Bravo Wide" }] }));
    expect(pool.rows.some((r) => r.key === "b")).toBe(false);
    expect(pool.counts.heldOut).toBe(1);
    // A startup that takes the class keeps them.
    expect(buildStartupPool(base({ kind: "rookies", classRookies: [{ playerId: "b", name: "Bravo Wide" }] })).rows.some((r) => r.key === "b")).toBe(true);
  });

  it("says so when the class has no price at all, and builds no pick for a startup that takes rookies", () => {
    expect(buildStartupPool(base({ kind: "kickers", picks: { ...picks, values: {}, marketValues: {} } })).picksUnpriced).toBe(true);
    expect(buildStartupPool(base({ kind: "rookies", picks })).counts.picks).toBe(0);
  });
});

describe("buildStartupPool: a startup that takes the class reads the user's board", () => {
  const rookies = [
    { playerId: "b", name: "Bravo Wide", pos: "WR", team: "NYJ", place: 1, ovr: 2, value: 7900 },
    { playerId: null, name: "Echo Rook Jr.", pos: "RB", team: null, place: 2, ovr: 1, value: 6400 },
    { playerId: null, name: "Fresh Face", pos: "TE", team: null, place: 3, ovr: 3, value: 5300 },
  ];
  const players = { ...PLAYERS, e: player("Echo Rook", "RB", { team: "DAL", age: 21 }) };

  it("a board rookie is worth the user's Pick Values at his place: the market and the model sit beside it", () => {
    const pool = buildStartupPool(base({
      players, rookies, market: { a: 8000, b: 6000, e: 3000 }, model: new Map([["a", 6000], ["b", 9000], ["e", 2000]]),
      classRookies: [{ playerId: "e", name: "Echo Rook" }], adp: new Map([["e", 22.5]]),
    }));
    const rows = byKey(pool.rows);
    expect(rows.get("b")).toMatchObject({ kind: "rookie", basis: "own", own: 7900, blend: 7900, market: 6000, model: 9000, gap: 1900, team: "NYJ", board: { place: 1, ovr: 2 } });
    // Not linked yet: found by name in the class Sleeper lists, so his own generic row isn't listed twice.
    expect(rows.get("e")).toMatchObject({ kind: "rookie", playerId: "e", blend: 6400, market: 3000, adp: 22.5, team: "DAL", age: 21 });
    expect(pool.rows.filter((r) => r.playerId === "e")).toHaveLength(1);
    // Sleeper doesn't list him at all: still on the board, with no market number.
    expect(rows.get("rookie:freshface")).toMatchObject({ kind: "rookie", playerId: null, blend: 5300, market: 0, gap: null, model: null });
    expect(pool.rows.map((r) => r.key)).toEqual(["b", "a", "e", "rookie:freshface"]);
    expect(pool.counts).toMatchObject({ rookies: 3, own: 3, both: 1 });
  });

  it("a rookie taken is marked by his name when the board hasn't linked him", () => {
    const pool = buildStartupPool(base({ players, rookies, drafted: new Set(["name:freshface"]) }));
    expect(byKey(pool.rows).get("rookie:freshface")!.taken).toBe(true);
  });

  it("a kicker startup never reads the board", () => {
    const pool = buildStartupPool(base({ kind: "kickers", rookies }));
    expect(pool.counts.rookies).toBe(0);
    expect(byKey(pool.rows).get("b")).toMatchObject({ kind: "player", basis: "both" });
  });
});

describe("startupBoardRookies", () => {
  const curve: PickCurve = { year: 2027, slots: 12, values: [7900, 6400, 5300, 4800] };
  const rows = [
    { name: "One", position: "RB", overall_rank: 1, sleeper_id: "11", draft_team: "DAL" },
    { name: "Two", position: "QB", overall_rank: 2, sleeper_id: null, draft_team: null },
    { name: "Unranked", position: "WR", overall_rank: null, sleeper_id: "13", draft_team: null },
    { name: "Three", position: "WR", overall_rank: 3 },
  ];

  it("values each ranked rookie at the pick of his place in the list, and leaves the unranked out", () => {
    expect(startupBoardRookies(rows, null, curve)).toEqual([
      { playerId: "11", name: "One", pos: "RB", team: "DAL", place: 1, ovr: 1, value: 7900 },
      { playerId: null, name: "Two", pos: "QB", team: null, place: 2, ovr: 2, value: 6400 },
      { playerId: null, name: "Three", pos: "WR", team: null, place: 3, ovr: 3, value: 5300 },
    ]);
  });

  it("reads the league's order when given it: a quarterback a Superflex league moves up takes the earlier pick's value", () => {
    const places = new Map([[rows[1], { place: 1, ovr: 2 }], [rows[0], { place: 2, ovr: 1 }], [rows[3], { place: 3, ovr: 3 }]]);
    const out = startupBoardRookies([rows[1], rows[0], rows[3], rows[2]], places, curve);
    expect(out.map((r) => [r.name, r.place, r.ovr, r.value])).toEqual([["Two", 1, 2, 7900], ["One", 2, 1, 6400], ["Three", 3, 3, 5300]]);
  });

  it("has nothing to value them with when the class has no pick values", () => {
    expect(startupBoardRookies(rows, null, null)).toEqual([]);
  });
});

describe("startupModelValues", () => {
  const flat = (k: number[]): ModelValueModel["pos"][ModelPosition] => ({ later: [{ age: 22, k }, { age: 30, k: k.map((x) => x / 2) }], sigmaNext: 0.5, sigmaYear: 0.4 });
  const MODEL: ModelValueModel = {
    builtAt: "2026-12-01T00:00:00Z", trainedOn: [2014, 2025],
    pos: { QB: flat([0.9, 0.8, 0.7]), RB: flat([0.9, 0.8, 0.7]), WR: flat([0.9, 0.8, 0.7]), TE: flat([0.9, 0.8, 0.7]) },
  };
  const nextRow = (id: string, pos: ModelPosition, age: number, ppg: number, games: number): NextSeasonRow => ({
    gsis: `g${id}`, sleeperId: id, name: `P${id}`, pos, team: "KC", age, games, st: { rec: ppg }, base: { rec: ppg }, baseGames: 12, why: [],
  });
  const next = [nextRow("1", "RB", 24, 18, 16), nextRow("2", "RB", 29, 14, 15), nextRow("3", "WR", 23, 16, 16), nextRow("4", "WR", 27, 9, 14), nextRow("5", "QB", 26, 20, 16), nextRow("6", "TE", 25, 8, 15)];
  const league = { roster_positions: ["QB", "RB", "WR", "TE", "BN"], scoring_settings: DEFAULT_SCORING };
  const marketDynasty = { "1": 9000, "2": 3000, "3": 7000, "4": 1500, "5": 6000, "6": 1000, "9": 4000 };

  it("is the model's dynasty value as Model vs Market reads it, for the players with a next-season line", () => {
    const got = startupModelValues({ ros: [], next, league, teams: 2, marketDynasty, marketRedraft: {}, model: MODEL });
    const seasons = playerSeasons([], next, DEFAULT_SCORING, MODEL);
    const want = modelValues({ players: seasons, slots: modelLineupSlots(league.roster_positions), teams: 2, marketDynasty, marketRedraft: {}, model: MODEL });
    expect(got.size).toBe(6);
    for (const [id, v] of got) expect(v).toBe(want.values.get(id)!.dynasty);
    // Together the modeled players are worth what the market gives them (rounding aside): the blend invents no value.
    const total = [...got.values()].reduce((s, v) => s + v, 0);
    expect(Math.abs(total - (9000 + 3000 + 7000 + 1500 + 6000 + 1000))).toBeLessThan(6);
    // Player 9 has no line: no value, not a value of nothing.
    expect(got.has("9")).toBe(false);
  });

  it("is empty when the league has no lineup the model fills, no scoring or no lines", () => {
    expect(startupModelValues({ ros: [], next, league: { roster_positions: ["BN"], scoring_settings: DEFAULT_SCORING }, teams: 12, marketDynasty, marketRedraft: {}, model: MODEL }).size).toBe(0);
    expect(startupModelValues({ ros: [], next, league: { roster_positions: ["QB"], scoring_settings: null }, teams: 12, marketDynasty, marketRedraft: {}, model: MODEL }).size).toBe(0);
    expect(startupModelValues({ ros: [], next: [], league, teams: 12, marketDynasty, marketRedraft: {}, model: MODEL }).size).toBe(0);
    // Nothing to put on the market's scale.
    expect(startupModelValues({ ros: [], next, league, teams: 2, marketDynasty: {}, marketRedraft: {}, model: MODEL }).size).toBe(0);
  });
});

describe("Sleeper's ADP", () => {
  it("a Superflex or two-QB league reads the 2QB column; a one-QB league its catch scoring's", () => {
    expect(startupAdpKey({ roster_positions: ["QB", "RB", "SUPER_FLEX"] })).toBe("adp_dynasty_2qb");
    expect(startupAdpKey({ roster_positions: ["QB", "QB", "RB"] })).toBe("adp_dynasty_2qb");
    expect(startupAdpKey(null)).toBe("adp_dynasty_2qb");
    expect(startupAdpKey({ roster_positions: ["QB", "RB"], scoring_settings: { rec: 1 } })).toBe("adp_dynasty_ppr");
    expect(startupAdpKey({ roster_positions: ["QB", "RB"], scoring_settings: { rec: 0.5 } })).toBe("adp_dynasty_half_ppr");
    expect(startupAdpKey({ roster_positions: ["QB", "RB"], scoring_settings: { rec: 0 } })).toBe("adp_dynasty_std");
  });

  it("keeps the players Sleeper has an ADP for (999 is none)", () => {
    const entries = [
      { player_id: "1", stats: { adp_dynasty_2qb: 1, adp_dynasty_ppr: 11.5 } },
      { player_id: 2, stats: { adp_dynasty_2qb: 281.4 } },
      { player_id: "3", stats: { adp_dynasty_2qb: 999 } },
      { player_id: "4", stats: {} },
      { player_id: "5" },
      null,
      { stats: { adp_dynasty_2qb: 4 } },
    ];
    expect([...sleeperAdpMap(entries, "adp_dynasty_2qb")]).toEqual([["1", 1], ["2", 281.4]]);
    expect([...sleeperAdpMap(entries, "adp_dynasty_ppr")]).toEqual([["1", 11.5]]);
  });
});
