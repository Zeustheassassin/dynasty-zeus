// Tests for one live run of the projection model (prediction model stage 6): who suits up, the one-QB rule,
// and the stat lines + reasons, on a two-team season with the shipped team and player models.

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { DepthChartRow, GameRow, PlayerGameRow, TeamGameRow } from "@/lib/nflverse/ingest";
import { pffRoleIndex } from "@/lib/projections/pffRoles";
import type { ShadowCall } from "@/lib/projections/shadow";
import type { PlayerLayerModel } from "@/lib/projections/playerLayer";
import type { TeamLayerModel } from "@/lib/projections/teamLayer";
import { computeLeagueFpts, DEFAULT_SCORING } from "@/lib/helpers/scoring";
import {
  addCallLines, heldBackSteps, isRuledOut, liveTeamGames, MIN_PLAY, pffReadShare, prepareModel, projectWeek, promoteStartingQb, retroTeamGames, roundStats,
  weekFullyLoaded, withLiveStarters,
  type DirectoryPlayer, type LiveWeekInput, type ModelInputs, type ReportDetail,
} from "@/lib/projections/modelRun";
import type { PlayerCall } from "@/lib/projections/playerCalls";
import { AVAILABILITY_MODEL } from "@/lib/projections/availabilityModel";
import { RANGES_MODEL } from "@/lib/projections/rangesModel";
import { postInactivesProbability } from "@/lib/projections/availability";
import { aheadChance, LAST_WEEK_PLAY, projectRestOfSeason, ROS_MIN_PLAY } from "@/lib/projections/restOfSeason";

const MODELS = path.resolve(__dirname, "../../../lib/projections/models");
const TEAM_MODEL = JSON.parse(fs.readFileSync(path.join(MODELS, "teamLayer.json"), "utf8")) as TeamLayerModel;
const PLAYER_MODEL = JSON.parse(fs.readFileSync(path.join(MODELS, "playerLayer.json"), "utf8")) as PlayerLayerModel;

const S = 2026;

const game = (over: Partial<GameRow> & Pick<GameRow, "game_id" | "week" | "home_team" | "away_team">): GameRow => ({
  season: S, kickoff_at: null, away_score: null, home_score: null, neutral_site: false,
  away_rest: 7, home_rest: 7, spread_line: null, total_line: null, away_moneyline: null, home_moneyline: null, div_game: true,
  roof: "outdoors", surface: null, temp: null, wind: null, away_qb_gsis: null, home_qb_gsis: null, away_qb_name: null, home_qb_name: null,
  away_coach: null, home_coach: null, referee: null, stadium_id: null, stadium: null, pff_game_id: null, espn_game_id: null, pfr_game_id: null,
  ...over,
});

const GAMES: GameRow[] = [
  game({ game_id: "2026_01_LV_KC", week: 1, home_team: "KC", away_team: "LV", kickoff_at: "2026-09-13T17:00:00Z", away_score: 17, home_score: 24, spread_line: 3.5, total_line: 47.5 }),
  game({ game_id: "2026_02_KC_LV", week: 2, home_team: "LV", away_team: "KC", kickoff_at: "2026-09-20T20:25:00Z", away_score: 27, home_score: 20, spread_line: -2.5, total_line: 46.5 }),
  game({ game_id: "2026_03_LV_KC", week: 3, home_team: "KC", away_team: "LV", kickoff_at: "2026-09-27T17:00:00Z", spread_line: 3, total_line: 45 }),
];

const LINES: Record<string, { position: string; stats: Record<string, number>; usage?: Record<string, number> }> = {
  QB: { position: "QB", stats: { pass_att: 34, pass_cmp: 22, pass_inc: 12, pass_yd: 250, pass_td: 2, pass_int: 1, pass_sack: 2, rush_att: 3, rush_yd: 12 }, usage: { rush_scramble: 1, rush_designed: 1 } },
  RB: { position: "RB", stats: { rush_att: 18, rush_yd: 80, rush_td: 1, rec_tgt: 3, rec: 2, rec_yd: 15 }, usage: { rush_designed: 18 } },
  WR1: { position: "WR", stats: { rec_tgt: 9, rec: 6, rec_yd: 80, rec_td: 1 } },
  WR2: { position: "WR", stats: { rec_tgt: 6, rec: 4, rec_yd: 50 } },
  WR3: { position: "WR", stats: { rec_tgt: 4, rec: 3, rec_yd: 30 } },
  TE: { position: "TE", stats: { rec_tgt: 5, rec: 4, rec_yd: 40 } },
};

/** Players: `${team}-${role}` gsis ids, Sleeper ids `s-${gsis}`. */
const ROSTER: Record<string, string[]> = { KC: ["QB", "RB", "WR1", "WR2", "WR3", "TE"], LV: ["QB", "RB", "WR1", "WR2", "WR3", "TE"] };

function playerRows(opts: { skip?: string[]; extra?: PlayerGameRow[] } = {}): PlayerGameRow[] {
  const out: PlayerGameRow[] = [];
  for (const g of GAMES.filter((x) => x.home_score != null)) {
    for (const team of [g.home_team, g.away_team]) {
      for (const role of ROSTER[team]) {
        const id = `${team}-${role}`;
        if (opts.skip?.includes(`${id}@${g.week}`)) continue;
        const line = LINES[role];
        out.push({
          season: S, week: g.week, gsis_id: id, game_id: g.game_id, team, opponent: team === g.home_team ? g.away_team : g.home_team,
          position: line.position, name: id, sleeper_id: `s-${id}`, offense_snaps: 55, offense_pct: 0.85, st_snaps: 0,
          stats: line.stats, usage: line.usage ?? {},
        });
      }
    }
  }
  return [...out, ...(opts.extra ?? [])];
}

function teamRows(): TeamGameRow[] {
  const out: TeamGameRow[] = [];
  for (const g of GAMES.filter((x) => x.home_score != null)) {
    for (const team of [g.home_team, g.away_team]) {
      const home = team === g.home_team;
      out.push({
        game_id: g.game_id, team, season: S, week: g.week, opponent: home ? g.away_team : g.home_team, is_home: home,
        points_for: home ? g.home_score : g.away_score, points_against: home ? g.away_score : g.home_score,
        box: { passing_yards: 250, rushing_yards: 105, passing_tds: 2, rushing_tds: 1, sacks_suffered: 2, passing_interceptions: 1 },
        pbp: {
          plays: 64, dropbacks: 38, designed_rushes: 24, drives: 11, pass_plays: 38, epa_pass: 3, epa_rush: 0.5, success_pass: 18, success_rush: 10,
          neutral_pass: 20, neutral_xpass_sum: 19, neutral_xpass_n: 32, neutral_gap_s: 900, neutral_gaps: 30, td_drives: 3, rz_drives: 4,
        },
      });
    }
  }
  return out;
}

const entry = (gsis: string, pos: string, rank: number) => ({ name: gsis, gsis, espn: null, group: "Offense", pos, slot: null, rank });

function charts(extraKc: ReturnType<typeof entry>[] = []): DepthChartRow[] {
  const out: DepthChartRow[] = [];
  for (const week of [1, 2, 3]) {
    for (const team of ["KC", "LV"]) {
      out.push({
        season: S, week, team, taken_at: null,
        chart: [
          entry(`${team}-QB`, "QB", 1), entry(`${team}-RB`, "RB", 1), entry(`${team}-WR1`, "WR", 1), entry(`${team}-WR2`, "WR", 2),
          entry(`${team}-WR3`, "WR", 3), entry(`${team}-TE`, "TE", 1), ...(team === "KC" && week === 3 ? extraKc : []),
        ],
      });
    }
  }
  return out;
}

const inputs = (over: Partial<ModelInputs> = {}): ModelInputs => ({
  season: S, rows: playerRows(), games: GAMES, teamRows: teamRows(), charts: charts(), pff: pffRoleIndex([]), ids: [], ...over,
});

const directory = (over: Record<string, Partial<DirectoryPlayer>> = {}): Record<string, DirectoryPlayer> => {
  const out: Record<string, DirectoryPlayer> = {};
  for (const [team, roles] of Object.entries(ROSTER)) for (const role of roles) out[`s-${team}-${role}`] = { team, injury_status: null };
  for (const [id, d] of Object.entries(over)) out[id] = { ...(out[id] ?? { team: null }), ...d };
  return out;
};

const WEEK3 = [{ gameId: "2026_03_LV_KC", home: "KC", away: "LV" }];
const ids = (list: { id: string }[]) => list.map((p) => p.id).sort();

