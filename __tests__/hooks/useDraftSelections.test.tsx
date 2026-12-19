// useDraftSelections (2026-12-19): a finished draft's selections are read from Sleeper once and kept on the device.

import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";

const getDraftPicksFresh = vi.fn();
vi.mock("@/lib/sleeperApi", () => ({ sleeperApi: { getDraftPicksFresh: (id: string) => getDraftPicksFresh(id) } }));

import { DRAFT_SELECTIONS_KEY, resetDraftSelections, useDraftSelections } from "@/hooks/useDraftSelections";
import type { DraftToRead } from "@/lib/helpers/owners/pickSelections";

const draft = (draftId: string): DraftToRead => ({ leagueId: "L1", season: "2026", draftId, slotRoster: new Map([[1, 1]]) });

beforeEach(() => {
  localStorage.clear();
  resetDraftSelections();
  getDraftPicksFresh.mockReset();
});
afterEach(cleanup);

describe("useDraftSelections", () => {
  it("reads a draft it doesn't hold, keeps it slim on the device, and doesn't ask again", async () => {
    getDraftPicksFresh.mockResolvedValue([{ round: 1, draft_slot: 1, player_id: "p1", metadata: { first_name: "A" } }]);
    const drafts = [draft("d1")];
    const { result, unmount } = renderHook(() => useDraftSelections(drafts));
    expect(result.current.size).toBe(0);
    await waitFor(() => expect(result.current.get("d1")).toEqual([[1, 1, "p1"]]));
    expect(JSON.parse(localStorage.getItem(DRAFT_SELECTIONS_KEY)!)).toEqual({ d1: [[1, 1, "p1"]] });
    unmount();

    // A new visit: what the device holds is there at once, with no call.
    resetDraftSelections();
    const again = renderHook(() => useDraftSelections(drafts));
    expect(again.result.current.get("d1")).toEqual([[1, 1, "p1"]]);
    expect(getDraftPicksFresh).toHaveBeenCalledTimes(1);
  });

  it("leaves out a draft that fails to read and keeps the ones that did", async () => {
    getDraftPicksFresh.mockImplementation((id: string) => (id === "bad" ? Promise.reject(new Error("429")) : Promise.resolve([{ round: 2, draft_slot: 3, player_id: "p2" }])));
    const drafts = [draft("bad"), draft("good")];
    const { result } = renderHook(() => useDraftSelections(drafts));
    await waitFor(() => expect(result.current.get("good")).toEqual([[2, 3, "p2"]]));
    expect(result.current.has("bad")).toBe(false);
  });

  it("asks for nothing with no drafts", () => {
    renderHook(() => useDraftSelections([]));
    expect(getDraftPicksFresh).not.toHaveBeenCalled();
  });
});
