import { describe, it, expect } from "vitest";
import type { DepthChartRow, GameRow, PlayerGameRow } from "@/lib/nflverse/ingest";
import {
  assembleStatLines, buildObservations, chartTiers, estimateRates, explainProjection, gameWeight, kneelsOf, KNEEL_YARDS, leagueConstants,
  logitShares, missingFromLastGames, missingTeammates, mixedShares, modelPosition, pffCoverage, playedTeamGames, positionRefill, priorFor, projectPlayers,
  ratePriors, teamPffCoverage,
  RATE_INDEX, RATES, refilledPlayers, refillFactors, shapedShares, shareFeature, shrink, SNAP_CAP, teamHistoryIndex, teamTotals, tierFor, tierWeighted,
  usageShares, vacatedSnaps, windowBefore, windowSums,
  type PlayerLayerModel, type RateParams, type ShareContext, type SuitedUp, type TeamVolume,
} from "@/lib/projections/playerLayer";
import { pffRoleIndex, type PffRoleRow } from "@/lib/projections/pffRoles";
import { RATE_INDEX as ROLE_INDEX, RATES as ALL_RATES, ROLE_RATES, withRole } from "@/lib/projections/playerLayer";

const pg = (over: Partial<PlayerGameRow> & Pick<PlayerGameRow, "gsis_id" | "week" | "position">): PlayerGameRow => ({
  season: 2025, game_id: `2025_${String(over.week).padStart(2, "0")}_X`, team: "KC", opponent: "LV", name: null, sleeper_id: null,
  offense_snaps: 40, offense_pct: 0.6, st_snaps: 0, stats: {}, usage: {}, ...over,
});

const game = (over: Partial<GameRow> & Pick<GameRow, "game_id" | "week">): GameRow => ({
  season: 2025, kickoff_at: null, away_team: "LV", home_team: "KC", away_score: null, home_score: null, neutral_site: false,
  away_rest: 7, home_rest: 7, spread_line: null, total_line: null, away_moneyline: null, home_moneyline: null, div_game: false,
  roof: null, surface: null, temp: null, wind: null, away_qb_gsis: null, home_qb_gsis: null, away_qb_name: null, home_qb_name: null,
  away_coach: null, home_coach: null, referee: null, stadium_id: null, stadium: null, pff_game_id: null, espn_game_id: null, pfr_game_id: null,
  ...over,
});

const entry = (gsis: string, pos: string, rank: number, slot: number | null = null) => ({ name: gsis, gsis, espn: null, group: "Offense", pos, slot, rank });

describe("modelPosition", () => {
  it("folds FB / HB into RB and drops non-skill spots", () => {
    expect(["QB", "RB", "FB", "HB", "WR", "TE", "OL", null].map(modelPosition)).toEqual(["QB", "RB", "RB", "RB", "WR", "TE", null, null]);
  });
});

describe("chartTiers", () => {
  it("reads the older weekly files (several WRs at rank 1) and ESPN's ranked charts the same way", () => {
    // Older file: three WR spots at rank 1, two at rank 2.
    const legacy = chartTiers([
      entry("W1", "WR", 1), entry("W2", "WR", 1), entry("W3", "WR", 1), entry("W4", "WR", 2), entry("W5", "WR", 2), entry("W6", "WR", 3),
      entry("T1", "TE", 1), entry("T2", "TE", 1), entry("R1", "HB", 1), entry("R2", "RB", 2), entry("F1", "FB", 1),
    ]);
    expect(["W1", "W2", "W3", "W4", "W5", "W6"].map((g) => legacy.get(g)!.tier)).toEqual([1, 1, 1, 2, 2, 3]);
    expect([legacy.get("T1")!.tier, legacy.get("T2")!.tier]).toEqual([1, 2]);
    expect([legacy.get("R1")!.tier, legacy.get("R2")!.tier, legacy.get("F1")!.tier]).toEqual([1, 2, 3]);
    // ESPN: the position ranked 1…n over its spots (LWR / RWR / SWR).
    const espn = chartTiers([entry("A", "LWR", 1, 1), entry("B", "RWR", 2, 2), entry("C", "SWR", 3, 8), entry("D", "LWR", 4, 1)]);
    expect(["A", "B", "C", "D"].map((g) => espn.get(g)!.tier)).toEqual([1, 1, 1, 2]);
  });

  it("keeps a player's best spot when he is listed twice", () => {
    const t = chartTiers([entry("A", "WR", 1), entry("B", "WR", 2), entry("C", "WR", 3), entry("D", "WR", 4), entry("A", "WR", 5)]);
    expect(t.get("A")!.order).toBe(1);
    expect(t.get("D")!.tier).toBe(2);
  });
});

describe("tierFor", () => {
  const tiers = chartTiers([entry("Q1", "QB", 1), entry("Q2", "QB", 2), entry("W1", "WR", 1)]);
  const starters = new Map([["g1|KC", "Q2"]]);
  it("makes this game's starting QB tier 1 whatever the chart says", () => {
    expect(tierFor("Q2", "QB", "QB", "g1", "KC", tiers, starters)).toBe(1);
    expect(tierFor("Q1", "QB", "QB", "g1", "KC", tiers, starters)).toBe(2);
    // No starter on file: the chart decides.
    expect(tierFor("Q1", "QB", "QB", "g9", "KC", tiers, starters)).toBe(1);
  });
  it("gives 0 off the chart and 3 to a fullback", () => {
    expect(tierFor("W9", "WR", "WR", "g1", "KC", tiers, starters)).toBe(0);
    expect(tierFor("W1", "RB", "FB", "g1", "KC", tiers, starters)).toBe(3);
  });
});

