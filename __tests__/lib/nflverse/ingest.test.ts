// Prediction model stage 2 (2026-11-29): rows for migration 112's tables, shared by the nfl-data
// cron and the offline history script.

import { describe, it, expect } from "vitest";
import {
  buildInjuryRows, buildPlayerGameRows, buildTeamGameRows, currentNflWeek, mergePracticeLog, modelDataSeasons,
  pffWeeksToRegister, toGameLineRows, toGameRows, toPffRows,
} from "@/lib/nflverse/ingest";
import type { InjuryReport, NflGame, PlayerIds, PlayerWeek, SnapCount } from "@/lib/nflverse/weekly";

const game = (over: Partial<NflGame>): NflGame => ({
  gameId: "2026_11_LV_DEN", season: 2026, gameType: "REG", week: 11, kickoffAt: Date.parse("2026-11-22T21:25:00Z"),
  awayTeam: "LV", homeTeam: "DEN", awayScore: 24, homeScore: 38, neutralSite: false, awayRest: 7, homeRest: 14,
  spreadLine: 11.5, totalLine: 41.5, awayMoneyline: 474, homeMoneyline: -650, divGame: true, roof: "outdoors", surface: null,
  temp: null, wind: null, awayQbGsis: null, homeQbGsis: null, awayQbName: null, homeQbName: null, awayCoach: null, homeCoach: null,
  referee: null, stadiumId: null, stadium: null, pffGameId: null, espnGameId: null, pfrGameId: null, ...over,
});
const ids = (list: Partial<PlayerIds>[]): Map<string, PlayerIds> =>
  new Map(list.map((p) => [p.gsisId!, { sleeperId: null, pffId: null, espnId: null, pfrId: null, name: null, position: null, team: null,
    birthDate: null, entryYear: null, rookieYear: null, draftNumber: null, draftClub: null, lastSeason: null, lastWeek: null, ...p } as PlayerIds]));

describe("seasons and weeks", () => {
  it("the current season starts in March", () => {
    expect(modelDataSeasons(new Date("2026-11-29T12:00:00Z"))).toEqual({ current: 2026, previous: 2025 });
    expect(modelDataSeasons(new Date("2027-02-10T12:00:00Z"))).toEqual({ current: 2026, previous: 2025 });
    expect(modelDataSeasons(new Date("2027-03-01T12:00:00Z"))).toEqual({ current: 2027, previous: 2026 });
  });

  it("currentNflWeek: the week whose games are next; a game < 12 h past kickoff still counts", () => {
    const games = [game({ week: 12, kickoffAt: Date.parse("2026-12-01T01:15:00Z") }), game({ week: 13, kickoffAt: Date.parse("2026-12-04T01:15:00Z") })];
    expect(currentNflWeek(games, 2026, Date.parse("2026-12-01T10:00:00Z"))).toBe(12);
    expect(currentNflWeek(games, 2026, Date.parse("2026-12-01T14:00:00Z"))).toBe(13);
    expect(currentNflWeek(games, 2026, Date.parse("2027-01-20T00:00:00Z"))).toBe(13);
    expect(currentNflWeek(games, 2025, 0)).toBeNull();
  });
});

describe("games and lines", () => {
  it("keeps regular-season games; lines only for games ahead", () => {
    const g = [game({}), game({ gameId: "2026_13_KC_LA", week: 13, kickoffAt: Date.parse("2026-12-04T01:15:00Z") }), game({ gameId: "p", gameType: "WC", week: 19 })];
    expect(toGameRows(g).map((r) => r.game_id)).toEqual(["2026_11_LV_DEN", "2026_13_KC_LA"]);
    expect(toGameRows(g)[0]).toMatchObject({ kickoff_at: "2026-11-22T21:25:00.000Z", spread_line: 11.5, div_game: true });
    expect(toGameLineRows(g, "2026-11-29", Date.parse("2026-11-29T12:00:00Z"))).toEqual([
      { game_id: "2026_13_KC_LA", taken_on: "2026-11-29", spread_line: 11.5, total_line: 41.5, away_moneyline: 474, home_moneyline: -650 },
    ]);
  });
});

