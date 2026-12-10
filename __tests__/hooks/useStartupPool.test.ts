// @vitest-environment jsdom
// Startup draft plan S4 (2026-12-10): the hook behind the startup pool. It gathers each number from the one place the
// rest of the app reads it: the league's own values, the model's value as Model vs Market shows it, the pick value
// map every screen reads, the user's board in the league's order, and Sleeper's ADP for the startup's season.
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { renderHook, waitFor, cleanup } from "@testing-library/react";
import type { ModelOutlook } from "@/hooks/useOutlook";
import type { NextSeasonRow } from "@/lib/projections/outlook";
import type { SleeperLeague, SleeperPlayer } from "@/lib/types";
import type { DraftBoardProspect } from "@/lib/helpers/draftBoard";

const outlook = vi.hoisted(() => ({ state: { ros: [], next: [], rosRun: null, nextRun: null, status: "loading" } as unknown as ModelOutlook }));
vi.mock("@/hooks/useOutlook", () => ({ useModelOutlook: () => outlook.state }));

const PLAYERS = {
  a: { player_id: "a", full_name: "Alpha Star", position: "WR", team: "KC", age: 24 },
  b: { player_id: "b", full_name: "Bravo Hype", position: "WR", team: "SF", age: 26 },
  c: { player_id: "c", full_name: "Charlie Steady", position: "WR", team: "DET", age: 29 },
  d: { player_id: "d", full_name: "Delta Hurt", position: "WR", team: "NYG", age: 25 },
  p: { player_id: "p", full_name: "Papa Prospect", position: "WR", team: null, age: 21 },
} as unknown as Record<string, SleeperPlayer>;
vi.mock("@/lib/PlayersContext", () => ({ usePlayers: () => PLAYERS }));

const MARKET = { a: 3000, b: 6000, c: 2500, d: 4000, p: 5000 };
const values = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock("@/lib/ValuesContext", () => ({ useValues: () => values.state }));

const api = vi.hoisted(() => ({ adp: vi.fn(), fc: vi.fn() }));
vi.mock("@/lib/sleeperApi", () => ({ sleeperApi: { getRookieBoardADP: api.adp } }));
vi.mock("@/lib/fcValuesStore", () => ({ getFcValuesRaw: api.fc }));

const board = vi.hoisted(() => ({ rows: [] as unknown[], order: null as unknown, asked: [] as boolean[] }));
vi.mock("@/hooks/useDraftBoardProspects", () => ({
  useDraftBoardProspects: (_user: unknown, _nfl: unknown, active: boolean) => { board.asked.push(active); return { rows: active ? board.rows : [] }; },
}));
vi.mock("@/hooks/useLiveDraftLeagueOrder", () => ({
  useLiveDraftLeagueOrder: (prospects: unknown[]) => board.order ?? { rows: prospects, view: { places: new Map(), curve: null } },
}));

import { useStartupPool, type UseStartupPoolInput } from "@/hooks/useStartupPool";
import { useModelMarket } from "@/hooks/useModelMarket";

const LEAGUE = {
  league_id: "L", name: "New Startup", season: "2027", total_rosters: 2,
  roster_positions: ["WR", "BN"], scoring_settings: { rec: 1 },
} as unknown as SleeperLeague;

const next = (id: string, ppg: number, games: number): NextSeasonRow => ({
  gsis: `g${id}`, sleeperId: id, name: id, pos: "WR", team: "KC", age: 25, games, st: { rec: ppg }, base: { rec: ppg }, baseGames: 14, why: [],
});
const READY: ModelOutlook = {
  ros: [], rosRun: null, nextRun: { season: 2026, week: 19, taken_at: "2027-01-10T12:50:00Z", info: {} }, status: "ready",
  next: [next("a", 20, 16), next("b", 6, 12), next("c", 9, 16)],
};
const PICK_VALUES = { "2027-1.01": 7900, "2027-1.02": 6400, "2027-2.01": 2200, "2027-2.02": 2100, "2027-1": 7150, "2027-2": 2150 };
const KICKERS = { kind: "kickers" as const, teams: 2, rookieRounds: 2, kickers: [] };
const input = (over: Partial<UseStartupPoolInput> = {}): UseStartupPoolInput => ({
  league: LEAGUE, leagues: [LEAGUE], rosterCount: 2, season: "2027", read: KICKERS, supabaseUserId: "u1", nflState: null, currentNflWeek: 0, ...over,
});

