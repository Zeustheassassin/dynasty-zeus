// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import ClassCountsPanel from "../../../components/scouting/ClassCountsPanel";
import type { HubHeaderYear } from "../../../lib/scouting/hubHeaderCounts";

// 2026-12-08, the user: "make this so it shows whats selected", and for "Only 2027 WRs or only the 2027 class" the
// type enlarges to fill the space of the four lines.

const cell = (pos: string, prospects: number, snaps: number) => ({ pos, prospects, full: 1, partial: 2, logged: 0, games: 3, snaps });
const breakdown: HubHeaderYear[] = [
  { year: 2027, positions: [cell("QB", 73, 2437), cell("RB", 120, 6464), cell("WR", 154, 10254), cell("TE", 77, 2422)] },
  { year: 2028, positions: [cell("QB", 29, 666), cell("RB", 36, 708), cell("WR", 27, 231), cell("TE", 8, 0)] },
];

afterEach(cleanup);

describe("ClassCountsPanel", () => {
  it("nothing picked: the whole grid under the colour key, no title", () => {
    render(<ClassCountsPanel id="x" breakdown={breakdown} year={null} pos={null} />);
    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.getByText("2028")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Every class" })).toBeNull();
  });

  it("a class picked: a table of its four positions", () => {
    render(<ClassCountsPanel id="x" breakdown={breakdown} year={2027} pos={null} />);
    expect(screen.getByRole("heading", { name: "2027 class" })).toBeTruthy();
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows.map((r) => r.querySelector("th")?.textContent)).toEqual(["QB", "RB", "WR", "TE"]);
    expect(screen.getByText("10,254")).toBeTruthy();
    expect(screen.queryByText("2028")).toBeNull();
  });

  it("a position picked: a table of its classes", () => {
    render(<ClassCountsPanel id="x" breakdown={breakdown} year={null} pos="WR" />);
    expect(screen.getByRole("heading", { name: "WR · every class" })).toBeTruthy();
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows.map((r) => r.querySelector("th")?.textContent)).toEqual(["2027", "2028"]);
  });

  it("both picked: six big numbers, and Every class opens the whole grid", () => {
    render(<ClassCountsPanel id="x" breakdown={breakdown} year={2027} pos="WR" />);
    expect(screen.getByRole("heading", { name: "2027 class · WR" })).toBeTruthy();
    expect(screen.getByText("154")).toBeTruthy();
    expect(screen.getByText("Snaps").tagName).toBe("DT");
    fireEvent.click(screen.getByRole("button", { name: "Every class" }));
    expect(screen.getByText("2028")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Just 2027 class · WR" }));
    expect(screen.queryByText("2028")).toBeNull();
  });
});
