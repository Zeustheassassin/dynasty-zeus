// The start / sit face-off's fill (follow-up F2): only finished weeks with saves and no settled row are read from
// Sleeper, nothing is read while migration 132 isn't applied, and a week read before the stat corrections is read again.
import { describe, it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fillFaceoffWeeks, finishedFaceoffWeeks, FACEOFF_SETTLE_MS, type FaceoffTableRow } from "@/lib/server/faceoffWeeks";
import { FACEOFF_VERSION } from "@/lib/projections/faceoff";
import type { SleeperLeague } from "@/lib/types";

const LEAGUE = {
  league_id: "L1", season: "2026", name: "Home League", roster_positions: ["QB", "RB", "BN", "BN"], scoring_settings: { pass_yd: 0.1, rush_yd: 0.1 },
  settings: { playoff_week_start: 15 },
} as unknown as SleeperLeague;
const STATE = { season: "2026", season_type: "regular", week: 3 };
const KICK = (week: number) => `2026-09-${String(6 + 7 * week).padStart(2, "0")}T17:00:00Z`;
const LAST_KICKOFF = Date.parse(KICK(2));

interface Have { league_id: string; week: number; version: number; settled: boolean }

/** A database with weeks 1 and 2 saved after the fact (a retro model save and Sleeper's backfill each). */
function fakeDb(opts: { have?: Have[]; tableError?: string } = {}) {
  const written: FaceoffTableRow[] = [];
  const reads: string[] = [];
  const tables: Record<string, unknown[]> = {
    lineup_faceoff_weeks: opts.have ?? [],
    nfl_games: [1, 2].map((week) => ({ game_id: `G${week}`, week, kickoff_at: KICK(week), home_team: "AAA", away_team: "BBB" })),
    projection_model_runs: [1, 2].map((week) => ({ id: `retro${week}`, week, kind: "retro", taken_at: "2026-11-30T17:50:00Z" })),
    projection_snapshots: [1, 2].map((week) => ({ id: `back${week}`, week, kind: "backfill", label: "backfill:sleeper", taken_at: "2026-11-29T19:40:00Z", sources: { sleeper: { rows: 3 } } })),
    projection_model_rows: [1, 2].flatMap((week) => [
      { run_id: `retro${week}`, sleeper_id: "q1", name: "QB One", position: "QB", team: "AAA", kickoff_at: KICK(week), stats: { pass_yd: 250 }, p_play: null },
      { run_id: `retro${week}`, sleeper_id: "q2", name: "QB Two", position: "QB", team: "BBB", kickoff_at: KICK(week), stats: { pass_yd: 200 }, p_play: null },
      { run_id: `retro${week}`, sleeper_id: "r1", name: "RB One", position: "RB", team: "AAA", kickoff_at: KICK(week), stats: { rush_yd: 80 }, p_play: null },
    ]),
    projection_snapshot_rows: [1, 2].flatMap((week) => [
      { snapshot_id: `back${week}`, source: "sleeper", sleeper_id: "q1", name: "QB One", position: "QB", team: "AAA", fpts: null, stats: { pass_yd: 210 } },
      { snapshot_id: `back${week}`, source: "sleeper", sleeper_id: "q2", name: "QB Two", position: "QB", team: "BBB", fpts: null, stats: { pass_yd: 230 } },
      { snapshot_id: `back${week}`, source: "sleeper", sleeper_id: "r1", name: "RB One", position: "RB", team: "AAA", fpts: null, stats: { rush_yd: 70 } },
    ]),
    nfl_weekly_actuals: ["q1", "q2", "r1"].map((id) => ({ sleeper_id: id, position: id.startsWith("q") ? "QB" : "RB", team: id === "q2" ? "BBB" : "AAA", stats: { off_snp: 50, pass_yd: 100 } })),
  };
  const db = {
    from: (table: string) => {
      const filters: Array<[string, unknown]> = [];
      const b: Record<string, unknown> = {};
      b.select = () => b;
      b.order = () => b;
      b.not = () => b;
      b.eq = (col: string, value: unknown) => { filters.push([col, value]); return b; };
      b.in = (col: string, values: unknown[]) => { filters.push([col, values]); return b; };
      b.range = (from: number) => {
        reads.push(table);
        if (table === "lineup_faceoff_weeks" && opts.tableError) return Promise.resolve({ data: null, error: { message: opts.tableError } });
        const rows = (tables[table] ?? []).filter((row) => filters.every(([col, want]) => {
          const got = (row as Record<string, unknown>)[col];
          return got === undefined || (Array.isArray(want) ? want.includes(got) : want === got);
        }));
        return Promise.resolve({ data: from === 0 ? rows : [], error: null });
      };
      b.upsert = (row: FaceoffTableRow) => { written.push(row); return Promise.resolve({ error: null }); };
      return b;
    },
  } as unknown as SupabaseClient;
  return { db, written, reads };
}

