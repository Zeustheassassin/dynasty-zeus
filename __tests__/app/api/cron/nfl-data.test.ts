// Tests for the nfl-data cron (prediction model stage 2). nflverse files and PFF reads are mocked
// (their parsing is covered in __tests__/lib/nflverse and __tests__/lib/pff); Supabase is an
// in-memory fake that applies upserts, so a run is checked end to end.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { objectTable, type NflverseTable } from "@/lib/nflverse/table";

// Each table's columns, read from migration 112: the fake refuses a row with any other column, as
// PostgREST does ("Could not find the 'updated_at' column"). It missed exactly that on 2026-11-29:
// every PFF save stamped updated_at on nfl_pff_player_games, which has none, so nothing was kept.
// Migration 115 (stage 8) adds nfl_game_weather, written by the weather step.
const MIGRATION = ["112_nfl_model_data.sql", "115_weather_and_play_callers.sql"]
  .map((f) => fs.readFileSync(path.resolve(__dirname, "../../../../supabase/migrations", f), "utf8")).join("\n");
const COLUMNS: Record<string, Set<string>> = {};
for (const m of MIGRATION.matchAll(/CREATE TABLE IF NOT EXISTS public\.(\w+) \(([\s\S]*?)\r?\n\);/g)) {
  COLUMNS[m[1]] = new Set(m[2].split(/\r?\n/).map((l) => l.trim().split(/\s+/)[0]).filter((c) => c && /^[a-z_]+$/.test(c)));
}
const unknownColumn = (table: string, row: Record<string, unknown>) => Object.keys(row).find((k) => COLUMNS[table] && !COLUMNS[table].has(k));

const SECRET = "cron-secret";
const SUN_0620_ET = Date.parse("2026-11-29T11:20:00Z");
const SUN_1020_ET = Date.parse("2026-11-29T15:20:00Z");

const h = vi.hoisted(() => ({
  tables: {} as Record<string, unknown>,
  loadNflverseTable: vi.fn(),
  fetchPffWeekGames: vi.fn(),
  fetchPffGameReports: vi.fn(),
  fetchForecast: vi.fn(),
  fetchArchive: vi.fn(),
}));
vi.mock("@/lib/server/nflverse", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/nflverse")>()),
  loadNflverseTable: h.loadNflverseTable,
}));
vi.mock("@/lib/weather/openMeteo", async (orig) => ({
  ...(await orig<typeof import("@/lib/weather/openMeteo")>()),
  fetchForecast: h.fetchForecast,
  fetchArchive: h.fetchArchive,
}));
vi.mock("@/lib/pff/nflGames", () => ({
  createModelPffClient: () => ({ get: vi.fn() }),
  fetchPffWeekGames: h.fetchPffWeekGames,
  fetchPffGameReports: h.fetchPffGameReports,
}));

type Row = Record<string, unknown>;
let db: Record<string, Row[]>;
let countError: string | null;

function builder(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  let head = false;
  const run = () => {
    if (head && countError) return { count: null, data: null, error: { message: countError } };
    const rows = (db[table] ?? []).filter((r) => filters.every((f) => f(r)));
    return head ? { count: rows.length, data: null, error: null } : { data: rows, error: null };
  };
  const b: Record<string, unknown> = {
    select: (_cols: string, opts?: { head?: boolean }) => { if (opts?.head) head = true; return b; },
    eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return b; },
    in: (c: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[c])); return b; },
    not: (c: string) => { filters.push((r) => r[c] != null); return b; },
    range: () => b,
    order: () => b,
    then: (resolve: (v: unknown) => unknown) => Promise.resolve(run()).then(resolve),
    upsert: (rows: Row[], opts: { onConflict: string; ignoreDuplicates?: boolean }) => {
      const bad = rows.map((r) => unknownColumn(table, r)).find(Boolean);
      if (bad) return Promise.resolve({ error: { message: `Could not find the '${bad}' column of '${table}' in the schema cache` } });
      const list = (db[table] ??= []);
      const keys = opts.onConflict.split(",");
      for (const r of rows) {
        const i = list.findIndex((x) => keys.every((k) => x[k] === r[k]));
        if (i < 0) list.push({ ...r });
        else if (!opts.ignoreDuplicates) list[i] = { ...list[i], ...r };
      }
      return Promise.resolve({ error: null });
    },
    update: (patch: Row) => ({
      eq: (c: string, v: unknown) => {
        const bad = unknownColumn(table, patch);
        if (bad) return Promise.resolve({ error: { message: `Could not find the '${bad}' column of '${table}' in the schema cache` } });
        for (const r of db[table] ?? []) if (r[c] === v) Object.assign(r, patch);
        return Promise.resolve({ error: null });
      },
    }),
  };
  return b;
}
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ from: (table: string) => builder(table) }) }));

