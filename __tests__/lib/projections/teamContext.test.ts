// Tests for the team layer's context (prediction model stage 8): the play-caller table, the starting QB's profile,
// the caller's tendencies across teams, newness, the features, and the shipped history.

import { describe, it, expect } from "vitest";
import type { PlayerGameRow, TeamGameRow } from "@/lib/nflverse/ingest";
import {
  callerResolver, callerRowFromDb, mergeCallerRows, PLAY_CALLER_SEED, type PlayCallerRow,
} from "@/lib/projections/playCallers";
import {
  buildContextHistory, contextFeatureNames, contextFeatures, DEFAULT_CONTEXT, effectText, inexperiencedQbPrior, teamContexts,
  type ContextGame, type ContextParams,
} from "@/lib/projections/teamContext";
import { TEAM_TZ } from "@/lib/projections/teamLayer";

const PRIOR: ContextParams["qbPrior"] = { epa: -0.05, sack: 0.08, int: 0.03, ay: 7.5, scr: 0.05, td: 0.035 };
const PARAMS: Omit<ContextParams, "groups"> = { ...DEFAULT_CONTEXT, qbPrior: PRIOR };
const LEAGUE = () => ({ proe: 0, pace: 30, epa: 0.05 });

const qbGame = (gsis: string, season: number, week: number, team: string, db: number, epaPer: number): PlayerGameRow => ({
  season, week, gsis_id: gsis, game_id: `${season}_${week}_${team}`, team, opponent: "OPP", position: "QB", name: gsis, sleeper_id: null,
  offense_snaps: 60, offense_pct: 1, st_snaps: 0,
  stats: { pass_att: db - 2, pass_sack: 2, pass_int: 1, pass_td: 2 }, usage: { passing_epa: epaPer * db, passing_air_yards: (db - 2) * 8 },
});

const teamRow = (gameId: string, team: string, season: number, week: number, proe: number): TeamGameRow => ({
  game_id: gameId, team, season, week, opponent: "OPP", is_home: true, points_for: 20, points_against: 20, box: {},
  pbp: { neutral_pass: 20 + proe * 30, neutral_xpass_sum: 20, neutral_xpass_n: 30, neutral_gap_s: 900, neutral_gaps: 30, epa_pass: 2, pass_plays: 35 },
});

const cg = (gameId: string, season: number, week: number, team: string, qb: string | null, headCoach: string | null, row: TeamGameRow | null): ContextGame =>
  ({ gameId, season, week, team, opponent: "OPP", qb, headCoach, row });

describe("the play-caller table", () => {
  it("seeds valid teams and weeks, one row per season / team / week", () => {
    const keys = new Set<string>();
    for (const r of PLAY_CALLER_SEED) {
      expect(TEAM_TZ[r.team], r.team).toBeDefined();
      expect(r.fromWeek).toBeGreaterThanOrEqual(1);
      expect(r.fromWeek).toBeLessThanOrEqual(18);
      const k = `${r.season}|${r.team}|${r.fromWeek}`;
      expect(keys.has(k), k).toBe(false);
      keys.add(k);
    }
  });

  it("resolves a game's caller: the latest row from its week on, else the head coach; '?' is a stand-in per team-season", () => {
    const rows: PlayCallerRow[] = [
      { season: 2024, team: "CHI", fromWeek: 1, caller: "Shane Waldron", role: "OC", sure: true },
      { season: 2024, team: "CHI", fromWeek: 11, caller: "Thomas Brown", role: "OC", sure: true },
      { season: 2026, team: "TEN", fromWeek: 1, caller: "?", role: "OC", sure: false },
    ];
    const resolve = callerResolver(rows);
    expect(resolve(2024, 10, "CHI", "Matt Eberflus")?.name).toBe("Shane Waldron");
    expect(resolve(2024, 11, "CHI", "Matt Eberflus")?.name).toBe("Thomas Brown");
    expect(resolve(2024, 3, "KC", "Andy Reid")).toMatchObject({ name: "Andy Reid", role: "HC", from: "head coach" });
    expect(resolve(2026, 5, "TEN", "Robert Saleh")).toMatchObject({ name: "TEN OC 2026", sure: false });
    expect(resolve(2024, 3, "KC", null)).toBeNull();
  });

  it("puts the user's saved rows over the built-in ones, and reads them back from the table", () => {
    const saved = callerRowFromDb({ season: 2026, team: "TEN", from_week: 1, caller: "Someone", role: "OC", mentor: null, note: null, updated_at: null });
    const merged = mergeCallerRows(PLAY_CALLER_SEED, [saved]);
    expect(merged.find((r) => r.season === 2026 && r.team === "TEN")).toMatchObject({ caller: "Someone", sure: true });
    expect(merged).toHaveLength(PLAY_CALLER_SEED.length);
    expect(callerRowFromDb({ ...{ season: 1, team: "X", from_week: 1, caller: "c", mentor: null, note: null, updated_at: null }, role: "weird" }).role).toBe("OC");
  });
});

