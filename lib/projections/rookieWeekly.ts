// ============================================================
// Rookies in the weekly model (stage 16 of the 2026-11-29 prediction-model
// plan). The player layer reads a rookie like any player with few games: his
// own games so far, pulled toward the average of his position and depth-chart
// tier. It doesn't know where he was drafted, and that shows all season:
// on 2022–2025 (the live-style lines, before the inactives) first-round
// rookies scored about 20% more than projected in weeks 1–2 and still 8% more
// after week 9 (teams keep growing the role of a player they spent a
// first-round pick on), while the few undrafted rookies who suited up in weeks
// 1–2 scored a little over half their line.
//
// The correction: a rookie's weekly line × a factor by his draft round and
// how far into the season the game is, = real ÷ projected points over the
// rookies who played (default scoring), pulled toward 1 by FACTOR_PRIOR
// player-games' worth. Fitted by scripts/model/fit-rookie-weekly.ts, which
// grades each season with the other seasons' factors. QBs taken after the
// first round are left alone (the few who play ran the other way: their lines
// were high, so the pooled factor made them worse). It corrects the average,
// not each player: held out, rookies' lean went from −0.32 to about 0 while
// the miss stayed where it was (some first-rounders take off and some don't;
// one factor can't tell which). Like the held-back
// shares (availability.ts, stage 10b) it scales his line after the split, so a
// first-rounder's extra isn't taken from his teammates: a team with one runs
// about 1% over its total.
// Pure and client-safe.
// ============================================================

/** Draft bands: round 1, rounds 2–3, rounds 4–7, undrafted. */
export const ROOKIE_BANDS = ["R1", "R2-3", "R4-7", "UDFA"] as const;
export type RookieBand = (typeof ROOKIE_BANDS)[number];
/** Parts of the season: weeks 1–2, 3–4, 5–8, 9 on. */
export const ROOKIE_PHASES = ["1-2", "3-4", "5-8", "9+"] as const;
export type RookiePhase = (typeof ROOKIE_PHASES)[number];
/** Player-games of "no correction" mixed into each cell. */
export const FACTOR_PRIOR = 20;

export const rookieBand = (pick: number | null): RookieBand => (pick == null ? "UDFA" : pick <= 32 ? "R1" : pick <= 105 ? "R2-3" : "R4-7");
export const rookiePhase = (week: number): RookiePhase => (week <= 2 ? "1-2" : week <= 4 ? "3-4" : week <= 8 ? "5-8" : "9+");

export interface RookieWeeklyModel {
  builtAt: string;
  trainedOn: number[];
  /** band → phase → × his line. */
  factor: Record<RookieBand, Record<RookiePhase, number>>;
  /** The rookie player-games behind each factor. */
  n: Record<RookieBand, Record<RookiePhase, number>>;
}

/** The rookies the factors cover: every RB / WR / TE, and first-round QBs. */
export const rookieFactorApplies = (pos: string, pick: number | null): boolean => pos !== "QB" || rookieBand(pick) === "R1";

/** × a rookie's line in `week` (1 without a model, and for a QB taken after round 1). `pick`: his overall pick, null = undrafted. */
export function rookieWeekFactor(model: Pick<RookieWeeklyModel, "factor"> | null | undefined, pos: string, pick: number | null, week: number): number {
  if (!rookieFactorApplies(pos, pick)) return 1;
  const f = model?.factor?.[rookieBand(pick)]?.[rookiePhase(week)];
  return f != null && Number.isFinite(f) && f > 0 ? f : 1;
}

/** A stat line × the factor (bonuses are rebuilt from the line elsewhere and aren't scaled). The same line back at 1. */
export function applyRookieFactor(stats: Readonly<Record<string, number>>, factor: number): Record<string, number> {
  if (factor === 1) return stats as Record<string, number>;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(stats)) out[k] = k.startsWith("bonus_") ? v : v * factor;
  return out;
}

const BAND_TEXT: Record<RookieBand, string> = { R1: "first-round rookies", "R2-3": "second- and third-round rookies", "R4-7": "rookies drafted in rounds 4–7", UDFA: "undrafted rookies" };
const PHASE_TEXT: Record<RookiePhase, string> = { "1-2": "in weeks 1–2", "3-4": "in weeks 3–4", "5-8": "in weeks 5–8", "9+": "from week 9 on" };

/** "Rookie, pick 12: ×1.08 (first-round rookies scored 8% more than projected from week 9 on)". Null at ×1.00. */
export function rookieFactorLine(pick: number | null, week: number, factor: number): string | null {
  if (Math.abs(factor - 1) < 0.005) return null;
  const pct = Math.abs(100 * (factor - 1)).toFixed(0);
  return `Rookie, ${pick == null ? "undrafted" : `pick ${pick}`}: ×${factor.toFixed(2)} (${BAND_TEXT[rookieBand(pick)]} scored ${pct}% ${factor > 1 ? "more" : "less"} than projected ${PHASE_TEXT[rookiePhase(week)]})`;
}
