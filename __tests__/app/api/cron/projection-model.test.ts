// Tests for the projection-model cron (prediction model stage 6). The model's inputs, Sleeper and ESPN are
// mocked (a two-team season; the model code itself is covered in __tests__/lib/projections/modelRun.test.ts
// and weekFinals.test.ts); Supabase is an in-memory fake that applies writes and refuses any column the
// migrations don't have, as PostgREST does.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { DepthChartRow, GameRow, PlayerGameRow, TeamGameRow } from "@/lib/nflverse/ingest";
import { pffRoleIndex } from "@/lib/projections/pffRoles";

const COLUMNS: Record<string, Set<string>> = {};
for (const file of ["111_projection_snapshots.sql", "112_nfl_model_data.sql", "113_projection_model.sql", "114_projection_shadow_calls.sql", "116_projection_availability.sql",
  "117_projection_ranges.sql", "118_projection_player_calls.sql", "120_projection_outlook.sql"]) {
  const sql = fs.readFileSync(path.resolve(__dirname, "../../../../supabase/migrations", file), "utf8");
  for (const m of sql.matchAll(/CREATE TABLE IF NOT EXISTS public\.(\w+) \(([\s\S]*?)\r?\n\);/g)) {
    COLUMNS[m[1]] = new Set(m[2].split(/\r?\n/).map((l) => l.trim().split(/\s+/)[0]).filter((c) => c && /^[a-z_]+$/.test(c)));
  }
  for (const m of sql.matchAll(/ALTER TABLE public\.(\w+) ADD COLUMN IF NOT EXISTS (\w+)/g)) COLUMNS[m[1]]?.add(m[2]);
}
const unknownColumn = (table: string, row: Record<string, unknown>) => Object.keys(row).find((k) => !COLUMNS[table]?.has(k));
/** One selected item: "col", "alias:col", "alias:col->key" / "col->>key" (PostgREST's JSON paths). */
const parseSelect = (item: string) => {
  const m = /^(?:(\w+):)?(\w+)(?:(->>?)(\w+))?$/.exec(item.trim());
  return m ? { alias: m[1] ?? (m[4] ?? m[2]), col: m[2], key: m[4] ?? null, text: m[3] === "->>" } : { alias: item.trim(), col: item.trim(), key: null, text: false };
};
/** A select of a column the migrations don't have fails, as PostgREST does (tables the migrations don't define pass). */
const unknownSelected = (table: string, cols: string | undefined) =>
  COLUMNS[table] && cols ? cols.split(",").map((c) => c.trim()).find((c) => c && c !== "*" && !COLUMNS[table].has(parseSelect(c).col)) : undefined;
/** A row with the JSON-path items of a select added under their aliases (plain columns pass through). */
const withPaths = (row: Row, cols: string | undefined): Row => {
  if (!cols) return { ...row };
  const out: Row = { ...row };
  for (const item of cols.split(",")) {
    const p = parseSelect(item);
    if (!p.key) continue;
    const v = (row[p.col] as Record<string, unknown> | null | undefined)?.[p.key];
    out[p.alias] = v == null ? null : p.text && typeof v !== "string" ? JSON.stringify(v) : v;
  }
  return out;
};
/** Migration 116's columns, set aside to run the cron as if it isn't applied. */
const without116 = () => { for (const c of ["p_play", "availability"]) COLUMNS.projection_model_rows.delete(c); };
const with116 = () => { for (const c of ["p_play", "availability"]) COLUMNS.projection_model_rows.add(c); };

const SECRET = "cron-secret";
const S = 2026;
const KICKOFF = Date.parse("2026-09-27T17:00:00Z"); // week 3, Sunday 1 pm ET
const TUE_0750_ET = Date.parse("2026-09-22T11:50:00Z");
const SUN_1250_ET = Date.parse("2026-09-27T16:50:00Z");

// ── The season: KC and LV play weeks 1–2, week 3 is ahead ─────