beforeEach(() => {
  outlook.state = READY;
  values.state = {
    valuesByLeague: { L: { dynasty: MARKET, redraft: {}, source: "player" } },
    leagueAdjustedFcValues: MARKET, leagueAdjustedRedraftValues: {},
    rawFcValues: MARKET, rawRedraftValues: {}, pickFcValues: PICK_VALUES, marketPickFcValues: { "2027-1": 2900, "2027-2": 1700 },
  };
  api.adp.mockReset().mockResolvedValue([
    { player_id: "a", player: { first_name: "Alpha", last_name: "Star", position: "WR", metadata: { rookie_year: "2024" } }, stats: { adp_dynasty_2qb: 9.5, adp_dynasty_ppr: 4.2 } },
    { player_id: "p", player: { first_name: "Papa", last_name: "Prospect", position: "WR", metadata: { rookie_year: "2027" } }, stats: { adp_dynasty_2qb: 30, adp_dynasty_ppr: 28 } },
  ]);
  api.fc.mockReset().mockResolvedValue([{ value: 1 }]);
  board.rows = []; board.order = null; board.asked = [];
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("useStartupPool", () => {
  it("reads nothing while it is off, and waits for the model's saves", () => {
    const off = renderHook(() => useStartupPool(input({ enabled: false })));
    expect(off.result.current).toMatchObject({ pool: null, status: "off", sources: null });
    expect(api.adp).not.toHaveBeenCalled();
    cleanup();
    outlook.state = { ...READY, status: "loading" };
    const { result } = renderHook(() => useStartupPool(input()));
    expect(result.current).toMatchObject({ pool: null, status: "loading", kind: "kickers" });
  });

  it("a kicker startup: the league's values, the model's value as Model vs Market shows it, the picks at their slots", async () => {
    const { result } = renderHook(() => useStartupPool(input({ read: { ...KICKERS, kickers: [{}] as never } })));
    await waitFor(() => expect(result.current.sources?.adpCount).toBe(2));
    const pool = result.current.pool!;
    const rows = new Map(pool.rows.map((r) => [r.key, r]));

    // One number for a player on every screen: Model vs Market for the same league.
    const mvm = renderHook(() => useModelMarket(LEAGUE, 2, 0));
    for (const id of ["a", "b", "c"]) {
      expect(rows.get(id)!.model).toBe(mvm.result.current.result!.values.get(id)!.dynasty);
      expect(rows.get(id)!.market).toBe(MARKET[id as "a"]);
      expect(rows.get(id)!.blend).toBe(Math.round(0.5 * rows.get(id)!.model! + 0.5 * MARKET[id as "a"]));
    }
    // No next-season line: read on his peers, never dropped and never the model's zero.
    expect(rows.get("d")).toMatchObject({ basis: "peers", model: null, market: 4000 });
    // The class's prospect Sleeper already lists is left out: the kickers stand for him.
    expect(rows.has("p")).toBe(false);
    expect(pool.counts.heldOut).toBe(1);
    // Four rookie picks (2 teams × 2 rounds) at the Pick Values every screen reads; the first kicker is gone.
    expect(rows.get("pick:1.01")).toMatchObject({ own: 7900, blend: 7900, market: 2900, taken: true });
    expect(rows.get("pick:1.02")).toMatchObject({ own: 6400, taken: false });
    expect(rows.get("pick:1.02")!.pick!.next).toBe(true);
    expect(rows.get("pick:2.02")).toMatchObject({ own: 2100, market: 1700 });
    // Sleeper's ADP for the startup's season; the league has no Superflex slot and a full point a catch.
    expect(api.adp).toHaveBeenCalledWith("2027");
    expect(result.current.sources).toMatchObject({ values: "player", adpKey: "adp_dynasty_ppr", modeled: 3, boardOrder: null });
    expect(result.current.sources!.modelRun?.week).toBe(19);
    expect(rows.get("a")!.adp).toBe(4.2);
    expect(result.current.status).toBe("ready");
  });

  it("prices a league the overview hasn't loaded the same way, from the market's values", async () => {
    values.state = { ...values.state, valuesByLeague: {} };
    const { result } = renderHook(() => useStartupPool(input()));
    await waitFor(() => expect(result.current.pool).not.toBeNull());
    expect(result.current.sources!.values).toBe("player");
    expect(result.current.pool!.rows.find((r) => r.key === "b")!.market).toBeGreaterThan(0);
  });

  it("with no draft yet, the timing says what it takes: kickers before the NFL draft, rookies after", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-15T18:00:00Z"));
    const before = renderHook(() => useStartupPool(input({ read: null })));
    await waitFor(() => expect(before.result.current.pool).not.toBeNull());
    expect(before.result.current.kind).toBe("kickers");
    expect(before.result.current.pool!.counts.picks).toBe(8); // 2 teams × the default four rounds, none taken
    expect(before.result.current.pool!.rows.find((r) => r.key === "pick:1.01")).toMatchObject({ taken: false });
    cleanup();
    vi.setSystemTime(new Date("2027-05-10T18:00:00Z"));
    const after = renderHook(() => useStartupPool(input({ read: null })));
    await waitFor(() => expect(after.result.current.pool).not.toBeNull());
    expect(after.result.current.kind).toBe("rookies");
    expect(after.result.current.pool!.counts.picks).toBe(0);
  });

  it("a startup that takes the class: the user's board in the league's order, each rookie at his place's pick value", async () => {
    const one = { id: "1", name: "Papa Prospect", position: "WR", draft_class_year: 2027, overall_rank: 1, sleeper_id: null } as unknown as DraftBoardProspect;
    const two = { id: "2", name: "Quebec Rook", position: "QB", draft_class_year: 2027, overall_rank: 2, sleeper_id: null } as unknown as DraftBoardProspect;
    board.rows = [one, two];
    // The league moves the quarterback up: place 1 is OVR 2.
    board.order = {
      rows: [two, one],
      view: { places: new Map([[1, { place: 1, ovr: 2 }], [2, { place: 2, ovr: 1 }]]), curve: { year: 2027, slots: 12, values: [7900, 6400] } },
    };
    const { result } = renderHook(() => useStartupPool(input({ read: { kind: "rookies", teams: 2, rookieRounds: 2, kickers: [] }, drafted: new Set(["a"]) })));
    await waitFor(() => expect(result.current.sources?.adpCount).toBe(2));
    const pool = result.current.pool!;
    const rows = new Map(pool.rows.map((r) => [r.key, r]));
    expect(rows.get("rookie:quebecrook")).toMatchObject({ kind: "rookie", blend: 7900, board: { place: 1, ovr: 2 } });
    // Found by name in the class Sleeper lists: his Sleeper id, the market's number and his ADP come with it.
    expect(rows.get("p")).toMatchObject({ kind: "rookie", blend: 6400, market: 5000, adp: 28, board: { place: 2, ovr: 1 } });
    expect(pool.counts).toMatchObject({ rookies: 2, picks: 0, heldOut: 0 });
    expect(rows.get("a")!.taken).toBe(true);
    expect(result.current.sources!.boardOrder).toBe("league");
    expect(board.asked.at(-1)).toBe(true);
  });

  it("a board of another class isn't the startup's: its rookies read as any other player", async () => {
    board.rows = [{ id: "1", name: "Papa Prospect", position: "WR", draft_class_year: 2028, overall_rank: 1, sleeper_id: "p" }];
    const { result } = renderHook(() => useStartupPool(input({ read: { kind: "rookies", teams: 2, rookieRounds: 2, kickers: [] } })));
    await waitFor(() => expect(result.current.pool).not.toBeNull());
    expect(result.current.pool!.counts.rookies).toBe(0);
    expect(result.current.pool!.rows.find((r) => r.key === "p")).toMatchObject({ kind: "player", basis: "peers" });
    expect(result.current.sources!.boardOrder).toBeNull();
  });

  it("a kicker startup never loads the board", async () => {
    const { result } = renderHook(() => useStartupPool(input()));
    await waitFor(() => expect(result.current.pool).not.toBeNull());
    expect(board.asked.every((active) => active === false)).toBe(true);
  });
});
