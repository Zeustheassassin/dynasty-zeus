// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import FeedTab from "@/components/AlertsPage/FeedTab";
import type { DashboardAlert } from "@/components/AlertsPage/alertsPageHelpers";
import { DraftNightProvider } from "@/lib/DraftNightContext";
import { NO_DRAFT_NIGHT } from "@/hooks/useDraftNight";
import type { LeagueDraftNight } from "@/lib/helpers/draftNight/draftNight";

// This project doesn't set `test.globals: true` in vitest.config.mts, so
// @testing-library/react's automatic afterEach cleanup never registers —
// without this, each render() in this file would stack up in document.body
// instead of being torn down between tests.
afterEach(cleanup);

function mkAlert(id: string, title: string): DashboardAlert {
  return {
    id,
    category: "watchlist",
    source: "internal",
    severity: "low",
    title,
    detail: "",
    actionable: true,
    dismissed: false,
    playerId: null,
    leagueId: null,
    link: null,
    payload: {},
    timestamp: Date.now(),
  } as DashboardAlert;
}

// The bell's feed (site revamp R13): every alert, labelled with what it is; Worth knowing narrows it to the three kinds
// Home lists, and Dismiss all works on exactly the lines on show.
describe("FeedTab", () => {
  it("lists every alert with its kind", () => {
    render(<FeedTab alerts={[mkAlert("opp-1-2", "Rattler opportunity"), mkAlert("market-move-3", "Nix is climbing")]} onDismissAlert={vi.fn()} />);
    expect(screen.getByText("Rattler opportunity")).toBeTruthy();
    expect(screen.getByText("Nix is climbing")).toBeTruthy();
    expect(screen.getByText("Starter injury")).toBeTruthy();
    expect(screen.getByText("Value move")).toBeTruthy();
  });

  it("Worth knowing shows only starter injuries, free agents and depth chart moves, and Dismiss all dismisses only those", () => {
    const all = [
      mkAlert("top250-drop-9-L1-t1", "Allen was dropped"),
      mkAlert("depth-5-CHI-1-2026-12-03", "Monangai moved up to RB1 on CHI"),
      mkAlert("market-move-3", "Nix is climbing"),
    ];
    const onDismissAlert = vi.fn();
    render(<FeedTab alerts={all} onDismissAlert={onDismissAlert} />);
    fireEvent.click(screen.getByRole("button", { name: "Worth knowing (2)" }));
    expect(screen.queryByText("Nix is climbing")).toBeNull();
    fireEvent.click(screen.getByText("Dismiss all 2"));
    expect(onDismissAlert).toHaveBeenCalledTimes(2);
    expect(onDismissAlert).not.toHaveBeenCalledWith("market-move-3");
  });

  it("a line's own Dismiss dismisses that alert", () => {
    const onDismissAlert = vi.fn();
    render(<FeedTab alerts={[mkAlert("a1", "A1"), mkAlert("a2", "A2")]} onDismissAlert={onDismissAlert} />);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss: A2" }));
    expect(onDismissAlert).toHaveBeenCalledWith("a2");
    expect(onDismissAlert).toHaveBeenCalledTimes(1);
  });

  it("hides Dismiss all when only one line is on show", () => {
    render(<FeedTab alerts={[mkAlert("a1", "A1")]} onDismissAlert={vi.fn()} />);
    expect(screen.queryByText(/Dismiss all/)).toBeNull();
  });

  // Practice draft plan P4: a practice draft's alerts sit above the feed, read from the watch, never kept or dismissed.
  it("shows a practice draft's on-the-clock alert above the feed, with no dismiss", () => {
    const night = {
      leagueId: "L1", reads: new Map(), next: null,
      row: { draftId: "practice-L1-7", leagueId: "L1", leagueName: "Alpha", kind: "startup", group: "clock", status: "drafting", current: { slot: "2.03", pickNo: 7 }, onClockSince: null, practice: true },
    } as unknown as LeagueDraftNight;
    const onDismiss = vi.fn();
    render(<DraftNightProvider value={{ ...NO_DRAFT_NIGHT, practices: [night] }}><FeedTab alerts={[]} onDismissAlert={onDismiss} /></DraftNightProvider>);
    const box = screen.getByRole("region", { name: "Practice draft alerts" });
    expect(box.textContent).toContain("Practice draft · shown here only, never kept");
    expect(box.textContent).toContain("Practice: on the clock in Alpha: pick 2.03");
    expect(screen.queryByRole("button", { name: /Dismiss: Practice/ })).toBeNull();
  });
});
