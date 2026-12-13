// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { DraftNightProvider } from "@/lib/DraftNightContext";
import { NO_DRAFT_NIGHT, type DraftNightState } from "@/hooks/useDraftNight";
import type { LeagueDraftNight } from "@/lib/helpers/draftNight/draftNight";
import DraftNightBanner from "@/components/DraftNightBanner";

// Draft night's banner (Finder rework stage 29): on the clock in a startup, its line opens the Startup Board (startup
// draft plan S6, the live startup board) and Sleeper's room; a rookie draft's opens the Live Draft Board.

afterEach(cleanup);

const night = (kind: "startup" | "rookie", leagueId: string, name: string) => ({
  row: { draftId: `D${leagueId}`, leagueId, leagueName: name, kind, group: "clock", current: { slot: "3.04", pickNo: 28 }, onClockSince: null },
  reads: new Map(),
}) as unknown as LeagueDraftNight;

function renderBanner(clock: LeagueDraftNight[]) {
  const spies = { onOpenDraft: vi.fn(), onOpenStartup: vi.fn(), onOpenTrades: vi.fn(), onOpenAllDrafts: vi.fn() };
  const state: DraftNightState = { ...NO_DRAFT_NIGHT, clock, live: clock.length };
  render(<DraftNightProvider value={state}><DraftNightBanner {...spies} /></DraftNightProvider>);
  return spies;
}

describe("DraftNightBanner", () => {
  it("a startup's line opens its Startup Board, with Sleeper's room beside it", () => {
    const s = renderBanner([night("startup", "L1", "Dyenasty 2.0")]);
    expect(screen.getByRole("status").textContent).toContain("Dyenasty 2.0 · Startup · pick 3.04");
    fireEvent.click(screen.getByRole("button", { name: "Startup Board" }));
    expect(s.onOpenStartup).toHaveBeenCalledWith("L1");
    expect(screen.getByRole("link", { name: "Open in Sleeper ↗" }).getAttribute("href")).toBe("https://sleeper.com/draft/nfl/DL1");
    expect(screen.queryByRole("button", { name: "Draft board" })).toBeNull();
  });

  it("a rookie draft's line opens the Live Draft Board", () => {
    const s = renderBanner([night("rookie", "L2", "Rookie League")]);
    fireEvent.click(screen.getByRole("button", { name: "Draft board" }));
    expect(s.onOpenDraft).toHaveBeenCalledWith("L2");
    expect(screen.queryByRole("button", { name: "Startup Board" })).toBeNull();
  });

  // Practice draft plan P4: a practice he is on the clock in shows after the real drafts, marked Practice, with its
  // board and never a Sleeper link.
  it("a practice's line is marked Practice and opens its board, never Sleeper", () => {
    const practice = (kind: "startup" | "rookie", leagueId: string) => {
      const n = night(kind, leagueId, `Practice ${kind}`);
      return { ...n, row: { ...n.row, draftId: `practice-${leagueId}-7`, practice: true } } as LeagueDraftNight;
    };
    const spies = { onOpenDraft: vi.fn(), onOpenStartup: vi.fn(), onOpenTrades: vi.fn(), onOpenAllDrafts: vi.fn() };
    const state: DraftNightState = { ...NO_DRAFT_NIGHT, clock: [], live: 0, practiceClock: [practice("startup", "L1"), practice("rookie", "L2")] };
    render(<DraftNightProvider value={state}><DraftNightBanner {...spies} /></DraftNightProvider>);
    const text = screen.getByRole("status").textContent ?? "";
    expect(text).toContain("On the clock in 2 drafts");
    expect(text).toContain("PracticePractice startup · Startup · pick 3.04");
    expect(screen.queryByRole("link", { name: "Open in Sleeper ↗" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Startup Board" }));
    expect(spies.onOpenStartup).toHaveBeenCalledWith("L1");
    fireEvent.click(screen.getByRole("button", { name: "Draft board" }));
    expect(spies.onOpenDraft).toHaveBeenCalledWith("L2");
    // No real draft under way: the "more under way" count stays Sleeper's.
    expect(text).not.toContain("more under way");
  });

  it("nothing on the clock anywhere: no banner", () => {
    renderBanner([]);
    expect(screen.queryByRole("status")).toBeNull();
  });
});
