// Tests for the NFL report card (prediction model stage 18): season pools and finishes, the 3-year window, the bar
// from the rookie model, and the board-vs-draft grades.

import { describe, it, expect } from "vitest";
import type { DraftRecord, Prospect } from "@/lib/types";
import {
  biggestCalls, boardView, buildReportCard, capitalPick, cardPlayers, finishMinGames, gradeRaters, pairsVsDraft, RATERS,
  reportCardClasses, roundMidPick, seasonFraction, seasonPool, tierRows, windowStatus,
  type CardPlayer, type SeasonPool, type SeasonTotalsRow,
} from "@/lib/scouting/reportCard";
import { projectRookie, type RookieModel } from "@/lib/projections/rookieModel";
import rookiesJson from "@/lib/projections/models/rookies.json";

const MODEL = rookiesJson as unknown as RookieModel;

const row = (id: string, position: string, games: number, rec: number, lastWeek = 18): SeasonTotalsRow =>
  ({ sleeper_id: id, position, games, last_week: lastWeek, stats: { rec, rec_yd: rec * 10 } });

let n = 0;
function prospect(over: Partial<Prospect> & { draft_record?: DraftRecord | null }): Prospect {
  n++;
  return {
    id: `p${n}`, user_id: "u", name: `Player ${n}`, position: "WR", draft_class_year: 2026, birthday: null,
    draft_round: 1, draft_pick: 10, draft_team: "DET", overall_rank: n, personal_rank: n, pre_draft_grade: 80,
    post_draft_grade: null, board_scores: null, ae_score_lock: null, sleeper_id: `s${n}`, ...over,
  } as unknown as Prospect;
}

describe("seasonPool", () => {
  it("scores default scoring and ranks each position by points a game among players with enough games", () => {
    const pool = seasonPool(2026, [row("a", "WR", 17, 100), row("b", "WR", 10, 80), row("c", "WR", 5, 60), row("d", "TE", 12, 50), row("k", "K", 17, 0)]);
    expect(pool.lastWeek).toBe(18);
    expect(pool.minGames).toBe(8);
    // 100 catches, 1,000 yards = 200 points (PPR) over 17 games.
    expect(pool.players.get("a")).toMatchObject({ games: 17, points: 200, finish: 2, partial: false });
    expect(pool.players.get("b")!.ppg).toBeCloseTo(16);
    expect(pool.players.get("b")!.finish).toBe(1);
    expect(pool.players.get("c")!.finish).toBeNull(); // 5 games: too few
    expect(pool.players.get("d")!.finish).toBe(1); // ranked within TE
    expect(pool.players.has("k")).toBe(false);
  });

  it("asks for a share of 8 games while the season is under way", () => {
    expect(finishMinGames(18)).toBe(8);
    expect(finishMinGames(12)).toBe(6);
    expect(finishMinGames(1)).toBe(1);
    expect(finishMinGames(0)).toBe(1);
    const pool = seasonPool(2026, [row("a", "WR", 6, 30, 12)]);
    expect(pool.players.get("a")).toMatchObject({ finish: 1, partial: true });
  });

  it("counts how much of a season is in", () => {
    expect(seasonFraction(undefined)).toBe(0);
    expect(seasonFraction(seasonPool(2026, []))).toBe(0);
    expect(seasonFraction(seasonPool(2026, [row("a", "WR", 6, 30, 9)]))).toBe(0.5);
    expect(seasonFraction(seasonPool(2026, [row("a", "WR", 6, 30, 18)]))).toBe(1);
  });
});

describe("windowStatus", () => {
  const pools = (weeks: number[]) => new Map(weeks.map((w, k) => [2026 + k, seasonPool(2026 + k, w > 0 ? [row("a", "WR", 1, 1, w)] : [])] as const));
  it("is provisional through year 3 and final once its last week is in", () => {
    expect(windowStatus(2026, new Map())).toMatchObject({ started: 0, final: false, seasons: [2026, 2027, 2028] });
    expect(windowStatus(2026, pools([12]))).toMatchObject({ started: 1, lastWeek: 12, final: false });
    expect(windowStatus(2026, pools([12])).label).toContain("Year 1 of 3, through week 12");
    expect(windowStatus(2026, pools([18, 18, 10]))).toMatchObject({ started: 3, final: false });
    expect(windowStatus(2026, pools([18, 18, 18]))).toMatchObject({ started: 3, final: true });
  });
});