describe("isRuledOut", () => {
  it("rules out every Sleeper designation but Questionable / Probable, and the report's Out / Doubtful", () => {
    const statuses = ["Out", "O", "IR", "IR-Designated", "Doubtful", "D", "PUP", "Sus", "NFI", "Questionable", "Q", "Probable", "Active", "", null];
    expect(statuses.map((s) => isRuledOut(s, null))).toEqual([true, true, true, true, true, true, true, true, true, false, false, false, false, false, false]);
    expect(isRuledOut(null, "Doubtful")).toBe(true);
    expect(isRuledOut("Questionable", "Questionable")).toBe(false);
  });
});

describe("liveTeamGames", () => {
  it("suits up the team's last game minus the ruled out; adds a chart starter back from injury, not a second string who sat", () => {
    // KC's WR3 missed week 2 (hurt), back as a starter on the week-3 chart; TE2 (never played) is second string.
    const ctx = prepareModel(TEAM_MODEL, PLAYER_MODEL, inputs({
      rows: playerRows({ skip: ["KC-WR3@2"] }),
      charts: charts([entry("KC-TE2", "TE", 2)]),
    }));
    const live = liveTeamGames(ctx, {
      week: 3, games: WEEK3, directory: directory({ "s-KC-WR1": { injury_status: "Out" }, "s-LV-TE": { injury_status: "Questionable" } }),
      report: new Map([["LV-RB", "Doubtful"]]),
    });
    const kc = live.toProject.find((g) => g.team === "KC")!;
    const lv = live.toProject.find((g) => g.team === "LV")!;
    expect(ids(kc.players)).toEqual(["KC-QB", "KC-RB", "KC-TE", "KC-WR2", "KC-WR3"]);
    expect(ids(lv.players)).toEqual(["LV-QB", "LV-TE", "LV-WR1", "LV-WR2", "LV-WR3"]);
    expect(live.ruledOut.map((r) => [r.id, r.why])).toEqual(expect.arrayContaining([["KC-WR1", "Sleeper: Out"], ["LV-RB", "injury report: Doubtful"]]));
    expect(live.added).toEqual([{ id: "KC-WR3", team: "KC", why: "chart" }]);
    expect(kc.players.find((p) => p.id === "KC-QB")!.tier).toBe(1);
  });

  it("follows Sleeper's team: a player traded since his last game moves; one Sleeper lists on no team doesn't play", () => {
    const ctx = prepareModel(TEAM_MODEL, PLAYER_MODEL, inputs());
    const live = liveTeamGames(ctx, {
      week: 3, games: WEEK3, directory: directory({ "s-LV-WR1": { team: "KC" }, "s-LV-WR3": { team: null } }), report: new Map(),
    });
    const kc = live.toProject.find((g) => g.team === "KC")!;
    const lv = live.toProject.find((g) => g.team === "LV")!;
    expect(ids(kc.players)).toContain("LV-WR1");
    expect(ids(lv.players)).not.toContain("LV-WR1");
    expect(ids(lv.players)).not.toContain("LV-WR3");
    expect(live.added).toEqual([{ id: "LV-WR1", team: "KC", why: "traded" }]);
  });

  it("keeps nflverse's teams when the directory isn't read", () => {
    const ctx = prepareModel(TEAM_MODEL, PLAYER_MODEL, inputs());
    const live = liveTeamGames(ctx, { week: 3, games: WEEK3, directory: null, report: new Map() });
    expect(live.toProject.map((g) => g.players.length)).toEqual([6, 6]);
  });

  it("suits up one QB: the backup who filled in sits once the starter is back", () => {
    // KC's QB missed week 2; the backup started it.
    const backup: PlayerGameRow = {
      season: S, week: 2, gsis_id: "KC-QB2", game_id: "2026_02_KC_LV", team: "KC", opponent: "LV", position: "QB", name: "KC-QB2",
      sleeper_id: "s-KC-QB2", offense_snaps: 60, offense_pct: 1, st_snaps: 0, stats: LINES.QB.stats, usage: LINES.QB.usage!,
    };
    const ctx = prepareModel(TEAM_MODEL, PLAYER_MODEL, inputs({
      rows: playerRows({ skip: ["KC-QB@2"], extra: [backup] }), charts: charts([entry("KC-QB2", "QB", 2)]),
    }));
    const dir = { ...directory(), "s-KC-QB2": { team: "KC" } };
    const live = liveTeamGames(ctx, { week: 3, games: WEEK3, directory: dir, report: new Map() });
    const kc = live.toProject.find((g) => g.team === "KC")!;
    expect(kc.players.filter((p) => p.pos === "QB")).toEqual([{ id: "KC-QB", pos: "QB", tier: 1 }]);
    expect(live.ruledOut).toContainEqual({ id: "KC-QB2", team: "KC", pos: "QB", why: "backup QB" });

    // The starter ruled out again: the backup starts (tier 1).
    const out = liveTeamGames(ctx, { week: 3, games: WEEK3, directory: { ...dir, "s-KC-QB": { team: "KC", injury_status: "IR" } }, report: new Map() });
    expect(out.toProject.find((g) => g.team === "KC")!.players.filter((p) => p.pos === "QB")).toEqual([{ id: "KC-QB2", pos: "QB", tier: 1 }]);
  });

  it("takes the chart's next QB when nobody who played can", () => {
    const ctx = prepareModel(TEAM_MODEL, PLAYER_MODEL, inputs({ charts: charts([entry("KC-QB2", "QB", 2)]) }));
    const dir = { ...directory({ "s-KC-QB": { injury_status: "Out" } }), "s-KC-QB2": { team: "KC" } };
    const live = liveTeamGames(ctx, { week: 3, games: WEEK3, directory: dir, report: new Map() });
    // KC-QB2 has no Sleeper id on file (no games, not in ids), so the directory can't move him: his chart team stands.
    expect(live.toProject.find((g) => g.team === "KC")!.players.filter((p) => p.pos === "QB")).toEqual([{ id: "KC-QB2", pos: "QB", tier: 1 }]);
    expect(live.added).toContainEqual({ id: "KC-QB2", team: "KC", why: "chart" });
  });
});

