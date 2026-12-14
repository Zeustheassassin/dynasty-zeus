// ============================================================
// Cron — the projection model's shadow run (stage 6 of the 2026-11-29
// prediction-model plan; tables in migration 113).
// ============================================================
// Hourly at :50 through the season (vercel.json), ten minutes after the
// outside-source saves (projection-snapshots at :40). Three steps, each
// logged and reported on its own so one failing doesn't stop the others:
//   1. live save (lib/server/projectionLiveRun.ts, shared with the "run it
//      now" button's POST /api/projections/run, which makes the same save
//      on demand): the week whose games are next, on the snapshot cron's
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
import { fetchSleeperPlayers, fetchSleeperState } from "../../../../lib/server/projectionSources";
import { loadInjuryReport, loadModelInputs } from "../../../../lib/server/modelInputs";
import {
  AVAILABILITY, hasRangeColumn, insertRun, MODEL_INFO, prepareLiveModel, resetColumnChecks, runLive, type Admin, type Directory, type Prepared,
} from "../../../../lib/server/projectionLiveRun";
import { RANGES_MODEL } from "../../../../lib/projections/rangesModel";
import { modelDataSeasons } from "../../../../lib/nflverse/ingest";
import { liveTeamGames, PFF_READY_SHARE, pffReadShare, projectWeek, retroTeamGames, weekFullyLoaded, withLiveStarters } from "../../../../lib/projections/modelRun";
import {
  finalTableRows, GRADE_VERSION, gradeRows, gradeStale, newestSave, weekFinals, type ActualLine, type ModelRowLite, type ModelRunMeta,
} from "../../../../lib/projections/weekFinals";
import type { SnapshotMeta, SnapshotRow } from "../../../../lib/projections/snapshotFinals";
import { projectRestOfSeason } from "../../../../lib/projections/restOfSeason";
import { isReserveStatus, projectNextSeasonRows, rosterContext, type NextSeasonModel, type NextSeasonRoster } from "../../../../lib/projections/nextSeason";
import { EARLY_PICK, rookieTeamContext, type RookieModel } from "../../../../lib/projections/rookieModel";
import { allRookieRooms, draftedClass, rookieClassRows, type RookieRooms } from "../../../../lib/projections/rookieClass";
import rookiesJson from "../../../../lib/projections/models/rookies.json";
import { draftSkillPosition, nflTeamId, type DraftPickRow } from "../../../../lib/nflDraft";
import { chartPhase, PHASE_LABEL, trustForNow } from "../../../../lib/depthChartGrade";
import { loadSeasonRecord, savedChartDays } from "../../../../lib/depthChartRecord";
import { readChart, teamCode, type ClassPick } from "../../../../lib/projections/depthChartRead";
import { pickIndex } from "../../../../lib/depthChartPicks";
import { pickKey } from "../../../../lib/depthChartBuilder";
import { loadDraftYear } from "../../../../lib/cfd/draftPicks";
import { draftOriginals } from "../../../../lib/server/draftPickOriginals";
import { getCfdReader } from "../../../../lib/cfd/client";
import { nflDraftDay, nflDraftEnd } from "../../../../lib/helpers/draftClass";
import { cellInt, cellNum, cellStr, columnOrNull } from "../../../../lib/nflverse/table";
import { normalizeRookieName } from "../../../../lib/helpers/formatting";
import { freeAgentsAssumedGone } from "../../../../lib/projections/offseason";
import type { PffRoleIndex } from "../../../../lib/projections/pffRoles";
import type { PlayerGameRow } from "../../../../lib/nflverse/ingest";
import { loadDepthChart, loadRosterFacts } from "../../../../lib/server/nextSeasonRoster";
import type { NextSeasonRow, RosRow, SeasonSimModel } from "../../../../lib/projections/outlook";
import { playerDurabilityTag } from "../../../../lib/projections/durability";
import { modelPosition } from "../../../../lib/projections/playerLayer";
import seasonSimJson from "../../../../lib/projections/models/seasonSim.json";
import nextSeasonJson from "../../../../lib/projections/models/nextSeason.json";

