// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import ClosestProspects, { compTraitText, compsIntro } from "@/components/scouting/overview/ClosestProspects";
import type { OverviewData } from "@/components/scouting/overview/useProspectReport";
import { ScoutingNavContext, type ScoutingNav } from "@/components/scouting/shared/ScoutingNav";
import { COMP_MIN_GAMES, COMP_MIN_POOL } from "@/lib/scouting/playerComps";
import type { ProspectWithStats, ScoutingGame } from "@/lib/types";
import type { ProspectGameAlignmentRow } from "@/lib/scouting/aggregateMerge";
import type { ProspectGameRouteCountsRow } from "@/lib/scouting/chartedComponents";

// The prospect page's "Closest prospects" card (player comps C2), on the fitted WR numbers.

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** `n` WRs, each with `games` in-app games of 50 snaps at his own slot share. Two slot receivers sit apart from the rest. */
function wrData(n: number, games = COMP_MIN_GAMES): OverviewData {
  const slot: Record<string, number> = { slotA: 0.85, slotB: 0.82 };
  const ids = ["slotA", "slotB", ...Array.from({ length: n - 2 }, (_, i) => `out${i}`)];
  const prospects = ids.map((id, i) => ({
    id, name: id === "slotA" ? "Amare Slot" : id === "slotB" ? "Evan Slot" : `Outside ${i}`, position: "WR", school: "State",
    draft_class_year: 2027,
  })) as unknown as ProspectWithStats[];
  const gameRows: ScoutingGame[] = [];
  const alignment: ProspectGameAlignmentRow[] = [];
  // Targets too: alignment alone is under half the fitted weight, the floor for a pair.
  const routeCounts: ProspectGameRouteCountsRow[] = [];
  ids.forEach((id, i) => {
    const s = slot[id] ?? 0.05 + 0.015 * i;
    for (let g = 0; g < games; g++) {
      const gid = `${id}-g${g}`;
      gameRows.push({ id: gid, prospect_id: id, created_at: `2026-10-0${g + 1}T00:00:00Z` } as ScoutingGame);
      const inSlot = Math.round(50 * s);
      alignment.push({ prospect_id: id, game_id: gid, snaps: 50, slot_on: 0, slot_off: inSlot, left_on: 50 - inSlot, left_off: 0, right_on: 0, right_off: 0, backfield: 0 });
      routeCounts.push({ prospect_id: id, game_id: gid, routes: 30, targets: 6, catches: 4, drops: 0 });
    }
  });
  return {
    prospects, games: gameRows, rbPlays: [], qbPlays: [], tePlays: [], gameRouteCells: [], gameAlignment: alignment,
    gradingData: { pffGameRows: [], routeCounts, routeTagCells: [], context: { games: [], weather: [], spPlus: [], cast: [] } } as unknown as OverviewData["gradingData"],
    loadPositionPlays: () => {}, scoresReady: true,
  };
}

const nav = (): ScoutingNav => ({ backLabel: "Big Board", setOpen: vi.fn(), place: () => null, step: vi.fn() });

describe("ClosestProspects", () => {
  it("lists the closest prospects, best first, and opens one's page from its name", () => {
    const n = nav();
    render(
      <ScoutingNavContext.Provider value={n}>
        <ClosestProspects prospectId="slotA" data={wrData(COMP_MIN_POOL + 1)} />
      </ScoutingNavContext.Provider>,
    );
    expect(screen.getByText(/Closest prospects/)).toBeTruthy();
    const cards = screen.getAllByRole("listitem");
    expect(cards).toHaveLength(5);
    const first = within(cards[0]).getByRole("button", { name: "Evan Slot" });
    expect(within(cards[0]).getByText(/Where he lines up/)).toBeTruthy();
    expect(within(cards[0]).getByText(/Slot: 8\d% and 8\d% of snaps \(pool \d+%\)/)).toBeTruthy();
    fireEvent.click(first);
    expect(n.step).toHaveBeenCalledWith(expect.objectContaining({ id: "slotB" }));
    expect(screen.getByText(/no NFL results behind it yet/)).toBeTruthy();
  });

  it("says how many more games he needs, and when the position's pool is too small", () => {
    const data = wrData(COMP_MIN_POOL + 1);
    data.games = data.games.filter((g) => !(g.prospect_id === "slotA" && g.id.endsWith("g0")));
    render(<ClosestProspects prospectId="slotA" data={data} />);
    expect(screen.getByText(/he has 3, so 1 more game\./)).toBeTruthy();
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    cleanup();
    render(<ClosestProspects prospectId="slotA" data={wrData(COMP_MIN_POOL - 1)} />);
    expect(screen.getByText(new RegExp(`once ${COMP_MIN_POOL} of your WRs have ${COMP_MIN_GAMES} games charted in the app \\(${COMP_MIN_POOL - 1} today\\)`))).toBeTruthy();
  });

  it("names nothing without a name to open it by (no hub around it)", () => {
    render(<ClosestProspects prospectId="slotA" data={wrData(COMP_MIN_POOL + 1)} />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByText("Evan Slot")).toBeTruthy();
  });
});

describe("its words", () => {
  it("reads a shared trait and every state's intro", () => {
    expect(compTraitText({ mix: "spot", cat: "slot", label: "Slot", of: "snaps", his: 0.854, theirs: 0.8, pool: 0.32, z: 2 }))
      .toBe("Slot: 85% and 80% of snaps (pool 32%)");
    expect(compsIntro("TE", { kind: "pool_small", games: 2, pool: 4 })).toBe("Comps show once 10 of your TEs have 4 games charted in the app (4 today). He has 2 games.");
    expect(compsIntro("TE", { kind: "pool_small", games: 5, pool: 4 })).toBe("Comps show once 10 of your TEs have 4 games charted in the app (4 today).");
    expect(compsIntro("RB", { kind: "needs_games", games: 1, pool: 30 })).toBe("He needs 4 games charted in the app to have comps: he has 1, so 3 more games. 30 of your RBs have enough.");
    expect(compsIntro("QB", { kind: "none", games: 6, pool: 11 })).toMatch(/None of your 11 QBs/);
    expect(compsIntro("WR", { kind: "comps", games: 6, pool: 20, comps: [] })).toMatch(/^How he is used against your 19 other WRs/);
    expect(compsIntro("TE", { kind: "not_fitted", games: 5, pool: 10 })).toMatch(/fit is run on them/);
  });
});
