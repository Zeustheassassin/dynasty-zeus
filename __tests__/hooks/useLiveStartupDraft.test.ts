// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { SleeperDraftPick } from "@/lib/types";

// Startup draft plan S6 (2026-12-10): a startup on screen is read on its own every 30 seconds while it is under way
// (picks and the draft's own traded picks, 2 Sleeper calls), the app's watch every 2 minutes otherwise.

const api = vi.hoisted(() => ({ getDraftPicksFresh: vi.fn(), getDraftTradedPicks: vi.fn() }));
vi.mock("@/lib/sleeperApi", () => ({ sleeperApi: api }));

import { STARTUP_LIVE_POLL_MS, useLiveStartupDraft } from "@/hooks/useLiveStartupDraft";

const picksOf = (n: number) => Array.from({ length: n }, (_, i) => ({ pick_no: i + 1, player_id: `p${i}` }) as SleeperDraftPick);

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  api.getDraftPicksFresh.mockReset().mockResolvedValue(picksOf(3));
  api.getDraftTradedPicks.mockReset().mockResolvedValue([{ season: "2027", round: 5, roster_id: 1, owner_id: 2 }]);
});
afterEach(() => { vi.useRealTimers(); });

describe("useLiveStartupDraft", () => {
  it("reads the picks and the draft's own traded picks straight from Sleeper, then every 30 seconds", async () => {
    const { result } = renderHook(() => useLiveStartupDraft("S1", true));
    await waitFor(() => expect(result.current.read?.picks).toHaveLength(3));
    expect(result.current.read?.tradedPicks).toHaveLength(1);
    expect(api.getDraftPicksFresh).toHaveBeenCalledWith("S1");
    expect(api.getDraftTradedPicks).toHaveBeenCalledWith("S1", true);
    api.getDraftPicksFresh.mockResolvedValue(picksOf(4));
    await act(async () => { await vi.advanceTimersByTimeAsync(STARTUP_LIVE_POLL_MS); });
    await waitFor(() => expect(result.current.read?.picks).toHaveLength(4));
    expect(api.getDraftPicksFresh).toHaveBeenCalledTimes(2);
  });

  it("reads nothing when the startup isn't under way, or there is none", async () => {
    const { result, rerender } = renderHook(({ id, live }) => useLiveStartupDraft(id, live), { initialProps: { id: "S1" as string | null, live: false } });
    rerender({ id: null, live: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(STARTUP_LIVE_POLL_MS * 2); });
    expect(api.getDraftPicksFresh).not.toHaveBeenCalled();
    expect(result.current.read).toBeNull();
  });

  it("keeps the last read when one fails, says so, and stops once the startup is no longer under way", async () => {
    const { result, rerender } = renderHook(({ live }) => useLiveStartupDraft("S1", live), { initialProps: { live: true } });
    await waitFor(() => expect(result.current.read).not.toBeNull());
    api.getDraftPicksFresh.mockRejectedValue(new Error("down"));
    await act(async () => { await vi.advanceTimersByTimeAsync(STARTUP_LIVE_POLL_MS); });
    await waitFor(() => expect(result.current.error).toBe(true));
    expect(result.current.read?.picks).toHaveLength(3);
    rerender({ live: false });
    expect(result.current.read).toBeNull();
    const calls = api.getDraftPicksFresh.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(STARTUP_LIVE_POLL_MS * 3); });
    expect(api.getDraftPicksFresh).toHaveBeenCalledTimes(calls);
  });

  it("Refresh reads now", async () => {
    const { result } = renderHook(() => useLiveStartupDraft("S1", true));
    await waitFor(() => expect(result.current.read).not.toBeNull());
    act(() => result.current.refresh());
    await waitFor(() => expect(api.getDraftPicksFresh).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.busy).toBe(false));
  });
});