describe("observations", () => {
  const rows = [
    pg({ gsis_id: "Q", week: 1, position: "QB", stats: { pass_att: 30, pass_sack: 2, rush_att: 5, rush_yd: 20 }, usage: { rush_scramble: 2, rush_designed: 1 } }),
    pg({ gsis_id: "A", week: 1, position: "WR", stats: { rec_tgt: 9, rec: 6, rec_yd: 80 }, usage: { tgt_rz: 2 } }),
    pg({ gsis_id: "B", week: 1, position: "WR", stats: { rec_tgt: 3, rec: 2, rec_yd: 20 } }),
    pg({ gsis_id: "C", week: 1, position: "RB", stats: { rush_att: 20, rush_yd: 90 }, usage: { rush_designed: 20 } }),
    pg({ gsis_id: "D", week: 1, position: "TE", offense_snaps: 0, stats: {} }), // didn't play
  ];
  const obs = buildObservations({ rows, charts: [], games: [] });

  it("sums the team's totals over its players", () => {
    expect(teamTotals(rows).get("2025_01_X|KC")).toMatchObject({ tgt: 12, tgt_rz: 2, designed: 21, qb_db: 34 });
  });

  it("keeps only played games, with shares against the team's totals", () => {
    expect(obs.has("D")).toBe(false);
    const a = obs.get("A")![0];
    const t = RATE_INDEX.get("tgt")!;
    expect([a.num[t], a.den[t]]).toEqual([9, 12]);
    // A QB isn't in the target share; a WR isn't in the dropback share.
    expect(obs.get("Q")![0].den[t]).toBe(0);
    expect(a.den[RATE_INDEX.get("db")!]).toBe(0);
  });

  it("leaves kneel-downs out of yards per carry (adding back a yard each)", () => {
    const q = rows[0];
    expect(kneelsOf(q)).toBe(2); // 5 carries − 1 designed − 2 scrambles
    const o = obs.get("Q")![0];
    const ypc = RATE_INDEX.get("ypc")!;
    expect([o.num[ypc], o.den[ypc]]).toEqual([20 + 2 * KNEEL_YARDS, 3]);
  });
});

describe("the estimate", () => {
  const mk = (week: number, season: number, team: string, tgt: number) =>
    pg({ gsis_id: "A", week, season, game_id: `${season}_${week}_${team}`, team, position: "WR", stats: { rec_tgt: tgt } });
  const teammates = (week: number, season: number, team: string) =>
    pg({ gsis_id: `T${season}${week}`, week, season, game_id: `${season}_${week}_${team}`, team, position: "WR", stats: { rec_tgt: 10 } });
  const rows = [
    mk(1, 2023, "KC", 10), teammates(1, 2023, "KC"), // two seasons back: never read
    mk(1, 2024, "KC", 10), teammates(1, 2024, "KC"),
    mk(1, 2025, "BUF", 5), teammates(1, 2025, "BUF"),
    mk(2, 2025, "BUF", 15), teammates(2, 2025, "BUF"),
  ];
  const obs = buildObservations({ rows, charts: [], games: [] });
  const list = obs.get("A")!;
  const target = { season: 2025, order: 2025_03, team: "BUF", tier: 0 as const };

  it("reads this season and last, newest first, flagging last season and the other team", () => {
    const w = windowBefore(list, target);
    expect(w.map((x) => [x.obs.season, x.ago, x.lastSeason, x.moved])).toEqual([
      [2025, 0, false, false], [2025, 1, false, false], [2024, 2, true, true],
    ]);
    // Nothing at or after the target game.
    expect(windowBefore(list, { ...target, order: 2025_02 }).map((x) => x.obs.week)).toEqual([1, 1]);
  });

  it("halves a game's weight every half-life and discounts last season and another team", () => {
    const p: RateParams = { halfLife: 1, carry: 0.5, moved: 0.5, roleChange: 1, k: 0 };
    const w = windowBefore(list, target);
    expect(w.map((x) => gameWeight(x, p))).toEqual([1, 0.5, 0.25 * 0.5 * 0.5]);
    const t = RATE_INDEX.get("tgt")!;
    const s = windowSums(w, t, p);
    // Targets 15 / 25, 5 / 15, 10 / 20.
    expect(s.num).toBeCloseTo(15 + 0.5 * 5 + 0.0625 * 10, 10);
    expect(s.den).toBeCloseTo(25 + 0.5 * 15 + 0.0625 * 20, 10);
  });

  it("pulls toward the prior by k games of it", () => {
    const prior = { mean: 0.2, den: 30 };
    expect(shrink({ num: 12, den: 30 }, prior, 0)).toBeCloseTo(0.4, 10);
    expect(shrink({ num: 12, den: 30 }, prior, 1)).toBeCloseTo((12 + 6) / 60, 10);
    expect(shrink({ num: 0, den: 0 }, prior, 0)).toBe(0.2); // nothing at all: the prior
  });
});

describe("ratePriors", () => {
  it("averages shares by position × tier and per-touch rates by position, thin groups reading the position", () => {
    const rows: PlayerGameRow[] = [];
    for (let w = 1; w <= 4; w++) {
      rows.push(pg({ gsis_id: "A", week: w, position: "WR", stats: { rec_tgt: 8, rec: 6, rec_yd: 60 } }));
      rows.push(pg({ gsis_id: "B", week: w, position: "WR", stats: { rec_tgt: 2, rec: 1, rec_yd: 10 } }));
    }
    const charts: DepthChartRow[] = [1, 2, 3, 4].map((week) => ({
      season: 2025, week, team: "KC", taken_at: null,
      chart: [entry("A", "WR", 1), entry("X1", "WR", 2), entry("X2", "WR", 3), entry("B", "WR", 4)],
    }));
    const obs = buildObservations({ rows, charts, games: [] });
    const all = [...obs.values()].flat();
    const priors = ratePriors(all, 2);
    const tgt = RATES[RATE_INDEX.get("tgt")!];
    expect(priorFor(priors, tgt, "WR", 1)).toEqual({ mean: 0.8, den: 10 });
    expect(priorFor(priors, tgt, "WR", 2)).toEqual({ mean: 0.2, den: 10 });
    // A group with too few games reads the position's.
    const thin = ratePriors(all, 5);
    expect(priorFor(thin, tgt, "WR", 1).mean).toBeCloseTo(0.5, 10);
    // Per-touch: by position only.
    const ypt = RATES[RATE_INDEX.get("ypt")!];
    expect(priorFor(priors, ypt, "WR", 1).mean).toBeCloseTo(70 / 10, 10);
  });
});

