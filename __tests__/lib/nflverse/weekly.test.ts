// Prediction model stage 2 (2026-11-29): the nflverse weekly-file parsers. Real column names and
// shapes as checked on the 2026 files that day.

import { describe, it, expect } from "vitest";
import { cellInt, cellNum, cellStr, csvTable, objectTable } from "@/lib/nflverse/table";
import {
  compactStats, easternToUtc, gamesFromTable, injuriesFromTable, playerIdsFromRosters, playerWeeksFromTable,
  snapCountsFromTable, teamWeeksFromTable, weeklyDepthCharts, type NflGame,
} from "@/lib/nflverse/weekly";

describe("nflverse tables", () => {
  it("reads CSV and objects the same way; NA, empty and missing are null", () => {
    const t = csvTable("a,b,c\n1,NA,x\n2,,\"y,z\"\n");
    expect(t.numRows).toBe(2);
    expect(t.column("nope")).toBeNull();
    const a = t.column("a")!, b = t.column("b")!, c = t.column("c")!;
    expect([cellNum(a(0)), cellNum(b(0)), cellStr(b(1)), cellStr(c(1))]).toEqual([1, null, null, "y,z"]);
    const o = objectTable([{ a: 2n, b: null }, { a: 3.6 }]);
    expect([cellNum(o.column("a")!(0)), cellInt(o.column("a")!(1)), cellNum(o.column("b")!(0))]).toEqual([2, 4, null]);
  });
});

describe("playerWeeksFromTable", () => {
  const t = objectTable([
    { player_id: "00-1", player_display_name: "Jalen Nailor", position: "WR", season: 2026, week: 11, season_type: "REG",
      game_id: "2026_11_LV_DEN", team: "LV", opponent_team: "DEN", receptions: 6, receiving_yards: 104, targets: 9,
      receiving_10: 4, receiving_20: 1, receiving_air_yards: 59, target_share: 0.25, rushing_yards: 0 },
    { player_id: "00-2", position: "QB", season: 2026, week: 11, season_type: "REG", team: "LA", completions: 26,
      attempts: 38, passing_yards: 320, passing_epa: 0 },
    { player_id: "00-3", position: "LB", season: 2026, week: 11 },
    { player_id: "NA", position: "RB", season: 2026, week: 11 },
  ]);

  it("keeps skill positions, maps Sleeper keys, counts game bonuses, keeps usage without zeros", () => {
    const rows = playerWeeksFromTable(t);
    expect(rows.map((r) => r.gsisId)).toEqual(["00-1", "00-2"]);
    const wr = rows[0];
    expect(wr).toMatchObject({ name: "Jalen Nailor", team: "LV", opponent: "DEN", season: 2026, week: 11, gameId: "2026_11_LV_DEN" });
    expect(wr.stats).toMatchObject({ rec: 6, rec_yd: 104, rec_tgt: 9, rec_10_19: 3, bonus_rec_yd_100: 1, bonus_rush_rec_yd_100: 1, rush_yd: 0 });
    expect(wr.usage).toEqual({ targets: 9, receiving_air_yards: 59, target_share: 0.25, receiving_10: 4, receiving_20: 1 });
    const qb = rows[1];
    expect(qb.team).toBe("LAR");
    expect(qb.stats).toMatchObject({ pass_inc: 12, bonus_pass_yd_300: 1, bonus_pass_cmp_25: 1 });
    expect(qb.usage).toEqual({}); // passing_epa 0 dropped
  });

  it("compactStats drops zeros and rounds", () => {
    expect(compactStats({ a: 0, b: 1.23456, c: -2 })).toEqual({ b: 1.235, c: -2 });
  });

  it("throws without the id / position columns", () => {
    expect(() => playerWeeksFromTable(objectTable([{ position: "WR" }]))).toThrow(/player_id/);
  });
});

describe("teamWeeksFromTable / snapCountsFromTable", () => {
  it("reads box scores and snap counts", () => {
    const tw = teamWeeksFromTable(objectTable([
      { game_id: "g1", season: 2026, week: 1, season_type: "REG", team: "LA", opponent_team: "SF", attempts: 35, carries: 0, def_sacks: 3 },
      { game_id: null, season: 2026, week: 1, team: "SF" },
    ]));
    expect(tw).toEqual([{ gameId: "g1", season: 2026, week: 1, seasonType: "REG", team: "LAR", opponent: "SF", box: { attempts: 35, def_sacks: 3 } }]);
    const sc = snapCountsFromTable(objectTable([
      { game_id: "g1", season: 2026, week: 1, game_type: "REG", pfr_player_id: "NailJa00", player: "Jalen Nailor", position: "WR",
        team: "LV", opponent: "DEN", offense_snaps: 58, offense_pct: 0.83, st_snaps: 2, st_pct: 0.08 },
    ]));
    expect(sc[0]).toMatchObject({ pfrId: "NailJa00", offenseSnaps: 58, offensePct: 0.83, defenseSnaps: 0, stSnaps: 2 });
  });
});

describe("playerIdsFromRosters", () => {
  it("keeps ids from any week, name/team from the latest, and trims '.0' ids", () => {
    const t = objectTable([
      { gsis_id: "00-1", season: 2026, week: 5, sleeper_id: "96", pff_id: "2241", espn_id: "8439.0", pfr_id: "RodgAa00",
        full_name: "Aaron Rodgers", position: "QB", team: "NYJ", birth_date: "1983-12-02" },
      { gsis_id: "00-1", season: 2026, week: 12, sleeper_id: null, pff_id: null, team: "PIT", full_name: "Aaron Rodgers", position: "QB" },
      { gsis_id: "00-1", season: 2026, week: 2, team: "GB" },
    ]);
    const ids = playerIdsFromRosters(t);
    expect(ids.get("00-1")).toMatchObject({
      sleeperId: "96", pffId: 2241, espnId: "8439", pfrId: "RodgAa00", team: "PIT", lastWeek: 12, birthDate: "1983-12-02",
    });
  });
});

