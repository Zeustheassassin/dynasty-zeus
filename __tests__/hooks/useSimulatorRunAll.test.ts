// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { SimulatorCtx } from "@/app/hooks/useSimulatorState";
import type { SleeperLeague, SleeperNFLState, SleeperPlayer, SleeperRoster } from "@/lib/types";

// Site revamp R6: the saved odds come from the server's sims. Re-run all asks POST /api/sims/run for every league a few
// at a time (the browser no longer selects each league in turn, so the working league never changes under the user),
// the app asks for a catch-up of whatever is due when it opens, and the account's saved odds are read again after
// each run so the screens show them.

const db = vi.hoisted(() => ({ rows: [] as unknown[], selects: 0 }));
vi.mock("@/lib/supabaseclient", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        // The saved odds are read a page at a time: .order("league_id").order("roster_id").range(from, to).
        eq: () => ({ order: () => ({ order: () => ({
          range: () => { db.selects++; return Promise.resolve({ data: db.rows, error: null }); },
        }) }) }),
      }),
    }),
    auth: { getSession: () => Promise.resolve({ data: { session: { access_token: "tok" } } }) },
  },
}));
vi.mock("@/lib/helpers/simulation", () => ({
  simulateLeague: () => null,
  buildRostersWithTrade: (rosters: SleeperRoster[]) => rosters,
}));

const { useSimulatorState } = await import("@/app/hooks/useSimulatorState");

const leagues = Array.from({ length: 8 }, (_, i) => ({ league_id: `L${i + 1}`, name: `L${i + 1}`, settings: {} }) as unknown as SleeperLeague);
const user = { id: "u1" } as never;

function baseCtx(overrides: Partial<SimulatorCtx> = {}): SimulatorCtx {
  return {
    selectedLeague: null,
    rosters: [{ roster_id: 1, owner_id: "me", players: [] } as unknown as SleeperRoster],
    players: { p1: { player_id: "p1" } as SleeperPlayer },
    nflState: { season_type: "regular", week: 13 } as SleeperNFLState,
    projectionData: [],
    projectionWeek: 13,
    playerStats: null,
    leagueWeeklyMatchups: {},
    standings: [],
    users: {},
    leagueAdjustedFcValues: {},
    leagueAdjustedRedraftValues: {},
    projectedRookiesByRoster: new Map(),
    weeklyProjections: null,
    currentWeekGames: null,
    supabaseUser: user,
    leagues,
    ...overrides,
  };
}

let calls: { leagueIds?: string[]; force?: boolean; auth: string | null }[];
let answer: (body: { leagueIds?: string[]; force?: boolean }) => unknown;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  db.rows = [];
  db.selects = 0;
  calls = [];
  answer = (body) => ({ simulated: body.leagueIds ?? [], failed: [], notStarted: [], due: 0, checked: 8 });
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body ?? "{}"));
    calls.push({ ...body, auth: new Headers(init.headers).get("authorization") });
    return { ok: true, status: 200, json: async () => answer(body) };
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the sims on the server", () => {
  it("asks for a catch-up once when the app opens, with the account's token, and not again within the visit", async () => {
    const first = renderHook(() => useSimulatorState(baseCtx()));
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]).toEqual({ auth: "Bearer tok" });
    first.unmount();
    // A reload inside the visit: no second catch-up.
    renderHook(() => useSimulatorState(baseCtx()));
    await new Promise((r) => setTimeout(r, 20));
    expect(calls.length).toBe(1);
  });

  it("asks again for leagues the server ran out of time for", async () => {
    let n = 0;
    answer = () => (++n === 1
      ? { simulated: ["L1"], failed: [], notStarted: ["L2"], due: 2, checked: 8 }
      : { simulated: ["L2"], failed: [], notStarted: [], due: 1, checked: 8 });
    renderHook(() => useSimulatorState(baseCtx()));
    await waitFor(() => expect(calls.length).toBe(2));
  });

  it("Re-run all: every league, six at a time, forced, with progress; the saved odds are read after each batch", async () => {
    sessionStorage.setItem("dz:simCatchUp", String(Date.now())); // no catch-up in the way
    db.rows = [{ league_id: "L1", roster_id: 1, playoff_odds: 61, title_odds: 9, expected_wins: 8, avg_finish: 3, finish_range: "1-6", one_oh_one_odds: 0, computed_at: new Date().toISOString() }];
    const { result } = renderHook(() => useSimulatorState(baseCtx()));
    const selectsBefore = db.selects;
    await act(async () => { result.current.handleRunAllSims(); });
    await waitFor(() => expect(result.current.simRun?.running).toBe(false));
    expect(calls.map((c) => c.leagueIds)).toEqual([["L1", "L2", "L3", "L4", "L5", "L6"], ["L7", "L8"]]);
    expect(calls.every((c) => c.force === true)).toBe(true);
    expect(result.current.simRun).toMatchObject({ kind: "all", done: 8, total: 8, failed: [] });
    expect(db.selects - selectsBefore).toBe(2);
    expect(result.current.leagueSimCache.L1?.[1]?.playoff_odds).toBe(61);
    expect(result.current.committedSimsByLeague.L1?.[1]?.playoffOdds).toBe(61);
  });

  it("one league's Re-run lists it as failed when the server couldn't run it", async () => {
    sessionStorage.setItem("dz:simCatchUp", String(Date.now()));
    answer = () => ({ simulated: [], failed: ["L3"], notStarted: [], due: 1, checked: 1 });
    const { result } = renderHook(() => useSimulatorState(baseCtx()));
    await act(async () => { result.current.runSimForLeague("L3"); });
    await waitFor(() => expect(result.current.simRun?.running).toBe(false));
    expect(calls).toEqual([{ leagueIds: ["L3"], force: true, auth: "Bearer tok" }]);
    expect(result.current.simRun).toMatchObject({ kind: "league", leagueIds: ["L3"], failed: ["L3"] });
  });

  it("asks nothing while signed out", async () => {
    renderHook(() => useSimulatorState(baseCtx({ supabaseUser: null })));
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toEqual([]);
  });
});
