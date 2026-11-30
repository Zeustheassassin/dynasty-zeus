// Tests for the defense layer (prediction model stage 7): each defense's tilts by alignment (real vs what the player
// layer expected of the same players), what they do to a player's rates and target split, man vs zone, and the CB
// shadow call.

import { describe, it, expect } from "vitest";
import type { PlayerGameRow } from "@/lib/nflverse/ingest";
import {
  buildDefenseGames, DEFENSE_STATS, DEFENSE_STAT_INDEX, defenseContext, defenseIndex, defenseReasons, groupMix, manEdgeOf, mixLogTilt,
  opponentLookup, playerDefenseEffect, tiltOf, tiltsBefore, tiltSums,
  type DefenseGame, type DefenseModel, type DefenseStatParams,
} from "@/lib/projections/defenseLayer";
import {
  assembleStatLines, buildObservations, featureCoef, projectPlayers, RATE_INDEX, RATES,
  type PlayerLayerModel, type SuitedUp, type TeamGameToProject, type TeamVolume,
} from "@/lib/projections/playerLayer";
import { pffRoleIndex, pffTeamKey, type PffRoleRow } from "@/lib/projections/pffRoles";
import { cornerBaseline, cornerOptions, cornerProfile, DEFAULT_CORNER_BASELINE, SHADOW_PRIOR, shadowOverride } from "@/lib/projections/shadow";

const rates = (over: Record<string, number>): number[] => RATES.map((r) => over[r.key] ?? 0);
const D = (key: string) => DEFENSE_STAT_INDEX.get(key)!;
const R = (key: string) => RATE_INDEX.get(key)!;

const pg = (over: Partial<PlayerGameRow> & Pick<PlayerGameRow, "gsis_id" | "week" | "position">): PlayerGameRow => ({
  season: 2025, game_id: `2025_${String(over.week).padStart(2, "0")}_KC`, team: "KC", opponent: "LV", name: null, sleeper_id: null,
  offense_snaps: 40, offense_pct: 0.6, st_snaps: 0, stats: {}, usage: {}, ...over,
});

const params = (over: Partial<DefenseStatParams> = {}): DefenseStatParams => ({ halfLife: 1e9, carry: 1, k: 0, beta: 1, cal: 1, mean: 1, ...over });
const allStats = (over: Partial<DefenseStatParams> = {}): DefenseModel => ({ stats: Object.fromEntries(DEFENSE_STATS.map((s) => [s.key, params(over)])) });

describe("groupMix", () => {
  it("splits a WR by his slot rate, puts TEs and RBs in their own group, and QBs in none", () => {
    expect(groupMix("WR", 0.3)).toEqual({ wide: 0.7, slot: 0.3 });
    expect(groupMix("WR", 1.4)).toEqual({ wide: 0, slot: 1 });
    expect(groupMix("TE", 0.6)).toEqual({ te: 1 });
    expect(groupMix("RB", 0)).toEqual({ rb: 1 });
    expect(groupMix("QB", 0)).toEqual({});
  });
});

