// Grades v2 (site revamp R7): the grade maths, was-a-lineup-set, how a trade turned out, and the owner book's
// two windows across the leagues an owner shares with the user.
import { describe, it, expect } from "vitest";
import { GRADE_MODEL, gradeRead, letterOf, lineupWeekTime, partScore, yearShare, yearlyRate } from "../../../../lib/helpers/owners/grades";
import { finishedLineupWeeks, lineupWeekMarks, weekStatReads } from "../../../../lib/helpers/owners/lineupMarks";
import { tradeResult, addResult, emptyResults, mergeResults } from "../../../../lib/helpers/owners/tradeResults";
import { buildOwnerBook, type OwnerLeagueInput, type OwnerTrade } from "../../../../lib/helpers/owners/ownerBook";
import type { TradeAttempt } from "../../../../lib/types";

const DAY = 86_400_000;

describe("yearShare / yearlyRate", () => {
  it("sums to a whole year over twelve months and to two over two years", () => {
    for (const kind of ["trades", "waivers"] as const) {
      const m = GRADE_MODEL.monthShare[kind];
      expect(m).toHaveLength(12);
      expect(m.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 2);
      expect(yearShare(m, Date.UTC(2026, 0, 1), Date.UTC(2027, 0, 1))).toBeCloseTo(1, 2);
      expect(yearShare(m, Date.UTC(2026, 3, 10), Date.UTC(2028, 3, 10))).toBeCloseTo(2, 2);
    }
  });
  it("reads a busy stretch as a smaller yearly rate than the same count in a quiet one", () => {
    const fall = yearlyRate("waivers", 10, Date.UTC(2026, 8, 1), Date.UTC(2026, 10, 1))!;
    const summer = yearlyRate("waivers", 10, Date.UTC(2026, 5, 1), Date.UTC(2026, 7, 1))!;
    expect(fall).toBeLessThan(summer);
  });
  it("takes part of a month by its days", () => {
    const m = GRADE_MODEL.monthShare.trades;
    expect(yearShare(m, Date.UTC(2026, 4, 1), Date.UTC(2026, 4, 16))).toBeCloseTo(m[4] * (15 / 31), 6);
    expect(yearShare(m, Date.UTC(2026, 4, 1), Date.UTC(2026, 4, 1))).toBe(0);
  });
  it("won't say a rate on under 30 days of record", () => {
    const now = Date.UTC(2026, 9, 1);
    expect(yearlyRate("trades", 3, now - 20 * DAY, now)).toBeNull();
    expect(yearlyRate("trades", 3, now - 40 * DAY, now)).toBeGreaterThan(0);
  });
});

describe("partScore / gradeRead", () => {
  const cuts = { a: 10, b: 6, c: 3, d: 1 };
  it("scores each band a whole point wide and letters it", () => {
    expect(partScore(0, cuts)).toBe(0);
    expect(partScore(0.5, cuts)).toBeCloseTo(0.5);
    expect(partScore(1, cuts)).toBe(1);
    expect(partScore(2, cuts)).toBeCloseTo(1.5);
    expect(partScore(3, cuts)).toBe(2);
    expect(partScore(6, cuts)).toBe(3);
    expect(partScore(8, cuts)).toBeCloseTo(3.5);
    expect(partScore(10, cuts)).toBe(4);
    expect(partScore(1000, cuts)).toBe(5);
    expect([10, 9.9, 6, 3, 1, 0.9].map((x) => letterOf(x, cuts))).toEqual(["A", "B", "B", "C", "D", "F"]);
  });
  it("needs a trade rate, and weighs trades three times any other part", () => {
    expect(gradeRead("owner", { waivers: 30, lineups: 1 })).toBeNull();
    const o = GRADE_MODEL.owner;
    const read = gradeRead("owner", { trades: o.trades.a, waivers: 0, lineups: 0 })!;
    expect(read.parts.map((p) => p.key)).toEqual(["trades", "waivers", "lineups"]);
    expect(read.parts[0].weight).toBeCloseTo(0.6);
    expect(read.parts[0].grade).toBe("A");
    expect(read.parts[1].grade).toBe("F");
    // An A in trades with nothing else: 4 × 0.6 = 2.4.
    expect(read.score).toBeCloseTo(2.4);
    expect(read.grade).toBe(letterOf(2.4, o.overall));
  });
  it("leaves out a part with nothing behind it and renormalises", () => {
    const read = gradeRead("owner", { trades: GRADE_MODEL.owner.trades.b, waivers: null, lineups: undefined, answers: 1 })!;
    expect(read.parts.map((p) => p.key)).toEqual(["trades", "answers"]);
    expect(read.parts[0].weight).toBeCloseTo(0.75);
  });
  it("has no answers part for a league", () => {
    const read = gradeRead("league", { trades: 5, waivers: 14, lineups: 0.9, answers: 1 })!;
    expect(read.parts.map((p) => p.key)).toEqual(["trades", "waivers", "lineups"]);
  });
  it("keeps the cutlines in order", () => {
    for (const who of ["owner", "league"] as const) {
      for (const cuts of Object.values(GRADE_MODEL[who])) {
        expect(cuts.a).toBeGreaterThan(cuts.b);
        expect(cuts.b).toBeGreaterThan(cuts.c);
        expect(cuts.c).toBeGreaterThan(cuts.d);
      }
    }
    // Zero trades is an F for an owner whatever else.
    expect(GRADE_MODEL.owner.trades.d).toBeGreaterThan(0);
  });
});

