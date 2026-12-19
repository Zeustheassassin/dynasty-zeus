// A league's trade record, every owner in one table (2026-12-19): W–T–L, the value won or lost over all of a team's
// trades together, and the dates the graded trades were made between.

import { describe, it, expect } from "vitest";
import { buildOwnerBook, type OwnerBookInput, type OwnerLeagueInput, type OwnerTrade } from "../../../../lib/helpers/owners/ownerBook";
import { gradedWindow, leagueTradeTable, recordText, windowDates } from "../../../../lib/helpers/owners/leagueTradeTable";
import { myTradeRecord, netText } from "../../../../lib/helpers/owners/myTradeRecord";
import { emptyResults, netEdge } from "../../../../lib/helpers/owners/tradeResults";
import { GRADE_MODEL } from "../../../../lib/helpers/owners/grades";

const DAY = 86_400_000;
// Noon UTC, so a printed date is the same day in any time zone.
const NOW = Date.UTC(2026, 11, 1, 12);

function league(id: string, rosters: Array<[number, string, string[]]>, startupEnd = 0, yearStart = 0): OwnerLeagueInput {
  return {
    leagueId: id, name: id, startupEnd, yearStart,
    rosters: rosters.map(([rosterId, ownerId, players]) => ({ rosterId, ownerId, players })),
    names: Object.fromEntries(rosters.map(([, o]) => [o, `name-${o}`])),
  };
}
const trade = (leagueId: string, daysAgo: number, rosters: number[], adds: Record<string, number>): OwnerTrade => ({
  leagueId, at: NOW - daysAgo * DAY, rosters, adds, drops: {}, picks: [], creator: null,
});

const players: OwnerBookInput["players"] = {
  qb1: { position: "QB" }, rb1: { position: "RB" }, wr1: { position: "WR" }, te1: { position: "TE" }, wr2: { position: "WR" },
};
const values = { qb1: 8000, rb1: 6000, wr1: 3000, te1: 2900, wr2: 600 };
// L1 rolled over into this season 420 days ago, so its league year holds the trade made 400 days ago.
const leagues = [
  league("L1", [[1, "me", []], [2, "o2", []], [3, "o3", []], [4, "o4", []]], 0, NOW - 420 * DAY),
  league("L2", [[1, "me", []], [2, "o5", []]], NOW - 100 * DAY),
];
const trades = [
  trade("L1", 400, [1, 2], { qb1: 1, wr1: 2 }),   // 1 got 8,000 for 3,000
  trade("L1", 90, [1, 3], { wr1: 1, rb1: 3 }),    // 1 got 3,000 for 6,000
  trade("L1", 60, [2, 3], { te1: 2, wr1: 3 }),    // 2 got 2,900 for 3,000: about even
  trade("L1", 45, [2, 3], { wr2: 2, rb1: 3 }),    // 2 got 600 for 6,000
  trade("L1", 10, [1, 4], { qb1: 4, te1: 1 }),    // too new to grade
  trade("L2", 200, [1, 2], { qb1: 1, wr1: 2 }),   // before L2's startup draft ended: not a trade to grade
  trade("L2", 50, [1, 2], { rb1: 1, wr1: 2 }),
];
const input: OwnerBookInput = { leagues, trades, now: NOW, players, values, myOwnerId: "me", pickValue: () => 0, detailLeagues: new Set() };

