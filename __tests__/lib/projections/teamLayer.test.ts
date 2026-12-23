import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { GameRow, TeamGameRow } from "@/lib/nflverse/ingest";
import {
  easternHour, lastGamesTeamMean, leagueMeans, projectTeamGames, RATED_STATS, ratingsBeforeGames, TEAM_TARGETS, TEAM_TZ,
  teamFeatureNames, teamFeatures, teamGames, vegasView, type TeamLayerModel,
} from "@/lib/projections/teamLayer";
import type { LinearModel } from "@/lib/projections/linearModel";
import { DEFAULT_CONTEXT, type TeamGameContext } from "@/lib/projections/teamContext";

const game = (over: Partial<GameRow> & Pick<GameRow, "game_id" | "season" | "week" | "home_team" | "away_team">): GameRow => ({
  kickoff_at: "2025-09-07T17:00:00.000Z", away_score: null, home_score: null, neutral_site: false, away_rest: 7, home_rest: 7,
  spread_line: 3, total_line: 45, away_moneyline: null, home_moneyline: null, div_game: false, roof: "outdoors", surface: null,
  temp: null, wind: null, away_qb_gsis: null, home_qb_gsis: null, away_qb_name: null, home_qb_name: null, away_coach: null,
  home_coach: null, referee: null, stadium_id: null, stadium: null, pff_game_id: null, espn_game_id: null, pfr_game_id: null, ...over,
});
const side = (g: GameRow, team: string, points: number, plays = 60): TeamGameRow => ({
  game_id: g.game_id, team, season: g.season, week: g.week, opponent: team === g.home_team ? g.away_team : g.home_team,
  is_home: team === g.home_team, points_for: points, points_against: null,
  box: { passing_yards: 200, rushing_yards: 100, passing_tds: 1, rushing_tds: 1 },
  pbp: { plays, dropbacks: plays * 0.6, designed_rushes: plays * 0.4, drives: 10, pass_plays: plays * 0.6 },
});

describe("teamGames", () => {
  it("gives both sides of each game, the listed home side, neutral sites, and unplayed games", () => {
    const g1 = game({ game_id: "a", season: 2025, week: 1, home_team: "KC", away_team: "LAC", neutral_site: true, roof: "dome" });
    const g2 = game({ game_id: "b", season: 2025, week: 2, home_team: "KC", away_team: "BUF" });
    const tgs = teamGames([g1, g2], [side(g1, "KC", 21), side(g1, "LAC", 27)]);
    expect(tgs.map((g) => `${g.gameId}|${g.team}|${g.home}|${g.listedHome}|${!!g.row}|${g.indoor}`)).toEqual([
      "a|KC|0|true|true|true", "a|LAC|0|false|true|true", "b|BUF|-1|false|false|false", "b|KC|1|true|false|false",
    ]);
  });
});

describe("teamGames: indoors", () => {
  // 12/23: nflverse leaves a retractable roof blank until the game. It read as outdoors, so the game had no weather
  // (a roof not called yet counts as closed there) but no indoor lift either.
  it("a retractable roof not called yet is indoors; called open it is not; open air with no roof given is not", () => {
    const indoorOf = (over: Partial<GameRow>) => teamGames([game({ game_id: "x", season: 2026, week: 16, home_team: "IND", away_team: "CIN", ...over })], [])[0].indoor;
    expect(indoorOf({ stadium_id: "IND00", roof: null })).toBe(true);
    expect(indoorOf({ stadium_id: "IND00", roof: "closed" })).toBe(true);
    expect(indoorOf({ stadium_id: "IND00", roof: "open" })).toBe(false);
    expect(indoorOf({ stadium_id: "CHI98", roof: null })).toBe(false);
    expect(indoorOf({ stadium_id: "CHI98", roof: "outdoors" })).toBe(false);
  });
});

describe("vegasView", () => {
  it("reads nflverse's sign (> 0 = listed home favored) into each side's margin and implied total", () => {
    expect(vegasView({ listedHome: true, spreadLine: 3, totalLine: 45 })).toEqual({ margin: 3, teamTotal: 24, total: 45 });
    expect(vegasView({ listedHome: false, spreadLine: 3, totalLine: 45 })).toEqual({ margin: -3, teamTotal: 21, total: 45 });
    expect(vegasView({ listedHome: true, spreadLine: null, totalLine: 45 })).toBeNull();
  });
});