const game = (over: Partial<GameRow> & Pick<GameRow, "game_id" | "week" | "home_team" | "away_team">): GameRow => ({
  season: S, kickoff_at: null, away_score: null, home_score: null, neutral_site: false, away_rest: 7, home_rest: 7, spread_line: null,
  total_line: null, away_moneyline: null, home_moneyline: null, div_game: true, roof: "outdoors", surface: null, temp: null, wind: null,
  away_qb_gsis: null, home_qb_gsis: null, away_qb_name: null, home_qb_name: null, away_coach: null, home_coach: null, referee: null,
  stadium_id: null, stadium: null, pff_game_id: null, espn_game_id: null, pfr_game_id: null, ...over,
});
const GAMES: GameRow[] = [
  game({ game_id: "2026_01_LV_KC", week: 1, home_team: "KC", away_team: "LV", kickoff_at: "2026-09-13T17:00:00Z", away_score: 17, home_score: 24, spread_line: 3.5, total_line: 47.5 }),
  game({ game_id: "2026_02_KC_LV", week: 2, home_team: "LV", away_team: "KC", kickoff_at: "2026-09-20T20:25:00Z", away_score: 27, home_score: 20, spread_line: -2.5, total_line: 46.5 }),
  game({ game_id: "2026_03_LV_KC", week: 3, home_team: "KC", away_team: "LV", kickoff_at: "2026-09-27T17:00:00Z", spread_line: 3, total_line: 45 }),
];
const ROLES: Record<string, { position: string; stats: Record<string, number>; usage?: Record<string, number> }> = {
  QB: { position: "QB", stats: { pass_att: 34, pass_cmp: 22, pass_yd: 250, pass_td: 2, pass_int: 1, pass_sack: 2, rush_att: 3, rush_yd: 12 }, usage: { rush_scramble: 1, rush_designed: 1 } },
  RB: { position: "RB", stats: { rush_att: 18, rush_yd: 80, rush_td: 1, rec_tgt: 3, rec: 2, rec_yd: 15 }, usage: { rush_designed: 18 } },
  WR1: { position: "WR", stats: { rec_tgt: 9, rec: 6, rec_yd: 80, rec_td: 1 } },
  WR2: { position: "WR", stats: { rec_tgt: 6, rec: 4, rec_yd: 50 } },
  TE: { position: "TE", stats: { rec_tgt: 5, rec: 4, rec_yd: 40 } },
};
const played = GAMES.filter((g) => g.home_score != null);
const PLAYER_ROWS: PlayerGameRow[] = played.flatMap((g) => [g.home_team, g.away_team].flatMap((team) => Object.entries(ROLES).map(([role, r]) => ({
  season: S, week: g.week, gsis_id: `${team}-${role}`, game_id: g.game_id, team, opponent: team === g.home_team ? g.away_team : g.home_team,
  position: r.position, name: `${team} ${role}`, sleeper_id: `s-${team}-${role}`, offense_snaps: 55, offense_pct: 0.85, st_snaps: 0, stats: r.stats, usage: r.usage ?? {},
}))));
const TEAM_ROWS: TeamGameRow[] = played.flatMap((g) => [g.home_team, g.away_team].map((team) => ({
  game_id: g.game_id, team, season: S, week: g.week, opponent: team === g.home_team ? g.away_team : g.home_team, is_home: team === g.home_team,
  points_for: team === g.home_team ? g.home_score : g.away_score, points_against: team === g.home_team ? g.away_score : g.home_score,
  box: { passing_yards: 250, rushing_yards: 105, passing_tds: 2, rushing_tds: 1, sacks_suffered: 2, passing_interceptions: 1 },
  pbp: { plays: 64, dropbacks: 38, designed_rushes: 24, drives: 11, pass_plays: 38, epa_pass: 3, epa_rush: 0.5, success_pass: 18, success_rush: 10, neutral_pass: 20, neutral_xpass_sum: 19, neutral_xpass_n: 32, neutral_gap_s: 900, neutral_gaps: 30, td_drives: 3, rz_drives: 4 },
})));
const CHARTS: DepthChartRow[] = [1, 2, 3].flatMap((week) => ["KC", "LV"].map((team) => ({
  season: S, week, team, taken_at: null,
  chart: [["QB", "QB", 1], ["RB", "RB", 1], ["WR1", "WR", 1], ["WR2", "WR", 2], ["TE", "TE", 1]].map(([role, pos, rank]) => ({
    name: `${team} ${role}`, gsis: `${team}-${role}`, espn: null, group: "Offense", pos: pos as string, slot: null, rank: rank as number,
  })),
})));
const DIRECTORY = Object.fromEntries(PLAYER_ROWS.map((r) => [r.sleeper_id!, { player_id: r.sleeper_id!, full_name: r.name, position: r.position, fantasy_positions: [r.position], team: r.team, active: true, injury_status: null as string | null }]));

