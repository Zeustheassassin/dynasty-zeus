import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor, cleanup } from "@testing-library/react";
import { CURRENT_YEAR } from "@/lib/helpers";

// Sleeper call-budget Stage 1 (10/10), end to end through useAppState:
//   - the injury report / Shares / Dashboard (allLeagueData) read the user's rosters off the League
//     Overview's shared Sleeper roster fetch — no more /api/cross-league-rosters 6h Supabase copy;
//   - Roster Overview's Refresh re-pulls rosters past every cache AND /api/players?fresh=1, and the
//     injury report moves with it (Starting -> IR, Sleeper's new designation);
//   - loadRoster has no 2h leagueData_* layer and names owners from one league-users call.
// IR eligibility keeps reading Sleeper's raw player map (`providerProps.players`), never the ESPN overlay.

type Fn = (...args: never[]) => unknown;
const api = vi.hoisted(() => ({ impl: {} as Record<string, Fn> }));
vi.mock("@/lib/sleeperApi", () => ({
  sleeperApi: new Proxy({}, { get: (_t, k: string) => api.impl[k] ?? (async () => []) }),
}));

vi.mock("@/lib/supabaseclient", () => {
  const chain: unknown = new Proxy(function () {}, {
    get: (_t, k) => (k === "then" ? (res: (v: unknown) => void) => res({ data: null, error: null }) : chain),
    apply: () => chain,
  });
  return {
    supabase: {
      from: () => chain,
      rpc: () => chain,
      auth: {
        getUser: async () => ({ data: { user: null } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
        signOut: async () => ({}),
      },
    },
  };
});

// ── Fixtures ─────────────────────────────────────────────────────────────────
const ME = "u1";
const LEAGUE = {
  league_id: "555", name: "Test League", season: CURRENT_YEAR,
  roster_positions: Array.from({ length: 22 }, () => "BN"), // >20 => counts as dynasty
  settings: { taxi_slots: 2, best_ball: 0, reserve_slots: 1, reserve_allow_out: 1 },
} as never;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const player = (id: string, injury_status: string | null) => ({
  player_id: id, full_name: `Player ${id}`, position: "WR", team: "KC", age: 25, birth_date: null,
  years_exp: 3, search_rank: 100, fantasy_positions: ["WR"], active: true, status: "Active",
  injury_status, injury_body_part: null, injury_notes: null,
});

// What "Sleeper" currently says. Tests flip these to simulate a move between loads.
let sleeper = {
  myRoster: { players: ["p1", "p2"], starters: ["p1"], reserve: [] as string[] },
  p1Status: "Questionable" as string | null,
};
const rosterCalls: { leagueId: string; bypass: boolean }[] = [];
let urls: string[] = [];
// Sleeper's state as /api/players and /api/nfl-state answer it — null (a failed state fetch) unless
// a test sets it. `freshNflState` is what /api/nfl-state?bypass=1 (straight from Sleeper) answers.
let playersNflState: unknown = null;
let freshNflState: unknown = null;

function installApi() {
  api.impl = {
    getUserLeagues: async () => [LEAGUE],
    getLeagueRosters: async (leagueId: string, bypass?: boolean) => {
      rosterCalls.push({ leagueId, bypass: !!bypass });
      return [
        { roster_id: 1, owner_id: ME, taxi: [], settings: {}, ...sleeper.myRoster },
        { roster_id: 2, owner_id: "u2", players: ["p9"], starters: ["p9"], reserve: [], taxi: [], settings: {} },
      ];
    },
    getLeagueUsers: async () => [
      { user_id: ME, display_name: "Me" },
      { user_id: "u2", display_name: "Rival" },
    ],
    getUserById: vi.fn(async (id: string) => ({ user_id: id, display_name: `Lookup ${id}` })),
  } as unknown as Record<string, Fn>;
}

const fetchMock = vi.fn(async (input: unknown) => {
  const url = String(input);
  urls.push(url);
  if (url.startsWith("/api/players")) {
    return json({
      players: { p1: player("p1", sleeper.p1Status), p2: player("p2", null), p9: player("p9", null), fa: player("fa", null) },
      nflState: playersNflState,
    });
  }
  if (url === "/api/nfl-state?bypass=1") return json(freshNflState);
  if (url.startsWith("/api/fc-values")) {
    return json([
      { player: { sleeperId: "p1", name: "Player p1", position: "WR", maybeTeam: "KC" }, value: 5000 },
      { player: { sleeperId: "p2", name: "Player p2", position: "WR", maybeTeam: "KC" }, value: 4000 },
    ]);
  }
  if (url.startsWith("/api/nfl-state")) return json(null);
  return json([]);
});

type Hook = Awaited<ReturnType<typeof mount>>["result"];
async function mount() {
  const { useAppState } = await import("@/app/hooks/useAppState");
  return renderHook(() => useAppState());
}
const myEntry = (r: Hook) => r.current.hubRouterProps.allLeagueData.find((e) => e.leagueId === "555");
const injuryRow = (r: Hook, id: string) => r.current.hubRouterProps.injuryReportPlayers.find((p) => p.playerId === id);

// First import transforms useAppState's whole graph (~5s cold) — pay it outside the 5s test timeout.
beforeAll(async () => { await import("@/app/hooks/useAppState"); }, 60_000);

beforeEach(() => {
  vi.resetModules(); // fresh module-level player map
  window.localStorage.clear();
  window.localStorage.setItem("sleeperUser", JSON.stringify({ user_id: ME, username: "me", display_name: "Me" }));
  sleeper = { myRoster: { players: ["p1", "p2"], starters: ["p1"], reserve: [] }, p1Status: "Questionable" };
  rosterCalls.length = 0;
  urls = [];
  playersNflState = null;
  freshNflState = null;
  installApi();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("allLeagueData — the League Overview's shared roster fetch", () => {
  it("loads my roster per league through sleeperApi, never /api/cross-league-rosters", async () => {
    const { result } = await mount();
    await waitFor(() => expect(myEntry(result)?.roster?.players).toEqual(["p1", "p2"]));

    expect(urls.some((u) => u.includes("cross-league-rosters"))).toBe(false);
    expect(rosterCalls.some((c) => c.leagueId === "555")).toBe(true);
    // The injury report is built from it: p1 starts here, and isn't IR-eligible while Sleeper only
    // lists p1 as Questionable (this league allows Out, with its one IR slot open).
    await waitFor(() => expect(injuryRow(result, "p1")?.startingLeagues.map((l) => l.id)).toEqual(["555"]));
    expect(injuryRow(result, "p1")?.irEligibleLeagues).toEqual([]);
  });
});

describe("Roster Overview Refresh", () => {
  it("re-pulls rosters past every cache plus /api/players?fresh=1, and the injury report follows", async () => {
    const { result } = await mount();
    await waitFor(() => expect(myEntry(result)?.roster?.starters).toEqual(["p1"]));
    await waitFor(() => expect(result.current.providerProps.players.p1?.injury_status).toBe("Questionable"));

    // Sleeper: p1 is now Out and has been moved from the starting lineup onto IR.
    sleeper = { myRoster: { players: ["p1", "p2"], starters: [], reserve: ["p1"] }, p1Status: "Out" };
    await act(async () => { await result.current.hubRouterProps.refreshRosterOverview(); });

    expect(rosterCalls.filter((c) => c.bypass).map((c) => c.leagueId)).toEqual(["555"]);
    expect(urls).toContain("/api/players?fresh=1");
    expect(myEntry(result)?.roster?.reserve).toEqual(["p1"]);
    expect(result.current.providerProps.players.p1?.injury_status).toBe("Out");
    const row = injuryRow(result, "p1");
    expect(row?.startingLeagues).toEqual([]);
    expect(row?.irLeagues.map((l) => l.id)).toEqual(["555"]);
  });

  it("a second click inside a minute is an ordinary reload — no second bypass burst or ?fresh=1", async () => {
    const { result } = await mount();
    await waitFor(() => expect(myEntry(result)?.roster).toBeTruthy());

    await act(async () => { await result.current.hubRouterProps.refreshRosterOverview(); });
    await act(async () => { await result.current.hubRouterProps.refreshRosterOverview(); });

    expect(rosterCalls.filter((c) => c.bypass)).toHaveLength(1);
    expect(urls.filter((u) => u === "/api/players?fresh=1")).toHaveLength(1);
  });
});

describe("loadRoster", () => {
  it("names owners from the one league-users call, not a /user/{id} lookup per roster", async () => {
    const { result } = await mount();
    await waitFor(() => expect(result.current.mainLayoutProps.user?.user_id).toBe(ME));
    await act(async () => { await result.current.mainLayoutProps.loadRoster(LEAGUE); });

    expect(result.current.providerProps.users).toMatchObject({ [ME]: "Me", u2: "Rival", 1: "Me", 2: "Rival" });
    expect(api.impl.getUserById).not.toHaveBeenCalled();
  });

  it("free agents follow the player map even when the league is restored before it arrives", async () => {
    // Cold start: no cached player map, and the saved league is restored as soon as leagues load.
    window.localStorage.setItem("selectedLeague", JSON.stringify(LEAGUE));
    const { result } = await mount();
    // p1/p2 are mine and p9 is the rival's; the map's only other player is the free agent.
    await waitFor(() => expect(result.current.hubRouterProps.freeAgents.map((p) => p.player_id)).toEqual(["fa"]));
  });

  it("writes no leagueData_* copy and clears the ones older builds left", async () => {
    window.localStorage.setItem("leagueData_555", JSON.stringify({ data: { allRosters: [] }, cachedAt: Date.now() }));
    const { result } = await mount();
    await waitFor(() => expect(result.current.mainLayoutProps.user?.user_id).toBe(ME));
    await act(async () => { await result.current.mainLayoutProps.loadRoster(LEAGUE); });

    // The stale (empty) leagueData_ copy wasn't served — the live roster was.
    expect(result.current.providerProps.myRoster?.players).toEqual(["p1", "p2"]);
    expect(Object.keys(window.localStorage).filter((k) => k.startsWith("leagueData_"))).toEqual([]);
  });
});

describe("To-Do hub (Stage 1, 10/14)", () => {
  const todoKeys = (r: Hook) => r.current.hubRouterProps.todoItems.map((i) => i.key);

  it("lists an IR move off the overview rosters; its Refresh re-pulls them past the caches", async () => {
    const { result } = await mount();
    await waitFor(() => expect(myEntry(result)?.roster?.starters).toEqual(["p1"]));
    await waitFor(() => expect(result.current.providerProps.players.p1?.injury_status).toBe("Questionable"));
    expect(todoKeys(result)).toEqual([]);

    // Sleeper now lists p1 Out; this league lets Out players onto its one open IR slot.
    sleeper = { myRoster: { players: ["p1", "p2"], starters: ["p1"], reserve: [] }, p1Status: "Out" };
    const clickedAt = Date.now();
    await act(async () => { await result.current.hubRouterProps.refreshTodo(); });

    expect(rosterCalls.filter((c) => c.bypass).map((c) => c.leagueId)).toEqual(["555"]);
    expect(urls).toContain("/api/players?fresh=1");
    const item = result.current.hubRouterProps.todoItems.find((i) => i.key === "irEligible:555:p1");
    expect(item).toMatchObject({ kind: "irEligible", appTab: "ROSTERS", title: "Move Player p1 to IR" });
    // A cache-skipping pass is as fresh as the click, so a Done mark made before it is re-checked.
    expect(item!.asOf).toBeGreaterThanOrEqual(clickedAt);
    // The Injury Report's "See moves" knows p1 has a move.
    expect(result.current.hubRouterProps.todoPlayerIds.has("p1")).toBe(true);
  });

  it("Refresh re-reads Sleeper's week past the cache and ESPN's injury report", async () => {
    // User, 11/25: "full refresh the todo list … it is reading old data".
    const { result } = await mount();
    await waitFor(() => expect(myEntry(result)?.roster).toBeTruthy());
    urls = [];
    await act(async () => { await result.current.hubRouterProps.refreshTodo(); });
    expect(urls).toContain("/api/nfl-state?bypass=1");
    expect(urls).toContain("/api/injuries/espn");
  });

  it("a stale cached week arriving with the player map never moves Refresh's fresh week back", async () => {
    const week = (n: number) => ({
      week: n, season_type: "regular", season: "2026", season_start_date: "2026-09-09",
      previous_season: "2025", leg: n, league_create_season: "2026", display_week: n,
    });
    // Sleeper flipped to week 12; /api/players' cached state still says week 11.
    playersNflState = week(11);
    freshNflState = week(12);
    const { result } = await mount();
    await waitFor(() => expect(result.current.hubRouterProps.nflState?.week).toBe(11));

    await act(async () => { await result.current.hubRouterProps.refreshTodo(); });
    expect(urls).toContain("/api/players?fresh=1");
    expect(result.current.hubRouterProps.nflState?.week).toBe(12);
  });

  it("Refresh also reloads the selected league, whose lineup reads its own roster", async () => {
    window.localStorage.setItem("selectedLeague", JSON.stringify(LEAGUE));
    const { result } = await mount();
    await waitFor(() => expect(result.current.providerProps.myRoster?.reserve).toEqual([]));

    sleeper = { myRoster: { players: ["p1", "p2"], starters: [], reserve: ["p1"] }, p1Status: "Out" };
    await act(async () => { await result.current.hubRouterProps.refreshTodo(); });
    expect(result.current.providerProps.myRoster?.reserve).toEqual(["p1"]);
  });

  it("Open in app starts a run through the leagues needing attention (Stage 3)", async () => {
    const { result } = await mount();
    await waitFor(() => expect(myEntry(result)?.roster?.starters).toEqual(["p1"]));
    sleeper = { myRoster: { players: ["p1", "p2"], starters: ["p1"], reserve: [] }, p1Status: "Out" };
    await act(async () => { await result.current.hubRouterProps.refreshTodo(); });
    expect(todoKeys(result)).toContain("irEligible:555:p1");

    // From To-Do the palette's Next goes to the top of the list.
    expect(result.current.mainLayoutProps.peekLeagueStep(1)).toEqual({
      stop: { leagueId: "555", appTab: "ROSTERS" }, index: 0, total: 1,
    });
    act(() => result.current.hubRouterProps.onOpenTodoLeague("555", "ROSTERS"));
    expect(result.current.hubRouterProps.mainTab).toBe("LEAGUES");
    // The League page with its Rosters open (site revamp R5: the old Rosters & Rules tab is a part of the page).
    expect(result.current.hubRouterProps.leagueHubTab).toBe("LEAGUE");
    expect(result.current.hubRouterProps.leagueOpen).toEqual(["rosters"]);
    await waitFor(() => expect(result.current.hubRouterProps.selectedLeague?.league_id).toBe("555"));
    expect(result.current.hubRouterProps.leagueStepSession).toMatchObject({
      userId: ME, stops: [{ leagueId: "555", appTab: "ROSTERS" }], cursor: 0,
    });
    // League 1 of 1: in the League Hub there's nowhere further to step.
    expect(result.current.mainLayoutProps.peekLeagueStep(1)).toBeNull();
    act(() => result.current.hubRouterProps.backToTodo());
    expect(result.current.hubRouterProps.mainTab).toBe("TODO");
    act(() => result.current.hubRouterProps.endLeagueStepping());
    expect(result.current.hubRouterProps.leagueStepSession).toBeNull();
  });

  it("See moves opens the To-Do tab holding that player's most urgent move, on that player (12/03)", async () => {
    const { result } = await mount();
    await waitFor(() => expect(myEntry(result)?.roster?.starters).toEqual(["p1"]));
    sleeper = { myRoster: { players: ["p1", "p2"], starters: ["p1"], reserve: [] }, p1Status: "Out" };
    await act(async () => { await result.current.hubRouterProps.refreshTodo(); });
    expect(todoKeys(result)).toContain("irEligible:555:p1");
    act(() => result.current.hubRouterProps.onSeeTodoMoves("p1"));
    expect(result.current.hubRouterProps.mainTab).toBe("TODO");
    expect(result.current.hubRouterProps.todoView).toBe("IR_ROSTER");
    expect(result.current.hubRouterProps.todoFocusPlayerId).toBe("p1");
    // A player with no move left opens Lineup.
    act(() => result.current.hubRouterProps.onSeeTodoMoves("nobody"));
    expect(result.current.hubRouterProps.todoView).toBe("LINEUP");
  });
});
