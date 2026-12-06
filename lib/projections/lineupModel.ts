// ============================================================
// The model in the lineup tools (stage 12 of the 2026-11-29 prediction-model
// plan: the Lineup Coach + Gameday toggle). Pure and client-safe.
// ============================================================
//   lines     the week's model lines as the lineup tools read them: each
//             game from the latest save that still had it (a pre-kickoff
//             save holds only the games ahead, so a game keeps the last
//             line before its kickoff), the user's calls applied ("model +
//             your calls": the calls line where a call changed it). A
//             player the covering save doesn't list is out by the model.
//   chance    his chance to play as the lineup tools use it: the saved
//             chance until the inactives are out (90 minutes before his
//             kickoff); then he plays unless a save made after them says
//             otherwise (the fresh injury tags, which the tools read on
//             their own, rule out who's inactive). A plays / sits call
//             holds all week.
//   rows      the lines as ProjectionRows (source "model"), so the coach,
//             the Overview dot and Gameday read them like the consensus:
//             `stats` / `fpts` are his line given he plays, `model` carries
//             the chance; expected points = line × chance.
//   switch    the user's K4 rule: the tools default to the model once it
//             matches the consensus over full live weeks, overall and at
//             every position (top 200 a week, the report card's headline).
// ============================================================

import { computeLeagueFpts } from "../helpers/scoring";
import { INACTIVES_OUT_MS } from "./availabilityModel";
import { callBadge, type CallsLine } from "./playerCalls";
import { isReportPosition, REPORT_POSITIONS, type ReportPosition } from "./reportCard";
import { GRADED_SOURCES } from "./weekFinals";
import { accuracyCard, type HubRunMeta, type WeekGrade } from "./hubRows";
import type { ProjectionRow, SleeperPlayer } from "../types";

export const LINEUP_SOURCES = ["consensus", "model"] as const;
export type LineupSource = (typeof LINEUP_SOURCES)[number];

export const isLineupSource = (x: unknown): x is LineupSource => (LINEUP_SOURCES as readonly unknown[]).includes(x);

// ── The week's lines ─────────────────────────────────────────

/** A projection_model_rows row as the lineup tools read it. */
export interface LineupModelDbRow {
  run_id: string;
  gsis_id: string;
  sleeper_id: string | null;
  name: string | null;
  position: string;
  team: string;
  opponent: string | null;
  game_id?: string | null;
  kickoff_at: string | null;
  stats: Record<string, number>;
  /** Migration 116 (absent before it: plays for sure). */
  p_play?: number | null;
  /** Migration 114 / stage 11: the line with the user's calls. */
  calls?: CallsLine | null;
}

export interface ModelLine {
  sleeperId: string | null;
  gsis: string;
  name: string | null;
  pos: ReportPosition;
  team: string;
  opponent: string | null;
  gameId: string;
  kickoffAt: number | null;
  /** His line given he plays (the calls line where a call changed it). */
  stats: Record<string, number>;
  /** His chance to play as saved (the call's where a call changed it). */
  pPlay: number;
  /** When the save this line came from was taken (ms). */
  savedAt: number;
  /** A plays / sits call: the chance holds all week. */
  fixedChance: boolean;
  /** A short badge for the user's call that changed this line (null: none). */
  call: string | null;
}

export interface ModelWeek {
  season: number;
  week: number;
  /** The newest save read (ms; null: none). */
  takenAt: number | null;
  /** Sleeper id → his line. */
  lines: ReadonlyMap<string, ModelLine>;
  /** Every line of the covering saves, players without a Sleeper id too (the simulation needs whole offenses). */
  simLines: readonly ModelLine[];
  /** Sleeper id → why the model has him out (from the saves' ruled-out lists). */
  ruledOut: ReadonlyMap<string, string>;
}

export interface RuledOutEntry {
  sleeperId: string | null;
  why: string;
}

const ms = (iso: string | null | undefined): number | null => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : null;
};

/**
 * The live saves the week's lines need, oldest first: for each game, the newest save taken before its kickoff (every
 * live save holds all the games still ahead, so that one has the game's last line). A game played before this
 * morning keeps its line: Thursday's players still have theirs on Sunday (the hub's week view reads the same saves
 * for those games since 2026-12-06: liveRunsToRead).
 */
