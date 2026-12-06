"use client";
import { useCallback, useEffect, useState } from "react";
import type { TeamRunSummary } from "../lib/projections/modelRun";
import { supabase } from "../lib/supabaseclient";
import { logger } from "../lib/logger";
import { selectAll } from "../lib/supabasePages";
import {
  finishedPlayers, latestOutsideSnapshot, liveRunsToRead, upcomingPlayers, weekRuledOut,
  type HubPlayer, type HubRuledOut, type HubRunMeta, type ModelHubRow, type SourceHubRow, type WeekGrade,
} from "../lib/projections/hubRows";

// ============================================================
// useProjectionsHub — the Projections Hub's reads (stage 6 of the
// 2026-11-29 prediction-model plan). Shared tables, read-only for signed-in
// users (migrations 111–113): the season's index once (games, the model's
// and the outside sources' saves, the graded weeks), then the chosen week
// (a week ahead: the latest saves; a graded week: the finals and the real
// lines), and a player's reasons when his row is opened.
// ============================================================

const log = logger("hooks/useProjectionsHub");

/** The live saves' rows, with each one's chance to play once migration 116 is applied (without it, the same read minus p_play)
 *  and the line with the user's calls (migration 114). */
async function readModelRows(runIds: string[]): Promise<ModelHubRow[]> {
  try {
    return await selectAll<ModelHubRow>((from, to) => supabase.from("projection_model_rows")
      .select("run_id, gsis_id, sleeper_id, name, position, team, opponent, game_id, kickoff_at, tier, stats, stats_alone, vegas, pff_behind, p_play, calls")
      .in("run_id", runIds).order("run_id").order("gsis_id").range(from, to));
  } catch (err) {
    if (!/p_play|calls/.test(String(err instanceof Error ? err.message : err))) throw err;
    return selectAll<ModelHubRow>((from, to) => supabase.from("projection_model_rows")
      .select("run_id, gsis_id, sleeper_id, name, position, team, opponent, game_id, kickoff_at, tier, stats, stats_alone, vegas, pff_behind")
      .in("run_id", runIds).order("run_id").order("gsis_id").range(from, to));
  }
}

/** Each live save's list of who it left out (inputs.ruledOut); a failed read is an empty list, never a failed week. */
async function readRuledOut(runIds: string[]): Promise<Map<string, HubRuledOut[]>> {
  if (runIds.length === 0) return new Map();
  const { data, error } = await supabase.from("projection_model_runs").select("id, ruled_out:inputs->ruledOut").in("id", runIds);
  if (error) {
    log.warn("projection_model_runs ruled-out read failed", { err: error.message });
    return new Map();
  }
  return new Map(((data ?? []) as Array<{ id: string; ruled_out: HubRuledOut[] | null }>).map((r) => [r.id, Array.isArray(r.ruled_out) ? r.ruled_out : []]));
}

/** The season the model's tables hold now (lib/projections/hubRows.ts; re-exported for the hub's callers). */
export { hubSeason } from "../lib/projections/hubRows";

export interface HubGame {
  game_id: string;
  week: number;
  away_team: string;
  home_team: string;
  kickoff_at: string | null;
  away_score: number | null;
  home_score: number | null;
}

export interface HubIndex {
  games: HubGame[];
  runs: HubRunMeta[];
  snapshots: Array<{ id: string; week: number; kind: string; label: string; taken_at: string }>;
  grades: WeekGrade[];
  /** projection_model_runs isn't there yet. */
  migrationMissing: boolean;
}

export interface RunInfo {
  label: string;
  kind: string;
  taken_at: string;
  inputs: {
    teamGames?: number; players?: number; vegasTeams?: number; pffRead?: number | null; pffBehindTeams?: string[];
    ruledOut?: HubRuledOut[];
    added?: Array<{ id: string; team: string; why: string; name: string | null }>;
    /** Stage 8: the starters the team layer used where nflverse listed another QB. */
    qbStarters?: Array<{ gameId: string; team: string; from: string | null; to: string; fromName: string | null; toName: string | null }>;
    context?: { groups?: string[]; weatherTable?: boolean; forecastGames?: number; climateGames?: number; callerTable?: boolean; savedCallers?: number };
    /** The game statuses read from ESPN's notes because the saved injury report didn't have them yet (2026-12-04). */
    liveReport?: Array<{ id: string; name: string | null; team: string; status: string; practice: string | null; at: string }> | { error: string };
  };
  /** Each offense's team-layer line (stage 8: with its weather, QB and play-caller). */
  teams?: TeamRunSummary[];
}