// Follow-up F1 (2026-12-04). Week 13's saved rows gave three fill-ins 84% and the other QB the 16% left over: nflverse
// lists a QB for a game before it's played (the team's last starter, carried forward) and the run read him as the
// starter, then read his chance as a backup's (a term the fit only has for the other positions). Herbert, back at
// practice in full after one missed game, got 16%.
describe("who starts at QB (follow-up F1)", () => {
  const FULL = "Full Participation in Practice";
  const qbGame = (id: string, snaps: number): PlayerGameRow => ({
    season: S, week: 2, gsis_id: id, game_id: "2026_02_KC_LV", team: "KC", opponent: "LV", position: "QB", name: id,
    sleeper_id: `s-${id}`, offense_snaps: snaps, offense_pct: snaps / 60, st_snaps: 0, stats: LINES.QB.stats, usage: LINES.QB.usage!,
  });
  const qbChart = charts([entry("KC-QB2", "QB", 2), entry("KC-QB3", "QB", 3)]);
  const room = (over: Record<string, Partial<DirectoryPlayer>> = {}) =>
    ({ ...directory(), "s-KC-QB2": { team: "KC" }, "s-KC-QB3": { team: "KC" }, ...over }) as Record<string, DirectoryPlayer>;
  const kcQbs = (live: ReturnType<typeof liveTeamGames>) => live.toProject.find((g) => g.team === "KC")!.players.filter((p) => p.pos === "QB").map((p) => p.id);
  const healthyStarter = (live: ReturnType<typeof liveTeamGames>) => live.availability!.players.get("LV-QB")!.p;

  describe("the chart's QB1 back from a missed game, with the fill-in listed for the game ahead", () => {
    // KC's QB missed week 2 and QB2 started it; nflverse carries QB2 forward as the week-3 QB.
    const listed = GAMES.map((g) => (g.week === 3 ? { ...g, home_qb_gsis: "KC-QB2", home_qb_name: "KC-QB2" } : g));
    const ctx = prepareModel(TEAM_MODEL, PLAYER_MODEL, inputs({ games: listed, rows: playerRows({ skip: ["KC-QB@2"], extra: [qbGame("KC-QB2", 60)] }), charts: qbChart }));
    const back = new Map<string, ReportDetail>([["KC-QB", { report_status: null, practice_status: FULL, practice_primary: "Concussion", team: "KC" }]]);
    const WEDNESDAY = Date.parse("2026-09-23T20:00:00Z"); // week 3 kicks off Sunday 2026-09-27 17:00Z

    it("reads his own report: a full practice and no status on the final report, and he's the one QB", () => {
      const live = liveTeamGames(ctx, { week: 3, games: WEEK3, directory: room(), availability: AVAILABILITY_MODEL, report: back });
      expect(kcQbs(live)).toEqual(["KC-QB"]);
      const qb = live.availability!.players.get("KC-QB")!;
      expect(qb.input).toMatchObject({ starter: true, report: null, practice: "FP", injury: "concussion", missed: 1 });
      expect(qb.p).toBeGreaterThan(0.9);
      expect(live.ruledOut).toContainEqual({ id: "KC-QB2", team: "KC", pos: "QB", why: "backup QB" });
      expect(live.availability!.players.has("KC-QB2")).toBe(false);
      // The team layer reads his profile, not the listed fill-in's.
      expect(withLiveStarters(ctx, live.toProject).changed).toContainEqual({ gameId: "2026_03_LV_KC", team: "KC", from: "KC-QB2", to: "KC-QB" });
    });

    it("mid-week he's the likelier starter off a missed game, and the fill-in gets what his chance leaves, with the reason", () => {
      const live = liveTeamGames(ctx, { week: 3, games: WEEK3, directory: room(), availability: AVAILABILITY_MODEL, report: back, reportAsOf: WEDNESDAY });
      expect(kcQbs(live)).toEqual(["KC-QB"]);
      const p = live.availability!.players.get("KC-QB")!.p;
      expect(p).toBeGreaterThan(0.6);
      expect(p).toBeLessThan(0.9);
      expect(live.availability!.players.get("KC-QB2")).toMatchObject({ behind: "KC-QB", input: null });
      expect(live.availability!.players.get("KC-QB2")!.p).toBeCloseTo(1 - p, 10);
      const week = projectWeek(ctx, live.toProject, { reasons: true, availability: live.availability });
      const fillIn = week.players.find((x) => x.gsis === "KC-QB2")!;
      expect(fillIn.availability).toMatchObject({ behind: "KC-QB" });
      expect(fillIn.reasons).toContain(`One QB plays: he starts only if KC-QB doesn't (${Math.round((1 - p) * 100)}%); his line is his as the starter`);
      expect(week.players.find((x) => x.gsis === "KC-QB")!.availability?.behind).toBeUndefined();
    });
  });

  it("a fill-in for a QB1 who's out reads as the starter he is: a healthy starter's chance, no second QB", () => {
    // KC's QB went on IR after week 1; QB2 started week 2.
    const ctx = prepareModel(TEAM_MODEL, PLAYER_MODEL, inputs({ rows: playerRows({ skip: ["KC-QB@2"], extra: [qbGame("KC-QB2", 60)] }), charts: qbChart }));
    const live = liveTeamGames(ctx, { week: 3, games: WEEK3, directory: room({ "s-KC-QB": { team: "KC", injury_status: "IR" } }), availability: AVAILABILITY_MODEL, report: new Map() });
    expect(kcQbs(live)).toEqual(["KC-QB2"]);
    expect(live.availability!.players.get("KC-QB2")!.p).toBeCloseTo(healthyStarter(live), 10);
    expect(live.availability!.players.has("KC-QB3")).toBe(false);
    expect(live.availability!.games.find((g) => g.game.team === "KC")!.flips).toEqual([]);
  });

  describe("the chart's QB1 out, the third QB the one who came in last game", () => {
    // KC's QB started week 2 and left it; QB3 finished it. The week-3 chart has QB2 next.
    const ctx = prepareModel(TEAM_MODEL, PLAYER_MODEL, inputs({ rows: playerRows({ extra: [qbGame("KC-QB3", 20)] }), charts: qbChart }));
    const out = room({ "s-KC-QB": { team: "KC", injury_status: "Out" } });

    it("starts the chart's next QB, who reads his own report with no games missed", () => {
      const live = liveTeamGames(ctx, { week: 3, games: WEEK3, directory: out, availability: AVAILABILITY_MODEL, report: new Map() });
      expect(kcQbs(live)).toEqual(["KC-QB2"]);
      expect(live.availability!.players.get("KC-QB2")!.input).toMatchObject({ starter: true, missed: 0 });
      expect(live.availability!.players.get("KC-QB2")!.p).toBeCloseTo(healthyStarter(live), 10);
      expect(live.added).toContainEqual({ id: "KC-QB2", team: "KC", why: "chart" });
      expect(live.ruledOut).toContainEqual({ id: "KC-QB3", team: "KC", pos: "QB", why: "backup QB" });
    });

    it("moves on to the QB after him when the report has him Doubtful", () => {
      const live = liveTeamGames(ctx, {
        week: 3, games: WEEK3, directory: out, availability: AVAILABILITY_MODEL, report: new Map([["KC-QB2", { report_status: "Doubtful", team: "KC" }]]),
      });
      expect(kcQbs(live)).toEqual(["KC-QB3"]);
      expect(live.ruledOut).toContainEqual(expect.objectContaining({ id: "KC-QB2", why: expect.stringMatching(/^Doubtful: plays/) }));
    });
  });
});

