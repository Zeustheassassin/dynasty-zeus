// @vitest-environment jsdom
// Tests for the NFL seasons the comp card's NFL lines read (player comps C5): one read a season for the page, a
// failed read never kept, and the hook's states.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

const db = vi.hoisted(() => ({ calls: [] as number[], fail: false }));

vi.mock("@/lib/supabaseclient", () => ({
  supabase: {
    rpc: (_fn: string, args: { p_season: number }) => {
      db.calls.push(args.p_season);
      if (db.fail) return Promise.resolve({ data: null, error: { message: "permission denied" } });
      return Promise.resolve({ data: [{ sleeper_id: "a", position: "WR", games: 10, last_week: 13, stats: { rec: 50, rec_yd: 500 } }], error: null });
    },
  },
}));

import { clearNflSeasonPools, loadNflSeasonPool, useNflSeasonPools } from "@/hooks/useNflSeasonPools";

beforeEach(() => { db.calls = []; db.fail = false; clearNflSeasonPools(); });

describe("loadNflSeasonPool", () => {
  it("scores and ranks a season, and reads it once", async () => {
    const pool = await loadNflSeasonPool(2026);
    expect(pool).toMatchObject({ season: 2026, lastWeek: 13, minGames: 6 });
    expect(pool.players.get("a")).toMatchObject({ games: 10, points: 100, finish: 1, partial: true });
    await loadNflSeasonPool(2026);
    await loadNflSeasonPool(2027);
    expect(db.calls).toEqual([2026, 2027]);
  });

  it("does not keep a failed read", async () => {
    db.fail = true;
    await expect(loadNflSeasonPool(2026)).rejects.toMatchObject({ message: "permission denied" });
    db.fail = false;
    expect((await loadNflSeasonPool(2026)).lastWeek).toBe(13);
    expect(db.calls).toEqual([2026, 2026]);
  });
});

describe("useNflSeasonPools", () => {
  it("reads nothing for no seasons", () => {
    const { result } = renderHook(() => useNflSeasonPools([]));
    expect(result.current).toEqual({ pools: null, loading: false, error: null });
    expect(db.calls).toEqual([]);
  });

  it("loads the seasons asked for, then the next list", async () => {
    const { result, rerender } = renderHook(({ seasons }) => useNflSeasonPools(seasons), { initialProps: { seasons: [2026] } });
    expect(result.current).toMatchObject({ pools: null, loading: true, error: null });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect([...result.current.pools!.keys()]).toEqual([2026]);
    rerender({ seasons: [2026, 2027] });
    expect(result.current).toMatchObject({ pools: null, loading: true });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect([...result.current.pools!.keys()]).toEqual([2026, 2027]);
    expect(db.calls).toEqual([2026, 2027]);
  });

  it("says when the seasons couldn't be read", async () => {
    db.fail = true;
    const { result } = renderHook(() => useNflSeasonPools([2026]));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current).toEqual({ pools: null, loading: false, error: "permission denied" });
  });
});
