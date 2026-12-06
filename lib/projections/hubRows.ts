// ============================================================
// The Projections Hub's rows (stage 6 of the 2026-11-29 prediction-model
// plan, Hub v0: mine vs consensus vs actual). Pure: the saved rows the hub
// reads from Supabase in, one row per player out, scored with any league's
// rules on the way to the screen.
// ============================================================
// A week ahead (or under way): each team's players from its covering save,
// the newest save with the team in it (read: the latest routine save and
// every save after it, and for a game that kicked off before that routine
// save the newest save before its kickoff). A save holds only the games
// still ahead, so a team whose game started keeps its last lines before
// kickoff, and a player ruled out before his game has no line while his
// teammates show the lines projected without him. Who the model has out is
// read the same way (weekRuledOut). Beside them, the latest outside save
// (every source in one save).
// A finished week: projection_week_finals (each source's last save before
// his kickoff, built by the cron) and Sleeper's real lines.
// The consensus is the app's blend (blend.ts), rebuilt for the league's
// scoring; FantasyPros and numberFire enter it with their own number.
// Stage 11: each model row's line with the user's calls (`calls`, the
// "model + your calls" source) next to the model's own.
// ============================================================

import { computeLeagueFpts } from "../helpers/scoring";
import { blendSourceProjections, type ProjSourceId } from "./blend";
import { buildReportCard, isReportPosition, type GradedSource, type ReportCard, type ReportPosition } from "./reportCard";
import { actualPlayed, GRADED_SOURCES, toGradeRows, type CompactGradeRow } from "./weekFinals";
import { weekRanges, weekRowKey, type PlayerRange, type RangesModel, type WeekSimRow } from "./gameSim";
import type { CallsLine } from "./playerCalls";

export const LINE_SOURCES = ["model", "model_alone", "model_retro", "model_calls", "sleeper", "espn", "fantasypros", "numberfire", "actual"] as const;
export type LineSource = (typeof LINE_SOURCES)[number];
/** What the table can show per player (the consensus is computed, not saved). */
export type PointColumn = Exclude<LineSource, "fantasypros" | "numberfire"> | "blend";

export interface HubLine {
  stats: Record<string, number>;
  /** The source's own points (FantasyPros / numberFire: what the blend uses). */
  fpts: number | null;
}

export interface HubPlayer {
  sleeperId: string;
  gsis: string | null;
  name: string;
  pos: ReportPosition;
  team: string | null;
  opponent: string | null;
  /** The model's game id (what the simulation groups the two offenses by; null: the model doesn't have him). */
  gameId: string | null;
  kickoffAt: string | null;
  /** The model's depth tier (1 starter … 0 off the chart), when the model has him. */
  tier: number | null;
  /** The model's line used Vegas (null: the model doesn't have him). */
  vegas: boolean | null;
  pffBehind: boolean;
  /** Stage 9: the model's chance he plays (null: not saved; migration 116). His model line is given he plays. */
  pPlay: number | null;
  /** Stage 11: his line with the user's calls and what applied (weeks ahead; null: no call changed his line). */
  calls: CallsLine | null;
  lines: Partial<Record<LineSource, HubLine>>;
}

/** The season the model's tables hold now: the current one from March (lib/nflverse/ingest modelDataSeasons). Pure, so
 *  client components can read it without the Supabase client (stage 17). */
export const hubSeason = (now: Date = new Date()) => (now.getUTCMonth() >= 2 ? now.getUTCFullYear() : now.getUTCFullYear() - 1);

// ── Reading the saves ────────────────────────────────────────

export interface HubRunMeta {
  id: string;
  week: number;
  kind: string;
  label: string;
  taken_at: string;
}

/**
 * The live model runs a week ahead (or under way) needs, oldest first: its latest routine save and every save after
 * it, and, for each game that kicked off before that routine save (`kickoffs`: the week's games), the newest save
 * taken before its kickoff. A save holds only the games still ahead, so Thursday's game isn't in Friday morning's save
 * and Sunday's games aren't in Monday morning's: their last lines are in those earlier saves (2026-12-06).
 */
