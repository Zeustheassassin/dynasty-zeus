// Model vs consensus outliers (2026-12-09): who counts as one a week ahead and in a graded week, the grade (whose line
// was closer), the tally (where the real points landed between the two lines, and when it names a side), the groups,
// and the weeks-left comparison with Sleeper's weekly projections.
import { describe, it, expect } from "vitest";
import {
  aheadOutliers, gradedOutliers, gradedWeekKind, outlierGroups, seasonOutliers, tallyOutliers, weeksLeftOutliers,
  MIN_TO_READ, OUTLIER_GAP, TOP_PLAYERS, type Outlier,
} from "@/lib/projections/outliers";
import type { HubPlayer, WeekGrade } from "@/lib/projections/hubRows";
import type { RosRow } from "@/lib/projections/outlook";
import type { CompactGradeRow } from "@/lib/projections/weekFinals";
import type { ReportPosition } from "@/lib/projections/reportCard";

// A line worth exactly `pts` in PPR with the TE bonus: rushing yards for a QB, receiving yards (no catches) otherwise.
const line = (pos: string, pts: number): Record<string, number> => (pos === "QB" ? { rush_yd: pts * 10 } : { rec_yd: pts * 10 });

function hub(id: string, pos: ReportPosition, model: number | null, consensus: number | null, pPlay: number | null = 1): HubPlayer {
  return {
    sleeperId: id, gsis: `g${id}`, name: `Player ${id}`, pos, team: "KC", opponent: "LV", gameId: "g", kickoffAt: null, tier: 1, vegas: true, pffBehind: false,
    pPlay, calls: null,
    lines: {
      ...(model == null ? {} : { model: { stats: line(pos, model), fpts: null } }),
      ...(consensus == null ? {} : { sleeper: { stats: line(pos, consensus), fpts: null } }),
    },
  };
}

const graded = (id: string, pos: ReportPosition, p: Record<string, number>, a: number, played = true): CompactGradeRow => ({ id, name: `Player ${id}`, pos, played, a, p });

describe("aheadOutliers", () => {
  it("lists the players both project whose lines are 3 or more apart, the widest first", () => {
    const out = aheadOutliers(14, [
      hub("a", "WR", 10, 14.5), hub("b", "RB", 12, 9), hub("c", "WR", 10, 12.9),
      // Only one of them projects him: a call on who plays, not a gap in points.
      hub("d", "WR", 11, null), hub("e", "TE", null, 9), hub("f", "WR", 8, 0),
    ]);
    expect(out.map((o) => o.id)).toEqual(["a", "b"]);
    expect(out[0]).toMatchObject({ week: 14, model: 10, consensus: 14.5, gap: -4.5, lean: "lower", team: "KC", opponent: "LV", pPlay: 1, kind: null, grade: null });
    expect(out[1]).toMatchObject({ gap: 3, lean: "higher" });
    expect(OUTLIER_GAP).toBe(3);
  });

  it("reads the model's own line, never the line with the user's calls", () => {
    const p = hub("a", "WR", 10, 11);
    p.lines.model_calls = { stats: line("WR", 20), fpts: 20 };
    expect(aheadOutliers(14, [p])).toEqual([]);
  });

  it("marks his position's top players by the average of the two lines", () => {
    // Thirteen QBs, the model 4 under the consensus on each: the 13th by the average isn't a top player.
    const qbs = Array.from({ length: TOP_PLAYERS.QB + 1 }, (_, i) => hub(`q${i}`, "QB", 30 - i, 34 - i));
    const out = aheadOutliers(14, qbs);
    expect(out).toHaveLength(13);
    expect(out.filter((o) => o.top).map((o) => o.id).sort()).toEqual(qbs.slice(0, 12).map((p) => p.sleeperId).sort());
    expect(out.find((o) => o.id === "q12")!.top).toBe(false);
  });
});

describe("gradedWeekKind", () => {
  it("is live when the live model covers the week, retro when it was saved for a game or two only", () => {
    const row = (i: number, p: Record<string, number>) => graded(String(i), "WR", p, 5);
    const live = Array.from({ length: 10 }, (_, i) => row(i, { blend: 8, model: 9, model_retro: 9 }));
    expect(gradedWeekKind(live)).toBe("live");
    // Monday night only was saved live (week 12 of 2026: 27 of 422).
    const monday = Array.from({ length: 10 }, (_, i) => row(i, i === 0 ? { blend: 8, model: 9, model_retro: 9 } : { blend: 8, model_retro: 9 }));
    expect(gradedWeekKind(monday)).toBe("retro");
    expect(gradedWeekKind([row(1, { blend: 8, sleeper: 8 })])).toBeNull();
  });
});

