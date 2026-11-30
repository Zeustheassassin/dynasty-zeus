import { describe, expect, it } from "vitest";
import {
  coveringRuns, defaultLineupSource, expectedProjectionFpts, fullLiveWeeks, lastSettleAt, liveChance, LIVE_WEEK_COVERAGE, MIN_LIVE_WEEKS,
  modelProjectionRows, modelWeekLines, projectionChance, switchVerdict, type LineupModelDbRow,
} from "../../../lib/projections/lineupModel";
import { INACTIVES_OUT_MS } from "../../../lib/projections/availabilityModel";
import { computeLeagueFpts, DEFAULT_SCORING, recomputeConsensusFpts } from "../../../lib/helpers/scoring";
import type { HubRunMeta, WeekGrade } from "../../../lib/projections/hubRows";
import type { CompactGradeRow } from "../../../lib/projections/weekFinals";
import type { ProjectionRow, SleeperPlayer } from "../../../lib/types";

const K1 = "2026-12-06T18:00:00Z"; // the 1 pm game
const K2 = "2026-12-06T21:25:00Z"; // the 4 pm game
const runs: HubRunMeta[] = [
  { id: "r1", week: 13, kind: "routine", label: "routine", taken_at: "2026-12-06T12:50:00Z" },
  { id: "r2", week: 13, kind: "pre_kickoff", label: "pre", taken_at: "2026-12-06T16:50:00Z" },
];
const WR = { rec_tgt: 8, rec: 5, rec_yd: 70, rec_td: 0.5 };
const row = (over: Partial<LineupModelDbRow>): LineupModelDbRow => ({
  run_id: "r1", gsis_id: "g", sleeper_id: "s", name: "N", position: "WR", team: "AAA", opponent: "BBB", game_id: "G1", kickoff_at: K1,
  stats: WR, p_play: 1, calls: null, ...over,
});

describe("the week's model lines (stage 12)", () => {
  const rows: LineupModelDbRow[] = [
    // The 1 pm game: the routine save has two players, the pre-kickoff save (after it) only one: the other is out.
    row({ run_id: "r1", gsis_id: "a", sleeper_id: "1", p_play: 0.7 }),
    row({ run_id: "r1", gsis_id: "b", sleeper_id: "2" }),
    row({ run_id: "r2", gsis_id: "a", sleeper_id: "1", p_play: 0.98 }),
    // The 4 pm game: only in the routine save (the pre-kickoff save before it covers only... it, here not).
    row({ run_id: "r1", gsis_id: "c", sleeper_id: "3", team: "CCC", opponent: "DDD", game_id: "G2", kickoff_at: K2 }),
    // No Sleeper id: kept for the simulation only.
    row({ run_id: "r1", gsis_id: "d", sleeper_id: null, team: "CCC", opponent: "DDD", game_id: "G2", kickoff_at: K2 }),
    // A "sits" call: the calls line carries no stats and chance 0.
    row({ run_id: "r1", gsis_id: "e", sleeper_id: "5", team: "CCC", opponent: "DDD", game_id: "G2", kickoff_at: K2, calls: { play: "sits", fpts: 0, stats: {}, pPlay: 0 } }),
  ];
  const week = modelWeekLines(2026, 13, runs, rows, new Map([["r2", [{ sleeperId: "2", why: "Out (Sleeper)" }]]]));

  it("takes each game from the newest save that has it", () => {
    expect(week.lines.get("1")?.pPlay).toBe(0.98);
    expect(week.lines.get("1")?.savedAt).toBe(Date.parse(runs[1].taken_at));
    expect(week.lines.has("2")).toBe(false); // the newer save covering his game dropped him
    expect(week.ruledOut.get("2")).toBe("Out (Sleeper)");
    expect(week.lines.get("3")?.savedAt).toBe(Date.parse(runs[0].taken_at));
    expect(week.simLines.map((l) => l.gsis).sort()).toEqual(["a", "c", "d", "e"]);
    expect(week.takenAt).toBe(Date.parse(runs[1].taken_at));
  });

  it("applies the user's calls: the calls line, its chance, a badge, and plays / sits hold all week", () => {
    const e = week.lines.get("5")!;
    expect(e.stats).toEqual({});
    expect(e.pPlay).toBe(0);
    expect(e.fixedChance).toBe(true);
    expect(e.call).toBe("sits");
    expect(liveChance(e, Date.parse(K2) + 60_000)).toBe(0);
  });

  it("reads the chance to play: saved until the inactives, then plays unless a save after them has him out", () => {
    const base = { pPlay: 0.7, kickoffAt: Date.parse(K1), savedAt: Date.parse(runs[0].taken_at), fixedChance: false };
    const settle = Date.parse(K1) - INACTIVES_OUT_MS;
    expect(liveChance(base, settle - 1)).toBe(0.7);
    expect(liveChance(base, settle)).toBe(1);
    expect(liveChance({ ...base, pPlay: 0.1, savedAt: settle + 20 * 60_000 }, settle + 30 * 60_000)).toBe(0.1);
    expect(liveChance({ ...base, pPlay: 0.9, savedAt: settle + 20 * 60_000 }, settle + 30 * 60_000)).toBe(1);
    expect(liveChance({ ...base, kickoffAt: null }, settle + 1)).toBe(0.7);
  });

  it("finds the newest inactives time already passed", () => {
    const s1 = Date.parse(K1) - INACTIVES_OUT_MS, s2 = Date.parse(K2) - INACTIVES_OUT_MS;
    expect(lastSettleAt(week, s1 - 1)).toBe(0);
    expect(lastSettleAt(week, s1 + 5)).toBe(s1);
    expect(lastSettleAt(week, s2 + 5)).toBe(s2);
    expect(lastSettleAt(null, s2)).toBe(0);
  });

  it("turns lines into projection rows: line given he plays, expected = line × chance, any league's scoring", () => {
    const players = { 1: { player_id: "1", full_name: "Al Pha", position: "WR" } } as unknown as Record<string, SleeperPlayer>;
    const rows2 = modelProjectionRows(modelWeekLines(2026, 13, runs, [row({ gsis_id: "a", sleeper_id: "1", p_play: 0.5 })]), players, DEFAULT_SCORING);
    expect(rows2).toHaveLength(1);
    const r = rows2[0];
    expect(r.full_name).toBe("Al Pha");
    expect(r.sources).toEqual(["model"]);
    expect(r.fpts).toBeCloseTo(computeLeagueFpts(WR, DEFAULT_SCORING, "WR"), 1);
    const before = Date.parse(K1) - INACTIVES_OUT_MS - 1;
    expect(projectionChance(r, before)).toBe(0.5);
    expect(projectionChance({ model: null }, before)).toBe(1);
    expect(expectedProjectionFpts(r, DEFAULT_SCORING, before)).toBeCloseTo(r.fpts * 0.5, 1);
    // Another league's scoring is recomputed from the line (the model is a raw-stat source now).
    const halfPpr = { ...DEFAULT_SCORING, rec: 0.5 };
    expect(recomputeConsensusFpts(r, halfPpr)).toBeCloseTo(computeLeagueFpts(WR, halfPpr, "WR"), 1);
    // The consensus is untouched: no chance, recomputed as always.
    const consensus: ProjectionRow = { ...r, model: null, sources: ["sleeper"], sourceWeights: { sleeper: 1 } };
    expect(expectedProjectionFpts(consensus, DEFAULT_SCORING, before)).toBe(recomputeConsensusFpts(consensus, DEFAULT_SCORING));
  });
});

