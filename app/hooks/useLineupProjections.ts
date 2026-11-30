"use client";
// ============================================================
// useLineupProjections — which projections the lineup tools use (stage 12 of
// the 2026-11-29 prediction-model plan): the Lineup Coach, the League
// Overview dot / To-Do and Gameday read the app's consensus or the model,
// one choice app-wide so they never disagree. The user picks with the toggle
// (kept on this device); until they do, the switch rule picks (K4: the
// consensus until the model matches it over full live weeks, overall and at
// every position; lineupModel.ts switchVerdict).
// When the model is wanted: the current week's lines, each game from the
// newest save before its kickoff (coveringRuns; re-checked every 10 minutes
// while the app is visible, rows re-read only when a newer save exists), as ProjectionRows for the selected league's
// scoring, and the week's simulated games (lineupSim.ts WeekDraws, built
// lazily per game) for ranges and win chances. The model stays wanted but
// inactive while it has no save for the week (the tools say so and use the
// consensus).
// Reads: projection_model_runs / _rows (migrations 113, 116, 114/118) and
// projection_week_grades for the rule (cached on the device for 6 hours).
// ============================================================
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../../lib/supabaseclient";
import { logger } from "../../lib/logger";
import { selectAll } from "../../lib/supabasePages";
import { useLocalStorage } from "../../lib/hooks/useLocalStorage";
import { DEFAULT_SCORING } from "../../lib/helpers/scoring";
import type { HubRunMeta, WeekGrade } from "../../lib/projections/hubRows";
import {
  coveringRuns, defaultLineupSource, isLineupSource, lastSettleAt, liveChance, modelProjectionRows, modelWeekLines, switchVerdict,
  type LineupModelDbRow, type LineupSource, type ModelWeek, type RuledOutEntry, type SwitchVerdict,
} from "../../lib/projections/lineupModel";
import { WeekDraws } from "../../lib/projections/lineupSim";
import { BROWSER_SIMS, RANGES_MODEL } from "../../lib/projections/rangesModel";
import { useVisibilityPolling } from "./useVisibilityPolling";
import type { ProjectionRow, SleeperPlayer } from "../../lib/types";

const log = logger("app/hooks/useLineupProjections");

const CHOICE_KEY = "dz.lineup.projectionSource";
const VERDICT_KEY = "dz.lineup.switchVerdict.v1";
const VERDICT_TTL_MS = 6 * 60 * 60_000;
const MODEL_POLL_MS = 10 * 60_000;
const NOW_TICK_MS = 60_000;

export type ModelStatus = "off" | "loading" | "ready" | "none" | "error";

export interface LineupProjections {
  /** Regular season with a week. */
  enabled: boolean;
  season: number;
  week: number;
  /** The user's pick on this device (null: the rule's). */
  choice: LineupSource | null;
  setChoice: (source: LineupSource | null) => void;
  /** The rule's verdict (null: offseason, or not read yet). */
  verdict: SwitchVerdict | null;
  /** What the tools are asked to use. */
  wanted: LineupSource;
  /** What they use: the model only once its week is loaded with lines. */
  active: LineupSource;
  modelStatus: ModelStatus;
  modelError: string | null;
  modelWeek: ModelWeek | null;
  /** The model's rows with the selected league's scoring (empty unless the model is active). */
  rows: ProjectionRow[];
  /** The week's simulated games (null unless the model is active). */
  draws: WeekDraws | null;
  /** The moment the chances to play are read at: moves only when a game's inactives come out (pass it to
   *  expectedProjectionFpts so memos don't rerun every minute). */
  chanceAt: number;
}

interface Inputs {
  season: number;
  week: number;
  enabled: boolean;
  players: Readonly<Record<string, SleeperPlayer>>;
  /** The selected league's scoring (null: the default). */
  scoring: Record<string, number> | null;
}

/** The week's simulated games with each line's chance to play at `chanceAt`. */
export function buildWeekDraws(week: ModelWeek, chanceAt: number, sims = BROWSER_SIMS): WeekDraws {
  return new WeekDraws(RANGES_MODEL, week.simLines.map((l) => ({
    sleeperId: l.sleeperId, gsis: l.gsis, gameId: l.gameId, team: l.team, pos: l.pos, stats: l.stats, chance: liveChance(l, chanceAt),
  })), sims);
}

function readCachedVerdict(season: number): SwitchVerdict | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(VERDICT_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { season: number; at: number; verdict: SwitchVerdict };
    return v.season === season && Date.now() - v.at < VERDICT_TTL_MS ? v.verdict : null;
  } catch {
    return null;
  }
}

async function loadVerdict(season: number): Promise<SwitchVerdict> {
  const runs = await selectAll<{ week: number; kind: string }>((from, to) =>
    supabase.from("projection_model_runs").select("week, kind").eq("season", season).order("week").range(from, to));
  const liveWeeks = [...new Set(runs.filter((r) => r.kind !== "retro").map((r) => r.week))];
  const grades = liveWeeks.length === 0 ? [] : await selectAll<WeekGrade>((from, to) =>
    supabase.from("projection_week_grades").select("week, rows").eq("season", season).in("week", liveWeeks).order("week").range(from, to));
  const verdict = switchVerdict(season, grades);
  try {
    localStorage.setItem(VERDICT_KEY, JSON.stringify({ season, at: Date.now(), verdict }));
  } catch { /* storage full: read again next time */ }
  return verdict;
}

