import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { CURRENT_YEAR } from "@/lib/helpers";
import { leagueValues } from "@/lib/helpers/scoringValue";
import { nextRowsFromDb, type OutlookDbRow } from "@/lib/projections/outlook";
import type { SleeperLeague, SleeperPlayer } from "@/lib/types";

// User Scout prices a league the way the app prices the user's own (league values alignment V1, 2026-12-07).
//
// Before: FantasyCalc's league-scoped values (/values/current?leagueId=…, already bent to the league's settings),
// scaled again by the flat per-position multipliers. So the same league read one number on the League page and
// another when scouted. Now: the app's market map for the league's QB format and leagueValues, the one way a league
// is priced.

// ── Mocks ────────────────────────────────────────────────────────────────────
type Fn = (...args: never[]) => unknown;
const h = vi.hoisted(() => ({ api: {} as Record<string, Fn>, getFcValuesRaw: vi.fn(), loadOutlook: vi.fn() }));
vi.mock("@/lib/sleeperApi", () => ({
  sleeperApi: new Proxy({}, { get: (_t, k: string) => h.api[k] ?? (async () => []) }),
}));
vi.mock("@/lib/fcValuesStore", () => ({ getFcValuesRaw: h.getFcValuesRaw }));
vi.mock("@/hooks/useOutlook", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useOutlook")>()),
  loadOutlook: h.loadOutlook,
}));
vi.mock("@/lib/supabaseclient", () => {
  const chain: unknown = new Proxy(function () {}, {
    get: (_t, k) => (k === "then" ? (res: (v: unknown) => void) => res({ data: null, error: null }) : chain),
    apply: () => chain,
  });
  return { supabase: { from: () => chain, rpc: () => chain } };
});

import { useSpyState } from "@/hooks/useSpyState";

// ── A market, a player list and a next-season save ──────────────────────────
const POS = ["QB", "RB", "WR", "TE"] as const;
type Pos = (typeof POS)[number];
const COUNT: Record<Pos, number> = { QB: 30, RB: 50, WR: 60, TE: 26 };
const st = (pos: Pos, i: number): Record<string, number> => (
  pos === "QB" ? { pass_att: 34 - i * 0.3, pass_cmp: 22 - i * 0.2, pass_yd: 255 - i * 4, pass_td: 1.8 - i * 0.03, pass_int: 0.6, rush_att: 3, rush_yd: 15 }
    : pos === "RB" ? { rush_att: 15 - i * 0.25, rush_yd: 62 - i * 1.1, rush_td: 0.45 - i * 0.007, rec: 2.6 - i * 0.03, rec_tgt: 3.4, rec_yd: 20 - i * 0.3 }
      : pos === "WR" ? { rec: 6 - i * 0.07, rec_tgt: 9, rec_yd: 82 - i * 1.0, rec_td: 0.5 - i * 0.006 }
        : { rec: 6.5 - i * 0.2, rec_tgt: 9, rec_yd: 62 - i * 1.5, rec_td: 0.3 - i * 0.006 });
const POOL = POS.flatMap((pos) => Array.from({ length: COUNT[pos] }, (_, i) => ({ id: `${pos}${i}`, pos, i })));
const SAVE_ROWS: OutlookDbRow[] = POOL.map((p) => ({
  gsis_id: `g-${p.id}`, sleeper_id: p.id, name: p.id, position: p.pos, team: "KC",
  data: { age: 25, games: 16, st: st(p.pos, p.i), base: st(p.pos, p.i), baseGames: 16, why: [] },
}));
const PLAYERS = Object.fromEntries(POOL.map((p) => [p.id, { player_id: p.id, full_name: p.id, position: p.pos, team: "KC", years_exp: 4 }])) as unknown as Record<string, SleeperPlayer>;

/** /api/fc-values for a format: the 1 QB market prices quarterbacks at a third of the superflex one. */
const fcEntries = (numQbs: number, isDynasty: boolean) => POOL.map((p) => ({
  player: { sleeperId: p.id, position: p.pos },
  value: Math.max(300, Math.round((9000 - (p.i + 1) * 170) * (isDynasty ? 1 : 0.6) * (numQbs === 1 && p.pos === "QB" ? 1 / 3 : 1))),
}));
const fcMap = (numQbs: number, isDynasty: boolean) => Object.fromEntries(fcEntries(numQbs, isDynasty).map((e) => [e.player.sleeperId, e.value]));

const LINEUP = ["QB", "RB", "RB", "WR", "WR", "WR", "TE", "FLEX", "FLEX", "SUPER_FLEX"];
const leagueOf = (id: string, lineup: string[]): SleeperLeague => ({
  league_id: id, name: `League ${id}`, season: CURRENT_YEAR, total_rosters: 12,
  roster_positions: [...lineup, ...Array.from({ length: 16 }, () => "BN")], // 20+ spots: a dynasty league
  settings: { taxi_slots: 2, best_ball: 0 },
  scoring_settings: { pass_yd: 0.04, pass_td: 6, pass_int: -1, rush_yd: 0.1, rush_td: 6, rec: 1, rec_yd: 0.1, rec_td: 6, fum_lost: -2, bonus_rec_te: 0.5 },
}) as unknown as SleeperLeague;
const SUPERFLEX = leagueOf("555", LINEUP);
const ONE_QB = leagueOf("556", LINEUP.filter((s) => s !== "SUPER_FLEX"));
const ME = "u1";
const ROSTERS = [1, 2, 3, 4].map((id) => ({ roster_id: id, owner_id: `u${id}`, players: POOL.filter((_, i) => i % 4 === id - 1).slice(0, 20).map((p) => p.id), settings: {} }));

