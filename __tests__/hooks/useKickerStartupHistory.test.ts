// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import type { SleeperDraftPick } from "@/lib/types";

// Startup draft plan S6 (2026-12-10): where rooms take each kicker, from the user's own past kicker startups. Read once
// a page life; a finished draft's kickers are kept in the browser and never read from Sleeper again.

const api = vi.hoisted(() => ({ getUserDrafts: vi.fn(), getDraftPicksFresh: vi.fn() }));
vi.mock("@/lib/sleeperApi", () => ({ sleeperApi: api }));

import { FIRST_SEASON, STORAGE_KEY, resetKickerStartupHistory, useKickerStartupHistory } from "@/hooks/useKickerStartupHistory";

const JAN = (y: number) => Date.UTC(y, 0, 15);
const JUNE = (y: number) => Date.UTC(y, 5, 15);
const startup = (id: string, season: number, start: number, over: Record<string, unknown> = {}) =>
  ({ draft_id: id, league_id: `L${id}`, season: String(season), status: "complete", start_time: start, settings: { teams: 2, rounds: 20 }, ...over });
/** A 2-team startup with kickers at the given picks. */
const picksWithKickers = (ks: number[]) =>
  Array.from({ length: 40 }, (_, i) => ({ pick_no: i + 1, player_id: `p${i}`, metadata: { position: ks.includes(i + 1) ? "K" : "WR" } }) as SleeperDraftPick);

beforeEach(() => {
  localStorage.clear();
  resetKickerStartupHistory();
  api.getUserDrafts.mockReset().mockImplementation(async (_u: string, season: string) => {
    if (season === "2025") return [startup("old", 2025, JAN(2025)), startup("rook", 2025, JUNE(2025)), startup("rookieDraft", 2025, JAN(2025), { settings: { teams: 2, rounds: 4 } })];
    if (season === "2027") return [startup("now", 2027, JAN(2027), { status: "drafting" })];
    return [];
  });
  api.getDraftPicksFresh.mockReset().mockImplementation(async (id: string) => picksWithKickers(id === "old" ? [5, 9, 12, 20] : []));
});

describe("useKickerStartupHistory", () => {
  it("lists every season's drafts, reads only finished startups held before the NFL draft, and keeps them", async () => {
    const { result } = renderHook(() => useKickerStartupHistory("me", 2027, "now", true));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(api.getUserDrafts.mock.calls.map((c) => c[1])).toEqual(["2024", "2025", "2026", "2027"].filter((s) => Number(s) >= FIRST_SEASON));
    // Not the June startup (it took rookies), the 4-round rookie draft, or the one under way.
    expect(api.getDraftPicksFresh.mock.calls.map((c) => c[0])).toEqual(["old"]);
    // Its season rides along from Sleeper's listing (a weak class is left out of the kicker room: startupLive.ts).
    expect(result.current.startups).toEqual([{ teams: 2, kickerPickNos: [5, 9, 12, 20], season: 2025 }]);
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)).toMatchObject({ old: { teams: 2, kickerPickNos: [5, 9, 12, 20] } });
  });

  it("a kept startup isn't read again, even on a new page", async () => {
    const first = renderHook(() => useKickerStartupHistory("me", 2027, null, true));
    await waitFor(() => expect(first.result.current.status).toBe("ready"));
    first.unmount();
    resetKickerStartupHistory();
    api.getDraftPicksFresh.mockClear();
    const { result } = renderHook(() => useKickerStartupHistory("me", 2027, null, true));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(api.getDraftPicksFresh).not.toHaveBeenCalled();
    expect(result.current.startups).toHaveLength(1);
  });

  it("reads nothing when off, and says so when a season's list can't be read", async () => {
    const off = renderHook(() => useKickerStartupHistory("me", 2027, null, false));
    expect(off.result.current).toEqual({ startups: [], status: "off" });
    expect(api.getUserDrafts).not.toHaveBeenCalled();
    api.getUserDrafts.mockRejectedValueOnce(new Error("down"));
    const { result } = renderHook(() => useKickerStartupHistory("me", 2027, null, true));
    await waitFor(() => expect(result.current.status).toBe("failed"));
    expect(result.current.startups).toEqual([]);
  });
});
