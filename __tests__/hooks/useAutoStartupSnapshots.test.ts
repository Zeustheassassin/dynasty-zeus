// @vitest-environment jsdom
// Startup draft plan S8 (2026-12-10): every startup the user is in is saved on its own. Its board once, the first time
// the app's draft watch sees it under way or finished (so the report and the grade a season on read the numbers the
// draft was made on), and its picks again when it finishes. One startup at a time; the board is built only while one
// is owed.
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { renderHook, cleanup, act } from "@testing-library/react";
import type { UseStartupPoolInput } from "@/hooks/useStartupPool";
import { NO_DRAFT_NIGHT, type DraftNightState } from "@/hooks/useDraftNight";
import type { ListedDraft } from "@/lib/helpers/myDrafts";
import type { StartupSnapshotData } from "@/lib/helpers/startupSnapshot";
import type { LeagueOverviewEntry, SleeperDraftPick, SleeperLeague } from "@/lib/types";

type Row = { draft_id: string; status: string; snapshot: StartupSnapshotData; [k: string]: unknown };
const db = vi.hoisted(() => ({
  rows: [] as Row[], inserts: [] as Row[], updates: [] as Record<string, unknown>[],
  listError: null as { message: string; code?: string } | null, insertError: null as { message: string; code?: string } | null, lists: 0,
}));
vi.mock("@/lib/supabaseclient", () => ({
  supabase: {
    from: () => {
      const q: Record<string, unknown> & { filters: Record<string, unknown>; patch: Record<string, unknown> | null } = { filters: {}, patch: null };
      q.select = () => q;
      q.eq = (k: string, v: unknown) => { q.filters[k] = v; return q; };
      q.insert = (obj: Row) => {
        db.inserts.push(obj);
        if (!db.insertError) db.rows.push(JSON.parse(JSON.stringify(obj)));
        return Promise.resolve({ error: db.insertError });
      };
      q.update = (obj: Record<string, unknown>) => { q.patch = obj; return q; };
      q.maybeSingle = () => Promise.resolve({ data: db.rows.find((r) => r.draft_id === q.filters.draft_id) ?? null, error: null });
      q.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => {
        if (q.patch) {
          db.updates.push({ ...q.patch, draft_id: q.filters.draft_id });
          const row = db.rows.find((r) => r.draft_id === q.filters.draft_id);
          if (row) Object.assign(row, JSON.parse(JSON.stringify(q.patch)));
          return Promise.resolve({ error: null }).then(res, rej);
        }
        db.lists++;
        return Promise.resolve({ data: db.listError ? null : db.rows.map((r) => ({ draft_id: r.draft_id, status: r.status })), error: db.listError }).then(res, rej);
      };
      return q;
    },
  },
}));

const ctx = vi.hoisted(() => ({ night: null as unknown, account: "acct" as string | null }));
vi.mock("@/lib/AuthContext", () => ({ useAuth: () => ({ supabaseUser: ctx.account ? { id: ctx.account } : null }) }));
vi.mock("@/lib/AppSettingsContext", () => ({ useAppSettingsContext: () => ({ settings: { startupCalls: {} } }) }));
vi.mock("@/lib/DraftNightContext", () => ({ useDraftNightState: () => ctx.night }));

const pools = vi.hoisted(() => ({ calls: [] as UseStartupPoolInput[], modeled: 2, ready: true }));
vi.mock("@/hooks/useStartupPool", async () => {
  const { buildStartupPool } = await import("@/lib/helpers/startupPool");
  return {
    useStartupPool: (input: UseStartupPoolInput) => {
      pools.calls.push(input);
      const read = input.read;
      if (!input.league || !input.season || !read || input.enabled === false || !pools.ready) return { pool: null, kind: null, status: input.enabled ? "loading" : "off", sources: null };
      const pool = buildStartupPool({
        kind: read.kind, players: { a: { full_name: "Alpha Back", position: "RB" }, b: { full_name: "Bravo Wide", position: "WR" } },
        market: { a: 8000, b: 6000 }, model: new Map([["a", 10000], ["b", 8000]]),
        picks: { season: input.season, teams: 2, rounds: 2, taken: read.kickers.length, values: { "2027-1.01": 8000, "2027-1.02": 6000, "2027-2.01": 3000, "2027-2.02": 1000 } },
      });
      return { pool, kind: read.kind, status: "ready", sources: { values: "player", modelRun: { taken_at: "2027-01-10T12:50:00Z" }, modeled: pools.modeled, adpKey: "adp_dynasty_2qb", adpCount: 0, boardOrder: null } };
    },
  };
});

import { STARTUP_SAVE_SETTLE_MS, useAutoStartupSnapshots, type UseAutoStartupSnapshotsArgs } from "@/hooks/useAutoStartupSnapshots";

