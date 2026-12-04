// ============================================================
// Cron — the projection model's shadow run (stage 6 of the 2026-11-29
// prediction-model plan; tables in migration 113).
// ============================================================
// Hourly at :50 through the season (vercel.json), ten minutes after the
// outside-source saves (projection-snapshots at :40). Three steps, each
// logged and reported on its own so one failing doesn't stop the others:
//   1. live save: the week whose games are next, on the snapshot cron's
//      clock (planSnapshotRun) but daily: a routine save every morning
//      (07–08 ET) and a pre-kickoff save 5–65 min before each kickoff.
//      The model (teamLayer.json + playerLayer.json) runs on Supabase's
//      nflverse + PFF rows; who suits up = lib/projections/modelRun.ts
//      liveTeamGames (Sleeper's team and designations, the week's injury
//      report, the depth chart). Only games that haven't kicked off are
//      saved, so every saved line was made before its game. The opposing
//      defense's tilts by alignment are in every line (stage 7); the
//      user's CB shadow calls for the week (migration 114) add a second
//      line on the receivers they cover (projection_model_rows.calls),
//      the model's own line left as it is.
//      Stage 9 (migration 116): who suits up reads the availability model
//      (models/availability.json): each player's chance to play from the
//      week's injury report (status, last practice, injury type), last
//      week's report and the games he just missed; once a team's inactives
//      are out (ESPN's feed, read from 100 min before a kickoff), inactive =
//      out and everyone else active (the pre-kickoff save = the post-
//      inactives refresh). Each line is given he plays, mixed over who else
//      might sit; projection_model_rows.p_play / availability hold the
//      chance (saved once 116 is applied; until then the rows go without).
//      Stage 11 (migration 118): the user's calls on players (plays / sits,
//      takes a teammate's role, more / less work; lib/projections/
//      playerCalls.ts) project the games they touch a second time, CB
//      shadows included, and each row's line with every call is saved in
//      projection_model_rows.calls beside the model's own. A call made or
//      cleared after the week's latest save (the calls' signature differs
//      from the one it read) makes a "calls" save on the next hourly run,
//      so it shows up within the hour.
//      Stage 8 (migration 115): the team layer reads each game's weather
//      (the saved forecast ≤ 7 days out, the stadium's climate beyond), the
//      starting QB's own profile (the QB who suits up: a backup when the
//      starter is out) and the play-caller (built-in table + the user's
//      rows); the reasons say what each adds.
//   2. retro: each played week once, projected from the games before it
//      with who played known (the backtest's version), after PFF has read
//      97% of the games before it (the share regression reads routes).
//   3. finals + grades: each finished week with real stats: every source's
//      last save before each player's kickoff (outside sources and the
//      model) → projection_week_finals, and the graded rows →
//      projection_week_grades; rebuilt when Sleeper's stats are re-pulled
//      (stat corrections), a newer save lands for the week, or the graded
//      rows' layout changes (GRADE_VERSION: stage 11 added the model's
//      saved ranges and "model + your calls").
//   4. outlook (stage 14, migration 120): once a morning (and again only if
//      the day's save is missing), the rest of the season (every game still
//      ahead with its real opponent: lib/projections/restOfSeason.ts) and
//      next season (per-game line and expected games for every veteran:
//      nextSeason.ts) → projection_outlook_runs / _rows, one save per as-of
//      week (a morning's save replaces the week's earlier one). After the
//      regular season only next season is saved.
// Auth: Authorization: Bearer ${CRON_SECRET} (verifyCron). Writes with the
// service-role client; the tables are read-only for signed-in users.
// ============================================================

import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "../../../../lib/supabaseAdmin";
import { logger } from "../../../../lib/logger";
import { verifyCron } from "../../../../lib/server/verifyCron";
import { selectAll } from "../../../../lib/supabasePages";
import { fetchEspnInjuryFeed, fetchSleeperPlayers, fetchSleeperState, fetchWeekSchedule } from "../../../../lib/server/projectionSources";
import { loadContextSources, loadEspnIds, loadInjuryReport, loadModelInputs, type LoadedContext, type LoadedModelInputs } from "../../../../lib/server/modelInputs";
import { INACTIVES_FROM_MS, readInactives, type Inactives } from "../../../../lib/projections/inactives";
import type { AvailabilityModel } from "../../../../lib/projections/availability";
import availabilityJson from "../../../../lib/projections/models/availability.json";
import { RANGES_MODEL } from "../../../../lib/projections/rangesModel";
import { loadShadowCalls, type LoadedShadowCalls } from "../../../../lib/server/shadowCalls";
import { loadPlayerCalls, type LoadedPlayerCalls } from "../../../../lib/server/playerCalls";
import { modelDataSeasons } from "../../../../lib/nflverse/ingest";
import { planSnapshotRun, upcomingKickoffs } from "../../../../lib/projections/sourceRows";
import {
  addCallLines, liveTeamGames, PFF_READY_SHARE, pffReadShare, prepareModel, projectWeek, retroTeamGames, weekFullyLoaded, withLiveStarters,
  type LiveWeekInput, type ModelContext, type ModelPlayerRow, type TeamRunSummary,
} from "../../../../lib/projections/modelRun";
import {
  finalTableRows, GRADE_VERSION, gradeRows, gradeStale, newestSave, weekFinals, type ActualLine, type ModelRowLite, type ModelRunMeta,
} from "../../../../lib/projections/weekFinals";
import type { SnapshotMeta, SnapshotRow } from "../../../../lib/projections/snapshotFinals";
import type { PlayerLayerModel } from "../../../../lib/projections/playerLayer";
import type { TeamLayerModel } from "../../../../lib/projections/teamLayer";
import type { ContextHistory } from "../../../../lib/projections/teamContext";
import type { WeatherClimate } from "../../../../lib/projections/weather";
import { projectRestOfSeason } from "../../../../lib/projections/restOfSeason";
import { isReserveStatus, projectNextSeasonRows, rosterContext, type NextSeasonModel, type NextSeasonRoster } from "../../../../lib/projections/nextSeason";
import { rookieTeamContext, type RookieModel } from "../../../../lib/projections/rookieModel";
import { allRookieRooms, draftedClass, rookieClassRows, type RookieRooms } from "../../../../lib/projections/rookieClass";
import rookiesJson from "../../../../lib/projections/models/rookies.json";
import rookieWeeklyJson from "../../../../lib/projections/models/rookieWeekly.json";
import type { RookieWeeklyModel } from "../../../../lib/projections/rookieWeekly";
import type { DraftPickRow } from "../../../../lib/nflDraft";
import { loadDraftYear } from "../../../../lib/cfd/draftPicks";
import { getCfdReader } from "../../../../lib/cfd/client";
import { nflDraftDay, nflDraftEnd } from "../../../../lib/helpers/draftClass";
import { cellInt, cellNum, cellStr, columnOrNull } from "../../../../lib/nflverse/table";
import { normalizeRookieName } from "../../../../lib/helpers/formatting";
import { freeAgentsAssumedGone } from "../../../../lib/projections/offseason";
import type { PffRoleIndex } from "../../../../lib/projections/pffRoles";
import type { PlayerGameRow } from "../../../../lib/nflverse/ingest";
import { loadRosterFacts } from "../../../../lib/server/nextSeasonRoster";
import type { NextSeasonRow, RosRow, SeasonSimModel } from "../../../../lib/projections/outlook";
import { playerDurabilityTag } from "../../../../lib/projections/durability";
import { modelPosition } from "../../../../lib/projections/playerLayer";
import seasonSimJson from "../../../../lib/projections/models/seasonSim.json";
import nextSeasonJson from "../../../../lib/projections/models/nextSeason.json";
import teamLayerJson from "../../../../lib/projections/models/teamLayer.json";
import playerLayerJson from "../../../../lib/projections/models/playerLayer.json";
import contextHistoryJson from "../../../../lib/projections/models/contextHistory.json";
import weatherClimateJson from "../../../../lib/projections/models/weatherClimate.json";