describe("buildDefenseGames", () => {
  // One KC game vs LV: two WRs (one in the slot half the time per PFF), a TE, an RB, a QB.
  const rows = [
    pg({ gsis_id: "Q", week: 1, position: "QB", stats: { pass_att: 30, pass_cmp: 21, pass_int: 1, pass_sack: 2, rush_att: 3, rush_yd: 15 }, usage: { rush_scramble: 2, rush_designed: 1 } }),
    pg({ gsis_id: "A", week: 1, position: "WR", stats: { rec_tgt: 10, rec: 7, rec_yd: 90 } }),
    pg({ gsis_id: "B", week: 1, position: "WR", stats: { rec_tgt: 6, rec: 4, rec_yd: 40 } }),
    pg({ gsis_id: "T", week: 1, position: "TE", stats: { rec_tgt: 4, rec: 3, rec_yd: 30 } }),
    pg({ gsis_id: "C", week: 1, position: "RB", stats: { rush_att: 20, rush_yd: 80, rec_tgt: 2, rec: 2, rec_yd: 10 }, usage: { rush_designed: 20 } }),
  ];
  const pff = pffRoleIndex([
    { season: 2025, week: 1, team: "KC", gsis: "A", report: "offense", position: "LWR", stats: { snap_counts_pass_route: 30 } },
    { season: 2025, week: 1, team: "KC", gsis: "A", report: "receiving", position: "LWR", stats: { slot_snaps: 10, wide_snaps: 30 } },
    { season: 2025, week: 1, team: "KC", gsis: "B", report: "offense", position: "SLWR", stats: { snap_counts_pass_route: 30 } },
    { season: 2025, week: 1, team: "LV", gsis: null, report: "coverage_scheme", position: "LCB", stats: { man_snap_counts_coverage: 12, zone_snap_counts_coverage: 18 } },
    { season: 2025, week: 1, team: "LV", gsis: null, report: "coverage_scheme", position: "FS", stats: { man_snap_counts_coverage: 8, zone_snap_counts_coverage: 22 } },
  ]);
  const obs = buildObservations({ rows, charts: [], games: [], pff });
  // Everyone's estimates: an even target split among the 4 catchers, his own real per-touch rates × 0.9.
  const est = (o: { gsis: string }) => rates({
    tgt: o.gsis === "Q" ? 0 : 0.25, carry: o.gsis === "C" ? 0.8 : o.gsis === "Q" ? 0.2 : 0, ypt: 6, catch: 0.5, ypc: 4,
    att_db: 0.9, sack_db: 0.05, scr_db: 0.05, cmp: 0.6, int: 0.02, slot: o.gsis === "B" ? 1 : 0,
  });
  const opp = (_g: string, team: string) => (team === "KC" ? "LV" : "KC");
  const [g] = buildDefenseGames(obs, est, opp, {}, () => true, pff.coverage);

  it("credits the defense with each group's real counts next to what was expected of the same players", () => {
    expect(g.defense).toBe("LV");
    expect(g.offense).toBe("KC");
    // A: 10 targets, 3/4 outside (PFF: 30 wide of 40 aligned), B all slot (his spot, not targeted… targeted here, no receiving row → spot).
    expect(g.real[D("tgt_wide")]).toBeCloseTo(7.5, 10);
    expect(g.real[D("tgt_slot")]).toBeCloseTo(2.5 + 6, 10);
    // Expected: the team's 22 real targets × each one's even share × his mix.
    expect(g.expected[D("tgt_wide")]).toBeCloseTo(22 * 0.25 * 0.75, 10);
    expect(g.expected[D("tgt_te")]).toBeCloseTo(22 * 0.25, 10);
    // Yards per target: his real targets × his estimate.
    expect(g.real[D("ypt_te")]).toBe(30);
    expect(g.expected[D("ypt_te")]).toBeCloseTo(4 * 6, 10);
    // Designed runs: the RB's 20 of 21, expected 21 × 0.8.
    expect(g.real[D("carry_rb")]).toBe(20);
    expect(g.expected[D("carry_rb")]).toBeCloseTo(21 * 0.8, 10);
    // The QB: dropbacks 34 × the scramble share of his split, completions 30 × 0.6.
    expect(g.real[D("scr")]).toBe(2);
    expect(g.expected[D("scr")]).toBeCloseTo(34 * 0.05, 10);
    expect(g.expected[D("cmp")]).toBeCloseTo(18, 10);
  });

  it("reads the defense's man share from PFF's coverage_scheme, summed over its defenders", () => {
    expect(pff.coverage.get(pffTeamKey(2025, 1, "LV"))).toEqual({ man: 20, zone: 40 });
    expect(g.real[D("man")]).toBe(20);
    expect(g.expected[D("man")]).toBe(60);
  });
});

