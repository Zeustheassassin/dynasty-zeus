// Tests for the Projections Hub's rows (prediction model stage 6, Hub v0): which saves a week ahead reads,
// each player's latest model line, finished weeks, league scoring, and the accuracy card's sources.

import { describe, it, expect } from "vitest";
import { DEFAULT_SCORING } from "@/lib/helpers/scoring";
import { RANGES_MODEL } from "@/lib/projections/rangesModel";
import {
  accuracyCard, finishedPlayers, hubRanges, latestOutsideSnapshot, liveGradedWeeks, liveRunsToRead, pointsFor, sourcesInAllWeeks, upcomingPlayers,
  type HubRunMeta, type ModelHubRow, type SourceHubRow, type WeekGrade,
} from "@/lib/projections/hubRows";

const runs: HubRunMeta[] = [
  { id: "a", week: 14, kind: "routine", label: "routine:2026-12-07", taken_at: "2026-12-07T12:50:00Z" },
  { id: "b", week: 14, kind: "routine", label: "routine:2026-12-08", taken_at: "2026-12-08T12:50:00Z" },
  { id: "c", week: 14, kind: "pre_kickoff", label: "pre_kickoff:x", taken_at: "2026-12-11T00:50:00Z" },
  { id: "r", week: 13, kind: "retro", label: "retro", taken_at: "2026-12-09T13:50:00Z" },
  { id: "z", week: 15, kind: "routine", label: "routine:2026-12-15", taken_at: "2026-12-15T12:50:00Z" },
];

const mrow = (run_id: string, sleeper_id: string, team: string, rec: number, over: Partial<ModelHubRow> = {}): ModelHubRow => ({
  run_id, gsis_id: `g${sleeper_id}`, sleeper_id, name: `P${sleeper_id}`, position: "WR", team, opponent: null, kickoff_at: null, tier: 1,
  stats: { rec, rec_yd: rec * 10 }, stats_alone: null, vegas: true, pff_behind: false, ...over,
});
const games = new Map([["KC", { opponent: "LV", kickoffAt: "2026-12-11T01:15:00Z" }], ["LV", { opponent: "KC", kickoffAt: "2026-12-11T01:15:00Z" }]]);

describe("which saves a week ahead reads", () => {
  it("takes the latest routine save and every save after it, oldest first", () => {
    expect(liveRunsToRead(runs, 14).map((r) => r.id)).toEqual(["b", "c"]);
    expect(liveRunsToRead(runs, 13)).toEqual([]);
  });

  it("shows the latest outside save that isn't an after-the-week backfill", () => {
    const snaps = [
      { id: "s1", week: 14, kind: "routine", taken_at: "2026-12-08T12:40:00Z" },
      { id: "s2", week: 14, kind: "pre_kickoff", taken_at: "2026-12-11T00:40:00Z" },
      { id: "s3", week: 14, kind: "backfill", taken_at: "2026-12-15T12:40:00Z" },
    ];
    expect(latestOutsideSnapshot(snaps, 14)!.id).toBe("s2");
    expect(latestOutsideSnapshot(snaps.filter((s) => s.kind === "backfill"), 14)!.id).toBe("s3");
    expect(latestOutsideSnapshot(snaps, 15)).toBeNull();
  });
});

describe("upcomingPlayers", () => {
  const read = liveRunsToRead(runs, 14);
  const model = [mrow("b", "1", "KC", 5), mrow("c", "1", "KC", 6, { stats_alone: { rec: 5.5, rec_yd: 50 } }), mrow("b", "2", "LV", 3), mrow("a", "9", "KC", 9)];
  const outside: SourceHubRow[] = [
    { source: "sleeper", sleeper_id: "1", name: "Player One", position: "WR", team: "KC", fpts: null, stats: { rec: 5, rec_yd: 55 } },
    { source: "fantasypros", sleeper_id: "1", name: "Player One", position: "WR", team: "KC", fpts: 12, stats: {} },
    { source: "espn", sleeper_id: "3", name: "Player Three", position: "TE", team: "LV", fpts: 8, stats: { rec: 3, rec_yd: 30 } },
    { source: "sleeper", sleeper_id: "4", name: "K", position: "K", team: "LV", fpts: 8, stats: {} },
  ];
  const players = upcomingPlayers(read, model, outside, games);
  const byId = new Map(players.map((p) => [p.sleeperId, p]));

  it("keeps each player's latest model line, the alone line beside it, and every outside source", () => {
    const one = byId.get("1")!;
    expect(one.lines.model!.stats).toEqual({ rec: 6, rec_yd: 60 });
    expect(one.lines.model_alone!.stats).toEqual({ rec: 5.5, rec_yd: 50 });
    expect(one.lines.sleeper!.stats.rec_yd).toBe(55);
    expect(one.lines.fantasypros!.fpts).toBe(12);
    expect(one).toMatchObject({ opponent: "LV", gsis: "g1", tier: 1, vegas: true });
    // No alone line saved: model_alone repeats the model.
    expect(byId.get("2")!.lines.model_alone!.stats).toEqual({ rec: 3, rec_yd: 30 });
  });

  it("ignores saves before the latest routine one and positions the model doesn't grade", () => {
    expect(byId.has("9")).toBe(false);
    expect(byId.has("4")).toBe(false);
    expect(byId.get("3")!.name).toBe("Player Three");
  });

  it("scores with the league's rules, the consensus rebuilt the app's way", () => {
    const one = byId.get("1")!;
    expect(pointsFor(one, "model", DEFAULT_SCORING)).toBe(12);
    expect(pointsFor(one, "model", { ...DEFAULT_SCORING, rec: 0.5 })).toBe(9);
    // RotoWire 10.5 (weight 0.15) and FantasyPros 12 × 1 (0.35).
    expect(pointsFor(one, "blend", DEFAULT_SCORING)).toBeCloseTo((10.5 * 0.15 + 12 * 0.35) / 0.5, 1);
    expect(pointsFor(one, "espn", DEFAULT_SCORING)).toBeNull();
  });
});

