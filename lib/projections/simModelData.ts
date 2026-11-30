// ============================================================
// Reads the model rows the Season Simulator needs (stage 13; simModel.ts
// builds the simulation from them). One reader for the browser (anon,
// signed in) and the sim-history cron (service role): the caller passes its
// Supabase client.
// ============================================================
//   this week   the live saves covering each game (lineupModel.ts
//               coveringRuns: the newest save before its kickoff); the
//               browser passes the lineup tools' copy instead of reading it
//               again
//   next week   its live saves the same way (from Tuesday's morning save on,
//               while Sleeper still shows the week just played)
//   past weeks  SIM_LOOKBACK_WEEKS back: the retro save (every team, who
//               suited up known) where there is one, else the live saves
// Tables: projection_model_runs / projection_model_rows (113; p_play 116,
// calls 114 / 118, read without them on a database that lacks them), nfl_games.
// ============================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { selectAll } from "../supabasePages";
import { coveringRuns, modelWeekLines, switchVerdict, type LineupModelDbRow, type ModelWeek, type SwitchVerdict } from "./lineupModel";
import { SIM_LOOKBACK_WEEKS, SimModel, type SimModelData } from "./simModel";
import type { HubRunMeta, WeekGrade } from "./hubRows";

const ROW_COLUMNS = "run_id, gsis_id, sleeper_id, name, position, team, opponent, game_id, kickoff_at, stats";

/** The saves' rows with the chance to play and the calls line (without them on a database before 116 / 114). */
export async function readModelRows(db: SupabaseClient, runIds: readonly string[]): Promise<LineupModelDbRow[]> {
  if (runIds.length === 0) return [];
  const ids = [...runIds];
  try {
    return await selectAll<LineupModelDbRow>((from, to) => db.from("projection_model_rows")
      .select(`${ROW_COLUMNS}, p_play, calls`).in("run_id", ids).order("run_id").order("gsis_id").range(from, to));
  } catch (err) {
    if (!/p_play|calls/.test(String(err instanceof Error ? err.message : err))) throw err;
    return selectAll<LineupModelDbRow>((from, to) => db.from("projection_model_rows")
      .select(ROW_COLUMNS).in("run_id", ids).order("run_id").order("gsis_id").range(from, to));
  }
}

/** Which saves each week needs: this and next week's covering live saves, past weeks' retro (else covering live). */
export function simRunsByWeek(
  week: number, runs: readonly HubRunMeta[], games: readonly { game_id: string; week: number; kickoff_at: string | null }[],
  lookback = SIM_LOOKBACK_WEEKS
): Map<number, HubRunMeta[]> {
  const out = new Map<number, HubRunMeta[]>();
  for (let w = week + 1; w >= Math.max(1, week - lookback); w--) {
    const ofWeek = runs.filter((r) => r.week === w);
    const retro = ofWeek.filter((r) => r.kind === "retro").sort((a, b) => Date.parse(b.taken_at) - Date.parse(a.taken_at))[0];
    const picked = w < week && retro ? [retro] : coveringRuns(ofWeek, games.filter((g) => g.week === w));
    if (picked.length) out.set(w, picked);
  }
  return out;
}

/**
 * The Simulator's model rows for `season` / `week` (null: no save for any week in the window). `current`: this week's
 * lines already read (the lineup tools'), so they aren't read again; undefined reads them.
 */
export async function loadSimModelData(db: SupabaseClient, season: number, week: number, current?: ModelWeek | null): Promise<SimModelData | null> {
  const from = Math.max(1, week - SIM_LOOKBACK_WEEKS);
  const [runs, games] = await Promise.all([
    selectAll<HubRunMeta>((a, b) => db.from("projection_model_runs").select("id, week, kind, label, taken_at")
      .eq("season", season).gte("week", from).lte("week", week + 1).order("taken_at").order("id").range(a, b)),
    selectAll<{ game_id: string; week: number; kickoff_at: string | null }>((a, b) => db.from("nfl_games").select("game_id, week, kickoff_at")
      .eq("season", season).gte("week", from).lte("week", week + 1).order("game_id").range(a, b)),
  ]);
  const byWeek = simRunsByWeek(week, runs, games);
  if (current !== undefined) byWeek.delete(week);
  const ids = [...byWeek.values()].flat().map((r) => r.id);
  const rows = await readModelRows(db, ids);
  const weeks = new Map<number, ModelWeek>();
  for (const [w, list] of byWeek) {
    const keep = new Set(list.map((r) => r.id));
    weeks.set(w, modelWeekLines(season, w, list, rows.filter((r) => keep.has(r.run_id))));
  }
  const cur = current !== undefined ? current : weeks.get(week) ?? null;
  weeks.delete(week);
  const others = [...weeks.values()].filter((w) => w.simLines.length > 0).sort((a, b) => b.week - a.week);
  if (!cur && others.length === 0) return null;
  return { season, week, current: cur && cur.simLines.length > 0 ? cur : null, others };
}

/** The switch rule's verdict (K4) from the graded live weeks: the lineup tools' default, and the cron's. */
export async function loadSwitchVerdict(db: SupabaseClient, season: number): Promise<SwitchVerdict> {
  const runs = await selectAll<{ week: number; kind: string }>((from, to) =>
    db.from("projection_model_runs").select("week, kind").eq("season", season).order("week").order("id").range(from, to));
  const liveWeeks = [...new Set(runs.filter((r) => r.kind !== "retro").map((r) => r.week))];
  const grades = liveWeeks.length === 0 ? [] : await selectAll<WeekGrade>((from, to) =>
    db.from("projection_week_grades").select("week, rows").eq("season", season).in("week", liveWeeks).order("week").range(from, to));
  return switchVerdict(season, grades);
}

export interface SimModelPick {
  model: SimModel | null;
  source: "consensus" | "model";
  /** Why (the response says it). */
  reason: string;
}

/**
 * The sim-history cron's projections: the model once the switch rule passes (what every device that never picked
 * shows), with this week's chances read at `now`; else, or with no save in the window, the consensus.
 */
export async function pickSimModel(db: SupabaseClient, season: number, week: number, now: number): Promise<SimModelPick> {
  const verdict = await loadSwitchVerdict(db, season);
  if (!verdict.passes) {
    return { model: null, source: "consensus", reason: `switch rule: consensus (${verdict.weeks.length} full live week${verdict.weeks.length === 1 ? "" : "s"}${verdict.behind.length ? `, behind at ${verdict.behind.join(", ")}` : ""})` };
  }
  const data = await loadSimModelData(db, season, week);
  if (!data) return { model: null, source: "consensus", reason: `no model save for weeks ${Math.max(1, week - SIM_LOOKBACK_WEEKS)}–${week + 1}` };
  const model = new SimModel(data, { chanceAt: now });
  return { model, source: "model", reason: `switch rule: model (${model.size} players with a line${data.current ? "" : `, none this week`})` };
}
