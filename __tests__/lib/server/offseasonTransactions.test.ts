// The offseason fill (2026-12-19): leg 1 of a league, read once, saved as the cron's own rows for what the account
// doesn't hold yet.

import { describe, it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fillOffseasonTransactions, OFFSEASON_LEG } from "@/lib/server/offseasonTransactions";
import { SLEEPER_BASE_URL as B } from "@/lib/constants";
import type { SleeperLeague, SleeperTransaction } from "@/lib/types";

const league = (id: string) => ({ league_id: id, name: `League ${id}` }) as unknown as SleeperLeague;
const tx = (id: string, over: Partial<SleeperTransaction> = {}): SleeperTransaction => ({
  transaction_id: id, type: "trade", status: "complete", leg: 1, week: 1, created: Date.UTC(2026, 0, 10), updated: 0,
  status_updated: Date.UTC(2026, 0, 12), roster_ids: [1, 2], adds: { p1: 1 }, drops: { p1: 2 }, draft_picks: [],
  waiver_budget: [], settings: null, metadata: null, consenter_ids: [1, 2], ...over,
});
const users = [{ user_id: "u1", display_name: "Ann" }, { user_id: "u2", display_name: "Bo" }];
const rosters = [{ roster_id: 1, owner_id: "u1" }, { roster_id: 2, owner_id: "u2" }];

/** Sleeper as a map of path → answer (undefined = the read fails). */
function sleeper(answers: Record<string, unknown>) {
  const calls: string[] = [];
  const paced = async <T,>(url: string): Promise<T | null> => {
    calls.push(url.slice(B.length));
    return (answers[url.slice(B.length)] ?? null) as T | null;
  };
  return { paced, calls };
}
const leagueAnswers = (id: string, txs: unknown) => ({
  [`/league/${id}/transactions/${OFFSEASON_LEG}`]: txs, [`/league/${id}/users`]: users, [`/league/${id}/rosters`]: rosters, [`/league/${id}/drafts`]: [],
});

/** The caller's session: remembers what was upserted, and answers as if only `fresh` ids were new. */
function session(opts: { fresh?: (id: string) => boolean; error?: string } = {}) {
  const upserts: Array<{ rows: Array<Record<string, unknown>>; options: unknown }> = [];
  const db = {
    from: vi.fn(() => ({
      upsert: (rows: Array<Record<string, unknown>>, options: unknown) => {
        upserts.push({ rows, options });
        return {
          select: async () => (opts.error
            ? { data: null, error: { message: opts.error } }
            : { data: rows.filter((r) => (opts.fresh ?? (() => true))(String(r.transaction_id))).map((r) => ({ transaction_id: r.transaction_id })), error: null }),
        };
      },
    })),
  } as unknown as SupabaseClient;
  return { db, upserts };
}
const later = Date.now() + 60_000;

describe("fillOffseasonTransactions", () => {
  it("reads a league's offseason leg and saves its completed moves as the account's rows", async () => {
    const { paced, calls } = sleeper(leagueAnswers("L1", [
      tx("t1"), tx("w1", { type: "waiver", status_updated: undefined, created: Date.UTC(2026, 1, 1) }),
      tx("f1", { status: "failed" }), tx("wf", { type: "waiver_failed" }),
    ]));
    const { db, upserts } = session();
    const report = await fillOffseasonTransactions({ db, userId: "me", leagues: [league("L1")], paced, stopStartingAt: later });
    expect(report).toEqual({ done: ["L1"], added: 2, pending: 0 });
    expect(calls.sort()).toEqual(["/league/L1/drafts", "/league/L1/rosters", "/league/L1/transactions/1", "/league/L1/users"]);
    expect(upserts).toHaveLength(1);
    // A row already held is left as it is.
    expect(upserts[0].options).toEqual({ onConflict: "user_id,transaction_id", ignoreDuplicates: true });
    const [trade, waiver] = upserts[0].rows;
    expect(trade).toMatchObject({ user_id: "me", transaction_id: "t1", league_id: "L1", created: Date.UTC(2026, 0, 10) });
    expect(trade.payload).toMatchObject({ leagueName: "League L1", leagueId: "L1", rosterOwnerMap: { 1: "Ann", 2: "Bo" }, type: "trade" });
    // Stamped with the day the move went through (its proposal when Sleeper gives no other), never today.
    expect(trade.updated_at).toBe(new Date(Date.UTC(2026, 0, 12)).toISOString());
    expect(waiver.updated_at).toBe(new Date(Date.UTC(2026, 1, 1)).toISOString());
  });

  it("counts only the rows that were new", async () => {
    const { paced } = sleeper(leagueAnswers("L1", [tx("old"), tx("new")]));
    const { db } = session({ fresh: (id) => id === "new" });
    expect(await fillOffseasonTransactions({ db, userId: "me", leagues: [league("L1")], paced, stopStartingAt: later }))
      .toEqual({ done: ["L1"], added: 1, pending: 0 });
  });

  it("is done with a league that had no offseason moves, with nothing written", async () => {
    const { paced } = sleeper(leagueAnswers("L1", []));
    const { db, upserts } = session();
    expect(await fillOffseasonTransactions({ db, userId: "me", leagues: [league("L1")], paced, stopStartingAt: later }))
      .toEqual({ done: ["L1"], added: 0, pending: 0 });
    expect(upserts).toHaveLength(0);
  });

  it("leaves a league pending when Sleeper fails, the save fails, or time is up; the others still finish", async () => {
    const { paced } = sleeper({ ...leagueAnswers("ok", [tx("t1")]), ...leagueAnswers("noLeg", undefined), ...leagueAnswers("noRosters", [tx("t2")]), "/league/noRosters/rosters": undefined });
    const { db } = session();
    const report = await fillOffseasonTransactions({ db, userId: "me", leagues: [league("noLeg"), league("ok"), league("noRosters")], paced, stopStartingAt: later });
    expect(report).toEqual({ done: ["ok"], added: 1, pending: 2 });

    const failing = session({ error: "permission denied" });
    expect(await fillOffseasonTransactions({ db: failing.db, userId: "me", leagues: [league("ok")], paced, stopStartingAt: later }))
      .toEqual({ done: [], added: 0, pending: 1 });

    const none = sleeper({});
    expect(await fillOffseasonTransactions({ db, userId: "me", leagues: [league("ok"), league("noLeg")], paced: none.paced, stopStartingAt: Date.now() - 1 }))
      .toEqual({ done: [], added: 0, pending: 2 });
    expect(none.calls).toEqual([]);
  });

  it("writes a busy league in chunks of 200", async () => {
    const { paced } = sleeper(leagueAnswers("L1", Array.from({ length: 450 }, (_, i) => tx(`t${i}`))));
    const { db, upserts } = session();
    const report = await fillOffseasonTransactions({ db, userId: "me", leagues: [league("L1")], paced, stopStartingAt: later });
    expect(report.added).toBe(450);
    expect(upserts.map((u) => u.rows.length)).toEqual([200, 200, 50]);
  });
});