const log = logger("cron/projection-model");

export const maxDuration = 300;

/** No new finished week is graded past this point of the run. */
const RUN_BUDGET_MS = 220_000;
const INSERT_BATCH = 500;

const SEASON_SIM = seasonSimJson as unknown as SeasonSimModel;
const NEXT_SEASON = nextSeasonJson as unknown as NextSeasonModel;
/** Stage 16: the rookie model (the class that was just drafted, in the next-season save). */
const ROOKIES = rookiesJson as unknown as RookieModel;
/** The outlook is saved again once the newest save is this old (a morning's save, then nothing until the next). */
const OUTLOOK_EVERY_MS = 20 * 3600_000;
/** …and not before this hour (US Eastern): after the morning's weekly save and the overnight data pulls. */
const OUTLOOK_FROM_HOUR_ET = 7;
const OUTLOOK_BATCH = 200;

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
/** gsis → rookie season, from the id table. */
const rookieYears = (ids: readonly { gsis_id: string; rookie_year?: number | null }[]): Map<string, number | null> =>
  new Map(ids.filter((i) => i.rookie_year != null).map((i) => [i.gsis_id, i.rookie_year ?? null]));
/** Seasons he had played before `season` (0 = a rookie in it); null when his rookie season isn't known. */
const seasonsPlayed = (rookieYear: number | null | undefined, season: number): number | null => (rookieYear == null ? null : Math.max(0, season - rookieYear));
const draftPicks = (ids: readonly { gsis_id: string; draft_number?: number | null }[]): Map<string, number | null> =>
  new Map(ids.map((i) => [i.gsis_id, i.draft_number ?? null]));

interface NextSeasonSource {
  rows: readonly PlayerGameRow[];
  pff: Pick<PffRoleIndex, "players"> | null;
  sleeperOf: ReadonlyMap<string, string>;
  nameOf: ReadonlyMap<string, string>;
  /** gsis → overall draft pick (nfl_player_ids; read for this season's rookies). */
  pickOf: ReadonlyMap<string, number | null>;
  /** gsis → his rookie season (nfl_player_ids): who is coming off a rookie year is read from it, as the fit reads it
   *  (Sleeper's years_exp rolls over in the offseason, months before next season's line stops mattering). */
  rookieYearOf: ReadonlyMap<string, number | null>;
}

/** The players whose line was read as "on a reserve list" in the season's last saves (week 18 on). Once the season is
 *  over Sleeper clears an injury status long before next season's line stops mattering, so the mark is kept. */