const h = vi.hoisted(() => ({
  fetchSleeperState: vi.fn(),
  fetchWeekSchedule: vi.fn(),
  fetchSleeperPlayers: vi.fn(),
  loadModelInputs: vi.fn(),
  loadInjuryReport: vi.fn(),
  loadEspnIds: vi.fn(async () => new Map([["4001", "KC-WR2"]])),
  fetchEspnInjuryFeed: vi.fn(async (): Promise<unknown> => null),
  // Stage 8: no saved weather or play-caller rows.
  loadContextSources: vi.fn(async () => ({
    sources: { history: null, callerRows: [], weather: new Map() },
    notes: { weatherTable: true, savedWeather: 0, forecastGames: 0, climateGames: 0, callerTable: true, savedCallers: 0 },
  })),
}));
vi.mock("@/lib/server/projectionSources", () => ({
  fetchSleeperState: h.fetchSleeperState, fetchWeekSchedule: h.fetchWeekSchedule, fetchSleeperPlayers: h.fetchSleeperPlayers,
  fetchEspnInjuryFeed: h.fetchEspnInjuryFeed,
}));
// Stage 15: next season's rosters. The real loader reads the contract situation from Sleeper, ESPN, PFF and the draft
// pages; here nobody's deal is read and nobody has a call.
vi.mock("@/lib/server/nextSeasonRoster", () => ({
  loadRosterFacts: async () => ({
    facts: () => ({ teamNow: undefined, read: null, call: null }), summary: { reads: 0, leaves: 0, calls: 0, directory: true }, notes: [],
  }),
}));
vi.mock("@/lib/server/modelInputs", () => ({
  loadModelInputs: h.loadModelInputs, loadInjuryReport: h.loadInjuryReport, loadContextSources: h.loadContextSources, loadEspnIds: h.loadEspnIds,
}));

// ── In-memory Supabase ───────────────────────────────────────

type Row = Record<string, unknown>;
let db: Record<string, Row[]>;
let failTable: string | null;
let nextId: number;

function builder(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  let head = false;
  let sort: { col: string; asc: boolean } | null = null;
  let window: [number, number] | null = null;
  let cap: number | null = null;
  let selected: string | undefined;
  const run = () => {
    if (failTable === table) return { data: null, count: null, error: { message: `relation "public.${table}" does not exist` } };
    const badSelect = unknownSelected(table, selected);
    if (badSelect) return { data: null, count: null, error: { message: `column ${table}.${badSelect} does not exist` } };
    let rows = (db[table] ?? []).filter((r) => filters.every((f) => f(r)));
    if (sort) {
      const { col, asc } = sort;
      rows = [...rows].sort((a, b) => (String(a[col]) < String(b[col]) ? -1 : String(a[col]) > String(b[col]) ? 1 : 0) * (asc ? 1 : -1));
    }
    if (window) rows = rows.slice(window[0], window[1] + 1);
    if (cap != null) rows = rows.slice(0, cap);
    return head ? { count: rows.length, data: null, error: null } : { data: rows.map((r) => withPaths(r, selected)), error: null };
  };
  const write = (rows: Row[], opts: { onConflict?: string; ignoreDuplicates?: boolean } | null) => {
    const bad = rows.map((r) => unknownColumn(table, r)).find(Boolean);
    if (bad) return { data: null, error: { message: `Could not find the '${bad}' column of '${table}' in the schema cache` } };
    const list = (db[table] ??= []);
    const out: Row[] = [];
    for (const r of rows) {
      const keys = opts?.onConflict?.split(",") ?? null;
      const i = keys ? list.findIndex((x) => keys.every((k) => x[k] === r[k])) : -1;
      if (i >= 0) {
        if (!opts?.ignoreDuplicates) list[i] = { ...list[i], ...r };
        continue;
      }
      const added: Row = { ...r };
      if (table === "projection_model_runs") {
        added.id ??= `run-${++nextId}`;
        added.taken_at ??= new Date().toISOString();
      }
      list.push(added);
      out.push(added);
    }
    return { data: out.map((r) => ({ id: r.id })), error: null };
  };
  const b: Record<string, unknown> = {
    select: (cols?: string, opts?: { head?: boolean }) => { selected = cols; if (opts?.head) head = true; return b; },
    // "data->>hurt" reads a key of a JSON column as text, as PostgREST does.
    eq: (c: string, v: unknown) => {
      const [col, key] = c.split("->>");
      filters.push(key ? (r) => { const at = (r[col] as Row | null)?.[key]; return at != null && String(at) === v; } : (r) => r[c] === v);
      return b;
    },
    in: (c: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[c])); return b; },
    not: (c: string) => { filters.push((r) => r[c] != null); return b; },
    order: (col: string, opts?: { ascending?: boolean }) => { sort ??= { col, asc: opts?.ascending !== false }; return b; },
    range: (from: number, to: number) => { window = [from, to]; return b; },
    limit: (n: number) => { cap = n; return b; },
    overrideTypes: () => b,
    gte: (c: string, v: number) => { filters.push((r) => (r[c] as number) >= v); return b; },
    gt: (c: string, v: number) => { filters.push((r) => (r[c] as number) > v); return b; },
    lte: (c: string, v: number) => { filters.push((r) => (r[c] as number) <= v); return b; },
    then: (resolve: (v: unknown) => unknown) => Promise.resolve(run()).then(resolve),
    upsert: (rows: Row | Row[], opts: { onConflict: string; ignoreDuplicates?: boolean }) => {
      const result = write(Array.isArray(rows) ? rows : [rows], opts);
      return { select: () => Promise.resolve(result), then: (r: (v: unknown) => unknown) => Promise.resolve(result).then(r) };
    },
    insert: (rows: Row[]) => Promise.resolve(write(rows, null)),
  };
  return b;
}
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ from: (table: string) => builder(table) }) }));

