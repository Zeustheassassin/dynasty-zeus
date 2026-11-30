// ============================================================
// Cron — the projection model's NFL data (stage 2 of the 2026-11-29
// prediction-model plan; tables in migration 112).
// ============================================================
// Hourly at :20, September–February (vercel.json). Two parts:
//   1. nflverse (06 and 18 h Eastern, or whenever this season's games
//      aren't saved yet): schedule + lines, the id crosswalk, player games
//      (stats + snaps + play-by-play extras), team games (box + pace),
//      injury reports (with the practice log), depth charts. The current
//      season every time; the previous season once, while its tables are
//      empty.
//   2. weather (every run; stage 8, migration 115): Open-Meteo's forecast
//      for this season's games ≤ 8 days out whose weather reaches the field
//      (every 3 h, hourly in the last 12 h; one request for all stadiums),
//      and the archive for games played without one (a few stadiums a run).
//      Skipped with a note until migration 115 is applied.
//   3. PFF (every run, with the time left): each game's nine reports 36 h
//      after kickoff and once more 5 days after, newest first, previous
//      season included, leaving 40 reads a minute for the app's own PFF use.
// Builders: lib/nflverse/ingest.ts (shared with the offline history script).
// Auth: Authorization: Bearer ${CRON_SECRET} (verifyCron). Writes with the
// service-role client; the tables are read-only for signed-in users.
// ============================================================

import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "../../../../lib/supabaseAdmin";
import { logger } from "../../../../lib/logger";
import { verifyCron } from "../../../../lib/server/verifyCron";
import { selectAll } from "../../../../lib/supabasePages";
import { loadNflverseTable, NFLVERSE_FILES } from "../../../../lib/server/nflverse";
import { PffError } from "../../../../lib/pff/client";
import { createModelPffClient, fetchPffGameReports, fetchPffWeekGames } from "../../../../lib/pff/nflGames";
import {
  isFinalPffRead, matchPffGame, PFF_FIRST_READ_AFTER_MS, pffGamesDue, type PffGameState,
} from "../../../../lib/pff/nflGameRows";
import { easternClock } from "../../../../lib/projections/sourceRows";
import { NFL_STADIUMS } from "../../../../lib/weather/nflStadiums";
import { fetchArchive, fetchForecast } from "../../../../lib/weather/openMeteo";
import {
  archiveDue, dateSpan, forecastDue, weatherRow, weatherStadium, type GameWeatherRow, type SavedWeather, type WeatherGame,
} from "../../../../lib/projections/weatherRows";
import { PBP_COLUMNS, pbpGameAggregates } from "../../../../lib/nflverse/pbp";
import {
  gamesFromTable, injuriesFromTable, playerIdsFromRosters, playerWeeksFromTable, snapCountsFromTable, teamWeeksFromTable,
  weeklyDepthCharts, type NflGame, type PlayerIds,
} from "../../../../lib/nflverse/weekly";
import {
  buildInjuryRows, buildPlayerGameRows, buildTeamGameRows, currentNflWeek, modelDataSeasons, NFLVERSE_HOURS_ET,
  pffWeeksToRegister, toDepthChartRows, toGameLineRows, toGameRows, toPffRows, toPlayerIdRows, type PracticeLogEntry,
} from "../../../../lib/nflverse/ingest";

const log = logger("cron/nfl-data");

export const maxDuration = 300;

/** No new PFF game is started past this point of the run (a game is nine reads, and one wait for the PFF minute to reset can add 65 s). */
const RUN_BUDGET_MS = 200_000;
const UPSERT_BATCH = 500;
/** PFF week lists read per run (one read each). */
const PFF_WEEKS_PER_RUN = 6;
/** Stadiums whose played games get archive weather per run (one request each). */
const ARCHIVE_STADIUMS_PER_RUN = 8;

type Admin = NonNullable<ReturnType<typeof getSupabaseAdmin>>;

/** Upserts in batches; `stampColumn` (updated_at by default) is set to now on every row. */
async function upsertAll(
  supabase: Admin, table: string, rows: readonly object[], onConflict: string, stampColumn: string | null = "updated_at"
): Promise<number> {
  const stamp = new Date().toISOString();
  for (let i = 0; i < rows.length; i += UPSERT_BATCH) {
    const batch = rows.slice(i, i + UPSERT_BATCH).map((r) => (stampColumn ? { ...r, [stampColumn]: stamp } : r));
    const { error } = await supabase.from(table).upsert(batch, { onConflict });
    if (error) throw new Error(`${table} upsert failed at row ${i}: ${error.message}`);
  }
  return rows.length;
}