describe("the starting QB's profile", () => {
  // The starter has 3 seasons of games; the backup two games.
  const rows: PlayerGameRow[] = [];
  for (const season of [2023, 2024, 2025]) for (let w = 1; w <= 17; w++) rows.push(qbGame("STARTER", season, w, "KC", 38, 0.2));
  rows.push(qbGame("BACKUP", 2025, 5, "KC", 20, -0.4), qbGame("BACKUP", 2025, 6, "KC", 20, -0.4));
  const games = [cg("g1", 2026, 1, "KC", "STARTER", null, null), cg("g2", 2026, 2, "KC", "BACKUP", null, null), cg("g3", 2026, 3, "KC", "NOBODY", null, null)];
  const ctx = teamContexts({ games, playerRows: rows, history: null, caller: () => null, weather: () => null, leagueOf: LEAGUE, params: PARAMS }, PRIOR);

  it("a long-time starter reads close to his own numbers; a backup with two games mostly the prior; a stranger the prior", () => {
    expect(ctx.get("g1|KC")!.qb!.epa).toBeGreaterThan(0.16); // 1,120 weighted dropbacks of +0.2 against 150 of the prior
    const b = ctx.get("g2|KC")!.qb!;
    expect(b.epa).toBeLessThan(0);
    expect(b.epa).toBeGreaterThan(-0.2); // 40 dropbacks of −0.4 against 150 of the prior's −0.05
    expect(ctx.get("g3|KC")!.qb!.epa).toBeCloseTo(PRIOR.epa, 10);
    expect(ctx.get("g1|KC")!.qb!.exp).toBeGreaterThan(ctx.get("g2|KC")!.qb!.exp);
  });

  it("older seasons count less (carry per season back), this season's earlier games in full", () => {
    const early = [qbGame("Q", 2024, 1, "KC", 40, 0.4), qbGame("Q", 2026, 1, "KC", 40, -0.2)];
    const c = teamContexts({
      games: [cg("x", 2026, 2, "KC", "Q", null, null)], playerRows: early, history: null, caller: () => null, weather: () => null, leagueOf: LEAGUE,
      params: { ...PARAMS, qbK: 0 },
    }, PRIOR).get("x|KC")!.qb!;
    const w = PARAMS.carry ** 2;
    expect(c.epa).toBeCloseTo((w * 40 * 0.4 + 40 * -0.2) / (w * 40 + 40), 10);
  });

  it("reads seasons the rows don't hold from the shipped history, the same as from the rows", () => {
    const fromRows = ctx.get("g1|KC")!.qb!;
    const history = buildContextHistory(rows, [], () => null, [2023, 2024, 2025]);
    const viaHistory = teamContexts({ games, playerRows: [], history, caller: () => null, weather: () => null, leagueOf: LEAGUE, params: PARAMS }, PRIOR);
    expect(viaHistory.get("g1|KC")!.qb!.epa).toBeCloseTo(fromRows.epa, 2);
  });

  it("takes the inexperienced-QB prior from QBs' early dropbacks only", () => {
    const p = inexperiencedQbPrior(rows, 100);
    // The starter's first 3 games (114 dropbacks: the third crosses 100) and both backup games.
    expect(p.epa).toBeLessThan(0.2);
    expect(p.epa).toBeGreaterThan(-0.4);
  });
});