describe("hubRanges (stage 10)", () => {
  it("simulates the model's lines game by game with the league's scoring; a player without a model game has none", () => {
    const line = { rec_tgt: 9, rec: 6, rec_yd: 80, rec_td: 0.5 };
    const qb = { pass_att: 34, pass_cmp: 22, pass_yd: 240, pass_td: 1.6, pass_int: 0.7, rush_att: 3, rush_yd: 12 };
    const rows = [
      mrow("b", "1", "KC", 6, { game_id: "2026_14_LV_KC", stats: line }),
      mrow("b", "2", "LV", 6, { game_id: "2026_14_LV_KC", stats: line, p_play: 0.6 }),
      mrow("b", "3", "KC", 6, { game_id: "2026_14_LV_KC", position: "QB", stats: qb }),
      mrow("b", "4", "LV", 6, { game_id: "2026_14_LV_KC", position: "QB", stats: qb }),
      mrow("b", "5", "KC", 6, { stats: line }),
    ];
    const players = upcomingPlayers(runs.filter((r) => r.id === "b"), rows, [{ source: "sleeper", sleeper_id: "77", name: "Outside Only", position: "WR", team: "KC", fpts: 9, stats: { rec: 4 } }], games);
    expect(players.find((p) => p.sleeperId === "1")!.gameId).toBe("2026_14_LV_KC");
    const ranges = hubRanges(RANGES_MODEL, players, DEFAULT_SCORING, 600);
    expect([...ranges.keys()].sort()).toEqual(["1", "2", "3", "4"]);
    const r = ranges.get("1")!;
    expect(r.p20).toBeLessThan(r.p80);
    expect(r.mean).toBeCloseTo(6 + 8 + 3, 0);
    // Half-PPR scores the same draws lower.
    expect(hubRanges(RANGES_MODEL, players, { ...DEFAULT_SCORING, rec: 0.5 }, 600).get("1")!.mean).toBeCloseTo(r.mean - 3, 0);
    // Given he plays: a 60% chance doesn't cut his range.
    expect(ranges.get("2")!.mean).toBeGreaterThan(15);
  });
});

describe("finishedPlayers", () => {
  it("joins each source's final with the real line, naming actual-only players from the directory", () => {
    const finals: SourceHubRow[] = [
      { source: "model", sleeper_id: "1", name: "P1", position: "WR", team: "KC", fpts: 12, stats: { rec: 6, rec_yd: 60 } },
      { source: "model_retro", sleeper_id: "1", name: "P1", position: "WR", team: "KC", fpts: 13, stats: { rec: 6, rec_yd: 70 } },
    ];
    const actuals: Array<{ sleeper_id: string; position: string; team: string | null; stats: Record<string, number> }> = [
      { sleeper_id: "1", position: "WR", team: "KC", stats: { rec: 8, rec_yd: 110 } },
      { sleeper_id: "5", position: "RB", team: "LV", stats: { rush_yd: 40 } },
    ];
    const players = finishedPlayers(finals, actuals, games, new Map([["5", "Five Back"]]));
    const one = players.find((p) => p.sleeperId === "1")!;
    expect(pointsFor(one, "actual", DEFAULT_SCORING)).toBe(19);
    expect(pointsFor(one, "model_retro", DEFAULT_SCORING)).toBe(13);
    expect(players.find((p) => p.sleeperId === "5")).toMatchObject({ name: "Five Back", pos: "RB", opponent: "KC" });
  });
});

describe("accuracy", () => {
  const grades: WeekGrade[] = [
    { week: 12, rows: [
      { id: "1", name: null, pos: "WR", played: true, a: 20, p: { sleeper: 15, blend: 14, model_retro: 18 } },
      { id: "2", name: null, pos: "WR", played: true, a: 5, p: { sleeper: 9, blend: 10, model_retro: 6 } },
    ] },
    { week: 13, rows: [
      { id: "1", name: null, pos: "WR", played: true, a: 10, p: { sleeper: 15, blend: 14, model_retro: 13, model: 12 } },
      { id: "2", name: null, pos: "WR", played: true, a: 8, p: { sleeper: 9, blend: 10, model_retro: 7, model: 8 } },
    ] },
  ];

  it("grades only the sources every week in the scope has", () => {
    expect(sourcesInAllWeeks(grades, ["model", "model_retro", "sleeper", "blend"]).map((s) => s.id)).toEqual(["model_retro", "sleeper", "blend"]);
    expect(liveGradedWeeks(grades).map((g) => g.week)).toEqual([13]);
    expect(sourcesInAllWeeks(liveGradedWeeks(grades), ["model", "sleeper"]).map((s) => s.id)).toEqual(["model", "sleeper"]);
  });

  it("builds one card over the weeks", () => {
    const card = accuracyCard(2026, grades, sourcesInAllWeeks(grades, ["model_retro", "sleeper"]))!;
    const all = card.slices.find((s) => s.group == null && !s.position && !s.tier && !s.cohort)!;
    expect(all.n).toBe(4);
    expect(all.grades.model_retro.mae).toBeCloseTo((2 + 1 + 3 + 1) / 4);
    expect(all.grades.sleeper.mae).toBeCloseTo((5 + 4 + 5 + 1) / 4);
    expect(accuracyCard(2026, [], [])).toBeNull();
  });
});