describe("capitalPick and boardView", () => {
  it("reads the pick, the middle of a round with only the round saved, undrafted, or nothing", () => {
    expect(capitalPick({ draft_round: 3, draft_pick: 84 })).toEqual({ pick: 84, estimated: false });
    expect(capitalPick({ draft_round: 5, draft_pick: null })).toEqual({ pick: roundMidPick(5), estimated: true });
    expect(roundMidPick(5)).toBe(144);
    expect(capitalPick({ draft_round: 8, draft_pick: null })).toEqual({ pick: null, estimated: false });
    expect(capitalPick({ draft_round: null, draft_pick: null })).toBeUndefined();
  });

  it("reads the frozen draft-eve record when there is one, else today's scores", () => {
    const frozen = prospect({ draft_record: { ovr: 3, dynasty: 1.4, ae: 1.1, pre: 86, consensus: 12 }, overall_rank: 40 });
    expect(boardView(frozen)).toEqual({ source: "draft", board: { ovr: 3, posRank: null, pre: 86, consensus: 12, dynasty: 1.4, plus: null, ae: 1.1 } });
    const today = prospect({
      overall_rank: 7, consensus_rank: 20, consensus_class: 2025,
      board_scores: { dynasty: 0.5, plus: 1, sample: { n: 1, share: 1, tier: "full" }, weights: { age: 1, size: 1, draft: 2 }, saved_at: "" },
      ae_score_lock: { score: 0.3 } as Prospect["ae_score_lock"],
    });
    const v = boardView(today);
    expect(v.source).toBe("today");
    // The consensus rank was for another class; the AE Score falls back to the draft-day snapshot.
    expect(v.board).toMatchObject({ ovr: 7, consensus: null, dynasty: 0.5, ae: 0.3 });
  });
});

describe("cardPlayers", () => {
  it("scores his seasons against what his pick says over the same stretch", () => {
    const p = prospect({ draft_pick: 20, sleeper_id: "x", board_scores: { dynasty: 1, plus: 2, sample: { n: 1, share: 1, tier: "full" }, weights: { age: 1, size: 1, draft: 2 }, saved_at: "" } });
    const line = projectRookie(MODEL, { pos: "WR", pick: 20, age: null, ahead: 0, room: null });
    const full = line.ppg * line.games;

    const none = cardPlayers([p], 2026, new Map(), MODEL);
    expect(none[0]).toMatchObject({ points: 0, expected: 0, overPick: 0, hit: false, bestFinish: null });

    const half = new Map<number, SeasonPool>([[2026, seasonPool(2026, [row("x", "WR", 8, 40, 9), row("y", "WR", 8, 50, 9)])]]);
    const c = cardPlayers([p], 2026, half, MODEL)[0];
    expect(c.points).toBeCloseTo(80);
    expect(c.expected).toBeCloseTo(full / 2);
    expect(c.overPick).toBeCloseTo(80 - full / 2);
    expect(c.seasons[0]).toMatchObject({ games: 8, finish: 2 });
    expect(c.seasons[1]).toBeNull();
    expect(c.hit).toBe(true); // WR2 so far: inside the top 24
    expect(c.hitChance).toBeCloseTo(line.hit);

    const two = new Map<number, SeasonPool>([[2026, seasonPool(2026, [row("x", "WR", 17, 40)])], [2027, seasonPool(2027, [row("x", "WR", 17, 40, 9)])]]);
    const d = cardPlayers([p], 2026, two, MODEL)[0];
    expect(d.expected).toBeCloseTo(full + 0.5 * line.ppg * line.later[0].mult * line.later[0].games);
    expect(d.points).toBeCloseTo(160);
  });

  it("counts a player with no Sleeper link as 0, leaves out other classes, positions and players with no draft result", () => {
    const players = cardPlayers([
      prospect({ sleeper_id: null }),
      prospect({ draft_class_year: 2027 }),
      prospect({ position: "K" }),
      prospect({ draft_round: null, draft_pick: null }),
      prospect({ overall_rank: null, personal_rank: null, pre_draft_grade: null }), // nothing on the board
    ], 2026, new Map([[2026, seasonPool(2026, [row("s1", "WR", 10, 50)])]]), MODEL);
    expect(players).toHaveLength(1);
    expect(players[0].points).toBe(0);
  });

  it("places each player at his position on the board (Dynasty) and in the draft (undrafted tied last)", () => {
    const bs = (dynasty: number) => ({ dynasty, plus: null, sample: { n: 1, share: 1, tier: "full" as const }, weights: { age: 1, size: 1, draft: 2 }, saved_at: "" });
    const a = prospect({ draft_pick: 10, board_scores: bs(0.1) });
    const b = prospect({ draft_pick: 50, board_scores: bs(1.5) });
    const u1 = prospect({ draft_round: 8, draft_pick: null, board_scores: bs(0.9) });
    const u2 = prospect({ draft_round: 8, draft_pick: null, board_scores: bs(-1) });
    const r = new Map(cardPlayers([a, b, u1, u2], 2026, new Map(), MODEL).map((c) => [c.id, c]));
    expect([r.get(b.id)!.boardRank, r.get(u1.id)!.boardRank, r.get(a.id)!.boardRank, r.get(u2.id)!.boardRank]).toEqual([1, 2, 3, 4]);
    expect([r.get(a.id)!.draftRank, r.get(b.id)!.draftRank, r.get(u1.id)!.draftRank, r.get(u2.id)!.draftRank]).toEqual([1, 2, 3, 3]);
    const drafted = cardPlayers([a, b, u1, u2], 2026, new Map(), MODEL, true);
    expect(drafted.map((c) => c.id).sort()).toEqual([a.id, b.id].sort());
  });
});

