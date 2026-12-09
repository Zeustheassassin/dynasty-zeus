// ============================================================
// Model vs consensus outliers (2026-12-09). The user, on the model being
// flatter than the consensus on a few stars: "The model is still learning
// and it needs to pay attention to the differences when outliers occur so it
// can fix them". Pure: the hub's saved rows in, the players the two disagree
// on out, graded once the week is final, and tallied for the February refit.
// ============================================================
// An outlier: a player both the model and the app's consensus (the blend,
// blend.ts) project, whose two lines sit OUTLIER_GAP points or more apart in
// the report card's scoring (PPR, TE +0.5: one line for every week, so the
// list seen before the games is the list graded after them). A player only
// one of them projects isn't one: that is a call on who plays, and the
// Face-off's "no model line" reason counts those.
//
//   ahead     the week's latest saves (hubRows upcomingPlayers): the model's
//             own line, never the line with the user's calls
//   graded    a finished week's graded rows (projection_week_grades): the
//             finals before each kickoff and the real points. Live = the
//             model was saved before the games (LIVE_COVER); before that
//             the model's line is the retro one, made afterwards knowing who
//             played, so those weeks are a practice round and tallied apart
//   weeks left  the model's rest-of-season save against Sleeper's weekly
//             projections over the same weeks (what the consensus Simulator
//             reads), expected points both ways, never graded as a block:
//             each week is graded when it is played
//
// The tally (played outliers only: points given he plays): who was closer,
// each side's average miss, and where the real points landed between the two
// lines (`toward`: 0 = on the model's line, 1 = on the consensus's), with its
// standard error. Split by which way the model leaned, by position, and for
// the top players at each position (TOP_PLAYERS by the two lines' average, so
// neither side picks the group). If the model sits low on the top players as
// a group and the real points land toward the consensus, that is a level fix
// in the player layer at the refit (scripts/model/outliers-report.ts prints
// the same tally from the database).
// ============================================================

import { computeLeagueFpts, DEFAULT_SCORING } from "../helpers/scoring";
import type { WeeklyProjectionWeek } from "../helpers/weeklyProjections";
import { pointsFor, type HubPlayer, type WeekGrade } from "./hubRows";
import type { RosRow } from "./outlook";
import { DEPTH_TIERS, isReportPosition, REPORT_POSITIONS, type ReportPosition } from "./reportCard";
import type { CompactGradeRow } from "./weekFinals";

/** Two lines this many points apart (PPR, TE +0.5) make an outlier: about 20 players a week in 2026. */
export const OUTLIER_GAP = 3;
/** The top players at each position: the report card's first tier (QB 12, RB 24, WR 36, TE 12), ranked that week by
 *  the average of the two lines. */
export const TOP_PLAYERS: Readonly<Record<ReportPosition, number>> = { QB: DEPTH_TIERS.QB[0], RB: DEPTH_TIERS.RB[0], WR: DEPTH_TIERS.WR[0], TE: DEPTH_TIERS.TE[0] };
/** A graded week is live when the live model has a line for at least this share of the players the consensus lists. */
export const LIVE_COVER = 0.5;
/** A group needs this many graded outliers before the tally says whose level was nearer. */
export const MIN_TO_READ = 20;

/** Which way the model leaned against the consensus. */
export type OutlierLean = "higher" | "lower";
export type OutlierKind = "live" | "retro";
export type OutlierCloser = "model" | "consensus" | "tie";

export interface OutlierGrade {
  played: boolean;
  /** His real points (0 when he didn't play). */
  actual: number;
  /** Whose line was closer; null when he didn't play (points are given he plays). */
  closer: OutlierCloser | null;
}

export interface Outlier {
  id: string;
  name: string;
  pos: ReportPosition;
  week: number;
  team: string | null;
  opponent: string | null;
  model: number;
  consensus: number;
  /** Model − consensus. */
  gap: number;
  lean: OutlierLean;
  /** One of his position's top players that week (TOP_PLAYERS). */
  top: boolean;
  /** A week ahead: the model's chance he plays (its line is given he plays). */
  pPlay: number | null;
  /** A graded week: which of the model's lines this is. */
  kind: OutlierKind | null;
  /** Null until the week is graded. */
  grade: OutlierGrade | null;
}

const round2 = (x: number) => Math.round(x * 100) / 100;
const EPS = 1e-9;

