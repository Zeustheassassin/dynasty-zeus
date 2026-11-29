import { describe, it, expect } from "vitest";
import {
  cleanStatLine, hasProjectedVolume, normalizeTeam, mapSleeperProjections, parseFantasyProsPage,
  mapNumberFireProjections, isStaleNumberFire, mapEspnProjections, matchSleeperIds, easternClock,
  upcomingKickoffs, planSnapshotRun, cleanActualLine, type SourceProjectionRow,
} from "@/lib/projections/sourceRows";
import type { TeamGameState } from "@/lib/types";

const row = (over: Partial<SourceProjectionRow>): SourceProjectionRow => ({
  source: "numberfire", name: "X", position: "WR", team: null, sleeperId: null, fpts: null, stats: {}, ...over,
});

describe("cleanStatLine", () => {
  it("keeps real stats, rounded, and drops rankings, pre-scored totals, zeros and junk", () => {
    expect(cleanStatLine({
      pass_yd: 243.18456, rec: 0, pts_ppr: 17.2, adp_dd_ppr: 121, pos_adp_dd_ppr: 11, rank_ppr: 3,
      rush_2pt: 0.0002, gp: 1, rec_yd: "27.5", bad: NaN, nope: "x",
    })).toEqual({ pass_yd: 243.185, gp: 1, rec_yd: 27.5 });
    expect(cleanStatLine(null)).toEqual({});
  });

  it("hasProjectedVolume needs an attempt, a target, a catch or yards", () => {
    expect(hasProjectedVolume({ gp: 1, fum: 0.1 })).toBe(false);
    expect(hasProjectedVolume({ rec_tgt: 0.5 })).toBe(true);
  });

  it("cleanActualLine is null for an empty line", () => {
    expect(cleanActualLine({ pts_ppr: 0 })).toBeNull();
    expect(cleanActualLine({ gp: 1, rec: 3 })).toEqual({ gp: 1, rec: 3 });
  });
});

describe("normalizeTeam", () => {
  it("uses Sleeper's spellings and drops free agents", () => {
    expect(normalizeTeam("JAC")).toBe("JAX");
    expect(normalizeTeam("wsh")).toBe("WAS");
    expect(normalizeTeam("FA")).toBeNull();
    expect(normalizeTeam("KC")).toBe("KC");
  });
});

describe("mapSleeperProjections", () => {
  it("reads skill players with volume, a two-way player at his fantasy position", () => {
    const rows = mapSleeperProjections([
      { player_id: 6804, player: { position: "QB", first_name: "Jordan", last_name: "Love" }, team: "GB", stats: { pass_att: 34.5, pts_ppr: 17 } },
      { player_id: "12530", player: { position: "DB", fantasy_positions: ["DB", "WR"], first_name: "Travis", last_name: "Hunter" }, team: "JAX", stats: { rec_tgt: 5 } },
      { player_id: "1", player: { position: "K" }, stats: { fgm: 2 } },
      { player_id: "2", player: { position: "WR" }, stats: { gp: 1 } },
    ]);
    expect(rows.map((r) => [r.sleeperId, r.position, r.name, r.team])).toEqual([
      ["6804", "QB", "Jordan Love", "GB"],
      ["12530", "WR", "Travis Hunter", "JAX"],
    ]);
    expect(rows[0].stats).toEqual({ pass_att: 34.5 });
  });
});

describe("parseFantasyProsPage", () => {
  const page = (rows: string) =>
    `<script>var x = {"sections":[],"table":{"fields":[{"key":"player"}],"rows":${rows},"headerGroups":[]}}</script>`;

  it("reads the JSON rows into Sleeper keys (FL = fumbles lost)", () => {
    const html = page(`[{"id":1,"player":{"id":1,"name":"Joe Burrow","team":"CIN"},"pass_att":34.7,"pass_cmp":25.4,"pass_yds":286.2,"pass_tds":2.5,"pass_ints":0.6,"rush_att":3,"rush_yds":12.7,"rush_tds":0.2,"fumbles":0.2,"fpts":22.7954},`
      + `{"id":2,"player":{"id":2,"name":"Ja'Marr \\"Bracket] Test\\" Chase","team":"JAC"},"rec_att":7,"rec_yds":95.1,"rec_tds":0.8,"fpts":21.0688}]`);
    const rows = parseFantasyProsPage(html, "qb");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ source: "fantasypros", name: "Joe Burrow", position: "QB", team: "CIN", fpts: 22.8 });
    expect(rows[0].stats).toEqual({ pass_att: 34.7, pass_cmp: 25.4, pass_yd: 286.2, pass_td: 2.5, pass_int: 0.6, rush_att: 3, rush_yd: 12.7, rush_td: 0.2, fum_lost: 0.2 });
    expect(rows[1]).toMatchObject({ name: "Ja'Marr \"Bracket] Test\" Chase", team: "JAX", stats: { rec: 7, rec_yd: 95.1, rec_td: 0.8 } });
  });

  it("is empty before FantasyPros has a week, or without its table", () => {
    expect(parseFantasyProsPage(page("[]"), "wr")).toEqual([]);
    expect(parseFantasyProsPage("<html>nothing here</html>", "wr")).toEqual([]);
  });
});