const NOW = Date.UTC(2027, 0, 20, 18, 0);
const LEAGUE = { league_id: "L1", name: "New Startup", season: "2027", total_rosters: 2, roster_positions: ["QB", "RB", "WR", "BN"], scoring_settings: { rec: 1 }, settings: { draft_rounds: 2 } } as unknown as SleeperLeague;
const OVERVIEW = { L1: { league: LEAGUE, rosters: [{ roster_id: 1, owner_id: "me" }, { roster_id: 2, owner_id: "bob" }], picks: [], userMap: { me: "My Team", bob: "Bob" } } } as unknown as Record<string, LeagueOverviewEntry>;
const draft = (over: Partial<ListedDraft> = {}): ListedDraft => ({
  draft_id: "S1", league_id: "L1", season: "2027", status: "drafting", type: "snake", start_time: Date.UTC(2027, 0, 12), last_picked: NOW,
  settings: { teams: 2, rounds: 10 }, slot_to_roster_id: { 1: 2, 2: 1 }, metadata: {}, ...over,
}) as ListedDraft;
const pick = (pick_no: number, roster_id: number, player_id: string, position: string): SleeperDraftPick =>
  ({ pick_no, roster_id, player_id, round: Math.ceil(pick_no / 2), metadata: { first_name: "F", last_name: player_id, position, years_exp: "3" } }) as SleeperDraftPick;
const PICKS = [pick(1, 2, "a", "RB"), pick(2, 1, "k1", "K")];

