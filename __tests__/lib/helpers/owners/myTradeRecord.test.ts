// The user's own trade record (2026-12-08): read back out of the owner book, per league and together.

import { describe, it, expect } from "vitest";
import { buildOwnerBook, type OwnerBookInput, type OwnerLeagueInput, type OwnerTrade } from "../../../../lib/helpers/owners/ownerBook";
import { edgeText, myTradeRecord, ownerBookLeagueValues, resultsText } from "../../../../lib/helpers/owners/myTradeRecord";
import { emptyResults } from "../../../../lib/helpers/owners/tradeResults";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 1);

function league(id: string, rosters: Array<[number, string, string[]]>): OwnerLeagueInput {
  return {
    leagueId: id, name: id, startupEnd: 0,
    rosters: rosters.map(([rosterId, ownerId, players]) => ({ rosterId, ownerId, players })),
    names: Object.fromEntries(rosters.map(([, o]) => [o, `name-${o}`])),
  };
}
const trade = (leagueId: string, daysAgo: number, rosters: number[], adds: Record<string, number>): OwnerTrade => ({
  leagueId, at: NOW - daysAgo * DAY, rosters, adds, drops: {}, picks: [], creator: null,
});

const players: OwnerBookInput["players"] = {
  qb1: { position: "QB", age: 26 }, rb1: { position: "RB", age: 23 }, wr1: { position: "WR", age: 24 }, te1: { position: "TE", age: 27 },
};
const values = { qb1: 8000, rb1: 6000, wr1: 3000, te1: 2900 };
// The user is roster 1 in L1 and roster 2 in L2, and in no trade in L3.
const leagues = [
  league("L1", [[1, "me", ["qb1"]], [2, "o2", ["wr1"]], [3, "o3", ["rb1"]]]),
  league("L2", [[1, "o2", ["wr1"]], [2, "me", ["rb1"]], [3, "o4", ["te1"]]]),
  league("L3", [[1, "me", ["te1"]], [2, "o5", ["qb1"]]]),
];
const trades = [
  trade("L1", 90, [1, 2], { qb1: 1, wr1: 2 }),   // got 8,000 for 3,000: ahead
  trade("L1", 60, [1, 3], { wr1: 1, rb1: 3 }),   // got 3,000 for 6,000: behind
  trade("L1", 45, [2, 3], { te1: 2, wr1: 3 }),   // not the user's
  trade("L2", 50, [2, 3], { wr1: 2, te1: 3 }),   // got 3,000 for 2,900: about even
  trade("L2", 10, [2, 1], { qb1: 2, te1: 1 }),   // too new to grade
];
const input: OwnerBookInput = { leagues, trades, now: NOW, players, values, myOwnerId: "me", pickValue: () => 0, detailLeagues: new Set() };

describe("myTradeRecord", () => {
  const book = buildOwnerBook(input);
  const record = myTradeRecord(book, (id) => `League ${id}`)!;

  it("counts the user's graded trades in each league, the busiest league first", () => {
    expect(record.leagues.map((l) => l.leagueId)).toEqual(["L1", "L2", "L3"]);
    const [l1, l2, l3] = record.leagues;
    expect(l1).toMatchObject({ name: "League L1", rosterId: 1 });
    expect([l1.results.ahead, l1.results.even, l1.results.behind, l1.results.graded]).toEqual([1, 0, 1, 2]);
    expect([l2.results.ahead, l2.results.even, l2.results.behind, l2.results.graded]).toEqual([0, 1, 0, 1]);
    expect(l3.results.graded).toBe(0);
  });

  it("adds the leagues up, the trades newest first, each naming the other side", () => {
    const { overall } = record;
    expect([overall.ahead, overall.even, overall.behind, overall.graded]).toEqual([1, 1, 1, 3]);
    expect(overall.trades.map((t) => `${t.leagueId}:${t.otherRosterId}`)).toEqual(["L2:3", "L1:3", "L1:2"]);
    expect(overall.trades.map((t) => t.grade)).toEqual(["C", "F", "A"]);
    expect(record.from).toBe(NOW - 90 * DAY);
  });

  it("matches what the book says of the user as an owner", () => {
    expect(record.overall.graded).toBe(book.owner("me")!.results.graded);
    expect(record.overall.edge).toBeCloseTo(book.owner("me")!.results.edge!, 12);
  });

  it("is nothing when the book holds no team of the user's", () => {
    expect(myTradeRecord(buildOwnerBook({ ...input, myOwnerId: "someone-else" }), () => null)).toBeNull();
  });

  it("names a league it has no name for", () => {
    expect(myTradeRecord(book, () => null)!.leagues[0].name).toBe("League");
  });
});

describe("the record in words", () => {
  it("says ahead, even and behind, or that nothing is old enough", () => {
    expect(resultsText({ ...emptyResults(), graded: 3, ahead: 1, even: 1, behind: 1 })).toBe("Ahead in 1, even in 1, behind in 1 of 3 trades 30+ days old");
    expect(resultsText({ ...emptyResults(), graded: 1, ahead: 1 })).toBe("Ahead in 1, even in 0, behind in 0 of 1 trade 30+ days old");
    expect(resultsText(emptyResults())).toBe("No trades 30+ days old to grade yet");
  });
  it("writes the mean edge as a signed percent", () => {
    expect(edgeText({ edge: 0.064, graded: 4 })).toBe("+6%");
    expect(edgeText({ edge: -0.128, graded: 2 })).toBe("−13%");
    expect(edgeText({ edge: 0.001, graded: 2 })).toBe("0%");
    expect(edgeText({ edge: null, graded: 0 })).toBeNull();
  });
});

describe("ownerBookLeagueValues", () => {
  it("gives each league its own map, the league on screen the screen's", () => {
    const out = ownerBookLeagueValues({ L1: { dynasty: { a: 1 } }, L2: { dynasty: { a: 2 } }, L3: { dynasty: {} } }, "L2", { a: 9 });
    expect(out).toEqual({ L1: { a: 1 }, L2: { a: 9 } });
  });
  it("keeps a league's saved map when the screen's is empty or no league is picked", () => {
    expect(ownerBookLeagueValues({ L2: { dynasty: { a: 2 } } }, "L2", {})).toEqual({ L2: { a: 2 } });
    expect(ownerBookLeagueValues({ L2: { dynasty: { a: 2 } } }, null, { a: 9 })).toEqual({ L2: { a: 2 } });
  });
});