describe("shares", () => {
  it("raises estimates to a power before renormalizing (> 1 = more to the big shares)", () => {
    expect(shapedShares([3, 1, null, -1], 1)).toEqual([0.75, 0.25, 0, 0]);
    const shaped = shapedShares([0.3, 0.1], 2);
    expect(shaped[0]).toBeCloseTo(0.9, 10);
  });
  it("mixes each player's parts by his position's weights, then renormalizes", () => {
    const parts = [[0.5, 0.5], [1, 0]];
    const mixed = mixedShares(parts, ["WR", "TE"], { WR: [1, 0], TE: [0, 1] });
    expect(mixed).toEqual([1, 0]); // WR 0.5 · TE 0 → renormalized
    expect(mixedShares(parts, ["WR", null], { WR: [0.5, 0.5] })).toEqual([1, 0]);
  });
  it("scales a position's mixed share before renormalizing (stage 10b: the QB's rushing TDs)", () => {
    const parts = [[0.2, 0.8]];
    const mix = { QB: [1], RB: [1] };
    expect(mixedShares(parts, ["QB", "RB"], mix)).toEqual([0.2, 0.8]);
    const scaled = mixedShares(parts, ["QB", "RB"], mix, { QB: 1.5 });
    expect(scaled[0]).toBeCloseTo(0.3 / 1.1, 10);
    expect(scaled[0] + scaled[1]).toBeCloseTo(1, 10);
    // Only the ratios matter; a missing position reads 1.
    expect(mixedShares(parts, ["QB", "RB"], mix, { QB: 3, RB: 2 })).toEqual(scaled);
  });
  it("reads the model's rushing-TD scale when it assembles the lines", () => {
    const league = { tgtPerAtt: 1, pass2pt: 0, rec2pt: 0, rush2pt: 0, tdPerTeamGame: 2.4, fumPerLost: 2, kneels: 0 };
    const rates = (over: Record<string, number>) => RATES.map((r) => over[r.key] ?? 0);
    const players = [
      { id: "qb", pos: "QB" as const, rates: rates({ db: 1, att_db: 1, carry: 0.2, rush_td: 0.2, ypc: 4 }) },
      { id: "rb", pos: "RB" as const, rates: rates({ carry: 0.8, rush_td: 0.8, ypc: 4 }) },
    ];
    const volume = { dropbacks: 30, designed_rushes: 25, pass_yd: 200, rush_yd: 100, pass_td: 1, rush_td: 1 };
    const tdMix = { rec: {}, rush: { QB: [0, 0, 0, 1], RB: [0, 0, 0, 1] } };
    const plain = assembleStatLines(volume, players, { tdMix, league, shape: {} });
    const scaled = assembleStatLines(volume, players, { tdMix: { ...tdMix, scale: { rush: { QB: 1.5 } } }, league, shape: {} });
    expect(plain.map((l) => l.stats.rush_td)).toEqual([0.2, 0.8]);
    expect(scaled[0].stats.rush_td).toBeCloseTo(0.273, 3);
    expect(scaled[0].stats.rush_td + scaled[1].stats.rush_td).toBeCloseTo(1, 2);
    // Carries and yards don't move: the scale is the TD split's alone.
    expect(scaled.map((l) => l.stats.rush_att)).toEqual(plain.map((l) => l.stats.rush_att));
  });
});

// ── Assembly ─────────────────────────────────────────────────

const rates = (over: Record<string, number>): number[] => RATES.map((r) => over[r.key] ?? 0);
const MODEL: Pick<PlayerLayerModel, "tdMix" | "league" | "shape"> = {
  tdMix: { rec: { WR: [1, 0, 0, 0], TE: [1, 0, 0, 0], RB: [1, 0, 0, 0] }, rush: { QB: [1, 0, 0, 0], RB: [1, 0, 0, 0], WR: [1, 0, 0, 0], TE: [1, 0, 0, 0] } },
  league: { tgtPerAtt: 1, pass2pt: 0, rec2pt: 0, rush2pt: 0, tdPerTeamGame: 2.4, fumPerLost: 2, kneels: 1 },
  shape: {},
};
const VOLUME: TeamVolume = { dropbacks: 40, designed_rushes: 25, pass_yd: 250, rush_yd: 110, pass_td: 2, rush_td: 1 };
const QB: SuitedUp = { id: "Q", pos: "QB", rates: rates({ db: 1, att_db: 0.9, sack_db: 0.05, scr_db: 0.05, cmp: 0.65, int: 0.02, carry: 0.1, ypc: 5 }) };
const W1: SuitedUp = { id: "W1", pos: "WR", rates: rates({ tgt: 0.3, catch: 0.65, ypt: 9, carry: 0 }) };
const W2: SuitedUp = { id: "W2", pos: "WR", rates: rates({ tgt: 0.2, catch: 0.6, ypt: 8 }) };
const T1: SuitedUp = { id: "T1", pos: "TE", rates: rates({ tgt: 0.2, catch: 0.7, ypt: 7 }) };
const R1: SuitedUp = { id: "R1", pos: "RB", rates: rates({ tgt: 0.1, catch: 0.8, ypt: 6, carry: 0.6, ypc: 4.4 }) };