const log = logger("cron/projection-model");

export const maxDuration = 300;

/** No new finished week is graded past this point of the run. */
const RUN_BUDGET_MS = 220_000;
const INSERT_BATCH = 500;
/** The model saves every morning (the outside sources: Tue / Wed / Fri / Sun). */
const MODEL_ROUTINE_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

const TEAM_MODEL = teamLayerJson as unknown as TeamLayerModel;
const PLAYER_MODEL = playerLayerJson as unknown as PlayerLayerModel;
const CONTEXT_HISTORY = contextHistoryJson as unknown as ContextHistory;
const WEATHER_CLIMATE = weatherClimateJson as unknown as WeatherClimate;
const AVAILABILITY = availabilityJson as unknown as AvailabilityModel;
const SEASON_SIM = seasonSimJson as unknown as SeasonSimModel;
const NEXT_SEASON = nextSeasonJson as unknown as NextSeasonModel;
/** Stage 16: the rookie model (the class that was just drafted, in the next-season save) and the factors on this
 *  season's rookies' weekly lines. */
const ROOKIES = rookiesJson as unknown as RookieModel;
const ROOKIE_WEEKLY = rookieWeeklyJson as unknown as RookieWeeklyModel;
/** The outlook is saved again once the newest save is this old (a morning's save, then nothing until the next). */
const OUTLOOK_EVERY_MS = 20 * 3600_000;
/** …and not before this hour (US Eastern): after the morning's weekly save and the overnight data pulls. */
const OUTLOOK_FROM_HOUR_ET = 7;
const OUTLOOK_BATCH = 200;
const MODEL_INFO = {
  team: { builtAt: TEAM_MODEL.builtAt, trainedOn: TEAM_MODEL.trainedOn, context: TEAM_MODEL.context?.groups ?? [] },
  player: {
    builtAt: PLAYER_MODEL.builtAt, trainedOn: PLAYER_MODEL.trainedOn, shareFit: Object.keys(PLAYER_MODEL.shareFit ?? {}), defense: !!PLAYER_MODEL.defense,
    tdScale: !!PLAYER_MODEL.tdMix.scale,
  },
  // heldBack (stage 10b): the lines hold a share back for players the live list misses (which runs did, for the report card).
  availability: { builtAt: AVAILABILITY.builtAt, trainedOn: AVAILABILITY.trainedOn, heldBack: !!AVAILABILITY.unlisted },
  // Stage 16: rookies' weekly lines carry the draft-round factor (which runs did, for the report card).
  rookieWeekly: { builtAt: ROOKIE_WEEKLY.builtAt },
};

type Admin = NonNullable<ReturnType<typeof getSupabaseAdmin>>;
type Prepared = { inputs: LoadedModelInputs; ctx: ModelContext; context: LoadedContext["notes"] };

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

// ── Saving a run ─────────────────────────────────────────────

interface RunRecord {
  season: number;
  week: number;
  label: string;
  /** "calls" (stage 11): an extra save because the week's calls changed since its latest save. */
  kind: "routine" | "pre_kickoff" | "retro" | "calls";
  window_kickoff_at: string | null;
  inputs: Record<string, unknown>;
  teams: TeamRunSummary[];
}

/** `withCalls`: the run has a call (migration 114 is there), so every row carries the calls column. `withAvailability`:
 *  migration 116's p_play / availability columns are there. `withRange`: migration 117's range column is. */
const rowRecord = (runId: string, p: ModelPlayerRow, withCalls: boolean, withAvailability: boolean, withRange: boolean) => ({
  run_id: runId, gsis_id: p.gsis, sleeper_id: p.sleeperId, name: p.name, position: p.pos, team: p.team, opponent: p.opponent,
  game_id: p.gameId, kickoff_at: p.kickoffAt, tier: p.tier, fpts: p.fpts, stats: p.stats, stats_alone: p.statsAlone,
  vegas: p.vegas, pff_behind: p.pffBehind, ...(withCalls ? { calls: p.calls } : {}),
  ...(withAvailability ? { p_play: p.pPlay, availability: p.availability } : {}),
  ...(withRange ? { range: p.range } : {}),
});

/** Migration 117 applied: projection_model_rows has range (checked once per run, like the availability columns). */
let rangeColumn: Promise<boolean> | null = null;
const hasRangeColumn = (db: Admin) => (rangeColumn ??= (async () => {
  const { error } = await db.from("projection_model_rows").select("range").limit(1);
  return !error;
})());

/** Migration 116 applied: projection_model_rows has p_play (checked once per run: GET clears it, a warm instance
 *  sees the migration as soon as it's applied). */
let availabilityColumns: Promise<boolean> | null = null;
const hasAvailabilityColumns = (db: Admin) => (availabilityColumns ??= (async () => {
  const { error } = await db.from("projection_model_rows").select("p_play").limit(1);
  return !error;
})());