function fakeSleeper(opts: { matchups?: boolean } = {}) {
  const calls: string[] = [];
  const paced = vi.fn(async (url: string) => {
    calls.push(url.replace("https://api.sleeper.app/v1", ""));
    if (url.endsWith("/rosters")) return [{ roster_id: 1, owner_id: "someone" }, { roster_id: 2, owner_id: "me", co_owners: null, taxi: [] }];
    if (/matchups\/\d+$/.test(url)) {
      if (opts.matchups === false) return null;
      return [
        { roster_id: 1, starters: ["x"], players: ["x"], players_points: { x: 1 } },
        { roster_id: 2, starters: ["q2", "r1"], players: ["q1", "q2", "r1"], players_points: { q1: 24.5, q2: 12, r1: 9 } },
      ];
    }
    return null;
  });
  return { paced: paced as unknown as <T>(url: string) => Promise<T | null>, calls };
}

const input = (db: SupabaseClient, paced: <T>(url: string) => Promise<T | null>, now = LAST_KICKOFF + FACEOFF_SETTLE_MS + 1) => ({
  db, userId: "u1", sleeperUserId: "me", leagues: [LEAGUE], nflState: STATE, paced, stopStartingAt: Date.now() + 60_000, now,
});

describe("finishedFaceoffWeeks", () => {
  it("counts the weeks before Sleeper's week, through week 17, playoffs included", () => {
    expect(finishedFaceoffWeeks(2026, { season: "2026", season_type: "regular", week: 3 })).toBe(2);
    expect(finishedFaceoffWeeks(2026, { season: "2026", season_type: "regular", week: 18 })).toBe(17);
    expect(finishedFaceoffWeeks(2026, { season: "2026", season_type: "post", week: 1 })).toBe(17);
    expect(finishedFaceoffWeeks(2026, { season: "2026", season_type: "pre", week: 2 })).toBe(0);
    expect(finishedFaceoffWeeks(2025, { season: "2026", season_type: "regular", week: 3 })).toBe(17);
    expect(finishedFaceoffWeeks(2027, { season: "2026", season_type: "post", week: 1 })).toBe(0);
  });
});

