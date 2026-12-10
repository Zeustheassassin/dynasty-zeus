// Startup draft plan S8 (2026-12-10): "grade blend against each side a season on". The blend is half the model's value
// and half FantasyCalc's (the user, 12/09: half and half to start, measured later). A saved startup's board is read a
// season later against what each player turned into: his season's points above a replacement starter, given 40% of
// the board's value, plus 80% of FantasyCalc's value for him today.
import { describe, it, expect } from "vitest";
import {
  GRADE_MIN_PLAYERS, LATER_KEEP, SEASON_SHARE, gradedRows, seasonIsOver, seasonRead, startupGrade, type StartupGradeInput,
} from "@/lib/helpers/startupGrade";
import type { ReportPickInput, ReportRow } from "@/lib/helpers/startupReport";

const N = 40;
// Forty players: the market has them 8,000 down by 100; the model has the even ones 1,000 higher and the odd ones
// 1,000 lower. The blend is half of each.
const row = (i: number, over: Partial<ReportRow> = {}): ReportRow => {
  const market = 8000 - i * 100, model = market + (i % 2 === 0 ? 1000 : -1000);
  return {
    key: `p${i}`, kind: "player", playerId: `p${i}`, name: `Player ${i}`, pos: i % 4 === 0 ? "QB" : "WR", team: "KC", age: 25,
    market, model, own: null, blend: (market + model) / 2, basis: "both", adp: i + 1, rank: i + 1, tier: 1, ...over,
  };
};
const ROWS = Array.from({ length: N }, (_, i) => row(i));
const PICKS: ReportPickInput[] = ROWS.map((r, i) => ({
  pickNo: i + 1, round: Math.ceil((i + 1) / 2), slot: "1.01", rosterId: (i % 2) + 1, originalRosterId: (i % 2) + 1,
  playerId: r.key, name: r.name, pos: r.pos, team: "KC", kicker: null,
}));
const input = (now: (r: ReportRow) => number, over: Partial<StartupGradeInput> = {}): StartupGradeInput => ({
  rows: ROWS, picks: PICKS, modelShare: 0.5, now: Object.fromEntries(ROWS.map((r) => [r.key, now(r)])), season: null, ...over,
});

describe("startupGrade: today's value alone (the season isn't over)", () => {
  it("the market was right: FantasyCalc is closest and the best share of the model is none", () => {
    const g = startupGrade(input((r) => r.market))!;
    expect(g.basis).toBe("value");
    expect(g.players).toBe(N);
    expect(g.best).toBe("market");
    expect(g.sides.market.miss).toBeCloseTo(0, 6);
    expect(g.sides.blend.miss).toBeCloseTo(500, 6);
    expect(g.sides.model.miss).toBeCloseTo(1000, 6);
    expect(g.bestShare).toBeCloseTo(0, 6);
    expect(g.nearer).toEqual({ model: 0, market: N });
  });

  it("the model was right: it is closest and the best share is all of it", () => {
    const g = startupGrade(input((r) => r.model!))!;
    expect(g.best).toBe("model");
    expect(g.bestShare).toBeCloseTo(1, 6);
    expect(g.nearer).toEqual({ model: N, market: 0 });
    expect(g.sides.model.rank).toBeCloseTo(1, 6);
  });

  it("the truth in between: the blend is closest and the best share is what it uses", () => {
    const g = startupGrade(input((r) => r.blend))!;
    expect(g.best).toBe("blend");
    expect(g.sides.blend.miss).toBeCloseTo(0, 6);
    expect(g.bestShare).toBeCloseTo(0.5, 6);
    expect(g.bestMiss).toBeCloseTo(0, 6);
  });

  it("puts what they turned into on the board's scale: a market that doubled every value moved nobody", () => {
    const g = startupGrade(input((r) => r.market * 2))!;
    expect(g.sides.market.miss).toBeCloseTo(0, 6);
    expect([...g.risers, ...g.fallers].every((p) => p.outcome === p.market)).toBe(true);
  });

  it("each team: its players on the blend at the draft and what they turned into", () => {
    const g = startupGrade(input((r) => (r.rank % 2 === 1 ? r.blend + 500 : r.blend - 500)))!;
    // Roster 1 took the players at ranks 1, 3, 5 ... (all up 500), roster 2 the others (all down 500).
    expect(g.teams.map((t) => [t.rosterId, t.rank, t.players])).toEqual([[1, 1, 20], [2, 2, 20]]);
    expect(g.teams[0].outcome - g.teams[0].then).toBe(10000);
    expect(g.teams[1].outcome - g.teams[1].then).toBe(-10000);
    expect(g.risers).toHaveLength(6);
    expect(g.fallers.every((p) => p.outcome < p.blend)).toBe(true);
  });

  it("null with too few players to grade, or no values for today", () => {
    expect(startupGrade({ ...input((r) => r.market), rows: ROWS.slice(0, GRADE_MIN_PLAYERS - 1), picks: PICKS.slice(0, GRADE_MIN_PLAYERS - 1) })).toBeNull();
    expect(startupGrade({ ...input((r) => r.market), now: {} })).toBeNull();
  });
});

