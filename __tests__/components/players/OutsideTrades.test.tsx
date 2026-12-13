// @vitest-environment jsdom
// Competitor sweep W10: the player card's "Trades in other leagues".
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import type { NetworkTradeRow } from "@/lib/helpers/networkTrades";

const net = vi.hoisted(() => ({ rows: [] as unknown[], fail: null as null | "missing" | "failed" }));
vi.mock("@/hooks/networkTradesFetch", () => {
  class NetworkTradesMissing extends Error {}
  return {
    NetworkTradesMissing,
    fetchNetworkTrades: () => (net.fail === "missing" ? Promise.reject(new NetworkTradesMissing("no table"))
      : net.fail === "failed" ? Promise.reject(new Error("boom")) : Promise.resolve(net.rows)),
  };
});
vi.mock("@/hooks/usePlayerValueHistory", () => ({
  usePlayerValueHistory: () => ({ historyByPlayer: { "9226": [{ date: "2026-10-01", value: 4000 }] }, loadingHistory: false, failed: false }),
}));
vi.mock("@/hooks/useLeagueChain", () => ({ useLeagueChainIndex: () => ({ currentOf: new Map(), leagues: new Map() }) }));
vi.mock("@/lib/PlayersContext", () => ({
  usePlayers: () => ({ "9226": { full_name: "Garrett Wilson", position: "WR" }, "100": { full_name: "Other Guy", position: "RB" } }),
}));

import OutsideTrades from "@/components/players/OutsideTrades";

function row(id: string, at: number, over: Partial<NetworkTradeRow> = {}): NetworkTradeRow {
  return {
    transaction_id: id, league_id: "X", season: "2026", completed_at: new Date(at).toISOString(), player_ids: ["100", "9226"],
    sides: [{ roster: 2, players: ["9226"], picks: [], faab: 0 }, { roster: 5, players: ["100"], picks: [{ season: "2027", round: 1, from: 2 }], faab: 0 }],
    teams: 12, qb: "SF", ppr: 1, tep: 0.5, ...over,
  };
}

function renderIt(league: { name: string; teams: number } | null = null) {
  render(
    <OutsideTrades playerId="9226" value={6000} generic={5000} playerValue={(id) => (id === "100" ? 1234 : 0)} pickValues={{ "2027-1": 3000 }}
      signedIn leagueNameOf={(id) => (id === "MINE" ? "Dynasty 27" : null)} league={league} />,
  );
}

afterEach(() => { cleanup(); net.rows = []; net.fail = null; });

describe("OutsideTrades", () => {
  it("shows the format, what came back for him, and his value that day beside today's", async () => {
    net.rows = [row("a", Date.UTC(2026, 9, 1, 15))];
    renderIt();
    expect(await screen.findByText("12 teams · SF · TE +0.5")).toBeTruthy();
    expect(screen.getByText(/Traded/).textContent).toContain("1 time in other leagues");
    expect(screen.getByText(/^Other Guy RB/)).toBeTruthy();
    expect(screen.getByText("2027 1st")).toBeTruthy();
    expect(screen.getByText("3,000")).toBeTruthy();
    expect(screen.getByText("4,800")).toBeTruthy();
    expect(screen.getByText(/▲ 25%/)).toBeTruthy();
  });

  it("leaves out a trade in one of the user's own leagues", async () => {
    net.rows = [row("a", Date.UTC(2026, 9, 1), { league_id: "MINE" })];
    renderIt();
    expect(await screen.findByText("No trades of him kept from other leagues yet.")).toBeTruthy();
  });

  it("can keep to leagues the picked league's size", async () => {
    net.rows = [row("a", Date.UTC(2026, 9, 1)), row("b", Date.UTC(2026, 9, 2), { teams: 10 })];
    renderIt({ name: "Dynasty 27", teams: 10 });
    expect(await screen.findByText("12 teams · SF · TE +0.5")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(screen.queryByText("12 teams · SF · TE +0.5")).toBeNull();
    expect(screen.getByText("10 teams · SF · TE +0.5")).toBeTruthy();
  });

  it("says so before the table exists, and when the read fails", async () => {
    net.fail = "missing";
    renderIt();
    expect(await screen.findByText("Trades in other leagues aren't being kept yet.")).toBeTruthy();
    cleanup();
    net.fail = "failed";
    render(<OutsideTrades playerId="1" value={1} generic={1} playerValue={() => 0} pickValues={{}} signedIn leagueNameOf={() => null} league={null} />);
    expect(await screen.findByText("Couldn't read trades in other leagues.")).toBeTruthy();
  });
});
