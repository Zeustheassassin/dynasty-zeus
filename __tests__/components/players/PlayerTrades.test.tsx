// @vitest-environment jsdom
// Competitor sweep W5: the player card's "Trades in your leagues", every team's trades of him from the kept trades.
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import type { AnnotatedTransaction } from "@/lib/types";

const kept = vi.hoisted(() => ({ trades: [] as unknown[], fail: false }));
vi.mock("@/hooks/leagueTransactionsFetch", () => ({
  fetchKeptTrades: () => (kept.fail ? Promise.reject(new Error("boom")) : Promise.resolve(kept.trades)),
}));
vi.mock("@/hooks/usePlayerValueHistory", () => ({
  usePlayerValueHistory: () => ({ historyByPlayer: { "9226": [{ date: "2026-10-01", value: 4000 }, { date: "2026-12-01", value: 5000 }] }, loadingHistory: false, failed: false }),
}));
vi.mock("@/hooks/useLeagueChain", () => ({ useLeagueChainIndex: () => ({ currentOf: new Map([["OLD", "NEW"]]), leagues: new Map() }) }));
vi.mock("@/lib/PlayersContext", () => ({
  usePlayers: () => ({ "9226": { full_name: "Garrett Wilson", position: "WR" }, "100": { full_name: "Other Guy", position: "RB" } }),
}));

import PlayerTrades from "@/components/players/PlayerTrades";

const MAP = { 1: "ZeustheAssassin", 2: "Rival", 3: "Third" };
function trade(id: string, at: number, over: Partial<AnnotatedTransaction> = {}): AnnotatedTransaction {
  return {
    transaction_id: id, type: "trade", status: "complete", leg: 1, week: 1, created: at, updated: at, status_updated: at,
    roster_ids: [2, 3], adds: { 9226: 2, 100: 3 }, drops: { 9226: 3, 100: 2 },
    draft_picks: [{ season: "2027", round: 1, roster_id: 2, owner_id: 3, previous_owner_id: 2, slot: "1" }],
    waiver_budget: [], settings: null, metadata: null, consenter_ids: [], creator: null,
    leagueName: "Old Name", leagueId: "OLD", rosterOwnerMap: MAP, ...over,
  };
}

function renderIt(uid: string | null = "u1") {
  render(
    <PlayerTrades playerId="9226" value={6000} generic={5000} playerValue={(id) => (id === "100" ? 1234 : 0)} pickValues={{ "2027-1": 3000 }}
      uid={uid} me={{ userId: "865", names: ["ZeustheAssassin"] }} leagueNameOf={(id) => (id === "NEW" ? "Dynasty 27" : null)} />,
  );
}

afterEach(() => { cleanup(); kept.trades = []; kept.fail = false; });

describe("PlayerTrades", () => {
  it("lists each trade under the league's current name, each team's side, his value that day beside today's", async () => {
    kept.trades = [trade("a", Date.UTC(2026, 9, 1, 15))];
    renderIt();
    expect(await screen.findByText("Dynasty 27")).toBeTruthy();
    expect(screen.getByText(/Traded/).textContent).toContain("1 time in your leagues");
    expect(screen.getByText("Rival")).toBeTruthy();
    expect(screen.getByText("Garrett Wilson")).toBeTruthy();
    expect(screen.getByText(/^Other Guy RB/)).toBeTruthy();
    expect(screen.getByText("1,234")).toBeTruthy();
    expect(screen.getByText("2027 Rd 1")).toBeTruthy();
    expect(screen.getByText("3,000")).toBeTruthy();
    // 4,000 then × today's ratio (6,000 / 5,000) = 4,800; today 6,000, +25%.
    expect(screen.getByText("4,800")).toBeTruthy();
    expect(screen.getByText(/▲ 25%/)).toBeTruthy();
    expect(screen.queryByText("You")).toBeNull();
  });

  it("marks the user's own side and counts his trades", async () => {
    kept.trades = [trade("a", Date.UTC(2026, 9, 1), { roster_ids: [1, 3], adds: { 9226: 1, 100: 3 }, drops: { 9226: 3, 100: 1 }, draft_picks: [] })];
    renderIt();
    expect(await screen.findByText("You")).toBeTruthy();
    expect(screen.getByText(/Traded/).textContent).toContain("1 by you");
  });

  it("shows four, then all on asking", async () => {
    kept.trades = Array.from({ length: 6 }, (_, i) => trade(`t${i}`, Date.UTC(2026, 5, 1 + i)));
    renderIt();
    fireEvent.click(await screen.findByRole("button", { name: "Show all 6" }));
    expect(screen.getAllByText("Dynasty 27")).toHaveLength(6);
  });

  it("says so when he hasn't been traded since the first kept trade", async () => {
    kept.trades = [trade("x", Date.UTC(2026, 3, 25, 16), { adds: { 100: 2 }, drops: { 100: 3 } })];
    renderIt();
    expect(await screen.findByText("No trades of him in your leagues since Apr 25, 2026.")).toBeTruthy();
  });

  it("says so when the read fails", async () => {
    kept.fail = true;
    renderIt();
    expect(await screen.findByText(/Couldn.t read the trades kept/)).toBeTruthy();
  });
});