describe("liveTeamGames + projectWeek with the availability model (stage 9)", () => {
  const LIMITED = "Limited Participation in Practice";
  const DNP = "Did Not Participate In Practice";
  const ctx = prepareModel(TEAM_MODEL, PLAYER_MODEL, inputs({ charts: charts([entry("KC-QB2", "QB", 2)]) }));
  const dir = { ...directory(), "s-KC-QB2": { team: "KC" } };

  it("gives each candidate a chance: a Questionable receiver stays in with a flip, Doubtful is ruled out, the rest are near sure", () => {
    const live = liveTeamGames(ctx, {
      week: 3, games: WEEK3, directory: dir, availability: AVAILABILITY_MODEL,
      report: new Map([["KC-WR1", { report_status: "Questionable", practice_status: LIMITED, report_primary: "Hamstring" }], ["LV-RB", { report_status: "Doubtful" }]]),
    });
    const a = live.availability!;
    expect(a.players.get("KC-WR1")!.p).toBeGreaterThan(MIN_PLAY);
    expect(a.players.get("KC-WR1")!.p).toBeLessThan(0.9);
    expect(a.players.get("KC-WR1")!.input).toMatchObject({ report: "Questionable", practice: "LP", injury: "hamstring" });
    expect(a.players.get("KC-WR1")!.usage).toBeLessThan(1);
    expect(a.players.get("KC-WR2")!.p).toBeGreaterThan(0.9);
    expect(live.ruledOut).toContainEqual(expect.objectContaining({ id: "LV-RB", why: expect.stringMatching(/^Doubtful: plays \d+% of the time like this$/) }));
    const kc = a.games.find((g) => g.game.team === "KC")!;
    const wr1 = a.players.get("KC-WR1")!.p;
    expect(kc.flips).toEqual(wr1 >= 0.5 ? [{ id: "KC-WR1", chance: 1 - wr1, drop: ["KC-WR1"], add: [] }] : [expect.objectContaining({ id: "KC-WR1", chance: wr1 })]);
    expect(kc.game.players.find((p) => p.id === "KC-WR1")?.usage ?? 1).toBeLessThan(1);

    // The lines: each is given he plays; his teammates' are mixed over him sitting (more targets than with him sure).
    const week = projectWeek(ctx, live.toProject, { reasons: true, availability: a });
    const sureLive = liveTeamGames(ctx, { week: 3, games: WEEK3, directory: dir, report: new Map(), availability: AVAILABILITY_MODEL });
    const sure = projectWeek(ctx, sureLive.toProject, { reasons: false, availability: sureLive.availability });
    const wr2 = week.players.find((p) => p.gsis === "KC-WR2")!;
    expect(wr2.stats.rec_tgt).toBeGreaterThan(sure.players.find((p) => p.gsis === "KC-WR2")!.stats.rec_tgt);
    expect(wr2.reasons.some((r) => /^If KC-WR1 (sits|plays) \(\d+%, mixed in\)/.test(r))).toBe(true);
    const row = week.players.find((p) => p.gsis === "KC-WR1")!;
    expect(row.pPlay).toBeCloseTo(wr1, 3);
    expect(row.availability).toMatchObject({ report: "Questionable", practice: "LP", injury: "hamstring", missed: 0, post: false });
    expect(row.reasons.some((r) => r.startsWith("Questionable (hamstring), last practice: limited in practice → plays"))).toBe(true);
    expect(week.players.filter((p) => p.team === "LV").every((p) => p.gsis !== "LV-RB")).toBe(true);
  });

  // The "wild sit/start" week (2026-12-03). The model was fitted on FINAL weekly reports. Mid-week no team has posted a
  // status, but Sleeper tags everyone on the practice report Questionable and the run falls back to Sleeper's tag, so
  // a Wednesday DNP read as a final Questionable + DNP: Nabers 55%, DeVonta Smith 58%, Tuten 35% to play. Sleeper's
  // Questionable and the practice line now count only once his team's report is final.
  describe("Sleeper's Questionable and a practice line before the team's game statuses are posted", () => {
    const WEDNESDAY = Date.parse("2026-09-23T20:00:00Z"); // week 3 kicks off Sunday 2026-09-27 17:00Z
    const SATURDAY = Date.parse("2026-09-26T18:00:00Z"); // 23 hours out
    const tagged = { ...directory({ "s-KC-WR1": { injury_status: "Questionable" } }), "s-KC-QB2": { team: "KC" } };
    const missedWednesday = new Map<string, ReportDetail>([["KC-WR1", { report_status: null, practice_status: DNP, practice_primary: "Heel", team: "KC" }]]);
    const run = (over: Partial<LiveWeekInput>) =>
      liveTeamGames(ctx, { week: 3, games: WEEK3, directory: tagged, availability: AVAILABILITY_MODEL, report: missedWednesday, ...over });
    const chance = (over: Partial<LiveWeekInput>) => run(over).availability!.players.get("KC-WR1")!;
    const healthy = () => liveTeamGames(ctx, { week: 3, games: WEEK3, directory: dir, availability: AVAILABILITY_MODEL, report: new Map() }).availability!.players.get("KC-WR1")!;

    it("reads a final report's Questionable + DNP as the bad news it was fitted on (no time given = final)", () => {
      const final = chance({});
      expect(final.input).toMatchObject({ report: "Questionable", practice: "DNP" });
      expect(final.p).toBeLessThan(0.7);
      expect(final.held).toBeUndefined();
    });

    it("counts neither mid-week: he reads as a healthy player with no usage trim, and the reasons say what was held", () => {
      const live = run({ reportAsOf: WEDNESDAY });
      const midweek = live.availability!.players.get("KC-WR1")!;
      expect(midweek.input).toMatchObject({ report: null, practice: null });
      expect(midweek.p).toBeCloseTo(healthy().p, 10);
      expect(midweek.usage).toBe(1);
      expect(midweek.held).toEqual({ tag: true, practice: "DNP" });
      const row = projectWeek(ctx, live.toProject, { reasons: true, availability: live.availability }).players.find((p) => p.gsis === "KC-WR1")!;
      expect(row.reasons).toContain(
        "Sleeper lists him Questionable, did not practice so far this week: not counted until his team's game statuses are posted (the chance was fitted on final injury reports; a mid-week tag isn't one)");
    });

    it("counts both once a teammate has a game status on the report, or the game is about a day away", () => {
      const withStatus = new Map<string, ReportDetail>([...missedWednesday, ["KC-TE", { report_status: "Questionable", practice_status: LIMITED, team: "KC" }]]);
      expect(chance({ report: withStatus, reportAsOf: WEDNESDAY }).input).toMatchObject({ report: "Questionable", practice: "DNP" });
      expect(chance({ reportAsOf: SATURDAY }).input).toMatchObject({ report: "Questionable", practice: "DNP" });
      // The other team's statuses say nothing about his.
      const otherTeam = new Map<string, ReportDetail>([...missedWednesday, ["LV-RB", { report_status: "Questionable", team: "LV" }]]);
      expect(chance({ report: otherTeam, reportAsOf: WEDNESDAY }).input).toMatchObject({ report: null, practice: null });
    });

    it("keeps a status of his own on the report, and Sleeper's Out or Doubtful, mid-week", () => {
      const own = new Map<string, ReportDetail>([["KC-WR1", { report_status: "Questionable", practice_status: LIMITED, team: "KC" }]]);
      expect(chance({ report: own, reportAsOf: WEDNESDAY }).input).toMatchObject({ report: "Questionable", practice: "LP" });
      const doubtful = { ...directory({ "s-KC-WR1": { injury_status: "Doubtful" } }), "s-KC-QB2": { team: "KC" } };
      const live = run({ directory: doubtful, reportAsOf: WEDNESDAY });
      expect(live.ruledOut).toContainEqual(expect.objectContaining({ id: "KC-WR1", why: expect.stringMatching(/^Doubtful: plays/) }));
    });

    it("a full practice with no tag is held too, without a line about it", () => {
      const full = new Map<string, ReportDetail>([["KC-WR1", { report_status: null, practice_status: "Full Participation in Practice", team: "KC" }]]);
      const live = liveTeamGames(ctx, { week: 3, games: WEEK3, directory: dir, availability: AVAILABILITY_MODEL, report: full, reportAsOf: WEDNESDAY });
      expect(live.availability!.players.get("KC-WR1")!.held).toEqual({ tag: false, practice: "FP" });
      const row = projectWeek(ctx, live.toProject, { reasons: true, availability: live.availability }).players.find((p) => p.gsis === "KC-WR1")!;
      expect(row.reasons.some((r) => r.includes("not counted until"))).toBe(false);
    });
  });

  it("swaps an uncertain starting QB with the next on the chart, the likelier one in the base", () => {
    const live = liveTeamGames(ctx, {
      week: 3, games: WEEK3, directory: dir, availability: AVAILABILITY_MODEL,
      report: new Map([["KC-QB", { report_status: "Questionable", practice_status: DNP, report_primary: "Ankle" }]]),
    });
    const kc = live.availability!.games.find((g) => g.game.team === "KC")!;
    const p = live.availability!.players.get("KC-QB")!.p;
    expect(kc.game.players.filter((x) => x.pos === "QB").map((x) => x.id)).toEqual([p >= 0.5 ? "KC-QB" : "KC-QB2"]);
    expect(kc.flips).toContainEqual(expect.objectContaining({ id: "KC-QB", chance: p >= 0.5 ? 1 - p : p }));
    expect(live.availability!.players.get("KC-QB2")!.p).toBeCloseTo(1 - p, 10);
    expect(live.ruledOut.some((r) => r.id === "KC-QB2")).toBe(false);
    // Both QBs get a line; each one's chance rides on the row.
    const week = projectWeek(ctx, live.toProject, { reasons: false, availability: live.availability });
    const qbs = week.players.filter((x) => x.team === "KC" && x.pos === "QB");
    expect(qbs.map((x) => x.gsis).sort()).toEqual(["KC-QB", "KC-QB2"]);
    expect(qbs.reduce((s, x) => s + x.pPlay, 0)).toBeCloseTo(1, 2);
  });

  it("after the inactives: the inactive is out, everyone else on the team reads the chance to play once active", () => {
    const live = liveTeamGames(ctx, {
      week: 3, games: WEEK3, directory: dir, availability: AVAILABILITY_MODEL,
      report: new Map([["KC-WR1", { report_status: "Questionable", practice_status: LIMITED }]]),
      inactives: { teams: new Set(["KC"]), out: new Set(["KC-TE"]) },
    });
    expect(live.ruledOut).toContainEqual({ id: "KC-TE", team: "KC", pos: "TE", why: "inactive" });
    const wr1 = live.availability!.players.get("KC-WR1")!;
    expect(wr1).toMatchObject({ post: true, p: postInactivesProbability(AVAILABILITY_MODEL, false, true, wr1.input) });
    expect(wr1.p).toBeGreaterThan(0.9);
    expect(live.availability!.games.find((g) => g.game.team === "KC")!.flips).toEqual([]);
    // LV's list isn't out: its players keep the pre-inactives chances.
    expect(live.availability!.players.get("LV-WR1")!.post).toBe(false);
  });

  it("scales a rookie's line by his draft round and the part of the season (stage 16), and nobody else's", () => {
    const factor = {
      R1: { "1-2": 1.2, "3-4": 1.1, "5-8": 1.05, "9+": 1.08 }, "R2-3": { "1-2": 0.9, "3-4": 1.25, "5-8": 1.1, "9+": 1.05 },
      "R4-7": { "1-2": 0.9, "3-4": 1, "5-8": 1, "9+": 1 }, UDFA: { "1-2": 0.8, "3-4": 0.9, "5-8": 1, "9+": 1 },
    };
    const rookieIds = [
      { gsis_id: "KC-WR1", sleeper_id: "s-KC-WR1", rookie_year: S, draft_number: 8 },
      { gsis_id: "KC-RB", sleeper_id: "s-KC-RB", rookie_year: S, draft_number: null },
      { gsis_id: "KC-QB", sleeper_id: "s-KC-QB", rookie_year: S, draft_number: 50 },
      { gsis_id: "KC-TE", sleeper_id: "s-KC-TE", rookie_year: S - 1, draft_number: 20 },
    ];
    const withRookies = prepareModel(TEAM_MODEL, PLAYER_MODEL, inputs({ charts: charts([entry("KC-QB2", "QB", 2)]), ids: rookieIds, rookieWeekly: { builtAt: "", trainedOn: [], factor, n: factor } }));
    expect(withRookies.rookies).toEqual(new Map([["KC-WR1", 8], ["KC-RB", null], ["KC-QB", 50]]));
    // No factors passed (the offline backtests): the context carries no rookies.
    expect(ctx.rookies).toBeUndefined();
    const input = { week: 3, games: WEEK3, directory: dir, report: new Map(), availability: AVAILABILITY_MODEL };
    const plain = projectWeek(ctx, liveTeamGames(ctx, input).toProject, { reasons: true, availability: liveTeamGames(ctx, input).availability });
    const live = liveTeamGames(withRookies, input);
    const scaled = projectWeek(withRookies, live.toProject, { reasons: true, availability: live.availability });
    const of = (week: typeof plain, id: string) => week.players.find((p) => p.gsis === id)!;
    const ratio = (id: string, stat: string) => of(scaled, id).stats[stat] / of(plain, id).stats[stat];
    // Week 3: a first-round WR ×1.1, an undrafted back ×0.9; a second-round QB and last year's rookie untouched.
    for (const stat of ["rec_tgt", "rec_yd"]) expect(ratio("KC-WR1", stat)).toBeCloseTo(1.1, 2);
    for (const stat of ["rush_att", "rush_yd", "rec_tgt"]) expect(ratio("KC-RB", stat)).toBeCloseTo(0.9, 2);
    expect(ratio("KC-QB", "pass_att")).toBeCloseTo(1, 4);
    expect(ratio("KC-TE", "rec_tgt")).toBeCloseTo(1, 4);
    expect(ratio("KC-WR2", "rec_tgt")).toBeCloseTo(1, 4);
    expect(of(scaled, "KC-WR1").fpts).toBeGreaterThan(of(plain, "KC-WR1").fpts);
    expect(of(scaled, "KC-WR1").statsAlone!.rec_tgt / of(plain, "KC-WR1").statsAlone!.rec_tgt).toBeCloseTo(1.1, 2);
    expect(of(scaled, "KC-WR1").reasons).toContain("Rookie, pick 8: ×1.10 (first-round rookies scored 10% more than projected in weeks 3–4)");
    expect(of(scaled, "KC-QB").reasons!.some((r) => r.startsWith("Rookie,"))).toBe(false);
  });

  it("holds a share of each listed line back for players the list misses (stage 10b), by position, before and after the inactives", () => {
    const unlisted = { pre: { tgt: { WR: 0.1 }, carry: { RB: 0.2, QB: 0.05 }, pass: { QB: 0.04 } }, post: { tgt: { WR: 0.02 } } };
    const input = { week: 3, games: WEEK3, directory: dir, report: new Map(), inactives: { teams: new Set(["LV"]), out: new Set<string>() } };
    const none = liveTeamGames(ctx, { ...input, availability: { ...AVAILABILITY_MODEL, unlisted: undefined } });
    expect(none.availability!.unlisted).toBeUndefined();
    const live = liveTeamGames(ctx, { ...input, availability: { ...AVAILABILITY_MODEL, unlisted } });
    expect(live.availability!.unlisted).toEqual(unlisted);
    expect(live.toProject).toEqual(none.toProject);

    const plain = projectWeek(ctx, none.toProject, { reasons: true, availability: none.availability });
    const held = projectWeek(ctx, live.toProject, { reasons: true, availability: live.availability });
    const of = (week: typeof plain, id: string) => week.players.find((p) => p.gsis === id)!;
    const ratio = (id: string, stat: string) => of(held, id).stats[stat] / of(plain, id).stats[stat];
    // KC (before the inactives): the WR's catches, the RB's carries, the QB's passing and carries.
    for (const stat of ["rec_tgt", "rec", "rec_yd"]) expect(ratio("KC-WR1", stat)).toBeCloseTo(0.9, 2);
    for (const stat of ["rush_att", "rush_yd"]) expect(ratio("KC-RB", stat)).toBeCloseTo(0.8, 2);
    expect(ratio("KC-RB", "rec_tgt")).toBeCloseTo(1, 2);
    for (const stat of ["pass_att", "pass_yd", "pass_td"]) expect(ratio("KC-QB", stat)).toBeCloseTo(0.96, 2);
    expect(ratio("KC-QB", "rush_att")).toBeCloseTo(0.95, 2);
    expect(ratio("KC-TE", "rec_tgt")).toBeCloseTo(1, 2);
    // LV's inactives are out: its players read the after-the-inactives shares.
    expect(of(held, "LV-WR1").availability).toMatchObject({ post: true });
    expect(ratio("LV-WR1", "rec_tgt")).toBeCloseTo(0.98, 2);
    expect(ratio("LV-RB", "rush_att")).toBeCloseTo(1, 2);
    // The points, the line without Vegas and the reasons follow.
    expect(of(held, "KC-WR1").fpts).toBeLessThan(of(plain, "KC-WR1").fpts);
    expect(of(held, "KC-WR1").statsAlone!.rec_tgt / of(plain, "KC-WR1").statsAlone!.rec_tgt).toBeCloseTo(0.9, 2);
    // Stage 11: both steps (his targets before the hold-back → after it).
    const before = (of(held, "KC-WR1").stats.rec_tgt / 0.9).toFixed(1), after = of(held, "KC-WR1").stats.rec_tgt.toFixed(1);
    expect(of(held, "KC-WR1").reasons).toContain(`Held back for players not on this week's list (off injured reserve, a call-up, a signing): 10.0% of his targets (the listed players' lines ran that much high before the inactives, 2022–2025): targets ${before} → ${after}`);
    expect(of(held, "KC-QB").reasons.some((r) => r.startsWith("Held back for another QB (an injury, a blowout): 5.0% of his carries, 4.0% of his dropbacks"))).toBe(true);
    expect(of(held, "KC-TE").reasons.some((r) => r.startsWith("Held back"))).toBe(false);
    expect(plain.players.some((p) => p.reasons.some((r) => r.startsWith("Held back")))).toBe(false);
    // A played week (who played suits up) holds nothing back.
    const retro = projectWeek(ctx, retroTeamGames(ctx, 2), { reasons: true });
    expect(retro.players.some((p) => p.reasons.some((r) => r.startsWith("Held back")))).toBe(false);
  });

  it("counts the games a chart starter just missed (his first game back)", () => {
    const back = prepareModel(TEAM_MODEL, PLAYER_MODEL, inputs({ rows: playerRows({ skip: ["KC-WR3@2"] }) }));
    const live = liveTeamGames(back, { week: 3, games: WEEK3, directory: directory(), report: new Map(), availability: AVAILABILITY_MODEL });
    expect(live.availability!.players.get("KC-WR3")!.input).toMatchObject({ missed: 1 });
    expect(live.availability!.players.get("KC-WR2")!.input).toMatchObject({ missed: 0 });
  });
});

