// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { SleeperDraftPick } from "@/lib/types";
import type { ListedDraft } from "@/lib/helpers/myDrafts";

// All My Drafts (stage 5 of the 2026-11-27 positional value plan): the
// Sleeper call budget is the design constraint. One call a minute for every
// draft's status; a draft's picks only when its last pick time moves.

const api = vi.hoisted(() => ({
  getUserDrafts: vi.fn(),
  getDraftPicksFresh: vi.fn(),
  getLeagueTradedPicks: vi.fn(),
  getDraftTradedPicks: vi.fn(),
}));
vi.mock("@/lib/sleeperApi", () => ({ sleeperApi: api }));

import {
  checkMyDrafts, needsRead, myDraftEntryKey, resetMyDraftsCache, useMyDrafts,
  MY_DRAFTS_POLL_MS, MY_DRAFTS_PRE_RECHECK_MS,
} from "@/hooks/useMyDrafts";

const draft = (id: string, over: Partial<ListedDraft> = {}): ListedDraft =>
  ({
    draft_id: id, league_id: `L${id}`, season: "2027", status: "drafting", type: "linear", last_picked: 100,
    settings: { teams: 12, rounds: 4 }, metadata: {},
    ...over,
  }) as ListedDraft;

const picksOf = (n: number) => Array.from({ length: n }, (_, i) => ({ pick_no: i + 1, player_id: `p${i}` }) as SleeperDraftPick);

const LEAGUES = new Set(["La", "Lb", "Lc", "Ld"]);

beforeEach(() => {
  resetMyDraftsCache();
  api.getUserDrafts.mockReset();
  api.getDraftPicksFresh.mockReset().mockResolvedValue(picksOf(3));
  api.getLeagueTradedPicks.mockReset().mockResolvedValue([]);
  api.getDraftTradedPicks.mockReset().mockResolvedValue([]);
});

describe("checkMyDrafts", () => {
  it("reads the started drafts once, then only a draft whose last pick moved", async () => {
    api.getUserDrafts.mockResolvedValue([
      draft("a"), draft("b", { status: "paused" }), draft("c", { status: "complete" }), draft("d", { status: "pre_draft", last_picked: 0 }),
    ]);
    const first = await checkMyDrafts("me", "2027", LEAGUES);
    expect(first.drafts.map((d) => d.draft_id)).toEqual(["a", "b", "c", "d"]);
    expect(first.read).toBe(4);
    // Picks for the three that have started; none before the draft.
    expect(api.getDraftPicksFresh.mock.calls.map((c) => c[0]).sort()).toEqual(["a", "b", "c"]);
    // Traded picks straight from Sleeper while drafting, through the caches before it starts, none once done.
    expect(api.getLeagueTradedPicks.mock.calls.sort()).toEqual([["La", true], ["Lb", true], ["Ld", false]]);
    expect(first.entries.get("a")?.picks).toHaveLength(3);

    api.getDraftPicksFresh.mockClear();
    api.getLeagueTradedPicks.mockClear();
    const quiet = await checkMyDrafts("me", "2027", LEAGUES);
    expect(quiet.read).toBe(0);
    expect(api.getDraftPicksFresh).not.toHaveBeenCalled();
    expect(api.getLeagueTradedPicks).not.toHaveBeenCalled();
    expect(quiet.entries.get("a")?.picks).toHaveLength(3);

    api.getUserDrafts.mockResolvedValue([
      draft("a", { last_picked: 200 }), draft("b", { status: "paused" }), draft("c", { status: "complete" }), draft("d", { status: "pre_draft", last_picked: 0 }),
    ]);
    const moved = await checkMyDrafts("me", "2027", LEAGUES);
    expect(moved.read).toBe(1);
    expect(api.getDraftPicksFresh.mock.calls).toEqual([["a"]]);
    expect(api.getUserDrafts).toHaveBeenCalledTimes(3);
  });

  it("keeps the drafts in the leagues the app lists, startups too (startup draft plan S1)", async () => {
    api.getUserDrafts.mockResolvedValue([
      draft("a"), draft("x", { league_id: "Lother" }), draft("b", { settings: { teams: 12, rounds: 25 } }),
      draft("c", { settings: { teams: 12 } }),
    ]);
    const r = await checkMyDrafts("me", "2027", LEAGUES);
    expect(r.drafts.map((d) => d.draft_id)).toEqual(["a", "b"]);
  });

  it("a startup's trades are the draft's own, not the league's (a rookie draft's)", async () => {
    const trade = { season: "2027", round: 7, roster_id: 2, owner_id: 5, previous_owner_id: 2 };
    api.getDraftTradedPicks.mockResolvedValue([trade]);
    api.getUserDrafts.mockResolvedValue([
      draft("a"),
      draft("b", { settings: { teams: 12, rounds: 30 } }),
      draft("c", { status: "pre_draft", last_picked: 0, settings: { teams: 12, rounds: 30 } }),
      draft("d", { status: "complete", settings: { teams: 12, rounds: 30 } }),
    ]);
    const r = await checkMyDrafts("me", "2027", LEAGUES);
    // Straight from Sleeper while drafting, through the caches before it starts, none once done.
    expect(api.getDraftTradedPicks.mock.calls.sort()).toEqual([["b", true], ["c", false]]);
    expect(api.getLeagueTradedPicks.mock.calls).toEqual([["La", true]]);
    expect(r.entries.get("b")?.tradedPicks).toEqual([trade]);
    // A done startup's picks are read once, like a rookie draft's.
    expect(api.getDraftPicksFresh.mock.calls.map((c) => c[0]).sort()).toEqual(["a", "b", "d"]);
  });

  it("a draft that fails is listed and read again next check; the list failing throws", async () => {
    api.getUserDrafts.mockResolvedValue([draft("a"), draft("b")]);
    api.getDraftPicksFresh.mockImplementation(async (id: string) => { if (id === "b") throw new Error("429"); return picksOf(1); });
    const r = await checkMyDrafts("me", "2027", LEAGUES);
    expect(r.failed).toEqual(["b"]);
    expect(r.entries.has("b")).toBe(false);

    api.getDraftPicksFresh.mockReset().mockResolvedValue(picksOf(2));
    const again = await checkMyDrafts("me", "2027", LEAGUES);
    expect(api.getDraftPicksFresh.mock.calls).toEqual([["b"]]);
    expect(again.failed).toEqual([]);

    api.getUserDrafts.mockRejectedValue(new Error("down"));
    await expect(checkMyDrafts("me", "2027", LEAGUES)).rejects.toThrow("down");
  });

  it("Refresh reads every unfinished draft again, skipping the caches; a finished one stays read", async () => {
    api.getUserDrafts.mockResolvedValue([draft("a"), draft("c", { status: "complete" }), draft("d", { status: "pre_draft", last_picked: 0 })]);
    await checkMyDrafts("me", "2027", LEAGUES);
    api.getDraftPicksFresh.mockClear();
    api.getLeagueTradedPicks.mockClear();
    const r = await checkMyDrafts("me", "2027", LEAGUES, { fresh: true });
    expect(r.read).toBe(2);
    expect(api.getDraftPicksFresh.mock.calls).toEqual([["a"]]);
    expect(api.getLeagueTradedPicks.mock.calls.sort()).toEqual([["La", true], ["Ld", true]]);
  });

  it("a draft not started re-reads its traded picks after ten minutes", () => {
    const d = draft("d", { status: "pre_draft", last_picked: 0 });
    const entry = { key: myDraftEntryKey(d), picks: [], tradedPicks: [], fetchedAt: 0 };
    expect(needsRead(d, entry, MY_DRAFTS_PRE_RECHECK_MS - 1)).toBe(false);
    expect(needsRead(d, entry, MY_DRAFTS_PRE_RECHECK_MS)).toBe(true);
    // A start or a finish changes the key even with the same last pick time.
    expect(needsRead({ ...d, status: "drafting" }, entry, 0)).toBe(true);
  });
});