async function savedHurt(db: Admin, season: number): Promise<Set<string>> {
  const { data, error } = await db.from("projection_outlook_rows").select("gsis_id")
    .eq("season", season).eq("kind", "next").gte("week", 18).eq("data->>hurt", "true").order("taken_at", { ascending: false }).limit(2000);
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
    const run = await loadDraftYear(db, inWindow ? getCfdReader() : null, classYear, now, draftOriginals(classYear));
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
  season: number, src: NextSeasonSource, roster: NextSeasonRoster, directory: Directory, now: number,
  read: { picks: DraftPickRow[]; notes: string[] }
): Promise<{ rows: NextSeasonRow[]; rooms: RookieRooms; info: Record<string, unknown> }> {
  const context = rosterContext({ season, rows: src.rows, sleeperOf: (gsis) => src.sleeperOf.get(gsis) ?? null, modelPosition, roster });
  const teamRooms = rookieTeamContext({ rows: src.rows, season, shares: context.shares, teamNext: (p) => context.views.get(p.gsis)?.team ?? null, modelPosition });
  const rooms = allRookieRooms(new Set([...context.shares.values()].map((s) => s.team)), teamRooms.room);
  const classYear = season + 1;
  const notes = [...read.notes];
  const picks = read.picks;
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
 * D6 (offseason depth chart plan, 2026-12-13): the weight the model gives the user's chart, earned by his graded
 * record (lib/depthChartGrade.ts): his charts for the two seasons before `chartSeason` whose Week 1 the app still
 * holds, graded in the same part of the year as now. No season graded at Week 1 = the model file's weights. A failure
 * never stops the save: the file's weights stand, with a note.
 */
async function chartTrust(db: Admin, userId: string | undefined, chartSeason: number, now: number, directory: Directory): Promise<{ model: NextSeasonModel; info: Record<string, unknown> }> {
  const phase = chartPhase("", chartSeason, now);
  if (!userId || !NEXT_SEASON.chart) return { model: NEXT_SEASON, info: { from: "model file" } };
  try {
    const saved = await savedChartDays(db, userId);
    const teamNow = (sid: string) => { const d = directory?.[sid]; return d ? nflTeamId(d.team) : undefined; };
    const records = [];
    for (const season of [chartSeason - 2, chartSeason - 1]) {
      const days = saved.get(season);
      if (days?.length) records.push(await loadSeasonRecord(db, { userId, season, days, now, teamNow }));
    }
    const trust = trustForNow(records, phase);
    const graded = records.filter((r) => r.week1).map((r) => r.season);
    if (!trust) return { model: NEXT_SEASON, info: { from: "model file", phase: PHASE_LABEL[phase], graded } };
    const weights = Object.fromEntries(trust.map((t) => [t.pos, t.trust]));
    return {
      model: { ...NEXT_SEASON, chart: { ...NEXT_SEASON.chart, trust: { ...NEXT_SEASON.chart.trust, ...weights } } },
      info: { from: "his record", phase: PHASE_LABEL[phase], graded, read: trust.map((t) => ({ pos: t.pos, trust: t.trust, places: t.n, own: t.own, rate: t.rate })) },
    };
  } catch (err) {
    log.error("depth chart record not read", { err: String(err) });
    return { model: NEXT_SEASON, info: { from: "model file", error: err instanceof Error ? err.message : String(err) } };
  }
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
  // D3: the user's depth chart for next season (none saved, or 142 not run: nothing read from it), and the class's
  // real picks (once its draft is in they replace the chart's draft adds).
  let chart: Awaited<ReturnType<typeof loadDepthChart>> = { doc: null, day: null, notes: [] };
  try {
    chart = await loadDepthChart(db, season + 1);
  } catch (err) {
    chart.notes.push(`depth chart not read (${err instanceof Error ? err.message : String(err)})`);
  }
  const classNotes: string[] = [];
  const picks = await classPicks(db, season + 1, now, classNotes);
  const roster = await loadRosterFacts(db, season, new Date(now), directory, undefined, chart.doc);
  const assumeGone = freeAgentsAssumedGone(now, season);
  const september = Date.parse(`${season + 1}-09-01T00:00:00Z`);
  const classPicksRead: ClassPick[] = picks.flatMap((p) => {
    const team = teamCode(p.nfl_team_id), pos = draftSkillPosition(p.position);
    return team && pos ? [{ team, pos, overall: p.overall }] : [];
  });
  // D8c: an add tied to a pick reads at that pick's projected number (the coming draft's order in the situation).
  const picksNow = pickIndex(roster.situation, season + 1);
  const chartRead = readChart({
    doc: chart.doc, picks: classPicksRead,
    pickAt: (p) => { const at = picksNow.get(pickKey(p)); return at ? { holder: at.holder, overall: at.slot.overall } : null; },
    // His team next season as the chart sees it: Sleeper's, or where a leaving call / the chart sends him.
    teamOf: (sid) => {
      const f = roster.facts("", sid);
      return f.call === "goes" || f.teamNow === null ? f.to ?? null : f.teamNow ?? null;
    },
  });
  const rosterInput: NextSeasonRoster = { pff: src.pff, facts: roster.facts, clock: { assumeGone, preseason }, chart: chartRead };
  // D6: how much his chart's order counts, from his graded record (the file's weights until a season is graded).
  const trust = chart.doc ? await chartTrust(db, chart.userId, season + 1, now, directory) : { model: NEXT_SEASON, info: { from: "model file" } };
  // After the regular season (week 19 saves) a reserve mark from the season's last saves stands.
  const hurtBefore = week >= 19 ? await savedHurt(db, season) : new Set<string>();
  const next: NextSeasonRow[] = projectNextSeasonRows(trust.model, {
    season, rows: src.rows, modelPosition, yearsToSeptember: (september - now) / (365.25 * 86400_000),
    who: (gsis) => {
      const sid = src.sleeperOf.get(gsis) ?? null;
      const d = sid && directory ? directory[sid] : null;
      return {
        sleeperId: sid, name: src.nameOf.get(gsis) ?? d?.full_name ?? null, team: d?.team ?? null, age: d?.age ?? null,
        exp: seasonsPlayed(src.rookieYearOf.get(gsis), season) ?? d?.years_exp ?? null,
        pick: src.pickOf.get(gsis) ?? null, reserve: isReserveStatus(d?.injury_status) || hurtBefore.has(gsis),
      };
    },
    roster: rosterInput,
    // This season's early picks, played or not: one who missed the whole year has no game row to be found by.
    unplayed: [...src.rookieYearOf].flatMap(([gsis, year]) => {
      const pick = src.pickOf.get(gsis), sid = src.sleeperOf.get(gsis);
      return year === season && pick != null && pick >= 1 && pick <= EARLY_PICK && sid && directory?.[sid]?.position ? [{ gsis, position: directory[sid].position }] : [];
    }),
  });
  if (next.length === 0) return { skipped: `no player with a line for ${season + 1} yet` };
  // Stage 16: the incoming class (a failure never stops the veterans' save).
  let rookies: Awaited<ReturnType<typeof rookieRows>> = { rows: [], rooms: {}, info: {} };
  try {
    rookies = await rookieRows(season, src, rosterInput, directory, now, { picks, notes: classNotes });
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
    depthChart: { day: chart.day, ...chartRead.summary, trust: trust.info, notes: chart.notes },
    rookies: rookies.info, rookieRooms: rookies.rooms,
  },
    next.map((r) => ({ gsis: r.gsis, sleeperId: r.sleeperId, name: r.name, pos: r.pos, team: r.team, data: { age: r.age, games: r.games, st: r.st, base: r.base, baseGames: r.baseGames, why: r.why, status: r.status ?? null, from: r.from ?? null, ...(r.behind ? { behind: r.behind } : {}), ...(r.backup ? { backup: true } : {}), ...(r.prev ? { prev: r.prev } : {}), ...(r.rookie ? { rookie: r.rookie } : {}), ...(r.hurt ? { hurt: true } : {}), ...(r.lost ? { lost: true } : {}) } })));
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
  const next = await saveNextSeason(db, season, 19, new Date().toISOString(), { rows: inputs.rows, pff: inputs.pff, sleeperOf, nameOf, pickOf: draftPicks(inputs.ids), rookieYearOf: rookieYears(inputs.ids) }, directory, Date.now(), preseason);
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
  result.next = await saveNextSeason(db, season, week, takenAt, { rows: inputs.rows, pff: inputs.pff, sleeperOf: ctx.sleeperOf, nameOf: ctx.nameOf, pickOf: draftPicks(inputs.ids), rookieYearOf: rookieYears(inputs.ids) }, directory, now, preseason);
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
  resetColumnChecks();
  const { current: season } = modelDataSeasons(new Date(started));
  const summary: Record<string, unknown> = { season };

  const { error: tableErr } = await supabase.from("projection_model_runs").select("id", { count: "exact", head: true }).eq("season", season);
  if (tableErr) {
    log.error("projection_model_runs read failed (migration 113 applied?)", { err: tableErr.message });
    return NextResponse.json({ ok: false, error: tableErr.message }, { status: 500 });
  }

  // The model's inputs are read once, and only by a step that needs them.
  let prepared: Promise<Prepared> | null = null;
  const context = () => (prepared ??= prepareLiveModel(supabase, season));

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