export function liveRunsToRead(runs: readonly HubRunMeta[], week: number, kickoffs: readonly (string | null)[] = []): HubRunMeta[] {
  const live = runs.filter((r) => r.week === week && r.kind !== "retro").sort((a, b) => Date.parse(a.taken_at) - Date.parse(b.taken_at));
  let start = 0;
  live.forEach((r, i) => { if (r.kind === "routine") start = i; });
  const keep = new Set(live.slice(start).map((r) => r.id));
  for (const k of kickoffs) {
    const at = k ? Date.parse(k) : NaN;
    if (!Number.isFinite(at)) continue;
    let before: HubRunMeta | null = null;
    for (const r of live) if (Date.parse(r.taken_at) < at) before = r;
    if (before) keep.add(before.id);
  }
  return live.filter((r) => keep.has(r.id));
}

/** The outside save to show for a week ahead: the latest one taken before the week's games ended (not a backfill). */
export function latestOutsideSnapshot<T extends { week: number; kind: string; taken_at: string }>(snapshots: readonly T[], week: number): T | null {
  const live = snapshots.filter((s) => s.week === week && s.kind !== "backfill").sort((a, b) => Date.parse(b.taken_at) - Date.parse(a.taken_at));
  return live[0] ?? snapshots.find((s) => s.week === week) ?? null;
}

export interface ModelHubRow {
  run_id: string;
  gsis_id: string;
  sleeper_id: string | null;
  name: string | null;
  position: string;
  team: string;
  opponent: string | null;
  game_id?: string | null;
  kickoff_at: string | null;
  tier: number | null;
  stats: Record<string, number>;
  stats_alone: Record<string, number> | null;
  vegas: boolean;
  pff_behind: boolean;
  /** Migration 116 (absent before it). */
  p_play?: number | null;
  /** Migration 114 / stage 11: the line with the user's calls. */
  calls?: CallsLine | null;
}

export interface SourceHubRow {
  source: string;
  sleeper_id: string | null;
  name: string | null;
  position: string;
  team: string | null;
  fpts: number | null;
  stats: Record<string, number>;
}

/** The week's games: team → opponent and kickoff. */
export type WeekGames = ReadonlyMap<string, { opponent: string; kickoffAt: string | null }>;

function playerFor(out: Map<string, HubPlayer>, id: string, base: { name: string | null; position: string; team: string | null }, games: WeekGames): HubPlayer | null {
  let p = out.get(id);
  if (p) return p;
  if (!isReportPosition(base.position)) return null;
  const g = base.team ? games.get(base.team) : undefined;
  p = {
    sleeperId: id, gsis: null, name: base.name ?? id, pos: base.position, team: base.team, opponent: g?.opponent ?? null, gameId: null,
    kickoffAt: g?.kickoffAt ?? null, tier: null, vegas: null, pffBehind: false, pPlay: null, calls: null, lines: {},
  };
  out.set(id, p);
  return p;
}

/**
 * Each team's covering save among the saves read (runs oldest first): the newest one with a row for the team. A save
 * holds every game still ahead when it was made, both offenses whole, so that save has the team's last word before its
 * kickoff: who was projected, and at what line with who else was playing.
 */
function teamCover(runsOldestFirst: readonly HubRunMeta[], modelRows: readonly { run_id: string; team: string }[]): { order: Map<string, number>; cover: Map<string, string> } {
  const order = new Map(runsOldestFirst.map((r, i) => [r.id, i]));
  const cover = new Map<string, string>();
  for (const r of modelRows) {
    if (!order.has(r.run_id)) continue;
    const prev = cover.get(r.team);
    if (prev == null || order.get(r.run_id)! > order.get(prev)!) cover.set(r.team, r.run_id);
  }
  return { order, cover };
}

/** A player a live save left out (projection_model_runs.inputs.ruledOut). */
export interface HubRuledOut {
  id: string;
  team: string;
  pos: string;
  why: string;
  name: string | null;
  sleeperId: string | null;
}

/**
 * Who the model has out for the week, team by team: each save's list counts for the teams it is the covering save of
 * (the latest save alone lists only the games still ahead, so Sunday's early games would drop off it mid-afternoon).
 */
export function weekRuledOut(
  runsOldestFirst: readonly HubRunMeta[], modelRows: readonly { run_id: string; team: string }[], ruledOutByRun: ReadonlyMap<string, readonly HubRuledOut[]>
): HubRuledOut[] {
  const { cover } = teamCover(runsOldestFirst, modelRows);
  return runsOldestFirst.flatMap((run) => (ruledOutByRun.get(run.id) ?? []).filter((o) => cover.get(o.team) === run.id));
}