describe("assembleStatLines", () => {
  const lines = assembleStatLines(VOLUME, [QB, W1, W2, T1, R1], MODEL);
  const by = new Map(lines.map((l) => [l.id, l.stats]));
  const total = (k: string) => lines.reduce((s, l) => s + (l.stats[k] ?? 0), 0);

  it("splits the QB's dropbacks into attempts, sacks and scrambles", () => {
    const q = by.get("Q")!;
    expect(q.pass_att).toBeCloseTo(36, 2);
    expect(q.pass_sack).toBeCloseTo(2, 2);
    expect(q.pass_cmp).toBeCloseTo(36 * 0.65, 2);
    expect(q.pass_yd).toBeCloseTo(250, 2);
  });

  it("adds receivers up to the team: targets = attempts × targets per attempt, yards and TDs = the team's", () => {
    expect(total("rec_tgt")).toBeCloseTo(36, 2);
    expect(total("rec_yd")).toBeCloseTo(250, 1);
    expect(total("rec_td")).toBeCloseTo(2, 2);
    expect(by.get("W1")!.rec_tgt).toBeCloseTo(36 * 0.375, 2);
  });

  it("adds rushers up to the team: designed runs + scrambles + the starter's kneels, rushing yards and TDs", () => {
    expect(total("rush_att")).toBeCloseTo(25 + 2 + 1, 1);
    expect(by.get("Q")!.rush_att).toBeCloseTo(25 * 0.1 / 0.7 + 2 + 1, 2);
    expect(total("rush_yd")).toBeCloseTo(110, 1);
    expect(total("rush_td")).toBeCloseTo(1, 2);
  });

  it("hands a missing teammate's share to the rest", () => {
    const without = assembleStatLines(VOLUME, [QB, W2, T1, R1], MODEL);
    const w2 = without.find((l) => l.id === "W2")!;
    expect(w2.stats.rec_tgt).toBeCloseTo(36 * 0.4, 2);
    // A power above 1 gives more of it to the bigger shares.
    const shaped = assembleStatLines(VOLUME, [QB, W2, T1, R1], { ...MODEL, shape: { tgt: 2 } });
    expect(shaped.find((l) => l.id === "R1")!.stats.rec_tgt!).toBeLessThan(without.find((l) => l.id === "R1")!.stats.rec_tgt!);
  });

  it("scales a player's shares by his usage (availability, stage 9), teammates absorbing the rest", () => {
    const hurt = assembleStatLines(VOLUME, [QB, { ...W1, usage: 0.8 }, W2, T1, R1], MODEL);
    const h = new Map(hurt.map((l) => [l.id, l.stats]));
    expect(h.get("W1")!.rec_tgt!).toBeLessThan(by.get("W1")!.rec_tgt!);
    expect(h.get("W2")!.rec_tgt!).toBeGreaterThan(by.get("W2")!.rec_tgt!);
    expect(hurt.reduce((s, l) => s + (l.stats.rec_tgt ?? 0), 0)).toBeCloseTo(36, 2);
    expect(hurt.reduce((s, l) => s + (l.stats.rec_td ?? 0), 0)).toBeCloseTo(2, 2);
    // W1's share × 0.8, renormalized: 0.375 × 0.8 / (1 − 0.375 × 0.2).
    expect(h.get("W1")!.rec_tgt!).toBeCloseTo(36 * (0.375 * 0.8) / (1 - 0.375 * 0.2), 2);
    // Usage 1 changes nothing.
    expect(assembleStatLines(VOLUME, [QB, { ...W1, usage: 1 }, W2, T1, R1], MODEL)).toEqual(lines);
  });
});

describe("usageShares", () => {
  it("scales the eligible shares and renormalizes them to their total, leaving the rest", () => {
    const out = usageShares([0.5, 0.3, 0.2, 0.9], [0.5, 1, 1, 0.1], [true, true, true, false]);
    expect(out[3]).toBe(0.9);
    expect(out[0] + out[1] + out[2]).toBeCloseTo(1, 10);
    expect(out[0]).toBeCloseTo(0.25 / 0.75, 10);
    expect(usageShares([0, 0], [0.5, 0.5], [true, true])).toEqual([0, 0]);
  });
});

describe("projectPlayers", () => {
  it("projects each team-game's players from their earlier games only", () => {
    const rows: PlayerGameRow[] = [];
    for (let w = 1; w <= 3; w++) {
      rows.push(pg({ gsis_id: "Q", week: w, position: "QB", stats: { pass_att: 35, pass_cmp: 22, pass_yd: 250 } }));
      rows.push(pg({ gsis_id: "A", week: w, position: "WR", stats: { rec_tgt: w === 3 ? 30 : 10, rec: 6, rec_yd: 80 } }));
      rows.push(pg({ gsis_id: "B", week: w, position: "WR", stats: { rec_tgt: 10, rec: 6, rec_yd: 60 } }));
    }
    const games = [1, 2, 3].map((week) => game({ game_id: `2025_${String(week).padStart(2, "0")}_X`, week, home_qb_gsis: "Q" }));
    const obs = buildObservations({ rows, charts: [], games });
    const flat: RateParams = { halfLife: 1e9, carry: 1, moved: 1, roleChange: 1, k: 0 };
    const model: PlayerLayerModel = {
      builtAt: "", trainedOn: [2025], params: Object.fromEntries(RATES.map((r) => [r.key, flat])), priors: ratePriors([...obs.values()].flat()),
      shape: {}, refill: { tgt: 0, carry: 0 }, tdMix: MODEL.tdMix, league: leagueConstants(rows),
    };
    const toProject = playedTeamGames(obs, (o) => o.week === 2);
    expect(toProject).toHaveLength(1);
    const out = projectPlayers(model, obs, toProject, () => VOLUME);
    // Before week 2 only week 1 counts (week 3's 30 targets don't leak in): an even split.
    const a = out.find((p) => p.id === "A")!;
    const b = out.find((p) => p.id === "B")!;
    expect(a.shares.tgt).toBeCloseTo(0.5, 10);
    expect(b.shares.tgt).toBeCloseTo(0.5, 10);
    expect(a.tier).toBe(0);
    expect(out.find((p) => p.id === "Q")!.tier).toBe(1);
    expect(estimateRates(model, obs.get("A"), "WR", { season: 2025, order: 2025_04, team: "KC", tier: 0 })[RATE_INDEX.get("tgt")!]).toBeCloseTo(50 / 80, 6); // (30 + 10 + 10) / (40 + 20 + 20)
  });
});