const fetchMock = vi.fn(async () => new Response("[]"));

beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockClear();
  h.api = {
    getLeagueRosters: async () => ROSTERS,
    getLeagueTradedPicks: async () => [],
    getLeagueDrafts: async () => [{ season: CURRENT_YEAR, status: "complete", settings: { rounds: 4 } }],
    getLeagueUsers: async () => [1, 2, 3, 4].map((id) => ({ user_id: `u${id}`, display_name: `Owner ${id}` })),
    getUserById: async (id: string) => ({ user_id: id, display_name: `Owner ${id}` }),
    getUserByUsername: async () => ({ user_id: ME, display_name: "Me", username: "me" }),
    getUserLeagues: async () => [SUPERFLEX, ONE_QB],
  } as unknown as Record<string, Fn>;
  h.getFcValuesRaw.mockReset();
  h.getFcValuesRaw.mockImplementation(async (numQbs: number, isDynasty: boolean) => fcEntries(numQbs, isDynasty));
  h.loadOutlook.mockReset();
  h.loadOutlook.mockResolvedValue({ run: { season: 2026, week: 14, taken_at: "2026-12-07T12:00:00.000Z", info: {} }, rows: SAVE_ROWS, missing: false });
});
afterEach(() => vi.unstubAllGlobals());

async function scout(league: SleeperLeague) {
  const { result } = renderHook(() => useSpyState({ players: PLAYERS, nflState: null, projectionData: [], projectionWeek: 0, playerStats: null, rookies: [] }));
  await act(async () => { await result.current.lookup("me"); });
  await act(async () => { await result.current.selectSpyLeague(league); });
  await waitFor(() => expect(result.current.spyLeagueBundle).not.toBeNull());
  return result;
}

/** What the League page shows for this league: the same function on the app's market map. */
const appValues = (league: SleeperLeague, numQbs: number, next: boolean) => leagueValues({
  dynasty: fcMap(numQbs, true), redraft: fcMap(numQbs, false), players: PLAYERS, league, rosterCount: ROSTERS.length,
  next: next ? nextRowsFromDb(SAVE_ROWS) : null,
});

describe("User Scout: a scouted league's values", () => {
  it("are the app's: its market map, priced player by player from the model's lines", async () => {
    const result = await scout(SUPERFLEX);
    const bundle = result.current.spyLeagueBundle!;
    const app = appValues(SUPERFLEX, 2, true);
    expect(app.source).toBe("player");
    expect(bundle.leagueAdjustedFcValues).toEqual(app.dynasty);
    expect(bundle.leagueAdjustedRedraftValues).toEqual(app.redraft);
    // And not the flat multipliers on the same map.
    expect(bundle.leagueAdjustedFcValues).not.toEqual(appValues(SUPERFLEX, 2, false).dynasty);
  });

  it("never ask FantasyCalc for its league-scoped values", async () => {
    await scout(SUPERFLEX);
    const urls = (fetchMock.mock.calls as unknown[][]).map((c) => String(c[0]));
    expect(urls.filter((u) => u.includes("leagueId=") || u.includes("fantasycalc.com"))).toEqual([]);
    // Dynasty and redraft for the league's format, through the app's own loader.
    expect(h.getFcValuesRaw).toHaveBeenCalledWith(2, true);
    expect(h.getFcValuesRaw).toHaveBeenCalledWith(2, false);
  });

  it("a 1 QB league is priced from the 1 QB market, redraft included", async () => {
    const result = await scout(ONE_QB);
    const bundle = result.current.spyLeagueBundle!;
    const app = appValues(ONE_QB, 1, true);
    expect(bundle.leagueAdjustedFcValues).toEqual(app.dynasty);
    expect(bundle.leagueAdjustedRedraftValues).toEqual(app.redraft);
    expect(bundle.leagueAdjustedFcValues.QB0).toBeLessThan(appValues(SUPERFLEX, 2, true).dynasty.QB0 / 2);
  });

  it("keeps each format's market for the overview table, read once", async () => {
    const result = await scout(SUPERFLEX);
    await waitFor(() => expect(result.current.market[1]).toBeDefined());
    expect(result.current.market[2]).toEqual({ dynasty: fcMap(2, true), redraft: fcMap(2, false) });
    expect(result.current.market[1]).toEqual({ dynasty: fcMap(1, true), redraft: fcMap(1, false) });
    const redraftReads = () => h.getFcValuesRaw.mock.calls.filter((c) => c[0] === 2 && c[1] === false).length;
    expect(redraftReads()).toBe(1);
    await act(async () => { await result.current.selectSpyLeague(SUPERFLEX); });
    expect(redraftReads()).toBe(1);
    expect(h.loadOutlook).toHaveBeenCalledTimes(1);
  });

  it("with no lines to read, fall back to the flat stand-in as the app does", async () => {
    h.loadOutlook.mockRejectedValue(new Error("not signed in"));
    const result = await scout(SUPERFLEX);
    const flat = appValues(SUPERFLEX, 2, false);
    expect(flat.source).toBe("position");
    expect(result.current.spyLeagueBundle!.leagueAdjustedFcValues).toEqual(flat.dynasty);
  });

  it("with the market unreadable, the league still opens, with no values", async () => {
    h.getFcValuesRaw.mockRejectedValue(new Error("fc-values 502"));
    const result = await scout(SUPERFLEX);
    const bundle = result.current.spyLeagueBundle!;
    expect(bundle.leagueAdjustedFcValues).toEqual({});
    expect(bundle.rosters).toHaveLength(4);
    expect(bundle.selectedLeagueDirection).toBeNull();
  });
});