describe("buildPlayerGameRows", () => {
  const week = (over: Partial<PlayerWeek>): PlayerWeek => ({
    gsisId: "wr1", name: "Jalen Nailor", position: "WR", team: "LV", opponent: "DEN", season: 2026, week: 11, seasonType: "REG",
    gameId: "2026_11_LV_DEN", stats: { rec: 1, rec_yd: 16, rush_yd: 0 }, usage: { targets: 5 }, ...over,
  });
  const snap = (over: Partial<SnapCount>): SnapCount => ({
    gameId: "2026_11_LV_DEN", season: 2026, week: 11, gameType: "REG", pfrId: "NailJa00", name: "Jalen Nailor", position: "WR",
    team: "LV", opponent: "DEN", offenseSnaps: 58, offensePct: 0.83, defenseSnaps: 0, defensePct: 0, stSnaps: 0, stPct: 0, ...over,
  });
  const idMap = ids([
    { gsisId: "wr1", pfrId: "NailJa00", sleeperId: "8180" },
    { gsisId: "te9", pfrId: "AdkiNa00", sleeperId: "999", name: "Nate Adkins", position: "TE" },
    { gsisId: "ol1", pfrId: "BollGa00", position: "T" },
  ]);

  it("joins snaps on the PFR id and play-by-play extras on the game, drops zeros, keeps snap-only players", () => {
    const rows = buildPlayerGameRows({
      weeks: [week({}), week({ gsisId: "x", week: 19, seasonType: "POST" })],
      snaps: [snap({}), snap({ pfrId: "AdkiNa00", position: "TE", offenseSnaps: 30, offensePct: 0.43 }), snap({ pfrId: "BollGa00", position: "T", offenseSnaps: 73 })],
      pbpPlayers: [{ gameId: "2026_11_LV_DEN", season: 2026, week: 11, gsisId: "wr1", team: "LV", stats: { tgt_rz: 1 } }],
      ids: idMap, seasons: new Set([2026]),
    });
    expect(rows).toHaveLength(2); // the WR and the snap-only TE; no playoff row, no lineman
    expect(rows[0]).toMatchObject({ gsis_id: "wr1", sleeper_id: "8180", offense_snaps: 58, offense_pct: 0.83, stats: { rec: 1, rec_yd: 16 }, usage: { targets: 5, tgt_rz: 1 } });
    expect(rows[1]).toMatchObject({ gsis_id: "te9", position: "TE", name: "Nate Adkins", sleeper_id: "999", offense_snaps: 30, stats: {} });
  });
});

describe("buildTeamGameRows", () => {
  it("both teams of a game, box and play-by-play joined", () => {
    const rows = buildTeamGameRows({
      games: [game({})], seasons: new Set([2026]),
      teamWeeks: [{ gameId: "2026_11_LV_DEN", season: 2026, week: 11, seasonType: "REG", team: "DEN", opponent: "LV", box: { attempts: 30 } }],
      pbpTeams: [{ gameId: "2026_11_LV_DEN", season: 2026, week: 11, seasonType: "REG", team: "LV", opponent: "DEN", stats: { plays: 61 } }],
    });
    expect(rows).toEqual([
      { game_id: "2026_11_LV_DEN", team: "LV", season: 2026, week: 11, opponent: "DEN", is_home: false, points_for: 24, points_against: 38, box: {}, pbp: { plays: 61 } },
      { game_id: "2026_11_LV_DEN", team: "DEN", season: 2026, week: 11, opponent: "LV", is_home: true, points_for: 38, points_against: 24, box: { attempts: 30 }, pbp: {} },
    ]);
  });
});