function makeReq(auth?: string) {
  const headers = new Headers();
  if (auth !== undefined) headers.set("authorization", auth);
  return { headers } as unknown as import("next/server").NextRequest;
}
async function run() {
  vi.resetModules();
  const { GET } = await import("../../../../app/api/cron/projection-model/route");
  const res = await GET(makeReq(`Bearer ${SECRET}`));
  return { status: res.status, body: await res.json() };
}

const ORIG = { CRON_SECRET: process.env.CRON_SECRET, URL: process.env.NEXT_PUBLIC_SUPABASE_URL, KEY: process.env.SUPABASE_SERVICE_ROLE_KEY };

function seed() {
  db = {
    nfl_games: GAMES.map((g) => ({ ...g })),
    projection_model_runs: [],
    nfl_pff_games: [],
    nfl_player_ids: PLAYER_ROWS.filter((r) => r.week === 1).map((r) => ({ gsis_id: r.gsis_id, sleeper_id: r.sleeper_id, rookie_year: r.gsis_id.startsWith("KC") ? 2026 : 2021 })),
    projection_snapshots: [1, 2].map((week) => ({ id: `snap-${week}`, season: S, week, label: "backfill:sleeper", kind: "backfill", taken_at: "2026-09-22T11:40:00Z", sources: { sleeper: { rows: 10, matched: 10 } } })),
    projection_snapshot_rows: [1, 2].flatMap((week) => PLAYER_ROWS.filter((r) => r.week === week).map((r, i) => ({
      id: `row-${week}-${i}`, snapshot_id: `snap-${week}`, source: "sleeper", sleeper_id: r.sleeper_id, name: r.name, position: r.position, team: r.team, fpts: null, stats: { rec: 4, rec_yd: 50 },
    }))),
    nfl_weekly_actuals: PLAYER_ROWS.map((r) => ({ season: S, week: r.week, sleeper_id: r.sleeper_id, position: r.position, team: r.team, stats: { ...r.stats, off_snp: 55 }, fetched_at: "2026-09-22T11:40:00Z" })),
    projection_week_grades: [],
  };
}

