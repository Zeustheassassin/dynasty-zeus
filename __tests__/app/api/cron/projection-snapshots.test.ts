// Tests for the projection-snapshot cron (prediction model stage 1). The source fetchers are mocked
// (their parsing is covered in __tests__/lib/projections/sourceRows.test.ts); Supabase is a small
// chainable fake that records what was written.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { SourceProjectionRow } from "@/lib/projections/sourceRows";

const SECRET = "cron-secret";
const TUE_0740_ET = Date.parse("2026-12-01T12:40:00Z");
const TNF = Date.parse("2026-12-04T01:15:00Z");

const h = vi.hoisted(() => ({
  fetchSleeperState: vi.fn(),
  fetchWeekSchedule: vi.fn(),
  fetchSleeperPlayers: vi.fn(),
  fetchSleeperProjections: vi.fn(),
  fetchFantasyProsProjections: vi.fn(),
  fetchNumberFireProjections: vi.fn(),
  fetchEspnProjections: vi.fn(),
  fetchEspnPlayers: vi.fn(),
  fetchSleeperWeekStats: vi.fn(),
}));
vi.mock("@/lib/server/projectionSources", () => h);

interface Written { table: string; op: "upsert" | "insert"; rows: Record<string, unknown>[] }
let written: Written[];
let existingSnapshots: Array<{ id?: string; week: number; label: string; kind: string }>;
/** What projection_snapshot_rows reads return (the previous week's numberFire rows). */
let priorRows: Array<Record<string, unknown>>;

function builder(table: string) {
  const filters: Record<string, unknown> = {};
  const result = () => {
    if (table === "projection_snapshots") return { data: existingSnapshots.filter((s) => filters.week == null || s.week === filters.week), error: null };
    if (table === "projection_snapshot_rows") return { data: priorRows, error: null };
    return { data: [], error: null };
  };
  const b: Record<string, unknown> = {
    select: () => b, order: () => b, limit: () => b, neq: () => b,
    eq: (col: string, value: unknown) => { filters[col] = value; return b; },
    then: (resolve: (v: unknown) => unknown) => Promise.resolve(result()).then(resolve),
    upsert: (rows: Record<string, unknown> | Record<string, unknown>[]) => {
      const list = Array.isArray(rows) ? rows : [rows];
      written.push({ table, op: "upsert", rows: list });
      const data = table === "projection_snapshots" ? list.map((_, i) => ({ id: `snap-${written.length}-${i}` })) : list;
      const done = { data, error: null };
      return { select: () => Promise.resolve(done), then: (r: (v: unknown) => unknown) => Promise.resolve(done).then(r) };
    },
    insert: (rows: Record<string, unknown>[]) => {
      written.push({ table, op: "insert", rows });
      return Promise.resolve({ data: null, error: null });
    },
  };
  return b;
}

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ from: (table: string) => builder(table) }),
}));

const proj = (source: SourceProjectionRow["source"], name: string, fpts: number | null = 10): SourceProjectionRow => ({
  source, name, position: "WR", team: "DET", sleeperId: source === "sleeper" ? "3" : null, fpts, stats: { rec: 5 },
});

function makeReq(auth?: string) {
  const headers = new Headers();
  if (auth !== undefined) headers.set("authorization", auth);
  return { headers } as unknown as import("next/server").NextRequest;
}

async function loadGET() {
  vi.resetModules();
  return (await import("../../../../app/api/cron/projection-snapshots/route")).GET;
}

const ORIG = { CRON_SECRET: process.env.CRON_SECRET, URL: process.env.NEXT_PUBLIC_SUPABASE_URL, KEY: process.env.SUPABASE_SERVICE_ROLE_KEY };

