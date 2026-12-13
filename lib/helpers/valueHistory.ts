// ============================================================
// Player value history helpers — build "then vs. now" dynasty-value
// comparisons from the daily player_value_history cron (migration 047)
// without ever comparing against same-day or otherwise too-fresh data,
// and without mixing generic (non-league-adjusted) historical values
// with league-adjusted current values.
// ============================================================
import type { PlayerValuePoint } from "../../hooks/usePlayerValueHistory";

export const MIN_TREND_AGE_DAYS = 7;

/** From an ascending-by-date history array, returns the value of the most
 *  recent entry that is at least `minDaysAgo` days older than `now` — e.g.
 *  given entries for the 8th/6th/5th/3rd and `now` = the 10th, returns the
 *  3rd's value (the closest one that still clears the bar), not the oldest
 *  entry available. Returns null if no entry clears the bar yet. */
export function valueAtLeastDaysAgo(
  history: PlayerValuePoint[],
  minDaysAgo: number = MIN_TREND_AGE_DAYS,
  now: Date = new Date()
): number | null {
  if (!history.length) return null;
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - minDaysAgo);
  const cutoffIso = cutoff.toISOString().slice(0, 10);
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].date <= cutoffIso) return history[i].value;
  }
  return null;
}

/** Ratio to project a generic (non-league-adjusted) FantasyCalc value onto
 *  this league's adjusted scale, derived from the same player's current
 *  adjusted vs. generic values. Applying this to a historical generic value
 *  gives an apples-to-apples comparison against a league-adjusted "now"
 *  total — no per-league historical value table exists, so this is the only
 *  way to compare on the same scale without one. */
export function leagueAdjustRatio(currentAdjusted: number, currentGeneric: number): number {
  return currentGeneric > 0 ? currentAdjusted / currentGeneric : 1;
}

// ── Value over time (competitor sweep W3, 2026-12-12) ───────────
// The player card's chart and the small line on each piece of an offer.
// FantasyCalc's daily values move mostly for real: on the rows saved from
// 2026-09-22 to 12-01 a day's change and the next day's barely run against
// each other (lag-1 correlation −0.08 on players worth 1,000+), and the
// typical 30-day move is 10% (median; a quarter of players move 18%+). So a
// move is the plain latest point against the point 30 days back, unsmoothed
// (7-day averages gave the same 10%).

/** A move smaller than this reads as flat (a day's change is about 2% on the median player). */
export const VALUE_MOVE_FLAT = 0.03;
/** A history whose newest point is older than this has left FantasyCalc's list: no move is read off it. */
export const VALUE_STALE_DAYS = 7;
/** The days a piece's small line covers. */
export const PIECE_LINE_DAYS = 90;

const DAY_MS = 86_400_000;

/** The UTC calendar day `days` before `now`, as YYYY-MM-DD (the history's own dates are the cron's UTC day). */
export function isoDaysAgo(days: number, now: Date = new Date()): string {
  return new Date(now.getTime() - days * DAY_MS).toISOString().slice(0, 10);
}

const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

export interface ValueMove {
  /** The value `days` or more back (the newest point that old). */
  from: number;
  fromDate: string;
  /** The newest point. */
  to: number;
  toDate: string;
  /** to ÷ from − 1. */
  pct: number;
  /** Under VALUE_MOVE_FLAT either way. */
  flat: boolean;
}

/** The move over the last `days`: the newest point against the newest one at least `days` older than `now`.
 *  Null when the history doesn't reach that far back, or its newest point is over VALUE_STALE_DAYS old. */
export function valueMove(history: readonly PlayerValuePoint[], days: number, now: Date = new Date()): ValueMove | null {
  if (history.length < 2) return null;
  const last = history[history.length - 1];
  if (daysBetween(last.date, now.toISOString().slice(0, 10)) > VALUE_STALE_DAYS) return null;
  const cutoff = isoDaysAgo(days, now);
  let first: PlayerValuePoint | null = null;
  for (let i = history.length - 2; i >= 0; i--) {
    if (history[i].date <= cutoff) { first = history[i]; break; }
  }
  if (!first || first.value <= 0) return null;
  const pct = last.value / first.value - 1;
  return { from: first.value, fromDate: first.date, to: last.value, toDate: last.date, pct, flat: Math.abs(pct) < VALUE_MOVE_FLAT };
}

export interface ChartPoint { date: string; value: number; now?: boolean }

/** The card's line: the points from `since` on (all of them when null), each × `ratio` (leagueAdjustRatio, so the
 *  line ends at the card's own number), and a last point for today at `nowValue` when today's row isn't saved yet
 *  (the cron writes at 08:00 UTC). Values are rounded. */
export function chartSeries(
  history: readonly PlayerValuePoint[],
  { since = null, ratio = 1, nowValue = null, now = new Date() }: { since?: string | null; ratio?: number; nowValue?: number | null; now?: Date } = {},
): ChartPoint[] {
  const out: ChartPoint[] = history
    .filter((p) => (since == null || p.date >= since) && p.value > 0)
    .map((p) => ({ date: p.date, value: Math.round(p.value * ratio) }));
  const today = now.toISOString().slice(0, 10);
  const lastDate = history.length ? history[history.length - 1].date : null;
  if (nowValue != null && nowValue > 0 && out.length > 0 && lastDate != null && lastDate < today
    && daysBetween(lastDate, today) <= VALUE_STALE_DAYS) {
    out.push({ date: today, value: Math.round(nowValue), now: true });
  }
  return out;
}

/** The highest and lowest points of a line (the first of each when tied). Null for an empty line. */
export function highLow(points: readonly ChartPoint[]): { high: ChartPoint; low: ChartPoint } | null {
  if (!points.length) return null;
  let high = points[0];
  let low = points[0];
  for (const p of points) {
    if (p.value > high.value) high = p;
    if (p.value < low.value) low = p;
  }
  return { high, low };
}

/** The days a history spans, first point to last. */
export function historySpanDays(history: readonly { date: string }[]): number {
  return history.length < 2 ? 0 : daysBetween(history[0].date, history[history.length - 1].date);
}
