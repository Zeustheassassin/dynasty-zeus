// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";

// Weeks 1–17 the Live Draft Board is blank (user 10/10): no grid, no Refresh, no Draft Scout —
// nothing on it can call Sleeper. useAppState doesn't load the board then either.

vi.mock("@/lib/PlayersContext", () => ({ usePlayers: () => ({}) }));
vi.mock("@/lib/AuthContext", () => ({ useAuth: () => ({ supabaseUser: null }) }));
vi.mock("@/lib/LeagueContext", () => ({
  useLeague: () => ({ selectedLeague: { league_id: "1", name: "League" }, rosters: [], users: {} }),
}));
vi.mock("@/lib/supabaseclient", () => ({ supabase: { from: vi.fn() } }));

import LiveDraftBoard from "@/components/draftHub/LiveDraftBoard";
import { WithRefreshSpot, REFRESH_BUTTON } from "../../fixtures/withRefreshSpot";

// This project doesn't set `test.globals: true`, so testing-library's auto-cleanup never registers.
afterEach(cleanup);

function renderBoard(dormant: boolean, draftSettings: unknown = null, onOpenStartupBoard?: () => void) {
  const refreshDraftBoard = vi.fn();
  render(
    <WithRefreshSpot>
    <LiveDraftBoard
      myDraftSlotPicks={{}} setMyDraftSlotPicks={vi.fn()}
      draftSlotEditing={null} setDraftSlotEditing={vi.fn()}
      draftSlotSearchQuery="" setDraftSlotSearchQuery={vi.fn()}
      user={{ user_id: "me" } as never}
      draftSettings={draftSettings as never} draftPicks={[]} draftOrder={{}} allPicks={[]}
      boardRookies={[]} myPickList={[]} draftedPlayerIds={new Set()}
      predictedDraftPicks={{}} draftPoolRanks={{} as never} topAvailableRookies={[]}
      orderView={{ format: null, value: null, curve: null, scoreName: "Dynasty", rate: null, seasons: [], error: null, retry: vi.fn(), places: new Map() }}
      refreshDraftBoard={refreshDraftBoard} loadingDraftRefresh={false}
      dormant={dormant}
      onOpenStartupBoard={onOpenStartupBoard}
    />
    </WithRefreshSpot>,
  );
  return { refreshDraftBoard };
}

describe("LiveDraftBoard on a league whose only draft is its startup (startup draft plan S6)", () => {
  it("is a rookie board, so it sends the startup to the Startup Board", () => {
    const open = vi.fn();
    renderBoard(false, { draft_id: "S1", status: "drafting", settings: { teams: 12, rounds: 30 }, rounds: 30 }, open);
    expect(screen.getByRole("status").textContent).toContain("League's draft is its startup");
    expect(screen.getByRole("status").textContent).toContain("30 rounds, and no rookie draft yet");
    expect(screen.queryByText("No draft data available")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open the Startup Board" }));
    expect(open).toHaveBeenCalled();
  });

  it("a rookie draft is the board as before", () => {
    renderBoard(false, { draft_id: "R1", status: "pre_draft", settings: { teams: 12, rounds: 4 }, rounds: 4 });
    expect(screen.queryByText(/draft is its startup/)).toBeNull();
  });
});

describe("LiveDraftBoard in season", () => {
  it("shows only the off-season note — no Refresh, nothing that calls Sleeper", () => {
    const { refreshDraftBoard } = renderBoard(true);
    expect(screen.getByRole("status").textContent).toContain("Rookie drafts are done for the season");
    expect(screen.getByRole("status").textContent).toContain("Week 17");
    expect(screen.queryByRole("button", { name: REFRESH_BUTTON })).toBeNull();
    expect(screen.queryByText("No draft data available")).toBeNull();
    expect(refreshDraftBoard).not.toHaveBeenCalled();
  });

  it("is the normal board the rest of the year", () => {
    renderBoard(false);
    expect(screen.queryByText("Rookie drafts are done for the season")).toBeNull();
    expect(screen.getByRole("button", { name: REFRESH_BUTTON })).toBeTruthy();
    expect(screen.getByText("No draft data available")).toBeTruthy();
  });
});