describe("teammates out: the snap refill", () => {
  it("water-fills the missing snaps over the position, nobody past every snap", () => {
    // Usual snaps 0.9 / 0.6 / 0.2 and a missing starter's 0.9: the group's 2.6 refilled.
    const f = refillFactors([0.9, 0.6, 0.2], 0.9);
    const filled = [0.9, 0.6, 0.2].map((x, i) => x * f[i]);
    expect(filled.reduce((a, b) => a + b, 0)).toBeCloseTo(2.6, 6);
    expect(filled[0]).toBeCloseTo(SNAP_CAP, 6);
    expect(f[2]).toBeGreaterThan(f[1]); // the deep backup's snaps grow the most, relatively
    // Nothing missing: unchanged. More missing than the room can take: everyone at every snap.
    expect(refillFactors([0.9, 0.6], 0)).toEqual([1, 1]);
    expect(refillFactors([0.5, 0.5], 5).map((x) => x * 0.5)).toEqual([1, 1]);
  });

  it("grows targets and carries (and their TD parts) by the refilled snaps to the fitted power", () => {
    const snapW2 = rates({ tgt: 0.2, snap: 0.5 });
    const p: SuitedUp[] = [{ id: "W2", pos: "WR", rates: snapW2 }, { id: "Q", pos: "QB", rates: rates({ db: 1 }) }];
    const out = refilledPlayers(p, { WR: 0.5 }, { tgt: 1, carry: 0 });
    expect(out[0].rates[RATE_INDEX.get("tgt")!]).toBeCloseTo(0.4, 10); // 0.5 → 1.0 of the snaps
    expect(out[0].rates[RATE_INDEX.get("carry")!]).toBe(0);
    expect(out[1]).toBe(p[1]);
    expect(refilledPlayers(p, { WR: 0.5 }, { tgt: 0, carry: 0 })[0]).toBe(p[0]);
  });

  it("finds who played in the offense's last two games and doesn't suit up (unless he moved on)", () => {
    const rows: PlayerGameRow[] = [];
    for (let w = 1; w <= 4; w++) {
      rows.push(pg({ gsis_id: "A", week: w, position: "WR", stats: { rec_tgt: 5 }, offense_pct: 0.9 }));
      if (w <= 3) rows.push(pg({ gsis_id: "B", week: w, position: "WR", stats: { rec_tgt: 5 }, offense_pct: 0.8 }));
      if (w === 1) rows.push(pg({ gsis_id: "C", week: w, position: "WR", stats: { rec_tgt: 1 } }));
      if (w <= 2) rows.push(pg({ gsis_id: "D", week: w, position: "TE", stats: { rec_tgt: 3 } }));
      if (w === 3) rows.push(pg({ gsis_id: "D", week: w, team: "BUF", game_id: "2025_03_BUF", position: "TE", stats: { rec_tgt: 3 } }));
    }
    const obs = buildObservations({ rows, charts: [], games: [] });
    const index = teamHistoryIndex(obs);
    // Week 5: A suits up. B (weeks 1–3) is missing; C last played in week 1 (too long ago); D moved to BUF.
    const missing = missingFromLastGames(index, obs, { season: 2025, week: 5, team: "KC", players: [{ id: "A" }] });
    expect(missing.map((m) => m.gsis)).toEqual(["B"]);
    const flat: RateParams = { halfLife: 1e9, carry: 1, moved: 1, roleChange: 1, k: 0 };
    const model = { params: Object.fromEntries(RATES.map((r) => [r.key, flat])), priors: ratePriors([...obs.values()].flat()) };
    expect(vacatedSnaps(model, obs, missing, 2025, 2025_05, "KC").WR).toBeCloseTo(0.8, 6);
  });
});

describe("tierWeighted", () => {
  it("scales each weighted share's estimate by its position × tier weight (missing = 1)", () => {
    const players: SuitedUp[] = [
      { id: "A", pos: "WR", tier: 1, rates: rates({ tgt: 0.2, carry: 0.1 }) },
      { id: "B", pos: "WR", tier: 3, rates: rates({ tgt: 0.1 }) },
      { id: "C", pos: "TE", rates: rates({ tgt: 0.1 }) },
    ];
    const out = tierWeighted(players, { tgt: { WR1: 1.2, WR3: 0.5, TE0: 2 } });
    const t = RATE_INDEX.get("tgt")!;
    expect(out.map((p) => p.rates[t])).toEqual([0.2 * 1.2, 0.1 * 0.5, 0.1 * 2]);
    expect(out[0].rates[RATE_INDEX.get("carry")!]).toBe(0.1);
    // In the assembly: the weighted estimates are what gets renormalized.
    const lines = assembleStatLines(VOLUME, [QB, ...players], { ...MODEL, tierWeight: { tgt: { WR1: 1.2, WR3: 0.5, TE0: 2 } } });
    expect(lines.find((l) => l.id === "A")!.shares.tgt).toBeCloseTo(0.24 / (0.24 + 0.05 + 0.2), 10);
  });
});

// ── PFF and the share regression ─────────────────────────────

const pffRow = (over: Partial<PffRoleRow> & Pick<PffRoleRow, "gsis" | "report" | "position" | "stats">): PffRoleRow =>
  ({ season: 2025, week: 1, team: "KC", ...over });

describe("PFF rates", () => {
  const rows = [
    pg({ gsis_id: "A", week: 1, position: "WR", stats: { rec_tgt: 9 } }),
    pg({ gsis_id: "B", week: 1, position: "WR", stats: { rec_tgt: 3 } }),
    pg({ gsis_id: "C", week: 1, position: "RB", stats: { rec_tgt: 2, rush_att: 15 }, usage: { rush_designed: 15 } }),
    pg({ gsis_id: "A", week: 2, game_id: "2025_02_X", position: "WR", stats: { rec_tgt: 7 } }), // PFF hasn't read week 2
  ];
  const pff = pffRoleIndex([
    pffRow({ gsis: "OL", report: "offense", position: "C", stats: { snap_counts_total_pass: 40, snap_counts_total_run: 20 } }),
    pffRow({ gsis: "A", report: "offense", position: "LWR", stats: { snap_counts_pass_route: 36, snap_counts_total_pass: 38 } }),
    pffRow({ gsis: "A", report: "receiving", position: "LWR", stats: { slot_snaps: 19, wide_snaps: 19 } }),
    pffRow({ gsis: "B", report: "offense", position: "SLWR", stats: { snap_counts_pass_route: 18, snap_counts_total_pass: 20 } }),
    pffRow({ gsis: "C", report: "offense", position: "HB", stats: { snap_counts_pass_route: 10, snap_counts_total_pass: 14, snap_counts_total_run: 15 } }),
  ]);
  const obs = buildObservations({ rows, charts: [], games: [], pff });
  const at = (id: string, week: number, key: string) => { const o = obs.get(id)!.find((x) => x.week === week)!; const r = RATE_INDEX.get(key)!; return [o.num[r], o.den[r]]; };

  it("reads routes ÷ the team's pass plays, targets per route and an RB's share of the run plays", () => {
    expect(teamTotals(rows, pff).get("2025_01_X|KC")).toMatchObject({ pff_pass: 40, pff_run: 20 });
    expect(at("A", 1, "route")).toEqual([0.9, 1]);
    expect(at("A", 1, "tprr")).toEqual([9, 36]);
    expect(at("C", 1, "run_snap")).toEqual([0.75, 1]);
    expect(at("A", 1, "slot")).toEqual([0.5, 1]); // targeted: his counts
    expect(at("B", 1, "slot")).toEqual([1, 1]); // not targeted: his spot (SLWR)
  });

  it("leaves a game PFF hasn't read out of the PFF rates (and only those)", () => {
    expect(at("A", 2, "route")).toEqual([0, 0]);
    expect(at("A", 2, "tprr")).toEqual([0, 0]);
    expect(at("A", 2, "tgt")[0]).toBe(7);
  });
});