describe("gradedOutliers", () => {
  const liveWeek: WeekGrade = { week: 13, rows: [
    graded("a", "RB", { blend: 17, model: 12.5, model_retro: 16 }, 19),
    graded("b", "TE", { blend: 8, model: 12, model_retro: 9 }, 11),
    graded("c", "WR", { blend: 10, model: 14, model_retro: 14 }, 12),
    graded("d", "RB", { blend: 0.5, model: 3.7 }, 0, false),
    // The live model had no line for him (it had him out): the retro line doesn't stand in.
    graded("e", "WR", { blend: 12, model_retro: 5 }, 9),
    graded("f", "WR", { blend: 9, model: 10 }, 9),
  ] };

  it("grades a live week on the line saved before the games", () => {
    const week = gradedOutliers(liveWeek)!;
    expect(week.kind).toBe("live");
    expect(week.outliers.map((o) => o.id)).toEqual(["a", "b", "c", "d"]);
    const [a, b, c, d] = week.outliers;
    expect(a).toMatchObject({ model: 12.5, consensus: 17, gap: -4.5, lean: "lower", kind: "live", grade: { played: true, actual: 19, closer: "consensus" } });
    expect(b.grade).toEqual({ played: true, actual: 11, closer: "model" });
    expect(c.grade!.closer).toBe("tie");
    // Points are given he plays: an outlier who didn't isn't graded.
    expect(d.grade).toEqual({ played: false, actual: 0, closer: null });
  });

  it("reads a week before the model went live on the retro line", () => {
    const week = gradedOutliers({ week: 5, rows: [graded("a", "WR", { blend: 14, model_retro: 10 }, 15), graded("b", "WR", { blend: 9, model_retro: 10 }, 9)] })!;
    expect(week.kind).toBe("retro");
    expect(week.outliers).toHaveLength(1);
    expect(week.outliers[0]).toMatchObject({ id: "a", model: 10, kind: "retro", grade: { closer: "consensus" } });
  });

  it("takes a missing name from the directory, and skips a week with no model line", () => {
    const nameless: WeekGrade = { week: 5, rows: [{ ...graded("77", "WR", { blend: 14, model_retro: 10 }, 15), name: null }] };
    expect(gradedOutliers(nameless, new Map([["77", "Found Name"]]))!.outliers[0].name).toBe("Found Name");
    expect(gradedOutliers({ week: 2, rows: [graded("a", "WR", { blend: 14, sleeper: 14 }, 15)] })).toBeNull();
    expect(seasonOutliers([liveWeek, { week: 2, rows: [graded("a", "WR", { blend: 14 }, 15)] }, nameless]).map((w) => w.week)).toEqual([5, 13]);
  });
});

function outlier(id: string, model: number, consensus: number, actual: number | null, extra: Partial<Outlier> = {}): Outlier {
  const m = actual == null ? 0 : Math.abs(model - actual), c = actual == null ? 0 : Math.abs(consensus - actual);
  return {
    id, name: id, pos: "WR", week: 13, team: null, opponent: null, model, consensus, gap: model - consensus, lean: model > consensus ? "higher" : "lower", top: false, pPlay: null, kind: "live",
    grade: actual == null ? { played: false, actual: 0, closer: null } : { played: true, actual, closer: m === c ? "tie" : m < c ? "model" : "consensus" },
    ...extra,
  };
}

describe("tallyOutliers", () => {
  it("counts who was closer, each side's miss, and where the real points landed between the lines", () => {
    // The first landed 3 of the 4 points toward the consensus, the second 1 of 4: halfway over the two.
    const t = tallyOutliers([outlier("a", 10, 14, 13), outlier("b", 12, 8, 11), outlier("c", 9, 5, null)]);
    expect(t).toMatchObject({ n: 2, sat: 1, modelCloser: 1, consensusCloser: 1, ties: 0, modelMiss: 2, consensusMiss: 2, model: 11, consensus: 11, actual: 12, read: "open" });
    expect(t.toward).toBeCloseTo(0.5, 10);
    expect(t.towardSe).toBeCloseTo(0.25, 10);
  });

  it("goes past either end when the real points land beyond both lines", () => {
    expect(tallyOutliers([outlier("a", 10, 14, 18)]).toward).toBeCloseTo(2, 10);
    expect(tallyOutliers([outlier("a", 10, 14, 6)]).toward).toBeCloseTo(-1, 10);
    expect(tallyOutliers([outlier("a", 10, 14, 6)]).towardSe).toBeNull();
  });

  it("names a side only with enough graded and a landing clear of halfway", () => {
    const many = (n: number, actual: (i: number) => number) => Array.from({ length: n }, (_, i) => outlier(`o${i}`, 10, 14, actual(i)));
    // On the consensus's line but for a point of noise either way.
    const toConsensus = (i: number) => 14 + (i % 2 ? 1 : -1);
    expect(tallyOutliers(many(MIN_TO_READ, toConsensus)).read).toBe("consensus");
    expect(tallyOutliers(many(MIN_TO_READ - 1, toConsensus)).read).toBe("open");
    expect(tallyOutliers(many(MIN_TO_READ, (i) => 10 + (i % 2 ? 1 : -1))).read).toBe("model");
    // Halfway on average, or far too noisy to say: nobody is named.
    expect(tallyOutliers(many(MIN_TO_READ, (i) => 12 + (i % 2 ? 1 : -1))).read).toBe("open");
    expect(tallyOutliers(many(MIN_TO_READ, (i) => 14 + (i % 2 ? 30 : -30))).read).toBe("open");
    expect(tallyOutliers([]).toward).toBeNull();
  });
});