function night(drafts: ListedDraft[], picks: Record<string, SleeperDraftPick[]>): DraftNightState {
  return {
    ...NO_DRAFT_NIGHT,
    watch: {
      check: { drafts, failed: [], read: 0, checkedAt: NOW, entries: new Map(drafts.map((d) => [d.draft_id, { key: "k", picks: picks[d.draft_id] ?? [], tradedPicks: [], fetchedAt: NOW }])) },
      error: null, refreshing: false, refresh: () => {},
    },
  } as DraftNightState;
}
const ARGS: UseAutoStartupSnapshotsArgs = { user: { user_id: "me" }, leagues: [LEAGUE], leagueOverviewData: OVERVIEW, nflState: null };
const settle = async (ms = STARTUP_SAVE_SETTLE_MS) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const enabledCalls = () => pools.calls.filter((c) => c.enabled);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  db.rows = []; db.inserts = []; db.updates = []; db.listError = null; db.insertError = null; db.lists = 0;
  pools.calls = []; pools.modeled = 2; pools.ready = true;
  ctx.account = "acct";
  ctx.night = night([draft()], { S1: PICKS });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("useAutoStartupSnapshots", () => {
  it("saves a startup under way once, with its board and the picks so far, then its final picks when it finishes", async () => {
    const { rerender, result } = renderHook((p: UseAutoStartupSnapshotsArgs) => useAutoStartupSnapshots(p), { initialProps: ARGS });
    await settle(0);
    // The board is asked for the startup's own league and season, with nobody marked taken.
    expect(enabledCalls().at(-1)).toMatchObject({ league: LEAGUE, season: "2027", drafted: null, rosterCount: 2 });
    expect(db.inserts).toHaveLength(0);
    await settle();
    expect(db.inserts).toHaveLength(1);
    const saved = db.inserts[0];
    expect(saved).toMatchObject({ user_id: "acct", draft_id: "S1", league_id: "L1", season: "2027", league_name: "New Startup", status: "live", finished_at: null });
    expect(saved.snapshot).toMatchObject({ v: 1, kind: "kickers", status: "live", myRosterIds: [1], teamNames: [{ rosterId: 1, name: "My Team" }, { rosterId: 2, name: "Bob" }] });
    expect(saved.snapshot.rows.map((r) => r.key)).toEqual(["a", "pick:1.01", "b", "pick:1.02", "pick:2.01", "pick:2.02"]);
    expect(saved.snapshot.picks.map((p) => [p.pickNo, p.rosterId, p.originalRosterId, p.kicker?.slot ?? null])).toEqual([[1, 2, 2, null], [2, 1, 1, "1.01"]]);
    expect(result.current.saved).toBe(1);

    // Another check of the same draft: nothing more is written and no board is asked for.
    pools.calls = [];
    ctx.night = night([draft()], { S1: [...PICKS, pick(3, 1, "b", "WR")] });
    rerender({ ...ARGS });
    await settle();
    expect(db.inserts).toHaveLength(1);
    expect(db.updates).toHaveLength(0);
    expect(enabledCalls()).toHaveLength(0);

    // It finishes: the picks are written again, the board and its date are not.
    const final = [...PICKS, pick(3, 1, "b", "WR"), pick(4, 2, "k2", "K")];
    ctx.night = night([draft({ status: "complete", last_picked: NOW + 3_600_000 })], { S1: final });
    vi.setSystemTime(NOW + 7_200_000);
    rerender({ ...ARGS });
    await settle(0);
    expect(db.updates).toHaveLength(1);
    expect(db.updates[0]).toMatchObject({ draft_id: "S1", status: "done", finished_at: new Date(NOW + 3_600_000).toISOString() });
    const after = db.updates[0].snapshot as StartupSnapshotData;
    expect(after.picks).toHaveLength(4);
    expect(after.boardAt).toBe(saved.snapshot.boardAt);
    expect(after.rows).toEqual(saved.snapshot.rows);
    expect(enabledCalls()).toHaveLength(0);
    // And nothing after that.
    rerender({ ...ARGS });
    await settle();
    expect(db.updates).toHaveLength(1);
    expect(db.inserts).toHaveLength(1);
  });

  it("a startup first seen finished is saved once, as done", async () => {
    ctx.night = night([draft({ status: "complete" })], { S1: PICKS });
    renderHook(() => useAutoStartupSnapshots(ARGS));
    await settle(0);
    await settle();
    expect(db.inserts).toHaveLength(1);
    expect(db.inserts[0]).toMatchObject({ status: "done", finished_at: new Date(NOW).toISOString() });
    await settle();
    expect(db.updates).toHaveLength(0);
  });

  it("a startup that finished weeks before it is first seen is not saved: today's board isn't the one it was drafted on", async () => {
    ctx.night = night([draft({ status: "complete", last_picked: NOW - 40 * 86_400_000 })], { S1: PICKS });
    renderHook(() => useAutoStartupSnapshots(ARGS));
    await settle(0);
    await settle();
    expect(enabledCalls()).toHaveLength(0);
    expect(db.inserts).toHaveLength(0);
  });

  it("waits until the board has stopped changing", async () => {
    const { rerender } = renderHook((p: UseAutoStartupSnapshotsArgs) => useAutoStartupSnapshots(p), { initialProps: ARGS });
    await settle(0);
    await settle(STARTUP_SAVE_SETTLE_MS - 1000);
    // The board changes (a new read of the league): the wait starts again.
    rerender({ ...ARGS, leagues: [LEAGUE] });
    await settle(STARTUP_SAVE_SETTLE_MS - 1000);
    expect(db.inserts).toHaveLength(0);
    await settle(1000);
    expect(db.inserts).toHaveLength(1);
  });

  it("reads nothing for a startup already saved and finished, a rookie draft, or a startup not started", async () => {
    db.rows = [{ draft_id: "S1", status: "done", snapshot: {} as StartupSnapshotData }];
    ctx.night = night(
      [draft({ status: "complete" }), draft({ draft_id: "R1", settings: { teams: 2, rounds: 4 } }), draft({ draft_id: "S2", status: "pre_draft" })],
      { S1: PICKS, R1: PICKS, S2: [] },
    );
    renderHook(() => useAutoStartupSnapshots(ARGS));
    await settle(0);
    await settle();
    expect(db.lists).toBe(1);
    expect(enabledCalls()).toHaveLength(0);
    expect(db.inserts).toHaveLength(0);
    expect(db.updates).toHaveLength(0);
  });

  it("saves nothing when the saved list can't be read (migration 137 not run yet)", async () => {
    db.listError = { message: "Could not find the table 'public.startup_snapshots' in the schema cache", code: "PGRST205" };
    renderHook(() => useAutoStartupSnapshots(ARGS));
    await settle(0);
    await settle();
    expect(enabledCalls()).toHaveLength(0);
    expect(db.inserts).toHaveLength(0);
  });

  it("doesn't save a board with no model value on it, and doesn't try again this visit", async () => {
    pools.modeled = 0;
    const { rerender } = renderHook((p: UseAutoStartupSnapshotsArgs) => useAutoStartupSnapshots(p), { initialProps: ARGS });
    await settle(0);
    await settle();
    expect(db.inserts).toHaveLength(0);
    pools.modeled = 2;
    rerender({ ...ARGS });
    await settle();
    expect(db.inserts).toHaveLength(0);
  });

  it("waits for the league's rosters, and for a signed-in account and a Sleeper user", async () => {
    const { rerender } = renderHook((p: UseAutoStartupSnapshotsArgs) => useAutoStartupSnapshots(p), { initialProps: { ...ARGS, leagueOverviewData: {} } });
    await settle(0);
    await settle();
    expect(db.inserts).toHaveLength(0);
    rerender(ARGS);
    await settle(0);
    await settle();
    expect(db.inserts).toHaveLength(1);

    cleanup();
    db.inserts = []; db.rows = []; db.lists = 0;
    renderHook(() => useAutoStartupSnapshots({ ...ARGS, user: null }));
    await settle(0);
    await settle();
    expect(db.lists).toBe(0);
    expect(db.inserts).toHaveLength(0);
  });

  it("another tab saved it first: its board stands", async () => {
    db.insertError = { message: "duplicate key value violates unique constraint", code: "23505" };
    const { result } = renderHook(() => useAutoStartupSnapshots(ARGS));
    await settle(0);
    await settle();
    expect(db.inserts).toHaveLength(1);
    expect(result.current.saved).toBe(0);
    await settle();
    expect(db.inserts).toHaveLength(1);
  });
});
