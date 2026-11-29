// ============================================================
// Cron — save every outside projection before the games, and the
// real stat lines after (stage 1 of the 2026-11-29 prediction-model
// plan; tables in migration 111).
// ============================================================
// Runs hourly at :40 through the season (vercel.json). Each run decides
// what to do from the clock and the week's schedule (planSnapshotRun in
// lib/projections/sourceRows.ts):
//   - routine save: Tuesday, Wednesday, Friday and Sunday mornings (ET)
//   - pre-kickoff save: when a kickoff is 5–65 minutes away (after
//     inactives), once per kickoff time. Every player is saved, so a
//     player's final projection is the last save before his kickoff.
//   - actuals: the finished week's Sleeper stat lines, Tuesday,
//     Wednesday and Friday mornings (stat corrections land)
//   - backfill: every finished week of this season gets Sleeper,
//     ESPN and FantasyPros (all serve past weeks; numberFire doesn't), a
//     few per run, and their actuals
// Sources: Sleeper (RotoWire), FantasyPros (anonymous pages show only the
// top 10 per position since its redesign), numberFire, ESPN. Labels make
// every save idempotent (UNIQUE season, week, label).
//
// Auth: Authorization: Bearer ${CRON_SECRET} (verifyCron). Writes with the
// service-role client; the tables are read-only for signed-in users.
// ============================================================

import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "../../../../lib/supabaseAdmin";
import { logger } from "../../../../lib/logger";
import { verifyCron } from "../../../../lib/server/verifyCron";
import {
  fetchEspnPlayers, fetchEspnProjections, fetchFantasyProsProjections, fetchNumberFireProjections, fetchSleeperPlayers,
  fetchSleeperProjections, fetchSleeperState, fetchSleeperWeekStats, fetchWeekSchedule, type SlimSleeperPlayer,
} from "../../../../lib/server/projectionSources";
import {
  cleanActualLine, isStaleNumberFire, mapEspnProjections, matchSleeperIds, planSnapshotRun, upcomingKickoffs,
  type EspnPlayerRaw,
  type ProjectionSource, type SourceProjectionRow,
} from "../../../../lib/projections/sourceRows";
import { fantasySkillPosition } from "../../../../lib/helpers/playerPosition";

const log = logger("cron/projection-snapshots");

export const maxDuration = 300;

/** Past source-weeks backfilled per run (FantasyPros is four page loads each). */
const BACKFILL_SOURCE_WEEKS_PER_RUN = 6;
const BACKFILL_ACTUAL_WEEKS_PER_RUN = 4;
const BACKFILL_SOURCES = ["sleeper", "espn", "fantasypros"] as const;
const INSERT_BATCH = 1000;

type Admin = NonNullable<ReturnType<typeof getSupabaseAdmin>>;

async function insertSnapshot(
  supabase: Admin,
  snapshot: { season: number; week: number; label: string; kind: "routine" | "pre_kickoff" | "backfill"; window_kickoff_at: string | null },
  rowsBySource: Partial<Record<ProjectionSource, SourceProjectionRow[] | null | "stale">>
): Promise<{ saved: boolean; rows: number; sources: Record<string, unknown> }> {
  const sources: Record<string, unknown> = {};
  for (const [source, rows] of Object.entries(rowsBySource)) {
    sources[source] = rows === "stale" ? { skipped: "stale" } : rows == null ? { error: "no answer" }
      : { rows: rows.length, matched: rows.filter((r) => r.sleeperId).length };
  }
  const { data, error } = await supabase
    .from("projection_snapshots")
    .upsert({ ...snapshot, sources }, { onConflict: "season,week,label", ignoreDuplicates: true })
    .select("id");
  if (error) throw new Error(`projection_snapshots insert failed: ${error.message}`);
  const id = Array.isArray(data) && data[0]?.id;
  if (!id) return { saved: false, rows: 0, sources }; // saved already (another run got there first)

  const rows = Object.values(rowsBySource)
    .flatMap((list) => (Array.isArray(list) ? list : []))
    .map((r) => ({ snapshot_id: id, source: r.source, sleeper_id: r.sleeperId, name: r.name, position: r.position, team: r.team, fpts: r.fpts, stats: r.stats }));
  let written = 0;
  for (let i = 0; i < rows.length; i += INSERT_BATCH) {
    const { error: rowErr } = await supabase.from("projection_snapshot_rows").insert(rows.slice(i, i + INSERT_BATCH));
    if (rowErr) {
      log.error("projection_snapshot_rows insert failed", { label: snapshot.label, batchStart: i, err: rowErr.message });
      continue;
    }
    written += Math.min(INSERT_BATCH, rows.length - i);
  }
  return { saved: true, rows: written, sources };
}

