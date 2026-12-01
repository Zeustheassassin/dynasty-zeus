// Tests for the shared weekly odds Direction reads (Finder rework stage 20): each league's newest saved week for
// every team, read in pages (an unpaged read of league_simulation_history stops at 1,000 rows: the season's first
// weeks), and the choice between it and the user's own saved run.

import { describe, it, expect, vi, beforeEach } from "vitest";

interface Row { league_id: string; roster_id: number; season: string; week: number; playoff_odds: number; title_odds: number; avg_finish: number; computed_at: string }

// An in-memory league_simulation_history behind a chainable fake of the query builder. Filters and ranges are
// applied, and a page never holds more than 1,000 rows, as PostgREST's cap would have it.
const db = vi.hoisted(() => ({ rows: [] as Row[], reads: 0, fail: false }));

vi.mock("@/lib/supabaseclient", () => {
  const query = () => {
    const filters: Array<(r: Row) => boolean> = [];
    let range: [number, number] = [0, 999];
    const b = {
      select: () => b,
      in: (c: keyof Row, list: unknown[]) => { filters.push((r) => list.includes(r[c])); return b; },
      eq: (c: keyof Row, v: unknown) => { filters.push((r) => r[c] === v); return b; },
      gte: (c: keyof Row, v: number) => { filters.push((r) => Number(r[c]) >= v); return b; },
      order: () => b,
      range: (from: number, to: number) => { range = [from, Math.min(to, from + 999)]; return b; },
      then: (resolve: (v: { data: Row[] | null; error: { message: string } | null }) => unknown) => {
        db.reads++;
        if (db.fail) return Promise.resolve(resolve({ data: null, error: { message: "boom" } }));
        const hit = db.rows.filter((r) => filters.every((f) => f(r)))
          .sort((x, y) => x.league_id.localeCompare(y.league_id) || x.week - y.week || x.roster_id - y.roster_id);
        return Promise.resolve(resolve({ data: hit.slice(range[0], range[1] + 1), error: null }));
      },
    };
    return b;
  };
  return { supabase: { from: () => query() } };
});

import { clearSharedOddsCache, loadSharedOdds, sharedOddsFromRows } from "@/hooks/useLeagueDirections";
import { newestSim, type SimOdds } from "@/lib/helpers/direction/appDirections";

const row = (league: string, roster: number, week: number, title: number, at = "2026-12-01T09:00:00Z"): Row => ({
  league_id: league, roster_id: roster, season: "2026", week, playoff_odds: 50 + roster, title_odds: title, avg_finish: roster, computed_at: at,
});

beforeEach(() => { db.rows = []; db.reads = 0; db.fail = false; clearSharedOddsCache(); });

describe("sharedOddsFromRows", () => {
  it("keeps each league's newest week, every roster in it", () => {
    const out = sharedOddsFromRows([row("A", 1, 12, 10), row("A", 2, 12, 20), row("A", 1, 13, 30), row("A", 2, 13, 40), row("B", 1, 12, 5)]);
    expect(out.A.odds.get(1)).toEqual({ playoff: 51, title: 30 });
    expect(out.A.odds.get(2)).toEqual({ playoff: 52, title: 40 });
    expect(out.A.avgFinish!.get(2)).toBe(2);
    expect(out.A.at).toBe(Date.parse("2026-12-01T09:00:00Z"));
    // A league the cron hasn't reached this week keeps last week's.
    expect(out.B.odds.get(1)!.title).toBe(5);
  });
});

describe("loadSharedOdds", () => {
  it("reads past the 1,000-row cap", async () => {
    // 120 leagues × 12 rosters × 2 weeks = 2,880 rows.
    const ids: string[] = [];
    for (let l = 0; l < 120; l++) {
      const id = `L${String(l).padStart(3, "0")}`;
      ids.push(id);
      for (let r = 1; r <= 12; r++) { db.rows.push(row(id, r, 12, 1)); db.rows.push(row(id, r, 13, 2)); }
    }
    const out = await loadSharedOdds(ids, 2026, 13);
    expect(Object.keys(out)).toHaveLength(120);
    expect(out.L119.odds.size).toBe(12);
    expect(out.L119.odds.get(12)!.title).toBe(2);
    expect(db.reads).toBe(3);
  });
  it("asks only for this week and the one before, in this season", async () => {
    db.rows = [row("A", 1, 3, 99), row("A", 1, 12, 7), { ...row("A", 1, 13, 50), season: "2025" }];
    const out = await loadSharedOdds(["A"], 2026, 13);
    expect(out.A.odds.get(1)!.title).toBe(7);
  });
  it("keeps a read for a while and doesn't keep a failed one", async () => {
    db.rows = [row("A", 1, 13, 7)];
    await loadSharedOdds(["A"], 2026, 13);
    await loadSharedOdds(["A"], 2026, 13);
    expect(db.reads).toBe(1);
    clearSharedOddsCache();
    db.fail = true;
    await expect(loadSharedOdds(["A"], 2026, 13)).rejects.toThrow("boom");
    db.fail = false;
    expect((await loadSharedOdds(["A"], 2026, 13)).A.odds.get(1)!.title).toBe(7);
  });
  it("no leagues, no read", async () => {
    expect(await loadSharedOdds([], 2026, 13)).toEqual({});
    expect(db.reads).toBe(0);
  });
});

describe("newestSim", () => {
  const sim = (at: number, ids: number[]): SimOdds => ({ at, odds: new Map(ids.map((id) => [id, { playoff: 50, title: at }])) });
  it("takes the newer reading that covers every roster", () => {
    const saved = sim(100, [1, 2, 3]), shared = sim(200, [1, 2, 3]);
    expect(newestSim([1, 2, 3], saved, shared)).toBe(shared);
    expect(newestSim([1, 2, 3], sim(300, [1, 2, 3]), shared)!.at).toBe(300);
  });
  it("a reading missing a roster doesn't count, however new", () => {
    const saved = sim(100, [1, 2, 3]);
    expect(newestSim([1, 2, 3], saved, sim(900, [1, 2]))).toBe(saved);
    expect(newestSim([1, 2, 3], null, undefined, sim(900, [1]))).toBeNull();
  });
});