/** One run and its rows; a label already saved (another run got there first) writes nothing. */
async function insertRun(db: Admin, run: RunRecord, players: readonly ModelPlayerRow[]): Promise<{ saved: boolean; rows: number }> {
  const withCalls = players.some((p) => p.calls);
  const withAvailability = players.some((p) => p.availability) && await hasAvailabilityColumns(db);
  const withRange = players.some((p) => p.range) && await hasRangeColumn(db);
  const { data, error } = await db
    .from("projection_model_runs")
    .upsert({ ...run, model: MODEL_INFO }, { onConflict: "season,week,label", ignoreDuplicates: true })
    .select("id");
  if (error) throw new Error(`projection_model_runs insert failed: ${error.message}`);
  const id = Array.isArray(data) && data[0]?.id;
  if (!id) return { saved: false, rows: 0 };
  let written = 0;
  for (let i = 0; i < players.length; i += INSERT_BATCH) {
    const { error: rowErr } = await db.from("projection_model_rows").insert(players.slice(i, i + INSERT_BATCH).map((p) => rowRecord(id, p, withCalls, withAvailability, withRange)));
    if (rowErr) {
      log.error("projection_model_rows insert failed", { label: run.label, batchStart: i, err: rowErr.message });
      continue;
    }
    written += Math.min(INSERT_BATCH, players.length - i);
  }
  // Each player's latest reasons for the week (the last save before his kickoff ends up holding his final's).
  const reasons = players.filter((p) => p.reasons.length > 0).map((p) => ({
    season: run.season, week: run.week, gsis_id: p.gsis, sleeper_id: p.sleeperId, run_id: id, taken_at: new Date().toISOString(), reasons: p.reasons,
  }));
  for (let i = 0; i < reasons.length; i += INSERT_BATCH) {
    const { error: reasonErr } = await db.from("projection_model_reasons").upsert(reasons.slice(i, i + INSERT_BATCH), { onConflict: "season,week,gsis_id" });
    if (reasonErr) log.error("projection_model_reasons upsert failed", { label: run.label, batchStart: i, err: reasonErr.message });
  }
  return { saved: true, rows: written };
}

// ── 1. The live save ─────────────────────────────────────────

type Directory = Awaited<ReturnType<typeof fetchSleeperPlayers>>;

async function runLive(db: Admin, season: number, stateWeek: number, context: () => Promise<Prepared>, sleeperDirectory: () => Promise<Directory>) {
  let week = stateWeek;
  let schedule = await fetchWeekSchedule(season, week);
  if (schedule && upcomingKickoffs(schedule).length === 0 && week < 18) {
    const next = await fetchWeekSchedule(season, week + 1);
    if (next) { week += 1; schedule = next; }
  }
  if (!schedule) return { week, error: "schedule unavailable" };

  const { data: labelRows, error } = await db.from("projection_model_runs").select("label, kind, taken_at, calls_key:inputs->>callsKey").eq("season", season).eq("week", week);
  if (error) throw new Error(`projection_model_runs read failed: ${error.message}`);
  // Stage 11: the week's calls on players (a failed read never stops the save: the model's own lines don't need them).
  const playerCalls = await loadPlayerCalls(db, season, week).catch((err): LoadedPlayerCalls & { error: string } => {
    log.error("player calls read failed", { err: String(err) });
    return { calls: new Map(), rows: [], signature: "", missingTable: false, error: String(err) };
  });
  const scheduled = planSnapshotRun(Date.now(), schedule, new Set((labelRows ?? []).map((r) => r.label as string)), MODEL_ROUTINE_DAYS);
  let plan: { label: string | null; kind: RunRecord["kind"] | null; windowKickoffAt: number | null } = scheduled;
  if (!plan.label && !("error" in playerCalls)) {
    // A call made or cleared since the week's latest live save: save again now (games still ahead only).
    const latest = (labelRows ?? []).filter((r) => r.kind !== "retro").sort((a, b) => Date.parse(String(b.taken_at)) - Date.parse(String(a.taken_at)))[0];
    if (latest && (latest.calls_key ?? "") !== playerCalls.signature && upcomingKickoffs(schedule).length > 0) {
      plan = { label: `calls:${new Date().toISOString().slice(0, 16)}`, kind: "calls", windowKickoffAt: null };
    }
  }
  if (!plan.label || !plan.kind) return { week, plan };

  // After the inactives (stage 9): ESPN's feed, read only when a game still ahead kicks off within INACTIVES_FROM_MS.
  const kickoffs = new Map(Object.entries(schedule).filter(([, g]) => g.state === "Upcoming" && Number.isFinite(g.kickoffAt)).map(([team, g]) => [team, g.kickoffAt]));
  const inactivesDue = [...kickoffs.values()].some((k) => k - Date.now() <= INACTIVES_FROM_MS);
  const [{ inputs, ctx: base, context: contextNotes }, directory, report, lastReport, inactives, shadows] = await Promise.all([
    context(), sleeperDirectory(), loadInjuryReport(db, season, week), loadInjuryReport(db, season, week - 1),
    // A failed read of the feed never stops the save: the pre-inactives chances stand.
    inactivesDue ? Promise.all([fetchEspnInjuryFeed(), loadEspnIds(db)]).then(([feed, ids]): Inactives | { error: string } =>
      feed ? readInactives(feed, kickoffs, ids, Date.now()) : { error: "ESPN injury feed unavailable" })
      .catch((err): { error: string } => ({ error: String(err) })) : Promise.resolve(null),
    // A failed read of the calls never stops the save: the model's own lines don't need them.
    loadShadowCalls(db, season, week).catch((err): LoadedShadowCalls & { error: string } => {
      log.error("shadow calls read failed", { err: String(err) });
      return { calls: new Map(), missingTable: false, error: String(err) };
    }),
  ]);
  const now = Date.now();
  const kickoffOf = (team: string) => schedule![team]?.kickoffAt;
  const ahead = (team: string) => {
    const g = schedule![team];
    return g?.state === "Upcoming" && g.status !== "postponed" && Number.isFinite(g.kickoffAt) && g.kickoffAt > now;
  };
  const games = inputs.games
    .filter((g) => g.season === season && g.week === week && ahead(g.home_team) && ahead(g.away_team))
    .map((g) => ({ gameId: g.game_id, home: g.home_team, away: g.away_team }));
  const posted = inactives && "teams" in inactives ? inactives : null;
  const liveInput: LiveWeekInput = {
    // The report as it stands right now: a practice line counts only once the team's game statuses are posted.
    week, games, directory, report, reportAsOf: now, availability: AVAILABILITY,
    lastReport: new Map([...lastReport].map(([id, r]) => [id, r.report_status])), inactives: posted,
  };
  const live = liveTeamGames(base, liveInput);
  // The team layer again with the QB who suits up (a backup's own profile when the starter is out).
  const { ctx, changed: qbStarters } = withLiveStarters(base, live.toProject);
  const projection = projectWeek(ctx, live.toProject, { reasons: true, shadows: shadows.calls, availability: live.availability, ranges: RANGES_MODEL });
  // Stage 11: the user's calls on players, as a second line beside the model's own on the games they touch.
  const withCalls = playerCalls.calls.size
    ? addCallLines(base, projection, liveTeamGames(base, { ...liveInput, calls: playerCalls.calls }), playerCalls.calls,
      { reasons: true, shadows: shadows.calls, ranges: RANGES_MODEL })
    : null;

  // A slow run never saves a line for a game that has kicked off. ESPN's kickoff (flexed games included).
  const cutoff = Date.now();
  const players = projection.players
    .filter((p) => (kickoffOf(p.team) ?? 0) > cutoff)
    .map((p) => ({ ...p, kickoffAt: new Date(kickoffOf(p.team)!).toISOString() }));
  const teams = projection.teams.filter((t) => (kickoffOf(t.team) ?? 0) > cutoff);
  const nameOf = (id: string) => ctx.nameOf.get(id) ?? null;
  const pffShare = pffReadShare(inputs.pffGames, season, week);
  const runInputs = {
    teamGames: teams.length, players: players.length, vegasTeams: teams.filter((t) => t.vegas).length,
    pffRead: pffShare == null ? null : Math.round(pffShare * 1000) / 1000,
    pffBehindTeams: [...new Set(players.filter((p) => p.pffBehind && p.pos !== "QB").map((p) => p.team))].sort(),
    directory: directory != null, injuryReport: report.size,
    availability: {
      uncertain: [...(live.availability?.players ?? new Map()).entries()].filter(([, a]) => a.p < 0.97)
        .map(([id, a]) => ({ id, name: nameOf(id), p: Math.round(a.p * 1000) / 1000, report: a.input?.report ?? null, practice: a.input?.practice ?? null, post: a.post })),
      flips: live.availability?.games.reduce((s, g) => s + g.flips.length, 0) ?? 0,
      inactives: inactives == null ? null : "error" in inactives ? inactives : { teams: [...inactives.teams].sort(), out: inactives.out.size },
    },
    ruledOut: live.ruledOut.map((r) => ({ ...r, name: nameOf(r.id), sleeperId: ctx.sleeperOf.get(r.id) ?? null })),
    added: live.added.map((a) => ({ ...a, name: nameOf(a.id) })),
    defense: !!ctx.defense,
    context: { groups: TEAM_MODEL.context?.groups ?? [], ...contextNotes },
    qbStarters: qbStarters.map((c) => ({ ...c, fromName: c.from ? nameOf(c.from) : null, toName: nameOf(c.to) })),
    shadowCalls: shadows.missingTable ? "migration 114 not applied" : [...shadows.calls.values()].map((c) => ({
      receiver: c.receiver, name: nameOf(c.receiver), defense: c.defense, corner: c.name, cornerId: c.cornerId,
      tilt: { tgt: Math.round(c.profile.tgt * 1000) / 1000, ypt: Math.round(c.profile.ypt * 1000) / 1000, catch: Math.round(c.profile.catch * 1000) / 1000 },
      applied: players.some((p) => p.gsis === c.receiver && p.calls),
    })),
    // Stage 11: the signature of the calls this save read (a later change triggers a "calls" save) and each call.
    callsKey: "error" in playerCalls ? null : playerCalls.signature,
    playerCalls: "error" in playerCalls ? { error: playerCalls.error } : playerCalls.missingTable ? "migration 118 not applied" : playerCalls.rows.map((r) => ({
      id: r.player_gsis, name: r.player_name ?? nameOf(r.player_gsis), team: r.team, play: r.play, roleOf: r.role_of_name, usage: r.usage,
      applied: withCalls?.applied.some((a) => a.id === r.player_gsis) ?? false,
      skipped: withCalls?.skipped.find((s) => s.id === r.player_gsis)?.why ?? null,
    })),
    callRows: withCalls?.rows ?? 0,
    loadMs: inputs.ms,
  };
  const saved = await insertRun(db, {
    season, week, label: plan.label, kind: plan.kind,
    window_kickoff_at: plan.windowKickoffAt ? new Date(plan.windowKickoffAt).toISOString() : null,
    inputs: runInputs, teams,
  }, players);
  return {
    week, plan, ...saved, teamGames: teams.length, ruledOut: live.ruledOut.length, added: live.added.length, pffBehindTeams: runInputs.pffBehindTeams,
    calls: withCalls ? { applied: withCalls.applied.length, skipped: withCalls.skipped.length, rows: withCalls.rows } : null,
  };
}