describe("injuriesFromTable", () => {
  it("reads the report and practice columns", () => {
    const r = injuriesFromTable(objectTable([
      { season: 2026, week: 12, game_type: "REG", team: "ARI", gsis_id: "00-9", position: "TE", full_name: "Hunter Long",
        report_status: "Questionable", report_primary_injury: "Ankle", practice_status: "Did Not Participate In Practice" },
      { season: 2026, week: 12, gsis_id: null },
    ]));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ reportStatus: "Questionable", reportPrimary: "Ankle", practiceStatus: "Did Not Participate In Practice", practicePrimary: null });
  });
});

describe("gamesFromTable / easternToUtc", () => {
  it("turns Eastern kickoffs into UTC across daylight time", () => {
    expect(new Date(easternToUtc("2026-12-03", "20:15")!).toISOString()).toBe("2026-12-04T01:15:00.000Z"); // EST
    expect(new Date(easternToUtc("2026-09-13", "13:00")!).toISOString()).toBe("2026-09-13T17:00:00.000Z"); // EDT
    expect(easternToUtc(null, "13:00")).toBeNull();
  });

  it("reads schedule, lines, weather and coaches in Sleeper's team spelling", () => {
    const games = gamesFromTable(objectTable([
      { game_id: "2026_13_KC_LA", season: 2026, game_type: "REG", week: 13, gameday: "2026-12-03", gametime: "20:15",
        away_team: "KC", home_team: "LA", location: "Home", spread_line: -1.5, total_line: 43.5, away_moneyline: -119,
        home_moneyline: 101, div_game: 0, roof: "dome", away_coach: "Andy Reid", home_coach: "Sean McVay", pff: "NA", espn: "401873096" },
      { game_id: "1999_01_MIN_ATL", season: 1999, week: 1, away_team: "MIN", home_team: "ATL" },
    ]), new Set([2026]));
    expect(games).toHaveLength(1);
    expect(games[0]).toMatchObject({
      homeTeam: "LAR", spreadLine: -1.5, totalLine: 43.5, divGame: false, roof: "dome", homeCoach: "Sean McVay",
      pffGameId: null, espnGameId: "401873096", neutralSite: false, kickoffAt: Date.parse("2026-12-04T01:15:00Z"),
    });
  });
});

describe("weeklyDepthCharts", () => {
  const game = (week: number, kickoff: string): NflGame => ({
    gameId: `g${week}`, season: 2026, gameType: "REG", week, kickoffAt: Date.parse(kickoff), awayTeam: "LV", homeTeam: "DEN",
  } as NflGame);
  const row = (dt: string, name: string, extra: Record<string, unknown> = {}) => ({
    dt, team: "DEN", player_name: name, gsis_id: `id-${name}`, espn_id: "1", pos_grp: "3WR 1TE", pos_abb: "WR", pos_slot: 1, pos_rank: 1, ...extra,
  });

  it("ESPN snapshots: the last one before kickoff; a game ahead gets the latest; special teams left out", () => {
    const t = objectTable([
      row("2026-11-20T07:00:00Z", "Old"),
      row("2026-11-22T15:00:00Z", "Waddle"),
      row("2026-11-22T15:00:00Z", "Mims", { pos_grp: "Special Teams", pos_abb: "KR" }),
      row("2026-11-23T07:00:00Z", "After"),
    ]);
    const charts = weeklyDepthCharts(t, [game(11, "2026-11-22T21:25:00Z"), game(12, "2026-11-30T01:20:00Z")]);
    const wk11 = charts.find((c) => c.week === 11 && c.team === "DEN")!;
    expect(wk11.takenAt).toBe("2026-11-22T15:00:00Z");
    expect(wk11.chart.map((e) => e.name)).toEqual(["Waddle"]);
    expect(charts.find((c) => c.week === 12 && c.team === "DEN")!.chart.map((e) => e.name)).toEqual(["After"]);
    expect(charts.some((c) => c.team === "LV")).toBe(false); // no LV snapshots
  });

  it("older weekly files: that week's rows, only for weeks the team played", () => {
    const atl = { gameId: "2024_01_PIT_ATL", season: 2024, gameType: "REG", week: 1, kickoffAt: 0, awayTeam: "PIT", homeTeam: "ATL" } as NflGame;
    const charts = weeklyDepthCharts(objectTable([
      { season: 2024, week: 1, club_code: "ATL", game_type: "REG", depth_team: "2", formation: "Offense", gsis_id: "00-5", depth_position: "RG", full_name: "Kyle Hinton" },
      { season: 2024, week: 1, club_code: "ATL", formation: "Special Teams", depth_position: "K" },
      { season: 2024, week: 2, club_code: "ATL", game_type: "REG", formation: "Offense", depth_position: "QB" },   // no game (2018's phantom week 18)
      { season: 2024, week: 1, club_code: "ATL", game_type: "WC", formation: "Offense", depth_position: "QB" },    // a playoff row
    ]), [atl]);
    expect(charts).toEqual([{ season: 2024, week: 1, team: "ATL", takenAt: null, chart: [
      { name: "Kyle Hinton", gsis: "00-5", espn: null, group: "Offense", pos: "RG", slot: null, rank: 2 },
    ] }]);
  });
});