describe("tilts", () => {
  const game = (week: number, season: number, real: number, expected: number): DefenseGame => {
    const r = new Float64Array(DEFENSE_STATS.length), e = new Float64Array(DEFENSE_STATS.length);
    r[0] = real;
    e[0] = expected;
    return { gameId: `${season}_${week}`, season, week, order: season * 100 + week, offense: "KC", defense: "LV", real: r, expected: e };
  };
  const index = defenseIndex([game(1, 2025, 12, 10), game(2, 2025, 8, 10), game(17, 2024, 20, 10), game(10, 2023, 99, 1)]);

  it("is 1 with no games and pulls toward 1 by k games of the league's average, the league's bias divided out", () => {
    expect(tiltOf(0, 0, { k: 4, cal: 1, mean: 10 })).toBe(1);
    expect(tiltOf(12, 10, { k: 0, cal: 1, mean: 10 })).toBeCloseTo(1.2, 12);
    expect(tiltOf(12, 10, { k: 2, cal: 1, mean: 10 })).toBeCloseTo(32 / 30, 12);
    // The player layer expected 10% too few across the league (cal 1.1): 11 real on 10 expected is no tilt.
    expect(tiltOf(11, 10, { k: 0, cal: 1.1, mean: 11 })).toBeCloseTo(1, 12);
  });

  it("reads only the defense's earlier games, this season and last, newest first with last season × carry", () => {
    const s = tiltSums(index.get("LV"), 2025, 2025_03, 0, { halfLife: 1, carry: 0.5 });
    // Week 2 (weight 1), week 1 (0.5), 2024 week 17 (0.25 × 0.5); 2023 is too old.
    expect(s.real).toBeCloseTo(8 + 6 + 20 * 0.125, 12);
    expect(s.expected).toBeCloseTo(10 + 5 + 10 * 0.125, 12);
    expect(tiltSums(index.get("LV"), 2025, 2025_02, 0, { halfLife: Infinity, carry: 1 }).real).toBe(12 + 20);
    const t = tiltsBefore({ stats: { [DEFENSE_STATS[0].key]: params({ halfLife: Infinity, carry: 1 }) } }, index, "LV", 2025, 2025_03);
    expect(t.tilt[0]).toBeCloseTo(40 / 30, 12);
    expect(t.tilt[1]).toBe(1); // no weights for the stat: no tilt
  });
});

describe("what a defense does to a player", () => {
  const model = allStats({ beta: 0.5 });
  const tilts = new Float64Array(DEFENSE_STATS.length).fill(1);
  tilts[D("tgt_slot")] = 1.2;
  tilts[D("ypt_slot")] = 1.1;
  tilts[D("ypt_wide")] = 0.9;
  tilts[D("int")] = 1.3;
  tilts[D("carry_qb")] = 1.5;

  it("moves a WR's yards per target by his wide / slot mix and gives him def_tgt = Σ mix × β × log tilt", () => {
    const e = playerDefenseEffect(model, tilts, "WR", rates({ ypt: 8, catch: 0.6, slot: 0.5 }));
    const m = Math.exp(0.5 * (0.5 * Math.log(0.9) + 0.5 * Math.log(1.1)));
    expect(e.rates[R("ypt")]).toBeCloseTo(8 * m, 10);
    expect(e.mult.ypt).toBeCloseTo(m, 10);
    expect(e.defTgt).toBeCloseTo(0.5 * 0.5 * Math.log(1.2), 10);
    expect(e.mult.catch).toBeUndefined();
  });

  it("moves a QB's INTs and designed runs by tilt^β; none of it for a stat without weights", () => {
    const e = playerDefenseEffect(model, tilts, "QB", rates({ int: 0.02, carry: 0.1, cmp: 0.65 }));
    expect(e.rates[R("int")]).toBeCloseTo(0.02 * Math.sqrt(1.3), 12);
    expect(e.rates[R("carry")]).toBeCloseTo(0.1 * Math.sqrt(1.5), 12);
    expect(e.defTgt).toBe(0);
    const { int: _drop, ...rest } = model.stats;
    expect(playerDefenseEffect({ stats: rest }, tilts, "QB", rates({ int: 0.02 })).rates[R("int")]).toBe(0.02);
  });

  it("reads man vs zone: β × log man tilt × log of his man ÷ zone targets per route", () => {
    const t = Float64Array.from(tilts);
    t[D("man")] = 1.25;
    const r = rates({ man_tprr: 0.3, zone_tprr: 0.2 });
    expect(manEdgeOf(model, t, r)).toBeCloseTo(0.5 * Math.log(1.25) * Math.log(1.5), 12);
    expect(manEdgeOf(model, t, rates({ man_tprr: 0.3 }))).toBe(0); // no zone estimate
    expect(playerDefenseEffect(model, t, "WR", r).manEdge).toBeCloseTo(0.5 * Math.log(1.25) * Math.log(1.5), 12);
  });

  it("mixes a family's log tilts by group, with or without β", () => {
    expect(mixLogTilt(model, tilts, "ypt", { wide: 1 }, false)).toBeCloseTo(Math.log(0.9), 12);
    expect(mixLogTilt(model, tilts, "ypt", { wide: 1 }, true)).toBeCloseTo(0.5 * Math.log(0.9), 12);
  });
});