// ── 2. Retro weeks ───────────────────────────────────────────

interface GameScoreRow { week: number; away_team: string; home_team: string; kickoff_at: string | null; away_score: number | null; home_score: number | null }

/** Weeks whose every game has a final score in nfl_games. */
const finishedWeeks = (games: readonly GameScoreRow[]): number[] => {
  const byWeek = new Map<number, boolean>();
  for (const g of games) byWeek.set(g.week, (byWeek.get(g.week) ?? true) && g.away_score != null && g.home_score != null);
  return [...byWeek].filter(([, done]) => done).map(([w]) => w).sort((a, b) => a - b);
};

async function runRetro(db: Admin, season: number, games: readonly GameScoreRow[], context: () => Promise<Prepared>, started: number) {
  const { data: runs, error } = await db.from("projection_model_runs").select("week").eq("season", season).eq("kind", "retro");
  if (error) throw new Error(`projection_model_runs read failed: ${error.message}`);
  const done = new Set((runs ?? []).map((r) => r.week as number));
  const todo = finishedWeeks(games).filter((w) => !done.has(w));
  if (todo.length === 0) return { todo: 0 };

  const pffGames = await selectAll<{ season: number; week: number; fetched_at: string | null }>((from, to) =>
    db.from("nfl_pff_games").select("season, week, fetched_at").in("season", [season - 1, season]).order("pff_game_id").range(from, to));
  const share = (w: number) => pffReadShare(pffGames, season, w);
  const ready = todo.filter((w) => { const s = share(w); return s == null || s >= PFF_READY_SHARE; });
  const waiting = todo.filter((w) => !ready.includes(w)).map((w) => ({ week: w, pffRead: Math.round((share(w) ?? 0) * 1000) / 1000 }));
  if (ready.length === 0) return { todo: todo.length, waitingOnPff: waiting };

  const { inputs, ctx } = await context();
  const saved: Array<{ week: number; rows: number }> = [];
  const notLoaded: number[] = [];
  for (const week of ready) {
    if (Date.now() - started > RUN_BUDGET_MS) break;
    if (!weekFullyLoaded(inputs, week)) { notLoaded.push(week); continue; }
    const projection = projectWeek(ctx, retroTeamGames(ctx, week), { reasons: false, ranges: RANGES_MODEL });
    const result = await insertRun(db, {
      season, week, label: "retro", kind: "retro", window_kickoff_at: null,
      inputs: { teamGames: projection.teams.length, players: projection.players.length, pffRead: share(week), vegasTeams: projection.teams.filter((t) => t.vegas).length },
      teams: projection.teams,
    }, projection.players);
    saved.push({ week, rows: result.rows });
  }
  return { todo: todo.length, saved, notLoaded, waitingOnPff: waiting };
}