export function coveringRuns(runs: readonly HubRunMeta[], games: readonly { game_id: string; kickoff_at: string | null }[]): HubRunMeta[] {
  const live = runs.filter((r) => r.kind !== "retro").sort((a, b) => (ms(a.taken_at) ?? 0) - (ms(b.taken_at) ?? 0));
  const keep = new Set<string>();
  for (const g of games) {
    const k = ms(g.kickoff_at);
    let best: HubRunMeta | null = null;
    for (const r of live) if (k == null || (ms(r.taken_at) ?? 0) < k) best = r;
    if (best) keep.add(best.id);
  }
  return live.filter((r) => keep.has(r.id));
}

/**
 * The week's lines from its live saves (oldest first: coveringRuns): each game from the newest save that has it, the
 * user's calls applied. `ruledOutByRun`: each save's ruled-out list (inputs.ruledOut), newest wins.
 */
export function modelWeekLines(
  season: number, week: number, runsOldestFirst: readonly HubRunMeta[], rows: readonly LineupModelDbRow[],
  ruledOutByRun: ReadonlyMap<string, readonly RuledOutEntry[]> = new Map()
): ModelWeek {
  const order = new Map(runsOldestFirst.map((r, i) => [r.id, i]));
  const takenAt = new Map(runsOldestFirst.map((r) => [r.id, ms(r.taken_at) ?? 0]));
  // Each game's covering save: the newest one with a row in it.
  const cover = new Map<string, string>();
  for (const r of rows) {
    if (!r.game_id || !order.has(r.run_id)) continue;
    const prev = cover.get(r.game_id);
    if (prev == null || order.get(r.run_id)! > order.get(prev)!) cover.set(r.game_id, r.run_id);
  }
  const lines = new Map<string, ModelLine>();
  const simLines: ModelLine[] = [];
  for (const r of rows) {
    if (!r.game_id || cover.get(r.game_id) !== r.run_id || !isReportPosition(r.position)) continue;
    const c = r.calls ?? null;
    const pPlay = c?.pPlay ?? r.p_play ?? 1;
    const line: ModelLine = {
      sleeperId: r.sleeper_id, gsis: r.gsis_id, name: r.name, pos: r.position, team: r.team, opponent: r.opponent,
      gameId: r.game_id, kickoffAt: ms(r.kickoff_at),
      stats: c ? c.stats ?? {} : r.stats ?? {},
      pPlay: Math.min(1, Math.max(0, Number.isFinite(pPlay) ? pPlay : 1)),
      savedAt: takenAt.get(r.run_id) ?? 0,
      fixedChance: c?.play === "plays" || c?.play === "sits",
      call: c ? callBadge(c) : null,
    };
    simLines.push(line);
    if (r.sleeper_id) lines.set(r.sleeper_id, line);
  }
  const ruledOut = new Map<string, string>();
  for (const run of runsOldestFirst) {
    for (const o of ruledOutByRun.get(run.id) ?? []) if (o.sleeperId && !lines.has(o.sleeperId)) ruledOut.set(o.sleeperId, o.why);
  }
  const newest = runsOldestFirst.length ? Math.max(...runsOldestFirst.map((r) => ms(r.taken_at) ?? 0)) : null;
  return { season, week, takenAt: newest || null, lines, simLines, ruledOut };
}

// ── His chance to play (lineupChance.ts) ─────────────────────

export { liveChance, projectionChance, expectedProjectionFpts, type ChanceInput } from "./lineupChance";

/** The newest inactives time (kickoff − 90 min) at or before `now` (0: none yet). liveChance reads the same at this
 *  moment as at `now`, so memos keyed on it rerun only when a game's inactives come out. */
export function lastSettleAt(week: ModelWeek | null, now: number): number {
  let at = 0;
  for (const l of week?.simLines ?? []) {
    if (l.kickoffAt == null) continue;
    const s = l.kickoffAt - INACTIVES_OUT_MS;
    if (s <= now && s > at) at = s;
  }
  return at;
}

// ── As projection rows ───────────────────────────────────────

const round1 = (x: number) => Math.round(x * 10) / 10;

