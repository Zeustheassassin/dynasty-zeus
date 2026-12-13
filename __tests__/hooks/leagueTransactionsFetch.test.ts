import { describe, it, expect, vi, beforeEach } from "vitest";

// The Alerts Hub read the newest 200 league_transactions_cache rows of every type, and
// in-season waiver / free-agent moves are ~90% of them: 200 rows reached back ~3-4 days and
// every older trade fell off the Trades tab. Trades are now their own window.

type Row = { user_id: string; created: number; payload: { transaction_id: string; type: string; [k: string]: unknown } };

// In-memory league_transactions_cache behind a chainable fake of the supabase-js query builder.
// Filters are actually applied, so the tests check which rows come back, not which calls were made.
const db = vi.hoisted(() => ({
  rows: [] as Row[],
  error: null as null | { on: "trade" | "other"; message: string },
  reads: 0,
}));

vi.mock("@/lib/supabaseclient", () => {
  const col = (r: Row, c: string): unknown =>
    c === "payload->>type" ? r.payload.type : (r as unknown as Record<string, unknown>)[c];
  const query = () => {
    const filters: Array<(r: Row) => boolean> = [];
    let wantsTrades = false;
    let limit = Infinity;
    let offset = 0;
    const b = {
      select: () => b,
      eq: (c: string, v: unknown) => {
        if (c === "payload->>type") wantsTrades = true;
        filters.push((r) => col(r, c) === v);
        return b;
      },
      neq: (c: string, v: unknown) => { filters.push((r) => col(r, c) !== v); return b; },
      gte: (c: string, v: number) => { filters.push((r) => Number(col(r, c)) >= v); return b; },
      order: () => b,
      limit: (n: number) => { limit = n; return b; },
      range: (from: number, to: number) => { offset = from; limit = to - from + 1; return b; },
      then: (resolve: (v: unknown) => void) => {
        db.reads += 1;
        const failing = db.error && (db.error.on === "trade") === wantsTrades;
        if (failing) return resolve({ data: null, error: { message: db.error!.message } });
        const data = db.rows
          .filter((r) => filters.every((f) => f(r)))
          .sort((a, z) => z.created - a.created)
          .slice(offset, offset + limit)
          .map((r) => ({ payload: r.payload, created: r.created }));
        resolve({ data, error: null });
      },
    };
    return b;
  };
  return { supabase: { from: () => query() } };
});

import { fetchCachedLeagueTransactions, fetchCachedUserTrades, fetchKeptTrades, resetKeptTradesCache } from "@/hooks/leagueTransactionsFetch";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;

function tx(id: string, type: string, daysAgo: number, user = "me"): Row {
  return { user_id: user, created: NOW - daysAgo * DAY, payload: { transaction_id: id, type } };
}

beforeEach(() => {
  db.rows = [];
  db.error = null;
  db.reads = 0;
  resetKeptTradesCache();
});

describe("fetchCachedLeagueTransactions", () => {
  it("keeps every recent trade when hundreds of newer waiver moves would have crowded them out", async () => {
    db.rows = [
      ...Array.from({ length: 10 }, (_, i) => tx(`t${i}`, "trade", 20 + i * 0.1)),
      ...Array.from({ length: 500 }, (_, i) => tx(`w${i}`, i % 2 ? "waiver" : "free_agent", i * 0.01)),
    ];

    const txs = await fetchCachedLeagueTransactions("me", NOW);

    expect(txs.filter((t) => t.type === "trade")).toHaveLength(10);
    expect(txs.filter((t) => t.type !== "trade")).toHaveLength(200);
    // newest first across both windows
    const createds = txs.map((t) => db.rows.find((r) => r.payload.transaction_id === t.transaction_id)!.created);
    expect(createds).toEqual([...createds].sort((a, b) => b - a));
  });

  it("shows trades from the last 30 days only, at most the newest 100", async () => {
    db.rows = [
      ...Array.from({ length: 150 }, (_, i) => tx(`t${i}`, "trade", i * 0.15)), // 0 .. 22.35 days
      tx("old-trade", "trade", 31),
    ];

    const trades = await fetchCachedLeagueTransactions("me", NOW);

    expect(trades).toHaveLength(100);
    expect(trades[0].transaction_id).toBe("t0");
    expect(trades[99].transaction_id).toBe("t99");
    expect(trades.some((t) => t.transaction_id === "old-trade")).toBe(false);
  });

  it("reads only the signed-in user's rows", async () => {
    db.rows = [tx("mine", "trade", 1), tx("theirs", "trade", 1, "someone-else")];

    const txs = await fetchCachedLeagueTransactions("me", NOW);

    expect(txs.map((t) => t.transaction_id)).toEqual(["mine"]);
  });

  it.each(["trade", "other"] as const)("throws rather than returning half a feed when the %s read fails", async (on) => {
    db.rows = [tx("t", "trade", 1), tx("w", "waiver", 1)];
    db.error = { on, message: "boom" };

    await expect(fetchCachedLeagueTransactions("me", NOW)).rejects.toThrow("boom");
  });
});

// Competitor sweep W5: every kept trade, every team's, read once and shared by the player card and the History tab.
describe("fetchKeptTrades", () => {
  const kept = (id: string, daysAgo: number, extra: Record<string, unknown> = {}, user = "me"): Row => ({
    user_id: user, created: NOW - daysAgo * DAY, payload: { transaction_id: id, type: "trade", status: "complete", ...extra },
  });

  it("reads every completed trade past PostgREST's 1,000-row page, newest first", async () => {
    db.rows = Array.from({ length: 1205 }, (_, i) => kept(`t${i}`, i));
    db.rows.push(kept("failed", 0.5, { status: "failed" }), kept("w", 0.2, { type: "waiver" }), kept("theirs", 0.1, {}, "someone"));
    const got = await fetchKeptTrades("me", NOW);
    expect(got).toHaveLength(1205);
    expect(got[0].transaction_id).toBe("t0");
    expect(got.at(-1)?.transaction_id).toBe("t1204");
  });

  it("is read once per half hour and shared", async () => {
    db.rows = [kept("a", 1)];
    await fetchKeptTrades("me", NOW);
    await fetchKeptTrades("me", NOW + 10 * 60 * 1000);
    expect(db.reads).toBe(1);
    await fetchKeptTrades("me", NOW + 31 * 60 * 1000);
    expect(db.reads).toBe(2);
  });

  it("throws on a failed read and reads again next time", async () => {
    db.rows = [kept("a", 1)];
    db.error = { on: "trade", message: "boom" };
    await expect(fetchKeptTrades("me", NOW)).rejects.toThrow("boom");
    db.error = null;
    await expect(fetchKeptTrades("me", NOW)).resolves.toHaveLength(1);
  });
});

describe("fetchCachedUserTrades", () => {
  it("finds the user's own trades by his name in the kept owner map (it holds names, not user ids)", async () => {
    const map = { 1: "ZeustheAssassin", 2: "Rival", 3: "Other" };
    db.rows = [
      { user_id: "me", created: NOW - DAY, payload: { transaction_id: "his", type: "trade", status: "complete", roster_ids: [1, 2], rosterOwnerMap: map, leagueId: "L" } },
      { user_id: "me", created: NOW - 2 * DAY, payload: { transaction_id: "theirs", type: "trade", status: "complete", roster_ids: [2, 3], rosterOwnerMap: map, leagueId: "L" } },
    ];
    const got = await fetchCachedUserTrades("me", { userId: "865", names: ["ZeustheAssassin"] });
    expect(got.map((t) => t.transaction_id)).toEqual(["his"]);
  });
});
