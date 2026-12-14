// draftPickOriginals: which pick a real draft pick was (D8d of the 12/13 depth chart picks plan).

import { describe, expect, it } from "vitest";
import { pickOriginals, type PickForOriginal } from "../../lib/draftPickOriginals";
import type { DraftCapital, OwnedPick } from "../../lib/nflDraftPicks";

const Y = 2027;
// A 32-team order: team i + 1 at slot i + 1, no rotations (round 2 the same).
const TEAMS = Array.from({ length: 32 }, (_, i) => i + 1);
const order = { year: Y, basis: "final" as const, order: TEAMS, rotations: [] as number[][], unbroken: [] as number[][] };
const real = (round: number, pick: number, team: number): PickForOriginal => ({ overall: (round - 1) * 32 + pick, round, pick, nfl_team_id: team });
const owned = (round: number, original: number, owner: number): OwnedPick => ({
  year: Y, round, day: 1, original, owner, via: original === owner ? [original] : [original, owner],
  conditional: false, relabeled: false, resolved: false, trade: null,
});
/** Every team owns its own picks in rounds 1–2, except the moves listed (round, original, new owner). */
const capital = (moves: [number, number, number][] = []): DraftCapital => {
  const all: OwnedPick[] = [];
  for (const round of [1, 2]) for (const t of TEAMS) {
    const m = moves.find(([r, o]) => r === round && o === t);
    all.push(owned(round, t, m ? m[2] : t));
  }
  return { year: Y, issues: [], teams: TEAMS.map((t) => ({ teamId: t, year: Y, picks: all.filter((p) => p.owner === t), byRound: [], byDay: [0, 0, 0] })) };
};

describe("pickOriginals", () => {
  it("gives each pick the team whose slot it is, through a trade the page lists", () => {
    const m = pickOriginals([real(1, 1, 1), real(1, 7, 20), real(2, 7, 7)], order, capital([[1, 7, 20]]), Y);
    expect(m.get(1)).toBe(1);
    expect(m.get(7)).toBe(7); // team 20 made pick 7: team 7's, traded
    expect(m.get(39)).toBe(7);
  });

  it("a forfeited pick ahead moves the rest of the round up a number: read off the owners", () => {
    // Team 3 forfeited its first: real pick 3 is team 4's, pick 4 team 5's ... 31 picks in the round.
    const round = TEAMS.filter((t) => t !== 3).map((t, i) => real(1, i + 1, t));
    const m = pickOriginals(round, order, capital(), Y);
    expect([m.get(1), m.get(2), m.get(3), m.get(4), m.get(31)]).toEqual([1, 2, 4, 5, 32]);
  });

  it("a draft-day swap the page doesn't list keeps each pick's place (2026: DAL at 11 was MIA's)", () => {
    const round = TEAMS.map((t) => real(1, t, t === 11 ? 12 : t === 12 ? 11 : t));
    const m = pickOriginals(round, order, capital(), Y);
    expect([m.get(11), m.get(12)]).toEqual([11, 12]);
    // A team moving up two (HOU 28 → 26 with BUF, 2026): the same.
    const up2 = TEAMS.map((t) => real(1, t, t === 26 ? 28 : t === 28 ? 26 : t));
    expect(pickOriginals(up2, order, capital(), Y).get(26)).toBe(26);
  });

  it("teams level on record and schedule: a pick made by one of their picks' owners is that pick", () => {
    // The order put 5 before 6 by a stand-in; the NFL had 6 first. Pick 5 is made by 6 (it owns 6's own pick).
    const tied = { ...order, unbroken: [[5, 6]] };
    const m = pickOriginals([real(1, 5, 6), real(1, 6, 5)], tied, capital(), Y);
    expect([m.get(5), m.get(6)]).toEqual([6, 5]);
  });

  it("two picks of one team in a round: each its own original, nearest first", () => {
    const m = pickOriginals([real(1, 5, 5), real(1, 6, 5)], order, capital([[1, 6, 5]]), Y);
    expect([m.get(5), m.get(6)]).toEqual([5, 6]);
  });

  it("a draft-day trade the page doesn't list yet: the team at the exact slot", () => {
    const m = pickOriginals([real(1, 9, 30)], order, capital(), Y);
    expect(m.get(9)).toBe(9);
  });

  it("a compensatory pick (past 32 in its round) and a team-less pick are unknown", () => {
    const m = pickOriginals([real(3, 33, 4), { ...real(1, 2, 2), nfl_team_id: null }], order, capital(), Y);
    expect(m.get(97)).toBeNull();
    expect(m.get(2)).toBeNull();
  });

  it("without the page: the order alone, the exact slot only", () => {
    const m = pickOriginals([real(1, 3, 20)], order, null, Y);
    expect(m.get(3)).toBe(3);
  });

  it("nothing until the order is final, and nothing for another draft's order", () => {
    expect(pickOriginals([real(1, 1, 1)], { ...order, basis: "playoffs" }, capital(), Y).size).toBe(0);
    expect(pickOriginals([real(1, 1, 1)], { ...order, year: 2026 }, capital(), Y).size).toBe(0);
  });

  it("reads the round's rotation for a tied group", () => {
    const rot = { ...order, rotations: [[1, 2]], unbroken: [] };
    // Round 2: team 2 picks first, team 1 second.
    const m = pickOriginals([real(2, 1, 2), real(2, 2, 1)], rot, capital(), Y);
    expect([m.get(33), m.get(34)]).toEqual([2, 1]);
  });
});
