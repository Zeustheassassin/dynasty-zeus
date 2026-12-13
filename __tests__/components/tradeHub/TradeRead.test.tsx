// @vitest-environment jsdom
// The value engine's read in the Calculator (Finder rework stage 21): both teams side by side, nothing until both
// sides hold a piece.
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import TradeRead from "@/components/tradeHub/TradeRead";
import { appLeagueDirections, type AppDirectionInput } from "@/lib/helpers/direction/appDirections";
import { slotOddsFromRead } from "@/lib/helpers/direction/pickSlots";
import { appValueEngine } from "@/lib/helpers/valueEngine/appEngine";
import type { AugmentedPick } from "@/lib/types";

afterEach(cleanup);

const POSITIONS = ["QB", "QB", "RB", "RB", "WR", "WR", "TE"];
function engine() {
  const players: Record<string, { position: string; age: number; full_name: string; years_exp: number }> = {};
  const dynasty: Record<string, number> = {}, redraft: Record<string, number> = {};
  const rosters = [1.3, 1.1, 0.9, 0.6].map((lv, t) => ({
    roster_id: t + 1,
    players: POSITIONS.map((pos, n) => {
      const id = `${pos}${t + 1}${n}`;
      players[id] = { position: pos, age: 26, full_name: `Player ${id}`, years_exp: 4 };
      dynasty[id] = Math.round(lv * (5000 - 500 * n));
      redraft[id] = Math.round(lv * (4000 - 400 * n));
      return id;
    }),
  }));
  const picks = rosters.map((r) => ({ season: "2027", round: 1, roster_id: r.roster_id, owner_id: r.roster_id, previous_owner_id: r.roster_id })) as unknown as AugmentedPick[];
  const input: AppDirectionInput = {
    league: { roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "SUPER_FLEX", "BN"], scoring_settings: { rec_yd: 0.1 } },
    rosters, picks, players: players as unknown as AppDirectionInput["players"], outlook: null, week: 10, season: 2026,
    sim: { odds: new Map(rosters.map((r, i) => [r.roster_id, { playoff: [90, 70, 30, 4][i], title: [50, 35, 14, 1][i] }])) },
    dynastyValue: (id) => dynasty[id] ?? 0, redraftValues: redraft, pickValues: { "2027-1": 3000, "2027-1-early": 4000, "2027-1-mid": 3000, "2027-1-late": 2200 },
  };
  return { engine: appValueEngine({ ...input, directions: appLeagueDirections(input)! })!, picks };
}

describe("TradeRead", () => {
  it("shows nothing until both sides hold a piece", () => {
    const { engine: e } = engine();
    const { container } = render(<TradeRead engine={e} myRosterId={1} oppRosterId={4} give={["QB10"]} receive={[]} givePicks={[]} receivePicks={[]} oppName="Rival" />);
    expect(container.textContent).toBe("");
    cleanup();
    const none = render(<TradeRead engine={null} myRosterId={1} oppRosterId={4} give={["QB10"]} receive={["QB40"]} givePicks={[]} receivePicks={[]} oppName="Rival" />);
    expect(none.container.textContent).toBe("");
  });
  it("reads the trade for both teams, with the pieces each one gets", () => {
    const { engine: e, picks } = engine();
    render(<TradeRead engine={e} myRosterId={1} oppRosterId={4} give={["QB10"]} receive={["QB40"]} givePicks={[]} receivePicks={[picks[3]]} oppName="Rival" />);
    expect(screen.getByText("Trade read")).toBeTruthy();
    // Each team twice: its side, and its row of the three years out (W8).
    expect(screen.getAllByText("You")).toHaveLength(2);
    expect(screen.getAllByText("Rival")).toHaveLength(2);
    expect(screen.getByText("Three years out, before → after")).toBeTruthy();
    expect(screen.getByText(/^Your window after:/)).toBeTruthy();
    expect(screen.getAllByText("Market, best piece weighted")).toHaveLength(2);
    // You get their quarterback and their 2027 first; they get yours.
    expect(screen.getByText("Player QB40")).toBeTruthy();
    expect(screen.getByText("2027 round 1")).toBeTruthy();
    expect(screen.getByText("Player QB10")).toBeTruthy();
    // The market stand-in is said, and the tanking team is told the points count against it.
    expect(screen.getByText(/market stand-in lines/)).toBeTruthy();
    expect(screen.getByText(/better off scoring fewer/)).toBeTruthy();
  });
});

describe("slotOddsFromRead", () => {
  it("spreads a slot read over the round: centered on the slot, as wide as its range, adding up to 1", () => {
    const tight = slotOddsFromRead({ slot: 3, lo: 3, hi: 3, source: "projected" }, 12);
    const wide = slotOddsFromRead({ slot: 6.5, lo: 2, hi: 11, source: "projected" }, 12);
    expect(tight.reduce((s, v) => s + v, 0)).toBeCloseTo(1, 9);
    expect(wide.reduce((s, v) => s + v, 0)).toBeCloseTo(1, 9);
    expect(tight.indexOf(Math.max(...tight))).toBe(2);
    expect(tight[2]).toBeGreaterThan(0.5);
    expect(Math.max(...wide)).toBeLessThan(0.2);
    expect(wide[5]).toBeCloseTo(wide[6], 9);
  });
});