describe("useMyDrafts", () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => vi.useRealTimers());

  it("checks on open, every 2 minutes while visible, never when disabled; Refresh skips the caches", async () => {
    expect(MY_DRAFTS_POLL_MS).toBe(120_000);
    api.getUserDrafts.mockResolvedValue([draft("a")]);
    const leagues = [{ league_id: "La" }];
    const { result, rerender } = renderHook(({ on }) => useMyDrafts("me", "2027", leagues, on), { initialProps: { on: false } });
    await act(async () => { await vi.advanceTimersByTimeAsync(MY_DRAFTS_POLL_MS * 2); });
    expect(api.getUserDrafts).not.toHaveBeenCalled();
    expect(result.current.check).toBeNull();

    rerender({ on: true });
    await waitFor(() => expect(result.current.check?.drafts).toHaveLength(1));
    expect(api.getUserDrafts).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(MY_DRAFTS_POLL_MS); });
    expect(api.getUserDrafts).toHaveBeenCalledTimes(2);
    // Same last pick time: the poll didn't read the draft again.
    expect(api.getDraftPicksFresh).toHaveBeenCalledTimes(1);

    act(() => result.current.refresh());
    expect(result.current.refreshing).toBe(true);
    await waitFor(() => expect(result.current.refreshing).toBe(false));
    expect(api.getDraftPicksFresh).toHaveBeenCalledTimes(2);

    rerender({ on: false });
    await act(async () => { await vi.advanceTimersByTimeAsync(MY_DRAFTS_POLL_MS * 3); });
    expect(api.getUserDrafts).toHaveBeenCalledTimes(3);
  });

  it("stops while the browser tab is hidden and checks again when it comes back", async () => {
    api.getUserDrafts.mockResolvedValue([]);
    let state: DocumentVisibilityState = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => state);
    renderHook(() => useMyDrafts("me", "2027", [{ league_id: "La" }], true));
    await waitFor(() => expect(api.getUserDrafts).toHaveBeenCalledTimes(1));
    state = "hidden";
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await act(async () => { await vi.advanceTimersByTimeAsync(MY_DRAFTS_POLL_MS * 3); });
    expect(api.getUserDrafts).toHaveBeenCalledTimes(1);
    state = "visible";
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => expect(api.getUserDrafts).toHaveBeenCalledTimes(2));
  });

  it("a failed list keeps the last check on screen and says so", async () => {
    api.getUserDrafts.mockResolvedValueOnce([draft("a")]).mockRejectedValue(new Error("down"));
    const { result } = renderHook(() => useMyDrafts("me", "2027", [{ league_id: "La" }], true));
    await waitFor(() => expect(result.current.check?.drafts).toHaveLength(1));
    await act(async () => { await vi.advanceTimersByTimeAsync(MY_DRAFTS_POLL_MS); });
    await waitFor(() => expect(result.current.error).toMatch(/didn't answer/));
    expect(result.current.check?.drafts).toHaveLength(1);
  });
});