describe("the share regression", () => {
  const ctx = (over: Partial<ShareContext>): ShareContext => ({ pos: "WR", tier: 1, rates: rates({}), snapRefill: 1, routeRefill: 1, ...over });

  it("reads base features, position-only features and position × tier dummies", () => {
    const c = ctx({ rates: rates({ tgt: 0.25, route: 0.8 }), routeRefill: 1.5 });
    expect(shareFeature("log_tgt", c)).toBeCloseTo(Math.log(0.25), 12);
    expect(shareFeature("WR:log_route", c)).toBeCloseTo(Math.log(0.8), 12);
    expect(shareFeature("TE:log_route", c)).toBe(0);
    expect(shareFeature("is_WR1", c)).toBe(1);
    expect(shareFeature("is_WR2", c)).toBe(0);
    expect(shareFeature("log_route_refill", c)).toBeCloseTo(Math.log(1.5), 12);
    expect(shareFeature("log_tprr", c)).toBeCloseTo(Math.log(1e-4), 12); // an estimate of 0 is floored
    expect(() => shareFeature("nope", c)).toThrow(/unknown share feature/);
  });

  it("splits by e^score over the eligible players; a coefficient of 1 on log(share) is the plain renormalization", () => {
    const cs = [ctx({ rates: rates({ tgt: 0.3 }) }), ctx({ rates: rates({ tgt: 0.1 }) }), ctx({ pos: "QB", rates: rates({ tgt: 0.5 }) })];
    const plain = logitShares({ features: ["log_tgt"], coef: [1] }, cs, [true, true, false]);
    expect(plain[0]).toBeCloseTo(0.75, 12);
    expect(plain[2]).toBe(0);
    const starter = logitShares({ features: ["log_tgt", "is_WR1"], coef: [1, Math.log(2)] }, [cs[0], { ...cs[1], tier: 2 }], [true, true]);
    expect(starter[0]).toBeCloseTo(0.6 / 0.7, 12);
  });

  it("runs the assembly's target and carry splits (and their TD parts) through the fit, refill as a feature", () => {
    const shareFit = { tgt: { features: ["log_tgt", "log_route_refill"], coef: [1, 1] }, carry: { features: ["log_carry"], coef: [1] } };
    const W3: SuitedUp = { id: "W3", pos: "WR", tier: 3, rates: rates({ tgt: 0.1, route: 0.3, snap: 0.3, catch: 0.6, ypt: 7 }) };
    const players = [QB, { ...W1, tier: 1 as const, rates: rates({ tgt: 0.3, route: 0.9, snap: 0.9, catch: 0.65, ypt: 9 }) }, W3];
    const plain = assembleStatLines(VOLUME, players, { ...MODEL, shareFit });
    const byId = (lines: typeof plain, id: string) => lines.find((l) => l.id === id)!;
    expect(byId(plain, "W3").shares.tgt).toBeCloseTo(0.25, 10);
    expect(byId(plain, "W3").shares.recTd).toBeCloseTo(0.25, 10); // the TD mix reads the regression's target split
    // A missing WR's 0.6 routes: W1 can only go to every route (0.9 → 1), W3 takes the rest (0.3 → 0.8).
    expect(positionRefill(players, { WR: 0.6 }, "route").map((f) => +f.toFixed(4))).toEqual([1, +(1 / 0.9).toFixed(4), +(0.8 / 0.3).toFixed(4)]);
    const refilled = assembleStatLines(VOLUME, players, { ...MODEL, shareFit }, { route: { WR: 0.6 } });
    const w3 = (0.1 * 0.8 / 0.3) / (0.1 * 0.8 / 0.3 + 0.3 / 0.9);
    expect(byId(refilled, "W3").shares.tgt).toBeCloseTo(w3, 10);
    // Tier weights don't touch a split the regression owns.
    const weighted = assembleStatLines(VOLUME, players, { ...MODEL, shareFit, tierWeight: { tgt: { WR3: 2 } } });
    expect(byId(weighted, "W3").shares.tgt).toBeCloseTo(0.25, 10);
  });
});

