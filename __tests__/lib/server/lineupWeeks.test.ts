// Lineups set, week by week (Grades v2, site revamp R7): only finished weeks with no row are read from Sleeper,
// nothing is read while migration 126 isn't applied, and a week with no stats is left for later.
import { describe, it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fillLineupWeeks, type LineupWeekRow } from "@/lib/server/lineupWeeks";
import type { SleeperLeague } from "@/lib/types";

const LEAGUE = { league_id: "L1", season: "2026", roster_positions: ["QB", "RB", "BN", "BN"], settings: { playoff_week_start: 15 } } as unknown as SleeperLeague;
const STATE = { season: "2026", season_type: "regular", week: 4 };

function fakeDb(opts: { have?: Array<{ league_id: string; week: number }>; readError?: string } = {}) {
  const written: LineupWeekRow[] = [];
  const db = {
    from: () => {
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "order"]) b[m] = () => b;
      b.range = () => Promise.resolve(opts.readError ? { data: null, error: { message: opts.readError } } : { data: opts.have ?? [], error: null });
      b.upsert = (rows: LineupWeekRow[]) => { written.push(...rows); return Promise.resolve({ error: null }); };
      return b;
    },
  } as unknown as SupabaseClient;
  return { db, written };
}

function fakeSleeper(stats: Record<number, Record<string, { gp: number; off_snp?: number }> | null>) {
  const calls: string[] = [];
  const paced = vi.fn(async (url: string) => {
    calls.push(url);
    if (url.endsWith("/players/nfl")) return { q1: { position: "QB" }, q2: { position: "QB" }, r1: { position: "RB" }, r2: { position: "RB" } };
    if (url.endsWith("/rosters")) return [{ roster_id: 1, owner_id: "o1", taxi: [] }, { roster_id: 2, owner_id: "o2", taxi: ["r2"] }];
    const matchups = url.match(/matchups\/(\d+)$/);
    if (matchups) return [
      { roster_id: 1, starters: ["q1", "r1"], players: ["q1", "r1", "q2"] },
      { roster_id: 2, starters: ["q2", "0"], players: ["q2", "r2"] },
    ];
    const week = url.match(/stats\/nfl\/regular\/2026\/(\d+)$/);
    if (week) return stats[Number(week[1])] ?? null;
    return null;
  });
  return { paced: paced as unknown as <T>(url: string) => Promise<T | null>, calls };
}

const input = (db: SupabaseClient, paced: <T>(url: string) => Promise<T | null>) => ({
  db, userId: "u1", leagues: [LEAGUE], nflState: STATE, paced, stopStartingAt: Date.now() + 60_000,
  chainIds: async (ids: string[]) => new Map(ids.map((id) => [id, `chain-${id}`])),
});

describe("fillLineupWeeks", () => {
  it("reads nothing from Sleeper while the table isn't there", async () => {
    const { db } = fakeDb({ readError: "relation does not exist" });
    const { paced, calls } = fakeSleeper({});
    expect(await fillLineupWeeks(input(db, paced))).toEqual({ table: false, added: 0, pending: 0 });
    expect(calls).toEqual([]);
  });

  it("reads nothing when every finished week is already saved", async () => {
    const { db } = fakeDb({ have: [1, 2, 3].map((week) => ({ league_id: "L1", week })) });
    const { paced, calls } = fakeSleeper({});
    expect(await fillLineupWeeks(input(db, paced))).toEqual({ table: true, added: 0, pending: 0 });
    expect(calls).toEqual([]);
  });

  it("fills the missing weeks, with the chain id, and leaves a week with no stats for later", async () => {
    const { db, written } = fakeDb({ have: [{ league_id: "L1", week: 1 }] });
    const played = { q1: { gp: 1, off_snp: 60 }, q2: { gp: 1, off_snp: 60 }, r2: { gp: 1, off_snp: 30 } };
    const { paced, calls } = fakeSleeper({ 2: played, 3: null });
    const report = await fillLineupWeeks(input(db, paced));
    expect(report).toEqual({ table: true, added: 1, pending: 1 });
    expect(written).toHaveLength(1);
    expect(written[0]).toMatchObject({ user_id: "u1", league_id: "L1", chain_id: "chain-L1", season: "2026", week: 2 });
    // Roster 1 started an RB who didn't play with no RB on the bench: dead, not fixable. Roster 2 left RB empty and
    // its only RB is on the taxi squad: dead, not fixable either.
    expect(written[0].marks).toEqual([
      { r: 1, o: "o1", s: 2, d: 1, u: 0 },
      { r: 2, o: "o2", s: 2, d: 1, u: 0 },
    ]);
    // Week 1 was saved already: never asked for. The directory and the rosters are read once.
    expect(calls.some((u) => u.endsWith("/matchups/1"))).toBe(false);
    expect(calls.filter((u) => u.endsWith("/players/nfl"))).toHaveLength(1);
    expect(calls.filter((u) => u.endsWith("/rosters"))).toHaveLength(1);
  });

  it("waits for a league's chain id", async () => {
    const { db, written } = fakeDb();
    const { paced, calls } = fakeSleeper({});
    const report = await fillLineupWeeks({ ...input(db, paced), chainIds: async () => new Map() });
    expect(report).toEqual({ table: true, added: 0, pending: 3 });
    expect(written).toEqual([]);
    expect(calls).toEqual([]);
  });
});