/** numberFire rows of the previous week's last save (to catch numberFire still showing that week). */
async function previousNumberFire(supabase: Admin, season: number, week: number): Promise<SourceProjectionRow[]> {
  if (week <= 1) return [];
  const { data: snaps } = await supabase
    .from("projection_snapshots")
    .select("id, taken_at")
    .eq("season", season).eq("week", week - 1).neq("kind", "backfill")
    .order("taken_at", { ascending: false }).limit(1);
  const id = snaps?.[0]?.id;
  if (!id) return [];
  const { data } = await supabase
    .from("projection_snapshot_rows")
    .select("name, position, fpts")
    .eq("snapshot_id", id).eq("source", "numberfire");
  return (data ?? []).map((r) => ({ source: "numberfire", name: r.name, position: r.position, team: null, sleeperId: null, fpts: r.fpts, stats: {} }));
}

async function saveActuals(
  supabase: Admin, season: number, week: number, players: Record<string, SlimSleeperPlayer>
): Promise<number | null> {
  const stats = await fetchSleeperWeekStats(season, week);
  if (!stats) return null;
  const fetchedAt = new Date().toISOString();
  const rows = Object.entries(stats).flatMap(([id, raw]) => {
    const p = players[id];
    const position = p ? fantasySkillPosition(p.position, p.fantasy_positions) : "";
    if (!["QB", "RB", "WR", "TE"].includes(position)) return [];
    const line = cleanActualLine(raw);
    return line ? [{ season, week, sleeper_id: id, position, team: p?.team ?? null, stats: line, fetched_at: fetchedAt }] : [];
  });
  let written = 0;
  for (let i = 0; i < rows.length; i += INSERT_BATCH) {
    const { error } = await supabase.from("nfl_weekly_actuals").upsert(rows.slice(i, i + INSERT_BATCH), { onConflict: "season,week,sleeper_id" });
    if (error) {
      log.error("nfl_weekly_actuals upsert failed", { season, week, err: error.message });
      continue;
    }
    written += Math.min(INSERT_BATCH, rows.length - i);
  }
  return written;
}