describe("the target split reads def_tgt and man_edge", () => {
  const VOLUME: TeamVolume = { dropbacks: 40, designed_rushes: 25, pass_yd: 250, rush_yd: 110, pass_td: 2, rush_td: 1 };
  const MODEL: Pick<PlayerLayerModel, "tdMix" | "league" | "shape" | "shareFit"> = {
    tdMix: { rec: {}, rush: {} }, league: { tgtPerAtt: 1, pass2pt: 0, rec2pt: 0, rush2pt: 0, tdPerTeamGame: 2.4, fumPerLost: 2, kneels: 0 }, shape: {},
    shareFit: { tgt: { features: ["log_tgt", "WR:def_tgt", "WR:man_edge"], coef: [1, 1, 2] } },
  };
  const QB: SuitedUp = { id: "Q", pos: "QB", rates: rates({ db: 1, att_db: 1 }) };
  const A: SuitedUp = { id: "A", pos: "WR", rates: rates({ tgt: 0.5, catch: 0.6, ypt: 8 }) };
  const B: SuitedUp = { id: "B", pos: "WR", rates: rates({ tgt: 0.5, catch: 0.6, ypt: 8 }) };

  it("shifts targets toward the receiver the defense gives up more to, and records the change", () => {
    const lines = assembleStatLines(VOLUME, [QB, A, B], MODEL, undefined, { defTgt: [0, Math.log(1.5), 0], manEdge: [0, 0, 0] });
    const a = lines.find((l) => l.id === "A")!, b = lines.find((l) => l.id === "B")!;
    expect(a.shares.tgt).toBeCloseTo(0.6, 10);
    expect(a.defTgtChange).toBeCloseTo(1.2, 10);
    expect(b.defTgtChange).toBeCloseTo(0.8, 10);
    const man = assembleStatLines(VOLUME, [QB, A, B], MODEL, undefined, { defTgt: [0, 0, 0], manEdge: [0, 0, Math.log(2) / 2] });
    expect(man.find((l) => l.id === "B")!.shares.tgt).toBeCloseTo(2 / 3, 10);
    // No defense features passed: the plain split, nothing recorded.
    const plain = assembleStatLines(VOLUME, [QB, A, B], MODEL);
    expect(plain.find((l) => l.id === "A")!.shares.tgt).toBeCloseTo(0.5, 10);
    expect(plain.find((l) => l.id === "A")!.defTgtChange).toBeUndefined();
  });

  it("finds a position's coefficient on a feature", () => {
    expect(featureCoef(MODEL.shareFit!.tgt, "WR", "def_tgt")).toBe(1);
    expect(featureCoef(MODEL.shareFit!.tgt, "TE", "def_tgt")).toBe(0);
    expect(featureCoef(undefined, "WR", "def_tgt")).toBe(0);
  });
});

