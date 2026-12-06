// Tests for the Projections Hub's rows (prediction model stage 6, Hub v0): which saves a week ahead reads,
// each player's latest model line, finished weeks, league scoring, and the accuracy card's sources.

import { describe, it, expect } from "vitest";
import { DEFAULT_SCORING } from "@/lib/helpers/scoring";
import { RANGES_MODEL } from "@/lib/projections/rangesModel";
import {
  accuracyCard, calledGradedWeeks, callsChangedAny, callsGrade, columnMiss, finishedPlayers, hubRanges, latestOutsideSnapshot, liveGradedWeeks, liveRunsToRead,
  playerWeekRows, pointsFor, projectedShares, sourcesInAllWeeks, upcomingPlayers, weeklyMae, weekRuledOut,
  type HubRuledOut, type HubRunMeta, type ModelHubRow, type SourceHubRow, type WeekGrade,
} from "@/lib/projections/hubRows";
import { GRADED_SOURCES } from "@/lib/projections/weekFinals";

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

describe("a week under way: every game keeps its last line before kickoff (2026-12-06)", () => {
  const THU = "2026-12-11T01:15:00Z", EARLY = "2026-12-13T18:00:00Z", LATE = "2026-12-13T21:25:00Z", MON = "2026-12-15T01:15:00Z";
  const save = (id: string, kind: string, taken_at: string): HubRunMeta => ({ id, week: 14, kind, label: id, taken_at });
  const week: HubRunMeta[] = [
    save("thu-am", "routine", "2026-12-10T12:50:00Z"), save("thu-pre", "pre_kickoff", "2026-12-11T00:50:00Z"),
    save("fri", "routine", "2026-12-11T12:50:00Z"), save("sun", "routine", "2026-12-13T12:50:00Z"),
    save("sun-pre", "pre_kickoff", "2026-12-13T17:08:00Z"),
    // Asked for by hand between the early and the late games: it holds only the games still ahead.
    save("manual", "manual", "2026-12-13T20:15:00Z"),
  ];
  const monday = [...week, save("mon", "routine", "2026-12-14T12:50:00Z")];
  const kickoffs = [THU, EARLY, LATE, MON, null];
  const at = (kickoff_at: string) => ({ kickoff_at });
  const rows = [
    // T played Thursday; E plays early Sunday, L late, M on Monday. D was dropped on Friday; X was ruled out before the
    // late games (he is in the morning's saves and not in the one made at 2:15), and his teammate Y's line rose.
    mrow("thu-am", "T", "KC", 3, at(THU)), mrow("thu-pre", "T", "KC", 4, at(THU)),
    mrow("thu-pre", "E", "BUF", 5, at(EARLY)), mrow("sun", "E", "BUF", 6, at(EARLY)), mrow("sun-pre", "E", "BUF", 7, at(EARLY)),
    mrow("thu-pre", "L", "SF", 2, at(LATE)), mrow("sun-pre", "L", "SF", 4, at(LATE)), mrow("manual", "L", "SF", 8, at(LATE)),
    mrow("thu-pre", "D", "BUF", 9, at(EARLY)),
    mrow("sun", "X", "SF", 9, at(LATE)), mrow("sun-pre", "X", "SF", 9, at(LATE)),
    mrow("sun", "Y", "SF", 3, at(LATE)), mrow("sun-pre", "Y", "SF", 3, at(LATE)), mrow("manual", "Y", "SF", 6, at(LATE)),
    mrow("sun-pre", "M", "DAL", 1, at(MON)), mrow("manual", "M", "DAL", 2, at(MON)), mrow("mon", "M", "DAL", 3, at(MON)),
  ];
  const lines = (read: HubRunMeta[]) => {
    const ids = new Set(read.map((r) => r.id));
    return new Map(upcomingPlayers(read, rows.filter((r) => ids.has(r.run_id)), [], new Map()).map((p) => [p.sleeperId, p.lines.model!.stats.rec]));
  };

  it("reads the save before Thursday's kickoff beside the latest morning save on", () => {
    expect(liveRunsToRead(week, 14, kickoffs).map((r) => r.id)).toEqual(["thu-pre", "sun", "sun-pre", "manual"]);
    expect(liveRunsToRead(week, 14).map((r) => r.id)).toEqual(["sun", "sun-pre", "manual"]);
    expect(liveRunsToRead(monday, 14, kickoffs).map((r) => r.id)).toEqual(["thu-pre", "sun-pre", "manual", "mon"]);
  });

  it("a run made after the early games started leaves their lines as they were and moves the late games'", () => {
    const sunday = lines(liveRunsToRead(week, 14, kickoffs));
    expect(sunday.get("T")).toBe(4);
    expect(sunday.get("E")).toBe(7);
    expect(sunday.get("L")).toBe(8);
    expect(sunday.get("M")).toBe(2);
    // Dropped on Friday: Thursday night's save is read for Thursday's game only.
    expect(sunday.has("D")).toBe(false);
  });

  it("a player ruled out before his game loses his line, and his teammates show the lines projected without him", () => {
    const before = lines(liveRunsToRead(week.filter((r) => r.id !== "manual"), 14, kickoffs));
    expect([before.get("X"), before.get("Y")]).toEqual([9, 3]);
    const after = lines(liveRunsToRead(week, 14, kickoffs));
    expect(after.has("X")).toBe(false);
    expect(after.get("Y")).toBe(6);
  });

  it("lists who the model has out from each team's last save before its kickoff", () => {
    const out = (id: string, team: string): HubRuledOut => ({ id, team, pos: "WR", why: "inactive", name: id, sleeperId: id });
    const outs = new Map([
      ["thu-pre", [out("A", "KC"), out("D", "BUF")]], ["sun-pre", [out("D", "BUF"), out("old", "SF")]], ["manual", [out("old", "SF"), out("X", "SF")]],
    ]);
    const read = liveRunsToRead(week, 14, kickoffs);
    const ids = new Set(read.map((r) => r.id));
    const listed = weekRuledOut(read, rows.filter((r) => ids.has(r.run_id)), outs).map((o) => `${o.team} ${o.id}`);
    // Thursday's team from Thursday night, the early game from the save before it, the late game from the run at 2:15.
    expect(listed).toEqual(["KC A", "BUF D", "SF old", "SF X"]);
    expect(weekRuledOut(read, [], outs)).toEqual([]);
  });

  it("on Monday morning Sunday's players still have their last line before kickoff", () => {
    const mon = lines(liveRunsToRead(monday, 14, kickoffs));
    expect([mon.get("T"), mon.get("E"), mon.get("L"), mon.get("M")]).toEqual([4, 7, 8, 3]);
    // Out of the last save before his own kickoff: no older line comes back.
    expect(mon.has("X")).toBe(false);
    expect(mon.has("D")).toBe(false);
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

describe("your calls in the hub (stage 11)", () => {
  const read = liveRunsToRead(runs, 14);
  const model = [
    mrow("c", "1", "KC", 6, { calls: { role: { gsis: "g7", name: "Out Receiver" }, fpts: 16, stats: { rec: 8, rec_yd: 80 } } }),
    mrow("c", "2", "KC", 4, { calls: { teammates: ["P1"], fpts: 6, stats: { rec: 3, rec_yd: 30 } } }),
    mrow("c", "3", "KC", 2),
  ];
  const players = upcomingPlayers(read, model, [], games);
  const byId = new Map(players.map((p) => [p.sleeperId, p]));

  it("carries each model row's line with your calls as the model_calls line, the model's own beside it", () => {
    expect(byId.get("1")!.calls).toMatchObject({ role: { gsis: "g7", name: "Out Receiver" } });
    expect(pointsFor(byId.get("1")!, "model_calls", DEFAULT_SCORING)).toBe(16);
    expect(pointsFor(byId.get("1")!, "model", DEFAULT_SCORING)).toBe(12);
    expect(byId.get("3")!.lines.model_calls).toBeUndefined();
    expect(callsChangedAny(players, DEFAULT_SCORING)).toBe(true);
    expect(callsChangedAny([byId.get("3")!], DEFAULT_SCORING)).toBe(false);
  });

  it("gives a player his projected share of the targets the model gives his team's listed players", () => {
    // Targets aren't in these lines; carry them in.
    const withTargets = players.map((p) => ({ ...p, lines: { ...p.lines, model: { stats: { ...p.lines.model!.stats, rec_tgt: Number(p.sleeperId) * 2 }, fpts: null } } }));
    const one = withTargets.find((p) => p.sleeperId === "1")!;
    expect(projectedShares(withTargets, one).tgt).toBeCloseTo(2 / 12);
    expect(projectedShares(withTargets, one).carry).toBeNull();
  });
});

describe("the player page (stage 11)", () => {
  const finals = new Map<number, SourceHubRow[]>([
    [12, [
      { source: "model_retro", sleeper_id: "1", name: "P1", position: "WR", team: "KC", fpts: null, stats: { rec: 5, rec_yd: 50 } },
      { source: "sleeper", sleeper_id: "1", name: "P1", position: "WR", team: "KC", fpts: null, stats: { rec: 4, rec_yd: 40 } },
    ]],
    [13, [
      { source: "model", sleeper_id: "1", name: "P1", position: "WR", team: "KC", fpts: null, stats: { rec: 6, rec_yd: 60 } },
      { source: "model_retro", sleeper_id: "1", name: "P1", position: "WR", team: "KC", fpts: null, stats: { rec: 9, rec_yd: 90 } },
      { source: "model_calls", sleeper_id: "1", name: "P1", position: "WR", team: "KC", fpts: null, stats: { rec: 7, rec_yd: 70 } },
      { source: "sleeper", sleeper_id: "1", name: "P1", position: "WR", team: "KC", fpts: null, stats: { rec: 5, rec_yd: 50 } },
    ]],
  ]);
  const actuals = new Map<number, { position: string; team: string | null; stats: Record<string, number> }>([
    [12, { position: "WR", team: "KC", stats: { rec: 7, rec_yd: 70, off_snp: 50 } }],
    [13, { position: "WR", team: "KC", stats: { rec: 4, rec_yd: 40, off_snp: 50 } }],
    [14, { position: "WR", team: "KC", stats: { off_snp: 0 } }],
  ]);
  const rows = playerWeekRows(finals, actuals, "WR", DEFAULT_SCORING);

  it("scores every graded week: the live model where it was saved, else the retro run", () => {
    expect(rows.map((r) => [r.week, r.played, r.model, r.live])).toEqual([[12, true, 10, false], [13, true, 12, true], [14, false, null, false]]);
    expect(rows[1].points).toMatchObject({ actual: 8, model_calls: 14, model_retro: 18, sleeper: 10 });
    expect(rows[0].points.blend).toBeCloseTo(8);
  });

  it("averages a column's miss over the weeks he played", () => {
    expect(columnMiss(rows, (r) => r.model)).toEqual({ n: 2, mae: (4 + 4) / 2 });
    expect(columnMiss(rows, (r) => r.points.espn)).toBeNull();
  });
});

describe("the report card's extras (stage 11)", () => {
  const grades: WeekGrade[] = [
    { week: 13, rows: [
      { id: "1", name: null, pos: "WR", played: true, a: 10, p: { sleeper: 15, model: 12, model_calls: 11 }, k: "r" },
      { id: "2", name: null, pos: "WR", played: true, a: 8, p: { sleeper: 9, model: 8, model_calls: 6 }, k: "t" },
      { id: "3", name: null, pos: "WR", played: false, a: 0, p: { sleeper: 6, model: 0, model_calls: 7 }, k: "p" },
      { id: "4", name: null, pos: "WR", played: true, a: 5, p: { sleeper: 6, model: 6, model_calls: 0 }, k: "s" },
      { id: "5", name: null, pos: "WR", played: true, a: 6, p: { sleeper: 7, model: 6, model_calls: 6 } },
    ] },
    { week: 14, rows: [{ id: "1", name: null, pos: "WR", played: true, a: 9, p: { sleeper: 10, model: 9, model_calls: 9 } }] },
  ];

  it("grades your calls on the rows they changed, and the plays / sits calls right or wrong", () => {
    expect(calledGradedWeeks(grades).map((g) => g.week)).toEqual([13]);
    const g = callsGrade(grades)!;
    expect(g.n).toBe(3);
    expect(g.model).toBeCloseTo((2 + 0 + 1) / 3);
    expect(g.yours).toBeCloseTo((1 + 2 + 5) / 3);
    expect([g.yoursCloser, g.modelCloser]).toEqual([1, 2]);
    expect(g.plays).toEqual({ right: 0, wrong: 1 });
    expect(g.sits).toEqual({ right: 0, wrong: 1 });
    expect(callsGrade([grades[1]])).toBeNull();
  });

  it("gives each week's top-200 miss by source", () => {
    const weekly = weeklyMae(2026, grades, [GRADED_SOURCES.model, GRADED_SOURCES.sleeper]);
    expect(weekly.map((w) => w.week)).toEqual([13, 14]);
    expect(weekly[1].mae.model).toBe(0);
    expect(weekly[1].mae.sleeper).toBe(1);
  });
});
