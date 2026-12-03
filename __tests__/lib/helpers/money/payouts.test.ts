import { describe, it, expect } from "vitest";
import {
  bracketPlaces, cleanPayoutMarks, cleanPayoutRules, money, moneyLine, parseMoney, payoutLabel, payoutLines, payoutTotal,
  potLine, ruleWinner, seasonResults, signedMoney, suggestedWinnings, yearTotals, type PayoutRule,
} from "@/lib/helpers/money/payouts";
import type { SleeperRoster } from "@/lib/types";

// Payout rules, final standings, winnings and net (site revamp R11).

const RULES: PayoutRule[] = [
  { id: "a", kind: "place", place: 1, amount: 150 },
  { id: "b", kind: "place", place: 2, amount: 60 },
  { id: "c", kind: "place", place: 3, amount: 30 },
  { id: "d", kind: "points", amount: 40 },
  { id: "e", kind: "record", amount: 10 },
  { id: "f", kind: "other", label: "Weekly high score", amount: 10 },
];

const team = (roster_id: number, wins: number, losses: number, fpts: number, fpts_decimal = 0, ties = 0) =>
  ({ roster_id, settings: { wins, losses, ties, fpts, fpts_decimal } }) as unknown as SleeperRoster;
const ROSTERS = [team(1, 9, 5, 1700, 40), team(2, 11, 3, 1650), team(3, 7, 7, 1500), team(4, 6, 8, 1450)];
// A four-team bracket: 2 beat 3 and 1 beat 4, then 1 beat 2 in the final and 3 beat 4 for third.
const BRACKET = [
  { r: 1, m: 1, w: 2, l: 3 },
  { r: 1, m: 2, w: 1, l: 4 },
  { r: 2, m: 3, w: 1, l: 2, p: 1 },
  { r: 2, m: 4, w: 3, l: 4, p: 3 },
];

describe("money", () => {
  it("reads a typed amount", () => {
    expect(parseMoney("$1,250.50")).toBe(1250.5);
    expect(parseMoney("25 / yr")).toBe(25);
    expect(parseMoney(60)).toBe(60);
    expect(parseMoney("0")).toBe(0);
    expect(parseMoney("")).toBeNull();
    expect(parseMoney("none")).toBeNull();
    expect(parseMoney(-5)).toBeNull();
    expect(parseMoney(Number.NaN)).toBeNull();
  });

  it("writes an amount, a loss with a real minus sign", () => {
    expect(money(25)).toBe("$25");
    expect(money(1250.5)).toBe("$1,250.50");
    expect(money(-40)).toBe("−$40");
    expect(signedMoney(60)).toBe("+$60");
    expect(signedMoney(-25)).toBe("−$25");
    expect(signedMoney(0)).toBe("$0");
  });
});

describe("cleanPayoutRules", () => {
  it("keeps well-formed rules and drops the rest", () => {
    expect(cleanPayoutRules([
      { id: "a", kind: "place", place: 1, amount: "150" },
      { id: "b", kind: "other", label: "  Side pot  ", amount: 20, place: 9 },
      { id: "a", kind: "points", amount: 5 },          // a repeated id
      { id: "x", kind: "place", place: 0, amount: 5 }, // no such place
      { id: "y", kind: "place", amount: 5 },           // a place rule with no place
      { id: "z", kind: "bonus", amount: 5 },           // no such kind
      { id: "", kind: "points", amount: 5 },
      { id: "n", kind: "points", amount: "lots" },
      null, "text",
    ])).toEqual([
      { id: "a", kind: "place", place: 1, amount: 150 },
      { id: "b", kind: "other", label: "Side pot", amount: 20 },
    ]);
    expect(cleanPayoutRules(null)).toEqual([]);
    expect(cleanPayoutRules({ a: 1 })).toEqual([]);
  });

  it("names each rule", () => {
    expect(RULES.map(payoutLabel)).toEqual(["Champion", "Runner-up", "3rd place", "Most points", "Best record", "Weekly high score"]);
    expect(payoutLabel({ id: "o", kind: "other", amount: 1 })).toBe("Other");
    expect(payoutTotal(RULES)).toBe(300);
  });

  it("checks the rules against what the dues bring in", () => {
    expect(potLine(RULES, 12, 25)).toBe("12 teams at $25 bring in $300; the rules pay out $300, all of it.");
    expect(potLine(RULES.slice(0, 2), 12, 25)).toBe("12 teams at $25 bring in $300; the rules pay out $210, $90 less.");
    expect(potLine(RULES, 10, 25)).toBe("10 teams at $25 bring in $250; the rules pay out $300, $50 more.");
    expect(potLine([], 12, 25)).toBeNull();
    expect(potLine(RULES, 12, null)).toBeNull();
    expect(potLine(RULES, 0, 25)).toBeNull();
  });
});