describe("defenseContext + projectPlayers", () => {
  // KC plays LV in weeks 1–3; LV's defense gave slot receivers twice what was expected in weeks 1–2.
  const rows: PlayerGameRow[] = [];
  for (const w of [1, 2]) {
    rows.push(pg({ gsis_id: "Q", week: w, position: "QB", stats: { pass_att: 30 } }));
    rows.push(pg({ gsis_id: "A", week: w, position: "WR", stats: { rec_tgt: 6, rec: 4, rec_yd: 50 } }));
    rows.push(pg({ gsis_id: "B", week: w, position: "WR", stats: { rec_tgt: 6, rec: 4, rec_yd: 50 } }));
  }
  const obs = buildObservations({ rows, charts: [], games: [] });
  const flat = { halfLife: 1e9, carry: 1, moved: 1, roleChange: 1, k: 0 };
  const playerModel: PlayerLayerModel = {
    // No route weights: PFF coverage reads as unknown (not "behind"), so the regression splits the targets.
    builtAt: "", trainedOn: [], params: Object.fromEntries(RATES.filter((r) => r.key !== "route").map((r) => [r.key, flat])), priors: {}, shape: {}, refill: { tgt: 0, carry: 0 },
    shareFit: { tgt: { features: ["log_tgt", "WR:def_tgt"], coef: [1, 1] } },
    tdMix: { rec: {}, rush: {} }, league: { tgtPerAtt: 1, pass2pt: 0, rec2pt: 0, rush2pt: 0, tdPerTeamGame: 2.4, fumPerLost: 2, kneels: 0 },
  };
  const slotGame = (week: number): DefenseGame => {
    const real = new Float64Array(DEFENSE_STATS.length), expected = new Float64Array(DEFENSE_STATS.length);
    real[D("tgt_slot")] = 10;
    expected[D("tgt_slot")] = 5;
    return { gameId: `g${week}`, season: 2025, week, order: 2025_00 + week, offense: "NYJ", defense: "LV", real, expected };
  };
  const def: DefenseModel = { stats: { tgt_slot: params({ beta: 1 }) } };
  const ctx = defenseContext(def, defenseIndex([slotGame(1), slotGame(2)]), (_g, team) => (team === "KC" ? "LV" : null));
  const game = { gameId: "2025_03_KC", season: 2025, week: 3, team: "KC", players: [{ id: "Q", pos: "QB" as const, tier: 1 as const }, { id: "A", pos: "WR" as const, tier: 1 as const }, { id: "B", pos: "WR" as const, tier: 1 as const }] };
  // A lines up wide, B in the slot (their slot-rate estimates).
  const withSlot = (id: string, r: readonly number[]) => { const out = [...r]; if (id === "B") out[R("slot")] = 1; return out; };
  const hook = (g: TeamGameToProject, suited: readonly SuitedUp[]) => ctx.hook(g, suited.map((p) => ({ ...p, rates: withSlot(p.id, p.rates) })));
  const volume = () => ({ dropbacks: 30, designed_rushes: 20, pass_yd: 200, rush_yd: 80, pass_td: 1, rush_td: 1 });

  it("gives the slot receiver more of the targets against a defense that gives the slot more", () => {
    expect(ctx.tiltsFor("2025_03_KC", "KC", 2025, 3)!.tilt[D("tgt_slot")]).toBeCloseTo(2, 12);
    const [_q, a, b] = projectPlayers(playerModel, obs, [game], volume, undefined, hook);
    expect(b.shares.tgt).toBeCloseTo(2 / 3, 10);
    expect(a.shares.tgt).toBeCloseTo(1 / 3, 10);
    expect(b.defense).toMatchObject({ defTgt: Math.log(2), tgtChange: expect.closeTo(4 / 3, 10) });
    const none = projectPlayers(playerModel, obs, [game], volume);
    expect(none[2].shares.tgt).toBeCloseTo(0.5, 10);
    expect(none[2].defense).toBeUndefined();
  });

  it("lets a player's override (a shadow) replace his tilts and scale his rates directly", () => {
    const shadowCtx = defenseContext(def, defenseIndex([slotGame(1), slotGame(2)]), (_g, team) => (team === "KC" ? "LV" : null), (gsis, _g, _t, base) =>
      gsis === "B" ? shadowOverride(base, { profile: { tgt: 0.5, ypt: 0.8, catch: 0.9, covSnaps: 300, targets: 40, games: 8 } }) : null);
    const adj = shadowCtx.hook(game, game.players.map((p) => ({ ...p, rates: withSlot(p.id, rates({ tgt: 0.5, tprr: 0.2, ypt: 8, catch: 0.6 })) })))!;
    expect(adj.defTgt[2]).toBe(0); // his slot tilt is out
    expect(adj.rates[2][R("tprr")]).toBeCloseTo(0.1, 12);
    expect(adj.rates[2][R("ypt")]).toBeCloseTo(6.4, 12);
    expect(adj.mult[2]).toMatchObject({ tprr: 0.5, ypt: 0.8, catch: 0.9 });
    expect(adj.coreTgt).toEqual([1, 1, 0.5]);
  });
});