describe("mapNumberFireProjections", () => {
  it("splits completions/attempts and maps two-point conversions and 40+ plays", () => {
    const rows = mapNumberFireProjections([
      { player: { name: "Joe Burrow", position: "QB" }, team: { abbreviation: "CIN" }, fantasy: 22.01, completionsAttempts: "24.73/33.09", passingYards: 269.39, tpcP: 0.06, sacks: 2.25, fortyPass: 0.5 },
      { player: { name: "Jahmyr Gibbs", position: "RB" }, team: { abbreviation: "DET" }, fantasy: 24.45, completionsAttempts: "0.0/0.0", rushingAttempts: 20.93, tpcR: 0.01, tpcV: 0.01, fumLost: null },
      { player: { name: "A Kicker", position: "K" }, fantasy: 8 },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0].stats).toEqual({ pass_cmp: 24.73, pass_att: 33.09, pass_yd: 269.39, pass_2pt: 0.06, pass_sack: 2.25, pass_cmp_40p: 0.5 });
    expect(rows[1].stats).toEqual({ rush_att: 20.93, rush_2pt: 0.01, rec_2pt: 0.01 });
    expect(rows[1]).toMatchObject({ team: "DET", fpts: 24.45 });
  });

  it("calls numberFire stale when it still shows the previous week's numbers", () => {
    const prev = Array.from({ length: 30 }, (_, i) => row({ name: `P${i}`, fpts: i + 0.5 }));
    expect(isStaleNumberFire(prev.map((r) => ({ ...r })), prev)).toBe(true);
    expect(isStaleNumberFire(prev.map((r) => ({ ...r, fpts: (r.fpts ?? 0) + 1 })), prev)).toBe(false);
    expect(isStaleNumberFire(prev.slice(0, 10), prev)).toBe(false); // too few shared to judge
  });
});

describe("mapEspnProjections", () => {
  it("takes that week's projection block (statSourceId 1) and maps the stat ids", () => {
    const rows = mapEspnProjections([
      {
        fullName: "Geno Smith", defaultPositionId: 1,
        stats: [
          { statSourceId: 0, seasonId: 2026, scoringPeriodId: 12, stats: { "3": 999 } },
          { statSourceId: 1, seasonId: 2026, scoringPeriodId: 11, stats: { "3": 111 } },
          { statSourceId: 1, seasonId: 2026, scoringPeriodId: 12, appliedTotal: 15.234, stats: { "0": 30.2, "1": 21.1, "3": 237.9, "20": 0.4, "23": 2.6, "72": 0.2, "99": 5 } },
        ],
      },
      { fullName: "No Block", defaultPositionId: 3, stats: [] },
      { fullName: "Kicker", defaultPositionId: 5, stats: [{ statSourceId: 1, seasonId: 2026, scoringPeriodId: 12, stats: { "3": 1 } }] },
    ], 2026, 12);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: "espn", name: "Geno Smith", position: "QB", fpts: 15.23 });
    expect(rows[0].stats).toEqual({ pass_att: 30.2, pass_cmp: 21.1, pass_yd: 237.9, pass_int: 0.4, rush_att: 2.6, fum_lost: 0.2 });
  });
});

