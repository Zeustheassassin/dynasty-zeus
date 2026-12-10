// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import type { AugmentedPick } from "@/lib/types";
import type { LiveDraftOrderView } from "@/hooks/useLiveDraftLeagueOrder";

// 2026-12-09, the user: "We will have to make sure that rookie drafts with 5 rounds show 5
// rounds on the actual Draft section". The Live Draft Board reads the draft's own round count
// from Sleeper (1 to 6), so a five-round draft has a fifth row and a four-round draft doesn't.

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
const picksFor = (rounds: number): AugmentedPick[] =>
  Array.from({ length: rounds }, (_, r) => [1, 2].map((id) => (
    { season: "2027", round: r + 1, roster_id: id, owner_id: id, previous_owner_id: id, slot: `${r + 1}.0${id}` }
  ))).flat() as AugmentedPick[];

function renderBoard(rounds: number) {
  render(
    <LiveDraftBoard
      myDraftSlotPicks={{}} setMyDraftSlotPicks={vi.fn()}
      draftSlotEditing={null} setDraftSlotEditing={vi.fn()}
      draftSlotSearchQuery="" setDraftSlotSearchQuery={vi.fn()}
      user={{ user_id: "me" } as never}
      draftSettings={{ status: "drafting", settings: { rounds } } as never}
      draftPicks={[]} draftOrder={{ u1: 1, u2: 2 }} allPicks={picksFor(rounds)}
      boardRookies={[]} myPickList={[]} draftedPlayerIds={new Set()}
      predictedDraftPicks={{}} draftPoolRanks={{ byPlayerId: {}, byName: {} }} topAvailableRookies={[]}
      orderView={OVR_VIEW}
      refreshDraftBoard={vi.fn()} loadingDraftRefresh={false}
      dormant={false}
    />,
  );
}

describe("Live Draft Board round count", () => {
  it("a five-round rookie draft shows five rounds", () => {
    renderBoard(5);
    expect(screen.getAllByText("5.01").length).toBeGreaterThan(0);
    expect(screen.getAllByText("5.02").length).toBeGreaterThan(0);
    expect(screen.queryByText("6.01")).toBeNull();
  });

  it("a four-round draft stops at the fourth, a six-round one shows six", () => {
    renderBoard(4);
    expect(screen.getAllByText("4.02").length).toBeGreaterThan(0);
    expect(screen.queryByText("5.01")).toBeNull();
    cleanup();
    renderBoard(6);
    expect(screen.getAllByText("6.02").length).toBeGreaterThan(0);
  });
});