/**
 * A week ahead: each player's model row from his team's covering save (runs oldest first: liveRunsToRead) and the
 * outside save's rows. A row in an older save doesn't count: a player who is in the morning's save and not in the save
 * before his kickoff was ruled out in between, and his teammates' lines in that later save are the ones without him.
 */
export function upcomingPlayers(
  runsOldestFirst: readonly HubRunMeta[], modelRows: readonly ModelHubRow[], outside: readonly SourceHubRow[], games: WeekGames
): HubPlayer[] {
  const { order, cover } = teamCover(runsOldestFirst, modelRows);
  const latest = new Map<string, ModelHubRow>();
  for (const r of modelRows) {
    if (!r.sleeper_id || !order.has(r.run_id)) continue;
    if (cover.get(r.team) !== r.run_id) continue;
    const prev = latest.get(r.sleeper_id);
    if (!prev || order.get(r.run_id)! > order.get(prev.run_id)!) latest.set(r.sleeper_id, r);
  }
  const out = new Map<string, HubPlayer>();
  for (const [id, r] of latest) {
    const p = playerFor(out, id, r, games);
    if (!p) continue;
    Object.assign(p, {
      gsis: r.gsis_id, team: r.team ?? p.team, gameId: r.game_id ?? null, opponent: r.opponent ?? p.opponent, kickoffAt: r.kickoff_at ?? p.kickoffAt, tier: r.tier, vegas: r.vegas, pffBehind: r.pff_behind,
      pPlay: r.p_play ?? null, calls: r.calls ?? null,
    });
    p.lines.model = { stats: r.stats, fpts: null };
    p.lines.model_alone = { stats: r.stats_alone ?? r.stats, fpts: null };
    if (r.calls) p.lines.model_calls = { stats: r.calls.stats ?? {}, fpts: r.calls.fpts };
  }
  addSourceRows(out, outside, games);
  return [...out.values()];
}

function addSourceRows(out: Map<string, HubPlayer>, rows: readonly SourceHubRow[], games: WeekGames) {
  for (const r of rows) {
    if (!r.sleeper_id || !(LINE_SOURCES as readonly string[]).includes(r.source)) continue;
    const p = playerFor(out, r.sleeper_id, r, games);
    if (!p) continue;
    p.lines[r.source as LineSource] = { stats: r.stats ?? {}, fpts: r.fpts };
    if (p.name === p.sleeperId && r.name) p.name = r.name;
  }
}

/** A finished week: every source's final and the real lines. */
export function finishedPlayers(
  finals: readonly SourceHubRow[], actuals: readonly { sleeper_id: string; position: string; team: string | null; stats: Record<string, number> }[],
  games: WeekGames, names: ReadonlyMap<string, string>
): HubPlayer[] {
  const out = new Map<string, HubPlayer>();
  addSourceRows(out, finals, games);
  for (const a of actuals) {
    const p = playerFor(out, a.sleeper_id, { name: names.get(a.sleeper_id) ?? null, position: a.position, team: a.team }, games);
    if (p) p.lines.actual = { stats: a.stats, fpts: null };
  }
  return [...out.values()];
}

// ── Points ───────────────────────────────────────────────────

/** A player's points from one column with the league's scoring (null: no line from that source). */
export function pointsFor(p: HubPlayer, column: PointColumn, scoring: Record<string, number>): number | null {
  if (column === "blend") {
    const perSource: Partial<Record<ProjSourceId, { stats: Record<string, number>; fpts: number | null }>> = {};
    for (const s of ["sleeper", "espn", "fantasypros", "numberfire"] as const) if (p.lines[s]) perSource[s] = p.lines[s]!;
    return blendSourceProjections(perSource, p.pos, scoring)?.fpts ?? null;
  }
  const line = p.lines[column];
  return line ? Math.round(computeLeagueFpts(line.stats, scoring, p.pos) * 10) / 10 : null;
}

/** The consensus stat line (RotoWire + ESPN weighted, blend.ts), for the detail panel. */
export function blendStats(p: HubPlayer, scoring: Record<string, number>): Record<string, number> | null {
  const perSource: Partial<Record<ProjSourceId, { stats: Record<string, number>; fpts: number | null }>> = {};
  for (const s of ["sleeper", "espn", "fantasypros", "numberfire"] as const) if (p.lines[s]) perSource[s] = p.lines[s]!;
  return blendSourceProjections(perSource, p.pos, scoring)?.stats ?? null;
}