// A hand-made player for the grade functions.
const card = (over: Partial<CardPlayer> & { id: string }): CardPlayer => ({
  name: over.id, pos: "WR", team: null, round: 1, pick: 10, pickEstimated: false, sleeperId: over.id,
  board: { ovr: null, posRank: null, pre: null, consensus: null, dynasty: null, plus: null, ae: null }, source: "draft",
  seasons: [null, null, null], points: 0, games: 0, expected: 0, overPick: 0, hitChance: 0.2, hitCut: 24, hit: false, bestFinish: null,
  boardRank: null, draftRank: 1, ...over,
});
const dynastyRater = RATERS.find((r) => r.key === "dynasty")!;

describe("pairsVsDraft", () => {
  it("settles the pairs the board and the draft order differently, by points", () => {
    const players = [
      card({ id: "early", pick: 10, board: { ...card({ id: "x" }).board, dynasty: 0 }, points: 50 }),
      card({ id: "late", pick: 80, board: { ...card({ id: "x" }).board, dynasty: 1 }, points: 120 }),
      card({ id: "mid", pick: 40, board: { ...card({ id: "x" }).board, dynasty: 0.5 }, points: 60 }),
    ];
    // Disagreements: (early, late) board right; (early, mid) board right; (mid, late) board right.
    expect(pairsVsDraft(players, dynastyRater)).toEqual({ pairs: 3, won: 3 });
    // The draft order agrees with itself on everything: no pairs.
    expect(pairsVsDraft(players, RATERS.find((r) => r.key === "draft")!)).toEqual({ pairs: 0, won: 0 });
  });

  it("skips pairs the draft can't order (two undrafted), pairs too close in points, other positions and missing scores", () => {
    const b = card({ id: "x" }).board;
    const players = [
      card({ id: "u1", pick: null, board: { ...b, dynasty: 1 }, points: 0 }),
      card({ id: "u2", pick: null, board: { ...b, dynasty: 0 }, points: 30 }),
      card({ id: "d1", pick: 100, board: { ...b, dynasty: -1 }, points: 0.5 }), // vs u1: 0.5 apart, too close
      card({ id: "rb", pos: "RB", pick: 5, board: { ...b, dynasty: -2 }, points: 0 }),
      card({ id: "none", pick: 200, points: 90 }),
    ];
    // Only (u2, d1): the board had d1 under u2, the draft over; u2 scored more.
    expect(pairsVsDraft(players, dynastyRater)).toEqual({ pairs: 1, won: 1 });
  });
});

