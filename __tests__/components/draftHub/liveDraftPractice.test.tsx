// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import type { AugmentedPick, RookieBoardPlayer, SleeperDraft, SleeperLeague, SleeperRoster } from "@/lib/types";
import type { LiveDraftOrderView } from "@/hooks/useLiveDraftLeagueOrder";

// Practice draft plan P3 (2026-12-12): a practice rookie draft on the Live Draft Board. The Draft screen with the real
// hooks behind it (hooks/usePracticeRookie.ts keeps the practice, app/hooks/useRookiePractice.ts hands it to the
// board): the offer in Weeks 1–17, the board running off the practice, his picks, and nothing of it reaching the saved
// set picks or Sleeper.

const ROSTERS = [1, 2, 3, 4].map((id) => ({ roster_id: id, owner_id: `u${id}`, co_owners: null, settings: { wins: id, fpts: 100 } })) as unknown as SleeperRoster[];
const USERS: Record<string, string> = { 1: "Ann", 2: "Me", 3: "Cy", 4: "Di", u1: "Ann", u2: "Me", u3: "Cy", u4: "Di" };

vi.mock("@/hooks/useNflSeasonLines", () => ({ useNflSeasonLines: () => ({ lines: null, loading: false, error: null, retry: vi.fn() }) }));
vi.mock("@/lib/PlayersContext", () => ({ usePlayers: () => ({}) }));
vi.mock("@/lib/AuthContext", () => ({ useAuth: () => ({ supabaseUser: { id: "account" } }) }));
vi.mock("@/lib/LeagueContext", () => ({
  useLeague: () => ({ selectedLeague: { league_id: "L1", name: "Alpha" }, rosters: ROSTERS, users: USERS }),
}));
vi.mock("@/lib/supabaseclient", () => ({ supabase: { from: vi.fn() } }));
// The Draft screen's other tabs aren't on screen here.
vi.mock("@/components/draftHub/HistoryTab", () => ({ default: () => null }));
vi.mock("@/components/draftHub/RookieBigBoard", () => ({ default: () => null }));
vi.mock("@/components/draftHub/LeagueFormatsTab", () => ({ default: () => null }));
vi.mock("@/components/draftHub/AllDraftsTab", () => ({ default: () => null }));
vi.mock("@/components/draftHub/StartupBoardTab", () => ({ default: () => null }));

import DraftHub from "@/components/DraftHub";
import { usePracticeRookie } from "@/hooks/usePracticeRookie";
import { useRookiePractice } from "@/app/hooks/useRookiePractice";
import { supabase } from "@/lib/supabaseclient";
import { WithRefreshSpot, REFRESH_BUTTON } from "../../fixtures/withRefreshSpot";

afterEach(() => { cleanup(); window.localStorage.clear(); vi.clearAllMocks(); });

const LEAGUE = { league_id: "L1", name: "Alpha", season: "2026", settings: { draft_rounds: 3 } } as unknown as SleeperLeague;
const PICKS = [1, 2, 3].flatMap((round) => [1, 2, 3, 4].map((rid) => ({
  season: "2027", round, roster_id: rid, owner_id: rid, previous_owner_id: rid, slot: String(round),
}))) as AugmentedPick[];
const NAMES = ["Abe Ace", "Bo Back", "Cal Catch", "Dan Deep", "Eli End", "Fin Flat", "Gus Go", "Hal Hitch", "Ian In", "Jay Jet", "Kip Key", "Lou Line",
  "Moe Mesh", "Ned Nine", "Ole Out", "Pat Post", "Quin Quick", "Ray Rail", "Sam Seam", "Ty Trap"];
const MARKET: RookieBoardPlayer[] = NAMES.map((name, i) =>
  ({ player_id: i % 2 ? `s${i}` : null, name, position: ["QB", "RB", "WR", "TE"][i % 4], team: "", adp: Number.MAX_SAFE_INTEGER, fcValue: 5000 - i * 100 }));
// His board: the market's 10th first, so his list and the market's differ.
const BOARD: RookieBoardPlayer[] = [MARKET[9], MARKET[2], MARKET[0], MARKET[5]].map((r, i) => ({ ...r, boardRank: i + 1 }));
const LIST: RookieBoardPlayer[] = [...BOARD, ...MARKET.filter((r) => !BOARD.some((b) => b.name === r.name))];
const LAST_DRAFT = { draft_id: "D26", league_id: "L1", season: "2026", status: "complete", type: "linear", settings: { teams: 4, rounds: 3 }, rounds: 3 } as unknown as SleeperDraft;
const LIVE_DRAFT = { draft_id: "D27", league_id: "L1", season: "2027", status: "drafting", type: "linear", settings: { teams: 4, rounds: 3 }, rounds: 3 } as unknown as SleeperDraft;
const OVR_VIEW = { format: null, value: null, curve: null, scoreName: "Dynasty", rate: null, seasons: [], error: null, retry: vi.fn(), places: new Map() } as unknown as LiveDraftOrderView;
const NO_SIGNALS = { signals: new Map(), nameIds: new Map(), season: null };
const NO_VALUE = () => 0;
const EMPTY = {};
const IN_SEASON = { season_type: "regular", week: 14, season: "2026" } as never;
const OFFSEASON = { season_type: "off", week: 0, season: "2026" } as never;
const setSetPicks = vi.fn();
const refreshDraftBoard = vi.fn();