async function hasSeasonRows(supabase: Admin, table: string, season: number): Promise<boolean> {
  const { count, error } = await supabase.from(table).select("season", { count: "exact", head: true }).eq("season", season);
  if (error) throw new Error(`${table} count failed (migration 112 applied?): ${error.message}`);
  return (count ?? 0) > 0;
}

/** Runs one step; a failure is logged and reported, and the run goes on. */
async function step<T>(summary: Record<string, unknown>, name: string, fn: () => Promise<T>): Promise<T | null> {
  try {
    const result = await fn();
    summary[name] = result;
    return result;
  } catch (err) {
    log.error(`step ${name} failed`, { err: String(err) });
    summary[name] = { error: String(err) };
    return null;
  }
}

// ── Part 1: nflverse ─────────────────────────────────────────

async function loadSeasonData(supabase: Admin, season: number, games: readonly NflGame[], ids: Map<string, PlayerIds>, live: { week: number; today: string } | null) {
  const seasons = new Set([season]);
  const out: Record<string, unknown> = {};

  const [weeksT, snapsT, teamT, pbpT] = await Promise.all([
    loadNflverseTable(NFLVERSE_FILES.playerWeek(season)),
    loadNflverseTable(NFLVERSE_FILES.snapCounts(season)),
    loadNflverseTable(NFLVERSE_FILES.teamWeek(season)),
    loadNflverseTable(NFLVERSE_FILES.pbp(season), PBP_COLUMNS),
  ]);
  const pbp = pbpGameAggregates(pbpT);
  const playerRows = buildPlayerGameRows({
    weeks: playerWeeksFromTable(weeksT), snaps: snapCountsFromTable(snapsT), pbpPlayers: pbp.players, ids, seasons,
  });
  out.playerGames = await upsertAll(supabase, "nfl_player_games", playerRows, "season,week,gsis_id");
  const teamRows = buildTeamGameRows({ games, teamWeeks: teamWeeksFromTable(teamT), pbpTeams: pbp.teams, seasons });
  out.teamGames = await upsertAll(supabase, "nfl_team_games", teamRows, "game_id,team");

  // Injuries: every saved log of the season goes back in (an upsert without it would erase it).
  const saved = await selectAll<{ week: number; gsis_id: string; practice_log: PracticeLogEntry[] }>((from, to) =>
    supabase.from("nfl_injury_reports").select("week, gsis_id, practice_log").eq("season", season).range(from, to));
  const existingLogs = new Map(saved.map((r) => [`${season}|${r.week}|${r.gsis_id}`, r.practice_log]));
  const injuryRows = buildInjuryRows({
    reports: injuriesFromTable(await loadNflverseTable(NFLVERSE_FILES.injuries(season))), ids, seasons, existingLogs,
    today: live?.today ?? "", logFromWeek: live ? { season, week: Math.max(1, live.week - 1) } : null,
  });
  out.injuries = await upsertAll(supabase, "nfl_injury_reports", injuryRows, "season,week,gsis_id");

  // Depth charts: weeks not saved yet, and (live) last week on.
  const have = await selectAll<{ week: number; team: string }>((from, to) =>
    supabase.from("nfl_depth_charts").select("week, team").eq("season", season).range(from, to));
  const haveKeys = new Set(have.map((r) => `${r.week}|${r.team}`));
  const charts = toDepthChartRows(weeklyDepthCharts(await loadNflverseTable(NFLVERSE_FILES.depthCharts(season)), games), seasons)
    .filter((c) => !haveKeys.has(`${c.week}|${c.team}`) || (live != null && c.week >= live.week - 1));
  out.depthCharts = await upsertAll(supabase, "nfl_depth_charts", charts, "season,week,team");
  return out;
}

async function runNflverse(supabase: Admin, now: number, current: number, previous: number, summary: Record<string, unknown>) {
  const scheduleT = await loadNflverseTable(NFLVERSE_FILES.schedule());
  const allGames = gamesFromTable(scheduleT, new Set([previous, current]));
  const regGames = (s: number) => allGames.filter((g) => g.season === s && g.gameType === "REG");
  const today = easternClock(now).date;
  summary.schedule = {
    games: await upsertAll(supabase, "nfl_games", toGameRows(allGames), "game_id"),
    // Twice a day into one row a day: the evening read replaces the morning one.
    lines: await upsertAll(supabase, "nfl_game_lines", toGameLineRows(allGames, today, now), "game_id,taken_on", "taken_at"),
  };

  const ids = new Map<string, PlayerIds>();
  for (const s of [previous, current]) {
    try {
      playerIdsFromRosters(await loadNflverseTable(NFLVERSE_FILES.rosters(s)), ids);
    } catch (err) {
      log.warn("roster file not read", { season: s, err: String(err) });
    }
  }
  summary.ids = await upsertAll(supabase, "nfl_player_ids", toPlayerIdRows(ids), "gsis_id");

  const week = currentNflWeek(allGames, current, now);
  if (regGames(current).length && week != null) {
    await step(summary, `season${current}`, () => loadSeasonData(supabase, current, regGames(current), ids, { week, today }));
  }
  // The previous season once: its depth charts are the last table loadSeasonData writes.
  if (!(await hasSeasonRows(supabase, "nfl_depth_charts", previous))) {
    await step(summary, `season${previous}`, () => loadSeasonData(supabase, previous, regGames(previous), ids, null));
  }
}

