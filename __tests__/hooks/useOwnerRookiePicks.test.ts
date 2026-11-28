// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { SleeperDraftPick } from "@/lib/types";
import type { ListedDraft } from "@/lib/helpers/myDrafts";

// Stage 6 of the 2026-11-27 positional value plan: the Live Draft Board reads the
// drafting league's other managers' rookie drafts this class. 1 call per manager
// for his draft list, 1 per draft only when its last pick moved since the last read.

const api = vi.hoisted(() => ({
  getUserDrafts: vi.fn(),
  getDraftPicksFresh: vi.fn(),
}));
vi.mock("@/lib/sleeperApi", () => ({ sleeperApi: api }));

import {
  checkOwnerPicks, isOtherRookieDraft, resetOwnerPicksCache, useOwnerRookiePicks, OWNER_PICKS_POLL_MS,
} from "@/hooks/useOwnerRookiePicks";

const draft = (id: string, over: Partial<ListedDraft> = {}): ListedDraft =>
  ({
    draft_id: id, league_id: `L${id}`, season: "2027", status: "complete", type: "linear", last_picked: 100,
    settings: { teams: 12, rounds: 4 }, metadata: {},
    ...over,
  }) as ListedDraft;
const picks = (by: string) => [{ pick_no: 1, player_id: "p1", picked_by: by, metadata: { years_exp: "0" } }] as SleeperDraftPick[];

beforeEach(() => {
  resetOwnerPicksCache();
  api.getUserDrafts.mockReset();
  api.getDraftPicksFresh.mockReset().mockImplementation(async (id: string) => picks(`by-${id}`));
});

describe("isOtherRookieDraft", () => {
  it("takes a started rookie-length draft that isn't the one being predicted", () => {
    expect(isOtherRookieDraft(draft("a"), "now")).toBe(true);
    expect(isOtherRookieDraft(draft("a", { status: "drafting" }), "now")).toBe(true);
    expect(isOtherRookieDraft(draft("now"), "now")).toBe(false);
    expect(isOtherRookieDraft(draft("a", { status: "pre_draft" }), "now")).toBe(false);
    expect(isOtherRookieDraft(draft("a", { settings: { teams: 12, rounds: 25 } }), "now")).toBe(false);
  });
});

describe("checkOwnerPicks", () => {
  it("reads each manager's list, each shared draft's picks once, then only drafts whose last pick moved", async () => {
    api.getUserDrafts.mockImplementation(async (owner: string) =>
      owner === "m1"
        ? [draft("a"), draft("b", { status: "drafting", last_picked: 5 }), draft("now", { status: "drafting" }), draft("start", { settings: { teams: 12, rounds: 20 } })]
        : [draft("a"), draft("c", { status: "pre_draft", last_picked: 0 })]);
    const first = await checkOwnerPicks(["m1", "m2", "m1"], "2027", "now");
    expect(api.getUserDrafts).toHaveBeenCalledTimes(2);
    expect(api.getDraftPicksFresh.mock.calls.map((c) => c[0]).sort()).toEqual(["a", "b"]);
    expect(first.read).toBe(2);
    expect(first.drafts.map((d) => [d.draftId, d.complete]).sort()).toEqual([["a", true], ["b", false]]);

    api.getDraftPicksFresh.mockClear();
    const quiet = await checkOwnerPicks(["m1", "m2"], "2027", "now");
    expect(quiet.read).toBe(0);
    expect(quiet.drafts).toHaveLength(2);

    api.getUserDrafts.mockImplementation(async () => [draft("a"), draft("b", { status: "drafting", last_picked: 9 })]);
    const moved = await checkOwnerPicks(["m1", "m2"], "2027", "now");
    expect(api.getDraftPicksFresh.mock.calls.map((c) => c[0])).toEqual(["b"]);
    expect(moved.read).toBe(1);
  });

  it("a manager whose list fails is skipped; a draft whose picks fail is left out and tried next time", async () => {
    api.getUserDrafts.mockImplementation(async (owner: string) => {
      if (owner === "bad") throw new Error("429");
      return [draft("a"), draft("b")];
    });
    api.getDraftPicksFresh.mockImplementation(async (id: string) => { if (id === "b") throw new Error("502"); return picks("m1"); });
    const out = await checkOwnerPicks(["m1", "bad"], "2027", null);
    expect(out).toMatchObject({ failedOwners: 1, failedDrafts: 1 });
    expect(out.drafts.map((d) => d.draftId)).toEqual(["a"]);
    api.getDraftPicksFresh.mockClear().mockResolvedValue(picks("m1"));
    const again = await checkOwnerPicks(["m1"], "2027", null);
    expect(api.getDraftPicksFresh.mock.calls.map((c) => c[0])).toEqual(["b"]);
    expect(again.drafts).toHaveLength(2);
  });
});

describe("useOwnerRookiePicks", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("does nothing until enabled, then checks and re-checks every OWNER_PICKS_POLL_MS", async () => {
    api.getUserDrafts.mockResolvedValue([draft("a")]);
    const { result, rerender } = renderHook(({ on }) => useOwnerRookiePicks(["m1"], "2027", "now", on), { initialProps: { on: false } });
    expect(api.getUserDrafts).not.toHaveBeenCalled();
    expect(result.current.loading).toBe(false);

    vi.useFakeTimers({ shouldAdvanceTime: true });
    rerender({ on: true });
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.check?.drafts).toHaveLength(1));
    expect(result.current.loading).toBe(false);
    expect(api.getUserDrafts).toHaveBeenCalledTimes(1);

    await act(async () => { vi.advanceTimersByTime(OWNER_PICKS_POLL_MS); });
    await waitFor(() => expect(api.getUserDrafts).toHaveBeenCalledTimes(2));
  });

  it("says so when no manager's list could be read, and Retry checks again", async () => {
    api.getUserDrafts.mockRejectedValue(new Error("down"));
    const { result } = renderHook(() => useOwnerRookiePicks(["m1", "m2"], "2027", null, true));
    await waitFor(() => expect(result.current.error).toMatch(/didn't answer/));
    api.getUserDrafts.mockResolvedValue([draft("a")]);
    act(() => { result.current.retry(); });
    await waitFor(() => expect(result.current.error).toBeNull());
    expect(result.current.check?.drafts).toHaveLength(1);
  });
});