// ── Ranges ───────────────────────────────────────────────────

/**
 * Each player's simulated range with the league's scoring (stage 10, gameSim.ts): the week's model lines simulated
 * game by game (both offenses together), sleeperId → bust / median / boom lines and spike / dud odds given he plays.
 * Players the model has no line or game for are left out.
 */
export function hubRanges(model: RangesModel, players: readonly HubPlayer[], scoring: Record<string, number>, sims: number): Map<string, PlayerRange> {
  const rows: WeekSimRow[] = [];
  const idOf = new Map<string, string>();
  for (const p of players) {
    const line = p.lines.model;
    if (!line || !p.gsis || !p.gameId || !p.team) continue;
    rows.push({ id: p.gsis, gameId: p.gameId, team: p.team, pos: p.pos, stats: line.stats, pPlay: p.pPlay ?? 1 });
    idOf.set(weekRowKey(p.gameId, p.gsis), p.sleeperId);
  }
  const out = new Map<string, PlayerRange>();
  for (const [key, r] of weekRanges(model, rows, scoring, { sims })) {
    const id = idOf.get(key);
    if (id) out.set(id, r.range);
  }
  return out;
}

// ── Accuracy ─────────────────────────────────────────────────

export interface WeekGrade {
  week: number;
  rows: CompactGradeRow[];
}

/** The sources every graded week in the scope has (a source missing from a week would grade other players). */
export function sourcesInAllWeeks(grades: readonly WeekGrade[], candidates: readonly (keyof typeof GRADED_SOURCES)[]): GradedSource[] {
  return candidates
    .filter((id) => grades.length > 0 && grades.every((g) => g.rows.some((r) => r.p[id] !== undefined)))
    .map((id) => GRADED_SOURCES[id]);
}

/** The report card over the graded weeks (DEFAULT_SCORING, as the cron graded them). */
export function accuracyCard(season: number, grades: readonly WeekGrade[], sources: readonly GradedSource[]): ReportCard | null {
  if (grades.length === 0 || sources.length === 0) return null;
  return buildReportCard(grades.flatMap((g) => toGradeRows(season, g.week, g.rows)), sources);
}

// ── The player page (stage 11) ───────────────────────────────

export interface PlayerWeekRow {
  week: number;
  team: string | null;
  /** He played (snaps or any volume). */
  played: boolean;
  /** Points by column in the league's scoring (null: no final from that source). */
  points: Partial<Record<PointColumn, number | null>>;
  /** The model's live final, else the retro one (the honest number where it exists). */
  model: number | null;
  live: boolean;
}

/** One player's graded weeks: every source's final and his real points, scored with the league's rules. */
export function playerWeekRows(
  finalsByWeek: ReadonlyMap<number, readonly SourceHubRow[]>,
  actuals: ReadonlyMap<number, { position: string; team: string | null; stats: Record<string, number> }>,
  pos: ReportPosition, scoring: Record<string, number>
): PlayerWeekRow[] {
  const weeks = [...new Set([...finalsByWeek.keys(), ...actuals.keys()])].sort((a, b) => a - b);
  return weeks.map((week) => {
    const p: HubPlayer = {
      sleeperId: "", gsis: null, name: "", pos, team: null, opponent: null, gameId: null, kickoffAt: null, tier: null, vegas: null,
      pffBehind: false, pPlay: null, calls: null, lines: {},
    };
    for (const r of finalsByWeek.get(week) ?? []) {
      if ((LINE_SOURCES as readonly string[]).includes(r.source)) p.lines[r.source as LineSource] = { stats: r.stats ?? {}, fpts: r.fpts };
      p.team ??= r.team;
    }
    const a = actuals.get(week);
    if (a) p.lines.actual = { stats: a.stats, fpts: null };
    const points: PlayerWeekRow["points"] = {};
    for (const c of ["actual", "model", "model_retro", "model_calls", "blend", "sleeper", "espn"] as const) points[c] = pointsFor(p, c, scoring);
    return {
      week, team: a?.team ?? p.team, played: !!a && actualPlayed(a.stats), points,
      model: points.model ?? points.model_retro ?? null, live: points.model != null,
    };
  });
}