/** The model lines as ProjectionRows scored with `scoring` (fpts = his line given he plays; the chance in `model`). */
export function modelProjectionRows(week: ModelWeek, players: Readonly<Record<string, SleeperPlayer>>, scoring: Record<string, number>): ProjectionRow[] {
  const rows: ProjectionRow[] = [];
  for (const [sleeperId, l] of week.lines) {
    const p = players[sleeperId];
    rows.push({
      sleeperId,
      full_name: p?.full_name ?? l.name ?? sleeperId,
      position: l.pos,
      team: l.team,
      fpts: round1(computeLeagueFpts(l.stats, scoring, l.pos)),
      sources: ["model"],
      kickoffAt: l.kickoffAt,
      stats: l.stats,
      sourceFpts: null,
      rawFptsBySource: null,
      sourceWeights: { model: 1 },
      model: { pPlay: l.pPlay, savedAt: l.savedAt, kickoffAt: l.kickoffAt, fixedChance: l.fixedChance, gameId: l.gameId, call: l.call },
    });
  }
  return rows.sort((a, b) => b.fpts - a.fpts);
}

// ── The switch rule (K4) ─────────────────────────────────────

/** Full live weeks the rule needs before it can switch (the season-end checkpoint grades live weeks 14–17: four). */
export const MIN_LIVE_WEEKS = 4;
/** A live week is full when the model was saved before the games for this share of the consensus's real starters
 *  (played, consensus 5+): the first live week began on a Monday night and holds one game. */
export const LIVE_WEEK_COVERAGE = 0.9;
/** "Matches" = the model's average miss is at most this much over the consensus's. */
export const MATCH_TOLERANCE = 0.05;

export const SWITCH_SCOPES = ["ALL", ...REPORT_POSITIONS] as const;
export type SwitchScope = (typeof SWITCH_SCOPES)[number];

export interface SwitchVerdict {
  /** The full live weeks graded. */
  weeks: number[];
  /** Top-200 MAE by scope (null: nothing graded there). */
  model: Record<SwitchScope, number | null>;
  consensus: Record<SwitchScope, number | null>;
  /** The rule says the model (enough weeks and it matches everywhere). */
  passes: boolean;
  /** Scopes where the model misses by more than the tolerance. */
  behind: SwitchScope[];
}

/** Graded weeks the model was saved live for, in full. */
export function fullLiveWeeks(grades: readonly WeekGrade[]): WeekGrade[] {
  return grades.filter((g) => {
    const pool = g.rows.filter((r) => r.played && (r.p.blend ?? 0) >= 5);
    if (pool.length === 0) return false;
    return pool.filter((r) => r.p.model !== undefined).length / pool.length >= LIVE_WEEK_COVERAGE;
  });
}

/** The K4 verdict over the graded weeks (DEFAULT_SCORING, as the cron graded them): the model vs the app's consensus. */
export function switchVerdict(season: number, grades: readonly WeekGrade[]): SwitchVerdict {
  const live = fullLiveWeeks(grades);
  const empty = () => Object.fromEntries(SWITCH_SCOPES.map((s) => [s, null])) as Record<SwitchScope, number | null>;
  const model = empty(), consensus = empty();
  const card = accuracyCard(season, live, [GRADED_SOURCES.model, GRADED_SOURCES.blend]);
  if (card) {
    for (const scope of SWITCH_SCOPES) {
      const slice = card.slices.find((s) => s.group === "top200" && s.position === (scope === "ALL" ? null : scope) && !s.tier && !s.cohort && s.season == null);
      model[scope] = slice?.grades.model?.mae ?? null;
      consensus[scope] = slice?.grades.blend?.mae ?? null;
    }
  }
  const behind = SWITCH_SCOPES.filter((s) => model[s] == null || consensus[s] == null || model[s]! > consensus[s]! + MATCH_TOLERANCE);
  return { weeks: live.map((g) => g.week).sort((a, b) => a - b), model, consensus, passes: live.length >= MIN_LIVE_WEEKS && behind.length === 0, behind };
}

/** The source the lineup tools use: the user's pick, else the rule's. */
export const defaultLineupSource = (choice: LineupSource | null, verdict: SwitchVerdict | null): LineupSource =>
  choice ?? (verdict?.passes ? "model" : "consensus");