describe("withLiveStarters (stage 8)", () => {
  it("projects the team layer again with the QB who suits up where nflverse lists another, and says so", () => {
    const backup: PlayerGameRow = {
      season: S, week: 2, gsis_id: "KC-QB2", game_id: "2026_02_KC_LV", team: "KC", opponent: "LV", position: "QB", name: "KC-QB2",
      sleeper_id: "s-KC-QB2", offense_snaps: 60, offense_pct: 1, st_snaps: 0, stats: { pass_att: 30, pass_cmp: 14, pass_yd: 140, pass_int: 3, pass_sack: 5 },
      usage: { passing_epa: -20, passing_air_yards: 200 },
    };
    const games = GAMES.map((g) => (g.week === 3 ? { ...g, home_qb_gsis: "KC-QB", away_qb_gsis: "LV-QB" } : g));
    const base = prepareModel(TEAM_MODEL, PLAYER_MODEL, inputs({ games, rows: playerRows({ skip: ["KC-QB@2"], extra: [backup] }), charts: charts([entry("KC-QB2", "QB", 2)]) }));
    const dir = { ...directory({ "s-KC-QB": { injury_status: "Out" } }), "s-KC-QB2": { team: "KC" } };
    const live = liveTeamGames(base, { week: 3, games: WEEK3, directory: dir, report: new Map() });
    const { ctx, changed } = withLiveStarters(base, live.toProject);
    expect(changed).toEqual([{ gameId: "2026_03_LV_KC", team: "KC", from: "KC-QB", to: "KC-QB2" }]);
    expect(ctx.games.find((g) => g.week === 3)!.home_qb_gsis).toBe("KC-QB2");
    const key = "2026_03_LV_KC|KC";
    expect(ctx.team.vegas.get(key)!.values.pass_yd).not.toBeCloseTo(base.team.vegas.get(key)!.values.pass_yd, 3);
    if (TEAM_MODEL.context?.groups.includes("qb")) {
      expect(ctx.teamContexts!.get(key)!.qbId).toBe("KC-QB2");
      expect(ctx.team.vegas.get(key)!.values.pass_yd).toBeLessThan(base.team.vegas.get(key)!.values.pass_yd);
    }
    // Nothing to change: the same context back.
    const same = liveTeamGames(base, { week: 3, games: WEEK3, directory: directory(), report: new Map() });
    expect(withLiveStarters(base, same.toProject).ctx).toBe(base);
  });
});

