// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";

// The league chain in the browser (site revamp R4): the chain hook, and the Management Hub's own
// loader reading rows saved under last season's league id on the renewed league.

type Rows = Record<string, unknown>[];
interface Tables { league_management: Rows; commissioner_payments: Rows; league_bylaws: Rows; leaguesafe_links: Rows; league_payments: Rows; league_money: Rows; league_season_money: Rows }
const db = vi.hoisted(() => ({
  tables: { league_management: [], commissioner_payments: [], league_bylaws: [], leaguesafe_links: [], league_payments: [], league_money: [], league_season_money: [] } as Tables,
  /** Tables the database doesn't have (an account before migration 128). */
  missing: new Set<string>(),
  failUpserts: false,
  upserts: [] as { table: string; row: unknown }[],
  reads: 0,
}));

vi.mock("@/lib/supabaseclient", () => ({
  supabase: {
    from: (table: keyof Tables) => ({
      select: () => ({
        eq: () => {
          db.reads++;
          const answer = Promise.resolve(db.missing.has(table)
            ? { data: null, error: { code: "PGRST205", message: `Could not find the table 'public.${table}' in the schema cache` } }
            : { data: db.tables[table] ?? [], error: null });
          // A plain read is awaited as it is; the paged read of league_payments goes on to order and range.
          const query = { order: () => query, range: () => answer, then: answer.then.bind(answer) };
          return query;
        },
      }),
      upsert: (row: unknown) => {
        if (db.failUpserts) return Promise.resolve({ error: { message: "offline" } });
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
  db.tables = { league_management: [], commissioner_payments: [], league_bylaws: [], leaguesafe_links: [], league_payments: [], league_money: [], league_season_money: [] };
  db.missing = new Set();
  db.failUpserts = false;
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
  /** The account before migration 128: no league_payments table, the paid years in the old columns. */
  const beforeMigration = () => { db.missing = new Set(["league_payments", "league_money", "league_season_money"]); };

  it("waits for the chain, then shows last season's rows under the renewed league", async () => {
    saved();
    beforeMigration();
    const { result } = renderHook(() => useManagementState(user));
    await act(async () => { await Promise.resolve(); });
    expect(db.reads).toBe(0); // nothing is read (or shown under the wrong league) until the chain has settled

    act(() => publishLeagueChainIndex(buildLeagueChainIndex([league("102", "101", "2027")], {}, true)));
    await waitFor(() => expect(result.current.leagueMgmtData["102"]).toBeDefined());
    expect(result.current.paymentsStatus).toBe("legacy");
    expect(result.current.leagueMgmtData["102"]).toMatchObject({ paid_2026: true, paid_2027: true, commissioner: true, amount: "25", commitment_status: "staying" });
    expect(result.current.leagueMgmtData["101"]).toBeUndefined();
    expect(Object.keys(result.current.paidBook["102"]).sort()).toEqual(["me", "o1", "o2"]);
    expect(result.current.paidBook["102"].o1).toEqual({ 2026: true });
    expect(result.current.leagueBylaws["102"]).toBe("No tanking.");
    expect(result.current.leagueSafeLinks["102"]).toEqual({ 2027: "https://www.leaguesafe.com/league/1" });
    expect(db.upserts).toEqual([]); // nothing is copied or moved
  });

  it("lets the row saved since the renewal win, field by field for LeagueSafe seasons", async () => {
    saved();
    beforeMigration();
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

// Site revamp R11: payments are rows of league_payments keyed by the league's chain id, the account's own under "me".
describe("useManagementState payments (league_payments)", () => {
  const user = { id: "u1" };
  // 102 is the 2027 season of the chain that began as league 100.
  const FACTS = {
    102: fact("102", "100", "2027", "101"), 101: fact("101", "100", "2026", "100"), 100: fact("100", "100", "2025", null),
  };
  const renewed = () => publishLeagueChainIndex(buildLeagueChainIndex([league("102", "101", "2027")], FACTS, true));
  const ready = async () => {
    renewed();
    const view = renderHook(() => useManagementState(user, "sleeper-me"));
    await waitFor(() => expect(view.result.current.paymentsStatus).toBe("ready"));
    return view;
  };

  it("reads payments by chain id under the league as it is now, and no longer reads the old columns", async () => {
    // The old columns say 2028 is paid; the table, which now holds the truth, says it isn't.
    db.tables.league_management = [{ league_id: "101", paid_2026: true, paid_2028: true, commissioner: true, picks_traded: true, amount: "25" }];
    db.tables.commissioner_payments = [{ league_id: "101", owner_id: "o9", paid_2026: true }];
    db.tables.league_payments = [
      { chain_id: "100", season: 2026, owner_id: "me", paid: true },
      { chain_id: "100", season: 2027, owner_id: "me", paid: true },
      { chain_id: "100", season: 2026, owner_id: "o1", paid: true },
    ];
    db.tables.league_money = [{ chain_id: "100", payout_rules: [{ id: "a", kind: "place", place: 1, amount: 150 }, { id: "bad" }], payout_notes: "Paid in January." }];
    db.tables.league_season_money = [{ chain_id: "100", season: 2026, winnings: "60.00", payouts: { a: { to: "o1", sent: true } } }];
    const { result } = await ready();
    expect(result.current.paidBook).toEqual({ 102: { me: { 2026: true, 2027: true }, o1: { 2026: true } } });
    // The Trade Finder and the badges still read the account's own seasons as paid_<year> keys on the league's row.
    expect(result.current.leagueMgmtData["102"]).toMatchObject({ paid_2026: true, paid_2027: true, commissioner: true, picks_traded: true, amount: "25" });
    expect(result.current.leagueMgmtData["102"].paid_2028).toBeUndefined();
    expect(result.current.payoutRules["102"]).toEqual({ rules: [{ id: "a", kind: "place", place: 1, amount: 150 }], notes: "Paid in January." });
    expect(result.current.seasonMoney["102"]).toEqual({ 2026: { winnings: 60, payouts: { a: { to: "o1", sent: true } } } });
  });

  it("saves a payment under the chain id, the account's own Sleeper id as \"me\"", async () => {
    db.tables.league_management = [{ league_id: "102", commissioner: true, amount: "25" }];
    const { result } = await ready();
    let ok = false;
    await act(async () => { ok = await result.current.setPaid("102", ["sleeper-me", "o1", "o2"], 2027, true); });
    expect(ok).toBe(true);
    expect(db.upserts).toHaveLength(1);
    expect(db.upserts[0].table).toBe("league_payments");
    expect(db.upserts[0].row).toEqual([
      expect.objectContaining({ user_id: "u1", chain_id: "100", season: 2027, owner_id: "me", paid: true }),
      expect.objectContaining({ chain_id: "100", season: 2027, owner_id: "o1", paid: true }),
      expect.objectContaining({ chain_id: "100", season: 2027, owner_id: "o2", paid: true }),
    ]);
    expect(result.current.paidBook["102"]).toEqual({ me: { 2027: true }, o1: { 2027: true }, o2: { 2027: true } });
    expect(result.current.leagueMgmtData["102"].paid_2027).toBe(true);
    // Unticking keeps the row, as not paid.
    await act(async () => { await result.current.setPaid("102", ["o1"], 2027, false); });
    expect(db.upserts[1].row).toEqual([expect.objectContaining({ owner_id: "o1", paid: false })]);
    expect(result.current.paidBook["102"].o1).toEqual({ 2027: false });
  });

  it("builds two saves made in the same moment on each other", async () => {
    const { result } = await ready();
    await act(async () => {
      await Promise.all([result.current.setPaid("102", ["me"], 2026, true), result.current.setPaid("102", ["me"], 2027, true)]);
    });
    expect(result.current.paidBook["102"].me).toEqual({ 2026: true, 2027: true });
  });

  it("puts a payment back when the save fails", async () => {
    db.tables.league_payments = [{ chain_id: "100", season: 2026, owner_id: "me", paid: true }];
    const { result } = await ready();
    db.failUpserts = true;
    let ok = true;
    await act(async () => { ok = await result.current.setPaid("102", ["me", "o1"], 2026, false); });
    expect(ok).toBe(false);
    expect(result.current.paidBook["102"].me).toEqual({ 2026: true });
    expect(result.current.paidBook["102"].o1).toEqual({});
  });

  it("saves nothing while the old columns are being read, or before the league's chain is known", async () => {
    db.missing = new Set(["league_payments", "league_money", "league_season_money"]);
    renewed();
    const legacy = renderHook(() => useManagementState(user, "sleeper-me"));
    await waitFor(() => expect(legacy.result.current.paymentsStatus).toBe("legacy"));
    let ok = true;
    await act(async () => { ok = await legacy.result.current.setPaid("102", ["me"], 2027, true); });
    expect(ok).toBe(false);
    await act(async () => { ok = await legacy.result.current.saveWinnings("102", 2026, 60); });
    expect(ok).toBe(false);
    expect(db.upserts).toEqual([]);
    legacy.unmount();

    // The table is there, but the league's earlier seasons haven't been confirmed: its chain id isn't known.
    db.missing = new Set();
    publishLeagueChainIndex(buildLeagueChainIndex([league("202", "201", "2027")], {}, true));
    const unknown = renderHook(() => useManagementState(user, "sleeper-me"));
    await waitFor(() => expect(unknown.result.current.paymentsStatus).toBe("ready"));
    await act(async () => { ok = await unknown.result.current.setPaid("202", ["me"], 2027, true); });
    expect(ok).toBe(false);
    expect(db.upserts).toEqual([]);
  });

  it("saves a league's switches without touching the old paid columns", async () => {
    db.tables.league_management = [{ league_id: "102", commissioner: false, year_in_advance: false, picks_traded: true, offseason_budget: false, amount: "25", commitment_status: "", paid_2026: true }];
    const { result } = await ready();
    await act(async () => { await result.current.saveLeagueSettings("102", { year_in_advance: true }); });
    expect(db.upserts).toHaveLength(1);
    expect(db.upserts[0].table).toBe("league_management");
    expect(db.upserts[0].row).toMatchObject({ league_id: "102", year_in_advance: true, picks_traded: true, amount: "25" });
    expect(Object.keys(db.upserts[0].row as Record<string, unknown>).some((k) => k.startsWith("paid_"))).toBe(false);
    expect(result.current.leagueMgmtData["102"].year_in_advance).toBe(true);
    // A league never saved starts from the defaults: trading a 1st or 2nd is taken to mean paying that season.
    await act(async () => { await result.current.saveLeagueSettings("555", { amount: "20" }); });
    expect(db.upserts[1].row).toMatchObject({ league_id: "555", amount: "20", picks_traded: true, commissioner: false });
  });

  it("saves payout rules, winnings and a payout mark under the chain id, one column at a time", async () => {
    const { result } = await ready();
    await act(async () => { await result.current.savePayoutRules("102", { rules: [{ id: "a", kind: "place", place: 1, amount: 150 }], notes: "Split ties." }); });
    expect(db.upserts[0]).toEqual({ table: "league_money", row: expect.objectContaining({ chain_id: "100", payout_rules: [{ id: "a", kind: "place", place: 1, amount: 150 }], payout_notes: "Split ties." }) });
    await act(async () => { await result.current.saveWinnings("102", 2026, 60); });
    expect(db.upserts[1].row).toMatchObject({ chain_id: "100", season: 2026, winnings: 60 });
    expect("payouts" in (db.upserts[1].row as Record<string, unknown>)).toBe(false); // the payouts column is left as saved
    await act(async () => { await result.current.savePayoutMark("102", 2026, "a", { to: "o1", sent: true }); });
    expect(db.upserts[2].row).toMatchObject({ chain_id: "100", season: 2026, payouts: { a: { to: "o1", sent: true } } });
    expect("winnings" in (db.upserts[2].row as Record<string, unknown>)).toBe(false);
    expect(result.current.seasonMoney["102"][2026]).toEqual({ winnings: 60, payouts: { a: { to: "o1", sent: true } } });
    // Clearing the winnings keeps the payout marks.
    await act(async () => { await result.current.saveWinnings("102", 2026, null); });
    expect(result.current.seasonMoney["102"][2026]).toEqual({ winnings: null, payouts: { a: { to: "o1", sent: true } } });
  });

  it("shows nothing of one account to the next", async () => {
    db.tables.league_payments = [{ chain_id: "100", season: 2026, owner_id: "me", paid: true }];
    renewed();
    const { result, rerender } = renderHook(({ u }: { u: { id: string } | null }) => useManagementState(u, "sleeper-me"), { initialProps: { u: user as { id: string } | null } });
    await waitFor(() => expect(result.current.paidBook["102"]).toBeDefined());
    rerender({ u: null });
    expect(result.current.paidBook).toEqual({});
    expect(result.current.leagueMgmtData).toEqual({});
    expect(result.current.paymentsStatus).toBe("loading");
  });
});
