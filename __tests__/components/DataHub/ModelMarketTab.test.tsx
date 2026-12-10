// @vitest-environment jsdom
// Data Hub → Model vs Market (prediction model stage 17): the model's rank beside the market's, the Buy / Sell
// lists, and the states before a save exists.
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import type { ModelOutlook } from "@/hooks/useOutlook";
import type { NextSeasonRow } from "@/lib/projections/outlook";
import type { SleeperPlayer } from "@/lib/types";

const outlook = vi.hoisted(() => ({ state: { ros: [], next: [], rosRun: null, nextRun: null, status: "loading" } as ModelOutlook }));
vi.mock("@/hooks/useOutlook", () => ({ useModelOutlook: () => outlook.state }));

const PLAYERS = {
  a: { player_id: "a", full_name: "Alpha Star", position: "WR", team: "KC" },
  b: { player_id: "b", full_name: "Bravo Hype", position: "WR", team: "SF" },
  c: { player_id: "c", full_name: "Charlie Steady", position: "WR", team: "DET" },
  d: { player_id: "d", full_name: "Delta Prospect", position: "WR", team: null },
} as unknown as Record<string, SleeperPlayer>;
vi.mock("@/lib/PlayersContext", () => ({ usePlayers: () => PLAYERS }));
const league = vi.hoisted(() => ({
  state: { selectedLeague: { league_id: "L", name: "Home League", roster_positions: ["WR", "BN"], scoring_settings: { rec: 1 }, total_rosters: 1 }, rosters: [{ roster_id: 1 }] } as Record<string, unknown>,
}));
vi.mock("@/lib/LeagueContext", () => ({ useLeague: () => league.state }));
vi.mock("@/lib/ValuesContext", () => ({
  useValues: () => ({
    leagueAdjustedFcValues: { a: 3000, b: 6000, c: 2500, d: 4000 },
    leagueAdjustedRedraftValues: { a: 3000, b: 5000, c: 2000 },
  }),
}));

import ModelMarketTab from "@/components/DataHub/ModelMarketTab";

afterEach(cleanup);

const next = (id: string, ppg: number, games: number, baseGames = 14): NextSeasonRow => ({
  gsis: `g${id}`, sleeperId: id, name: id, pos: "WR", team: "KC", age: 25, games, st: { rec: ppg }, base: { rec: ppg }, baseGames, why: [],
});
const READY: ModelOutlook = {
  ros: [], rosRun: null, nextRun: { season: 2026, week: 13, taken_at: "2026-12-01T12:50:00Z", info: {} }, status: "ready",
  next: [next("a", 20, 16), next("b", 6, 6, 5), next("c", 9, 16)],
};

function renderTab() {
  const open = vi.fn();
  render(<ModelMarketTab shares={{ a: { count: 3, leagues: [], starters: [] } }} totalLeagues={5} currentNflWeek={0} openPlayer={open} />);
  return { open };
}

describe("ModelMarketTab", () => {
  it("waits for the saves, then says when there are none", () => {
    outlook.state = { ...READY, status: "loading" };
    renderTab();
    expect(screen.queryByRole("table")).toBeNull();
    cleanup();
    outlook.state = { ...READY, next: [], status: "ready" };
    renderTab();
    expect(screen.getByText(/no rest-of-season or next-season save yet/)).toBeTruthy();
  });

  it("asks for a league first", () => {
    const prev = league.state;
    league.state = { selectedLeague: null, rosters: [] };
    outlook.state = READY;
    renderTab();
    expect(screen.getByText(/Pick a league first/)).toBeTruthy();
    league.state = prev;
  });

  it("ranks the model beside the market, the market-only player without a model rank", () => {
    outlook.state = READY;
    const { open } = renderTab();
    expect(screen.getByText(/Home League/)).toBeTruthy();
    const rows = screen.getAllByRole("row").slice(1);
    // Model order: Alpha (20 a game) first; Delta has the market's value only.
    expect(rows[0].textContent).toContain("Alpha Star");
    expect(rows[rows.length - 1].textContent).toContain("Delta Prospect");
    expect(screen.getByText("Short season")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Alpha Star" }));
    expect(open).toHaveBeenCalledWith("a");
  });

  it("says Lost season for a veteran read from the season before his injury", () => {
    outlook.state = { ...READY, next: [next("a", 20, 16), { ...next("b", 6, 6, 2), lost: true, hurt: true }, next("c", 9, 16)] };
    renderTab();
    expect(screen.getByText("Lost season")).toBeTruthy();
    expect(screen.queryByText("Short season")).toBeNull();
  });

  it("Buy and Sell list the biggest gaps", () => {
    outlook.state = READY;
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: /^Buy/ }));
    expect(screen.getByText("Alpha Star")).toBeTruthy();
    expect(screen.queryByText("Bravo Hype")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Sell/ }));
    expect(screen.getByText("Bravo Hype")).toBeTruthy();
    expect(screen.queryByText("Alpha Star")).toBeNull();
  });
});