describe("ratingsBeforeGames", () => {
  // KC: 30 points in week 1, 10 in week 2, then week 3 unplayed.
  const g1 = game({ game_id: "g1", season: 2025, week: 1, home_team: "KC", away_team: "LV" });
  const g2 = game({ game_id: "g2", season: 2025, week: 2, home_team: "DEN", away_team: "KC", home_qb_gsis: "Q2", away_qb_gsis: "Q1" });
  const g3 = game({ game_id: "g3", season: 2025, week: 3, home_team: "KC", away_team: "SF", home_qb_gsis: "Q9" });
  const rows = [side(g1, "KC", 30), side(g1, "LV", 20), side(g2, "KC", 10), side(g2, "DEN", 20)];
  const tgs = teamGames([g1, g2, g3], rows);
  const pts = RATED_STATS.findIndex((s) => s.key === "points");
  const means = leagueMeans(rows); // 2025 only: its own average (20) stands in for last season's

  it("uses only earlier games, recent ones weighted more, pulled toward the league average", () => {
    const r = ratingsBeforeGames(tgs, means, { halfLife: 1, carry: 1, prior: 1 });
    expect(r.get("g1|KC")!.off[pts]).toBeCloseTo(20, 10); // nothing before week 1: the prior alone
    expect(r.get("g2|KC")!.off[pts]).toBeCloseTo((30 + 20) / 2, 10);
    // Before week 3: week 2 (10, weight 1), week 1 (30, weight ½), prior (20, weight 1).
    expect(r.get("g3|KC")!.off[pts]).toBeCloseTo((10 + 15 + 20) / 2.5, 10);
    // KC's defense before week 3: allowed 20 and 20.
    expect(r.get("g3|KC")!.def[pts]).toBeCloseTo(20, 10);
    expect(r.get("g3|KC")!.lastQb).toBe("Q1");
  });

  it("feature vectors match the names, and the situation is read right", () => {
    const r = ratingsBeforeGames(tgs, means, { halfLife: 4, carry: 1, prior: 2 });
    const kc3 = tgs.find((g) => g.gameId === "g3" && g.team === "KC")!;
    const x = teamFeatures(kc3, r, "alone")!;
    const names = teamFeatureNames("alone");
    expect(x).toHaveLength(names.length);
    const at = (n: string) => x[names.indexOf(n)];
    expect(at("home")).toBe(1);
    expect(at("new_qb")).toBe(1); // Q9 starts after Q1
    expect(teamFeatures(kc3, r, "vegas")).toHaveLength(teamFeatureNames("vegas").length);
  });
});

describe("situation flags", () => {
  it("short week, off a bye, time zones, a west-coast team at 1 pm ET", () => {
    const g = game({ game_id: "x", season: 2025, week: 9, home_team: "MIA", away_team: "SEA", away_rest: 4, home_rest: 13, kickoff_at: "2025-11-02T18:00:00.000Z" });
    const tgs = teamGames([g], []);
    const r = ratingsBeforeGames(tgs, new Map(), { halfLife: 4, carry: 1, prior: 2 });
    const names = teamFeatureNames("alone");
    const sea = teamFeatures(tgs.find((t) => t.team === "SEA")!, r, "alone")!;
    const mia = teamFeatures(tgs.find((t) => t.team === "MIA")!, r, "alone")!;
    const at = (x: number[], n: string) => x[names.indexOf(n)];
    expect([at(sea, "short_week"), at(sea, "tz_shift"), at(sea, "west_early"), at(sea, "opp_off_bye")]).toEqual([1, 3, 1, 1]);
    expect([at(mia, "off_bye"), at(mia, "tz_shift"), at(mia, "west_early")]).toEqual([1, 0, 0]);
    expect(easternHour("2025-11-02T18:00:00.000Z")).toBe(13);
    expect(Object.keys(TEAM_TZ)).toHaveLength(32);
  });
});

describe("lastGamesTeamMean", () => {
  it("averages a team's last 4 played games before each game", () => {
    const gs = [1, 2, 3, 4, 5, 6].map((w) => game({ game_id: `w${w}`, season: 2025, week: w, home_team: "KC", away_team: "LV" }));
    const rows = gs.slice(0, 5).flatMap((g, i) => [side(g, "KC", 10 * (i + 1)), side(g, "LV", 0)]);
    const m = lastGamesTeamMean(teamGames(gs, rows), TEAM_TARGETS.find((t) => t.key === "points")!);
    expect(m.get("w1|KC")).toBeNull();
    expect(m.get("w3|KC")).toBe(15);
    expect(m.get("w6|KC")).toBe((20 + 30 + 40 + 50) / 4);
  });
});