// ── Part 2: weather ──────────────────────────────────────────

async function runWeather(supabase: Admin, season: number): Promise<Record<string, unknown>> {
  const { data: saved, error } = await supabase.from("nfl_game_weather").select("game_id, source, fetched_at").eq("season", season);
  if (error) {
    if (/nfl_game_weather|does not exist|schema cache/i.test(error.message)) return { skipped: "migration 115 not applied" };
    throw new Error(`nfl_game_weather read failed: ${error.message}`);
  }
  const games = await selectAll<WeatherGame>((from, to) =>
    supabase.from("nfl_games").select("game_id, season, week, kickoff_at, stadium_id, roof").eq("season", season).order("game_id").range(from, to));
  const now = Date.now();
  const fetchedAt = new Date(now).toISOString();
  const rows: GameWeatherRow[] = [];
  const out: Record<string, unknown> = {};

  // Forecasts: one request, every due game's stadium.
  const due = forecastDue(games, (saved ?? []) as SavedWeather[], now);
  const span = dateSpan(due);
  if (due.length && span) {
    const stadiums = [...new Set(due.map((g) => weatherStadium(g)!))];
    const series = await fetchForecast(stadiums.map((id) => ({ latitude: NFL_STADIUMS[id].lat, longitude: NFL_STADIUMS[id].lon })), span.start, span.end);
    const byStadium = new Map(stadiums.map((id, i) => [id, series[i]]));
    for (const g of due) {
      const r = weatherRow(g, "forecast", byStadium.get(weatherStadium(g)!) ?? { time: [] }, fetchedAt);
      if (r) rows.push(r);
    }
  }
  out.forecast = { due: due.length, saved: rows.length };

  // The archive: games played without a forecast, a few stadiums a run.
  const old = archiveDue(games, (saved ?? []) as SavedWeather[], now);
  const byStadium = new Map<string, WeatherGame[]>();
  for (const g of old) {
    const id = weatherStadium(g)!;
    (byStadium.get(id) ?? byStadium.set(id, []).get(id)!).push(g);
  }
  let archived = 0;
  for (const [id, list] of [...byStadium].slice(0, ARCHIVE_STADIUMS_PER_RUN)) {
    const s = dateSpan(list);
    if (!s) continue;
    const [hourly] = await fetchArchive([{ latitude: NFL_STADIUMS[id].lat, longitude: NFL_STADIUMS[id].lon }], s.start, s.end);
    for (const g of list) {
      const r = weatherRow(g, "archive", hourly ?? { time: [] }, fetchedAt);
      if (r) { rows.push(r); archived++; }
    }
  }
  out.archive = { due: old.length, saved: archived, stadiumsLeft: Math.max(0, byStadium.size - ARCHIVE_STADIUMS_PER_RUN) };
  out.rows = await upsertAll(supabase, "nfl_game_weather", rows, "game_id", null);
  return out;
}

// ── Part 3: PFF ──────────────────────────────────────────────

interface GameDbRow { game_id: string; season: number; week: number; kickoff_at: string | null; away_team: string; home_team: string; pff_game_id: number | null }
interface PffGameDbRow { pff_game_id: number; season: number; week: number; kickoff_at: string | null; fetched_at: string | null; final: boolean }