describe("promoteStartingQb", () => {
  it("makes the highest QB on the chart the starter when none is", () => {
    const players = [{ id: "A", pos: "QB" as const, tier: 2 as const }, { id: "B", pos: "QB" as const, tier: 3 as const }, { id: "W", pos: "WR" as const, tier: 1 as const }];
    promoteStartingQb(players, new Map([["A", { order: 3 }], ["B", { order: 2 }]]), () => 0);
    expect(players.map((p) => p.tier)).toEqual([2, 1, 1]);
  });
});

describe("projectWeek", () => {
  const ctx = prepareModel(TEAM_MODEL, PLAYER_MODEL, inputs());
  const live = liveTeamGames(ctx, { week: 3, games: WEEK3, directory: directory(), report: new Map() });

  it("gives every suited player a line + Vegas (the game has a line), the alone line beside it, and the reasons", () => {
    const week = projectWeek(ctx, live.toProject, { reasons: true });
    expect(week.players).toHaveLength(12);
    for (const p of week.players) {
      expect(p.vegas).toBe(true);
      expect(p.statsAlone).not.toBeNull();
      expect(p.sleeperId).toBe(`s-${p.gsis}`);
      expect(p.kickoffAt).toBe("2026-09-27T17:00:00Z");
      expect(p.opponent).toBe(p.team === "KC" ? "LV" : "KC");
      expect(p.fpts).toBeCloseTo(computeLeagueFpts(p.stats, DEFAULT_SCORING, p.pos), 1);
      expect(p.reasons.length).toBeGreaterThan(2);
    }
    const qb = week.players.find((p) => p.gsis === "KC-QB")!;
    expect(qb.stats.pass_att).toBeGreaterThan(20);
    expect(qb.reasons[0]).toMatch(/^KC offense \(model \+ Vegas\)/);
    expect(week.teams.map((t) => [t.team, t.vegas, t.alone != null])).toEqual([["KC", true, true], ["LV", true, true]]);
  });

  it("uses the model alone (no alone copy, no reasons unless asked) where no line is posted", () => {
    const noLine = prepareModel(TEAM_MODEL, PLAYER_MODEL, inputs({ games: GAMES.map((g) => (g.week === 3 ? { ...g, spread_line: null, total_line: null } : g)) }));
    const week = projectWeek(noLine, liveTeamGames(noLine, { week: 3, games: WEEK3, directory: null, report: new Map() }).toProject, { reasons: false });
    expect(week.players.every((p) => !p.vegas && p.statsAlone == null && p.reasons.length === 0)).toBe(true);
  });

  it("projects a played week from the players who played (retro)", () => {
    const week = projectWeek(ctx, retroTeamGames(ctx, 2), { reasons: false });
    expect(week.players).toHaveLength(12);
    expect(new Set(week.players.map((p) => p.gameId))).toEqual(new Set(["2026_02_KC_LV"]));
  });

  it("with the ranges model (stage 10): every row gets a range around its line, the same every run; without it, none", () => {
    expect(projectWeek(ctx, live.toProject, { reasons: false }).players.every((p) => p.range === null)).toBe(true);
    const week = projectWeek(ctx, live.toProject, { reasons: false, ranges: RANGES_MODEL, sims: 800 });
    for (const p of week.players) {
      expect(p.range).not.toBeNull();
      expect(p.range!.p20).toBeLessThanOrEqual(p.range!.p50);
      expect(p.range!.p50).toBeLessThanOrEqual(p.range!.p80);
      // The range sits around the line (DEFAULT_SCORING pays no yardage bonus, so the average is the line's points).
      expect(Math.abs(p.range!.mean - p.fpts)).toBeLessThan(0.6);
      expect(p.fpts).toBeCloseTo(computeLeagueFpts(p.stats, DEFAULT_SCORING, p.pos), 1);
    }
    const again = projectWeek(ctx, live.toProject, { reasons: false, ranges: RANGES_MODEL, sims: 800 });
    expect(again.players.map((p) => p.range)).toEqual(week.players.map((p) => p.range));
    const qb = week.players.find((p) => p.gsis === "KC-QB")!;
    expect(qb.range!.p80 - qb.range!.p20).toBeGreaterThan(5);
  });
});

describe("projectWeek: the defense layer and a CB shadow call (stage 7)", () => {
  const ctx = prepareModel(TEAM_MODEL, PLAYER_MODEL, inputs());
  const live = liveTeamGames(ctx, { week: 3, games: WEEK3, directory: directory(), report: new Map() });
  const profile = { tgt: 0.6, ypt: 0.8, catch: 0.9, covSnaps: 400, targets: 50, games: 10 };
  const call = (defense: string): ShadowCall => ({ receiver: "KC-WR1", defense, cornerId: 77, name: "LV Corner", profile });

  it("builds each defense's games from the played weeks when the model has a defense layer", () => {
    expect(PLAYER_MODEL.defense).toBeDefined();
    expect(ctx.defense).not.toBeNull();
    expect(ctx.defense!.index.get("LV")!.map((g) => g.week)).toEqual([1, 2]);
  });

  it("keeps the model's own line and puts the line with the call beside it, with both in the reasons", () => {
    const plain = projectWeek(ctx, live.toProject, { reasons: true });
    const called = projectWeek(ctx, live.toProject, { reasons: true, shadows: new Map([["KC-WR1", call("LV")]]) });
    const a = plain.players.find((p) => p.gsis === "KC-WR1")!, b = called.players.find((p) => p.gsis === "KC-WR1")!;
    expect(b.stats).toEqual(a.stats);
    expect(a.calls).toBeNull();
    expect(b.calls!.shadow).toEqual({ cornerId: 77, name: "LV Corner" });
    expect(b.calls!.stats.rec_tgt).toBeLessThan(b.stats.rec_tgt);
    expect(b.calls!.stats.rec_yd).toBeLessThan(b.stats.rec_yd);
    expect(b.calls!.fpts).toBeCloseTo(computeLeagueFpts(b.calls!.stats, DEFAULT_SCORING, "WR"), 1);
    expect(b.reasons.some((r) => r.startsWith("With your shadow call (LV Corner on him)"))).toBe(true);
    expect(b.reasons.some((r) => r.startsWith("Your call: LV Corner follows him"))).toBe(true);
    // Only the receiver with the call gets a second line.
    expect(called.players.filter((p) => p.calls).map((p) => p.gsis)).toEqual(["KC-WR1"]);
  });

  it("ignores a call naming a corner from a team he isn't playing, and a model without the defense layer", () => {
    const wrong = projectWeek(ctx, live.toProject, { reasons: false, shadows: new Map([["KC-WR1", call("DEN")]]) });
    expect(wrong.players.every((p) => p.calls == null)).toBe(true);
    const { defense: _drop, ...noDefense } = PLAYER_MODEL;
    const ctx0 = prepareModel(TEAM_MODEL, noDefense, inputs());
    expect(ctx0.defense).toBeNull();
    const week = projectWeek(ctx0, live.toProject, { reasons: false, shadows: new Map([["KC-WR1", call("LV")]]) });
    expect(week.players.every((p) => p.calls == null)).toBe(true);
  });
});