describe("lineupWeekTime", () => {
  it("puts Week 1 on the first Sunday after Labor Day", () => {
    expect(new Date(lineupWeekTime(2026, 1)).toISOString().slice(0, 10)).toBe("2026-09-13");
    expect(new Date(lineupWeekTime("2026", 12)).toISOString().slice(0, 10)).toBe("2026-11-29");
    expect(new Date(lineupWeekTime(2025, 1)).toISOString().slice(0, 10)).toBe("2025-09-07");
  });
});

describe("lineupWeekMarks", () => {
  const slots = ["QB", "RB", "WR", "FLEX", "SUPER_FLEX", "BN", "BN", "BN"];
  const pos: Record<string, string> = { q1: "QB", q2: "QB", r1: "RB", r2: "RB", w1: "WR", w2: "WR", w3: "WR", t1: "TE" };
  const base = { slots, positionOf: (id: string) => pos[id], ownerOf: () => "o1" };
  const playedSet = (ids: string[]) => (id: string) => ids.includes(id);

  it("marks a full lineup that all played as set", () => {
    const [m] = lineupWeekMarks({ ...base, matchups: [{ roster_id: 3, starters: ["q1", "r1", "w1", "w2", "q2"], players: ["q1", "r1", "w1", "w2", "q2", "r2"] }], played: () => true });
    expect(m).toEqual({ r: 3, o: "o1", s: 5, d: 0, u: 0 });
  });
  it("counts a starter who didn't play as unset only when the bench had someone who fits", () => {
    // r1 didn't play; r2 on the bench did: fixable. w1 didn't play; no WR on the bench played... but r2 can't fill WR.
    const [m] = lineupWeekMarks({
      ...base, matchups: [{ roster_id: 1, starters: ["q1", "r1", "w1", "w2", "q2"], players: ["q1", "r1", "w1", "w2", "q2", "r2", "w3"] }],
      played: playedSet(["q1", "w2", "q2", "r2"]),
    });
    expect(m.d).toBe(2);
    expect(m.u).toBe(1);
  });
  it("uses each bench player once, and a flex slot takes what a narrow slot can't", () => {
    // RB slot and FLEX both dead; the bench has one RB and one TE who played: the RB must go to RB, the TE to FLEX.
    const [m] = lineupWeekMarks({
      ...base, matchups: [{ roster_id: 1, starters: ["q1", "r1", "w1", "w3", "q2"], players: ["q1", "r1", "w1", "w3", "q2", "t1", "r2"] }],
      played: playedSet(["q1", "w1", "q2", "t1", "r2"]),
    });
    expect(m.d).toBe(2);
    expect(m.u).toBe(2);
    // One RB on the bench can't fill both.
    const [one] = lineupWeekMarks({
      ...base, matchups: [{ roster_id: 1, starters: ["q1", "r1", "w1", "w3", "q2"], players: ["q1", "r1", "w1", "w3", "q2", "r2"] }],
      played: playedSet(["q1", "w1", "q2", "r2"]),
    });
    expect(one.u).toBe(1);
  });
  it("reads an empty slot as dead, and leaves the taxi squad out of the bench", () => {
    const input = { ...base, matchups: [{ roster_id: 1, starters: ["q1", "0", "w1", "w2", "q2"], players: ["q1", "w1", "w2", "q2", "r2"] }], played: () => true };
    expect(lineupWeekMarks(input)[0]).toMatchObject({ d: 1, u: 1 });
    expect(lineupWeekMarks({ ...input, heldOut: () => new Set(["r2"]) })[0]).toMatchObject({ d: 1, u: 0 });
  });
  it("needs a real option on the bench: a skill player under 10 offensive snaps isn't one", () => {
    const stats = { q1: { gp: 1, off_snp: 60 }, r2: { gp: 1, off_snp: 3 }, w1: { gp: 1, off_snp: 50 }, w2: { gp: 1, off_snp: 40 }, q2: { gp: 1, off_snp: 60 } };
    const reads = weekStatReads(stats, (id) => pos[id]);
    const matchups = [{ roster_id: 1, starters: ["q1", "r1", "w1", "w2", "q2"], players: ["q1", "r1", "w1", "w2", "q2", "r2"] }];
    expect(lineupWeekMarks({ ...base, matchups, ...reads })[0]).toMatchObject({ d: 1, u: 0 });
    stats.r2.off_snp = 25;
    expect(lineupWeekMarks({ ...base, matchups, ...weekStatReads(stats, (id) => pos[id]) })[0]).toMatchObject({ d: 1, u: 1 });
    // A kicker or a defense has no offensive snaps: playing is enough.
    expect(weekStatReads({ K1: { gp: 1 } }, () => "K").usable("K1")).toBe(true);
  });
});