describe("projectTeamGames", () => {
  const flat = (features: string[], intercept: number): LinearModel => ({
    features, means: features.map(() => 0), sds: features.map(() => 0), beta: features.map(() => 0), intercept, lambda: 1, n: 1,
  });
  const model: TeamLayerModel = {
    builtAt: "", trainedOn: [2025],
    targets: {
      points: {
        params: { alone: { halfLife: 4, carry: 1, prior: 2 }, vegas: { halfLife: 4, carry: 1, prior: 2 } },
        models: { alone: flat(teamFeatureNames("alone"), 22), vegas: flat(teamFeatureNames("vegas"), -1.5) },
        vegasOffset: true,
      },
    },
  };
  const g = game({ game_id: "n", season: 2025, week: 5, home_team: "BUF", away_team: "NYJ", spread_line: 7, total_line: 44 });
  const noLine = game({ game_id: "m", season: 2025, week: 6, home_team: "BUF", away_team: "MIA", spread_line: null, total_line: null });

  it("starts '+ Vegas' points from the implied team total, and falls back to the model alone without a line", () => {
    const out = projectTeamGames(model, [g, noLine], [], () => true, true);
    const pick = (id: string, team: string) => out.find((p) => p.gameId === id && p.team === team)!;
    expect(pick("n", "BUF")).toMatchObject({ variant: "vegas", values: { points: 25.5 - 1.5 } });
    expect(pick("n", "NYJ").values.points).toBeCloseTo(18.5 - 1.5, 10);
    expect(pick("m", "BUF")).toMatchObject({ variant: "alone", values: { points: 22 } });
    expect(projectTeamGames(model, [g], [], () => true, false)[0].values.points).toBe(22);
  });
});

describe("projectTeamGames with a context (stage 8)", () => {
  const names = teamFeatureNames("alone", ["weather", "qb"]);
  const lm = (beta: Record<string, number>, intercept: number): LinearModel => ({
    features: names, means: names.map(() => 0), sds: names.map((n) => (n in beta ? 1 : 0)), beta: names.map((n) => beta[n] ?? 0), intercept, lambda: 1, n: 1,
  });
  const model: TeamLayerModel = {
    builtAt: "", trainedOn: [2025],
    targets: {
      pass_yd: {
        params: { alone: { halfLife: 4, carry: 1, prior: 2 }, vegas: { halfLife: 4, carry: 1, prior: 2 } },
        models: { alone: lm({ wx_wind: -2, qb_epa_gap: 100 }, 230), vegas: lm({}, 0) },
        vegasOffset: false,
      },
    },
    context: { ...DEFAULT_CONTEXT, groups: ["weather", "qb"], qbPrior: { epa: 0, sack: 0.07, int: 0.03, ay: 8, scr: 0.05, td: 0.04 } },
  };
  const g = game({ game_id: "w", season: 2025, week: 5, home_team: "BUF", away_team: "NYJ", spread_line: null, total_line: null });
  const windy = { source: "forecast" as const, features: [26, 11, 0, 0, 0], temp_f: 45, wind_mph: 26, precip_in: 0, snow_in: 0, precip_prob: null, odds: null };
  const contexts = new Map<string, TeamGameContext>([["w|BUF", {
    weather: windy, qb: { epa: -0.2, sack: 0.07, int: 0.03, ay: 8, scr: 0.05, td: 0.04, exp: 1 }, qbId: "Q", caller: null, callerName: null, callerNew: 0, hcNew: 0,
  }]]);

  it("reads the game's weather and the QB gap, and says what each group added", () => {
    const out = projectTeamGames(model, [g], [], (t) => t.team === "BUF", false, contexts);
    const buf = out[0];
    // The prior rating's EPA per dropback is 0 (no rows), so the QB gap is −0.2.
    expect(buf.values.pass_yd).toBeCloseTo(230 - 2 * 26 - 20, 6);
    expect(buf.effects!.weather!.pass_yd).toBeCloseTo(-2 * (26 - 6), 6); // vs a calm day
    expect(buf.effects!.qb!.pass_yd).toBeCloseTo(-20, 6);
    // No context for NYJ: no weather, an unknown QB.
    expect(projectTeamGames(model, [g], [], (t) => t.team === "NYJ", false, contexts)[0].values.pass_yd).toBeCloseTo(230, 6);
  });
});

describe("the shipped model", () => {
  it("has both variants for every target, built on today's feature list", () => {
    const shipped = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../lib/projections/models/teamLayer.json"), "utf8")) as TeamLayerModel;
    expect(Object.keys(shipped.targets).sort()).toEqual(TEAM_TARGETS.map((t) => t.key).sort());
    const groups = shipped.context?.groups ?? [];
    for (const [key, t] of Object.entries(shipped.targets)) {
      expect(t.models.alone.features).toEqual(teamFeatureNames("alone", groups));
      expect(t.models.vegas.features).toEqual(teamFeatureNames("vegas", groups));
      expect(t.vegasOffset).toBe(key === "points");
    }
  });
});