function makeReq(auth?: string) {
  const headers = new Headers();
  if (auth !== undefined) headers.set("authorization", auth);
  return { headers } as unknown as import("next/server").NextRequest;
}
async function loadGET() {
  vi.resetModules();
  return (await import("../../../../app/api/cron/nfl-data/route")).GET;
}

const ORIG = { CRON_SECRET: process.env.CRON_SECRET, URL: process.env.NEXT_PUBLIC_SUPABASE_URL, KEY: process.env.SUPABASE_SERVICE_ROLE_KEY, PFF: process.env.PFF_API_KEY };

beforeEach(() => {
  db = {};
  countError = null;
  process.env.CRON_SECRET = SECRET;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://x.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(SUN_0620_ET);

  h.tables = {
    "schedules/games.parquet": objectTable([
      { game_id: "2026_11_LV_DEN", season: 2026, game_type: "REG", week: 11, gameday: "2026-11-22", gametime: "16:25", away_team: "LV", home_team: "DEN", away_score: 24, home_score: 38 },
      { game_id: "2026_13_KC_LA", season: 2026, game_type: "REG", week: 13, gameday: "2026-12-03", gametime: "20:15", away_team: "KC", home_team: "LA", spread_line: -1.5, total_line: 43.5 },
      { game_id: "2025_01_A_B", season: 2025, game_type: "REG", week: 1, gameday: "2025-09-07", gametime: "13:00", away_team: "NYJ", home_team: "PIT" },
    ]),
    "weekly_rosters/roster_weekly_2026.parquet": objectTable([
      { gsis_id: "wr1", season: 2026, week: 11, sleeper_id: "8180", pff_id: "101106", pfr_id: "NailJa00", full_name: "Jalen Nailor", position: "WR", team: "LV" },
    ]),
    "stats_player/stats_player_week_2026.parquet": objectTable([
      { player_id: "wr1", player_display_name: "Jalen Nailor", position: "WR", season: 2026, week: 11, season_type: "REG", game_id: "2026_11_LV_DEN", team: "LV", opponent_team: "DEN", receptions: 1, receiving_yards: 16, targets: 5 },
    ]),
    "stats_player/stats_player_week_2025.parquet": objectTable([
      { player_id: "wr1", position: "WR", season: 2025, week: 1, season_type: "REG", game_id: "2025_01_A_B", team: "NYJ", receptions: 3 },
    ]),
    "injuries/injuries_2026.parquet": objectTable([
      { season: 2026, week: 13, game_type: "REG", team: "LV", gsis_id: "wr1", position: "WR", full_name: "Jalen Nailor", practice_status: "Limited Participation in Practice" },
    ]),
    "depth_charts/depth_charts_2026.parquet": objectTable([
      { dt: "2026-11-22T15:00:00Z", team: "LV", player_name: "Jalen Nailor", gsis_id: "wr1", pos_grp: "3WR 1TE", pos_abb: "WR", pos_slot: 1, pos_rank: 1 },
    ]),
  };
  h.loadNflverseTable.mockReset().mockImplementation(async (path: string) => (h.tables[path] as NflverseTable | undefined) ?? objectTable([]));
  h.fetchPffWeekGames.mockReset().mockImplementation(async (_c: unknown, season: number, week: number) =>
    season === 2026 && week === 11 ? [{ id: 30766, away_franchise_id: 23, home_franchise_id: 10, start: "2026-11-22T21:25:00Z", has_stats: true }] : []);
  h.fetchPffGameReports.mockReset().mockResolvedValue({
    offense: [{ playerId: 101106, franchiseId: 23, team: "LV", name: "Jalen Nailor", position: "LWR", stats: { snap_counts_pass_route: 37 } }],
    receiving: [{ playerId: 101106, franchiseId: 23, team: "LV", name: "Jalen Nailor", position: "LWR", stats: { routes: 35, targets: 5 } }],
    receiving_scheme: [], rushing: [], passing: [], blocking: [], defense: [], coverage: [], coverage_scheme: [],
  });
});