interface Pair {
  id: string;
  name: string;
  pos: ReportPosition;
  model: number;
  consensus: number;
}

/** Each position's top players among the pairs: ids ranked by the average of the two lines. */
function topIds(pairs: readonly Pair[]): Set<string> {
  const out = new Set<string>();
  for (const pos of REPORT_POSITIONS) {
    pairs.filter((p) => p.pos === pos)
      .sort((a, b) => b.model + b.consensus - (a.model + a.consensus))
      .slice(0, TOP_PLAYERS[pos])
      .forEach((p) => out.add(p.id));
  }
  return out;
}

const isPair = (model: number | null | undefined, consensus: number | null | undefined): boolean =>
  model != null && consensus != null && model > 0 && consensus > 0;

/** The pairs at least OUTLIER_GAP apart, the widest first, with the fields both views share. */
function outliersOf<P extends Pair>(week: number, pairs: readonly P[], rest: (p: P) => Pick<Outlier, "team" | "opponent" | "pPlay" | "kind" | "grade">): Outlier[] {
  const top = topIds(pairs);
  const out: Outlier[] = [];
  for (const p of pairs) {
    const gap = round2(p.model - p.consensus);
    if (Math.abs(gap) < OUTLIER_GAP - EPS) continue;
    out.push({ id: p.id, name: p.name, pos: p.pos, week, model: p.model, consensus: p.consensus, gap, lean: gap > 0 ? "higher" : "lower", top: top.has(p.id), ...rest(p) });
  }
  return out.sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap) || a.name.localeCompare(b.name));
}

// ── A week ahead ─────────────────────────────────────────────

/** The week's outliers from its latest saves (hubRows upcomingPlayers): the model's own line against the consensus. */
export function aheadOutliers(week: number, players: readonly HubPlayer[]): Outlier[] {
  const pairs: Array<Pair & { p: HubPlayer }> = [];
  for (const p of players) {
    const line = p.lines.model;
    const model = line ? round2(computeLeagueFpts(line.stats, DEFAULT_SCORING, p.pos)) : null;
    const consensus = pointsFor(p, "blend", DEFAULT_SCORING);
    if (!isPair(model, consensus)) continue;
    pairs.push({ id: p.sleeperId, name: p.name, pos: p.pos, model: model!, consensus: consensus!, p });
  }
  return outliersOf(week, pairs, ({ p }) => ({ team: p.team, opponent: p.opponent, pPlay: p.pPlay, kind: null, grade: null }));
}

// ── A graded week ────────────────────────────────────────────

/** Which of the model's lines a graded week is read on: the live one when it covers the week, else the retro one
 *  (null: the week has neither). */
export function gradedWeekKind(rows: readonly CompactGradeRow[]): OutlierKind | null {
  let live = 0, retro = 0, consensus = 0;
  for (const r of rows) {
    if (r.p.model !== undefined) live++;
    if (r.p.model_retro !== undefined) retro++;
    if (r.p.blend !== undefined) consensus++;
  }
  if (live > 0 && live >= LIVE_COVER * consensus) return "live";
  return retro > 0 ? "retro" : null;
}

export interface OutlierWeek {
  week: number;
  kind: OutlierKind;
  outliers: Outlier[];
}

/** A finished week's outliers with their grades (null: the model has no line that week). `names` fills in a player the
 *  graded rows have no name for. */
export function gradedOutliers(grade: WeekGrade, names?: ReadonlyMap<string, string>): OutlierWeek | null {
  const kind = gradedWeekKind(grade.rows);
  if (!kind) return null;
  const source = kind === "live" ? "model" : "model_retro";
  const pairs: Array<Pair & { r: CompactGradeRow }> = [];
  for (const r of grade.rows) {
    if (!isReportPosition(r.pos) || !isPair(r.p[source], r.p.blend)) continue;
    pairs.push({ id: r.id, name: r.name ?? names?.get(r.id) ?? r.id, pos: r.pos, model: r.p[source], consensus: r.p.blend, r });
  }
  const outliers = outliersOf(grade.week, pairs, ({ r, model, consensus }) => {
    const m = Math.abs(model - r.a), c = Math.abs(consensus - r.a);
    return {
      team: null, opponent: null, pPlay: null, kind,
      grade: { played: r.played, actual: r.played ? r.a : 0, closer: !r.played ? null : Math.abs(m - c) < EPS ? "tie" : m < c ? "model" : "consensus" },
    };
  });
  return { week: grade.week, kind, outliers };
}

