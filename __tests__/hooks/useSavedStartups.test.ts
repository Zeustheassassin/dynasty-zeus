// @vitest-environment jsdom
// Startup draft plan S8 (2026-12-10): the reads behind Draft → History → Saved startups. The list tells "the table
// isn't there" (migration 137 not run) from a failed read; a saved startup of a version this build can't read is not
// shown as one; a finished season's totals are read from Sleeper once, and an empty answer is asked for again.
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { renderHook, cleanup, waitFor } from "@testing-library/react";

const db = vi.hoisted(() => ({
  list: { data: [] as unknown[] | null, error: null as { message: string; code?: string } | null },
  one: { data: null as unknown, error: null as { message: string } | null },
  queries: [] as { columns: string; filters: Record<string, unknown>; order?: string }[],
}));
vi.mock("@/lib/supabaseclient", () => ({
  supabase: {
    from: () => {
      const q: Record<string, unknown> & { rec: { columns: string; filters: Record<string, unknown>; order?: string } } = { rec: { columns: "", filters: {} } };
      q.select = (columns: string) => { q.rec.columns = columns; db.queries.push(q.rec); return q; };
      q.eq = (k: string, v: unknown) => { q.rec.filters[k] = v; return q; };
      q.order = (k: string) => { q.rec.order = k; return Promise.resolve(db.list); };
      q.maybeSingle = () => Promise.resolve(db.one);
      return q;
    },
  },
}));
const sleeper = vi.hoisted(() => ({ calls: [] as string[], answer: {} as Record<string, unknown>, fail: false }));
vi.mock("@/lib/sleeperApi", () => ({
  sleeperApi: { getSeasonStats: (season: string) => { sleeper.calls.push(season); return sleeper.fail ? Promise.reject(new Error("down")) : Promise.resolve(sleeper.answer); } },
}));

import { clearSeasonStatsCache, useSavedStartup, useSavedStartupList, useSeasonStats } from "@/hooks/useSavedStartups";

const SNAPSHOT = { v: 1, draftId: "S1", leagueId: "L1", season: "2027", teams: 12, rows: [], picks: [], teamNames: [], myRosterIds: [], sources: {} };

beforeEach(() => {
  db.list = { data: [], error: null }; db.one = { data: null, error: null }; db.queries = [];
  sleeper.calls = []; sleeper.answer = {}; sleeper.fail = false;
  clearSeasonStatsCache();
});
afterEach(cleanup);

describe("useSavedStartupList", () => {
  it("reads the account's rows without their boards, newest board first", async () => {
    db.list = { data: [{ id: "a", draft_id: "S1" }], error: null };
    const { result } = renderHook(() => useSavedStartupList("acct"));
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.rows).toEqual([{ id: "a", draft_id: "S1" }]);
    expect(db.queries[0]).toMatchObject({ filters: { user_id: "acct" }, order: "board_at" });
    expect(db.queries[0].columns).not.toMatch(/snapshot/);
  });

  it("tells a table that isn't there from a read that failed, and reads nothing signed out", async () => {
    db.list = { data: null, error: { message: "no table", code: "PGRST205" } };
    const missing = renderHook(() => useSavedStartupList("acct"));
    await waitFor(() => expect(missing.result.current.status).toBe("missing"));
    db.list = { data: null, error: { message: "timeout", code: "57014" } };
    const failed = renderHook(() => useSavedStartupList("other"));
    await waitFor(() => expect(failed.result.current.status).toBe("failed"));
    db.queries = [];
    const off = renderHook(() => useSavedStartupList(null));
    expect(off.result.current).toEqual({ rows: [], status: "off" });
    expect(db.queries).toHaveLength(0);
  });
});

describe("useSavedStartup", () => {
  it("opens one startup's board, and not one this build can't read", async () => {
    db.one = { data: { snapshot: SNAPSHOT }, error: null };
    const { result, rerender } = renderHook(({ id }: { id: string | null }) => useSavedStartup("acct", id), { initialProps: { id: "a" as string | null } });
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.data).toEqual(SNAPSHOT);
    expect(db.queries.at(-1)).toMatchObject({ columns: "snapshot", filters: { user_id: "acct", id: "a" } });

    db.one = { data: { snapshot: { ...SNAPSHOT, v: 99 } }, error: null };
    rerender({ id: "b" });
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("failed"));
    expect(result.current.data).toBeNull();

    rerender({ id: null });
    expect(result.current).toEqual({ data: null, status: "off" });
  });
});

describe("useSeasonStats", () => {
  it("reads a season once for the page, and asks again after an empty or failed answer", async () => {
    sleeper.answer = { p1: { rec: 80 } };
    const first = renderHook(() => useSeasonStats("2027"));
    expect(first.result.current.status).toBe("loading");
    await waitFor(() => expect(first.result.current.status).toBe("ready"));
    const second = renderHook(() => useSeasonStats("2027"));
    await waitFor(() => expect(second.result.current.status).toBe("ready"));
    expect(sleeper.calls).toEqual(["2027"]);
    expect(renderHook(() => useSeasonStats(null)).result.current).toEqual({ stats: null, status: "off" });

    sleeper.answer = {};
    const empty = renderHook(() => useSeasonStats("2026"));
    await waitFor(() => expect(empty.result.current.status).toBe("failed"));
    sleeper.fail = true;
    const failed = renderHook(() => useSeasonStats("2026"));
    await waitFor(() => expect(failed.result.current.status).toBe("failed"));
    expect(sleeper.calls).toEqual(["2027", "2026", "2026"]);
  });
});