describe("fillFaceoffWeeks", () => {
  it("reads nothing from Sleeper while the table isn't there", async () => {
    const { db } = fakeDb({ tableError: "relation does not exist" });
    const { paced, calls } = fakeSleeper();
    expect(await fillFaceoffWeeks(input(db, paced))).toEqual({ table: false, added: 0, pending: 0 });
    expect(calls).toEqual([]);
  });

  it("reads nothing when every finished week is saved and settled", async () => {
    const { db, written } = fakeDb({ have: [1, 2].map((week) => ({ league_id: "L1", week, version: FACEOFF_VERSION, settled: true })) });
    const { paced, calls } = fakeSleeper();
    expect(await fillFaceoffWeeks(input(db, paced))).toEqual({ table: true, added: 0, pending: 0 });
    expect(calls).toEqual([]);
    expect(written).toEqual([]);
  });

  it("faces off each missing week, newest first, with one rosters call a league", async () => {
    const { db, written } = fakeDb();
    const { paced, calls } = fakeSleeper();
    expect(await fillFaceoffWeeks(input(db, paced))).toEqual({ table: true, added: 2, pending: 0 });
    expect(calls).toEqual(["/league/L1/rosters", "/league/L1/matchups/2", "/league/L1/matchups/1"]);
    expect(written.map((r) => r.week)).toEqual([2, 1]);
    const row = written[0];
    expect(row).toMatchObject({ user_id: "u1", league_id: "L1", season: 2026, roster_id: 2, league_name: "Home League", kind: "retro", version: FACEOFF_VERSION, settled: true });
    // The model starts QB One (25.0 against 20.0), the consensus QB Two (23.0 against 21.0); both start the RB.
    expect(row.result.m).toEqual({ pts: 33.5, exp: 33, ids: ["q1", "r1"] });
    expect(row.result.c).toEqual({ pts: 21, exp: 30, ids: ["q2", "r1"] });
    expect(row.result.u).toEqual({ pts: 21, ids: ["q2", "r1"] });
    expect(row.result.d).toEqual([{ slot: "QB", m: { id: "q1", pts: 24.5, me: 25, ml: 25, mp: 1, ce: 21 }, c: { id: "q2", pts: 12, me: 20, ml: 20, mp: 1, ce: 23, u: true } }]);
  });

  it("saves a week read before the stat corrections as unsettled, and reads it once more later", async () => {
    const early = fakeDb();
    const first = fakeSleeper();
    // Six hours after week 2's game: week 2 is over but not settled; week 1 is.
    expect(await fillFaceoffWeeks(input(early.db, first.paced, LAST_KICKOFF + 6 * 3600_000))).toEqual({ table: true, added: 2, pending: 0 });
    expect(early.written.map((r) => [r.week, r.settled])).toEqual([[2, false], [1, true]]);

    const have = [{ league_id: "L1", week: 1, version: FACEOFF_VERSION, settled: true }, { league_id: "L1", week: 2, version: FACEOFF_VERSION, settled: false }];
    // Still inside the window: left alone.
    const soon = fakeSleeper();
    expect(await fillFaceoffWeeks(input(fakeDb({ have }).db, soon.paced, LAST_KICKOFF + 6 * 3600_000))).toEqual({ table: true, added: 0, pending: 0 });
    expect(soon.calls).toEqual([]);
    // Past it: week 2 only.
    const later = fakeDb({ have });
    const again = fakeSleeper();
    expect(await fillFaceoffWeeks(input(later.db, again.paced))).toEqual({ table: true, added: 1, pending: 0 });
    expect(again.calls).toEqual(["/league/L1/rosters", "/league/L1/matchups/2"]);
    expect(later.written.map((r) => [r.week, r.settled])).toEqual([[2, true]]);
  });

  it("rebuilds a row saved with an older layout", async () => {
    const { db, written } = fakeDb({ have: [{ league_id: "L1", week: 1, version: FACEOFF_VERSION - 1, settled: true }, { league_id: "L1", week: 2, version: FACEOFF_VERSION, settled: true }] });
    const { paced } = fakeSleeper();
    expect(await fillFaceoffWeeks(input(db, paced))).toEqual({ table: true, added: 1, pending: 0 });
    expect(written.map((r) => r.week)).toEqual([1]);
  });

  it("leaves a week whose game has only just kicked off", async () => {
    const { db, written } = fakeDb();
    const { paced } = fakeSleeper();
    expect(await fillFaceoffWeeks(input(db, paced, LAST_KICKOFF + 3600_000))).toEqual({ table: true, added: 1, pending: 0 });
    expect(written.map((r) => r.week)).toEqual([1]);
  });

  it("counts a league-week Sleeper didn't answer as pending, and one past the time budget too", async () => {
    const down = fakeSleeper({ matchups: false });
    expect(await fillFaceoffWeeks(input(fakeDb().db, down.paced))).toEqual({ table: true, added: 0, pending: 2 });
    const late = fakeSleeper();
    expect(await fillFaceoffWeeks({ ...input(fakeDb().db, late.paced), stopStartingAt: Date.now() - 1 })).toEqual({ table: true, added: 0, pending: 2 });
    expect(late.calls).toEqual([]);
  });

  it("writes nothing for a league the caller has no team in", async () => {
    const { db, written } = fakeDb();
    const { paced, calls } = fakeSleeper();
    expect(await fillFaceoffWeeks({ ...input(db, paced), sleeperUserId: "nobody" })).toEqual({ table: true, added: 0, pending: 0 });
    expect(written).toEqual([]);
    expect(calls).toEqual(["/league/L1/rosters"]);
  });
});