// ── 3. Finals + grades ───────────────────────────────────────

interface SnapshotDbRow { id: string; week: number; kind: SnapshotMeta["kind"]; label: string; taken_at: string; sources: Record<string, unknown> | null }
interface RunDbRow extends ModelRunMeta { week: number }

/** projection_snapshots.sources holds {rows, matched} per source; snapshotFinals wants a count. */
const sourceCounts = (sources: Record<string, unknown> | null): Record<string, number> =>
  Object.fromEntries(Object.entries(sources ?? {}).map(([k, v]) => [k, typeof v === "number" ? v : Number((v as { rows?: unknown } | null)?.rows) || 0]));

async function runFinals(db: Admin, season: number, games: readonly GameScoreRow[], started: number) {
  const weeks = finishedWeeks(games);
  if (weeks.length === 0) return { weeks: 0 };
  const [grades, snapshots, runs, actualsAt] = await Promise.all([
    selectAll<{ week: number; finals_built_at: string | null; actuals_at: string | null; version: number | null }>((from, to) =>
      db.from("projection_week_grades").select("week, finals_built_at, actuals_at, version:counts->version").eq("season", season).order("week").range(from, to)
        .overrideTypes<{ week: number; finals_built_at: string | null; actuals_at: string | null; version: number | null }[], { merge: false }>()),
    selectAll<SnapshotDbRow>((from, to) =>
      db.from("projection_snapshots").select("id, week, kind, label, taken_at, sources").eq("season", season).order("id").range(from, to)),
    selectAll<RunDbRow>((from, to) =>
      db.from("projection_model_runs").select("id, week, kind, label, taken_at").eq("season", season).order("id").range(from, to)),
    Promise.all(weeks.map(async (w) => {
      const { data } = await db.from("nfl_weekly_actuals").select("fetched_at").eq("season", season).eq("week", w).order("fetched_at", { ascending: false }).limit(1);
      return (data?.[0]?.fetched_at as string | undefined) ?? null;
    })),
  ]);
  const gradeOf = new Map(grades.map((g) => [g.week, g]));
  const newestOf = (w: number) => newestSave([...snapshots.filter((s) => s.week === w).map((s) => s.taken_at), ...runs.filter((r) => r.week === w).map((r) => r.taken_at)]);
  const stale = weeks.filter((w, i) => gradeStale(gradeOf.get(w), actualsAt[i], newestOf(w)));
  if (stale.length === 0) return { weeks: weeks.length, stale: 0 };

  const rookieYear = new Map((await selectAll<{ sleeper_id: string; rookie_year: number }>((from, to) =>
    db.from("nfl_player_ids").select("sleeper_id, rookie_year").not("sleeper_id", "is", null).not("rookie_year", "is", null).order("gsis_id").range(from, to)))
    .map((r) => [r.sleeper_id, r.rookie_year]));

  // The model rows' calls (migration 114) and saved range (117), when the columns are there.
  const modelColumns = `run_id, sleeper_id, name, position, team, fpts, stats, stats_alone, calls${await hasRangeColumn(db) ? ", range" : ""}`;
  const built: Array<{ week: number; finals: number; graded: number }> = [];
  for (const week of stale) {
    if (Date.now() - started > RUN_BUDGET_MS) break;
    const metas: SnapshotMeta[] = snapshots.filter((s) => s.week === week).map((s) => ({ id: s.id, kind: s.kind, label: s.label, taken_at: s.taken_at, sources: sourceCounts(s.sources) }));
    const weekRuns = runs.filter((r) => r.week === week);
    const [outsideRows, modelRows, actuals] = await Promise.all([
      metas.length === 0 ? Promise.resolve([] as SnapshotRow[]) : selectAll<SnapshotRow>((from, to) =>
        db.from("projection_snapshot_rows").select("snapshot_id, source, sleeper_id, name, position, team, fpts, stats")
          .in("snapshot_id", metas.map((m) => m.id)).not("sleeper_id", "is", null).order("id").range(from, to)),
      weekRuns.length === 0 ? Promise.resolve([] as ModelRowLite[]) : selectAll<ModelRowLite>((from, to) =>
        db.from("projection_model_rows").select(modelColumns)
          .in("run_id", weekRuns.map((r) => r.id)).order("run_id").order("gsis_id").range(from, to).overrideTypes<ModelRowLite[], { merge: false }>()),
      selectAll<ActualLine>((from, to) =>
        db.from("nfl_weekly_actuals").select("sleeper_id, position, stats").eq("season", season).eq("week", week).order("sleeper_id").range(from, to)),
    ]);
    const kickoff = new Map<string, number>();
    for (const g of games.filter((x) => x.week === week && x.kickoff_at)) {
      kickoff.set(g.away_team, Date.parse(g.kickoff_at!));
      kickoff.set(g.home_team, Date.parse(g.kickoff_at!));
    }
    const finals = weekFinals({ metas, rows: outsideRows }, { runs: weekRuns, rows: modelRows }, (team) => (team ? kickoff.get(team) ?? null : null));
    const table = finalTableRows(season, week, finals);
    for (let i = 0; i < table.length; i += INSERT_BATCH) {
      const { error } = await db.from("projection_week_finals").upsert(table.slice(i, i + INSERT_BATCH), { onConflict: "season,week,source,sleeper_id" });
      if (error) throw new Error(`projection_week_finals upsert failed (week ${week}): ${error.message}`);
    }
    const rows = gradeRows(finals, actuals, rookieYear, season);
    const { error } = await db.from("projection_week_grades").upsert({
      season, week, built_at: new Date().toISOString(), finals_built_at: newestOf(week), actuals_at: actualsAt[weeks.indexOf(week)],
      counts: { ...finals.counts, version: GRADE_VERSION }, rows,
    }, { onConflict: "season,week" });
    if (error) throw new Error(`projection_week_grades upsert failed (week ${week}): ${error.message}`);
    built.push({ week, finals: table.length, graded: rows.length });
  }
  return { weeks: weeks.length, stale: stale.length, built };
}

