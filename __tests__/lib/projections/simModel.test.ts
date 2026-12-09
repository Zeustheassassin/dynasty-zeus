import { describe, it, expect } from "vitest";
import { modelWeekLines, type LineupModelDbRow } from "@/lib/projections/lineupModel";
import { newestLines, SimModel, type SimModelData } from "@/lib/projections/simModel";
import { loadSimModelData, pickSimModel, simRunsByWeek } from "@/lib/projections/simModelData";
import { computeLeagueFpts, DEFAULT_SCORING } from "@/lib/helpers/scoring";
import type { HubRunMeta } from "@/lib/projections/hubRows";

// Stage 13: the Season Simulator's model: each player's newest line, this week's simulated games (chance to play
// included) and the later weeks' (each offense on its own), scored once per league scoring.

const QB = { pass_att: 34, pass_cmp: 22, pass_yd: 250, pass_td: 1.7, pass_int: 0.8, rush_att: 4, rush_yd: 18, rush_td: 0.15 };
const WR = { rec_tgt: 8, rec: 5.4, rec_yd: 70, rec_td: 0.45 };
const RB = { rush_att: 15, rush_yd: 66, rush_td: 0.5, rec_tgt: 3, rec: 2.3, rec_yd: 17, rec_td: 0.1 };

const row = (run: string, gsis: string, sleeper: string, position: string, team: string, game: string, stats: Record<string, number>, pPlay = 1): LineupModelDbRow => ({
  run_id: run, gsis_id: gsis, sleeper_id: sleeper, name: sleeper, position, team, opponent: null, game_id: game,
  kickoff_at: "2026-12-06T18:00:00Z", stats, p_play: pPlay, calls: null,
});
const run = (id: string, week: number, kind = "routine", at = "2026-12-03T12:50:00Z"): HubRunMeta => ({ id, week, kind, label: id, taken_at: at });

function data(): SimModelData {
  // Week 13 (this week): KC at DEN; the WR "s3" is out of this week's game (no line), "s2" is a 30% chance.
  const cur = modelWeekLines(2026, 13, [run("r13", 13)], [
    row("r13", "g1", "s1", "QB", "KC", "G13", QB),
    row("r13", "g2", "s2", "WR", "KC", "G13", WR, 0.3),
    row("r13", "g4", "s4", "RB", "DEN", "G13", RB),
  ]);
  // Week 14 (next week's save): the QB's line moves; week 12 (retro): the WR out this week and a bye-week back.
  const next = modelWeekLines(2026, 14, [run("r14", 14)], [row("r14", "g1", "s1", "QB", "KC", "G14", { ...QB, pass_yd: 300 })]);
  const prev = modelWeekLines(2026, 12, [run("r12", 12, "retro")], [
    row("r12", "g1", "s1", "QB", "KC", "G12", { ...QB, pass_yd: 200 }),
    row("r12", "g3", "s3", "WR", "KC", "G12", WR),
    row("r12", "g5", "s5", "RB", "BUF", "G12b", RB),
  ]);
  return { season: 2026, week: 13, current: cur, others: [next, prev] };
}

describe("newestLines", () => {
  it("takes each player's newest week: next week's save, then this week's, then back", () => {
    const lines = newestLines(data());
    expect(lines.get("s1")!.fromWeek).toBe(14);
    expect(lines.get("s1")!.stats.pass_yd).toBe(300);
    expect(lines.get("s2")!.fromWeek).toBe(13);
    expect(lines.get("s3")!.fromWeek).toBe(12);
    expect(lines.get("s5")!.fromWeek).toBe(12);
  });
});

