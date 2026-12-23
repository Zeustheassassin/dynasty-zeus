// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useTradeAttempts } from "@/hooks/useTradeAttempts";

// Deferred promise so tests can control exactly when a query "resolves",
// to reproduce the fast-league-switch race the seq guard fixes.
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

type QueryResult = { data: unknown; error: { message: string } | null };

// Queued deferred results consumed in FIFO order by successive
// loadTradeAttempts() calls' .range() terminal call (the reads are paged:
// .order("attempted_at").order("id").range(from, to)).
let queue: Array<ReturnType<typeof deferred<QueryResult>>> = [];
/** Every range the mount read (all leagues) asked for, and the rows it answers a page at a time. */
let allRanges: Array<[number, number]> = [];
let allRows: unknown[] = [];

function nextDeferred() {
  const d = deferred<QueryResult>();
  queue.push(d);
  return d;
}

vi.mock("@/lib/supabaseclient", () => ({
  supabase: {
    from: (_table: string) => ({
      insert: (row: Record<string, unknown>) => ({
        select: () => ({ single: () => Promise.resolve({ data: { ...row, id: "new-1" }, error: null }) }),
      }),
      select: () => ({
        eq: () => ({
          // One league's load reads every season of the league (the league chain): .in("league_id", ids).
          in: () => ({
            order: () => ({ order: () => ({
              range: () => {
                const d = queue.shift();
                return d ? d.promise : Promise.resolve({ data: [], error: null });
              },
            }) }),
          }),
          // Mount-effect query has only one .eq() before .order() — support
          // both shapes on the same chain object.
          order: () => ({ order: () => ({
            range: (from: number, to: number) => {
              allRanges.push([from, to]);
              return Promise.resolve({ data: allRows.slice(from, to + 1), error: null });
            },
          }) }),
        }),
      }),
    }),
  },
}));

const user = { id: "auth-user-1" } as never;

beforeEach(() => {
  queue = [];
  allRanges = [];
  allRows = [];
});

describe("useTradeAttempts — the whole offer log", () => {
  it("reads past the 1,000 rows one request returns", async () => {
    allRows = Array.from({ length: 1352 }, (_, i) => ({ id: `a${i}`, league_id: "L1" }));
    const { result } = renderHook(() => useTradeAttempts(user));
    await waitFor(() => expect(result.current.allTradeAttempts).toHaveLength(1352));
    expect(allRanges).toEqual([[0, 999], [1000, 1999]]);
  });

  it("keeps an offer logged while the log was still being read", async () => {
    allRows = [{ id: "old-1", user_id: "auth-user-1", league_id: "L1" }];
    const { result } = renderHook(() => useTradeAttempts(user));
    // Logged before the read lands (the mock's insert answers at once; the read takes a turn longer).
    await act(async () => {
      await result.current.markTradeAttempted({
        league_id: "L1", partner_roster_id: 2, partner_name: "Other", give_players: [], give_picks: [],
        receive_players: [], receive_picks: [], source: "CALCULATOR", initiated_by: "ME", status: "PENDING", counter_details: null,
      } as never);
    });
    await waitFor(() => expect(result.current.allTradeAttempts.map((a) => a.id)).toEqual(["new-1", "old-1"]));
  });
});

describe("useTradeAttempts — league-switch race guard", () => {
  it("a slower earlier load's stale data never lands after a faster later load's result", async () => {
    const { result } = renderHook(() => useTradeAttempts(user));

    // User switches League A -> League B quickly. League A's fetch is the
    // slower one and resolves LAST, after League B's already landed — this
    // is the exact fast-switch race the seq guard exists for.
    const leagueA = nextDeferred();
    const leagueB = nextDeferred();

    let pA!: Promise<void>;
    let pB!: Promise<void>;
    act(() => {
      pA = result.current.loadTradeAttempts("league-A");
    });
    act(() => {
      pB = result.current.loadTradeAttempts("league-B");
    });

    // League B's fetch resolves first (fast).
    act(() => {
      leagueB.resolve({ data: [{ id: "b1", league_id: "league-B" }], error: null });
    });
    await act(async () => { await pB; });
    expect(result.current.tradeAttempts).toEqual([{ id: "b1", league_id: "league-B" }]);

    // League A's stale fetch resolves after — pre-fix this would silently
    // overwrite the correct League B data with League A's under the "League B"
    // label. Post-fix the seq guard discards it entirely.
    act(() => {
      leagueA.resolve({ data: [{ id: "a1", league_id: "league-A" }], error: null });
    });
    await act(async () => { await pA; });

    expect(result.current.tradeAttemptsLeagueId).toBe("league-B");
    expect(result.current.tradeAttempts).toEqual([{ id: "b1", league_id: "league-B" }]);
  });

  it("surfaces a Supabase error via tradeAttemptsError instead of swallowing it silently", async () => {
    const { result } = renderHook(() => useTradeAttempts(user));
    const d = nextDeferred();

    act(() => {
      result.current.loadTradeAttempts("league-X");
    });
    act(() => {
      d.resolve({ data: null, error: { message: "boom" } });
    });

    await waitFor(() => {
      expect(result.current.tradeAttemptsError).toBe("Couldn't load trade attempts — try again.");
    });
    expect(result.current.loadingTradeAttempts).toBe(false);
  });

  it("clears a prior error at the start of a new load", async () => {
    const { result } = renderHook(() => useTradeAttempts(user));
    const failing = nextDeferred();

    act(() => { result.current.loadTradeAttempts("league-X"); });
    act(() => { failing.resolve({ data: null, error: { message: "boom" } }); });
    await waitFor(() => expect(result.current.tradeAttemptsError).toBeTruthy());

    const succeeding = nextDeferred();
    act(() => { result.current.loadTradeAttempts("league-Y"); });
    // Error clears synchronously at the start of the new load, before the fetch resolves.
    expect(result.current.tradeAttemptsError).toBeNull();
    act(() => { succeeding.resolve({ data: [], error: null }); });
    await waitFor(() => expect(result.current.loadingTradeAttempts).toBe(false));
  });
});
