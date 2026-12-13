// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PORTAL_FRESH_MS, PORTAL_REFRESH_MS, loadPortalSeason } from "@/lib/cfd/portal";
import type { CfdGet } from "@/lib/cfd/client";

const NOW = Date.parse("2026-12-12T12:00:00Z");

interface Stored { season: number; player_key: string; first_name: string; last_name: string; position: string; origin: string | null; destination: string | null; transfer_date: string | null; eligibility: string | null; fetched_at: string }
const stored = (player_key: string, fetched_at: string): Stored =>
  ({ season: 2027, player_key, first_name: "A", last_name: player_key, position: "WR", origin: "Texas", destination: null, transfer_date: null, eligibility: "Immediate", fetched_at });

/** A fake client: the fetch log answers `loggedAt`; cfd_transfer_portal reads honour the fetched_at floor; writes are recorded. */
function fakeSupabase(table: Stored[], loggedAt: string | null, opts: { missing?: boolean } = {}) {
  const writes: { table: string; rows: unknown }[] = [];
  const missing = { message: "Could not find the table 'public.cfd_transfer_portal' in the schema cache" };
  const client = {
    from: (name: string) => ({
      select: () => {
        if (name === "cfd_fetch_log") return { eq: () => ({ maybeSingle: async () => ({ data: loggedAt ? { fetched_at: loggedAt } : null, error: null }) }) };
        return {
          limit: async () => ({ data: opts.missing ? null : [], error: opts.missing ? missing : null }),
          eq: () => ({
            gte: (_col: string, since: string) => ({
              order: () => ({
                range: async (from: number, to: number) => ({
                  data: table.filter((r) => r.fetched_at >= since).slice(from, to + 1).map(({ fetched_at: _f, ...r }) => r), error: null,
                }),
              }),
            }),
          }),
        };
      },
      upsert: async (rows: unknown) => { writes.push({ table: name, rows }); return { error: null }; },
    }),
  };
  return { supabase: client as unknown as SupabaseClient, writes };
}

const cfdReturning = (body: unknown) => vi.fn(async () => ({ body, remaining: 812 })) as unknown as CfdGet & ReturnType<typeof vi.fn>;
const entry = (firstName: string, lastName: string, position = "WR") =>
  ({ season: 2027, firstName, lastName, position, origin: "Texas", destination: null, transferDate: "2026-12-08T17:00:00.000Z", eligibility: "Immediate" });

describe("loadPortalSeason", () => {
  it("fetches a season never read, keeps the skill rows, and logs the fetch", async () => {
    const { supabase, writes } = fakeSupabase([], null);
    const get = cfdReturning([entry("A", "One"), entry("B", "Two", "QB"), entry("C", "Tackle", "OT")]);
    const r = await loadPortalSeason(supabase, get, 2027, { now: NOW });
    expect(get).toHaveBeenCalledWith("/player/portal", { year: 2027 });
    expect(r).toMatchObject({ season: 2027, fetched: true, remaining: 812, fetchedAt: new Date(NOW).toISOString() });
    expect(r.rows.map((x) => x.key)).toEqual(["aone|texas|wr", "btwo|texas|qb"]);
    expect(writes.map((w) => w.table)).toEqual(["cfd_transfer_portal", "cfd_fetch_log"]);
    expect((writes[0].rows as Record<string, unknown>[])[0]).toMatchObject({ season: 2027, player_key: "aone|texas|wr", fetched_at: new Date(NOW).toISOString() });
    expect((writes[0].rows as Record<string, unknown>[])[0]).not.toHaveProperty("key");
    expect(writes[1].rows).toMatchObject({ key: "portal:2027", rows: 2, calls_remaining: 812 });
  });

  it("serves the cache inside half a day, and inside an hour even when a fresh read is asked for", async () => {
    const at = new Date(NOW - PORTAL_FRESH_MS / 2).toISOString();
    const { supabase, writes } = fakeSupabase([stored("kept", at)], at);
    const get = cfdReturning([]);
    for (const fresh of [false, true]) {
      const r = await loadPortalSeason(supabase, get, 2027, { now: NOW, fresh });
      expect(r).toMatchObject({ fetched: false, fetchedAt: at, remaining: null });
      expect(r.rows.map((x) => x.key)).toEqual(["kept"]);
    }
    expect(get).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });

  it("reads again after an hour when asked, after half a day on its own", async () => {
    const twoHours = new Date(NOW - 2 * PORTAL_FRESH_MS).toISOString();
    const a = fakeSupabase([stored("kept", twoHours)], twoHours);
    const get = cfdReturning([entry("A", "One")]);
    expect((await loadPortalSeason(a.supabase, get, 2027, { now: NOW })).fetched).toBe(false);
    expect((await loadPortalSeason(a.supabase, get, 2027, { now: NOW, fresh: true })).fetched).toBe(true);
    const old = new Date(NOW - PORTAL_REFRESH_MS - 1).toISOString();
    const b = fakeSupabase([stored("kept", old)], old);
    expect((await loadPortalSeason(b.supabase, get, 2027, { now: NOW })).fetched).toBe(true);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("a row the list dropped is no longer served: only rows of the last full read are", async () => {
    const last = new Date(NOW - 3_600_000 / 4).toISOString();
    const before = new Date(NOW - 86_400_000).toISOString();
    const { supabase } = fakeSupabase([stored("dropped", before), stored("still", last)], last);
    const r = await loadPortalSeason(supabase, cfdReturning([]), 2027, { now: NOW });
    expect(r.rows.map((x) => x.key)).toEqual(["still"]);
  });

  it("an empty answer for a season that had rows keeps what is stored", async () => {
    const old = new Date(NOW - PORTAL_REFRESH_MS - 1).toISOString();
    const { supabase, writes } = fakeSupabase([stored("kept", old)], old);
    const r = await loadPortalSeason(supabase, cfdReturning([]), 2027, { now: NOW });
    expect(r).toMatchObject({ fetched: false, fetchedAt: old, remaining: 812 });
    expect(r.rows.map((x) => x.key)).toEqual(["kept"]);
    expect(writes).toEqual([]);
  });

  it("without a CFD key the cache is served as it is", async () => {
    const old = new Date(NOW - 5 * PORTAL_REFRESH_MS).toISOString();
    const { supabase } = fakeSupabase([stored("kept", old)], old);
    const r = await loadPortalSeason(supabase, null, 2027, { now: NOW });
    expect(r).toMatchObject({ fetched: false, fetchedAt: old });
    expect(r.rows).toHaveLength(1);
  });

  it("doesn't spend a CFD call when the table isn't there (migration 140)", async () => {
    const { supabase } = fakeSupabase([], null, { missing: true });
    const get = cfdReturning([entry("A", "One")]);
    await expect(loadPortalSeason(supabase, get, 2027, { now: NOW })).rejects.toThrow(/cfd_transfer_portal/);
    expect(get).not.toHaveBeenCalled();
  });
});