export interface WeekData {
  week: number;
  /** "finished": graded finals + real lines; "ahead": the latest saves. */
  mode: "finished" | "ahead";
  players: HubPlayer[];
  /** The latest live model save of the week (its counts, and who it left out of the games still ahead). */
  run: RunInfo | null;
  /** A week ahead: who the model has out, each team from its covering save (hubRows weekRuledOut). */
  ruledOut: HubRuledOut[];
  outsideTakenAt: string | null;
}

const isMissingRelation = (msg: string) => /does not exist|schema cache|Could not find the table/i.test(msg);

/** A week every game of which has a final score. */
export const weekFinished = (games: readonly HubGame[], week: number) => {
  const list = games.filter((g) => g.week === week);
  return list.length > 0 && list.every((g) => g.away_score != null && g.home_score != null);
};

/** The week to open on: the first with a game not final, else the last. */
export function defaultWeek(games: readonly HubGame[]): number | null {
  const weeks = [...new Set(games.map((g) => g.week))].sort((a, b) => a - b);
  return weeks.find((w) => !weekFinished(games, w)) ?? weeks[weeks.length - 1] ?? null;
}

function weekGames(games: readonly HubGame[], week: number) {
  const out = new Map<string, { opponent: string; kickoffAt: string | null }>();
  for (const g of games.filter((x) => x.week === week)) {
    out.set(g.home_team, { opponent: g.away_team, kickoffAt: g.kickoff_at });
    out.set(g.away_team, { opponent: g.home_team, kickoffAt: g.kickoff_at });
  }
  return out;
}