afterEach(() => {
  vi.useRealTimers();
  for (const [k, v] of Object.entries({ CRON_SECRET: ORIG.CRON_SECRET, NEXT_PUBLIC_SUPABASE_URL: ORIG.URL, SUPABASE_SERVICE_ROLE_KEY: ORIG.KEY, PFF_API_KEY: ORIG.PFF })) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

describe("GET /api/cron/nfl-data", () => {
  it("reads every table's columns from migration 112", () => {
    expect(Object.keys(COLUMNS).sort()).toEqual([
      "nfl_depth_charts", "nfl_game_lines", "nfl_game_weather", "nfl_games", "nfl_injury_reports", "nfl_pff_games", "nfl_pff_player_games",
      "nfl_play_callers", "nfl_player_games", "nfl_player_ids", "nfl_team_games",
    ]);
    expect([...COLUMNS.nfl_pff_player_games]).toEqual(["pff_game_id", "report", "pff_player_id", "season", "week", "team", "gsis_id", "name", "position", "stats"]);
    expect(COLUMNS.nfl_games.has("updated_at")).toBe(true);
  });

  it("rejects a request without the cron secret", async () => {
    const GET = await loadGET();
    expect((await GET(makeReq())).status).toBe(401);
  });

  it("answers 500 when the tables aren't there (migration 112 not applied)", async () => {
    countError = 'relation "nfl_games" does not exist';
    const GET = await loadGET();
    expect((await GET(makeReq(`Bearer ${SECRET}`))).status).toBe(500);
  });

  it("first run: loads both seasons from nflverse, registers PFF weeks and reads the finished game as final", async () => {
    const GET = await loadGET();
    const res = await GET(makeReq(`Bearer ${SECRET}`));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);

    expect(db.nfl_games.map((g) => g.game_id).sort()).toEqual(["2025_01_A_B", "2026_11_LV_DEN", "2026_13_KC_LA"]);
    expect(db.nfl_games.find((g) => g.game_id === "2026_13_KC_LA")).toMatchObject({ home_team: "LAR", kickoff_at: "2026-12-04T01:15:00.000Z" });
    expect(db.nfl_game_lines).toEqual([expect.objectContaining({ game_id: "2026_13_KC_LA", taken_on: "2026-11-29", spread_line: -1.5 })]);
    expect(db.nfl_player_ids[0]).toMatchObject({ gsis_id: "wr1", sleeper_id: "8180", pff_id: 101106 });
    expect(db.nfl_player_games.map((r) => `${r.season}-${r.week}`).sort()).toEqual(["2025-1", "2026-11"]);
    expect(db.nfl_player_games.find((r) => r.season === 2026)).toMatchObject({ sleeper_id: "8180", stats: { rec: 1, rec_yd: 16, rec_tgt: 5 } });
    expect(db.nfl_injury_reports[0].practice_log).toEqual([{ on: "2026-11-29", practice: "Limited Participation in Practice", report: null }]);
    expect(db.nfl_depth_charts).toEqual([expect.objectContaining({ season: 2026, week: 11, team: "LV", taken_at: "2026-11-22T15:00:00Z" })]);

    expect(h.fetchPffWeekGames).toHaveBeenCalledTimes(2); // 2026 wk 11 and 2025 wk 1 (wk 13 not played)
    expect(db.nfl_pff_games).toEqual([expect.objectContaining({ pff_game_id: 30766, game_id: "2026_11_LV_DEN", final: true })]);
    expect(db.nfl_pff_games[0].fetched_at).toBeTruthy();
    expect(db.nfl_pff_player_games.map((r) => `${r.report}:${r.gsis_id}`).sort()).toEqual(["offense:wr1", "receiving:wr1"]);
    expect(body.pff).toMatchObject({ read: 1, due: 1 });
  });

  it("weather: forecasts outdoor games ≤ 8 days out, backfills played ones from the archive, skips domes", async () => {
    const hourly = (fromIso: string, hours: number, temp: number, wind: number) => {
      const t0 = Date.parse(fromIso);
      const time = Array.from({ length: hours }, (_, i) => new Date(t0 + i * 3_600_000).toISOString().slice(0, 16));
      return { time, temperature_2m: time.map(() => temp), wind_speed_10m: time.map(() => wind), precipitation: time.map(() => 0), snowfall: time.map(() => 0), precipitation_probability: time.map(() => 30) };
    };
    h.fetchForecast.mockReset().mockImplementation(async () => [hourly("2026-12-06T00:00:00Z", 48, 24, 17)]);
    h.fetchArchive.mockReset().mockImplementation(async () => [hourly("2026-11-15T00:00:00Z", 48, 41, 9)]);
    vi.setSystemTime(SUN_1020_ET); // outside 06/18 ET: no nflverse read
    db.nfl_games = [
      { game_id: "2026_13_JAX_CHI", season: 2026, week: 13, kickoff_at: "2026-12-06T18:00:00Z", stadium_id: "CHI98", roof: "outdoors" },
      { game_id: "2026_13_GB_NO", season: 2026, week: 13, kickoff_at: "2026-12-06T18:00:00Z", stadium_id: "NOR00", roof: "dome" },
      { game_id: "2026_11_X_CHI", season: 2026, week: 11, kickoff_at: "2026-11-15T18:00:00Z", stadium_id: "CHI98", roof: "outdoors" },
    ];
    const GET = await loadGET();
    const body = await (await GET(makeReq(`Bearer ${SECRET}`))).json();
    expect(body.weather).toMatchObject({ forecast: { due: 1, saved: 1 }, archive: { due: 1, saved: 1 }, rows: 2 });
    expect(h.fetchForecast).toHaveBeenCalledTimes(1);
    expect(db.nfl_game_weather.map((r) => [r.game_id, r.source, r.temp_f, r.wind_mph, r.precip_prob])).toEqual([
      ["2026_13_JAX_CHI", "forecast", 24, 17, 30], ["2026_11_X_CHI", "archive", 41, 9, null],
    ]);
    // An hour later the forecast isn't due again (3 h), and the archive row stays.
    h.fetchForecast.mockClear();
    vi.setSystemTime(SUN_1020_ET + 3_600_000);
    const again = await (await GET(makeReq(`Bearer ${SECRET}`))).json();
    expect(again.weather).toMatchObject({ forecast: { due: 0 }, archive: { due: 0 } });
    expect(h.fetchForecast).not.toHaveBeenCalled();
  });

  it("later runs outside 06/18 ET skip nflverse; a final PFF game isn't read again", async () => {
    const GET = await loadGET();
    await GET(makeReq(`Bearer ${SECRET}`));
    h.loadNflverseTable.mockClear();
    h.fetchPffGameReports.mockClear();
    vi.setSystemTime(SUN_1020_ET);
    const body = await (await GET(makeReq(`Bearer ${SECRET}`))).json();
    expect(h.loadNflverseTable).not.toHaveBeenCalled();
    expect(body.nflverse).toBeUndefined();
    expect(h.fetchPffGameReports).not.toHaveBeenCalled();
    expect(body.pff).toMatchObject({ due: 0, read: 0 });
  });
});
