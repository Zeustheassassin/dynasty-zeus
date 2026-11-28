// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import type { AugmentedPick, PredictedPick } from "@/lib/types";
import type { LiveDraftOrderView } from "@/hooks/useLiveDraftLeagueOrder";
import type { DraftPredictionView } from "@/lib/helpers/draftPrediction";

// Stage 6 of the 2026-11-27 positional value plan: the Live Draft Board says what
// its predictions read (the other managers' rookie drafts this year), and each
// predicted cell says why, with "took/of" when the manager's picks moved it.

vi.mock("@/hooks/useNflSeasonLines", () => ({ useNflSeasonLines: () => ({ lines: null, loading: false, error: null, retry: vi.fn() }) }));
vi.mock("@/lib/PlayersContext", () => ({ usePlayers: () => ({}) }));
vi.mock("@/lib/AuthContext", () => ({ useAuth: () => ({ supabaseUser: null }) }));
vi.mock("@/lib/LeagueContext", () => ({
  useLeague: () => ({
    selectedLeague: { league_id: "1", name: "Alpha" },
    rosters: [{ roster_id: 1, owner_id: "u1" }, { roster_id: 2, owner_id: "u2" }],
    users: { u1: "Ann", u2: "Bo" },
  }),
}));
vi.mock("@/lib/supabaseclient", () => ({ supabase: { from: vi.fn() } }));

import LiveDraftBoard from "@/components/draftHub/LiveDraftBoard";

afterEach(cleanup);

const OVR_VIEW = { format: null, value: null, curve: null, scoreName: "Dynasty", rate: null, seasons: "idle", error: null, retry: vi.fn(), places: new Map() } as unknown as LiveDraftOrderView;
const ALL_PICKS = [
  { season: "2027", round: 1, roster_id: 1, owner_id: 1, previous_owner_id: 1, slot: "1.01" },
  { season: "2027", round: 1, roster_id: 2, owner_id: 2, previous_owner_id: 2, slot: "1.02" },
] as AugmentedPick[];
const PREDICTED: Record<string, PredictedPick> = {
  "1.01": { name: "Market Guy", position: "WR", team: "", adp: 999, player_id: "a", boardRank: 0, poolRank: 1, basis: "market", ownerTook: { took: 0, of: 2, drafts: 3 } },
  "1.02": { name: "His Guy", position: "RB", team: "", adp: 999, player_id: "e", boardRank: 0, poolRank: 7, basis: "manager", ownerTook: { took: 3, of: 4, drafts: 5 } },
};

function renderBoard(view?: DraftPredictionView) {
  render(
    <LiveDraftBoard
      myDraftSlotPicks={{}} setMyDraftSlotPicks={vi.fn()}
      draftSlotEditing={null} setDraftSlotEditing={vi.fn()}
      draftSlotSearchQuery="" setDraftSlotSearchQuery={vi.fn()}
      user={{ user_id: "me" } as never}
      draftSettings={{ status: "drafting", settings: { rounds: 1 } } as never}
      draftPicks={[]} draftOrder={{ u1: 1, u2: 2 }} allPicks={ALL_PICKS}
      boardRookies={[]} myPickList={[]} draftedPlayerIds={new Set()}
      predictedDraftPicks={PREDICTED} draftPoolRanks={{ byPlayerId: {}, byName: {} }} topAvailableRookies={[]}
      orderView={OVR_VIEW}
      predictionView={view}
      refreshDraftBoard={vi.fn()} loadDraftScout={vi.fn()} loadingDraftRefresh={false}
      dormant={false}
    />,
  );
}
const view = (over: Partial<DraftPredictionView> = {}): DraftPredictionView =>
  ({ managers: 11, managersWithDrafts: 8, draftsRead: 40, loading: false, error: null, retry: vi.fn(), ...over });

describe("Live Draft Board predictions", () => {
  it("marks a pick the manager's other drafts moved, and says why on hover", () => {
    renderBoard(view());
    // The legend shows a sample "3/4"; the cell has the real one.
    expect(screen.getAllByText("3/4")).toHaveLength(2);
    expect(screen.getByText("His Guy").getAttribute("title"))
      .toBe("Market #7, over the best available: this manager took him in 3 of 4 (of his 5 other rookie drafts this year, the ones that have settled him).");
    expect(screen.getByText("Market Guy").getAttribute("title")).toMatch(/^Market #1, the best available\. Nothing in this manager's 3 other rookie drafts/);
    expect(screen.queryByText("0/2")).toBeNull();
    expect(screen.queryByText(/AI prediction/)).toBeNull();
  });

  it("says what the predictions read: managers and drafts in, loading, none yet, or failed with Retry", () => {
    renderBoard(view());
    expect(screen.getByText(/8 of 11 managers, 40 drafts read/)).toBeTruthy();
    cleanup();
    renderBoard(view({ loading: true }));
    expect(screen.getByText(/Reading the other managers’ rookie drafts this year/)).toBeTruthy();
    cleanup();
    renderBoard(view({ managersWithDrafts: 0, draftsRead: 0 }));
    expect(screen.getByText(/None of the other managers has picked in another rookie draft this year yet/)).toBeTruthy();
    cleanup();
    const retry = vi.fn();
    renderBoard(view({ error: "Sleeper didn't answer for the other managers' drafts.", retry }));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalled();
  });
});
