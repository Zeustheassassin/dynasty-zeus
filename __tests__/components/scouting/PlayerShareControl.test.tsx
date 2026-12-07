// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import PlayerShareControl from "@/components/scouting/PlayerShareControl";
import type { PlayerSharing } from "@/components/scouting/shared/hooks/usePlayerShares";
import { parseSharedPlayerReport, type SharedPlayerReport } from "@/lib/scouting/sharedPlayer";

// The WR board's "Share player page" button (Charts tab): makes his public link (/player/{token}, migration 135),
// then shares it.

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const TOKEN = "0123456789abcdef0123456789abcdef";
const REPORT = parseSharedPlayerReport({ name: "Jeremiah Smith", routes: 208, open: 155, routeRows: [], coverage: [] }) as SharedPlayerReport;

function sharing(extra: Partial<PlayerSharing> = {}): PlayerSharing {
  return { status: "ready", shares: new Map(), reports: new Map([["p1", REPORT]]), create: vi.fn(async () => TOKEN), ...extra };
}

const show = (s: PlayerSharing) => render(<PlayerShareControl prospectId="p1" name="Jeremiah Smith" sharing={s} />);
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
    show(sharing({ reports: null }));
    expect(button().parentElement?.title).toBe("Waiting for his numbers to finish loading");
    cleanup();
    show(sharing({ reports: new Map() }));
    expect(button().disabled).toBe(true);
    expect(button().parentElement?.title).toContain("Nothing to share yet");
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
