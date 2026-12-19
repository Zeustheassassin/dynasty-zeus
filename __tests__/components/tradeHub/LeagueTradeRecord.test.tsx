// A league's trade record on screen (2026-12-19): every owner's W–T–L and value won or lost, under its league and dates.

import { afterEach, describe, it, expect } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

import { LeagueTradeRecordView } from "@/components/tradeHub/LeagueTradeRecord";
import type { LeagueTradeRow, LeagueTradeTable } from "@/lib/helpers/owners/leagueTradeTable";
import { emptyResults, netEdge } from "@/lib/helpers/owners/tradeResults";

const DAY = 86_400_000;
const AT = Date.UTC(2026, 11, 1, 12);
const row = (rosterId: number, name: string, mine: boolean, w: number, t: number, l: number, got: number, gave: number): LeagueTradeRow => {
  const results = { ...emptyResults(), graded: w + t + l, ahead: w, even: t, behind: l, got, gave };
  return { rosterId, name, mine, results, net: netEdge(results) };
};
const table: LeagueTradeTable = {
  leagueId: "L1",
  rows: [row(3, "Carol", false, 2, 1, 0, 15000, 6500), row(1, "Me", true, 1, 0, 1, 11000, 10500), row(2, "Bob", false, 0, 1, 2, 6500, 12000), row(4, "Dan", false, 0, 0, 0, 0, 0)],
  trades: 4,
  window: { from: AT - 400 * DAY, through: AT - 30 * DAY },
};

afterEach(cleanup);

describe("LeagueTradeRecordView", () => {
  it("names the league and the dates, then every owner with W–T–L and the value won or lost", () => {
    render(<LeagueTradeRecordView table={table} leagueName="Alpha League" />);
    const panel = screen.getByRole("region", { name: "League trade record" });
    expect(panel.textContent).toContain("Alpha League: all 4 two-team trades made between Oct 27, 2025 and Nov 1, 2026, graded at today's values.");
    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(rows.map((r) => r.textContent)).toEqual([
      "PlaceOwnerW–T–LValue",
      "1Carol2–1–0+57%",
      "2Me (you)1–0–1+5%",
      "3Bob0–1–2−46%",
      "Dan0–0–0–",
    ]);
    expect(panel.textContent).toContain("W = ahead by 9% or more, T = about even, L = behind by 9% or more.");
  });

  it("colours a number only outside the about-even band", () => {
    render(<LeagueTradeRecordView table={table} leagueName="Alpha League" />);
    const cell = (text: string) => screen.getByText(text).className;
    expect(cell("+57%")).toContain("text-good");
    expect(cell("+5%")).toContain("text-ink-2");
    expect(cell("−46%")).toContain("text-bad");
  });

  it("says so when nothing is old enough to grade, with no table", () => {
    render(<LeagueTradeRecordView table={{ ...table, rows: [row(4, "Dan", false, 0, 0, 0, 0, 0)], trades: 0, window: null }} leagueName="Alpha League" />);
    expect(screen.getByRole("region", { name: "League trade record" }).textContent).toContain("Alpha League: no trade to grade yet.");
    expect(screen.queryByRole("table")).toBeNull();
  });
});