/** The saves' rows with the chance to play and the calls line (migrations 116 / 114; without them, the line alone). */
async function readRows(runIds: string[]): Promise<LineupModelDbRow[]> {
  const base = "run_id, gsis_id, sleeper_id, name, position, team, opponent, game_id, kickoff_at, stats";
  try {
    return await selectAll<LineupModelDbRow>((from, to) => supabase.from("projection_model_rows")
      .select(`${base}, p_play, calls`).in("run_id", runIds).order("run_id").order("gsis_id").range(from, to));
  } catch (err) {
    if (!/p_play|calls/.test(String(err instanceof Error ? err.message : err))) throw err;
    return selectAll<LineupModelDbRow>((from, to) => supabase.from("projection_model_rows")
      .select(base).in("run_id", runIds).order("run_id").order("gsis_id").range(from, to));
  }
}

async function readRuledOut(runIds: string[]): Promise<Map<string, RuledOutEntry[]>> {
  const { data, error } = await supabase.from("projection_model_runs").select("id, ruled_out:inputs->ruledOut").in("id", runIds);
  if (error) {
    log.warn("projection_model_runs ruled-out read failed", { err: error.message });
    return new Map();
  }
  return new Map(((data ?? []) as Array<{ id: string; ruled_out: RuledOutEntry[] | null }>).map((r) => [r.id, Array.isArray(r.ruled_out) ? r.ruled_out : []]));
}

export function useLineupProjections({ season, week, enabled, players, scoring }: Inputs): LineupProjections {
  const [storedChoice, setStoredChoice] = useLocalStorage<LineupSource | null>(CHOICE_KEY, null);
  const choice = isLineupSource(storedChoice) ? storedChoice : null;
  const setChoice = useCallback((s: LineupSource | null) => setStoredChoice(s), [setStoredChoice]);

  const [verdict, setVerdict] = useState<SwitchVerdict | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const cached = readCachedVerdict(season);
    (cached ? Promise.resolve(cached) : loadVerdict(season))
      .then((v) => { if (!cancelled) setVerdict(v); })
      .catch((err) => log.warn("switch-rule read failed", { err: String(err) }));
    return () => { cancelled = true; };
  }, [enabled, season]);

  const wanted = defaultLineupSource(choice, enabled ? verdict : null);
  const wantModel = enabled && wanted === "model";

  const [model, setModel] = useState<{ key: string; status: ModelStatus; week: ModelWeek | null; error: string | null; latest: string | null }>(
    { key: "", status: "off", week: null, error: null, latest: null });
  const key = `${season}:${week}`;
  // The save the loaded lines end with (a re-check reads the rows again only when it moved), and a counter so an older
  // read finishing late never overwrites a newer one.
  const latestRef = useRef<string | null>(null);
  const requestRef = useRef(0);

  const loadModel = useCallback(async () => {
    const request = ++requestRef.current;
    try {
      const [runs, games] = await Promise.all([
        selectAll<HubRunMeta>((from, to) => supabase.from("projection_model_runs").select("id, week, kind, label, taken_at")
          .eq("season", season).eq("week", week).order("taken_at").range(from, to)),
        selectAll<{ game_id: string; kickoff_at: string | null }>((from, to) => supabase.from("nfl_games").select("game_id, kickoff_at")
          .eq("season", season).eq("week", week).order("game_id").range(from, to)),
      ]);
      const live = coveringRuns(runs, games);
      const latest = live.length ? `${key}|${live.map((r) => `${r.id}@${r.taken_at}`).join(",")}` : null;
      if (request !== requestRef.current || (latest && latest === latestRef.current)) return;
      if (!latest) {
        latestRef.current = null;
        setModel({ key, status: "none", week: null, error: null, latest: null });
        return;
      }
      const ids = live.map((r) => r.id);
      const [rows, ruledOut] = await Promise.all([readRows(ids), readRuledOut(ids)]);
      if (request !== requestRef.current) return;
      const lines = modelWeekLines(season, week, live, rows, ruledOut);
      latestRef.current = latest;
      setModel({ key, status: lines.lines.size > 0 ? "ready" : "none", week: lines, error: null, latest });
    } catch (err) {
      if (request !== requestRef.current) return;
      log.error("model lines read failed", { season, week, err: String(err) });
      // A failed re-check keeps the lines already loaded.
      setModel((m) => (m.key === key && m.week ? { ...m, error: String(err) } : { key, status: "error", week: null, error: String(err instanceof Error ? err.message : err), latest: null }));
    }
  }, [season, week, key]);

  useEffect(() => {
    if (wantModel) void loadModel();
  }, [wantModel, loadModel]);
  useVisibilityPolling(() => loadModel(), wantModel ? MODEL_POLL_MS : null);

  const current = model.key === key ? model : null;
  const modelWeek = wantModel ? current?.week ?? null : null;
  const modelStatus: ModelStatus = !wantModel ? "off" : current ? current.status : "loading";
  const active: LineupSource = wantModel && modelStatus === "ready" && modelWeek ? "model" : "consensus";

  // A clock that ticks while the model is on, read only through lastSettleAt (so memos rerun when a game's inactives
  // come out, not every minute).
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (active !== "model") return;
    const timer = setInterval(() => setNow(Date.now()), NOW_TICK_MS);
    return () => clearInterval(timer);
  }, [active]);
  const chanceAt = useMemo(() => lastSettleAt(modelWeek, now), [modelWeek, now]);

  const rows = useMemo(
    () => (active === "model" && modelWeek ? modelProjectionRows(modelWeek, players, scoring ?? DEFAULT_SCORING) : []),
    [active, modelWeek, players, scoring]
  );
  const draws = useMemo(() => (active === "model" && modelWeek ? buildWeekDraws(modelWeek, chanceAt) : null), [active, modelWeek, chanceAt]);

  return {
    enabled, season, week, choice, setChoice, verdict, wanted, active, modelStatus,
    modelError: current?.error ?? null, modelWeek, rows, draws, chanceAt,
  };
}