describe("finishedLineupWeeks", () => {
  const league = { season: "2026", settings: { playoff_week_start: 15 } };
  it("is the regular-season weeks before the one being played", () => {
    expect(finishedLineupWeeks(league, { season: "2026", season_type: "regular", week: 13 })).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(finishedLineupWeeks(league, { season: "2026", season_type: "regular", week: 17 })).toHaveLength(14);
    expect(finishedLineupWeeks(league, { season: "2026", season_type: "regular", week: 1 })).toEqual([]);
  });
  it("is none before the season, all of them after it and for a season already past", () => {
    expect(finishedLineupWeeks(league, { season: "2026", season_type: "pre", week: 1 })).toEqual([]);
    expect(finishedLineupWeeks(league, { season: "2026", season_type: "post", week: 1 })).toHaveLength(14);
    expect(finishedLineupWeeks(league, { season: "2027", season_type: "off", week: 0 })).toHaveLength(14);
    expect(finishedLineupWeeks({ season: "2027", settings: {} }, { season: "2026", season_type: "post", week: 3 })).toEqual([]);
  });
});

describe("tradeResult", () => {
  const now = Date.UTC(2026, 11, 1);
  const values: Record<string, number> = { star: 8000, a: 3000, b: 3000, c: 2500, scrub: 100 };
  const input = { now, playerValue: (id: string) => values[id] ?? 0, pickValue: () => 2000 };
  const trade = (daysAgo: number, adds: Record<string, number>, picks: OwnerTrade["picks"] = [], rosters = [1, 2]) =>
    ({ leagueId: "L1", at: now - daysAgo * DAY, rosters, adds, picks });

  it("waits 30 days, and grades only two-team trades worth grading", () => {
    expect(tradeResult(trade(29, { star: 1, a: 2 }), input)).toBeNull();
    expect(tradeResult(trade(31, { star: 1, a: 2 }), input)).not.toBeNull();
    expect(tradeResult(trade(60, { star: 1, a: 2, b: 3 }, [], [1, 2, 3]), input)).toBeNull();
    expect(tradeResult(trade(60, { scrub: 1 }), input)).toBeNull();
  });
  it("gives the two sides mirrored edges and letters", () => {
    const r = tradeResult(trade(60, { star: 1, a: 2 }), input)!;
    const one = r.sides.get(1)!, two = r.sides.get(2)!;
    expect(one.edge).toBeCloseTo((8000 - 3000) / 8000);
    expect(two.edge).toBeCloseTo(-one.edge);
    expect(one.grade).toBe("A");
    expect(two.grade).toBe("F");
  });
  it("counts the best piece most: one star against three lesser pieces that add up to more is about even", () => {
    const r = tradeResult(trade(60, { star: 1, a: 2, b: 2, c: 2 }), input)!;
    // Plain sums: 8,000 against 8,500. As packages the three are worth well under their sum.
    expect(r.sides.get(2)!.got).toBeLessThan(8500);
    expect(r.sides.get(2)!.got).toBeGreaterThan(3000);
  });
  it("values a traded pick for the side that got it", () => {
    const r = tradeResult(trade(60, { a: 1 }, [{ season: "2027", round: 1, roster_id: 1, owner_id: 2, previous_owner_id: 1 }]), input)!;
    expect(r.sides.get(2)!.got).toBe(2000);
    expect(r.sides.get(1)!.got).toBe(3000);
  });
  it("keeps a record: ahead, even, behind", () => {
    const rec = emptyResults();
    addResult(rec, tradeResult(trade(60, { star: 1, a: 2 }), input)!, 1);
    addResult(rec, tradeResult(trade(50, { a: 1, b: 2 }), input)!, 1);
    addResult(rec, tradeResult(trade(40, { scrub: 1, star: 2 }), input)!, 1);
    expect(rec).toMatchObject({ graded: 3, ahead: 1, even: 1, behind: 1 });
    expect(rec.edge).toBeCloseTo(((5000 / 8000) + 0 + (-7900 / 8000)) / 3);
    const merged = mergeResults([rec, rec]);
    expect(merged.graded).toBe(6);
    expect(merged.edge).toBeCloseTo(rec.edge!);
    expect(merged.trades[0].at).toBeGreaterThanOrEqual(merged.trades[5].at);
  });
});