/** Every graded week's outliers, in week order. */
export const seasonOutliers = (grades: readonly WeekGrade[], names?: ReadonlyMap<string, string>): OutlierWeek[] =>
  grades.map((g) => gradedOutliers(g, names)).filter((w): w is OutlierWeek => w != null).sort((a, b) => a.week - b.week);

// ── The tally ────────────────────────────────────────────────

export interface OutlierTally {
  /** Graded outliers who played. */
  n: number;
  /** Outliers who didn't play (not graded). */
  sat: number;
  modelCloser: number;
  consensusCloser: number;
  ties: number;
  /** Average miss in points. */
  modelMiss: number;
  consensusMiss: number;
  /** Average line and real points. */
  model: number;
  consensus: number;
  actual: number;
  /** Where the real points landed between the two lines: 0 = on the model's, 1 = on the consensus's (Σ of the real
   *  points' distance from the model's line toward the consensus ÷ Σ gap). Null with nothing graded. */
  toward: number | null;
  /** Its standard error (null under 2 graded). */
  towardSe: number | null;
  /** Whose level was nearer for the group: said only with MIN_TO_READ graded and `toward` two standard errors clear
   *  of halfway. */
  read: "model" | "consensus" | "open";
}

export function tallyOutliers(rows: readonly Outlier[]): OutlierTally {
  const graded = rows.filter((o) => o.grade?.played);
  const n = graded.length;
  const sat = rows.filter((o) => o.grade && !o.grade.played).length;
  const count = (c: OutlierCloser) => graded.filter((o) => o.grade!.closer === c).length;
  const mean = (f: (o: Outlier) => number) => (n ? graded.reduce((s, o) => s + f(o), 0) / n : 0);
  // Each outlier's real points measured from the model's line in the consensus's direction, against its gap.
  const moved = graded.map((o) => Math.sign(o.consensus - o.model) * (o.grade!.actual - o.model));
  const gaps = graded.map((o) => Math.abs(o.consensus - o.model));
  const gapSum = gaps.reduce((s, g) => s + g, 0);
  const toward = n && gapSum > 0 ? moved.reduce((s, x) => s + x, 0) / gapSum : null;
  let towardSe: number | null = null;
  if (toward != null && n >= 2) {
    const ss = moved.reduce((s, x, i) => s + (x - toward * gaps[i]) ** 2, 0);
    towardSe = Math.sqrt((n * ss) / (n - 1)) / gapSum;
  }
  const read = toward == null || towardSe == null || n < MIN_TO_READ ? "open"
    : toward - 2 * towardSe > 0.5 ? "consensus" : toward + 2 * towardSe < 0.5 ? "model" : "open";
  return {
    n, sat, modelCloser: count("model"), consensusCloser: count("consensus"), ties: count("tie"),
    modelMiss: mean((o) => Math.abs(o.model - o.grade!.actual)), consensusMiss: mean((o) => Math.abs(o.consensus - o.grade!.actual)),
    model: mean((o) => o.model), consensus: mean((o) => o.consensus), actual: mean((o) => o.grade!.actual),
    toward, towardSe, read,
  };
}

export interface OutlierGroup {
  id: string;
  label: string;
  lean: OutlierLean | null;
  tally: OutlierTally;
}

export const LEAN_LABEL: Readonly<Record<OutlierLean, string>> = { higher: "model higher", lower: "model lower" };

/** The tally by which way the model leaned, for the top players, and by position (groups with nothing graded left out;
 *  the first is every outlier). */
export function outlierGroups(rows: readonly Outlier[]): OutlierGroup[] {
  const leans: readonly OutlierLean[] = ["lower", "higher"];
  const groups: Array<{ id: string; label: string; lean: OutlierLean | null; rows: Outlier[] }> = [
    { id: "all", label: "Every outlier", lean: null, rows: [...rows] },
    ...leans.map((lean) => ({ id: lean, label: `All, ${LEAN_LABEL[lean]}`, lean, rows: rows.filter((o) => o.lean === lean) })),
    ...leans.map((lean) => ({ id: `top:${lean}`, label: `Top players, ${LEAN_LABEL[lean]}`, lean, rows: rows.filter((o) => o.top && o.lean === lean) })),
    ...REPORT_POSITIONS.flatMap((pos) => leans.map((lean) => ({ id: `${pos}:${lean}`, label: `${pos}, ${LEAN_LABEL[lean]}`, lean, rows: rows.filter((o) => o.pos === pos && o.lean === lean) }))),
  ];
  return groups.map((g) => ({ id: g.id, label: g.label, lean: g.lean, tally: tallyOutliers(g.rows) })).filter((g, i) => i === 0 || g.tally.n > 0);
}