describe("final standings", () => {
  it("reads the places the bracket has decided", () => {
    expect(bracketPlaces(BRACKET)).toEqual({ 1: 1, 2: 2, 3: 3, 4: 4 });
    // The final not played yet: only third place is known.
    expect(bracketPlaces([{ r: 2, m: 3, w: null, l: null, p: 1 }, { r: 2, m: 4, w: 3, l: 4, p: 3 }])).toEqual({ 3: 3, 4: 4 });
    expect(bracketPlaces(null)).toEqual({});
  });

  it("finds the most points and the best record over the regular season", () => {
    const results = seasonResults(ROSTERS, BRACKET);
    expect(results).toEqual({ complete: true, places: { 1: 1, 2: 2, 3: 3, 4: 4 }, mostPoints: 1, bestRecord: 2 });
  });

  it("breaks a record tie on points, and names nobody on an exact points tie", () => {
    const tied = [team(1, 10, 4, 1600), team(2, 10, 4, 1700), team(3, 5, 9, 1700)];
    const results = seasonResults(tied, BRACKET);
    expect(results.bestRecord).toBe(2);
    expect(results.mostPoints).toBeNull();
  });

  it("isn't settled until the final is played", () => {
    const results = seasonResults(ROSTERS, [{ r: 1, m: 1, w: 2, l: 3 }]);
    expect(results.complete).toBe(false);
    expect(ruleWinner(RULES[0], results)).toBeNull();
    expect(ruleWinner(RULES[3], results)).toBeNull(); // most points waits for the season to end too
    expect(suggestedWinnings(RULES, results, 1)).toBeNull();
  });

  it("names nobody with no games on record", () => {
    const results = seasonResults([team(1, 0, 0, 0), team(2, 0, 0, 0)], []);
    expect(results).toMatchObject({ complete: false, mostPoints: null, bestRecord: null });
  });
});

describe("who a rule pays, and what a roster won", () => {
  const results = seasonResults(ROSTERS, BRACKET);

  it("pays each rule's roster", () => {
    expect(RULES.map((r) => ruleWinner(r, results))).toEqual([1, 2, 3, 1, 2, null]);
  });

  it("adds up a roster's winnings, leaving out what nothing can decide", () => {
    expect(suggestedWinnings(RULES, results, 1)).toBe(190); // champion + most points
    expect(suggestedWinnings(RULES, results, 2)).toBe(70);  // runner-up + best record
    expect(suggestedWinnings(RULES, results, 4)).toBe(0);
    expect(suggestedWinnings([], results, 1)).toBeNull();
    expect(suggestedWinnings(RULES, results, null)).toBeNull();
    expect(suggestedWinnings(RULES, null, 1)).toBeNull();
  });
});

describe("payouts sent", () => {
  const results = seasonResults(ROSTERS, BRACKET);
  const ownerOf = (rosterId: number) => ({ 1: "o1", 2: "o2", 3: "o3" } as Record<number, string>)[rosterId] ?? null;

  it("cleans stored marks", () => {
    expect(cleanPayoutMarks({ a: { to: "o1", sent: true }, b: { sent: "yes" }, c: null, d: { to: "" }, e: { to: "o2" } }))
      .toEqual({ a: { to: "o1", sent: true }, e: { to: "o2" } });
    expect(cleanPayoutMarks([1, 2])).toEqual({});
    expect(cleanPayoutMarks(null)).toEqual({});
  });

  it("suggests the standings' owner until the commissioner's pick is saved", () => {
    const lines = payoutLines(RULES, { b: { to: "o9" }, a: { to: "o1", sent: true } }, results, ownerOf);
    expect(lines.map((l) => [l.label, l.to, l.suggested, l.sent])).toEqual([
      ["Champion", "o1", false, true],
      ["Runner-up", "o9", false, false],        // settled differently by the league
      ["3rd place", "o3", true, false],
      ["Most points", "o1", true, false],
      ["Best record", "o2", true, false],
      ["Weekly high score", null, false, false], // nothing says who
    ]);
  });

  it("names nobody before the season is settled", () => {
    const lines = payoutLines(RULES.slice(0, 2), {}, null, ownerOf);
    expect(lines.map((l) => l.to)).toEqual([null, null]);
  });
});

describe("net", () => {
  it("counts a season's dues only once it is marked paid", () => {
    expect(moneyLine("L1", 2026, 25, true, 60)).toEqual({ leagueId: "L1", season: 2026, dues: 25, winnings: 60 });
    expect(moneyLine("L1", 2026, 25, false, 60)).toEqual({ leagueId: "L1", season: 2026, dues: 0, winnings: 60 });
    expect(moneyLine("L1", 2026, null, true, null)).toEqual({ leagueId: "L1", season: 2026, dues: 0, winnings: null });
    expect(moneyLine("L1", 2026, 25, false, null)).toBeNull();
  });

  it("totals by season, newest first", () => {
    const lines = [
      moneyLine("L1", 2026, 25, true, 60)!,
      moneyLine("L2", 2026, 20, true, null)!,
      moneyLine("L1", 2025, 25, true, 0)!,
      moneyLine("L3", 2027, 10, true, null)!,
    ];
    expect(yearTotals(lines)).toEqual([
      { season: 2027, dues: 10, winnings: 0, net: -10, leagues: 1, open: 1 },
      { season: 2026, dues: 45, winnings: 60, net: 15, leagues: 2, open: 1 },
      { season: 2025, dues: 25, winnings: 0, net: -25, leagues: 1, open: 0 },
    ]);
    expect(yearTotals([])).toEqual([]);
  });
});