// ── 4. The outlook: rest of season + next season ─────────────

const etHour = (now: number) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(new Date(now))) % 24;

/** One save of one kind: the rows first, then the run that points at them (readers take the rows stamped with the
 *  run's taken_at, so a failed batch leaves the earlier save in place and the next hourly run tries again). */
async function saveOutlook(
  db: Admin, season: number, week: number, kind: "ros" | "next", takenAt: string, info: Record<string, unknown>,
  rows: readonly { gsis: string; sleeperId: string | null; name: string | null; pos: string; team: string | null; data: unknown }[]
): Promise<number> {
  for (let i = 0; i < rows.length; i += OUTLOOK_BATCH) {
    const { error } = await db.from("projection_outlook_rows").upsert(rows.slice(i, i + OUTLOOK_BATCH).map((r) => ({
      season, week, kind, gsis_id: r.gsis, sleeper_id: r.sleeperId, name: r.name, position: r.pos, team: r.team, taken_at: takenAt, data: r.data,
    })), { onConflict: "season,week,kind,gsis_id" });
    if (error) throw new Error(`projection_outlook_rows upsert failed (${kind}, batch ${i}): ${error.message}`);
  }
  const { error } = await db.from("projection_outlook_runs").upsert({ season, week, kind, taken_at: takenAt, info: { ...info, rows: rows.length, model: MODEL_INFO } }, { onConflict: "season,week,kind" });
  if (error) throw new Error(`projection_outlook_runs upsert failed (${kind}): ${error.message}`);
  return rows.length;
}

/** The season the outlook reads: the one in the tables until March, then the one just played (from March the tables'
 *  "current" season is the new one, with no games until September). */
function outlookBaseSeason(season: number, liveWeek: number | null, now: number): number {
  const month = new Date(now).getUTCMonth();
  return liveWeek == null && month >= 2 && month <= 7 ? season - 1 : season;
}

/** gsis → overall draft pick, for the players the id table has one for. */
const draftPicks = (ids: readonly { gsis_id: string; draft_number?: number | null }[]): Map<string, number | null> =>
  new Map(ids.map((i) => [i.gsis_id, i.draft_number ?? null]));

interface NextSeasonSource {
  rows: readonly PlayerGameRow[];
  pff: Pick<PffRoleIndex, "players"> | null;
  sleeperOf: ReadonlyMap<string, string>;
  nameOf: ReadonlyMap<string, string>;
  /** gsis → overall draft pick (nfl_player_ids; read for this season's rookies). */
  pickOf: ReadonlyMap<string, number | null>;
}

/** The players whose line was read as "on a reserve list" in the season's last saves (week 18 on). Once the season is
 *  over Sleeper clears an injury status long before next season's line stops mattering, so the mark is kept. */
async function savedHurt(db: Admin, season: number): Promise<Set<string>> {
  const { data, error } = await db.from("projection_outlook_rows").select("gsis_id")
    .eq("season", season).eq("kind", "next").gte("week", 18).eq("data->>hurt", "true").limit(2000);
  if (error) { log.warn("saved reserve marks unreadable", { err: error.message }); return new Set(); }
  return new Set((data ?? []).map((r: { gsis_id: string }) => r.gsis_id));
}



/** The class's measured weights by normalized name (nflverse's combine file; only a TE's is read). Empty on a failure. */
async function combineWeights(classYear: number, notes: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  try {
    // Loaded only here (once a morning, after a draft): the parquet reader is heavy and nothing else in this route needs it.
    const { loadNflverseTable, NFLVERSE_FILES } = await import("../../../../lib/server/nflverse");
    const t = await loadNflverseTable(NFLVERSE_FILES.combine(), ["season", "player_name", "pos", "wt"]);
    const c = { season: columnOrNull(t, "season"), name: columnOrNull(t, "player_name"), pos: columnOrNull(t, "pos"), wt: columnOrNull(t, "wt") };
    for (let i = 0; i < t.numRows; i++) {
      const wt = cellNum(c.wt(i)), name = cellStr(c.name(i));
      if (cellInt(c.season(i)) === classYear && cellStr(c.pos(i)) === "TE" && wt != null && name) out.set(normalizeRookieName(name), wt);
    }
  } catch (err) {
    notes.push(`combine weights not read (${err instanceof Error ? err.message : String(err)}): tight ends read at the average weight`);
  }
  return out;
}

/** How long after a draft's last round the cron keeps asking CollegeFootballData for a draft it hasn't got whole. */
const DRAFT_FETCH_DAYS = 30;

/**
 * The class's picks from the app's draft cache (cfd_draft_picks). The cache is otherwise filled only when the
 * Scouting Big Board's Post-Draft tab asks, so from the draft's first night until it is stored whole (or
 * DRAFT_FETCH_DAYS after its last round) the cron asks CollegeFootballData itself: loadDraftYear fetches an unfinished
 * year at most hourly, and this step runs once a morning. Outside that window, or with no CFD key: the cache as it is.
 */
async function classPicks(db: Admin, classYear: number, now: number, notes: string[]): Promise<DraftPickRow[]> {
  const inWindow = now >= nflDraftDay(classYear).getTime() && now <= nflDraftEnd(classYear).getTime() + DRAFT_FETCH_DAYS * 86_400_000;
  try {
    const run = await loadDraftYear(db, inWindow ? getCfdReader() : null, classYear, now);
    if (run.fetched) notes.push(`the ${classYear} draft read from CollegeFootballData: ${run.picks.length} picks`);
    return run.picks;
  } catch (err) {
    notes.push(`the ${classYear} draft not read (${err instanceof Error ? err.message : String(err)}): no rookies`);
    return [];
  }
}

/**
 * Stage 16: the rooms every team's rookies walk into (always: the draft board reads them on draft night), and, once
 * the class's draft is in the app's cache (cfd_draft_picks), a row for each drafted QB / RB / WR / TE and each
 * undrafted one Sleeper has on a team.
 */
