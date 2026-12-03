// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";

// The league chain in the browser (site revamp R4): the chain hook, and the Management Hub's own
// loader reading rows saved under last season's league id on the renewed league.

interface Tables { league_management: Record<string, unknown>[]; commissioner_payments: Record<string, unknown>[]; league_bylaws: Record<string, unknown>[]; leaguesafe_links: Record<string, unknown>[] }
const db = vi.hoisted(() => ({
  tables: { league_management: [], commissioner_payments: [], league_bylaws: [], leaguesafe_links: [] } as Tables,
  upserts: [] as { table: string; row: Record<string, unknown> }[],
  reads: 0,
}));

vi.mock("@/lib/supabaseclient", () => ({
  supabase: {
    from: (table: keyof Tables) => ({
      select: () => ({
        eq: () => {
          db.reads++;
          return Promise.resolve({ data: db.tables[table] ?? [], error: null });
        },
      }),
      upsert: (row: Record<string, unknown>) => {
        db.upserts.push({ table, row });
        return Promise.resolve({ error: null });
      },
    }),
  },
}));

import { useLeagueChain, useLeagueChainIndex, publishLeagueChainIndex, LEAGUE_CHAIN_FACTS_KEY } from "@/hooks/useLeagueChain";
import { useManagementState } from "@/hooks/useManagementState";
import { buildLeagueChainIndex, EMPTY_LEAGUE_CHAIN_INDEX, type LeagueChainFact } from "@/lib/leagueChain";
import type { SleeperLeague } from "@/lib/types";

const league = (league_id: string, previous_league_id: string | null, season: string) => ({ league_id, previous_league_id, season, name: `League ${league_id}` }) as unknown as SleeperLeague;
const fact = (leagueId: string, chainId: string, season: string, previousLeagueId: string | null): LeagueChainFact => ({ leagueId, chainId, season, previousLeagueId });

let fetchMock: ReturnType<typeof vi.fn>;
/** The route, answering from a table of facts (a league not in it comes back unresolved). */
function route(facts: Record<string, LeagueChainFact>) {
  fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
    const ids = (JSON.parse(init.body) as { leagueIds: string[] }).leagueIds;
    const found = new Map<string, LeagueChainFact>();
    for (const id of ids) {
      for (let f: LeagueChainFact | undefined = facts[id]; f; f = f.previousLeagueId ? facts[f.previousLeagueId] : undefined) found.set(f.leagueId, f);
    }
    return { ok: true, json: async () => ({ facts: [...found.values()], unresolved: ids.filter((id) => !facts[id]) }) };
  });
  vi.stubGlobal("fetch", fetchMock);
}

