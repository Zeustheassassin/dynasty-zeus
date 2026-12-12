// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import ClosestProspects, { compResultText, compResultsNote, compTraitText, compsIntro } from "@/components/scouting/overview/ClosestProspects";
import type { OverviewData } from "@/components/scouting/overview/useProspectReport";
import { ScoutingNavContext, type ScoutingNav } from "@/components/scouting/shared/ScoutingNav";
import { COMP_MIN_GAMES, COMP_MIN_POOL } from "@/lib/scouting/playerComps";
import type { ProspectWithStats, RBPlay, ScoutingGame } from "@/lib/types";
import type { ProspectGameAlignmentRow } from "@/lib/scouting/aggregateMerge";
import type { ProspectGameRouteCountsRow } from "@/lib/scouting/chartedComponents";

// The prospect page's "Closest prospects" card (player comps C2), on the fitted WR numbers, and its "How good at
// it" block (C3) on the fitted RB numbers.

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

/**
 * `n` RBs, each with 4 in-app games of 30 carries and 10 pass blocks. Two pistol backs sit apart from the rest
 * (shotgun); "Able Pistol" wins his runs and blocks far more often than "Baker Pistol".
 */
function rbData(n: number): OverviewData {
  const ids = ["pistolA", "pistolB", ...Array.from({ length: n - 2 }, (_, i) => `gun${i}`)];
  const prospects = ids.map((id, i) => ({
    id, name: id === "pistolA" ? "Able Pistol" : id === "pistolB" ? "Baker Pistol" : `Gun ${i}`, position: "RB", school: "State", draft_class_year: 2027,
  })) as unknown as ProspectWithStats[];
  const gameRows: ScoutingGame[] = [];
  const rbPlays: RBPlay[] = [];
  let k = 0;
  ids.forEach((id, i) => {
    const pistol = id.startsWith("pistol");
    const win = id === "pistolA" ? 0.8 : id === "pistolB" ? 0.3 : 0.5 + 0.01 * i;
    for (let g = 0; g < COMP_MIN_GAMES; g++) {
      const gid = `${id}-g${g}`;
      gameRows.push({ id: gid, prospect_id: id, season_year: 2026, created_at: `2026-10-0${g + 1}T00:00:00Z` } as ScoutingGame);
      for (let r = 0; r < 40; r++) {
        const carry = r < 30;
        rbPlays.push({
          id: `p${k++}`, user_id: "u", game_id: gid, formation: pistol ? "pistol" : "gun", run_type: carry ? (r % 2 ? "inside_zone" : "outside_zone") : "pass_block",
          success: (r * 7 + g * 3) % 10 < win * 10, loaded_box: r % 3 === 0, unblocked_defender: false, broken_tackle: r % 5 === 0, explosive_play: r % 6 === 0,
          run_stuff: false, play_notes: null, aligned_as_wr: false, targeted: false, route_type: null, was_open: null, created_at: "2026-10-01T00:00:00Z",
        });
      }
    }
  });
  return {
    prospects, games: gameRows, rbPlays, qbPlays: [], tePlays: [], gameRouteCells: [], gameAlignment: [],
    gradingData: { pffGameRows: [], routeCounts: [], routeTagCells: [], context: { games: [], weather: [], spPlus: [], cast: [] } } as unknown as OverviewData["gradingData"],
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

  it("says a receiver's comps are on use alone, since none of his results repeats yet", () => {
    render(<ClosestProspects prospectId="slotA" data={wrData(COMP_MIN_POOL + 1)} />);
    expect(screen.getByText(/It reads how he is used, not how good he is: none of the results tried \(getting open, drops and release against press\)/)).toBeTruthy();
    expect(screen.queryByText("How good at it")).toBeNull();
  });

  it("sets how good the two are beside a back's comp, his number first", () => {
    render(<ClosestProspects prospectId="pistolA" data={rbData(COMP_MIN_POOL + 1)} />);
    const cards = screen.getAllByRole("listitem");
    // The other pistol back is used most like him, and is far worse at it.
    expect(within(cards[0]).getByText("Baker Pistol")).toBeTruthy();
    const block = within(cards[0]).getByLabelText("How good at it");
    expect(within(block).getByText(/^Run success: \+\d+\.\d and −\d+\.\d pts above expected \(120 and 120 runs\)$/)).toBeTruthy();
    expect(within(block).getByText(/^Pass blocks won: 80% and 30% \(40 and 40 pass blocks\)$/)).toBeTruthy();
    expect(within(block).getByText(/results match/)).toBeTruthy();
    expect(Number(within(block).getByText(/^\d+$/).textContent)).toBeLessThan(50);
    expect(screen.getByText(/How good at it sits beside the match and never moves it\./)).toBeTruthy();
    expect(screen.getByText(/A back's explosive and broken-tackle runs count as run style/)).toBeTruthy();
  });

  it("names nothing without a name to open it by (no hub around it)", () => {
    render(<ClosestProspects prospectId="slotA" data={wrData(COMP_MIN_POOL + 1)} />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByText("Evan Slot")).toBeTruthy();
  });
});

describe("how good, in words", () => {
  const row = { key: "srae", label: "Run success", of: "runs", kind: "above" as const, dir: 1 as const, slice: false, his: 0.1349, theirs: -0.04, hisReps: 202, theirReps: 117, pool: 0 };

  it("reads points above expected and plain rates, his first, and says when one has too few", () => {
    expect(compResultText(row)).toBe("Run success: +13.5 and −4.0 pts above expected (202 and 117 runs)");
    expect(compResultText({ ...row, key: "pass_block", label: "Pass blocks won", of: "pass blocks", kind: "rate", his: 0.895, theirs: null, hisReps: 38, theirReps: 6 }))
      .toBe("Pass blocks won: 90% and too few (38 and 6 pass blocks)");
  });

  it("says which results are read where there are some, and what was tried where there are none", () => {
    expect(compResultsNote("RB", true)).toMatch(/two halves of a back's games are read, his number first, then the comp's: run success \(at the usual sample about \d+% of a gap between two backs is the player, the rest luck\) and pass blocks won \(\d+%\)\./);
    expect(compResultsNote("QB", false)).toMatch(/none of the results tried \(accuracy, sacked when pressured, late throws, better option missed and run success\) repeats between two halves of a quarterback's games/);
    // The results weren't loaded for a position that has them: it reads as use alone.
    expect(compResultsNote("RB", false)).toMatch(/^It reads how he is used, not how good he is/);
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
    expect(compsIntro("WR", { kind: "comps", games: 6, pool: 20, comps: [], results: false })).toMatch(/^How he is used against your 19 other WRs/);
    expect(compsIntro("TE", { kind: "not_fitted", games: 5, pool: 10 })).toMatch(/fit is run on them/);
  });
});