function Screen({ inSeason = true, real = null, market = MARKET }: { inSeason?: boolean; real?: SleeperDraft | null; market?: RookieBoardPlayer[] }) {
  const store = usePracticeRookie("L1");
  const practice = useRookiePractice({
    store, boardOpen: true, userId: "u2", selectedLeague: LEAGUE, leagueReady: true, rosters: ROSTERS, users: USERS, allPicks: PICKS, players: EMPTY,
    draftSettings: real, selectedLeagueRookieDraft: LAST_DRAFT, classYear: 2027, marketPool: market, boardRookies: BOARD, myPickList: LIST,
    unvaluedRookieValue: NO_VALUE, leagueAdjustedFcValues: EMPTY, consensusCurrentYear: null, dynamicPickValues: EMPTY, ownerSignals: NO_SIGNALS,
  });
  return (
    <WithRefreshSpot>
      <DraftHub
        draftHubSection="BOARD" setDraftHubSection={vi.fn()}
        myDraftSlotPicks={{ "1.02": "Abe Ace" }} setMyDraftSlotPicks={setSetPicks}
        draftSlotEditing={null} setDraftSlotEditing={vi.fn()} draftSlotSearchQuery="" setDraftSlotSearchQuery={vi.fn()}
        user={{ user_id: "u2" } as never}
        draftSettings={real} draftPicks={[]} draftOrder={{}} allPicks={PICKS}
        boardRookies={BOARD} myPickList={LIST} draftedPlayerIds={new Set()} predictedDraftPicks={{}} draftPoolRanks={{ byPlayerId: {}, byName: {} }}
        topAvailableRookies={BOARD} liveDraftOrderView={OVR_VIEW}
        draftPredictionView={{ managers: 3, managersWithDrafts: 0, draftsRead: 0, loading: false, error: null, retry: vi.fn() }}
        refreshDraftBoard={refreshDraftBoard} loadingDraftRefresh={false}
        leagues={[LEAGUE]} nflState={inSeason ? IN_SEASON : OFFSEASON}
        onOpenScouting={vi.fn()} leagueOverviewData={{}} draftBoardProspects={[]} onOpenLiveDraft={vi.fn()} onSwitchLeague={vi.fn()} openPlayer={vi.fn()}
        rookiePractice={practice}
      />
    </WithRefreshSpot>
  );
}

const kept = () => JSON.parse(window.localStorage.getItem("dz:practice:rookie:L1") ?? "null");
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
function beginPractice() {
  press("Practice this rookie draft");
  press("Start the practice");
}