describe("SimModel", () => {
  const model = new SimModel(data(), { chanceAt: Date.parse("2026-12-04T00:00:00Z"), sims: 600 });
  const league = model.forLeague(DEFAULT_SCORING);

  it("scores lines with the league's scoring and caches the view per scoring", () => {
    expect(league.currentLine("s1")).toBeCloseTo(computeLeagueFpts(QB, DEFAULT_SCORING, "QB"), 5);
    expect(league.laterLine("s1")).toBeCloseTo(computeLeagueFpts({ ...QB, pass_yd: 300 }, DEFAULT_SCORING, "QB"), 5);
    expect(model.forLeague(DEFAULT_SCORING)).toBe(league);
    const half = model.forLeague({ ...DEFAULT_SCORING, rec: 0.5 });
    expect(half).not.toBe(league);
    expect(half.laterLine("s3")!).toBeLessThan(league.laterLine("s3")!);
  });

  it("has no current line for a player out of this week's games, but keeps his later one", () => {
    expect(league.current("s3")).toBeNull();
    expect(league.currentLine("s3")).toBeNull();
    expect(league.laterLine("s3")).not.toBeNull();
    expect(league.later("s3")).not.toBeNull();
    expect(league.laterLine("nobody")).toBeNull();
    expect(league.later("nobody")).toBeNull();
  });

  it("this week's draws carry the chance to play; later draws are given he plays and average his line", () => {
    const wr = league.current("s2")!;
    const played = wr.played.reduce((n, x) => n + x, 0) / wr.played.length;
    expect(played).toBeGreaterThan(0.2);
    expect(played).toBeLessThan(0.4);
    const later = league.later("s3")!;
    const mean = later.reduce((a, b) => a + b, 0) / later.length;
    expect(mean).toBeGreaterThan(league.laterLine("s3")! * 0.85);
    expect(mean).toBeLessThan(league.laterLine("s3")! * 1.15);
  });

  it("is the same for the same rows (seeded)", () => {
    const again = new SimModel(data(), { chanceAt: Date.parse("2026-12-04T00:00:00Z"), sims: 600 }).forLeague(DEFAULT_SCORING);
    expect(Array.from(again.later("s1")!)).toEqual(Array.from(league.later("s1")!));
    expect(Array.from(again.current("s4")!.pts)).toEqual(Array.from(league.current("s4")!.pts));
  });
});

describe("simRunsByWeek", () => {
  const games = [
    { game_id: "z", week: 11, kickoff_at: "2026-11-22T18:00:00Z" },
    { game_id: "a", week: 12, kickoff_at: "2026-11-29T18:00:00Z" },
    { game_id: "b", week: 13, kickoff_at: "2026-12-06T18:00:00Z" },
    { game_id: "c", week: 14, kickoff_at: "2026-12-13T18:00:00Z" },
  ];
  it("reads a past week's retro save, else its live saves; this and next week's live saves before kickoff", () => {
    const runs = [
      run("l11", 11, "routine", "2026-11-22T12:50:00Z"),
      run("l12", 12, "routine", "2026-11-29T12:50:00Z"), run("x12", 12, "retro", "2026-12-01T10:00:00Z"),
      run("l13", 13, "routine", "2026-12-06T12:50:00Z"), run("late13", 13, "routine", "2026-12-07T12:50:00Z"),
      run("l14", 14, "routine", "2026-12-08T12:50:00Z"),
    ];
    const picked = simRunsByWeek(13, runs, games);
    expect(picked.get(12)!.map((r) => r.id)).toEqual(["x12"]);
    expect(picked.get(11)!.map((r) => r.id)).toEqual(["l11"]);
    expect(picked.get(13)!.map((r) => r.id)).toEqual(["l13"]); // the save after kickoff doesn't cover the game
    expect(picked.get(14)!.map((r) => r.id)).toEqual(["l14"]);
  });
});

// ── A small fake Supabase client: from(table).select().eq/gte/lte/in/order/range → rows ──

type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, readonly object[]>) {
  const query = (rows: Row[]) => {
    let out = rows;
    const q = {
      select: () => q,
      eq: (k: string, v: unknown) => { out = out.filter((r) => r[k] === v); return q; },
      gte: (k: string, v: number) => { out = out.filter((r) => Number(r[k]) >= v); return q; },
      lte: (k: string, v: number) => { out = out.filter((r) => Number(r[k]) <= v); return q; },
      in: (k: string, vs: unknown[]) => { out = out.filter((r) => vs.includes(r[k])); return q; },
      order: () => q,
      range: (a: number, b: number) => Promise.resolve({ data: out.slice(a, b + 1), error: null }),
    };
    return q;
  };
  return { from: (t: string) => query((tables[t] ?? []) as Row[]) } as never;
}