describe("injury reports and the practice log", () => {
  it("mergePracticeLog appends changes and replaces the same day's entry", () => {
    const wed = mergePracticeLog(null, "2026-12-03", "Did Not Participate In Practice", null);
    const thu = mergePracticeLog(wed, "2026-12-04", "Limited Participation in Practice", null);
    expect(thu).toHaveLength(2);
    expect(mergePracticeLog(thu, "2026-12-05", "Limited Participation in Practice", null)).toEqual(thu); // unchanged: nothing added
    const fri = mergePracticeLog(thu, "2026-12-04", "Full Participation in Practice", "Questionable");
    expect(fri).toEqual([
      { on: "2026-12-03", practice: "Did Not Participate In Practice", report: null },
      { on: "2026-12-04", practice: "Full Participation in Practice", report: "Questionable" },
    ]);
  });

  it("live weeks add today's status to the saved log; earlier weeks keep theirs, or start empty", () => {
    const rep = (week: number): InjuryReport => ({
      season: 2026, week, gameType: "REG", team: "ARI", gsisId: "te1", position: "TE", name: "Hunter Long", reportStatus: "Questionable",
      reportPrimary: "Ankle", reportSecondary: null, practiceStatus: "Limited Participation in Practice", practicePrimary: "Ankle", practiceSecondary: null,
    });
    const saved = [{ on: "2026-11-26", practice: "Did Not Participate In Practice", report: null }];
    const rows = buildInjuryRows({
      reports: [rep(10), rep(11), rep(12)], ids: ids([{ gsisId: "te1", sleeperId: "7535" }]), seasons: new Set([2026]),
      existingLogs: new Map([["2026|10|te1", saved], ["2026|12|te1", saved]]), today: "2026-11-29", logFromWeek: { season: 2026, week: 12 },
    });
    expect(rows.find((r) => r.week === 10)!.practice_log).toEqual(saved);
    expect(rows.find((r) => r.week === 11)!.practice_log).toEqual([]);
    expect(rows.find((r) => r.week === 12)!.practice_log).toEqual([...saved, { on: "2026-11-29", practice: "Limited Participation in Practice", report: "Questionable" }]);
    expect(rows[0].sleeper_id).toBe("7535");
  });
});

describe("PFF rows", () => {
  it("pffWeeksToRegister: weeks with a game 36 h past kickoff, not saved yet, newest first", () => {
    const now = Date.parse("2026-11-29T12:00:00Z");
    const games = [
      { season: 2026, week: 12, kickoffAt: Date.parse("2026-11-27T01:20:00Z") },  // Thursday: 59 h ago
      { season: 2026, week: 12, kickoffAt: Date.parse("2026-11-29T18:00:00Z") },
      { season: 2026, week: 11, kickoffAt: Date.parse("2026-11-22T18:00:00Z") },
      { season: 2026, week: 10, kickoffAt: Date.parse("2026-11-15T18:00:00Z") },
      { season: 2025, week: 18, kickoffAt: Date.parse("2026-01-04T18:00:00Z") },
      { season: 2026, week: 13, kickoffAt: Date.parse("2026-12-04T01:15:00Z") },
    ];
    expect(pffWeeksToRegister(games, new Set(["2026|11"]), now, 36 * 3_600_000, 2)).toEqual([{ season: 2026, week: 12 }, { season: 2026, week: 10 }]);
  });

  it("toPffRows keys by player and adds the gsis id", () => {
    const rows = toPffRows({ pffGameId: 30766, season: 2026, week: 11 }, "receiving", [
      { playerId: 101106, franchiseId: 23, team: "LV", name: "Tre Tucker", position: "RWR", stats: { routes: 40 } },
      { playerId: 101106, franchiseId: 23, team: "LV", name: "Tre Tucker", position: "RWR", stats: { routes: 41 } },
    ], new Map([[101106, "00-0038"]]));
    expect(rows).toEqual([{ pff_game_id: 30766, report: "receiving", pff_player_id: 101106, season: 2026, week: 11, team: "LV", gsis_id: "00-0038", name: "Tre Tucker", position: "RWR", stats: { routes: 41 } }]);
  });
});
