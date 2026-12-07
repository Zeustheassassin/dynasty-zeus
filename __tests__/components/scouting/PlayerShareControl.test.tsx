// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import PlayerShareControl from "@/components/scouting/PlayerShareControl";
import type { PlayerSharing } from "@/components/scouting/shared/hooks/usePlayerShares";
import { parseSharedPlayerReport, type SharedPlayerReport } from "@/lib/scouting/sharedPlayer";

// The prospect Overview's "Share player page" button (where Print / PDF was): makes his public link
// (/player/{token}, migration 135), then shares it.

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const TOKEN = "0123456789abcdef0123456789abcdef";
const REPORT = parseSharedPlayerReport({ name: "Jeremiah Smith", routes: 208, open: 155, routeRows: [], coverage: [] }) as SharedPlayerReport;

function sharing(extra: Partial<PlayerSharing> = {}): PlayerSharing {
  return {
    status: "ready", shares: new Map(), reports: new Map([["p1", REPORT]]), ready: { WR: true, QB: true, RB: true, TE: true },
    create: vi.fn(async () => TOKEN), ...extra,
  };
}

const show = (s: PlayerSharing, pos: SharedPlayerReport["pos"] = "WR") =>
  render(<PlayerShareControl prospectId="p1" name="Jeremiah Smith" pos={pos} sharing={s} />);
const button = () => screen.getByRole("button", { name: /Share player page|Making link/ }) as HTMLButtonElement;

describe("PlayerShareControl", () => {
  it("is off, with the reason, until there is something to share", () => {
    show(sharing({ status: "missing" }));
    expect(button().disabled).toBe(true);
    expect(button().parentElement?.title).toBe("Sharing needs migration 135 (prospect_shares)");
    cleanup();
    show(sharing({ status: "loading" }));
    expect(button().parentElement?.title).toBe("Loading your shared links…");
    cleanup();
    show(sharing({ reports: new Map() }));
    expect(button().disabled).toBe(true);
    expect(button().parentElement?.title).toBe("Nothing to share yet: no routes charted with open or not marked");
  });

  it("waits for his position's plays, then says what his page holds", () => {
    // The WRs' pages are worked out; the QBs' plays haven't loaded.
    const waiting = sharing({ ready: { WR: true, QB: false, RB: true, TE: true } });
    show(waiting, "QB");
    expect(button().disabled).toBe(true);
    expect(button().parentElement?.title).toBe("Waiting for his numbers to finish loading");
    cleanup();
    show(sharing({ reports: new Map() }), "QB");
    expect(button().parentElement?.title).toBe("Nothing to share yet: no throws charted with their accuracy marked");
    cleanup();
    show(sharing({ reports: new Map() }), "RB");
    expect(button().parentElement?.title).toBe("Nothing to share yet: no carries charted");
    cleanup();
    for (const [pos, holds] of [["WR", "route charts"], ["QB", "throw charts"], ["RB", "run charts"], ["TE", "block win rate"]] as const) {
      show(sharing(), pos);
      expect(button().disabled).toBe(false);
      expect(button().parentElement?.title).toContain(holds);
      expect(button().parentElement?.title).toContain("No notes, grades or scores");
      cleanup();
    }
  });

  it("makes the link and copies it", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const s = sharing();
    show(s);
    expect(button().disabled).toBe(false);
    fireEvent.click(button());
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Link copied"));
    expect(s.create).toHaveBeenCalledWith("p1");
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/player/${TOKEN}`);
  });

  it("says so when the link couldn't be made", async () => {
    show(sharing({ create: vi.fn(async () => null) }));
    fireEvent.click(button());
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Couldn't make the link. Try again."));
  });

  it("once shared, shares the link and opens the page as others see it", () => {
    show(sharing({ shares: new Map([["p1", { prospectId: "p1", token: TOKEN, report: REPORT, updatedAt: "2026-12-07T18:00:00Z" }]]) }));
    expect(button().disabled).toBe(false);
    expect(screen.getByRole("link", { name: "View" }).getAttribute("href")).toBe(`/player/${TOKEN}`);
  });
});
