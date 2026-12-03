// ============================================================
// Grades v2 (stage R7 of the 2026-12-02 site revamp plan). Pure.
// ============================================================
// One grade for an owner across every league the user shares with them, and
// one for a league, each read twice: overall (everything on record, two years
// at most) and the last six months.
//
//   trades    trades a year (a league: trades a team a year). Counts most.
//   waivers   waiver and free-agent adds a year (a league: a team a year)
//   lineups   the share of finished weeks the lineup was set
//             (./lineupMarks.ts; migration 126)
//   answers   owners only: the share of the user's offers they answered,
//             counted from 2026-12-01, when the user began marking every one
//
// Each part is scored 0 to 5 against its own cutlines (4 and up = A, 3 = B,
// 2 = C, 1 = D, under 1 = F), the scores are averaged by weight over the parts
// that have enough behind them, and the average is cut into the letter. Dues
// and "how good at this" (./tradeResults.ts) are separate reads, not parts.
//
// A year's trades and adds are not spread evenly (August to November is busy,
// June and July are not), so a count is turned into a yearly rate by the share
// of a year's activity its window normally holds (`yearShare`), not by its
// days: a quiet spring six months is not read as a quiet owner.
//
// Every number here is in models/grades.json, written by
// scripts/model/fit-grades.ts from the leagues the app follows.
// ============================================================
import model from "./models/grades.json";

export type Grade = "A" | "B" | "C" | "D" | "F";
export type GradePartKey = "trades" | "waivers" | "lineups" | "answers";
/** At or above: a = A, b = B, c = C, d = D; under d = F. */
export interface GradeCuts { a: number; b: number; c: number; d: number }

export interface GradeModel {
  fitted: string;
  /** How much each part counts. */
  weights: Record<GradePartKey, number>;
  /** The share of a year's trades / adds that falls in each calendar month (January first; each sums to 1). */
  monthShare: { trades: number[]; waivers: number[] };
  /** Days of record a window needs before it is graded. */
  minDays: number;
  /** Team-weeks the lineups part needs. */
  minLineupWeeks: number;
  /** Settled offers the answers part needs, and the day they count from. */
  minAnswers: number;
  answersFrom: string;
  sixMonthDays: number;
  overallDays: number;
  owner: Record<GradePartKey | "overall", GradeCuts>;
  league: Record<Exclude<GradePartKey, "answers"> | "overall", GradeCuts>;
  /** A graded trade's letter, by the edge of what a side got over what it gave (./tradeResults.ts). */
  tradeResult: { minDays: number; cuts: GradeCuts };
}

export const GRADE_MODEL = model as unknown as GradeModel;

const DAY = 86_400_000;

/** The share of a year's activity that normally falls between two moments (over 1 for more than a year). */
export function yearShare(monthShare: readonly number[], from: number, to: number): number {
  if (!(to > from)) return 0;
  let total = 0;
  const d = new Date(from);
  let y = d.getUTCFullYear(), m = d.getUTCMonth();
  for (;;) {
    const start = Date.UTC(y, m, 1), end = Date.UTC(y, m + 1, 1);
    if (start >= to) break;
    const overlap = Math.min(end, to) - Math.max(start, from);
    if (overlap > 0) total += (monthShare[m] ?? 1 / 12) * (overlap / (end - start));
    if (++m > 11) { m = 0; y++; }
  }
  return total;
}

/** A count over a window as a yearly rate; null when the window is too short to say. */
export function yearlyRate(kind: "trades" | "waivers", count: number, from: number, to: number, m: GradeModel = GRADE_MODEL): number | null {
  if (to - from < m.minDays * DAY) return null;
  const share = yearShare(m.monthShare[kind], from, to);
  return share > 0 ? count / share : null;
}

/** 0 to 5 against the cutlines: under 1 = F, 1 = D, 2 = C, 3 = B, 4 and up = A. Even steps inside each band. */
export function partScore(x: number, cuts: GradeCuts): number {
  if (!Number.isFinite(x)) return 0;
  const { a, b, c, d } = cuts;
  const within = (lo: number, hi: number) => (hi > lo ? Math.min(1, Math.max(0, (x - lo) / (hi - lo))) : 0);
  if (x >= a) return 4 + within(a, a + (a - b));
  if (x >= b) return 3 + within(b, a);
  if (x >= c) return 2 + within(c, b);
  if (x >= d) return 1 + within(d, c);
  return d > 0 ? Math.max(0, x / d) : 0;
}

export function letterOf(x: number, cuts: GradeCuts): Grade {
  return x >= cuts.a ? "A" : x >= cuts.b ? "B" : x >= cuts.c ? "C" : x >= cuts.d ? "D" : "F";
}

const PART_LETTER: GradeCuts = { a: 4, b: 3, c: 2, d: 1 };

export interface GradePart {
  key: GradePartKey;
  /** The number behind it: a yearly rate, or a share 0 to 1. */
  value: number;
  score: number;
  grade: Grade;
  /** Its share of the grade, among the parts counted (0 to 1). */
  weight: number;
}

export interface GradeRead {
  grade: Grade;
  /** The weighted average of the parts' scores, 0 to 5. */
  score: number;
  parts: GradePart[];
}

export type GradeValues = Partial<Record<GradePartKey, number | null | undefined>>;

/** The grade from the parts on hand. Trades must be there: with no trade rate there is no grade yet. */
export function gradeRead(who: "owner" | "league", values: GradeValues, m: GradeModel = GRADE_MODEL): GradeRead | null {
  if (values.trades == null || !Number.isFinite(values.trades)) return null;
  const cuts = m[who] as Record<string, GradeCuts>;
  const keys = (["trades", "waivers", "lineups", "answers"] as const).filter((k) => {
    const v = values[k];
    return v != null && Number.isFinite(v) && !!cuts[k] && (m.weights[k] ?? 0) > 0;
  });
  const totalWeight = keys.reduce((s, k) => s + m.weights[k], 0);
  if (!(totalWeight > 0)) return null;
  const parts: GradePart[] = keys.map((key) => {
    const value = Number(values[key]);
    const score = partScore(value, cuts[key]);
    return { key, value, score, grade: letterOf(score, PART_LETTER), weight: m.weights[key] / totalWeight };
  });
  const score = parts.reduce((s, p) => s + p.score * p.weight, 0);
  return { grade: letterOf(score, cuts.overall), score, parts };
}

/** Roughly when a regular-season week was played (its Sunday): Week 1 is the first Sunday after Labor Day. */
export function lineupWeekTime(season: number | string, week: number): number {
  const year = Number(season);
  const sept1 = new Date(Date.UTC(year, 8, 1));
  // Labor Day: the first Monday of September.
  const laborDay = 1 + ((8 - sept1.getUTCDay()) % 7);
  return Date.UTC(year, 8, laborDay + 6 + (Math.max(1, week) - 1) * 7);
}