describe("which saves the lineup tools read", () => {
  it("takes, for each game, the newest save before its kickoff: a game played before this morning keeps its line", () => {
    const save = (id: string, kind: string, at: string): HubRunMeta => ({ id, week: 13, kind, label: id, taken_at: at });
    const saves = [
      save("thu-am", "routine", "2026-12-03T12:50:00Z"), save("thu-pre", "pre_kickoff", "2026-12-03T23:50:00Z"),
      save("sun-am", "routine", "2026-12-06T12:50:00Z"), save("sun-pre", "pre_kickoff", "2026-12-06T16:50:00Z"),
      save("retro", "retro", "2026-12-08T10:00:00Z"),
    ];
    const games = [
      { game_id: "TNF", kickoff_at: "2026-12-04T01:15:00Z" }, { game_id: "SUN1", kickoff_at: K1 }, { game_id: "SUN4", kickoff_at: K2 },
      { game_id: "NOKICK", kickoff_at: null },
    ];
    expect(coveringRuns(saves, games).map((r) => r.id)).toEqual(["thu-pre", "sun-pre"]);
    expect(coveringRuns(saves.slice(0, 2), games.slice(1, 3)).map((r) => r.id)).toEqual(["thu-pre"]);
    expect(coveringRuns([], games)).toEqual([]);
  });
});

describe("the switch rule (K4)", () => {
  const g = (id: string, pos: CompactGradeRow["pos"], a: number, model: number | undefined, blend: number): CompactGradeRow =>
    ({ id, name: id, pos, played: true, a, p: { blend, ...(model === undefined ? {} : { model }) } });
  // Four positions, the model one point closer than the consensus everywhere (overrides change single rows).
  const week = (w: number, over: Partial<Record<string, number | undefined>> = {}): WeekGrade => ({
    week: w,
    rows: [
      g("q", "QB", 20, "q" in over ? over.q : 19, 17),
      g("r", "RB", 12, "r" in over ? over.r : 11, 9),
      g("w", "WR", 14, "w" in over ? over.w : 13, 11),
      g("t", "TE", 8, "t" in over ? over.t : 7, 5),
    ],
  });

  it("counts only full live weeks (the model saved for most real starters before the games)", () => {
    const partial = week(12, { q: undefined, r: undefined, w: undefined });
    expect(LIVE_WEEK_COVERAGE).toBeGreaterThan(0.5);
    expect(fullLiveWeeks([partial, week(13)]).map((x) => x.week)).toEqual([13]);
  });

  it("needs MIN_LIVE_WEEKS full weeks, then switches when the model matches overall and at every position", () => {
    const three = [13, 14, 15].map((w) => week(w));
    const v3 = switchVerdict(2026, three);
    expect(v3.weeks).toEqual([13, 14, 15]);
    expect(v3.passes).toBe(false);
    expect(v3.behind).toEqual([]);
    const four = [13, 14, 15, 16].map((w) => week(w));
    expect(MIN_LIVE_WEEKS).toBe(4);
    const v4 = switchVerdict(2026, four);
    expect(v4.passes).toBe(true);
    expect(v4.model.ALL).toBeLessThan(v4.consensus.ALL!);
    expect(defaultLineupSource(null, v4)).toBe("model");
    expect(defaultLineupSource("consensus", v4)).toBe("consensus");
    expect(defaultLineupSource(null, null)).toBe("consensus");
  });

  it("stays on the consensus when the model is behind at one position", () => {
    const four = [13, 14, 15, 16].map((w) => week(w, { t: 2 })); // TE miss 6 vs 3
    const v = switchVerdict(2026, four);
    expect(v.passes).toBe(false);
    expect(v.behind).toContain("TE");
    expect(v.behind).not.toContain("QB");
  });
});