describe("PFF coverage: the regression only when PFF has read the offense's recent games", () => {
  const rows: PlayerGameRow[] = [], pffRows: PffRoleRow[] = [];
  for (let w = 1; w <= 4; w++) {
    rows.push(pg({ gsis_id: "Q", week: w, game_id: `2025_0${w}_X`, position: "QB", stats: { pass_att: 35 } }));
    rows.push(pg({ gsis_id: "A", week: w, game_id: `2025_0${w}_X`, position: "WR", stats: { rec_tgt: 8 } }));
    rows.push(pg({ gsis_id: "B", week: w, game_id: `2025_0${w}_X`, position: "WR", stats: { rec_tgt: 2 } }));
    if (w > 2) continue; // PFF has read weeks 1–2 only
    pffRows.push(pffRow({ week: w, gsis: "OL", report: "offense", position: "C", stats: { snap_counts_total_pass: 40 } }));
    pffRows.push(pffRow({ week: w, gsis: "A", report: "offense", position: "LWR", stats: { snap_counts_pass_route: 36 } }));
    pffRows.push(pffRow({ week: w, gsis: "B", report: "offense", position: "RWR", stats: { snap_counts_pass_route: 36 } }));
  }
  const obs = buildObservations({ rows, charts: [], games: [], pff: pffRoleIndex(pffRows) });
  const p: RateParams = { halfLife: 1, carry: 1, moved: 1, roleChange: 1, k: 0 };

  it("weights the games PFF has read by the route share's game weights", () => {
    const w = windowBefore(obs.get("A")!, { season: 2025, order: 2025_05, team: "KC", tier: 0 });
    // Weeks 4, 3 unread (weights 1, 0.5); weeks 2, 1 read (0.25, 0.125).
    expect(pffCoverage(w, p)).toBeCloseTo(0.375 / 1.875, 10);
    expect(pffCoverage([], p)).toBeNull();
    expect(teamPffCoverage([
      { pos: "WR", rates: rates({ tgt: 0.3 }), coverage: 1 }, { pos: "WR", rates: rates({ tgt: 0.1 }), coverage: 0 },
      { pos: "QB", rates: rates({}), coverage: 0 }, { pos: "TE", rates: rates({ tgt: 0.2 }), coverage: null },
    ])).toBeCloseTo(0.75, 10);
  });

  it("splits targets the core way (and says so) when PFF is behind", () => {
    const model: PlayerLayerModel = {
      builtAt: "", trainedOn: [2025], params: Object.fromEntries(RATES.map((r) => [r.key, p])), priors: ratePriors([...obs.values()].flat()),
      shape: {}, refill: { tgt: 0, carry: 0 }, tdMix: MODEL.tdMix, league: leagueConstants(rows),
      // Routes are even, so a regression on routes alone would split 50 / 50; the core split reads the 80 / 20 targets.
      shareFit: { tgt: { features: ["log_route"], coef: [1] } },
    };
    const game = (week: number) => ({ gameId: `2025_0${week}_X`, season: 2025, week, team: "KC", players: ["Q", "A", "B"].map((id) => ({ id, pos: (id === "Q" ? "QB" : "WR") as "QB" | "WR", tier: 0 as const })) });
    const read = projectPlayers(model, obs, [game(3)], () => VOLUME).find((x) => x.id === "A")!;
    expect(read.pffBehind).toBeUndefined();
    expect(read.shares.tgt).toBeCloseTo(0.5, 10);
    const behind = projectPlayers(model, obs, [game(5)], () => VOLUME).find((x) => x.id === "A")!;
    expect(behind.pffBehind).toBe(true);
    expect(behind.shares.tgt).toBeCloseTo(0.8, 10);
    const lines = explainProjection({ model, projection: behind, history: obs.get("A"), volume: VOLUME, volumeLabel: "model alone", missing: [], nameOf: () => null });
    expect(lines.some((l) => l.startsWith("PFF hasn't read enough of KC's recent games"))).toBe(true);
  });
});

describe("explainProjection", () => {
  it("says where the line came from: volume, role, share vs his own and his group's, who's missing", () => {
    const rows: PlayerGameRow[] = [];
    for (let w = 1; w <= 2; w++) {
      rows.push(pg({ gsis_id: "Q", week: w, position: "QB", stats: { pass_att: 35, pass_cmp: 22, pass_yd: 250 } }));
      rows.push(pg({ gsis_id: "A", week: w, position: "WR", stats: { rec_tgt: 10, rec: 6, rec_yd: 80 }, offense_pct: 0.9 }));
      rows.push(pg({ gsis_id: "B", week: w, position: "WR", stats: { rec_tgt: 10, rec: 6, rec_yd: 60 }, offense_pct: 0.8 }));
    }
    const obs = buildObservations({ rows, charts: [], games: [] });
    const flat: RateParams = { halfLife: 1e9, carry: 1, moved: 1, roleChange: 1, k: 0 };
    const model: PlayerLayerModel = {
      builtAt: "", trainedOn: [2025], params: Object.fromEntries(RATES.map((r) => [r.key, flat])), priors: ratePriors([...obs.values()].flat()),
      shape: {}, refill: { tgt: 1, carry: 1 }, tdMix: MODEL.tdMix, league: leagueConstants(rows),
    };
    const game = { gameId: "2025_03_X", season: 2025, week: 3, team: "KC", players: [{ id: "Q", pos: "QB" as const, tier: 0 as const }, { id: "A", pos: "WR" as const, tier: 0 as const }] };
    const [, a] = projectPlayers(model, obs, [game], () => VOLUME);
    expect(a.shares.tgt).toBe(1);
    const lines = explainProjection({
      model, projection: a, history: obs.get("A"), volume: VOLUME, volumeLabel: "model + Vegas",
      missing: missingTeammates(model, obs, game), nameOf: (id) => ({ B: "Player B" })[id] ?? null,
    });
    expect(lines[0]).toContain("KC offense (model + Vegas): 40.0 dropbacks");
    expect(lines.some((l) => l.startsWith("Targets") && l.includes("his recent 50.0%"))).toBe(true);
    expect(lines.some((l) => l.includes("Player B (WR, 50.0% of targets, 80.0% of snaps)"))).toBe(true);
    // No PFF games of his own: no routes line.
    expect(lines.some((l) => l.startsWith("Routes"))).toBe(false);
  });

  it("adds routes, targets per route and the slot when PFF has his games", () => {
    const rows: PlayerGameRow[] = [], pffRows: PffRoleRow[] = [];
    for (let w = 1; w <= 2; w++) {
      rows.push(pg({ gsis_id: "Q", week: w, game_id: `2025_0${w}_X`, position: "QB", stats: { pass_att: 35, pass_cmp: 22, pass_yd: 250 } }));
      rows.push(pg({ gsis_id: "A", week: w, game_id: `2025_0${w}_X`, position: "WR", stats: { rec_tgt: 8, rec: 6, rec_yd: 80 } }));
      pffRows.push(pffRow({ week: w, gsis: "OL", report: "offense", position: "C", stats: { snap_counts_total_pass: 40 } }));
      pffRows.push(pffRow({ week: w, gsis: "A", report: "offense", position: "SLWR", stats: { snap_counts_pass_route: 32 } }));
    }
    const obs = buildObservations({ rows, charts: [], games: [], pff: pffRoleIndex(pffRows) });
    const flat: RateParams = { halfLife: 1e9, carry: 1, moved: 1, roleChange: 1, k: 0 };
    const model: PlayerLayerModel = {
      builtAt: "", trainedOn: [2025], params: Object.fromEntries(RATES.map((r) => [r.key, flat])), priors: ratePriors([...obs.values()].flat()),
      shape: {}, refill: { tgt: 0, carry: 0 }, tdMix: MODEL.tdMix, league: leagueConstants(rows),
    };
    const game = { gameId: "2025_03_X", season: 2025, week: 3, team: "KC", players: [{ id: "Q", pos: "QB" as const, tier: 0 as const }, { id: "A", pos: "WR" as const, tier: 0 as const }] };
    const [, a] = projectPlayers(model, obs, [game], () => VOLUME);
    const lines = explainProjection({ model, projection: a, history: obs.get("A"), volume: VOLUME, volumeLabel: "model alone", missing: [], nameOf: () => null });
    expect(lines.find((l) => l.startsWith("Routes"))).toBe("Routes on 80.0% of pass plays (his recent 80.0% over 2.0 weighted games; WRs off the chart 80.0%), " +
      "0.25 targets per route (his recent 0.25 over 2.0 weighted games; WRs 0.25), in the slot on 100.0% of his pass snaps");
  });
});