/** Average miss of a column over the weeks he played (null: none graded). */
export function columnMiss(rows: readonly PlayerWeekRow[], pick: (r: PlayerWeekRow) => number | null | undefined): { n: number; mae: number } | null {
  const pairs = rows.filter((r) => r.played && r.points.actual != null && pick(r) != null);
  if (pairs.length === 0) return null;
  return { n: pairs.length, mae: pairs.reduce((s, r) => s + Math.abs(pick(r)! - r.points.actual!), 0) / pairs.length };
}

/** His projected share of his team's targets / carries in a week's model rows (of the players the run lists). */
export function projectedShares(players: readonly HubPlayer[], who: HubPlayer): { tgt: number | null; carry: number | null } {
  if (!who.lines.model || !who.team) return { tgt: null, carry: null };
  const team = players.filter((p) => p.team === who.team && p.lines.model);
  const sum = (k: string) => team.reduce((s, p) => s + (p.lines.model!.stats[k] ?? 0) * (p.pPlay ?? 1), 0);
  const mine = (k: string) => (who.lines.model!.stats[k] ?? 0) * (who.pPlay ?? 1);
  const t = sum("rec_tgt"), c = sum("rush_att");
  return { tgt: t > 0 ? mine("rec_tgt") / t : null, carry: c > 0 && who.pos !== "QB" ? mine("rush_att") / c : null };
}

/** A finished week's "model + your calls" differs from the model somewhere (a call changed a line). */
export const callsChangedAny = (players: readonly HubPlayer[], scoring: Record<string, number>): boolean =>
  players.some((p) => {
    const c = pointsFor(p, "model_calls", scoring);
    return c != null && c !== pointsFor(p, "model", scoring);
  });

/** Graded weeks with a row a call changed (stage 11: `k` on the "model + your calls" final). */
export const calledGradedWeeks = (grades: readonly WeekGrade[]): WeekGrade[] => grades.filter((g) => g.rows.some((r) => r.k));

export interface CallsGrade {
  /** Played rows a call changed, and the average miss there of the model alone vs with your calls. */
  n: number;
  model: number;
  yours: number;
  yoursCloser: number;
  modelCloser: number;
  /** Plays / sits calls: right = he played (plays) or didn't (sits). */
  plays: { right: number; wrong: number };
  sits: { right: number; wrong: number };
}

/** "Model + your calls" against the model on the rows a call changed (stage 11), from the graded weeks. */
export function callsGrade(grades: readonly WeekGrade[]): CallsGrade | null {
  const rows = grades.flatMap((g) => g.rows).filter((r) => r.k);
  if (rows.length === 0) return null;
  const played = rows.filter((r) => r.played && r.p.model_calls != null);
  const miss = (r: CompactGradeRow, k: string) => Math.abs((r.p[k] ?? 0) - r.a);
  const tally = (code: "p" | "s") => {
    const list = rows.filter((r) => r.k!.includes(code));
    const right = list.filter((r) => (code === "p" ? r.played : !r.played)).length;
    return { right, wrong: list.length - right };
  };
  return {
    n: played.length,
    model: played.length ? played.reduce((s, r) => s + miss(r, "model"), 0) / played.length : 0,
    yours: played.length ? played.reduce((s, r) => s + miss(r, "model_calls"), 0) / played.length : 0,
    yoursCloser: played.filter((r) => miss(r, "model_calls") < miss(r, "model")).length,
    modelCloser: played.filter((r) => miss(r, "model") < miss(r, "model_calls")).length,
    plays: tally("p"),
    sits: tally("s"),
  };
}

/** Each graded week's top-200 average miss by source (the sources every week in the list has). */
export function weeklyMae(season: number, grades: readonly WeekGrade[], sources: readonly GradedSource[]): Array<{ week: number; mae: Record<string, number> }> {
  return grades.map((g) => {
    const card = accuracyCard(season, [g], sources);
    const top = card?.slices.find((s) => s.group === "top200" && s.position == null && !s.tier && !s.cohort && s.season == null);
    return { week: g.week, mae: Object.fromEntries(Object.entries(top?.grades ?? {}).map(([k, v]) => [k, v.mae])) };
  });
}

/** Weeks the model was saved live before the games (the shadow run's honest weeks). */
export const liveGradedWeeks = (grades: readonly WeekGrade[]): WeekGrade[] => grades.filter((g) => g.rows.some((r) => r.p.model !== undefined));