async function runPff(supabase: Admin, started: number, seasons: number[]): Promise<Record<string, unknown>> {
  const client = createModelPffClient();
  if (!client) return { skipped: "PFF_API_KEY not set" };
  const now = Date.now();

  const games = (await selectAll<GameDbRow>((from, to) =>
    supabase.from("nfl_games").select("game_id, season, week, kickoff_at, away_team, home_team, pff_game_id").in("season", seasons).range(from, to)))
    .map((g) => ({
      gameId: g.game_id, season: g.season, week: g.week, kickoffAt: g.kickoff_at ? Date.parse(g.kickoff_at) : null,
      awayTeam: g.away_team, homeTeam: g.home_team, pffGameId: g.pff_game_id,
    }));
  let state = await selectAll<PffGameDbRow>((from, to) =>
    supabase.from("nfl_pff_games").select("pff_game_id, season, week, kickoff_at, fetched_at, final").in("season", seasons).range(from, to));

  // Register the PFF games of weeks that have finished games.
  const registered = new Set(state.map((g) => `${g.season}|${g.week}`));
  const registeredWeeks: string[] = [];
  for (const { season, week } of pffWeeksToRegister(games, registered, now, PFF_FIRST_READ_AFTER_MS, PFF_WEEKS_PER_RUN)) {
    const pffGames = await fetchPffWeekGames(client, season, week);
    const rows = pffGames.map((p) => {
      const g = matchPffGame(p, season, week, games);
      const kickoff = g?.kickoffAt ?? (p.start ? Date.parse(p.start) : null);
      return {
        pff_game_id: p.id, season, week, game_id: g?.gameId ?? null, away_team: g?.awayTeam ?? null, home_team: g?.homeTeam ?? null,
        kickoff_at: kickoff != null && Number.isFinite(kickoff) ? new Date(kickoff).toISOString() : null,
      };
    });
    if (rows.length) {
      // ignoreDuplicates: never reset fetched_at / final of a game already read.
      const { error } = await supabase.from("nfl_pff_games").upsert(rows, { onConflict: "pff_game_id", ignoreDuplicates: true });
      if (error) throw new Error(`nfl_pff_games insert failed: ${error.message}`);
    }
    registeredWeeks.push(`${season}-${week}:${rows.length}`);
  }
  if (registeredWeeks.length) {
    state = await selectAll<PffGameDbRow>((from, to) =>
      supabase.from("nfl_pff_games").select("pff_game_id, season, week, kickoff_at, fetched_at, final").in("season", seasons).range(from, to));
  }

  const byPff = new Map((await selectAll<{ gsis_id: string; pff_id: number }>((from, to) =>
    supabase.from("nfl_player_ids").select("gsis_id, pff_id").not("pff_id", "is", null).range(from, to)))
    .map((r) => [r.pff_id, r.gsis_id]));

  const due = pffGamesDue(state.map((g): PffGameState => ({
    pffGameId: g.pff_game_id, season: g.season, week: g.week, kickoffAt: g.kickoff_at ? Date.parse(g.kickoff_at) : null,
    fetchedAt: g.fetched_at ? Date.parse(g.fetched_at) : null, final: g.final,
  })), now);

  const read: string[] = [];
  let stopped: string | null = null;
  for (const g of due) {
    if (Date.now() - started > RUN_BUDGET_MS) { stopped = "time"; break; }
    try {
      const reports = await fetchPffGameReports(client, g.pffGameId);
      const rows = Object.entries(reports).flatMap(([report, list]) => toPffRows(g, report, list, byPff));
      // No updated_at on this table (migration 112): the stamp would fail every save.
      await upsertAll(supabase, "nfl_pff_player_games", rows, "pff_game_id,report,pff_player_id", null);
      const readAt = Date.now();
      const { error } = await supabase.from("nfl_pff_games").update({
        fetched_at: new Date(readAt).toISOString(), final: isFinalPffRead(g.kickoffAt, readAt),
        reports: Object.fromEntries(Object.entries(reports).map(([k, v]) => [k, v.length])),
      }).eq("pff_game_id", g.pffGameId);
      if (error) throw new Error(`nfl_pff_games update failed: ${error.message}`);
      read.push(`${g.season}-${g.week}:${g.pffGameId}`);
    } catch (err) {
      log.warn("PFF game not read", { pffGameId: g.pffGameId, err: String(err) });
      if (err instanceof PffError && err.status === 429) { stopped = "budget"; break; }
    }
  }
  return { registeredWeeks, due: due.length, read: read.length, games: read.slice(0, 40), stopped };
}

export async function GET(req: NextRequest): Promise<Response> {
  const unauthorized = verifyCron(req, log);
  if (unauthorized) return unauthorized;
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    log.error("Supabase service-role env vars not configured");
    return NextResponse.json({ error: "Server misconfiguration" }, { status: 500 });
  }

  const started = Date.now();
  const { current, previous } = modelDataSeasons(new Date(started));
  const summary: Record<string, unknown> = { current, previous };

  let currentSaved: boolean;
  try {
    currentSaved = await hasSeasonRows(supabase, "nfl_games", current);
  } catch (err) {
    log.error("nfl_games read failed", { err: String(err) });
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
  const hour = easternClock(started).hour;
  if (!currentSaved || (NFLVERSE_HOURS_ET as readonly number[]).includes(hour)) {
    await step(summary, "nflverse", async () => {
      const part: Record<string, unknown> = {};
      await runNflverse(supabase, started, current, previous, part);
      return part;
    });
  }
  await step(summary, "weather", () => runWeather(supabase, current));
  await step(summary, "pff", () => runPff(supabase, started, [current, previous]));

  return NextResponse.json({ ok: true, ms: Date.now() - started, ...summary });
}