export function useProjectionsHub(season: number, names: ReadonlyMap<string, string>) {
  const [index, setIndex] = useState<HubIndex | null>(null);
  const [indexError, setIndexError] = useState<string | null>(null);
  const [week, setWeek] = useState<number | null>(null);
  const [weekData, setWeekData] = useState<WeekData | null>(null);
  const [loadingWeek, setLoadingWeek] = useState(false);
  const [weekError, setWeekError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [games, runs, snapshots, grades] = await Promise.all([
          selectAll<HubGame>((from, to) => supabase.from("nfl_games").select("game_id, week, away_team, home_team, kickoff_at, away_score, home_score")
            .eq("season", season).order("game_id").range(from, to)),
          selectAll<HubRunMeta>((from, to) => supabase.from("projection_model_runs").select("id, week, kind, label, taken_at")
            .eq("season", season).order("taken_at").range(from, to)).catch((err: Error) => {
            if (isMissingRelation(err.message)) return null;
            throw err;
          }),
          selectAll<HubIndex["snapshots"][number]>((from, to) => supabase.from("projection_snapshots").select("id, week, kind, label, taken_at")
            .eq("season", season).order("taken_at").range(from, to)),
          selectAll<WeekGrade>((from, to) => supabase.from("projection_week_grades").select("week, rows")
            .eq("season", season).order("week").range(from, to)).catch((err: Error) => {
            if (isMissingRelation(err.message)) return [] as WeekGrade[];
            throw err;
          }),
        ]);
        if (cancelled) return;
        setIndex({ games, runs: runs ?? [], snapshots, grades, migrationMissing: runs == null });
        setIndexError(null);
        setWeek((w) => w ?? defaultWeek(games));
      } catch (err) {
        if (cancelled) return;
        log.error("projections hub index read failed", { err: String(err) });
        setIndexError(String(err instanceof Error ? err.message : err));
      }
    })();
    return () => { cancelled = true; };
  }, [season, reloadKey]);

  useEffect(() => {
    if (!index || week == null) return;
    let cancelled = false;
    (async () => {
      setLoadingWeek(true);
      try {
        const games = weekGames(index.games, week);
        const graded = index.grades.some((g) => g.week === week) && weekFinished(index.games, week);
        // With the week's kickoffs: a game played before the latest morning save keeps its last line before kickoff.
        const live = liveRunsToRead(index.runs, week, index.games.filter((g) => g.week === week).map((g) => g.kickoff_at));
        const latestRun = live[live.length - 1] ?? null;
        const runInfoP = latestRun
          ? supabase.from("projection_model_runs").select("label, kind, taken_at, inputs, teams").eq("id", latestRun.id).maybeSingle()
          : Promise.resolve({ data: null, error: null });

        let players: HubPlayer[];
        let ruledOut: HubRuledOut[] = [];
        let outsideTakenAt: string | null = null;
        if (graded) {
          const [finals, actuals] = await Promise.all([
            selectAll<SourceHubRow>((from, to) => supabase.from("projection_week_finals").select("source, sleeper_id, name, position, team, fpts, stats")
              .eq("season", season).eq("week", week).order("source").order("sleeper_id").range(from, to)),
            selectAll<{ sleeper_id: string; position: string; team: string | null; stats: Record<string, number> }>((from, to) =>
              supabase.from("nfl_weekly_actuals").select("sleeper_id, position, team, stats").eq("season", season).eq("week", week).order("sleeper_id").range(from, to)),
          ]);
          players = finishedPlayers(finals, actuals, games, names);
        } else {
          const snap = latestOutsideSnapshot(index.snapshots, week);
          outsideTakenAt = snap?.taken_at ?? null;
          const [modelRows, outs, outside] = await Promise.all([
            live.length === 0 ? Promise.resolve([] as ModelHubRow[]) : readModelRows(live.map((r) => r.id)),
            readRuledOut(live.map((r) => r.id)),
            !snap ? Promise.resolve([] as SourceHubRow[]) : selectAll<SourceHubRow>((from, to) =>
              supabase.from("projection_snapshot_rows").select("source, sleeper_id, name, position, team, fpts, stats")
                .eq("snapshot_id", snap.id).order("id").range(from, to)),
          ]);
          players = upcomingPlayers(live, modelRows, outside, games);
          ruledOut = weekRuledOut(live, modelRows, outs);
        }
        const { data: run, error: runErr } = await runInfoP;
        if (runErr) log.warn("projection_model_runs read failed", { err: runErr.message });
        if (cancelled) return;
        setWeekData({ week, mode: graded ? "finished" : "ahead", players, run: (run as RunInfo | null) ?? null, ruledOut, outsideTakenAt });
        setWeekError(null);
      } catch (err) {
        if (cancelled) return;
        log.error("projections hub week read failed", { week, err: String(err) });
        setWeekError(String(err instanceof Error ? err.message : err));
      } finally {
        if (!cancelled) setLoadingWeek(false);
      }
    })();
    return () => { cancelled = true; };
  }, [index, week, season, names]);

  /** A player's reasons from the latest live model save that had him (null: none saved). */
  const loadReasons = useCallback(async (forWeek: number, sleeperId: string): Promise<{ reasons: string[]; takenAt: string } | null> => {
    const { data, error } = await supabase.from("projection_model_reasons").select("reasons, taken_at")
      .eq("season", season).eq("week", forWeek).eq("sleeper_id", sleeperId).limit(1).maybeSingle();
    if (error) {
      log.warn("projection_model_reasons read failed", { err: error.message });
      return null;
    }
    return data ? { reasons: (data.reasons as string[]) ?? [], takenAt: data.taken_at as string } : null;
  }, [season]);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  // "Run the model now" (2026-12-04): POST /api/projections/run makes the cron's weekly save at this moment (about
  // 16 seconds), then the index is read again so the new save's lines show.
  const [runState, setRunState] = useState<RunNowState>({ running: false, note: null, failed: false });
  const runNow = useCallback(async () => {
    setRunState({ running: true, note: null, failed: false });
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        setRunState({ running: false, note: "Sign in again to run the model.", failed: true });
        return;
      }
      const res = await fetch("/api/projections/run", { method: "POST", headers: { Authorization: `Bearer ${session.access_token}` } });
      const body = (await res.json().catch(() => null)) as RunNowAnswer | null;
      if (!res.ok || !body) {
        const note = res.status === 429 ? "The model was run several times in the last few minutes. Try again shortly." : body?.error ?? `The run failed (${res.status}).`;
        setRunState({ running: false, note, failed: true });
        return;
      }
      let note: string;
      if (body.saved) {
        const statuses = body.liveStatuses ? `, with ${body.liveStatuses} game status${body.liveStatuses === 1 ? "" : "es"} posted since the last injury report read` : "";
        note = `Week ${body.week} run again just now: ${body.rows ?? 0} players across ${body.teamGames ?? 0} offenses${statuses}.`;
      } else if (body.fresh) {
        note = "The model saved this week less than three minutes ago, so that save stands.";
      } else {
        note = body.skipped ?? "Another save was just made, so that one stands.";
      }
      setRunState({ running: false, note, failed: false });
      if (body.week != null) setWeek(body.week);
      setReloadKey((k) => k + 1);
    } catch (err) {
      log.warn("run-now failed", { err: String(err) });
      setRunState({ running: false, note: "The run didn't reach the server. Check the connection and try again.", failed: true });
    }
  }, []);

  return { index, indexError, week, setWeek, weekData, loadingWeek, weekError, loadReasons, reload, runNow, runState };
}

/** The "Run the model now" button's state: running, and what the last run said. */
export interface RunNowState {
  running: boolean;
  note: string | null;
  failed: boolean;
}

interface RunNowAnswer {
  ok?: boolean; week?: number; saved?: boolean; rows?: number; teamGames?: number; liveStatuses?: number; fresh?: string; skipped?: string; error?: string;
}
