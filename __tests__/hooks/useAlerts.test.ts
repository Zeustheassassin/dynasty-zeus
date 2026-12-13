// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useAlerts } from "@/hooks/useAlerts";
import type { AlertsCenterItem } from "@/lib/types";

// Deferred promise so the test controls exactly when a Supabase query "resolves",
// to reproduce a fast sign-out/sign-in race between two accounts.
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

type QueryResult = { data: unknown[] | null; error: null };

// One deferred alerts query per login, keyed by user id so the mock can resolve a specific account's
// query independently. (The watchlist query that ran beside it retired with the site revamp's R3.)
const deferredsByUser = new Map<string, ReturnType<typeof deferred<QueryResult>>>();

function deferredFor(userId: string) {
  let d = deferredsByUser.get(userId);
  if (!d) {
    d = deferred<QueryResult>();
    deferredsByUser.set(userId, d);
  }
  return d;
}

vi.mock("@/lib/supabaseclient", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        // the alerts chain has .not/.order/.limit before resolving
        eq: (_col: string, userId: string) => ({
          not: () => ({
            order: () => ({
              limit: () => deferredFor(userId).promise,
            }),
          }),
        }),
      }),
      upsert: () => Promise.resolve({ error: null }),
    }),
  },
}));

const row = (alertId: string) => ({
  alert_id: alertId, category: "market", source: "internal", severity: "low", title: alertId, detail: "",
  actionable: true, dismissed: false, player_id: null, league_id: null, payload: {}, updated_at: "2026-12-01T00:00:00Z",
});

beforeEach(() => {
  localStorage.clear();
  deferredsByUser.clear();
});

describe("useAlerts — login-sync race guard", () => {
  it("a slow account's stale alerts never land after signing in as a different account", async () => {
    type Props = { user: { id: string } | null };
    const { result, rerender } = renderHook(
      ({ user }: Props) => useAlerts({ supabaseUser: user }),
      { initialProps: { user: { id: "user-A" } } as Props }
    );

    // user-A's fetch is in flight (slow). Sign out, then sign in as user-B —
    // faster — before A's fetch resolves.
    act(() => { rerender({ user: null }); });
    act(() => { rerender({ user: { id: "user-B" } }); });

    // user-B's alerts resolve quickly.
    act(() => { deferredFor("user-B").resolve({ data: [row("b-alert")], error: null }); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });

    expect(result.current.dashboardAlerts.map((a) => a.id)).toEqual(["b-alert"]);

    // user-A's stale fetch finally resolves — without the guard it would silently
    // overwrite user-B's alerts with user-A's.
    act(() => { deferredFor("user-A").resolve({ data: [row("a-alert")], error: null }); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });

    expect(result.current.dashboardAlerts.map((a) => a.id)).toEqual(["b-alert"]);
  });
});

// Regression: market-move alert ids used to bake the player's current value
// into the id (market-up-<id>-<value>), so a player's value moving again
// generated a brand-new id instead of replacing the prior alert — the same
// player could show up multiple times in the Dashboard's Value Movers panel.
// mergeDashboardAlerts now collapses both the old and new id shapes by
// player, keeping only the most recent.
describe("useAlerts — mergeDashboardAlerts dedupes market-move alerts by player", () => {
  const mkAlert = (over: Partial<AlertsCenterItem> & { id: string; playerId: string }): AlertsCenterItem => ({
    category: "market",
    source: "internal",
    severity: "medium",
    title: "Test Player is climbing",
    detail: "",
    actionable: true,
    timestamp: 0,
    ...over,
  });

  it("collapses legacy market-up ids for the same player, keeping the newer alert", () => {
    const { result } = renderHook(() => useAlerts({ supabaseUser: null }));

    act(() => {
      result.current.mergeDashboardAlerts([
        mkAlert({ id: "market-up-p1-1000", playerId: "p1", timestamp: 1000, detail: "gained 600" }),
      ]);
    });
    act(() => {
      result.current.mergeDashboardAlerts([
        mkAlert({ id: "market-up-p1-2000", playerId: "p1", timestamp: 2000, detail: "gained 700" }),
      ]);
    });

    expect(result.current.dashboardAlerts).toHaveLength(1);
    expect(result.current.dashboardAlerts[0].detail).toBe("gained 700");
  });

  it("collapses a legacy market-up id and the new market-move id for the same player into one row", () => {
    const { result } = renderHook(() => useAlerts({ supabaseUser: null }));

    act(() => {
      result.current.mergeDashboardAlerts([
        mkAlert({ id: "market-up-p1-1000", playerId: "p1", timestamp: 1000 }),
      ]);
    });
    act(() => {
      result.current.mergeDashboardAlerts([
        mkAlert({ id: "market-move-p1", playerId: "p1", timestamp: 2000 }),
      ]);
    });

    expect(result.current.dashboardAlerts).toHaveLength(1);
    expect(result.current.dashboardAlerts[0].id).toBe("market-move-p1");
  });

  it("does not collapse different players' market-move alerts", () => {
    const { result } = renderHook(() => useAlerts({ supabaseUser: null }));

    act(() => {
      result.current.mergeDashboardAlerts([
        mkAlert({ id: "market-move-p1", playerId: "p1", timestamp: 1000 }),
        mkAlert({ id: "market-move-p2", playerId: "p2", timestamp: 1000 }),
      ]);
    });

    expect(result.current.dashboardAlerts).toHaveLength(2);
  });

  it("keeps a dismissed alert dismissed even when a stale duplicate row (dismissed:false) merges in", () => {
    const { result } = renderHook(() => useAlerts({ supabaseUser: null }));

    act(() => {
      result.current.mergeDashboardAlerts([
        mkAlert({ id: "market-up-p1-1000", playerId: "p1", timestamp: 2000, dismissed: true }),
      ]);
    });
    act(() => {
      result.current.mergeDashboardAlerts([
        mkAlert({ id: "market-up-p1-500", playerId: "p1", timestamp: 1000, dismissed: false }),
      ]);
    });

    expect(result.current.dashboardAlerts).toHaveLength(1);
    expect(result.current.dashboardAlerts[0].dismissed).toBe(true);
  });
});

// Practice draft plan P4: a practice draft's alerts are shown on the feed from the watch and never kept (this store is
// what the alerts table is written from).
describe("useAlerts — never keeps a practice draft's alert", () => {
  const mk = (id: string): AlertsCenterItem => ({
    id, category: "league", source: "internal", severity: "high", title: id, detail: "", actionable: true, timestamp: 1,
  });
  it("merges a real draft's on-the-clock alert and drops a practice's", () => {
    const { result } = renderHook(() => useAlerts({ supabaseUser: null }));
    act(() => {
      result.current.mergeDashboardAlerts([
        mk("draft-clock-practice-L1-7-2"), mk("draft-slot-practice-rookie-L1-5-6-over"), mk("draft-clock-123456-2"),
      ]);
    });
    expect(result.current.dashboardAlerts.map((a) => a.id)).toEqual(["draft-clock-123456-2"]);
  });
});
