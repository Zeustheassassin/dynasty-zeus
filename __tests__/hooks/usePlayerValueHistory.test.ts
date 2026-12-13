// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { readPlayerValueHistory, resetPlayerValueHistoryCache, usePlayerValueHistory } from "@/hooks/usePlayerValueHistory";

// W3 rebuilt the history read: PostgREST caps a request at 1,000 rows, so every page is read; one tick's asks share
// one read; a history read from day X serves later asks from X on; a failed read isn't kept.

interface Q { ids: string[]; since?: string; from: number; to: number; count: boolean }
const db = vi.hoisted(() => ({
  rows: [] as { player_id: string; snapshot_date: string; value: number }[],
  fail: false,
  queries: [] as Q[],
}));

vi.mock("@/lib/supabaseclient", () => {
  const answer = (q: Q) => {
    if (db.fail) return { data: null, error: { message: "boom" }, count: null };
    const all = db.rows
      .filter((r) => q.ids.includes(r.player_id) && (!q.since || r.snapshot_date >= q.since))
      .sort((a, b) => (a.player_id < b.player_id ? -1 : a.player_id > b.player_id ? 1 : a.snapshot_date < b.snapshot_date ? -1 : 1));
    const end = Math.min(q.to, q.from + 999); // the server's cap
    return { data: all.slice(q.from, end + 1), error: null, count: q.count ? all.length : null };
  };
  return {
    supabase: {
      from: () => {
        const q: Q = { ids: [], from: 0, to: 0, count: false };
        db.queries.push(q);
        const b = {
          select: (_c: string, o?: { count?: string }) => { q.count = o?.count === "exact"; return b; },
          in: (_c: string, ids: string[]) => { q.ids = ids; return b; },
          gte: (_c: string, v: string) => { q.since = v; return b; },
          order: () => b,
          range: (from: number, to: number) => { q.from = from; q.to = to; return b; },
          then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(answer(q)).then(res, rej),
        };
        return b;
      },
    },
  };
});

function seed(players: number, days: number) {
  db.rows = [];
  for (let p = 0; p < players; p++) {
    for (let d = 0; d < days; d++) {
      db.rows.push({ player_id: `p${p}`, snapshot_date: new Date(Date.UTC(2026, 0, 1) + d * 86_400_000).toISOString().slice(0, 10), value: 1000 + p * 10 + d });
    }
  }
}

beforeEach(() => {
  resetPlayerValueHistoryCache();
  db.fail = false;
  db.queries = [];
});

describe("readPlayerValueHistory", () => {
  it("reads every page past the 1,000-row cap", async () => {
    seed(30, 100); // 3,000 rows
    const ids = Array.from({ length: 30 }, (_, i) => `p${i}`);
    const out = await readPlayerValueHistory(ids, null);
    expect(Object.values(out).every((h) => h.length === 100)).toBe(true);
    expect(out.p7[0]).toEqual({ date: "2026-01-01", value: 1070 });
    expect(out.p7.at(-1)!.date).toBe("2026-04-10");
    expect(db.queries).toHaveLength(3);
  });

  it("shares one read between asks of the same tick", async () => {
    seed(3, 10);
    const [a, b] = await Promise.all([readPlayerValueHistory(["p0"], null), readPlayerValueHistory(["p1", "p2"], null)]);
    expect(a.p0).toHaveLength(10);
    expect(b.p2).toHaveLength(10);
    expect(db.queries).toHaveLength(1);
    expect(db.queries[0].ids.sort()).toEqual(["p0", "p1", "p2"]);
  });

  it("serves a later start from a whole history without reading again, not the other way round", async () => {
    seed(1, 10);
    await readPlayerValueHistory(["p0"], null);
    const later = await readPlayerValueHistory(["p0"], "2026-01-08");
    expect(later.p0.map((p) => p.date)).toEqual(["2026-01-08", "2026-01-09", "2026-01-10"]);
    expect(db.queries).toHaveLength(1);

    resetPlayerValueHistoryCache();
    db.queries = [];
    await readPlayerValueHistory(["p0"], "2026-01-08");
    await readPlayerValueHistory(["p0"], null);
    expect(db.queries).toHaveLength(2);
  });

  it("gives a player with no rows an empty list, and keeps no failed read", async () => {
    seed(1, 3);
    db.fail = true;
    await expect(readPlayerValueHistory(["p0"], null)).rejects.toThrow("boom");
    db.fail = false;
    const out = await readPlayerValueHistory(["p0", "nobody"], null);
    expect(out.p0).toHaveLength(3);
    expect(out.nobody).toEqual([]);
  });
});

describe("usePlayerValueHistory", () => {
  it("loads, then answers the history", async () => {
    seed(2, 5);
    const ids = ["p0", "p1"];
    const { result } = renderHook(() => usePlayerValueHistory(ids));
    expect(result.current.loadingHistory).toBe(true);
    await waitFor(() => expect(result.current.loadingHistory).toBe(false));
    expect(result.current.historyByPlayer.p1).toHaveLength(5);
    expect(result.current.failed).toBe(false);
  });

  it("says when the read failed", async () => {
    db.fail = true;
    const ids = ["p0"];
    const { result } = renderHook(() => usePlayerValueHistory(ids));
    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(result.current.historyByPlayer).toEqual({});
  });
});