describe("loadSimModelData / pickSimModel", () => {
  const tables = {
    projection_model_runs: [
      { id: "x12", season: 2026, week: 12, kind: "retro", label: "retro", taken_at: "2026-12-01T10:00:00Z" },
      { id: "l13", season: 2026, week: 13, kind: "routine", label: "r", taken_at: "2026-12-06T12:50:00Z" },
    ],
    nfl_games: [{ game_id: "G13", season: 2026, week: 13, kickoff_at: "2026-12-06T18:00:00Z" }],
    projection_model_rows: [
      row("x12", "g3", "s3", "WR", "KC", "G12", WR),
      row("l13", "g1", "s1", "QB", "KC", "G13", QB),
    ],
    projection_week_grades: [],
  };

  it("reads this week's covering save and the past weeks' retro", async () => {
    const d = (await loadSimModelData(fakeDb(tables), 2026, 13))!;
    expect(d.current!.lines.has("s1")).toBe(true);
    expect(d.others.map((w) => w.week)).toEqual([12]);
    expect(d.others[0].lines.has("s3")).toBe(true);
  });

  it("skips this week when the caller already has it", async () => {
    const d = (await loadSimModelData(fakeDb(tables), 2026, 13, null))!;
    expect(d.current).toBeNull();
    expect(d.others.map((w) => w.week)).toEqual([12]);
  });

  it("is null with no save in the window", async () => {
    expect(await loadSimModelData(fakeDb({ ...tables, projection_model_runs: [] }), 2026, 13)).toBeNull();
  });

  it("the cron keeps the consensus until the switch rule passes", async () => {
    const pick = await pickSimModel(fakeDb(tables), 2026, 13, Date.parse("2026-12-08T15:00:00Z"));
    expect(pick.source).toBe("consensus");
    expect(pick.model).toBeNull();
    expect(pick.reason).toMatch(/switch rule: consensus/);
    // Nobody asked for the model itself: it isn't read.
    expect(pick.picked).toBeNull();
  });

  it("reads the model for an account that picked it, while the rule still says consensus (2026-12-09)", async () => {
    const pick = await pickSimModel(fakeDb(tables), 2026, 13, Date.parse("2026-12-08T15:00:00Z"), true);
    expect(pick.source).toBe("consensus");
    expect(pick.model).toBeNull();
    expect(pick.picked).not.toBeNull();
    expect(pick.picked!.forLeague(DEFAULT_SCORING).currentLine("s1")).toBeGreaterThan(0);
    // No save in the window: nothing to hand that account either.
    const none = await pickSimModel(fakeDb({ ...tables, projection_model_runs: [], projection_model_rows: [] }), 2026, 13, Date.parse("2026-12-08T15:00:00Z"), true);
    expect(none.picked).toBeNull();
  });
});

// Stage 14: with the rest-of-season save, a player's strength is his expected points per game over the weeks still
// ahead, and each later week's draws are scaled to that week's line.
describe("SimModel with the rest-of-season save", () => {
  const wrPts = computeLeagueFpts(WR, DEFAULT_SCORING, "WR");
  const ros = new Map([
    ["s2", { pos: "WR" as const, weeks: [
      { w: 13, opp: "DEN", p: 0.3, st: WR },
      { w: 14, opp: "LV", p: 0.9, st: { ...WR, rec_yd: 105 } },
      { w: 15, opp: "LAC", p: 0.9, st: { ...WR, rec_yd: 35 } },
    ] }],
    ["s9", { pos: "RB" as const, weeks: [{ w: 16, opp: "KC", p: 0.5, st: RB }] }],
  ]);
  const model = new SimModel({ ...data(), ros }, { chanceAt: Date.parse("2026-12-04T00:00:00Z"), sims: 300 });
  const league = model.forLeague(DEFAULT_SCORING);

  it("reads a later week's line and scales his draws to it", () => {
    expect(league.weekLine("s2", 14)).toBeCloseTo(wrPts + 3.5, 5);
    expect(league.weekScale("s2", 14)).toBeCloseTo((wrPts + 3.5) / wrPts, 5);
    expect(league.weekScale("s2", 15)).toBeCloseTo((wrPts - 3.5) / wrPts, 5);
    // This week isn't a later week; a week he has no line for (a bye) and a player without a save scale by 1.
    expect(league.weekLine("s2", 13)).toBeNull();
    expect(league.weekScale("s2", 16)).toBe(1);
    expect(league.weekScale("s1", 14)).toBe(1);
  });

  it("uses his expected points per game over the later weeks as his strength", () => {
    expect(league.laterLine("s2")).toBeCloseTo(wrPts, 5);
    // No rest-of-season line: the newest weekly line, as before.
    expect(league.laterLine("s1")).toBeCloseTo(computeLeagueFpts({ ...QB, pass_yd: 300 }, DEFAULT_SCORING, "QB"), 5);
  });

  it("gives a player with only a rest-of-season line a strength and that week's line, no draws", () => {
    expect(league.laterLine("s9")).toBeCloseTo(computeLeagueFpts(RB, DEFAULT_SCORING, "RB"), 5);
    expect(league.later("s9")).toBeNull();
    expect(league.weekLine("s9", 16)).toBeCloseTo(computeLeagueFpts(RB, DEFAULT_SCORING, "RB"), 5);
    expect(model.rosSize).toBe(2);
  });
});