describe("the play-caller's tendencies", () => {
  // Caller A called KC's plays in 2025 (pass-happy), then moves to LV in 2026; KC's new caller B has never called.
  const kcRows = [1, 2, 3].map((w) => teamRow(`k${w}`, "KC", 2025, w, 0.1));
  const lvRows = [1, 2, 3].map((w) => teamRow(`l${w}`, "LV", 2025, w, -0.1));
  const games: ContextGame[] = [
    ...kcRows.map((r) => cg(r.game_id, 2025, r.week, "KC", null, "HC-KC", r)),
    ...lvRows.map((r) => cg(r.game_id, 2025, r.week, "LV", null, "HC-LV", r)),
    cg("n1", 2026, 1, "KC", null, "HC-KC", null), cg("n2", 2026, 1, "LV", null, "HC-LV2", null),
  ];
  const callers = callerResolver([
    { season: 2025, team: "KC", fromWeek: 1, caller: "A", role: "OC", sure: true },
    { season: 2026, team: "LV", fromWeek: 1, caller: "A", role: "OC", sure: true },
    { season: 2026, team: "KC", fromWeek: 1, caller: "B", role: "OC", sure: true, mentor: "A" },
  ]);
  const ctx = teamContexts({ games, playerRows: [], history: null, caller: callers, weather: () => null, leagueOf: LEAGUE, params: { ...PARAMS, callerK: 0 } }, PRIOR);

  it("follows a caller to his new team, new to it (newness 1), with his old tendencies", () => {
    const lv = ctx.get("n2|LV")!;
    expect(lv.callerName).toBe("A");
    expect(lv.caller!.proe).toBeCloseTo(0.1, 6);
    expect(lv.callerNew).toBe(1);
    expect(lv.hcNew).toBe(1); // a new head coach too
  });

  it("gives a first-time caller his mentor's tendencies; a caller and head coach who stayed are no longer new", () => {
    expect(ctx.get("n1|KC")!.caller!.proe).toBeCloseTo(0.1, 6);
    expect(ctx.get("n1|KC")!.hcNew).toBeCloseTo(0.5 ** (3 / DEFAULT_CONTEXT.newHalfLife), 10);
    expect(ctx.get("k3|KC")!.callerNew).toBeCloseTo(0.5 ** (2 / DEFAULT_CONTEXT.newHalfLife), 10);
  });
});

describe("contextFeatures", () => {
  it("gives each group's features in order, the QB as a gap to the offense's rating, the caller's gaps only while new", () => {
    const groups = ["weather", "qb", "caller"] as const;
    const names = contextFeatureNames(groups);
    expect(names.slice(0, 5)).toEqual(["wx_wind", "wx_wind_hi", "wx_cold", "wx_wet", "wx_snow"]);
    const own = {
      weather: { source: "forecast" as const, features: [20, 5, 10, 0.1, 0], temp_f: 30, wind_mph: 20, precip_in: 0.1, snow_in: 0, precip_prob: 50, odds: null },
      qb: { epa: -0.1, sack: 0.09, int: 0.03, ay: 9, scr: 0.02, td: 0.03, exp: 0.5 }, qbId: "B",
      caller: { proe: 0.05, pace: 28, epa: 0 }, callerName: "C", callerNew: 0.5, hcNew: 0,
    };
    const off = { epa_dropback: 0.1, sack_rate: 0.06, int_rate: 0.02, neutral_proe: 0.01, neutral_sec_snap: 30 };
    const x = contextFeatures(groups, own, undefined, off, off, PRIOR);
    expect(x).toHaveLength(names.length);
    const at = (n: string) => x[names.indexOf(n)];
    expect(at("wx_wind")).toBe(20);
    expect(at("qb_epa_gap")).toBeCloseTo(-0.2, 10);
    expect(at("qb_sack_gap")).toBeCloseTo(0.03, 10);
    expect(at("opp_qb_epa_gap")).toBe(0);
    expect(at("caller_proe_gap")).toBeCloseTo(0.5 * 0.04, 10);
    expect(at("caller_pace_gap")).toBeCloseTo(0.5 * -2, 10);
    expect(at("caller_new")).toBe(0.5);
    expect(contextFeatures(["qb"], undefined, undefined, off, off, PRIOR)).toEqual([0, 0, 0, PRIOR.ay, PRIOR.scr, 0, 0]);
  });

  it("says what a group added, only the parts worth a mention", () => {
    expect(effectText({ dropbacks: -2.4, designed_rushes: 0.3, pass_yd: -18.2, rush_yd: 2, points: -1.06 })).toBe("dropbacks −2.4, pass yards −18, points −1.1");
    expect(effectText({ pass_yd: 1 })).toBe("");
    expect(effectText(undefined)).toBe("");
  });
});