describe("defenseReasons", () => {
  const model = allStats({ beta: 0.5 });
  const tilts = { defense: "LV", games: 9.4, tilt: new Float64Array(DEFENSE_STATS.length).fill(1) };
  tilts.tilt[D("tgt_slot")] = 1.12;
  tilts.tilt[D("ypt_slot")] = 1.08;
  tilts.tilt[D("int")] = 1.3;

  it("names the groups the defense tilts and what moved in his line", () => {
    const lines = defenseReasons({ model, tilts, pos: "WR", rates: rates({ slot: 0.8 }), mult: { ypt: 1.04 }, tgtChange: 1.05 });
    expect(lines[0]).toBe("Vs LV's defense (9.4 weighted games, next to what the same offenses' players get elsewhere): slot receivers targets +12%, yards per target +8%");
    expect(lines[1]).toMatch(/^That moves his line: targets \+5%, yards per target \+4%/);
    const qb = defenseReasons({ model, tilts, pos: "QB", rates: rates({}), mult: {} });
    expect(qb[0]).toMatch(/INTs \+30%/);
    expect(qb[1]).toBe("Too small to move his line much");
  });

  it("explains a shadow call and leaves the corner's groups out of the defense's line", () => {
    const lines = defenseReasons({
      model, tilts, pos: "WR", rates: rates({ slot: 0.8 }), mult: { tprr: 0.8 },
      shadow: { name: "S. Gardner", profile: { tgt: 0.8, ypt: 0.9, catch: 0.95, covSnaps: 410 } },
    });
    expect(lines.some((l) => l.startsWith("Vs LV's defense"))).toBe(false);
    expect(lines[0]).toMatch(/^Your call: S\. Gardner follows him: QBs throw at S\. Gardner −20% vs an average outside corner, −10% yards per target, −5% catch rate \(410 weighted/);
    expect(lines[1]).toBe("That moves his line: targets per route −20% (the team's yards stay the team layer's: a tilt moves them between players)");
  });
});

describe("CB shadows", () => {
  const corner = (season: number, week: number, cov: number, targets: number, rec: number, yards: number, outside = 40, slot = 2) =>
    ({ season, week, stats: { snap_counts_coverage: cov, targets, receptions: rec, yards, snap_counts_corner: outside, snap_counts_slot: slot } });

  it("averages the league's outside corners (slot corners left out)", () => {
    const base = cornerBaseline([corner(2025, 1, 30, 4, 2, 30), corner(2025, 1, 30, 6, 4, 50), corner(2025, 1, 30, 9, 9, 99, 2, 40)]);
    expect(base).toEqual({ tgtPerCov: 10 / 60, ypt: 8, catch: 0.6 });
    expect(cornerBaseline([])).toBe(DEFAULT_CORNER_BASELINE);
  });

  it("pulls a corner's numbers toward the league's and reads them as ratios", () => {
    const base = { tgtPerCov: 0.15, ypt: 8, catch: 0.6 };
    expect(cornerProfile([], 2025, 5, base)).toMatchObject({ tgt: 1, ypt: 1, catch: 1, covSnaps: 0 });
    // One earlier game: 30 coverage snaps, 2 targets, 1 catch, 5 yards. Week 5's own game doesn't count.
    const p = cornerProfile([corner(2025, 3, 30, 2, 1, 5), corner(2025, 5, 30, 10, 10, 200)], 2025, 5, base);
    expect(p.tgt).toBeCloseTo((2 + SHADOW_PRIOR.covSnaps * 0.15) / (30 + SHADOW_PRIOR.covSnaps) / 0.15, 12);
    expect(p.ypt).toBeCloseTo((5 + SHADOW_PRIOR.targets * 8) / (2 + SHADOW_PRIOR.targets) / 8, 12);
    expect(p.catch).toBeCloseTo((1 + SHADOW_PRIOR.targets * 0.6) / (2 + SHADOW_PRIOR.targets) / 0.6, 12);
    expect(p.covSnaps).toBe(30);
  });

  it("takes the receiver's outside and slot tilts out and puts the corner's ratios on his rates", () => {
    const tilt = new Float64Array(DEFENSE_STATS.length).fill(1.3);
    const o = shadowOverride({ defense: "NYJ", games: 5, tilt }, { profile: { tgt: 0.7, ypt: 0.85, catch: 0.9, covSnaps: 1, targets: 1, games: 1 } });
    for (const key of ["tgt_wide", "ypt_slot", "catch_wide"]) expect(o.tilts.tilt[D(key)]).toBe(1);
    expect(o.tilts.tilt[D("tgt_te")]).toBe(1.3);
    expect(o.direct).toEqual({ tprr: 0.7, ypt: 0.85, catch: 0.9 });
    expect(o.coreTgt).toBe(0.7);
  });

  it("lists a defense's corners, this season's first by coverage snaps", () => {
    const row = (id: number, season: number, week: number, cov: number, position = "LCB") =>
      ({ pff_player_id: id, name: `C${id}`, position, season, week, cov, corner: 30, slot: 5 });
    const list = cornerOptions([row(1, 2026, 1, 30), row(1, 2026, 2, 32), row(2, 2026, 2, 40), row(3, 2025, 17, 35), row(4, 2026, 1, 20, "MLB")], 2026);
    // A linebacker with 35 corner + slot snaps counts; last season's corner comes after this season's.
    expect(list.map((c) => [c.pffId, c.season, c.games, c.coverage])).toEqual([[1, 2026, 2, 62], [2, 2026, 1, 40], [4, 2026, 1, 20], [3, 2025, 1, 35]]);
    expect(list[0].outsideShare).toBeCloseTo(60 / 70, 12);
  });
});

describe("opponentLookup", () => {
  it("finds the other team of a game", () => {
    const opp = opponentLookup([{ game_id: "g", home_team: "KC", away_team: "LV" }]);
    expect([opp("g", "KC"), opp("g", "LV"), opp("g", "DEN"), opp("x", "KC")]).toEqual(["LV", "KC", null, null]);
  });
});

describe("PFF scheme rows", () => {
  it("reads a targeted receiver's man / zone routes and targets", () => {
    const rows: PffRoleRow[] = [
      { season: 2025, week: 1, team: "KC", gsis: "A", report: "offense", position: "LWR", stats: { snap_counts_pass_route: 30 } },
      { season: 2025, week: 1, team: "KC", gsis: "A", report: "receiving_scheme", position: "LWR", stats: { man_routes: 10, man_targets: 3, zone_routes: 20, zone_targets: 4 } },
    ];
    const idx = pffRoleIndex(rows);
    expect(idx.players.get("2025|1|A")!.scheme).toEqual({ manRoutes: 10, manTargets: 3, zoneRoutes: 20, zoneTargets: 4 });
    const obs = buildObservations({ rows: [pg({ gsis_id: "A", week: 1, game_id: "2025_01_KC", position: "WR", stats: { rec_tgt: 7 } })], charts: [], games: [], pff: idx });
    const o = obs.get("A")![0];
    expect([o.num[R("man_tprr")], o.den[R("man_tprr")], o.num[R("zone_tprr")], o.den[R("zone_tprr")]]).toEqual([3, 10, 4, 20]);
  });
});
