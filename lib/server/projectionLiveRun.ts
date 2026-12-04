// ============================================================
// The projection model's live save: the week whose games are next, projected
// now and saved (projection_model_runs / _rows / _reasons). Two callers:
//   - the hourly cron (app/api/cron/projection-model), on its schedule: a
//     routine save every morning, a pre-kickoff save before each kickoff
//     window, a "calls" save when the week's calls on players changed;
//   - POST /api/projections/run (2026-12-04), when a signed-in user asks for
//     a run now: a "manual" save. The same code, the same inputs read at that
//     moment (Sleeper's teams and tags, the saved injury report, ESPN's
//     feed), so a run after Friday's reports doesn't wait for the next
//     morning. A save is about 16 seconds (7 of them reading the tables).
// Moved here whole from the cron route so both can call it; the route keeps
// its other steps (retro weeks, finals + grades, the outlook).
//
// What a live save reads, step by step, is in the cron route's header. One
// thing is new with the manual run: the game statuses a team has just posted
// (lib/projections/liveReport.ts). nflverse's injury file is rebuilt once a
// night, so the saved report doesn't have Friday's statuses until Saturday
// morning; ESPN's feed has them within minutes. A player with no game status
// on the saved report gets ESPN's as his own (with the practice level when
// the note names one). Every live save reads them, not only a manual one.
// ============================================================

import { getSupabaseAdmin } from "../supabaseAdmin";
import { logger } from "../logger";
import { fetchEspnInjuryFeed, fetchSleeperPlayers, fetchWeekSchedule } from "./projectionSources";
import { loadContextSources, loadEspnIds, loadInjuryReport, loadModelInputs, type LoadedContext, type LoadedModelInputs } from "./modelInputs";
import { INACTIVES_FROM_MS, readInactives, type EspnInjuryFeed, type Inactives } from "../projections/inactives";
import { readGameStatuses, type LiveGameStatus } from "../projections/liveReport";
import { reportCode, type AvailabilityModel } from "../projections/availability";
import availabilityJson from "../projections/models/availability.json";
import { RANGES_MODEL } from "../projections/rangesModel";
import { loadShadowCalls, type LoadedShadowCalls } from "./shadowCalls";
import { loadPlayerCalls, type LoadedPlayerCalls } from "./playerCalls";
import { planSnapshotRun, upcomingKickoffs } from "../projections/sourceRows";
import {
  addCallLines, liveTeamGames, pffReadShare, prepareModel, projectWeek, withLiveStarters,
  type LiveWeekInput, type ModelContext, type ModelPlayerRow, type ReportDetail, type TeamRunSummary,
} from "../projections/modelRun";
import type { PlayerLayerModel } from "../projections/playerLayer";
import type { TeamLayerModel } from "../projections/teamLayer";
import type { ContextHistory } from "../projections/teamContext";
import type { WeatherClimate } from "../projections/weather";
import type { RookieWeeklyModel } from "../projections/rookieWeekly";
import rookieWeeklyJson from "../projections/models/rookieWeekly.json";
import teamLayerJson from "../projections/models/teamLayer.json";
import playerLayerJson from "../projections/models/playerLayer.json";
import contextHistoryJson from "../projections/models/contextHistory.json";
import weatherClimateJson from "../projections/models/weatherClimate.json";

const log = logger("server/projection-live-run");

const INSERT_BATCH = 500;
/** The model saves every morning (the outside sources: Tue / Wed / Fri / Sun). */
const MODEL_ROUTINE_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
/** A run asked for by hand within this long of the week's latest save answers with that save: nothing it reads
 *  changes that fast, and two people pressing the button a minute apart shouldn't make two saves. */
export const MANUAL_MIN_GAP_MS = 3 * 60_000;

