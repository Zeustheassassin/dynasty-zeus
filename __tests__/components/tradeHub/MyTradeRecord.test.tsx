// The user's own trade record on screen (2026-12-08): one league's, or every league's with a table by league.

import { afterEach, describe, it, expect, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
// The view takes its record as a prop; the book hook beside it (and its Supabase client) is not under test here.
vi.mock("@/hooks/useOwnerBook", () => ({ useOwnerBook: () => ({ book: null, ready: false, error: null }) }));

import { MyTradeRecordView } from "@/components/tradeHub/MyTradeRecord";
import type { MyTradeRecord } from "@/lib/helpers/owners/myTradeRecord";
import { addResult, emptyResults, mergeResults, type TradeResult } from "@/lib/helpers/owners/tradeResults";
import type { Grade } from "@/lib/helpers/owners/grades";

const DAY = 86_400_000;
// Noon UTC, so the dates on screen read the same day in any time zone the tests run in.
const AT = Date.UTC(2026, 9, 1, 12);
// What roster 1 got and gave: the bigger side is 1,000, so the edge is the gap over 1,000.
const result = (leagueId: string, daysBefore: number, other: number, edge: number, grade: Grade): TradeResult => {
  const got = edge >= 0 ? 1000 : 1000 * (1 + edge), gave = edge >= 0 ? 1000 * (1 - edge) : 1000;
  return {
    leagueId, at: AT - daysBefore * DAY,
    sides: new Map([[1, { edge, grade, got, gave }], [other, { edge: -edge, grade: "C", got: gave, gave: got }]]),
  };
};
const league = (leagueId: string, name: string, results: TradeResult[]) => {
  const record = emptyResults();
  for (const r of results) addResult(record, r, 1);
  record.trades.sort((a, b) => b.at - a.at);
  return { leagueId, name, rosterId: 1, results: record, window: { from: AT - 300 * DAY, through: AT - 30 * DAY } };
};
const L1 = league("L1", "Alpha League", [result("L1", 1, 2, 0.4, "A"), result("L1", 2, 3, -0.3, "F"), result("L1", 3, 4, 0.1, "B")]);
const L2 = league("L2", "Bravo League", [result("L2", 5, 2, 0.02, "C")]);
const L3 = league("L3", "Quiet League", []);
const record: MyTradeRecord = {
  overall: mergeResults([L1.results, L2.results, L3.results]), leagues: [L1, L2, L3], from: AT - 400 * DAY,
  window: { from: AT - 400 * DAY, through: AT - 30 * DAY },
};
const nameOfRoster = (leagueId: string, rosterId: number) => `${leagueId} team ${rosterId}`;

afterEach(cleanup);

describe("MyTradeRecordView", () => {
  it("every league: the total, a row per league with graded trades, and each trade with its league", () => {
    render(<MyTradeRecordView record={record} leagueId={null} nameOfRoster={nameOfRoster} />);
    const panel = screen.getByRole("region", { name: "Your trade record" });
    expect(panel.textContent).toContain("Ahead in 2, even in 1, behind in 1 of 4 trades 30+ days old");
    expect(panel.textContent).not.toContain("This league:");
    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(rows).toHaveLength(3);
    // Value won or lost over the league's trades together: got 1,000 + 700 + 1,000 against 600 + 1,000 + 900.
    expect(rows[1].textContent).toBe("Alpha League2013+7%");
    expect(rows[2].textContent).toBe("Bravo League0101+2%");
    expect(panel.textContent).toContain("Two-team trades made between Aug 27, 2025 and Sep 1, 2026, every league, graded at today's values.");
    expect(panel.textContent).toContain("of 4 trades 30+ days old, +6% in value.");
    expect(panel.textContent).toContain("1 more league with no trade old enough to grade.");
    const trades = within(panel).getAllByRole("listitem");
    expect(trades).toHaveLength(4);
    expect(trades[0].textContent).toContain("with L1 team 2 · Alpha League");
    expect(trades[3].textContent).toContain("with L2 team 2 · Bravo League");
  });

  it("one league: its own line first, its trades only, no table", () => {
    render(<MyTradeRecordView record={record} leagueId="L1" nameOfRoster={nameOfRoster} />);
    const panel = screen.getByRole("region", { name: "Your trade record" });
    expect(panel.textContent).toContain("This league: Ahead in 2, even in 0, behind in 1 of 3 trades 30+ days old");
    // The league's own dates; the every-league line says where its longer record starts.
    expect(panel.textContent).toContain("Two-team trades made between Dec 5, 2025 and Sep 1, 2026 in this league, graded at today's values.");
    expect(panel.textContent).toContain("Every league since Aug 27, 25: Ahead in 2, even in 1, behind in 1 of 4 trades 30+ days old");
    expect(screen.queryByRole("table")).toBeNull();
    const trades = within(panel).getAllByRole("listitem");
    expect(trades.map((t) => t.textContent!.slice(0, 1))).toEqual(["A", "F", "B"]);
    expect(trades[0].textContent).not.toContain("Alpha League");
  });

  it("a league with nothing graded says so and still shows the total", () => {
    render(<MyTradeRecordView record={record} leagueId="L3" nameOfRoster={nameOfRoster} />);
    const panel = screen.getByRole("region", { name: "Your trade record" });
    expect(panel.textContent).toContain("This league: No trades 30+ days old to grade yet.");
    expect(panel.textContent).toContain("Every league since Aug 27, 25: Ahead in 2");
    expect(within(panel).queryAllByRole("listitem")).toHaveLength(0);
  });

  it("lists the eight leagues with the most graded trades until Show all", () => {
    const leagues = Array.from({ length: 11 }, (_, i) => league(`L${i}`, `League ${i}`, [result(`L${i}`, i + 1, 2, 0.4, "A")]));
    render(<MyTradeRecordView record={{ overall: mergeResults(leagues.map((l) => l.results)), leagues, from: null, window: null }} leagueId={null} nameOfRoster={nameOfRoster} />);
    expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(9);
    fireEvent.click(screen.getByRole("button", { name: "Show all 11 leagues" }));
    expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(12);
    expect(screen.getByRole("button", { name: "Show the 8 with the most trades" })).toBeTruthy();
  });

  it("folds trades past the first six away", () => {
    const many = league("L1", "Alpha League", Array.from({ length: 9 }, (_, i) => result("L1", i + 1, 2, 0.4, "A")));
    render(<MyTradeRecordView record={{ overall: many.results, leagues: [many], from: null, window: null }} leagueId="L1" nameOfRoster={nameOfRoster} />);
    expect(screen.getByText("3 more")).toBeTruthy();
  });
});
