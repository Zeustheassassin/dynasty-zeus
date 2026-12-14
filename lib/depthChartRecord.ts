// ============================================================
// Reads what D6 grades the user's depth chart on (offseason depth chart plan
// D6, 2026-12-13; the grading itself is lib/depthChartGrade.ts). Works with
// any Supabase client: the Depth Charts tab's record panel reads as the
// signed-in user (RLS: his own charts; the NFL tables are readable by any
// signed-in user), the projection cron with the service role.
//
// Per season: the days he saved (user_depth_charts, migration 142), the
// chart of the last day in each part of the year, the Week-1 charts
// (nfl_depth_charts week 1, migration 112: the app keeps this season's and
// last season's, so an older season's places can't be graded any more), the
// Sleeper ids and rookie seasons of the players on them (nfl_player_ids),
// and the class's picks (cfd_draft_picks, migration 090; with each pick's
// original team from migration 143, D8d, so a tied add is graded on its pick).
// ============================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { cleanChart, type DepthChartDoc } from "./depthChartBuilder";
import {
  CHART_PHASES, gradeChart, lastDayPerPhase, phaseRecord, week1Truth,
  type ChartOutcome, type GradePick, type PhaseRecord, type Week1Truth,
} from "./depthChartGrade";
import { pickUses, type PickUse } from "./depthChartPicks";
import { nflDraftStart } from "./helpers/draftClass";
import { draftSkillPosition, selectDraftYear, type DraftPickRow } from "./nflDraft";
import type { DepthChartRow } from "./nflverse/ingest";
import { chartTiers } from "./projections/playerLayer";
import { selectAll } from "./supabasePages";

const isMissingTable = (msg: string) => /does not exist|schema cache|could not find/i.test(msg);
const ID_CHUNK = 150;

export interface SeasonRecord {
  season: number;
  /** Days he saved a chart for the season. */
  days: number;
  /** The charts graded: one per part of the year he saved in, in order. */
  phases: PhaseRecord[];
  /** What was in to grade on. */
  week1: boolean;
  draft: boolean;
  notes: string[];
}

/** The seasons an account has saved a chart for, each with its saved days (newest season first). */
export async function savedChartDays(db: SupabaseClient, userId: string): Promise<Map<number, string[]>> {
  const { data, error } = await db.from("user_depth_charts").select("season, day").eq("user_id", userId).order("season", { ascending: false }).order("day").limit(5000);
  if (error) {
    if (isMissingTable(error.message)) return new Map();
    throw new Error(`user_depth_charts read failed: ${error.message}`);
  }
  const out = new Map<number, string[]>();
  for (const r of (data ?? []) as { season: number; day: string }[]) (out.get(r.season) ?? out.set(r.season, []).get(r.season)!).push(r.day);
  return out;
}

async function chartOn(db: SupabaseClient, userId: string, season: number, day: string): Promise<DepthChartDoc> {
  const { data, error } = await db.from("user_depth_charts").select("chart").eq("user_id", userId).eq("season", season).eq("day", day).limit(1);
  if (error) throw new Error(`user_depth_charts read failed: ${error.message}`);
  return cleanChart((data as { chart: unknown }[] | null)?.[0]?.chart);
}

/** The season's Week-1 charts in Sleeper ids, and which of their players were that season's rookies. Null = not in. */
export async function loadWeek1(db: SupabaseClient, season: number, notes: string[]): Promise<{ truth: Week1Truth; rookies: Set<string> } | null> {
  const { data, error } = await db.from("nfl_depth_charts").select("week, team, taken_at, chart").eq("season", season).eq("week", 1);
  if (error) { notes.push(`Week-1 charts not read (${error.message})`); return null; }
  const rows = (data ?? []) as Pick<DepthChartRow, "week" | "team" | "taken_at" | "chart">[];
  if (rows.length === 0) return null;
  const gsis = [...new Set(rows.flatMap((r) => [...chartTiers(r.chart).keys()]))];
  const ids: { gsis_id: string; sleeper_id: string | null; rookie_year: number | null }[] = [];
  for (let i = 0; i < gsis.length; i += ID_CHUNK) {
    const chunk = gsis.slice(i, i + ID_CHUNK);
    const got = await selectAll<(typeof ids)[number]>((from, to) =>
      db.from("nfl_player_ids").select("gsis_id, sleeper_id, rookie_year").in("gsis_id", chunk).order("gsis_id").range(from, to));
    ids.push(...got);
  }
  const sleeperOf = new Map(ids.filter((r) => r.sleeper_id).map((r) => [r.gsis_id, String(r.sleeper_id)]));
  const rookies = new Set(ids.filter((r) => r.sleeper_id && r.rookie_year === season).map((r) => String(r.sleeper_id)));
  if (rows.length < 32) notes.push(`${rows.length} of 32 teams' Week-1 charts in`);
  return { truth: week1Truth(rows, (g) => sleeperOf.get(g)), rookies };
}

/** The class's picks: those at QB / RB / WR / TE, and every pick by its key where its original team is stored. */
export interface ClassPicks { picks: GradePick[]; uses: Map<string, PickUse> }

/** The class's picks once its draft has started (null before it, or with none stored). */
export async function loadClassPicks(db: SupabaseClient, season: number, now: number, notes: string[]): Promise<ClassPicks | null> {
  if (now < nflDraftStart(season).getTime()) return null;
  type Row = Pick<DraftPickRow, "overall" | "round" | "nfl_team_id" | "position" | "name" | "original_team_id">;
  const { data, error } = await selectDraftYear<Row>(db, season, "overall,round,nfl_team_id,position,name");
  if (error) { notes.push(`the ${season} draft not read (${error.message})`); return null; }
  const rows = data ?? [];
  if (rows.length === 0) return null;
  const picks = rows.flatMap((r) => {
    const pos = draftSkillPosition(r.position);
    return pos && r.nfl_team_id != null ? [{ teamId: r.nfl_team_id, pos, round: r.round, overall: r.overall, name: r.name, original: r.original_team_id ?? null }] : [];
  });
  return { picks, uses: pickUses(rows) };
}

/**
 * One season's record: the last chart saved in each part of the year, graded on what is in. A season with neither its
 * draft nor its Week 1 in has nothing graded (phases empty).
 */
export async function loadSeasonRecord(db: SupabaseClient, input: {
  userId: string; season: number; days: readonly string[]; now: number;
  teamNow: ChartOutcome["teamNow"];
  /** Already read (the cron reads the Week-1 charts and picks once for every account): skips the reads. */
  week1?: Awaited<ReturnType<typeof loadWeek1>>; picks?: ClassPicks | null;
}): Promise<SeasonRecord> {
  const notes: string[] = [];
  const w1 = input.week1 !== undefined ? input.week1 : await loadWeek1(db, input.season, notes);
  const picks = input.picks !== undefined ? input.picks : await loadClassPicks(db, input.season, input.now, notes);
  const out: SeasonRecord = { season: input.season, days: input.days.length, phases: [], week1: w1 != null, draft: picks != null, notes };
  if (!w1 && !picks) return out;
  const outcome: ChartOutcome = {
    season: input.season, week1: w1?.truth ?? null, picks: picks?.picks ?? null, pickUse: picks?.uses, teamNow: input.teamNow,
    isRookie: (id) => w1?.rookies.has(id) ?? false,
  };
  const last = lastDayPerPhase(input.days, input.season);
  for (const phase of CHART_PHASES) {
    const day = last[phase];
    if (!day) continue;
    const doc = await chartOn(db, input.userId, input.season, day);
    out.phases.push(phaseRecord(gradeChart(doc, day, outcome)));
  }
  return out;
}