export const TEAM_MODEL = teamLayerJson as unknown as TeamLayerModel;
export const PLAYER_MODEL = playerLayerJson as unknown as PlayerLayerModel;
const CONTEXT_HISTORY = contextHistoryJson as unknown as ContextHistory;
const WEATHER_CLIMATE = weatherClimateJson as unknown as WeatherClimate;
export const AVAILABILITY = availabilityJson as unknown as AvailabilityModel;
/** Stage 16: the factors on this season's rookies' weekly lines. */
const ROOKIE_WEEKLY = rookieWeeklyJson as unknown as RookieWeeklyModel;

export const MODEL_INFO = {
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

export type Admin = NonNullable<ReturnType<typeof getSupabaseAdmin>>;
export type Prepared = { inputs: LoadedModelInputs; ctx: ModelContext; context: LoadedContext["notes"] };
export type Directory = Awaited<ReturnType<typeof fetchSleeperPlayers>>;

/** The model's inputs read from Supabase and made ready to project (about 7 seconds). */
export async function prepareLiveModel(db: Admin, season: number): Promise<Prepared> {
  const inputs = await loadModelInputs(db, season);
  const loaded = await loadContextSources(db, inputs, CONTEXT_HISTORY, WEATHER_CLIMATE, Date.now());
  return { inputs, ctx: prepareModel(TEAM_MODEL, PLAYER_MODEL, { ...inputs, context: loaded.sources, rookieWeekly: ROOKIE_WEEKLY }), context: loaded.notes };
}

// ── Saving a run ─────────────────────────────────────────────

export interface RunRecord {
  season: number;
  week: number;
  label: string;
  /** "calls" (stage 11): an extra save because the week's calls changed since its latest save. "manual": a signed-in
   *  user asked for a run now. Every reader takes any kind but "retro" as a live save. */
  kind: "routine" | "pre_kickoff" | "retro" | "calls" | "manual";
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
export const hasRangeColumn = (db: Admin) => (rangeColumn ??= (async () => {
  const { error } = await db.from("projection_model_rows").select("range").limit(1);
  return !error;
})());

/** Migration 116 applied: projection_model_rows has p_play (checked once per run: a run clears it, so a warm instance
 *  sees the migration as soon as it's applied). */
let availabilityColumns: Promise<boolean> | null = null;
const hasAvailabilityColumns = (db: Admin) => (availabilityColumns ??= (async () => {
  const { error } = await db.from("projection_model_rows").select("p_play").limit(1);
  return !error;
})());

/** Forget what the last run on this instance learned about the tables' columns (called at the start of each run). */
export function resetColumnChecks(): void {
  availabilityColumns = null;
  rangeColumn = null;
}

/** One run and its rows; a label already saved (another run got there first) writes nothing. */
export async function insertRun(db: Admin, run: RunRecord, players: readonly ModelPlayerRow[]): Promise<{ saved: boolean; rows: number }> {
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

// ── The live save ────────────────────────────────────────────

/**
 * The week's report with the game statuses ESPN has and the saved report doesn't yet (liveReport.ts): a player with no
 * game status of his own gets ESPN's, with the practice level its note names (none = the status alone; the saved
 * practice line is an earlier day's). The row carries no team, so his team's report isn't read as posted because of it.
 */
export function withLiveStatuses(
  report: ReadonlyMap<string, ReportDetail>, statuses: ReadonlyMap<string, LiveGameStatus>
): { report: Map<string, ReportDetail>; applied: string[] } {
  const out = new Map(report);
  const applied: string[] = [];
  for (const [id, s] of statuses) {
    const saved = report.get(id);
    if (reportCode(saved?.report_status) != null) continue;
    out.set(id, {
      report_status: s.status, practice_status: s.practice === "FP" ? "Full" : s.practice === "LP" ? "Limited" : s.practice === "DNP" ? "Did not participate" : null,
      report_primary: saved?.report_primary ?? saved?.practice_primary ?? s.injury, practice_primary: saved?.practice_primary ?? null, team: null,
    });
    applied.push(id);
  }
  return { report: out, applied };
}

export interface LiveRunOptions {
  /** A run asked for by hand: saves now ("manual") unless the week's latest save is under MANUAL_MIN_GAP_MS old. */
  manual?: boolean;
}

export async function runLive(
  db: Admin, season: number, stateWeek: number, context: () => Promise<Prepared>, sleeperDirectory: () => Promise<Directory>, options: LiveRunOptions = {}
) {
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
  const latest = (labelRows ?? []).filter((r) => r.kind !== "retro").sort((a, b) => Date.parse(String(b.taken_at)) - Date.parse(String(a.taken_at)))[0];
  if (!plan.label && !("error" in playerCalls)) {
    // A call made or cleared since the week's latest live save: save again now (games still ahead only).
    if (latest && (latest.calls_key ?? "") !== playerCalls.signature && upcomingKickoffs(schedule).length > 0) {
      plan = { label: `calls:${new Date().toISOString().slice(0, 16)}`, kind: "calls", windowKickoffAt: null };
    }
  }
  if (!plan.label && options.manual) {
    if (upcomingKickoffs(schedule).length === 0) return { week, plan, skipped: "no games ahead this week" };
    const latestAt = latest ? Date.parse(String(latest.taken_at)) : NaN;
    if (Number.isFinite(latestAt) && Date.now() - latestAt < MANUAL_MIN_GAP_MS) return { week, plan, fresh: new Date(latestAt).toISOString() };
    plan = { label: `manual:${new Date().toISOString().slice(0, 19)}`, kind: "manual", windowKickoffAt: null };
  }
  if (!plan.label || !plan.kind) return { week, plan };

  // After the inactives (stage 9): ESPN's feed counts as a team's inactives only when a game still ahead kicks off
  // within INACTIVES_FROM_MS. The same feed's just-posted game statuses are read on every save (liveReport.ts).
  const kickoffs = new Map(Object.entries(schedule).filter(([, g]) => g.state === "Upcoming" && Number.isFinite(g.kickoffAt)).map(([team, g]) => [team, g.kickoffAt]));
  const inactivesDue = [...kickoffs.values()].some((k) => k - Date.now() <= INACTIVES_FROM_MS);
  const [{ inputs, ctx: base, context: contextNotes }, directory, savedReport, lastReport, espn, shadows] = await Promise.all([
    context(), sleeperDirectory(), loadInjuryReport(db, season, week), loadInjuryReport(db, season, week - 1),
    // A failed read of the feed never stops the save: the pre-inactives chances and the saved report stand.
    Promise.all([fetchEspnInjuryFeed(), loadEspnIds(db)])
      .then(([feed, ids]): { feed: EspnInjuryFeed; ids: Map<string, string> } | { error: string } => (feed ? { feed, ids } : { error: "ESPN injury feed unavailable" }))
      .catch((err): { error: string } => ({ error: String(err) })),
    // A failed read of the calls never stops the save: the model's own lines don't need them.
    loadShadowCalls(db, season, week).catch((err): LoadedShadowCalls & { error: string } => {
      log.error("shadow calls read failed", { err: String(err) });
      return { calls: new Map(), missingTable: false, error: String(err) };
    }),
  ]);
  const now = Date.now();
  const inactives: Inactives | { error: string } | null = !inactivesDue ? null : "error" in espn ? espn : readInactives(espn.feed, kickoffs, espn.ids, now);
  const liveStatuses = "error" in espn ? new Map<string, LiveGameStatus>() : readGameStatuses(espn.feed, kickoffs, espn.ids, now);
  const { report, applied: liveApplied } = withLiveStatuses(savedReport, liveStatuses);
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
    // The game statuses read from ESPN's notes because the saved report didn't have one for the player yet.
    liveReport: "error" in espn ? { error: espn.error } : liveApplied.map((id) => {
      const s = liveStatuses.get(id)!;
      return { id, name: nameOf(id), team: s.team, status: s.status, practice: s.practice, at: new Date(s.at).toISOString() };
    }),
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
    liveStatuses: liveApplied.length,
    calls: withCalls ? { applied: withCalls.applied.length, skipped: withCalls.skipped.length, rows: withCalls.rows } : null,
  };
}