describe("the owner book's grades", () => {
  const NOW = Date.UTC(2026, 11, 1);
  const league = (id: string, rosters: Array<[number, string]>): OwnerLeagueInput => ({
    leagueId: id, name: id, startupEnd: 0, rosters: rosters.map(([rosterId, ownerId]) => ({ rosterId, ownerId, players: [] })), names: {},
  });
  const trade = (leagueId: string, daysAgo: number, rosters: number[]): OwnerTrade => ({ leagueId, at: NOW - daysAgo * DAY, rosters, adds: {}, drops: {}, picks: [], creator: null });
  const leagues = [league("L1", [[1, "me"], [2, "busy"], [3, "quiet"]]), league("L2", [[1, "me"], [2, "busy"], [3, "other"]])];
  // The record begins 200 days back (the first cached trade). "busy" trades in both leagues, lately too.
  const trades = [
    trade("L1", 200, [1, 3]), trade("L1", 150, [2, 1]), trade("L1", 100, [2, 1]), trade("L1", 20, [2, 1]), trade("L1", 10, [2, 1]),
    trade("L2", 190, [2, 3]), trade("L2", 30, [2, 3]),
  ];
  const week = (leagueId: string, w: number, unset: Record<number, number>, owner: Record<number, string> = {}) => ({
    leagueId, season: "2026", week: w, marks: [1, 2, 3].map((r) => ({ r, o: owner[r] ?? null, s: 9, d: unset[r] ?? 0, u: unset[r] ?? 0 })),
  });
  const attempt = (status: string, daysAgo: number): TradeAttempt => ({
    id: Math.random().toString(36), user_id: "u", league_id: "L1", partner_roster_id: 2, partner_name: "x",
    give_players: [], give_picks: [], receive_players: [], receive_picks: [], source: "CALCULATOR",
    initiated_by: "ME", status, counter_details: null, attempted_at: new Date(NOW - daysAgo * DAY).toISOString(), resolved_at: null,
  } as TradeAttempt);

  it("grades an owner once across the leagues shared, overall and for the last six months", () => {
    const book = buildOwnerBook({ leagues, trades, now: NOW, players: {}, values: {}, myOwnerId: "me" });
    const busy = book.owner("busy")!;
    expect(busy.teams).toHaveLength(2);
    const here = book.team("L1", 2)!, there = book.team("L2", 2)!;
    // The owner's trade rate is the mean of the two teams'.
    expect(busy.activity.overall.tradesYear).toBeCloseTo((here.activity.overall.tradesYear! + there.activity.overall.tradesYear!) / 2);
    expect(busy.activity.overall.trades).toBe(6);
    expect(busy.tradesYear).toBe(busy.activity.overall.tradesYear);
    expect(busy.grade).toBe(busy.activity.overall.read!.grade);
    // The last six months start 183 days back: the two oldest trades fall out of it.
    expect(busy.activity.recent.trades).toBe(5);
    expect(busy.activity.recent.from).toBe(NOW - GRADE_MODEL.sixMonthDays * DAY);
    expect(busy.recentGrade).not.toBeNull();
    // With no waiver or lineup read on hand, trades are the whole grade.
    expect(busy.activity.overall.read!.parts.map((p) => p.key)).toEqual(["trades"]);
    // An owner with no trades is graded F, not left blank.
    expect(book.team("L2", 3)!.grade).not.toBeNull();
    expect(book.owner("quiet")!.activity.overall.read!.parts[0].grade).not.toBe("A");
  });

  it("adds waiver moves and lineups when they are read, a previous owner's weeks left out", () => {
    const adds = Array.from({ length: 12 }, (_, i) => ({ leagueId: "L1", at: NOW - (i + 1) * 5 * DAY, rosterId: 2 }));
    const lineupWeeks = [
      ...[1, 2, 3, 4, 5, 6].map((w) => week("L1", w, w === 2 ? { 2: 1 } : {}, { 2: "busy" })),
      // Two weeks someone else ran roster 2: not counted for "busy".
      week("L1", 7, { 2: 3 }, { 2: "gone" }), week("L1", 8, { 2: 3 }, { 2: "gone" }),
    ];
    const book = buildOwnerBook({ leagues, trades, adds, lineupWeeks, now: NOW, players: {}, values: {}, myOwnerId: "me" });
    const here = book.team("L1", 2)!;
    expect(here.activity.overall.adds).toBe(12);
    expect(here.activity.overall.addsYear).toBeGreaterThan(0);
    expect(here.activity.overall.weeks).toBe(6);
    expect(here.activity.overall.weeksSet).toBe(5);
    expect(here.activity.overall.lineups).toBeCloseTo(5 / 6);
    expect(here.activity.overall.read!.parts.map((p) => p.key)).toEqual(["trades", "waivers", "lineups"]);
    // The league reads every team's weeks, whoever ran them.
    const lg = book.league("L1")!;
    expect(lg.activity.overall.weeks).toBe(24);
    expect(lg.activity.overall.weeksSet).toBe(21);
    expect(lg.grade).toBe(lg.activity.overall.read!.grade);
    expect(lg.activity.overall.read!.parts.map((p) => p.key)).toEqual(["trades", "waivers", "lineups"]);
    // A league's rate is per team: 5 trades, 10 sides, 3 teams.
    expect(lg.activity.overall.trades).toBe(5);
  });

  it("counts answers to the user's offers only from 2026-12-01, and only once there are three", () => {
    const later = Date.UTC(2027, 0, 15);
    const at = (d: string) => (NOW - Date.parse(d)) / DAY;
    const attempts = [
      attempt("NO_RESPONSE", at("2026-11-20")), // before the count begins
      attempt("DECLINED", at("2026-12-05")), attempt("NO_RESPONSE", at("2026-12-10")), attempt("PENDING", at("2027-01-10")),
    ];
    const two = buildOwnerBook({ leagues, trades, attempts, now: later, players: {}, values: {}, myOwnerId: "me" }).team("L1", 2)!;
    expect(two.activity.overall).toMatchObject({ offers: 2, answered: 1, answers: null });
    const three = buildOwnerBook({ leagues, trades, attempts: [...attempts, attempt("COUNTERED", at("2026-12-20"))], now: later, players: {}, values: {}, myOwnerId: "me" }).team("L1", 2)!;
    expect(three.activity.overall).toMatchObject({ offers: 3, answered: 2 });
    expect(three.activity.overall.answers).toBeCloseTo(2 / 3);
    expect(three.activity.overall.read!.parts.map((p) => p.key)).toContain("answers");
  });

  it("keeps trade results off until values and pick values are on hand, then records each side", () => {
    const withAdds = [{ ...trade("L1", 100, [2, 1]), adds: { star: 2, a: 1 } }, { ...trade("L1", 10, [2, 1]), adds: { star: 1, a: 2 } }];
    const off = buildOwnerBook({ leagues, trades: withAdds, now: NOW, players: {}, values: { star: 8000, a: 3000 }, myOwnerId: "me" });
    expect(off.team("L1", 2)!.results.graded).toBe(0);
    const on = buildOwnerBook({ leagues, trades: withAdds, now: NOW, players: {}, values: { star: 8000, a: 3000 }, myOwnerId: "me", pickValue: () => 0 });
    // Only the trade 100 days old is graded; roster 2 got the star.
    expect(on.team("L1", 2)!.results).toMatchObject({ graded: 1, ahead: 1, behind: 0 });
    expect(on.team("L1", 1)!.results).toMatchObject({ graded: 1, ahead: 0, behind: 1 });
    expect(on.owner("busy")!.results.graded).toBe(1);
    expect(on.team("L1", 2)!.results.trades[0]).toMatchObject({ grade: "A", otherRosterId: 1 });
  });
});