describe("outlierGroups", () => {
  it("splits by which way the model leaned, for the top players and by position, dropping empty groups", () => {
    const groups = outlierGroups([
      outlier("a", 10, 14, 13, { top: true }), outlier("b", 12, 8, 11), outlier("c", 20, 25, 26, { pos: "QB", top: true }), outlier("d", 9, 5, null, { pos: "TE" }),
    ]);
    expect(groups.map((g) => g.id)).toEqual(["all", "lower", "higher", "top:lower", "QB:lower", "WR:lower", "WR:higher"]);
    expect(groups[0].tally).toMatchObject({ n: 3, sat: 1 });
    expect(groups.find((g) => g.id === "top:lower")).toMatchObject({ label: "Top players, model lower", lean: "lower", tally: { n: 2, consensusCloser: 2 } });
    expect(groups.find((g) => g.id === "WR:higher")!.label).toBe("WR, model higher");
    // Nothing graded at all: the first row still stands.
    expect(outlierGroups([]).map((g) => g.id)).toEqual(["all"]);
  });
});

describe("weeksLeftOutliers", () => {
  const ros = (id: string, pos: RosRow["pos"], weeks: Array<[number, number, number]>): RosRow => ({
    gsis: `g${id}`, sleeperId: id, name: `Player ${id}`, pos, team: "KC", played: null,
    weeks: weeks.map(([w, p, pts]) => ({ w, opp: "LV", p, st: line(pos, pts) })),
  });
  const sleeperWeek = (lines: Record<string, number>) => Object.fromEntries(Object.entries(lines).map(([id, pts]) => [id, { position: "WR", stats: line("WR", pts) }]));

  it("compares points a game he plays over the weeks both have", () => {
    const rows = [
      // 15 a game on the model (chances 0.9 and 0.8), 22 on Sleeper.
      ros("star", "WR", [[14, 0.9, 15], [15, 0.8, 15], [16, 0.9, 15]]),
      ros("close", "WR", [[14, 0.9, 10], [15, 0.9, 10]]),
      // The model has him unlikely to play: a call on who plays.
      ros("hurt", "WR", [[14, 0.1, 12], [15, 0.2, 12]]),
      // Sleeper projects him in week 15 only (back from injury); his line there is what counts.
      ros("back", "WR", [[14, 0.6, 11], [15, 0.9, 11]]),
      ros("unlisted", "WR", [[14, 0.9, 9]]),
    ];
    const out = weeksLeftOutliers(rows, {
      14: sleeperWeek({ star: 22, close: 11, hurt: 2 }), 15: sleeperWeek({ star: 22, close: 12, hurt: 2, back: 6 }),
      // Week 17 loaded from Sleeper but the model's save doesn't reach it; week 16 didn't load.
      17: sleeperWeek({ star: 22 }),
    });
    expect(out.weeks).toEqual([14, 15]);
    expect(out.rows.map((r) => r.id)).toEqual(["star", "back"]);
    expect(out.rows[0]).toMatchObject({ model: 15, consensus: 22, gap: -7, lean: "lower", consensusGames: 2, top: true });
    expect(out.rows[0].games).toBeCloseTo(1.7, 10);
    expect(out.rows[1]).toMatchObject({ model: 11, consensus: 6, gap: 5, lean: "higher", consensusGames: 1 });
  });

  it("has nothing to compare when no week loaded", () => {
    expect(weeksLeftOutliers([ros("a", "WR", [[14, 1, 10]])], {})).toEqual({ weeks: [], rows: [] });
  });
});