async function rookieRows(
  db: Admin, season: number, src: NextSeasonSource, roster: NextSeasonRoster, directory: Directory, now: number
): Promise<{ rows: NextSeasonRow[]; rooms: RookieRooms; info: Record<string, unknown> }> {
  const context = rosterContext({ season, rows: src.rows, sleeperOf: (gsis) => src.sleeperOf.get(gsis) ?? null, modelPosition, roster });
  const teamRooms = rookieTeamContext({ rows: src.rows, season, shares: context.shares, teamNext: (p) => context.views.get(p.gsis)?.team ?? null, modelPosition });
  const rooms = allRookieRooms(new Set([...context.shares.values()].map((s) => s.team)), teamRooms.room);
  const classYear = season + 1;
  const notes: string[] = [];
  const picks = await classPicks(db, classYear, now, notes);
  if (picks.length === 0) return { rows: [], rooms, info: { classYear, picks: 0, notes: [...notes, `the ${classYear} draft isn't in the cache yet: the draft board projects the class from the consensus big board`] } };
  const september = Date.parse(`${classYear}-09-01T00:00:00Z`);
  const entrants = draftedClass({ classYear, picks, directory, yearsToSeptember: (september - now) / (365.25 * 86400_000), weights: await combineWeights(classYear, notes) });
  const rows = rookieClassRows(ROOKIES, { classYear, entrants, rooms });
  return {
    rows, rooms,
    info: { classYear, picks: picks.length, drafted: entrants.filter((e) => e.pick != null).length, undrafted: entrants.filter((e) => e.pick == null).length, onSleeper: entrants.filter((e) => e.sleeperId).length, builtAt: ROOKIES.builtAt, notes },
  };
}

/**
 * Next season (stage 14), on next season's rosters (stage 15): every veteran with 4+ games in `season`, on the team
 * Sleeper has him on now, a deal that ends with the season read as gone once the Super Bowl is played, the user's
 * stays / goes calls, and the work vacated around him. Nothing is saved when no player has a line (before the
 * season's first games are loaded).
 */
async function saveNextSeason(
  db: Admin, season: number, week: number, takenAt: string, src: NextSeasonSource, directory: Directory, now: number, preseason: boolean
): Promise<Record<string, unknown>> {
  const roster = await loadRosterFacts(db, season, new Date(now), directory);
  const assumeGone = freeAgentsAssumedGone(now, season);
  const september = Date.parse(`${season + 1}-09-01T00:00:00Z`);
  const rosterInput: NextSeasonRoster = { pff: src.pff, facts: roster.facts, clock: { assumeGone, preseason } };
  // After the regular season (week 19 saves) a reserve mark from the season's last saves stands.
  const hurtBefore = week >= 19 ? await savedHurt(db, season) : new Set<string>();
  const next: NextSeasonRow[] = projectNextSeasonRows(NEXT_SEASON, {
    season, rows: src.rows, modelPosition, yearsToSeptember: (september - now) / (365.25 * 86400_000),
    who: (gsis) => {
      const sid = src.sleeperOf.get(gsis) ?? null;
      const d = sid && directory ? directory[sid] : null;
      return {
        sleeperId: sid, name: src.nameOf.get(gsis) ?? d?.full_name ?? null, team: d?.team ?? null, age: d?.age ?? null, exp: d?.years_exp ?? null,
        pick: src.pickOf.get(gsis) ?? null, reserve: isReserveStatus(d?.injury_status) || hurtBefore.has(gsis),
      };
    },
    roster: rosterInput,
  });
  if (next.length === 0) return { skipped: `no player with a line for ${season + 1} yet` };
  // Stage 16: the incoming class (a failure never stops the veterans' save).
  let rookies: Awaited<ReturnType<typeof rookieRows>> = { rows: [], rooms: {}, info: {} };
  try {
    rookies = await rookieRows(db, season, src, rosterInput, directory, now);
  } catch (err) {
    log.error("rookie rows failed", { err: String(err) });
    rookies.info = { error: err instanceof Error ? err.message : String(err) };
  }
  // A drafted rookie Sleeper already lists under a veteran's row can't happen (no games yet); a key clash keeps the veteran.
  const taken = new Set(next.map((r) => r.sleeperId).filter(Boolean));
  next.push(...rookies.rows.filter((r) => !r.sleeperId || !taken.has(r.sleeperId)));
  const status: Record<string, number> = {};
  for (const r of next) if (r.status) status[r.status] = (status[r.status] ?? 0) + 1;
  const saved = await saveOutlook(db, season, week, "next", takenAt, {
    through: Math.max(0, ...src.rows.filter((r) => r.season === season).map((r) => r.week)), nextSeason: { builtAt: NEXT_SEASON.builtAt },
    roster: { ...roster.summary, assumeGone, preseason, status, notes: roster.notes },
    rookies: rookies.info, rookieRooms: rookies.rooms,
  },
    next.map((r) => ({ gsis: r.gsis, sleeperId: r.sleeperId, name: r.name, pos: r.pos, team: r.team, data: { age: r.age, games: r.games, st: r.st, base: r.base, baseGames: r.baseGames, why: r.why, status: r.status ?? null, from: r.from ?? null, ...(r.behind ? { behind: r.behind } : {}), ...(r.backup ? { backup: true } : {}), ...(r.prev ? { prev: r.prev } : {}), ...(r.rookie ? { rookie: r.rookie } : {}) } })));
  return { rows: saved, status, assumeGone, rookies: rookies.rows.length };
}

/** The outlook's morning gate (shared by the in-season save and the offseason one). */
async function outlookDue(db: Admin, season: number, started: number): Promise<{ skipped: string } | null> {
  const { data: last, error } = await db.from("projection_outlook_runs").select("taken_at").eq("season", season).order("taken_at", { ascending: false }).limit(1);
  if (error) return { skipped: /does not exist|schema cache|could not find/i.test(error.message) ? "migration 120 not applied" : `projection_outlook_runs read failed: ${error.message}` };
  const now = Date.now();
  const newest = last?.[0]?.taken_at ? Date.parse(String(last[0].taken_at)) : 0;
  if (now - newest < OUTLOOK_EVERY_MS) return { skipped: "saved in the last 20 hours" };
  if (etHour(now) < OUTLOOK_FROM_HOUR_ET) return { skipped: "before 7 am ET" };
  if (now - started > RUN_BUDGET_MS) return { skipped: "out of time this run" };
  return null;
}

/**
 * March to August: the tables' current season has no games, so next season is projected from the season just played
 * (`season`, its rows and last season's read on their own: no team model is needed), on today's rosters. Saved under
 * week 19 of `season`, like the saves after its last regular-season week.
 */
async function runOffseasonOutlook(db: Admin, season: number, sleeperDirectory: () => Promise<Directory>, started: number, preseason: boolean) {
  const due = await outlookDue(db, season, started);
  if (due) return due;
  const [inputs, directory] = await Promise.all([loadModelInputs(db, season), sleeperDirectory()]);
  const sleeperOf = new Map<string, string>(), nameOf = new Map<string, string>();
  for (const i of inputs.ids) if (i.sleeper_id) sleeperOf.set(i.gsis_id, i.sleeper_id);
  for (const g of inputs.rows) {
    if (g.sleeper_id) sleeperOf.set(g.gsis_id, g.sleeper_id);
    if (g.name) nameOf.set(g.gsis_id, g.name);
  }
  const next = await saveNextSeason(db, season, 19, new Date().toISOString(), { rows: inputs.rows, pff: inputs.pff, sleeperOf, nameOf, pickOf: draftPicks(inputs.ids) }, directory, Date.now(), preseason);
  return { week: 19, season, next };
}