export async function GET(req: NextRequest): Promise<Response> {
  const unauthorized = verifyCron(req, log);
  if (unauthorized) return unauthorized;
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    log.error("Supabase service-role env vars not configured");
    return NextResponse.json({ error: "Server misconfiguration" }, { status: 500 });
  }

  const state = await fetchSleeperState();
  const season = Number(state?.season);
  if (!state || state.season_type !== "regular" || !Number.isFinite(season) || !state.week) {
    return NextResponse.json({ ok: true, skipped: "not the regular season", state });
  }

  // The week whose games are next: Sleeper's week until its last game is final, then the next.
  let week = Number(state.week);
  let schedule = await fetchWeekSchedule(season, week);
  if (schedule && upcomingKickoffs(schedule).length === 0 && week < 18) {
    const next = await fetchWeekSchedule(season, week + 1);
    if (next) { week += 1; schedule = next; }
  }
  if (!schedule) {
    log.warn("no schedule from ESPN", { season, week });
    return NextResponse.json({ ok: false, error: "schedule unavailable", season, week }, { status: 502 });
  }

  const { data: labelRows, error: labelErr } = await supabase.from("projection_snapshots").select("week, label, kind").eq("season", season);
  if (labelErr) {
    log.error("projection_snapshots read failed (migration 111 applied?)", { err: labelErr.message });
    return NextResponse.json({ ok: false, error: labelErr.message }, { status: 500 });
  }
  const labelsForWeek = new Set((labelRows ?? []).filter((r) => r.week === week).map((r) => r.label as string));

  const now = Date.now();
  const plan = planSnapshotRun(now, schedule, labelsForWeek);
  const summary: Record<string, unknown> = { season, week, plan };

  let players: Record<string, SlimSleeperPlayer> | null = null;
  const loadPlayers = async () => (players ??= await fetchSleeperPlayers());

  // ── 1. This week's save ──
  if (plan.label && plan.kind) {
    const dir = await loadPlayers();
    const [sleeper, fantasypros, numberfire, espn, priorNf] = await Promise.all([
      fetchSleeperProjections(season, week),
      fetchFantasyProsProjections(week),
      fetchNumberFireProjections(),
      fetchEspnProjections(season, week),
      previousNumberFire(supabase, season, week),
    ]);
    const nf = numberfire && isStaleNumberFire(numberfire, priorNf) ? "stale" as const : numberfire;
    if (dir) for (const rows of [sleeper, fantasypros, nf === "stale" ? null : nf, espn]) if (rows) matchSleeperIds(rows, dir);
    summary.save = await insertSnapshot(
      supabase,
      { season, week, label: plan.label, kind: plan.kind, window_kickoff_at: plan.windowKickoffAt ? new Date(plan.windowKickoffAt).toISOString() : null },
      { sleeper, fantasypros, numberfire: nf, espn }
    );
  }

  // ── 2. The finished week's real stats ──
  if (plan.pullActuals && week > 1) {
    const dir = await loadPlayers();
    summary.actuals = dir ? { week: week - 1, rows: await saveActuals(supabase, season, week - 1, dir) } : { error: "no player directory" };
  }

  // ── 3. Backfill past weeks of this season ──
  // Every finished week, even one with live saves: the week the cron went live had games before its
  // first save, and each source's numbers as it still serves them after the week are a reference too.
  const have = new Set((labelRows ?? []).map((r) => `${r.week}|${r.label}`));
  const todo: Array<{ week: number; source: (typeof BACKFILL_SOURCES)[number] }> = [];
  for (let w = 1; w < week && todo.length < BACKFILL_SOURCE_WEEKS_PER_RUN; w++) {
    for (const source of BACKFILL_SOURCES) {
      if (!have.has(`${w}|backfill:${source}`) && todo.length < BACKFILL_SOURCE_WEEKS_PER_RUN) todo.push({ week: w, source });
    }
  }
  if (todo.length > 0) {
    const dir = await loadPlayers();
    const done: unknown[] = [];
    let espnPlayers: EspnPlayerRaw[] | null | undefined;
    for (const job of todo) {
      if (job.source === "espn" && espnPlayers === undefined) espnPlayers = await fetchEspnPlayers(season);
      const rows = job.source === "sleeper" ? await fetchSleeperProjections(season, job.week)
        : job.source === "espn" ? (espnPlayers ? mapEspnProjections(espnPlayers, season, job.week) : null)
        : await fetchFantasyProsProjections(job.week);
      if (!rows) { done.push({ ...job, error: "no answer" }); continue; } // retried next run
      if (dir) matchSleeperIds(rows, dir);
      const result = await insertSnapshot(
        supabase,
        { season, week: job.week, label: `backfill:${job.source}`, kind: "backfill", window_kickoff_at: null },
        { [job.source]: rows }
      );
      done.push({ ...job, rows: result.rows });
    }
    summary.backfill = done;
  }

  // One indexed lookup per finished week (the primary key starts season, week).
  const finishedWeeks = Array.from({ length: Math.max(0, week - 1) }, (_, i) => i + 1);
  const present = await Promise.all(finishedWeeks.map(async (w) => {
    const { data } = await supabase.from("nfl_weekly_actuals").select("sleeper_id").eq("season", season).eq("week", w).limit(1);
    return (data?.length ?? 0) > 0;
  }));
  const missingActuals = finishedWeeks.filter((_, i) => !present[i]).slice(0, BACKFILL_ACTUAL_WEEKS_PER_RUN);
  if (missingActuals.length > 0) {
    const dir = await loadPlayers();
    if (dir) {
      const filled: unknown[] = [];
      for (const w of missingActuals) filled.push({ week: w, rows: await saveActuals(supabase, season, w, dir) });
      summary.actualsBackfill = filled;
    }
  }

  return NextResponse.json({ ok: true, ...summary });
}