describe("the user's calls on players (stage 11)", () => {
  const ctx = prepareModel(TEAM_MODEL, PLAYER_MODEL, inputs({ charts: charts([entry("KC-QB2", "QB", 2)]) }));
  const dir = { ...directory({ "s-KC-WR1": { injury_status: "Out" } }), "s-KC-QB2": { team: "KC" } };
  const base = { week: 3, games: WEEK3, directory: dir, report: new Map(), availability: AVAILABILITY_MODEL };
  const calls = (list: PlayerCall[]) => new Map(list.map((c) => [c.gsis, c]));
  const kcOf = (live: ReturnType<typeof liveTeamGames>) => live.toProject.find((g) => g.team === "KC")!;

  it("sits rules him out, plays puts a ruled-out player back for sure, a role gives him the teammate's tier; each says what it touched", () => {
    const own = liveTeamGames(ctx, base);
    expect(ids(kcOf(own).players)).not.toContain("KC-WR1");
    expect(own.calls).toBeUndefined();

    const sits = liveTeamGames(ctx, { ...base, calls: calls([{ gsis: "KC-TE", play: "sits" }]) });
    expect(ids(kcOf(sits).players)).not.toContain("KC-TE");
    expect(sits.ruledOut).toContainEqual({ id: "KC-TE", team: "KC", pos: "TE", why: "your call: sits" });
    expect(sits.calls!.applied).toEqual([{ id: "KC-TE", gameId: "2026_03_LV_KC", team: "KC", pos: "TE" }]);

    const plays = liveTeamGames(ctx, { ...base, calls: calls([{ gsis: "KC-WR1", play: "plays" }]) });
    expect(ids(kcOf(plays).players)).toContain("KC-WR1");
    expect(plays.availability!.players.get("KC-WR1")!.p).toBe(1);

    // WR3 takes WR1's role (WR1 out): WR1's depth tier, the role marked on his entry; × 1.25 work on WR2.
    const role = liveTeamGames(ctx, { ...base, calls: calls([{ gsis: "KC-WR3", roleOf: { gsis: "KC-WR1", name: "KC WR1" } }, { gsis: "KC-WR2", usage: 1.25 }]) });
    const wr3 = kcOf(role).players.find((p) => p.id === "KC-WR3")!;
    expect(wr3).toMatchObject({ roleOf: "KC-WR1", tier: kcOf(own).players.find((p) => p.id === "KC-WR3")!.tier });
    expect(kcOf(role).players.find((p) => p.id === "KC-WR2")!.usage).toBeCloseTo(1.25 * (own.availability!.players.get("KC-WR2")!.usage), 6);

    // A call on a player not on a team in these games is skipped, with why.
    const away = liveTeamGames(ctx, { ...base, calls: calls([{ gsis: "NYJ-WR1", play: "plays" }]) });
    expect(away.calls).toEqual({ applied: [], skipped: [{ id: "NYJ-WR1", why: "not on a team playing in these games" }] });
  });

  it("a QB who plays by the call starts: the chart's starter sits", () => {
    const live = liveTeamGames(ctx, { ...base, calls: calls([{ gsis: "KC-QB2", play: "plays" }]) });
    expect(kcOf(live).players.filter((p) => p.pos === "QB")).toEqual([expect.objectContaining({ id: "KC-QB2", pos: "QB", tier: 1 })]);
    expect(live.ruledOut).toContainEqual({ id: "KC-QB", team: "KC", pos: "QB", why: "your call: another QB starts" });
  });

  it("keeps the model's own lines and saves each touched line with the calls beside it (a role, sits, a QB who plays)", () => {
    const live = liveTeamGames(ctx, base);
    const { ctx: c } = withLiveStarters(ctx, live.toProject);
    const fresh = () => projectWeek(c, live.toProject, { reasons: true, availability: live.availability });
    const own = fresh();

    // A role: WR3 takes the injured WR1's role.
    const roleCalls = calls([{ gsis: "KC-WR3", roleOf: { gsis: "KC-WR1", name: "KC WR1" } }]);
    const week = fresh();
    const res = addCallLines(ctx, week, liveTeamGames(ctx, { ...base, calls: roleCalls }), roleCalls, { reasons: true });
    expect(res.applied.map((a) => a.id)).toEqual(["KC-WR3"]);
    for (const p of week.players) expect(p.stats).toEqual(own.players.find((q) => q.gsis === p.gsis)!.stats);
    const wr3 = week.players.find((p) => p.gsis === "KC-WR3")!;
    expect(wr3.calls).toMatchObject({ role: { gsis: "KC-WR1", name: "KC WR1" } });
    expect(wr3.calls!.stats.rec_tgt).toBeGreaterThan(wr3.stats.rec_tgt);
    expect(wr3.calls!.fpts).toBeCloseTo(computeLeagueFpts(wr3.calls!.stats, DEFAULT_SCORING, "WR"), 1);
    expect(wr3.reasons.some((r) => r.startsWith("With your calls (takes KC WR1's role): "))).toBe(true);
    const wr2 = week.players.find((p) => p.gsis === "KC-WR2")!;
    expect(wr2.calls).toMatchObject({ teammates: ["KC-WR3"] });
    expect(wr2.calls!.stats.rec_tgt).toBeLessThan(wr2.stats.rec_tgt);
    // The other offense's lines don't move with a receiver's call.
    expect(week.players.filter((p) => p.team === "LV").every((p) => p.calls == null)).toBe(true);

    // Sits: his line with the calls is nothing; his teammates' grow.
    const sitCalls = calls([{ gsis: "KC-WR2", play: "sits" }]);
    const sat = fresh();
    addCallLines(ctx, sat, liveTeamGames(ctx, { ...base, calls: sitCalls }), sitCalls, { reasons: false });
    expect(sat.players.find((p) => p.gsis === "KC-WR2")!.calls).toEqual({ play: "sits", fpts: 0, stats: {}, pPlay: 0 });
    const te = sat.players.find((p) => p.gsis === "KC-TE")!;
    expect(te.calls!.stats.rec_tgt).toBeGreaterThan(te.stats.rec_tgt);

    // A backup QB who plays: a row of his own (no line from the model), the starter out, the other side moves too.
    const qbCalls = calls([{ gsis: "KC-QB2", play: "plays" }]);
    const qb = fresh();
    addCallLines(ctx, qb, liveTeamGames(ctx, { ...base, calls: qbCalls }), qbCalls, { reasons: true });
    const qb2 = qb.players.find((p) => p.gsis === "KC-QB2")!;
    expect(qb2).toMatchObject({ fpts: 0, stats: {}, pPlay: 0, calls: { play: "plays" } });
    expect(qb2.calls!.stats.pass_att).toBeGreaterThan(20);
    expect(qb2.reasons[0]).toMatch(/^The model doesn't have him playing this week; with your calls \(plays\): /);
    expect(qb.players.find((p) => p.gsis === "KC-QB")!.calls).toMatchObject({ fpts: 0, stats: {}, teammates: ["KC-QB2"] });
    expect(qb.players.filter((p) => p.team === "LV").some((p) => p.calls != null)).toBe(true);
  });

  it("writes the held-back line's two steps for the reasons", () => {
    expect(heldBackSteps("WR", { rec_tgt: 6.9, rush_att: 0.1 }, { rec_tgt: 6.6, rush_att: 0.1 })).toBe("targets 6.9 → 6.6");
    expect(heldBackSteps("QB", { pass_att: 35, rush_att: 4 }, { pass_att: 33.4, rush_att: 3.7 })).toBe("attempts 35.0 → 33.4, carries 4.0 → 3.7");
    expect(heldBackSteps("WR", undefined, { rec_tgt: 6 })).toBeNull();
  });
});

describe("readiness", () => {
  it("knows a week is loaded when every game has team rows and player rows", () => {
    const i = inputs();
    expect([1, 2, 3].map((w) => weekFullyLoaded(i, w))).toEqual([true, true, false]);
    expect(weekFullyLoaded({ ...i, rows: i.rows.filter((r) => !(r.week === 2 && r.team === "LV")) }, 2)).toBe(false);
  });

  it("reads the share of PFF games read before a week (last season and earlier weeks)", () => {
    const pff = [
      { season: 2025, week: 18, fetched_at: "x" }, { season: 2026, week: 1, fetched_at: "x" }, { season: 2026, week: 2, fetched_at: null },
      { season: 2026, week: 3, fetched_at: null },
    ];
    expect(pffReadShare(pff, S, 2)).toBe(1);
    expect(pffReadShare(pff, S, 3)).toBeCloseTo(2 / 3);
    expect(pffReadShare([], S, 3)).toBeNull();
  });
});

describe("roundStats", () => {
  it("keeps three decimals and drops zeros", () => {
    expect(roundStats({ rec: 4.12345, rec_td: 0.0001, rush_yd: 0, bad: NaN })).toEqual({ rec: 4.123 });
  });
});

// Stage 14: every game still ahead, from what's known now.
describe("projectRestOfSeason", () => {
  const later = [
    game({ game_id: "2026_04_KC_LV", week: 4, home_team: "LV", away_team: "KC", kickoff_at: "2026-10-04T17:00:00Z" }),
    game({ game_id: "2026_05_LV_KC", week: 5, home_team: "KC", away_team: "LV", kickoff_at: "2026-10-11T17:00:00Z" }),
  ];
  const season = () => {
    const base = charts();
    const more = [4, 5].flatMap((week) => base.filter((c) => c.week === 3).map((c) => ({ ...c, week })));
    return prepareModel(TEAM_MODEL, PLAYER_MODEL, inputs({ games: [...GAMES, ...later], charts: [...base, ...more] }));
  };
  const run = (dir = directory()) => projectRestOfSeason(season(), { week: 3, lastWeek: 18, directory: dir, report: new Map(), availability: AVAILABILITY_MODEL });

  it("projects each later week with its opponent, a chance to play and the matchup", () => {
    const { rows, info } = run();
    expect(info.weeks).toEqual([4, 5]);
    const wr = rows.find((r) => r.gsis === "KC-WR1")!;
    expect(wr.weeks.map((w) => [w.w, w.opp])).toEqual([[4, "LV"], [5, "LV"]]);
    // A healthy starter: the weekly miss rate, growing with the weeks ahead.
    expect(wr.weeks[0].p).toBeGreaterThan(0.85);
    expect(wr.weeks[0].p).toBeLessThan(0.99);
    expect(wr.weeks[1].p).toBeLessThan(wr.weeks[0].p);
    expect(wr.weeks[0].st.rec_tgt).toBeGreaterThan(4);
    expect(wr.weeks[0].mu).toBeGreaterThan(0.7);
    expect(wr.weeks[0].mu).toBeLessThan(1.4);
    // The season so far: two games' worth of his line.
    expect(wr.played).toEqual({ g: 2, st: { rec_tgt: 18, rec: 12, rec_yd: 160, rec_td: 2 } });
  });

  it("lifts his teammates' lines for the chance a player on injured reserve stays out", () => {
    const healthy = run().rows;
    const hurt = run(directory({ "s-KC-WR1": { injury_status: "IR" } })).rows;
    const wr1 = hurt.find((r) => r.gsis === "KC-WR1")!;
    const wr1Healthy = healthy.find((r) => r.gsis === "KC-WR1")!;
    // His chance of being back grows by the week, and stays under a healthy player's.
    expect(wr1.weeks[0].p).toBeGreaterThanOrEqual(ROS_MIN_PLAY);
    expect(wr1.weeks[0].p).toBeLessThan(wr1Healthy.weeks[0].p);
    expect(wr1.weeks[1].p).toBeGreaterThan(wr1.weeks[0].p);
    const tgt = (list: typeof hurt, id: string) => list.find((r) => r.gsis === id)!.weeks[0].st.rec_tgt;
    expect(tgt(hurt, "KC-WR2")).toBeGreaterThan(tgt(healthy, "KC-WR2"));
  });

  it("keeps the week whose games are next from the weekly save's rows", () => {
    const ctx = season();
    const live = liveTeamGames(ctx, { week: 3, games: WEEK3, directory: directory(), report: new Map(), availability: AVAILABILITY_MODEL });
    const current = projectWeek(ctx, live.toProject, { reasons: false, availability: live.availability }).players;
    const { rows } = projectRestOfSeason(ctx, { week: 3, lastWeek: 18, directory: directory(), report: new Map(), availability: AVAILABILITY_MODEL, current, matchups: false });
    const qb = rows.find((r) => r.gsis === "KC-QB")!;
    expect(qb.weeks.map((w) => w.w)).toEqual([3, 4, 5]);
    expect(qb.weeks[0].p).toBe(current.find((p) => p.gsis === "KC-QB")!.pPlay);
    expect(qb.weeks[1].mu).toBeUndefined();
  });

  it("lowers a QB's later chances by his chance of losing the job, by how strong his line is", () => {
    const ctx = season();
    const base = { week: 3, lastWeek: 18, directory: directory(), report: new Map(), availability: AVAILABILITY_MODEL, matchups: false };
    const plain = projectRestOfSeason(ctx, base);
    const chance = (res: typeof plain, id: string, w: number) => res.rows.find((r) => r.gsis === id)!.weeks.find((x) => x.w === w)!.p;
    // Every QB here is under the edge: 10% a week.
    const weak = projectRestOfSeason(ctx, { ...base, qbJob: { edges: [99], hazard: [0.1, 0] } });
    expect(chance(weak, "KC-QB", 4)).toBeCloseTo(0.9 * chance(plain, "KC-QB", 4), 2);
    expect(chance(weak, "KC-QB", 5)).toBeCloseTo(0.81 * chance(plain, "KC-QB", 5), 2);
    // Past the edge the last rate applies (none here); the other positions never move.
    const strong = projectRestOfSeason(ctx, { ...base, qbJob: { edges: [1], hazard: [0.1, 0] } });
    expect(chance(strong, "KC-QB", 5)).toBe(chance(plain, "KC-QB", 5));
    expect(chance(weak, "KC-WR1", 5)).toBe(chance(plain, "KC-WR1", 5));
  });

  it("scales the later lines by position and weeks ahead when given a scale", () => {
    const ctx = season();
    const plain = projectRestOfSeason(ctx, { week: 3, lastWeek: 18, directory: directory(), report: new Map(), availability: AVAILABILITY_MODEL, matchups: false });
    const scaled = projectRestOfSeason(ctx, {
      week: 3, lastWeek: 18, directory: directory(), report: new Map(), availability: AVAILABILITY_MODEL, matchups: false,
      scale: { QB: [1, 1, 1, 1], RB: [1, 1, 1, 1], WR: [0.9, 0.5, 1, 1], TE: [1, 1, 1, 1] },
    });
    const yd = (res: typeof plain, w: number) => res.rows.find((r) => r.gsis === "KC-WR1")!.weeks.find((x) => x.w === w)!.st.rec_yd;
    expect(yd(scaled, 4)).toBeCloseTo(0.9 * yd(plain, 4), 1);
    expect(yd(scaled, 5)).toBeCloseTo(0.5 * yd(plain, 5), 1);
  });
});

describe("aheadChance", () => {
  const healthy = { pos: "WR" as const, pNow: 0.98, healthy: true, injury: null, missed: 0, age: 26, tag: null };
  it("reads a healthy player's weekly miss rate, never above his chance this week", () => {
    const one = aheadChance(AVAILABILITY_MODEL, healthy, 1), five = aheadChance(AVAILABILITY_MODEL, healthy, 5);
    // One week ahead: halfway between the miss rates one and two games on (this week's report is already known).
    const curve = AVAILABILITY_MODEL.missAhead.WR, lift = AVAILABILITY_MODEL.ageLift.WR[1];
    expect(one).toBeCloseTo(1 - ((curve[0] + curve[1]) / 2) * lift, 5);
    expect(aheadChance(AVAILABILITY_MODEL, healthy, 2)).toBeCloseTo(1 - curve[2] * lift, 5);
    expect(five).toBeLessThan(one);
    expect(aheadChance(AVAILABILITY_MODEL, { ...healthy, pNow: 0.4 }, 1)).toBe(0.4);
    // Past the fitted curve the chance keeps falling.
    expect(aheadChance(AVAILABILITY_MODEL, healthy, 12)).toBeLessThan(aheadChance(AVAILABILITY_MODEL, healthy, 8));
  });

  it("gives a player who is out now his chance of being back by then", () => {
    const out = { ...healthy, pNow: 0, healthy: false, injury: "hamstring" as const, missed: 1 };
    const one = aheadChance(AVAILABILITY_MODEL, out, 1), four = aheadChance(AVAILABILITY_MODEL, out, 4);
    expect(one).toBeGreaterThan(0.2);
    expect(one).toBeLessThan(0.6);
    expect(four).toBeGreaterThan(one);
    expect(four).toBeLessThan(aheadChance(AVAILABILITY_MODEL, healthy, 4));
    expect(LAST_WEEK_PLAY).toBeLessThan(1);
  });
});
