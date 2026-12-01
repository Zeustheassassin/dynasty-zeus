// Tests for the Direction card (Finder rework stage 20): the why is always shown, and the lane picker on the user's
// own team sets, changes and clears their call.
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { DirectionBadge, DirectionCard } from "@/components/shared/DirectionCard";
import { applyLaneOverride, classifyLeague, type DirectionTeamInput } from "@/lib/helpers/direction/teamDirection";

const teams: DirectionTeamInput[] = [40, 30, 20, 6, 3, 1].map((title, i) => ({
  rosterId: i + 1, players: [100 - i * 5, 100 - i * 5, 100 - i * 5], picks: [0, 0, 0],
  odds: { playoff: [99, 95, 90, 70, 20, 3][i], title }, oldShare: 0.1, fading: [], marketValue: 1000 - i,
}));
const directions = classifyLeague({ season: 2026, week: 10, teams, betas: [12, 6, 5] });
const fringe = directions.get(4)!;

afterEach(cleanup);

describe("DirectionBadge", () => {
  it("shows the label, with chasing when it applies", () => {
    render(<DirectionBadge direction={{ label: "Contender", chasing: true, headline: "x" }} />);
    expect(screen.getByText("Contender · chasing")).toBeTruthy();
  });
});

describe("DirectionCard", () => {
  it("shows the read, the three seasons and why", () => {
    render(<DirectionCard direction={fringe} />);
    expect(screen.getByText("Fringe")).toBeTruthy();
    expect(screen.getByText(fringe.headline)).toBeTruthy();
    expect(screen.getByText("2026")).toBeTruthy();
    expect(screen.getByText("2028")).toBeTruthy();
    expect(screen.getByText("Why")).toBeTruthy();
    expect(screen.getByText(fringe.why[0])).toBeTruthy();
    // No lane picker unless the caller can save a choice.
    expect(screen.queryByText(/Disagree/)).toBeNull();
  });
  it("says when the lines are the market stand-in", () => {
    render(<DirectionCard direction={fringe} source="market" />);
    expect(screen.getByText(/couldn't be read/)).toBeTruthy();
  });
  it("picking another lane saves it", () => {
    const onChooseLane = vi.fn();
    render(<DirectionCard direction={fringe} onChooseLane={onChooseLane} />);
    expect(screen.getByRole("button", { name: "Sell" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Push" }));
    expect(onChooseLane).toHaveBeenCalledWith("push");
    fireEvent.click(screen.getByRole("button", { name: "Sell" }));
    expect(onChooseLane).toHaveBeenCalledTimes(1);
  });
  it("with a call in place: shows what the app reads, and going back to it clears the call", () => {
    const onChooseLane = vi.fn();
    render(<DirectionCard direction={applyLaneOverride(fringe, "push", "2026-12-31T12:00:00.000Z")} onChooseLane={onChooseLane} />);
    expect(screen.getByText("Your call")).toBeTruthy();
    expect(screen.getByText(/The app reads Sell/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sell" }));
    expect(onChooseLane).toHaveBeenLastCalledWith(null);
    fireEvent.click(screen.getByRole("button", { name: "Build" }));
    expect(onChooseLane).toHaveBeenLastCalledWith("build");
    fireEvent.click(screen.getByRole("button", { name: /Use the app's read/ }));
    expect(onChooseLane).toHaveBeenLastCalledWith(null);
  });
});