describe("leagueTradeTable", () => {
  const book = buildOwnerBook(input);
  const table = leagueTradeTable(book, "L1")!;

  it("lists every team, the user's too, the most value won first and teams with nothing graded last", () => {
    expect(table.rows.map((r) => r.rosterId)).toEqual([3, 1, 2, 4]);
    expect(table.rows.map((r) => r.mine)).toEqual([false, true, false, false]);
    expect(table.rows.map((r) => recordText(r.results))).toEqual(["2–1–0", "1–0–1", "0–1–2", "0–0–0"]);
    expect(table.trades).toBe(4);
  });

  it("reads the value over all of a team's trades together, a big trade counting for more", () => {
    const [three, one, two, four] = table.rows;
    // Roster 1: got 8,000 + 3,000 against 3,000 + 6,000.
    expect(one.net).toBeCloseTo((11000 - 9000) / 11000, 12);
    // Roster 3: got 6,000 + 3,000 + 6,000 against 3,000 + 2,900 + 600.
    expect(three.net).toBeCloseTo((15000 - 6500) / 15000, 12);
    // Roster 2: got 3,000 + 2,900 + 600 against 8,000 + 3,000 + 6,000.
    expect(two.net).toBeCloseTo((6500 - 17000) / 17000, 12);
    expect(four.net).toBeNull();
    expect([netText(three.results), netText(one.results), netText(two.results), netText(four.results)]).toEqual(["+57%", "+18%", "−62%", null]);
    // The mean of the two trades' edges would say +6%: the bigger trade is what the total follows.
    expect(one.results.edge).toBeCloseTo((0.625 - 0.5) / 2, 12);
  });

  it("gives the user's row the number their own record shows", () => {
    const mine = myTradeRecord(book, () => null)!.leagues.find((l) => l.leagueId === "L1")!;
    expect(netEdge(mine.results)).toBe(table.rows.find((r) => r.mine)!.net);
  });

  it("is nothing for a league the book does not hold", () => {
    expect(leagueTradeTable(book, "nope")).toBeNull();
  });
});

describe("gradedWindow", () => {
  const book = buildOwnerBook(input);

  it("runs from the first trade on record to 30 days ago", () => {
    expect(gradedWindow(book, "L1")).toEqual({ from: NOW - 400 * DAY, through: NOW - GRADE_MODEL.tradeResult.minDays * DAY });
    expect(gradedWindow(book, null)).toEqual({ from: NOW - 400 * DAY, through: NOW - 30 * DAY });
    expect(windowDates(gradedWindow(book, "L1")!)).toBe("Oct 27, 2025 and Nov 1, 2026");
  });

  it("starts a league at its startup draft, and grades nothing made before it", () => {
    expect(gradedWindow(book, "L2")!.from).toBe(NOW - 100 * DAY);
    expect(book.team("L2", 1)!.results.graded).toBe(1);
  });

  it("reaches back to the day the league rolled over: a trade of the season before is not graded", () => {
    const old = buildOwnerBook({ ...input, trades: [trade("L1", 500, [1, 2], { qb1: 1, wr1: 2 }), ...trades] });
    expect(gradedWindow(old, "L1")!.from).toBe(NOW - 420 * DAY);
    expect(gradedWindow(old, null)!.from).toBe(NOW - 420 * DAY);
    expect(old.team("L1", 1)!.results.graded).toBe(2);
  });

  it("reaches back six months when the league year is shorter than that, or isn't known", () => {
    const sixMonths = NOW - GRADE_MODEL.sixMonthDays * DAY;
    const two = [trade("L1", 250, [1, 2], { qb1: 1, wr1: 2 }), trade("L1", 150, [1, 3], { wr1: 1, rb1: 3 })];
    for (const yearStart of [NOW - 60 * DAY, 0]) {
      const book = buildOwnerBook({ ...input, leagues: [{ ...leagues[0], yearStart }], trades: two });
      expect(gradedWindow(book, "L1")!.from).toBe(sixMonths);
      expect(book.league("L1")!.resultsFrom).toBe(sixMonths);
      expect(book.team("L1", 1)!.results.graded).toBe(1);
    }
  });

  it("leaves the activity grade's own two years alone", () => {
    const book = buildOwnerBook({ ...input, trades: [trade("L1", 500, [1, 2], { qb1: 1, wr1: 2 }), ...trades] });
    expect(book.league("L1")!.activity.overall.from).toBe(NOW - 500 * DAY);
    expect(book.team("L1", 1)!.activity.overall.trades).toBe(4);
  });

  it("is nothing when no trade on record can be 30 days old", () => {
    const fresh = buildOwnerBook({ ...input, trades: [trade("L1", 10, [1, 4], { qb1: 4, te1: 1 })] });
    expect(gradedWindow(fresh, "L1")).toBeNull();
    expect(gradedWindow(buildOwnerBook({ ...input, trades: [] }), null)).toBeNull();
    expect(leagueTradeTable(fresh, "L1")!.trades).toBe(0);
  });
});

describe("netEdge", () => {
  it("is null with nothing graded", () => {
    expect(netEdge(emptyResults())).toBeNull();
  });
});