beforeEach(() => {
  localStorage.clear();
  db.tables = { league_management: [], commissioner_payments: [], league_bylaws: [], leaguesafe_links: [] };
  db.upserts = [];
  db.reads = 0;
  publishLeagueChainIndex(EMPTY_LEAGUE_CHAIN_INDEX);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("useLeagueChain", () => {
  it("asks about leagues this device hasn't met, keeps the answer, and settles", async () => {
    route({ 102: fact("102", "100", "2026", "101"), 101: fact("101", "100", "2025", "100"), 100: fact("100", "100", "2024", null) });
    const leagues = [league("102", "101", "2026")];
    const { result } = renderHook(() => useLeagueChain(leagues));
    expect(result.current.settled).toBe(false);
    // Last season is known at once from the league's own link.
    expect(result.current.currentOf.get("101")).toBe("102");
    await waitFor(() => expect(result.current.settled).toBe(true));
    expect(result.current.leagues.get("102")).toMatchObject({ chainId: "100", members: ["102", "101", "100"], complete: true });
    expect(Object.keys(JSON.parse(localStorage.getItem(LEAGUE_CHAIN_FACTS_KEY)!)).sort()).toEqual(["100", "101", "102"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("makes no request for leagues it already knows", async () => {
    localStorage.setItem(LEAGUE_CHAIN_FACTS_KEY, JSON.stringify({ 101: fact("101", "101", "2026", null) }));
    route({});
    const leagues = [league("101", null, "2026")];
    const { result } = renderHook(() => useLeagueChain(leagues));
    expect(result.current.settled).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("on a renewal asks about the new league only, and has the whole chain meanwhile", async () => {
    localStorage.setItem(LEAGUE_CHAIN_FACTS_KEY, JSON.stringify({ 101: fact("101", "100", "2026", "100"), 100: fact("100", "100", "2025", null) }));
    route({ 102: fact("102", "100", "2027", "101"), 101: fact("101", "100", "2026", "100"), 100: fact("100", "100", "2025", null) });
    const leagues = [league("102", "101", "2027")];
    const { result } = renderHook(() => useLeagueChain(leagues));
    expect(result.current.leagues.get("102")).toMatchObject({ members: ["102", "101", "100"], complete: true, chainId: "100" });
    await waitFor(() => expect(result.current.settled).toBe(true));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ leagueIds: ["102"] });
  });

  it("settles with what it has when the route fails, last season still found", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    const leagues = [league("102", "101", "2027")];
    const { result } = renderHook(() => useLeagueChain(leagues));
    await waitFor(() => expect(result.current.settled).toBe(true));
    expect(result.current.currentOf.get("101")).toBe("102");
    expect(result.current.leagues.get("102")?.complete).toBe(false);
  });

  it("publishes the index for other hooks", async () => {
    route({ 101: fact("101", "101", "2026", null) });
    const leagues = [league("101", null, "2026")];
    const { result } = renderHook(() => { useLeagueChain(leagues); return useLeagueChainIndex(); });
    await waitFor(() => expect(result.current.settled).toBe(true));
    expect(result.current.leagues.has("101")).toBe(true);
  });
});

describe("useManagementState across a renewal", () => {
  const user = { id: "u1" };
  const saved = () => {
    db.tables.league_management = [{ league_id: "101", paid_2026: true, paid_2027: true, commissioner: true, amount: "25", commitment_status: "staying" }];
    db.tables.commissioner_payments = [{ league_id: "101", owner_id: "o1", paid_2026: true }, { league_id: "101", owner_id: "o2", paid_2026: false }];
    db.tables.league_bylaws = [{ league_id: "101", content: "No tanking." }];
    db.tables.leaguesafe_links = [{ league_id: "101", season: 2027, url: "https://www.leaguesafe.com/league/1" }];
  };

  it("waits for the chain, then shows last season's rows under the renewed league", async () => {
    saved();
    const { result } = renderHook(() => useManagementState(user));
    await act(async () => { await Promise.resolve(); });
    expect(db.reads).toBe(0); // nothing is read (or shown under the wrong league) until the chain has settled

    act(() => publishLeagueChainIndex(buildLeagueChainIndex([league("102", "101", "2027")], {}, true)));
    await waitFor(() => expect(result.current.leagueMgmtData["102"]).toBeDefined());
    expect(result.current.leagueMgmtData["102"]).toMatchObject({ paid_2026: true, paid_2027: true, commissioner: true, amount: "25", commitment_status: "staying" });
    expect(result.current.leagueMgmtData["101"]).toBeUndefined();
    expect(Object.keys(result.current.commPaymentsData["102"])).toEqual(["o1", "o2"]);
    expect(result.current.leagueBylaws["102"]).toBe("No tanking.");
    expect(result.current.leagueSafeLinks["102"]).toEqual({ 2027: "https://www.leaguesafe.com/league/1" });
    expect(db.upserts).toEqual([]); // nothing is copied or moved
  });

  it("lets the row saved since the renewal win, field by field for LeagueSafe seasons", async () => {
    saved();
    db.tables.league_management.unshift({ league_id: "102", paid_2026: true, paid_2027: true, paid_2028: true, commissioner: true, amount: "30", commitment_status: "staying" });
    db.tables.leaguesafe_links.unshift({ league_id: "102", season: 2027, url: "" }, { league_id: "102", season: 2028, url: "https://www.leaguesafe.com/league/2" });
    publishLeagueChainIndex(buildLeagueChainIndex([league("102", "101", "2027")], {}, true));
    const { result } = renderHook(() => useManagementState(user));
    await waitFor(() => expect(result.current.leagueMgmtData["102"]).toBeDefined());
    expect(result.current.leagueMgmtData["102"]).toMatchObject({ amount: "30", paid_2028: true });
    // 2027 was cleared on the renewed league: it stays cleared; 2028 is the new link.
    expect(result.current.leagueSafeLinks["102"]).toEqual({ 2027: "", 2028: "https://www.leaguesafe.com/league/2" });
  });

  it("saves under the league as it is now", async () => {
    saved();
    publishLeagueChainIndex(buildLeagueChainIndex([league("102", "101", "2027")], {}, true));
    const { result } = renderHook(() => useManagementState(user));
    await waitFor(() => expect(result.current.leagueSafeLinks["102"]).toBeDefined());
    await act(async () => { await result.current.saveLeagueSafeLink("102", 2029, "https://www.leaguesafe.com/league/3"); });
    expect(db.upserts).toEqual([{ table: "leaguesafe_links", row: expect.objectContaining({ league_id: "102", season: 2029 }) }]);
    expect(result.current.leagueSafeLinks["102"][2029]).toBe("https://www.leaguesafe.com/league/3");
  });

  it("reads a league that hasn't renewed exactly as before", async () => {
    saved();
    publishLeagueChainIndex(buildLeagueChainIndex([league("101", null, "2026")], {}, true));
    const { result } = renderHook(() => useManagementState(user));
    await waitFor(() => expect(result.current.leagueMgmtData["101"]).toBeDefined());
    expect(result.current.leagueBylaws["101"]).toBe("No tanking.");
  });
});
