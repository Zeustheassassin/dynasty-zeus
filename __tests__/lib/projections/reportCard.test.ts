import { describe, it, expect } from "vitest";
import {
  buildReportCard, calibrationBuckets, tiersFor, findBreakouts, formatReportCard, gradeBreakouts, headToHead, pointAccuracy,
  relevantRows, spearman, type GradedSource, type GradeRow, type GradeSlice, type ReportPosition,
} from "@/lib/projections/reportCard";

const A: GradedSource = { id: "a", label: "A", missingAsZero: true };
const B: GradedSource = { id: "b", label: "B", missingAsZero: true };
const P: GradedSource = { id: "p", label: "Partial", missingAsZero: false };

const row = (over: Omit<Partial<GradeRow>, "actual"> & { id: string; actual?: number; a?: number; b?: number; p?: number }): GradeRow => {
  const { id, actual = 0, a, b, p, ...rest } = over;
  const proj: GradeRow["proj"] = {};
  if (a != null) proj.a = { fpts: a };
  if (b != null) proj.b = { fpts: b };
  if (p != null) proj.p = { fpts: p };
  return {
    season: 2025, week: 1, playerId: id, position: "WR" as ReportPosition, played: true,
    actual: { fpts: actual, stats: {} }, proj, ...rest,
  };
};

describe("pointAccuracy", () => {
  it("MAE, RMSE, bias and the calibration line real = a + b × projection", () => {
    const acc = pointAccuracy([{ p: 10, a: 12 }, { p: 20, a: 17 }, { p: 30, a: 22 }]);
    expect(acc.mae).toBeCloseTo((2 + 3 + 8) / 3, 10);
    expect(acc.bias).toBeCloseTo((-2 + 3 + 8) / 3, 10);
    expect(acc.rmse).toBeCloseTo(Math.sqrt((4 + 9 + 64) / 3), 10);
    expect(acc.slope).toBeCloseTo(0.5, 10); // too aggressive: real rises half as fast
    expect(acc.intercept).toBeCloseTo(7, 10);
    expect(acc.r).toBeCloseTo(1, 10);
    expect(pointAccuracy([]).n).toBe(0);
  });

  it("spearman ranks with ties", () => {
    expect(spearman([1, 2, 3, 4], [10, 20, 30, 40])).toBeCloseTo(1, 10);
    expect(spearman([1, 2, 3, 4], [40, 30, 20, 10])).toBeCloseTo(-1, 10);
    expect(spearman([1, 1], [1, 2])).toBeNull();
  });

  it("calibration buckets: below 0 joins the first, 24+ is one open bucket", () => {
    const b = calibrationBuckets([{ p: -1, a: 2 }, { p: 2, a: 4 }, { p: 25, a: 20 }, { p: 40, a: 30 }]);
    expect(b).toEqual([
      { from: 0, to: 3, n: 2, meanProj: 0.5, meanActual: 3 },
      { from: 24, to: null, n: 2, meanProj: 32.5, meanActual: 25 },
    ]);
  });
});

describe("relevantRows", () => {
  it("is every player who played by default, the waiver wire included", () => {
    const rows = [
      row({ id: "1", a: 20, b: 1, actual: 5 }),
      row({ id: "2", actual: 22 }), // nobody projected him: still graded (0 for every full source)
      row({ id: "3", a: 30, b: 30, played: false }),
    ];
    expect(relevantRows(rows, [A, B]).map((r) => r.playerId)).toEqual(["1", "2"]);
  });

  it("with a cap takes each source's top picks among players who played, never picks by real points", () => {
    const rows = [
      row({ id: "1", a: 20, b: 1, actual: 5 }),
      row({ id: "2", a: 1, b: 18, actual: 4 }),
      row({ id: "3", a: 2, b: 2, actual: 40 }), // boomed, nobody projected him: out
      row({ id: "4", a: 30, b: 30, played: false }), // didn't play: out
    ];
    const ids = relevantRows(rows, [A, B], { QB: 1, RB: 1, WR: 1, TE: 1 }).map((r) => r.playerId);
    expect(ids).toEqual(["1", "2"]);
  });
});