describe("withRole (stage 11: the user's role call)", () => {
  it("takes the teammate's shares, snaps, routes and alignment, and keeps his own per-touch rates", () => {
    const own = ALL_RATES.map(() => 1);
    const role = ALL_RATES.map(() => 2);
    const out = withRole(own, role);
    for (const r of ALL_RATES) expect(out[ROLE_INDEX.get(r.key)!], r.key).toBe(ROLE_RATES.includes(r.key) ? 2 : 1);
    expect(ROLE_RATES.every((k) => ROLE_INDEX.has(k))).toBe(true);
    // Per-touch rates stay his.
    for (const k of ["catch", "ypt", "tprr", "ypc"]) expect(ROLE_RATES).not.toContain(k);
  });
});

describe("a game he left hurt (2026-12-04)", () => {
  // KC plays weeks 1–8. W is a regular (80% of the snaps) who leaves week 4 early (20%) with 2 of the team's 30
  // targets (the team's 22 that day), misses weeks 5 and 6, comes back short in week 7 (40%) and is whole again in week 8.
  const tm = (week: number) => pg({ gsis_id: "T", week, position: "TE", offense_pct: 0.9, stats: { rec_tgt: 20, rec: 12, rec_yd: 120 } });
  const w = (week: number, pct: number, tgt: number) => pg({ gsis_id: "W", week, position: "WR", offense_pct: pct, stats: { rec_tgt: tgt, rec: tgt / 2, rec_yd: tgt * 8 } });
  const rows = [
    ...[1, 2, 3, 4, 5, 6, 7, 8].map(tm),
    w(1, 0.8, 10), w(2, 0.8, 10), w(3, 0.8, 10), w(4, 0.2, 2), w(7, 0.4, 5), w(8, 0.8, 10),
  ];
  const obs = buildObservations({ rows, charts: [], games: [] });
  const list = obs.get("W")!;
  const target = (week: number) => ({ season: 2025, order: 202500 + week, team: "KC", tier: 0 as const });
  const tgt = RATE_INDEX.get("tgt")!, snap = RATE_INDEX.get("snap")!, ypt = RATE_INDEX.get("ypt")!;
  const flat: RateParams = { halfLife: 1e9, carry: 1, moved: 1, roleChange: 1, k: 0 };

  it("marks a regular's short games with the fraction of his usual snaps he played", () => {
    expect(list.map((o) => o.cut)).toEqual([undefined, undefined, undefined, 0.25, 0.5, undefined]);
    expect(list[3].nextTeamOrder).toBe(202505);
  });

  it("reads the short game as one he left hurt only once he has missed his team's next game", () => {
    // Before week 5 nobody knows he will miss it: the game is in the window as it was.
    expect(windowBefore(list, target(5))[0].short).toBeUndefined();
    // Before week 6 he has missed week 5.
    expect(windowBefore(list, target(6))[0].short).toBe("hurt");
    // Before week 8: the short first game back, then the game he left hurt.
    expect(windowBefore(list, target(8)).slice(0, 2).map((g) => g.short)).toEqual(["back", "hurt"]);
  });

  it("counts the short game whole without the weights, and for the part he played with them", () => {
    const window = windowBefore(list, target(6));
    // As it was: 32 of 112 targets over four games.
    const before = windowSums(window, tgt, flat);
    expect(before.num / before.den).toBeCloseTo(32 / 112, 5);
    // hurt 0: week 4's team total cut to a quarter of a game (2 of 5.5).
    const after = windowSums(window, tgt, { ...flat, hurt: 0 });
    expect(after.num / after.den).toBeCloseTo(32 / 95.5, 5);
    // Half way: the missed three quarters count half.
    const half = windowSums(window, tgt, { ...flat, hurt: 0.5 });
    expect(half.den).toBeCloseTo(90 + 22 * (0.25 + 0.75 * 0.5), 4);
  });

  it("skips the game for a per-game level and leaves a per-touch rate alone", () => {
    const window = windowBefore(list, target(6));
    const level = windowSums(window, snap, { ...flat, hurt: 0 });
    expect(level.num / level.den).toBeCloseTo(0.8, 5);
    expect(windowSums(window, snap, flat).num / windowSums(window, snap, flat).den).toBeCloseTo((0.8 * 3 + 0.2) / 4, 5);
    expect(windowSums(window, ypt, { ...flat, hurt: 0 })).toEqual(windowSums(window, ypt, flat));
  });

  it("weights the short first game back by its own weight", () => {
    const window = windowBefore(list, target(8));
    const only = windowSums(window, tgt, { ...flat, ramp: 0 });
    // Week 7: 5 of 25 targets at half his usual snaps → the team's total counts for 12.5.
    expect(only.den).toBeCloseTo(90 + 22 + 12.5, 4);
    const both = windowSums(window, tgt, { ...flat, hurt: 0, ramp: 0 });
    expect(both.num / both.den).toBeCloseTo(37 / (90 + 5.5 + 12.5), 5);
  });

  it("leaves a short game alone when no game was missed beside it, and takes two in a row as a new role", () => {
    // B drops to 20% in week 4 and stays there: a lost job, not an injury.
    const b = (week: number, pct: number) => pg({ gsis_id: "B", week, position: "RB", offense_pct: pct, stats: { rush_att: 5, rush_yd: 20 }, usage: { rush_designed: 5 } });
    const benched = buildObservations({ rows: [...[1, 2, 3, 4, 5, 6].map(tm), b(1, 0.7), b(2, 0.7), b(3, 0.7), b(4, 0.2), b(5, 0.2), b(6, 0.2)], charts: [], games: [] }).get("B")!;
    expect(benched.map((o) => o.cut != null)).toEqual([false, false, false, true, false, false]);
    expect(windowBefore(benched, target(7)).some((g) => g.short)).toBe(false);
  });
});