beforeEach(() => {
  written = [];
  existingSnapshots = [];
  priorRows = [];
  process.env.CRON_SECRET = SECRET;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://x.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service.role.key";
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(TUE_0740_ET);
  h.fetchSleeperState.mockResolvedValue({ season: "2026", week: 12, season_type: "regular" });
  // Week 12 is over by Tuesday; week 13 starts Thursday night.
  h.fetchWeekSchedule.mockImplementation(async (_s: number, week: number) =>
    week === 12 ? { KC: { kickoffAt: TNF - 7 * 86400_000, state: "Final" } } : { KC: { kickoffAt: TNF, state: "Upcoming" }, LAR: { kickoffAt: TNF, state: "Upcoming" } }
  );
  h.fetchSleeperPlayers.mockResolvedValue({ "3": { player_id: "3", full_name: "Amon-Ra St. Brown", position: "WR", fantasy_positions: ["WR"], team: "DET", active: true } });
  h.fetchSleeperProjections.mockResolvedValue([proj("sleeper", "Amon-Ra St. Brown", null)]);
  h.fetchFantasyProsProjections.mockResolvedValue([proj("fantasypros", "Amon-Ra St. Brown", 19.8)]);
  h.fetchNumberFireProjections.mockResolvedValue([proj("numberfire", "Amon-Ra St. Brown", 18.2)]);
  h.fetchEspnProjections.mockResolvedValue([proj("espn", "Amon-Ra St. Brown", null)]);
  h.fetchEspnPlayers.mockResolvedValue([]);
  h.fetchSleeperWeekStats.mockResolvedValue({ "3": { rec: 8, rec_yd: 101, pts_ppr: 24 }, "999": { tkl: 5 } });
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  for (const [k, v] of [["CRON_SECRET", ORIG.CRON_SECRET], ["NEXT_PUBLIC_SUPABASE_URL", ORIG.URL], ["SUPABASE_SERVICE_ROLE_KEY", ORIG.KEY]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe("GET /api/cron/projection-snapshots", () => {
  it("rejects a request without the cron secret", async () => {
    const GET = await loadGET();
    expect((await GET(makeReq())).status).toBe(401);
    expect(written).toEqual([]);
  });

  it("does nothing outside the regular season", async () => {
    h.fetchSleeperState.mockResolvedValue({ season: "2027", week: 1, season_type: "pre" });
    const GET = await loadGET();
    const body = await (await GET(makeReq(`Bearer ${SECRET}`))).json();
    expect(body.skipped).toBe("not the regular season");
    expect(written).toEqual([]);
  });

  it("Tuesday morning: saves next week's four sources, last week's actuals, and starts the backfill", async () => {
    const GET = await loadGET();
    const res = await GET(makeReq(`Bearer ${SECRET}`));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.week).toBe(13);
    expect(body.plan).toMatchObject({ label: "routine:2026-12-01", kind: "routine", pullActuals: true });

    const snapshots = written.filter((w) => w.table === "projection_snapshots").flatMap((w) => w.rows);
    expect(snapshots[0]).toMatchObject({ season: 2026, week: 13, label: "routine:2026-12-01", kind: "routine" });
    expect(snapshots[0].sources).toEqual({
      sleeper: { rows: 1, matched: 1 }, fantasypros: { rows: 1, matched: 1 }, numberfire: { rows: 1, matched: 1 }, espn: { rows: 1, matched: 1 },
    });
    const firstRows = written.find((w) => w.table === "projection_snapshot_rows")!.rows;
    expect(firstRows.map((r) => [r.source, r.sleeper_id])).toEqual([["sleeper", "3"], ["fantasypros", "3"], ["numberfire", "3"], ["espn", "3"]]);

    // Week 12's real stats: skill players only, pre-scored totals dropped.
    const actuals = written.filter((w) => w.table === "nfl_weekly_actuals").flatMap((w) => w.rows);
    expect(actuals.find((r) => r.week === 12)).toMatchObject({ season: 2026, week: 12, sleeper_id: "3", position: "WR", team: "DET", stats: { rec: 8, rec_yd: 101 } });
    expect(actuals.some((r) => r.sleeper_id === "999")).toBe(false);

    // Backfill: weeks 1–2 × Sleeper / ESPN / FantasyPros this run (six source-weeks).
    expect(snapshots.slice(1).map((s) => `${s.week}:${s.label}`)).toEqual([
      "1:backfill:sleeper", "1:backfill:espn", "1:backfill:fantasypros", "2:backfill:sleeper", "2:backfill:espn", "2:backfill:fantasypros",
    ]);
    expect(h.fetchEspnPlayers).toHaveBeenCalledTimes(1); // one ESPN call serves every backfilled week
    expect(body.actualsBackfill.map((a: { week: number }) => a.week)).toEqual([1, 2, 3, 4]);
  });

  it("skips numberFire while it still shows last week's numbers", async () => {
    existingSnapshots = [{ id: "prev", week: 12, label: "pre_kickoff:2026-11-30T01:20:00.000Z", kind: "pre_kickoff" }];
    const stale = Array.from({ length: 25 }, (_, i) => proj("numberfire", `P${i}`, i + 1));
    h.fetchNumberFireProjections.mockResolvedValue(stale);
    priorRows = stale.map((r) => ({ name: r.name, position: r.position, fpts: r.fpts }));
    const GET = await loadGET();
    const body = await (await GET(makeReq(`Bearer ${SECRET}`))).json();
    expect(body.save.sources.numberfire).toEqual({ skipped: "stale" });
    const firstRows = written.find((w) => w.table === "projection_snapshot_rows")!.rows;
    expect(firstRows.some((r) => r.source === "numberfire")).toBe(false);
  });
});