describe("headToHead", () => {
  it("counts only the start/sit calls two sources split, inside the band", () => {
    const rows = [
      row({ id: "1", a: 12, b: 10, actual: 15 }),
      row({ id: "2", a: 10, b: 12, actual: 9 }), // 1 vs 2: split, A right
      row({ id: "3", a: 30, b: 31, actual: 0 }), // vs 1 or 2: both agree → not counted
    ];
    expect(headToHead(rows, [A, B], 4)).toEqual([{ a: "a", b: "b", pairs: 1, aWon: 1 }]);
    expect(headToHead(rows, [A, B], 0.5)[0].pairs).toBe(1); // the pair's averages are 11 and 11
  });
});

describe("breakouts", () => {
  // Weeks 1–3: 3 targets, 3 points. Weeks 4–8: 10 targets, 12 points.
  const season = (projA: number[], projB: number[]): GradeRow[] =>
    [1, 2, 3, 4, 5, 6, 7, 8].map((week, i) => ({
      season: 2025, week, playerId: "9", name: "Jump", position: "WR", played: true,
      actual: week <= 3 ? { fpts: 3, stats: { rec_tgt: 3 } } : { fpts: 12, stats: { rec_tgt: 10 } },
      proj: { a: { fpts: projA[i] }, b: { fpts: projB[i] } },
    }));

  it("finds the jump that held and grades games to halfway (0 = saw it coming)", () => {
    const rows = season([3, 3, 3, 3, 3, 9, 10, 11], [3, 3, 3, 8, 9, 10, 11, 11]);
    const events = findBreakouts(rows);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ week: 4, oldUsage: 3, newUsage: 10, oldPoints: 3, newPoints: 12 });
    // Halfway = 7.5: A gets there in week 6 (2 games in), B in week 4 (0).
    expect(gradeBreakouts(rows, events, A)).toMatchObject({ events: 1, caughtAt0: 0, within1: 0, within2: 1, notCaught: 0, medianLag: 2 });
    expect(gradeBreakouts(rows, events, B)).toMatchObject({ caughtAt0: 1, medianLag: 0 });
  });

  it("a projection that never gets there is not caught", () => {
    const rows = season([3, 3, 3, 3, 3, 3, 3, 3], [3, 3, 3, 3, 3, 3, 3, 3]);
    expect(gradeBreakouts(rows, findBreakouts(rows), A)).toMatchObject({ events: 1, notCaught: 1, medianLag: null });
  });

  it("a short burst (under 3 games) is not a breakout", () => {
    const rows = season([0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0]).slice(0, 5);
    expect(findBreakouts(rows)).toHaveLength(0);
  });
});

const key = (s: GradeSlice) => [s.group ?? "everyone", s.season ?? "-", s.position ?? "-", s.cohort ?? "-", s.n].join("|");

describe("buildReportCard", () => {
  it("grades every source on the rows all of them list, with coverage, sat and slices", () => {
    const rows = [
      row({ id: "1", a: 15, b: 14, p: 16, actual: 18 }),
      row({ id: "2", a: 12, b: 13, actual: 10 }), // the partial source doesn't list him
      row({ id: "3", a: 9, b: 8, p: 9, actual: 7, position: "TE" }),
      row({ id: "4", a: 11, b: 2, played: false }), // projected 11 by A, sat
    ];
    const card = buildReportCard(rows, [A, B, P]);
    expect(card.counts).toEqual({ played: 3, relevant: 3, graded: 2 });
    expect(card.coverage).toEqual({ a: 3, b: 3, p: 2 });
    expect(card.sat.a).toEqual({ n: 1, meanProj: 11 });
    expect(card.sat.b.n).toBe(0);
    // Two graded players, both inside their position's top 200 share: nobody is deep.
    expect(card.slices.filter((s) => !s.tier).map(key)).toEqual([
      "top200|-|-|-|2", "top200|-|WR|-|1", "top200|-|TE|-|1", "everyone|-|-|-|2", "everyone|-|WR|-|1", "everyone|-|TE|-|1",
    ]);
    expect(card.slices[0].grades.a.mae).toBeCloseTo((3 + 2) / 2, 10);
    expect(formatReportCard(card)).toContain("top 200 · all seasons · all positions · 2 player-weeks");
  });

  it("adds per-season slices when there is more than one season, and per-stat misses for reported stats", () => {
    const withStats = (season: number, id: string): GradeRow => ({
      season, week: 1, playerId: id, position: "RB", played: true,
      actual: { fpts: 10, stats: { rush_att: 15, rush_yd: 70 } },
      proj: { a: { fpts: 11, stats: { rush_att: 12, rush_yd: 60 } }, b: { fpts: 9 } },
    });
    const card = buildReportCard([withStats(2024, "1"), withStats(2025, "1")], [A, B]);
    expect(card.slices.filter((s) => !s.tier).map(key)).toEqual([
      "top200|-|-|-|2", "top200|-|RB|-|2", "everyone|-|-|-|2", "everyone|-|RB|-|2",
      "top200|2024|-|-|1", "top200|2024|RB|-|1", "top200|2025|-|-|1", "top200|2025|RB|-|1",
    ]);
    const rb = card.slices[1];
    expect(rb.grades.a.stats.rush_att).toEqual({ n: 2, mae: 3, bias: -3 });
    expect(rb.grades.b.stats).toEqual({}); // B projects no stat line
  });
});