// ── The weeks left ───────────────────────────────────────────

/** The weeks-left view needs the model's chance he plays to average at least this over his games in the weeks compared
 *  (below it the two disagree on whether he plays, not on his line: a backup QB's line is what he'd score as the
 *  starter). */
export const WEEKS_LEFT_MIN_CHANCE = 0.5;

export interface WeeksLeftOutlier {
  id: string;
  name: string;
  pos: ReportPosition;
  team: string | null;
  /** The model's expected games over the weeks compared (Σ chance to play). */
  games: number;
  /** The weeks Sleeper projects him to score in. */
  consensusGames: number;
  /** Points a game he plays: the model's lines weighted by his chance to play each, and Sleeper's weekly projections
   *  averaged over the weeks it projects him. */
  model: number;
  consensus: number;
  /** Model − consensus, a game. */
  gap: number;
  lean: OutlierLean;
  top: boolean;
}

/**
 * The weeks still ahead: the model's rest-of-season save against Sleeper's weekly projections, over the weeks both
 * have (`sleeperWeeks`: the weeks that loaded). Both lines are points a game he plays: the model marks every game
 * down for the chance he misses it and Sleeper doesn't, so their totals would read the model low on everyone (measured
 * 2026-12-09: 78 of 81 gaps "model lower" on totals). An outlier is OUTLIER_GAP points a game apart or more; a player
 * one of them doesn't expect to play (WEEKS_LEFT_MIN_CHANCE, or no week projected by Sleeper) is left out.
 */
export function weeksLeftOutliers(ros: readonly RosRow[], sleeperWeeks: Readonly<Record<number, WeeklyProjectionWeek>>): { weeks: number[]; rows: WeeksLeftOutlier[] } {
  const modelWeeks = new Set(ros.flatMap((r) => r.weeks.map((w) => w.w)));
  const weeks = Object.keys(sleeperWeeks).map(Number).filter((w) => modelWeeks.has(w)).sort((a, b) => a - b);
  if (weeks.length === 0) return { weeks, rows: [] };
  const pairs: Array<Pair & { team: string | null; games: number; consensusGames: number }> = [];
  for (const r of ros) {
    if (!r.sleeperId || !isReportPosition(r.pos)) continue;
    let model = 0, consensus = 0, games = 0, scheduled = 0, consensusGames = 0;
    for (const w of weeks) {
      const mine = r.weeks.find((x) => x.w === w);
      if (mine) {
        model += mine.p * computeLeagueFpts(mine.st, DEFAULT_SCORING, r.pos);
        games += mine.p;
        scheduled++;
      }
      const theirs = sleeperWeeks[w]?.[r.sleeperId];
      const pts = theirs ? computeLeagueFpts(theirs.stats, DEFAULT_SCORING, r.pos) : 0;
      if (pts > 0) {
        consensus += pts;
        consensusGames++;
      }
    }
    if (scheduled === 0 || games < WEEKS_LEFT_MIN_CHANCE * scheduled || consensusGames === 0 || !isPair(model, consensus)) continue;
    pairs.push({ id: r.sleeperId, name: r.name ?? r.sleeperId, pos: r.pos, model: round2(model / games), consensus: round2(consensus / consensusGames), team: r.team, games, consensusGames });
  }
  const top = topIds(pairs);
  const rows: WeeksLeftOutlier[] = [];
  for (const p of pairs) {
    const gap = round2(p.model - p.consensus);
    if (Math.abs(gap) < OUTLIER_GAP - EPS) continue;
    rows.push({ id: p.id, name: p.name, pos: p.pos, team: p.team, games: p.games, consensusGames: p.consensusGames, model: p.model, consensus: p.consensus, gap, lean: gap > 0 ? "higher" : "lower", top: top.has(p.id) });
  }
  return { weeks, rows: rows.sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap) || a.name.localeCompare(b.name)) };
}