describe("a practice rookie draft on the Live Draft Board", () => {
  it("in Weeks 1–17 the board stays off and offers a practice under its note", () => {
    render(<Screen />);
    expect(screen.getByRole("status").textContent).toContain("Rookie drafts are done for the season");
    expect(screen.getByRole("status").textContent).toContain("It opens below for a practice draft only");
    expect(screen.queryByRole("button", { name: REFRESH_BUTTON })).toBeNull();
    const offer = screen.getByRole("region", { name: "Practice draft" });
    expect(offer.textContent).toContain("2027 rookie draft");
    press("Practice this rookie draft");
    // The league's own picks, the standings for an order (no Simulator read here), and the last draft's type to start from.
    expect(offer.textContent).toContain("4 teams · 3 rounds · you hold 3 of the 12 picks");
    expect(offer.textContent).toContain("the standings as they are");
    expect(offer.textContent).toContain("FantasyCalc's rookie values");
    expect(within(offer).getByLabelText("Your place in the order")).toBeTruthy();
    expect(kept()).toBeNull();
  });

  it("a market too thin for the draft says so and offers nothing", () => {
    render(<Screen market={MARKET.slice(0, 5)} />);
    const offer = screen.getByRole("region", { name: "Practice draft" });
    expect(offer.textContent).toContain("The market reads 5 rookies of the 2027 class and this draft has 12 picks");
    expect((screen.getByRole("button", { name: "Practice this rookie draft" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("begun, the board opens on the practice: its order, the room's picks, his own from his board", () => {
    render(<Screen />);
    beginPractice();
    expect(screen.queryByText("Rookie drafts are done for the season")).toBeNull();
    const bar = screen.getByRole("region", { name: "Practice controls" });
    expect(bar.textContent).toContain("2027 rookie draft · 4 teams · 3 rounds · linear · 0 of 12 made");
    // Worst record first: Ann, Me, Cy, Di.
    expect(bar.textContent).toContain("Pick 1.01 is the room's. Your next pick: 1.02, in 1 pick.");
    expect(screen.getByText("Me ★")).toBeTruthy();
    // No refresh from Sleeper, no live chip, and the set pick saved for the real draft isn't shown or touched.
    expect(screen.queryByRole("button", { name: REFRESH_BUTTON })).toBeNull();
    expect(screen.queryByText(/auto-refreshing/)).toBeNull();
    expect(screen.queryByText(/Reset Picks/)).toBeNull();
    // Nobody can be drafted while the room is up.
    expect(screen.queryByRole("button", { name: /^Draft / })).toBeNull();

    press("To my next pick");
    expect(bar.textContent).toContain("You're on the clock at 1.02");
    const run = screen.getByRole("region", { name: "The room since your last pick" });
    expect(within(run).getAllByRole("listitem")).toHaveLength(1);
    expect(run.textContent).toContain("Ann");
    expect(run.textContent).toMatch(/left on the market · the room gave it \d+%/);
    const roomPick = kept().state.picks[0];
    expect(roomPick).toMatchObject({ pickNo: 1, rosterId: 1, by: "room" });

    // His board's top still there, with a Draft button each.
    const first = BOARD.find((b) => (b.player_id ?? `name:${b.name.toLowerCase().replace(/\s/g, "")}`) !== roomPick.key)!;
    press(`Draft ${first.name} at 1.02`);
    expect(kept().state.picks).toHaveLength(2);
    expect(kept().state.picks[1]).toMatchObject({ pickNo: 2, rosterId: 2, by: "me" });
    expect(bar.textContent).toContain("Pick 1.03 is the room's. Your next pick: 2.02, in 3 picks.");
    // The pick is on the grid (a rookie Sleeper's player map doesn't hold, named from the pick itself) and off Top Available.
    expect(screen.getAllByText(first.name)).toHaveLength(1);
    expect(screen.queryByRole("button", { name: `Draft ${first.name} at 1.02` })).toBeNull();

    // The set pick saved for the real draft is left exactly as it was (the board's own clean-up, before the practice
    // began, may ask and change nothing), though the practice has filled that slot.
    const saved = { "1.02": "Abe Ace" };
    for (const [update] of setSetPicks.mock.calls) expect(typeof update === "function" ? update(saved) : update).toBe(saved);
    expect(refreshDraftBoard).not.toHaveBeenCalled();
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it("the room can finish it, a step back reopens his pick, and ending it brings the offer back", () => {
    render(<Screen />);
    beginPractice();
    press("Let the room finish");
    const bar = screen.getByRole("region", { name: "Practice controls" });
    expect(bar.textContent).toContain("12 of 12 made");
    expect(bar.textContent).toContain("The practice is done");
    // A finished practice is never saved as a draft.
    expect(screen.queryByText(/Save Snapshot/)).toBeNull();
    expect(kept().state.picks.every((p: { by: string }) => p.by === "room")).toBe(true);
    press("Start over");
    expect(bar.textContent).toContain("0 of 12 made");
    press("To my next pick");
    press("Undo one pick");
    expect(bar.textContent).toContain("0 of 12 made");
    press("End practice");
    expect(kept()).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Rookie drafts are done for the season");
    expect(screen.getByRole("button", { name: "Practice this rookie draft" })).toBeTruthy();
  });

  it("a real draft that has started wins: the practice is set aside and the board follows the draft", () => {
    const { rerender } = render(<Screen inSeason={false} />);
    beginPractice();
    expect(screen.getByRole("region", { name: "Practice controls" })).toBeTruthy();
    rerender(<Screen inSeason={false} real={LIVE_DRAFT} />);
    expect(screen.queryByRole("region", { name: "Practice controls" })).toBeNull();
    expect(screen.getByRole("region", { name: "Practice draft" }).textContent).toContain("real draft is under way");
    expect(screen.getByText(/auto-refreshing/)).toBeTruthy();
    expect(screen.getByRole("button", { name: REFRESH_BUTTON })).toBeTruthy();
    press("End the practice");
    expect(kept()).toBeNull();
    // And no practice is offered over a draft under way.
    expect(screen.queryByRole("region", { name: "Practice draft" })).toBeNull();
  });
});