describe("buildReportCard rookies vs veterans (K7)", () => {
  it("adds rookie and veteran slices when the rows say who is a rookie", () => {
    const rows = [
      row({ id: "1", a: 10, b: 11, actual: 12, rookie: true }),
      row({ id: "2", a: 14, b: 13, actual: 9, rookie: false }),
      row({ id: "3", a: 7, b: 8, actual: 8, position: "RB" }), // unknown: in the totals only
    ];
    const card = buildReportCard(rows, [A, B]);
    expect(card.slices.filter((s) => s.cohort).map(key)).toEqual([
      "top200|-|-|rookies|1", "top200|-|WR|rookies|1", "top200|-|-|veterans|1", "top200|-|WR|veterans|1",
    ]);
    expect(formatReportCard(card)).toContain("top 200 · all seasons · all positions · rookies · 1 player-weeks");
  });
});

describe("pool depth and tiers", () => {
  it("tiers end at RB 80 / WR 100 / TE 50, then everyone else who played", () => {
    expect(tiersFor("RB")).toEqual([{ from: 1, to: 24 }, { from: 25, to: 48 }, { from: 49, to: 80 }, { from: 81, to: null }]);
    expect(tiersFor("WR")).toEqual([{ from: 1, to: 36 }, { from: 37, to: 72 }, { from: 73, to: 100 }, { from: 101, to: null }]);
    expect(tiersFor("QB")).toEqual([{ from: 1, to: 12 }, { from: 13, to: 24 }, { from: 25, to: null }]);
  });

  it("grades each depth tier by the table's average projection that week", () => {
    // 40 WRs: A and B agree on the order; the 37th–40th fall in the second tier.
    const rows = Array.from({ length: 40 }, (_, i) => row({ id: String(i + 1), a: 40 - i, b: 40 - i, actual: 40 - i - (i >= 36 ? 3 : 0) }));
    const card = buildReportCard(rows, [A, B]);
    const tiers = card.slices.filter((s) => s.position === "WR" && s.tier);
    expect(tiers.map((s) => [s.tier!.from, s.tier!.to, s.n])).toEqual([[1, 36, 36], [37, 72, 4]]);
    expect(tiers[0].grades.a.mae).toBe(0);
    expect(tiers[1].grades.a.mae).toBe(3);
    expect(formatReportCard(card)).toContain("everyone · all seasons · WR · ranks 37–72 · 4 player-weeks");
  });

  it("the top 200 is each position's top share (WR 80); the rest is deep", () => {
    const rows = Array.from({ length: 90 }, (_, i) => row({ id: String(i + 1), a: 90 - i, b: 90 - i, actual: 90 - i - (i >= 80 ? 2 : 0) }));
    const card = buildReportCard(rows, [A, B]);
    const top = card.slices.find((s) => s.group === "top200" && s.position === "WR")!;
    const deep = card.slices.find((s) => s.group === "deep" && s.position === "WR")!;
    expect([top.n, deep.n]).toEqual([80, 10]);
    expect(top.grades.a.mae).toBe(0);
    expect(deep.grades.a.mae).toBe(2);
    expect(card.slices[0]).toMatchObject({ group: "top200", position: null, n: 80 });
  });
});