describe("gradeRaters", () => {
  it("correlates each score with points within a position and leaves raters with no values out", () => {
    const b = card({ id: "x" }).board;
    const players = [1, 2, 3, 4, 5].map((k) => card({ id: `w${k}`, pick: k * 20, board: { ...b, dynasty: 5 - k }, points: 100 - k * 10, overPick: k }));
    const grades = gradeRaters(players);
    const dyn = grades.find((g) => g.rater.key === "dynasty")!;
    expect(dyn.r).toBeCloseTo(1);
    expect(dyn.rPick).toBeCloseTo(-1);
    expect(dyn.byPos.WR).toMatchObject({ n: 5 });
    expect(grades.find((g) => g.rater.key === "draft")!.r).toBeCloseTo(1);
    expect(grades.find((g) => g.rater.key === "consensus")).toBeUndefined();
    // Under MIN_POSITION_N players at a position: no correlation of its own.
    expect(gradeRaters(players.slice(0, 3)).find((g) => g.rater.key === "dynasty")!.r).toBeNull();
  });
});

describe("tierRows and biggestCalls", () => {
  it("groups by the Pre grade's tier with hits against what the picks expect", () => {
    const b = card({ id: "x" }).board;
    const rows = tierRows([
      card({ id: "a", board: { ...b, pre: 87 }, hit: true, hitChance: 0.5, points: 100, expected: 80 }),
      card({ id: "b", board: { ...b, pre: 86 }, hitChance: 0.3, points: 20, expected: 60 }),
      card({ id: "c", board: { ...b, pre: 60 }, hitChance: 0.05 }),
      card({ id: "d" }),
    ]);
    expect(rows.map((r) => r.label)).toEqual(["Star", "CFL", "No Pre grade"]);
    expect(rows[0]).toMatchObject({ n: 2, hits: 1, points: 60, expected: 70 });
    expect(rows[0].expectedHits).toBeCloseTo(0.8);
  });

  it("lists the board's biggest disagreements each way and whether they've gone its way", () => {
    const calls = biggestCalls([
      card({ id: "up", boardRank: 1, draftRank: 9, overPick: 20 }),
      card({ id: "upMiss", boardRank: 2, draftRank: 7, overPick: -5 }),
      card({ id: "down", boardRank: 10, draftRank: 2, overPick: -30 }),
      card({ id: "near", boardRank: 4, draftRank: 5, overPick: 50 }),
      card({ id: "unranked", boardRank: null, draftRank: 1 }),
    ]);
    expect(calls.higher.map((c) => [c.player.id, c.gap, c.right])).toEqual([["up", 8, true], ["upMiss", 5, false]]);
    expect(calls.lower.map((c) => [c.player.id, c.gap, c.right])).toEqual([["down", -8, true]]);
  });
});

describe("reportCardClasses and buildReportCard", () => {
  it("offers a class once its draft is over and a draft result is saved, newest first", () => {
    const ps = [prospect({ draft_class_year: 2025 }), prospect({ draft_class_year: 2026 }), prospect({ draft_class_year: 2027, draft_round: null, draft_pick: null })];
    expect(reportCardClasses(ps, new Date("2026-12-01T00:00:00Z"))).toEqual([2026, 2025]);
    expect(reportCardClasses(ps, new Date("2026-04-24T12:00:00Z"))).toEqual([2025]); // the 2026 draft's last round isn't over
  });

  it("puts the pieces together, and grades drafted players only when asked", () => {
    const ps = [prospect({ draft_pick: 5 }), prospect({ draft_round: 8, draft_pick: null, sleeper_id: null }), prospect({ draft_pick: 90, draft_record: { ovr: 1, dynasty: 2 } })];
    const pools = new Map([[2026, seasonPool(2026, [row(ps[0].sleeper_id!, "WR", 12, 60, 13)])]]);
    const all = buildReportCard(ps, 2026, pools, MODEL);
    expect(all.players).toHaveLength(3);
    expect(all).toMatchObject({ fromRecord: 1, unlinked: 1 });
    expect(all.status.started).toBe(1);
    expect(buildReportCard(ps, 2026, pools, MODEL, { draftedOnly: true }).players).toHaveLength(2);
  });
});