describe("startupGrade: the season counted", () => {
  it("gives the season its share of the board by points above replacement, and today's value the rest", () => {
    // Only player 0 scored above replacement; everyone is still worth today what the market said.
    const season = { points: new Map([["p0", 400], ["p1", 150]]), replacement: { QB: 300, WR: 200 } };
    const g = startupGrade(input((r) => r.market, { season }))!;
    expect(g.basis).toBe("season");
    const total = ROWS.reduce((s, r) => s + r.market, 0);
    // Before the totals are set equal: 0.4 of the board to the season (all to player 0) + 0.8 of today's values.
    const scale = total / (SEASON_SHARE * total + LATER_KEEP * total);
    const top = g.risers[0];
    expect(top.key).toBe("p0");
    expect(top.season).toBe(Math.round(SEASON_SHARE * total * scale));
    expect(top.outcome).toBe(Math.round((SEASON_SHARE * total + LATER_KEEP * 8000) * scale));
    // Everyone else kept 0.8 / 1.2 of what the market said.
    expect(g.fallers.every((p) => p.season === 0)).toBe(true);
  });

  it("a season nobody on the board scored in falls back to today's value", () => {
    const g = startupGrade(input((r) => r.market, { season: { points: new Map(), replacement: { QB: 300, WR: 200 } } }))!;
    expect(g.basis).toBe("value");
  });
});

describe("gradedRows: who is graded", () => {
  it("players both sides had a number for, inside the part of the board the draft reached on any of the three orders", () => {
    const rows = [
      ...ROWS,
      row(50, { key: "pick:1.01", kind: "pick", playerId: null, basis: "own", model: null, own: 9000, blend: 9000, rank: 41 }),
      row(51, { key: "nomodel", playerId: "nomodel", basis: "peers", model: null, rank: 42 }),
      row(52, { key: "rookie", kind: "rookie", playerId: "rookie", basis: "own", own: 7000, rank: 43 }),
      // Deep on the blend and the market, but the model has him first: inside the model's reach.
      row(53, { key: "modelOnly", playerId: "modelOnly", market: 100, model: 99999, blend: 50, rank: 44 }),
      row(54, { key: "deep", playerId: "deep", market: 90, model: 80, blend: 85, rank: 45 }),
    ];
    const keys = gradedRows(rows, 10).map((r) => r.key);
    expect(keys).toContain("p0");
    expect(keys).toContain("modelOnly");
    expect(keys).not.toContain("deep");
    expect(keys).not.toContain("pick:1.01");
    expect(keys).not.toContain("nomodel");
    expect(keys).not.toContain("rookie");
    // The first ten on the blend are the first ten on the market; the model's ten add its even players further down.
    expect(keys.every((k) => k === "modelOnly" || Number(k.slice(1)) < 20)).toBe(true);
  });
});

describe("seasonRead and seasonIsOver", () => {
  it("scores Sleeper's season totals in the league's scoring and finds a replacement starter at each position", () => {
    const stats: Record<string, Record<string, number>> = {};
    for (let i = 0; i < 6; i++) stats[`w${i}`] = { rec: 100 - i * 10 };
    stats.q0 = { pass_td: 30 }; stats.q1 = { pass_td: 20 }; stats.k0 = { rec: 500 }; stats.none = {};
    const read = seasonRead({
      stats, posOf: (id) => (id.startsWith("w") ? "WR" : id.startsWith("q") ? "QB" : id === "k0" ? "K" : "WR"),
      scoring: { rec: 1, pass_td: 4 }, rosterPositions: ["QB", "WR", "WR", "BN", "K"], teams: 2,
    })!;
    expect(read.points.get("w0")).toBe(100);
    expect(read.points.get("q0")).toBe(120);
    expect(read.points.has("k0")).toBe(false);
    expect(read.points.has("none")).toBe(false);
    // Two teams start four receivers: the fifth (60) is the replacement. Both quarterbacks start: none left.
    expect(read.replacement).toMatchObject({ WR: 60, QB: 0 });
    expect(seasonRead({ stats: {}, posOf: () => "WR", scoring: { rec: 1 }, rosterPositions: ["WR"], teams: 2 })).toBeNull();
    expect(seasonRead({ stats, posOf: () => "WR", scoring: null, rosterPositions: ["WR"], teams: 2 })).toBeNull();
  });

  it("a season is over once Sleeper's state is past its regular season", () => {
    expect(seasonIsOver("2027", { season: "2027", season_type: "regular", week: 14 })).toBe(false);
    expect(seasonIsOver("2027", { season: "2027", season_type: "pre", week: 1 })).toBe(false);
    expect(seasonIsOver("2027", { season: "2027", season_type: "post", week: 1 })).toBe(true);
    // The offseason: Sleeper's state already names the season to come, so a January 2027 startup read in March 2027 has no season yet.
    expect(seasonIsOver("2027", { season: "2027", season_type: "off", week: 0 })).toBe(false);
    expect(seasonIsOver("2027", { season: "2028", season_type: "off", week: 0 })).toBe(true);
    expect(seasonIsOver("2027", { season: "2027", season_type: "regular", week: 19 })).toBe(true);
    expect(seasonIsOver("2027", { season: "2028", season_type: "pre", week: 1 })).toBe(true);
    expect(seasonIsOver("2027", { season: "2026", season_type: "post", week: 1 })).toBe(false);
    expect(seasonIsOver("2027", null)).toBe(false);
  });
});