describe("matchSleeperIds", () => {
  const players = {
    "1": { player_id: "1", full_name: "Mike Williams", position: "WR", team: "NYJ", active: true },
    "2": { player_id: "2", full_name: "Mike Williams", position: "WR", team: "LAC", active: true },
    "3": { player_id: "3", full_name: "Amon-Ra St. Brown", position: "WR", team: "DET", active: true },
    "4": { player_id: "4", full_name: "Josh Allen", position: "QB", team: "BUF", active: true },
    "5": { player_id: "5", full_name: "Josh Allen", position: "LB", team: "JAX", active: true },
    "6": { player_id: "6", full_name: "Travis Hunter", position: "DB", fantasy_positions: ["DB", "WR"], team: "JAX", active: true },
  };

  it("matches by name and position, the row's team breaking a tie", () => {
    const rows = [
      row({ name: "Mike Williams", team: "LAC" }),
      row({ name: "Amon-Ra St. Brown" }),
      row({ name: "Josh Allen", position: "QB" }),
      row({ name: "Travis Hunter", position: "WR" }),
    ];
    expect(matchSleeperIds(rows, players)).toEqual({ matched: 4, unmatched: 0 });
    expect(rows.map((r) => r.sleeperId)).toEqual(["2", "3", "4", "6"]);
    expect(rows[1].team).toBe("DET"); // filled from Sleeper when the source had none
  });

  it("leaves a name it can't tell apart unmatched", () => {
    const rows = [row({ name: "Mike Williams", team: null })];
    expect(matchSleeperIds(rows, players)).toEqual({ matched: 0, unmatched: 1 });
    expect(rows[0].sleeperId).toBeNull();
  });

  it("falls back to the name alone when only one skill player has it", () => {
    const rows = [row({ name: "Amon-Ra St Brown", position: "TE" })];
    matchSleeperIds(rows, players);
    expect(rows[0].sleeperId).toBe("3");
  });
});

describe("save timing", () => {
  const TUE_0740_ET = Date.parse("2026-12-01T12:40:00Z");
  const THU_1940_ET = Date.parse("2026-12-04T00:40:00Z");
  const TNF = Date.parse("2026-12-04T01:15:00Z");
  const SUN_1PM = Date.parse("2026-12-06T18:00:00Z");
  const schedule: Record<string, TeamGameState> = {
    LAR: { kickoffAt: TNF, state: "Upcoming" },
    KC: { kickoffAt: TNF, state: "Upcoming" },
    ATL: { kickoffAt: SUN_1PM, state: "Upcoming" },
    DET: { kickoffAt: SUN_1PM, state: "Upcoming" },
    NYG: { kickoffAt: SUN_1PM + 3600_000, state: "Upcoming", status: "postponed" },
  };

  it("reads Eastern time", () => {
    expect(easternClock(TUE_0740_ET)).toEqual({ weekday: "Tue", hour: 7, date: "2026-12-01" });
    expect(easternClock(Date.parse("2026-07-07T11:40:00Z"))).toEqual({ weekday: "Tue", hour: 7, date: "2026-07-07" }); // EDT
  });

  it("lists distinct upcoming kickoffs, skipping postponed games", () => {
    expect(upcomingKickoffs(schedule)).toEqual([TNF, SUN_1PM]);
  });

  it("makes a routine save Tuesday morning and pulls last week's actuals", () => {
    expect(planSnapshotRun(TUE_0740_ET, schedule, new Set())).toEqual({ label: "routine:2026-12-01", kind: "routine", windowKickoffAt: null, pullActuals: true });
    expect(planSnapshotRun(TUE_0740_ET, schedule, new Set(["routine:2026-12-01"]))).toMatchObject({ label: null, pullActuals: true });
  });

  it("makes one pre-kickoff save 35 minutes before Thursday night", () => {
    const plan = planSnapshotRun(THU_1940_ET, schedule, new Set());
    expect(plan).toEqual({ label: `pre_kickoff:${new Date(TNF).toISOString()}`, kind: "pre_kickoff", windowKickoffAt: TNF, pullActuals: false });
    expect(planSnapshotRun(THU_1940_ET, schedule, new Set([plan.label!])).label).toBeNull();
  });

  it("does nothing between saves, and nothing once the week's games are all under way", () => {
    expect(planSnapshotRun(Date.parse("2026-12-03T15:40:00Z"), schedule, new Set()).label).toBeNull(); // Thu 10:40 ET
    const done: Record<string, TeamGameState> = { KC: { kickoffAt: TNF, state: "Final" } };
    expect(planSnapshotRun(Date.parse("2026-12-06T12:40:00Z"), done, new Set()).label).toBeNull(); // Sun 7:40 ET
  });
});