beforeEach(() => {
  seed();
  failTable = null;
  nextId = 0;
  process.env.CRON_SECRET = SECRET;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://x.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service.role.key";
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(TUE_0750_ET);
  h.fetchSleeperState.mockResolvedValue({ season: "2026", week: 3, season_type: "regular" });
  h.fetchWeekSchedule.mockImplementation(async (_s: number, week: number) =>
    week === 3 ? { KC: { kickoffAt: KICKOFF, state: "Upcoming" }, LV: { kickoffAt: KICKOFF, state: "Upcoming" } } : null);
  h.fetchSleeperPlayers.mockResolvedValue(DIRECTORY);
  h.loadModelInputs.mockImplementation(async () => ({
    season: S, rows: PLAYER_ROWS, games: GAMES, teamRows: TEAM_ROWS, charts: CHARTS, pff: pffRoleIndex([]), ids: [], pffGames: [], ms: 5,
  }));
  h.loadInjuryReport.mockImplementation(async (_db: unknown, _s: number, week: number) => (week === 3 ? new Map([["LV-TE", { report_status: "Out" }]]) : new Map()));
  h.fetchEspnInjuryFeed.mockResolvedValue(null);
  with116();
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  for (const [k, v] of [["CRON_SECRET", ORIG.CRON_SECRET], ["NEXT_PUBLIC_SUPABASE_URL", ORIG.URL], ["SUPABASE_SERVICE_ROLE_KEY", ORIG.KEY]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const runsOf = (kind: string) => db.projection_model_runs.filter((r) => r.kind === kind);
const rowsOf = (runId: unknown) => (db.projection_model_rows ?? []).filter((r) => r.run_id === runId);

describe("GET /api/cron/projection-model", () => {
  it("rejects a request without the cron secret", async () => {
    vi.resetModules();
    const { GET } = await import("../../../../app/api/cron/projection-model/route");
    expect((await GET(makeReq())).status).toBe(401);
    expect(db.projection_model_runs).toEqual([]);
  });

  it("answers 500 until migration 113 is applied", async () => {
    failTable = "projection_model_runs";
    const { status, body } = await run();
    expect(status).toBe(500);
    expect(body.ok).toBe(false);
    expect(h.loadModelInputs).not.toHaveBeenCalled();
  });

  it("Tuesday morning: saves next week's lines with reasons, projects the played weeks afterwards, and grades them", async () => {
    const { status, body } = await run();
    expect(status).toBe(200);
    expect(body.live).toMatchObject({ week: 3, plan: { label: "routine:2026-09-22", kind: "routine" }, saved: true, rows: 9, ruledOut: 1 });

    const [routine] = runsOf("routine");
    expect(routine).toMatchObject({ season: S, week: 3, label: "routine:2026-09-22", window_kickoff_at: null });
    expect((routine.inputs as { ruledOut: Array<{ id: string; why: string }> }).ruledOut).toEqual([
      expect.objectContaining({ id: "LV-TE", why: "Out: plays 0% of the time like this", name: "LV TE", sleeperId: "s-LV-TE" }),
    ]);
    const live = rowsOf(routine.id);
    expect(live).toHaveLength(9);
    expect(live.every((r) => r.kickoff_at === "2026-09-27T17:00:00.000Z" && r.vegas === true && r.stats_alone != null)).toBe(true);
    // Stage 9 (migration 116): each row's chance to play and what it read; nobody listed, so every chance is high.
    expect(live.every((r) => typeof r.p_play === "number" && (r.p_play as number) > 0.9 && (r.availability as { post: boolean }).post === false)).toBe(true);
    expect((routine.model as { availability: { trainedOn: number[] } }).availability.trainedOn.length).toBeGreaterThan(0);
    expect((routine.inputs as { availability: { inactives: unknown } }).availability.inactives).toBeNull(); // no kickoff within 100 min
    expect(db.projection_model_reasons).toHaveLength(9);
    expect(db.projection_model_reasons.every((r) => r.week === 3 && r.run_id === routine.id && (r.reasons as string[]).length > 2)).toBe(true);
    // The model files the run used.
    expect((routine.model as { player: { trainedOn: number[] } }).player.trainedOn.length).toBeGreaterThan(0);

    // Retro: both played weeks, everyone who played (10 each), no reasons stored.
    expect(runsOf("retro").map((r) => r.week).sort()).toEqual([1, 2]);
    for (const r of runsOf("retro")) expect(rowsOf(r.id)).toHaveLength(10);
    expect(db.projection_model_reasons.some((r) => r.week !== 3)).toBe(false);

    // Finals + grades for weeks 1–2: RotoWire's backfill and the retro model.
    expect(body.finals).toMatchObject({ weeks: 2, stale: 2 });
    const finals = db.projection_week_finals;
    expect(new Set(finals.map((f) => `${f.week}|${f.source}`))).toEqual(new Set(["1|sleeper", "1|model_retro", "2|sleeper", "2|model_retro"]));
    expect(finals.find((f) => f.source === "model_retro")).toMatchObject({ final_from: "retro" });
    const grades = db.projection_week_grades;
    expect(grades.map((g) => g.week).sort()).toEqual([1, 2]);
    const graded = grades[0].rows as Array<{ id: string; played: boolean; rookie?: boolean; p: Record<string, number> }>;
    expect(graded).toHaveLength(10);
    expect(graded.every((g) => g.played && g.p.sleeper != null && g.p.model_retro != null && g.p.blend != null)).toBe(true);
    expect(graded.find((g) => g.id === "s-KC-QB")!.rookie).toBe(true);
    expect(grades[0].actuals_at).toBe("2026-09-22T11:40:00Z");
  });

  it("applies the week's calls on players beside the model's own line, and saves again within the hour when a call changes (stage 11)", async () => {
    await run();
    const routine = runsOf("routine")[0];
    expect((routine.inputs as { callsKey: string }).callsKey).toBe("");
    // The user calls KC's WR2 out after the morning save.
    db.projection_player_calls = [{
      season: S, week: 3, player_gsis: "KC-WR2", player_sleeper_id: "s-KC-WR2", player_name: "KC WR2", team: "KC", position: "WR",
      play: "sits", role_of_gsis: null, role_of_name: null, usage: null, note: "coach said so", updated_at: "2026-09-22T12:10:00Z",
    }];
    vi.setSystemTime(TUE_0750_ET + 3_600_000);
    const { body } = await run();
    expect(body.live).toMatchObject({ plan: { label: "calls:2026-09-22T12:50", kind: "calls" }, saved: true, calls: { applied: 1, skipped: 0 } });
    const saved = runsOf("calls")[0];
    expect((saved.inputs as { callsKey: string }).callsKey).toBe("KC-WR2:sits::|");
    expect((saved.inputs as { playerCalls: unknown[] }).playerCalls).toEqual([expect.objectContaining({ id: "KC-WR2", play: "sits", applied: true, skipped: null })]);
    const rows = rowsOf(saved.id);
    const of = (id: string) => rows.find((r) => r.gsis_id === id)!;
    expect(of("KC-WR2").calls).toMatchObject({ play: "sits", fpts: 0, stats: {} });
    const wr1 = of("KC-WR1");
    expect((wr1.calls as { stats: Record<string, number> }).stats.rec_tgt).toBeGreaterThan((wr1.stats as Record<string, number>).rec_tgt);
    // The model's own lines are the morning's (same inputs), the other offense untouched by a receiver's call.
    for (const r of rows) expect(r.stats).toEqual(rowsOf(routine.id).find((x) => x.gsis_id === r.gsis_id)!.stats);
    expect(rows.filter((r) => r.team === "LV").every((r) => r.calls == null)).toBe(true);

    // The next hour, nothing changed: no save.
    vi.setSystemTime(TUE_0750_ET + 2 * 3_600_000);
    const again = await run();
    expect(again.body.live.plan.label).toBeNull();
    expect(runsOf("calls")).toHaveLength(1);
  });

  it("saves the rest of the season and next season once a morning (stage 14)", async () => {
    const { body } = await run();
    // Two weeks in, nobody has the 4 games a next-season line needs: that save is skipped, not written empty.
    expect(body.outlook).toMatchObject({ week: 3, next: { skipped: "no player with a line for 2027 yet" } });
    expect(body.outlook.ros).toBeGreaterThan(0);
    const runs = db.projection_outlook_runs;
    expect(runs.map((r) => [r.season, r.week, r.kind]).sort()).toEqual([[S, 3, "ros"]]);
    const rosRun = runs.find((r) => r.kind === "ros")!;
    const rows = db.projection_outlook_rows.filter((r) => r.kind === "ros");
    expect(rows).toHaveLength(body.outlook.ros);
    // Every row carries the save's stamp, this week's game and the season so far.
    expect(rows.every((r) => r.taken_at === rosRun.taken_at && r.week === 3)).toBe(true);
    const wr = rows.find((r) => r.gsis_id === "KC-WR1")!;
    const data = wr.data as { weeks: { w: number; opp: string; p: number; st: Record<string, number> }[]; played: { g: number; st: Record<string, number> } };
    expect(data.weeks.map((w) => [w.w, w.opp])).toEqual([[3, "LV"]]);
    expect(data.weeks[0].st.rec_tgt).toBeGreaterThan(4);
    expect(data.played).toEqual({ g: 2, st: { rec_tgt: 18, rec: 12, rec_yd: 160, rec_td: 2 } });
    expect(wr).toMatchObject({ sleeper_id: "s-KC-WR1", position: "WR", team: "KC" });
    // The player the report has Out has no game ahead and too few points to keep.
    expect(rows.some((r) => r.gsis_id === "LV-TE" && (r.data as { weeks: unknown[] }).weeks.length > 0)).toBe(false);
    expect((rosRun.info as { through: number; rows: number }).through).toBe(2);

    // The next hour: saved already. The next morning: saved again, the week's rows replaced.
    vi.setSystemTime(TUE_0750_ET + 3_600_000);
    expect((await run()).body.outlook).toEqual({ skipped: "saved in the last 20 hours" });
    vi.setSystemTime(TUE_0750_ET + 24 * 3_600_000);
    const next = await run();
    expect(next.body.outlook.ros).toBe(body.outlook.ros);
    expect(db.projection_outlook_runs).toHaveLength(1);
    expect(db.projection_outlook_rows.filter((r) => r.kind === "ros")).toHaveLength(body.outlook.ros);
    expect(db.projection_outlook_runs.find((r) => r.kind === "ros")!.taken_at).not.toBe(rosRun.taken_at);
  });

  it("skips the outlook before 7 am ET and until migration 120 is applied", async () => {
    vi.setSystemTime(TUE_0750_ET - 2 * 3_600_000);
    expect((await run()).body.outlook).toEqual({ skipped: "before 7 am ET" });
    vi.setSystemTime(TUE_0750_ET);
    failTable = "projection_outlook_runs";
    const { body } = await run();
    expect(body.outlook).toEqual({ skipped: "migration 120 not applied" });
    expect(body.live.saved).toBe(true);
    expect(db.projection_outlook_rows ?? []).toEqual([]);
  });

  it("saves next season alone after the regular season", async () => {
    h.fetchSleeperState.mockResolvedValue({ season: "2026", week: 1, season_type: "post" });
    const { body } = await run();
    expect(body.live).toEqual({ skipped: "not the regular season" });
    expect(body.outlook).toMatchObject({ week: 19, next: { skipped: "no player with a line for 2027 yet" } });
    expect(body.outlook.ros).toBeUndefined();
    expect(db.projection_outlook_runs ?? []).toEqual([]);
  });

  it("projects next season on today's rosters, and from March reads the season just played (stage 15)", async () => {
    // Five games each: enough for a next-season line.
    const five = [1, 2, 3, 4, 5].flatMap((week) => PLAYER_ROWS.filter((r) => r.week === 1).map((r) => ({ ...r, week })));
    h.loadModelInputs.mockImplementation(async (_db: unknown, season: number) => ({
      season, rows: five, games: GAMES, teamRows: TEAM_ROWS, charts: CHARTS, pff: pffRoleIndex([]), ids: [], pffGames: [], ms: 5,
    }));
    h.fetchSleeperState.mockResolvedValue({ season: "2026", week: 1, season_type: "post" });
    const winter = await run();
    expect(winter.body.outlook.next.rows).toBeGreaterThan(0);
    expect(winter.body.outlook.next.assumeGone).toBe(false);
    expect(db.projection_outlook_runs.map((r) => [r.season, r.week, r.kind])).toEqual([[S, 19, "next"]]);
    const saved = db.projection_outlook_rows.filter((r) => r.kind === "next");
    expect(saved).toHaveLength(winter.body.outlook.next.rows);
    expect(saved.every((r) => (r.data as { status: string }).status === "same")).toBe(true);
    expect((db.projection_outlook_runs[0].info as { roster: { assumeGone: boolean; status: Record<string, number> } }).roster).toMatchObject({ assumeGone: false, status: { same: saved.length } });

    // March 10, 2027: the tables' season is 2027 (no games), so 2026 is the season projected forward, on its own inputs.
    vi.setSystemTime(Date.parse("2027-03-10T12:50:00Z"));
    h.fetchSleeperState.mockResolvedValue({ season: "2027", week: 0, season_type: "off" });
    h.loadModelInputs.mockClear();
    const march = await run();
    expect(march.body.season).toBe(2027);
    expect(march.body.outlook).toMatchObject({ week: 19, season: S });
    expect(march.body.outlook.next.assumeGone).toBe(true);
    expect(h.loadModelInputs.mock.calls.map((c) => c[1])).toEqual([S]);
    expect(db.projection_outlook_runs.map((r) => [r.season, r.week, r.kind])).toEqual([[S, 19, "next"]]);
    expect(db.projection_outlook_runs[0].taken_at).toBe("2027-03-10T12:50:00.000Z");
  });

  it("saves a lost season's marks, and keeps them once Sleeper clears the status (startup draft plan M1)", async () => {
    // LV's second receiver: ten games last season, one this season, then injured reserve. Everyone else: five games.
    const one = PLAYER_ROWS.filter((r) => r.week === 1);
    const lostBefore = Array.from({ length: 10 }, (_, i) => ({ ...one.find((r) => r.gsis_id === "LV-WR2")!, season: S - 1, week: i + 1, game_id: `${S - 1}_${i + 1}_LV_KC` }));
    const five = [1, 2, 3, 4, 5].flatMap((week) => one.filter((r) => week === 1 || r.gsis_id !== "LV-WR2").map((r) => ({ ...r, week })));
    h.loadModelInputs.mockImplementation(async (_db: unknown, season: number) => ({
      season, rows: [...lostBefore, ...five], games: GAMES, teamRows: TEAM_ROWS, charts: CHARTS, pff: pffRoleIndex([]), ids: [], pffGames: [], ms: 5,
    }));
    h.fetchSleeperPlayers.mockResolvedValue({ ...DIRECTORY, "s-LV-WR2": { ...DIRECTORY["s-LV-WR2"], injury_status: "IR" } });
    h.fetchSleeperState.mockResolvedValue({ season: "2026", week: 1, season_type: "post" });
    await run();
    const lostRow = () => db.projection_outlook_rows.find((r) => r.kind === "next" && r.gsis_id === "LV-WR2")!.data as { hurt?: boolean; lost?: boolean; baseGames: number; prev?: { games: number } };
    expect(lostRow()).toMatchObject({ hurt: true, lost: true, baseGames: 1, prev: { games: 10 } });
    // A healthy player's row carries neither mark.
    const healthy = db.projection_outlook_rows.find((r) => r.kind === "next" && r.gsis_id === "LV-WR1")!.data as Record<string, unknown>;
    expect(healthy.hurt).toBeUndefined();
    expect(healthy.lost).toBeUndefined();

    // The next morning Sleeper has cleared the status: the mark from the last save stands, and so does his line.
    h.fetchSleeperPlayers.mockResolvedValue(DIRECTORY);
    vi.setSystemTime(TUE_0750_ET + 24 * 3_600_000);
    const first = db.projection_outlook_runs[0].taken_at;
    await run();
    expect(db.projection_outlook_runs[0].taken_at).not.toBe(first);
    expect(lostRow()).toMatchObject({ hurt: true, lost: true, baseGames: 1 });
  });

  it("does nothing new on the next run in the same hour", async () => {
    await run();
    const counts = () => ({ runs: db.projection_model_runs.length, rows: db.projection_model_rows.length, grades: db.projection_week_grades.map((g) => g.built_at) });
    const before = counts();
    const { body } = await run();
    expect(body.live.plan.label).toBeNull();
    expect(body.retro).toEqual({ todo: 0 });
    expect(body.finals).toMatchObject({ stale: 0 });
    expect(counts()).toEqual(before);
    expect(h.loadModelInputs).toHaveBeenCalledTimes(1); // the second run never needed the inputs
  });

  it("regrades a week after a stat correction", async () => {
    await run();
    for (const a of db.nfl_weekly_actuals.filter((r) => r.week === 2)) a.fetched_at = "2026-09-23T11:40:00Z";
    vi.setSystemTime(TUE_0750_ET + 3_600_000);
    const { body } = await run();
    expect(body.finals).toMatchObject({ stale: 1, built: [expect.objectContaining({ week: 2 })] });
    expect(db.projection_week_grades.find((g) => g.week === 2)!.actuals_at).toBe("2026-09-23T11:40:00Z");
  });

  it("saves again 10 minutes before kickoff, with the window it's for", async () => {
    await run();
    vi.setSystemTime(SUN_1250_ET);
    const { body } = await run();
    expect(body.live).toMatchObject({ plan: { label: "pre_kickoff:2026-09-27T17:00:00.000Z", kind: "pre_kickoff" }, saved: true, rows: 9 });
    expect(runsOf("pre_kickoff")[0]).toMatchObject({ window_kickoff_at: "2026-09-27T17:00:00.000Z" });
    // The reasons now come from the newer save.
    const pre = runsOf("pre_kickoff")[0];
    expect(db.projection_model_reasons.every((r) => r.run_id === pre.id)).toBe(true);
  });

  it("after the inactives (ESPN), rules out the inactive and reads everyone else on the team as active", async () => {
    vi.setSystemTime(SUN_1250_ET);
    h.fetchEspnInjuryFeed.mockResolvedValue({
      injuries: [{ injuries: [{
        status: "Out", date: "2026-09-27T15:31Z", details: { fantasyStatus: { abbreviation: "INACTIVE" } },
        athlete: { team: { abbreviation: "KC" }, links: [{ href: "https://www.espn.com/nfl/player/_/id/4001/kc-wr2" }] },
      }] }],
    });
    const { body } = await run();
    expect(body.live).toMatchObject({ plan: { kind: "pre_kickoff" }, saved: true, rows: 8 });
    const [pre] = runsOf("pre_kickoff");
    const inputs = pre.inputs as { ruledOut: Array<{ id: string; why: string }>; availability: { inactives: { teams: string[]; out: number } } };
    expect(inputs.ruledOut).toContainEqual(expect.objectContaining({ id: "KC-WR2", why: "inactive" }));
    expect(inputs.availability.inactives).toEqual({ teams: ["KC"], out: 1 });
    const rows = rowsOf(pre.id);
    // KC's actives read the fitted active rate; LV's list isn't out, so its players keep the pre-inactives chance.
    expect(rows.filter((r) => r.team === "KC").every((r) => (r.availability as { post: boolean }).post)).toBe(true);
    expect(rows.filter((r) => r.team === "LV").every((r) => !(r.availability as { post: boolean }).post)).toBe(true);
  });

  it("saves the rows without the chance to play until migration 116 is applied", async () => {
    without116();
    const { body } = await run();
    expect(body.live).toMatchObject({ saved: true, rows: 9 });
    const rows = rowsOf(runsOf("routine")[0].id);
    expect(rows.every((r) => !("p_play" in r) && !("availability" in r))).toBe(true);
  });

  it("never saves a game that has kicked off", async () => {
    vi.setSystemTime(SUN_1250_ET);
    h.fetchWeekSchedule.mockImplementation(async (_s: number, week: number) =>
      week === 3 ? { KC: { kickoffAt: KICKOFF, state: "Upcoming" }, LV: { kickoffAt: KICKOFF, state: "Live" } } : null);
    const { body } = await run();
    expect(body.live).toMatchObject({ saved: true, rows: 0, teamGames: 0 });
  });

  it("waits on PFF before projecting a played week afterwards", async () => {
    db.nfl_pff_games = [{ season: 2025, week: 18, fetched_at: null }, { season: 2026, week: 1, fetched_at: "2026-09-15T00:00:00Z" }];
    const { body } = await run();
    expect(runsOf("retro")).toEqual([]);
    expect(body.retro.waitingOnPff).toEqual([{ week: 1, pffRead: 0 }, { week: 2, pffRead: 0.5 }]);
    // The finals go ahead with RotoWire alone; the retro model joins them once it's saved (a newer save → rebuilt).
    expect(new Set(db.projection_week_finals.map((f) => f.source))).toEqual(new Set(["sleeper"]));
  });

  it("outside the regular season skips the live save but still grades finished weeks", async () => {
    h.fetchSleeperState.mockResolvedValue({ season: "2026", week: 1, season_type: "post" });
    const { body } = await run();
    expect(body.live).toEqual({ skipped: "not the regular season" });
    expect(runsOf("routine")).toEqual([]);
    expect(db.projection_week_grades).toHaveLength(2);
  });
});