/**
 * `liveWeek`: the week whose games are next (null after the regular season: next season only, saved under week 19).
 */
async function runOutlook(db: Admin, season: number, liveWeek: number | null, context: () => Promise<Prepared>, sleeperDirectory: () => Promise<Directory>, started: number, preseason: boolean) {
  const due = await outlookDue(db, season, started);
  if (due) return due;
  const now = Date.now();

  const [{ inputs, ctx }, directory] = await Promise.all([context(), sleeperDirectory()]);
  const takenAt = new Date().toISOString();
  const week = liveWeek ?? 19;
  const result: Record<string, unknown> = { week };

  if (liveWeek != null) {
    const [report, lastReport] = await Promise.all([loadInjuryReport(db, season, liveWeek), loadInjuryReport(db, season, liveWeek - 1)]);
    const lastStatus = new Map([...lastReport].map(([id, r]) => [id, r.report_status]));
    // This week's games still ahead, the way the weekly save projects them (before the inactives, no calls).
    const games = inputs.games.filter((g) => g.season === season && g.week === liveWeek && g.kickoff_at != null && Date.parse(g.kickoff_at) > now)
      .map((g) => ({ gameId: g.game_id, home: g.home_team, away: g.away_team }));
    const live = liveTeamGames(ctx, { week: liveWeek, games, directory, report, reportAsOf: now, availability: AVAILABILITY, lastReport: lastStatus });
    const current = projectWeek(withLiveStarters(ctx, live.toProject).ctx, live.toProject, { reasons: false, availability: live.availability }).players;
    const ros = projectRestOfSeason(ctx, {
      week: liveWeek, directory, report, reportAsOf: now, lastReport: lastStatus, availability: AVAILABILITY, current, scale: SEASON_SIM.scale ?? null, qbJob: SEASON_SIM.qbJob ?? null,
      tagOf: (gsis) => { const sid = ctx.sleeperOf.get(gsis); return sid ? playerDurabilityTag(sid, season) : null; },
    });
    result.ros = await saveOutlook(db, season, week, "ros", takenAt, {
      ...ros.info, gamesThisWeek: games.length, directory: directory != null,
      // The season so far counts the weeks nflverse has loaded.
      through: Math.max(0, ...inputs.rows.filter((r) => r.season === season).map((r) => r.week)),
    },
      ros.rows.map((r: RosRow) => ({ gsis: r.gsis, sleeperId: r.sleeperId, name: r.name, pos: r.pos, team: r.team, data: { weeks: r.weeks, played: r.played } })));
    result.rosMs = ros.info.ms;
  }

  // Next season: every veteran with 4+ games this season, from this season's and last season's rows.
  result.next = await saveNextSeason(db, season, week, takenAt, { rows: inputs.rows, pff: inputs.pff, sleeperOf: ctx.sleeperOf, nameOf: ctx.nameOf, pickOf: draftPicks(inputs.ids) }, directory, now, preseason);
  return result;
}

// ── The run ──────────────────────────────────────────────────

export async function GET(req: NextRequest): Promise<Response> {
  const unauthorized = verifyCron(req, log);
  if (unauthorized) return unauthorized;
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    log.error("Supabase service-role env vars not configured");
    return NextResponse.json({ error: "Server misconfiguration" }, { status: 500 });
  }

  const started = Date.now();
  availabilityColumns = null;
  rangeColumn = null;
  const { current: season } = modelDataSeasons(new Date(started));
  const summary: Record<string, unknown> = { season };

  const { error: tableErr } = await supabase.from("projection_model_runs").select("id", { count: "exact", head: true }).eq("season", season);
  if (tableErr) {
    log.error("projection_model_runs read failed (migration 113 applied?)", { err: tableErr.message });
    return NextResponse.json({ ok: false, error: tableErr.message }, { status: 500 });
  }

  // The model's inputs are read once, and only by a step that needs them.
  let prepared: Promise<Prepared> | null = null;
  const context = () => (prepared ??= loadModelInputs(supabase, season).then(async (inputs) => {
    const loaded = await loadContextSources(supabase, inputs, CONTEXT_HISTORY, WEATHER_CLIMATE, Date.now());
    return { inputs, ctx: prepareModel(TEAM_MODEL, PLAYER_MODEL, { ...inputs, context: loaded.sources, rookieWeekly: ROOKIE_WEEKLY }), context: loaded.notes };
  }));

  // Sleeper's directory is read once, by the steps that need it.
  let directoryOnce: Promise<Directory> | null = null;
  const sleeperDirectory = () => (directoryOnce ??= fetchSleeperPlayers());

  const state = await fetchSleeperState();
  let liveWeek: number | null = null;
  if (state?.season_type === "regular" && Number(state.season) === season && state.week) {
    const live = await step(summary, "live", () => runLive(supabase, season, Number(state.week), context, sleeperDirectory));
    liveWeek = live?.week ?? Number(state.week);
  } else {
    summary.live = { skipped: "not the regular season" };
  }

  // The season's schedule and scores (272 games: one page).
  const { data: gameRows, error: gamesErr } = await supabase.from("nfl_games")
    .select("week, away_team, home_team, kickoff_at, away_score, home_score").eq("season", season);
  if (gamesErr) {
    log.error("nfl_games read failed", { err: gamesErr.message });
    summary.retro = summary.finals = { error: `nfl_games read failed: ${gamesErr.message}` };
  } else {
    const games = (gameRows ?? []) as GameScoreRow[];
    await step(summary, "retro", () => runRetro(supabase, season, games, context, started));
    await step(summary, "finals", () => runFinals(supabase, season, games, started));
  }
  // Stage 15: from March to August the season just played is the one projected forward.
  const preseason = state?.season_type === "pre";
  const baseSeason = outlookBaseSeason(season, liveWeek, started);
  await step(summary, "outlook", () => (baseSeason === season
    ? runOutlook(supabase, season, liveWeek, context, sleeperDirectory, started, preseason)
    : runOffseasonOutlook(supabase, baseSeason, sleeperDirectory, started, preseason)));

  return NextResponse.json({ ok: true, ms: Date.now() - started, ...summary });
}
