// ============================================================
// Win-now value (stage 15 of the 2026-11-29 prediction-model plan; the
// user's T1 / M6 answers): what each player is worth to a team playing for
// this season, from the projection model instead of the market's redraft
// values. Pure and client-safe.
// ============================================================
//   points       each player's expected points over the horizon, in the
//                league's own scoring: what's still to come this season
//                (rest-of-season rows, chance to play included), or next
//                season's points per game × expected games once this
//                season's games are over
//   replacement  per position, the best player left when every team in the
//                league fills its starting lineup from the whole pool, best
//                first (the league's slots, flexes and Superflex included):
//                a bench QB in a one-QB league is worth nothing, the 24th QB
//                in a Superflex league is worth plenty
//   value        points above replacement, scaled so the players with a
//                line are worth in total what the market's redraft values
//                give them. Everything that reads redraft value (the
//                Direction grid's redraft rank, the trade tools' redraft
//                sums) keeps its scale; only who holds the value changes.
//                A player the model has no line for keeps the market's
//                number.
// ============================================================

import { pickLineupSlots } from "../helpers/lineup";
import { nextSeasonSummary, rosSummary, type NextSeasonRow, type RosRow } from "./outlook";
import { MODEL_POSITIONS, type ModelPosition } from "./playerLayer";

export interface WinNowLine {
  /** Sleeper id. */
  id: string;
  pos: ModelPosition;
  /** Expected points over the horizon, this league's scoring. */
  points: number;
}

export type WinNowHorizon = "ros" | "next";

export interface WinNowResult {
  /** Sleeper id → win-now value (the market's redraft value for anyone without a line). */
  values: Record<string, number>;
  /** Points a replacement starter scores over the horizon, by position. */
  replacement: Record<ModelPosition, number>;
  /** Value per point above replacement. 0 = nobody above replacement: the market's values, unchanged. */
  scale: number;
  /** Players valued by the model. */
  modeled: number;
}

const BENCH_SLOTS = new Set(["BN", "IR", "TAXI"]);

/** The league's starting slots. */
export const startingSlots = (rosterPositions: readonly string[] | null | undefined): string[] =>
  (rosterPositions ?? []).filter((slot) => !BENCH_SLOTS.has(slot));

/** Per position: the best player left unseated when `teams` lineups are filled from the pool, best first. */
export function replacementLevels(lines: readonly WinNowLine[], slots: readonly string[], teams: number): Record<ModelPosition, number> {
  const pool = lines.filter((l) => l.points > 0).sort((a, b) => b.points - a.points);
  const leagueSlots: string[] = [];
  for (let t = 0; t < Math.max(1, teams); t++) leagueSlots.push(...slots);
  const seated = new Set(pickLineupSlots(leagueSlots, pool, (l) => l.pos).filter((i) => i >= 0));
  const out: Record<ModelPosition, number> = { QB: 0, RB: 0, WR: 0, TE: 0 };
  for (const pos of MODEL_POSITIONS) {
    const next = pool.findIndex((l, i) => l.pos === pos && !seated.has(i));
    out[pos] = next >= 0 ? pool[next].points : 0;
  }
  return out;
}

export function winNowValues(input: {
  lines: readonly WinNowLine[];
  /** The league's starting slots (startingSlots). */
  slots: readonly string[];
  teams: number;
  /** The market's redraft values for this league: the scale, and the value of anyone without a line. */
  redraftValues: Readonly<Record<string, number>>;
}): WinNowResult {
  const replacement = replacementLevels(input.lines, input.slots, input.teams);
  const above = input.lines.map((l) => ({ id: l.id, par: Math.max(0, l.points - replacement[l.pos]) }));
  const totalPar = above.reduce((s, a) => s + a.par, 0);
  const market = input.lines.reduce((s, l) => s + (input.redraftValues[l.id] ?? 0), 0);
  if (!(totalPar > 0) || !(market > 0)) return { values: { ...input.redraftValues }, replacement, scale: 0, modeled: 0 };
  const scale = market / totalPar;
  const values: Record<string, number> = { ...input.redraftValues };
  for (const a of above) values[a.id] = Math.round(a.par * scale);
  return { values, replacement, scale, modeled: above.length };
}

/** Rest of season: each player's expected points still to come (no line for a player with no game ahead). */
export function rosWinNowLines(rows: readonly RosRow[], scoring: Record<string, number>): WinNowLine[] {
  const out: WinNowLine[] = [];
  for (const r of rows) {
    if (!r.sleeperId || r.weeks.length === 0) continue;
    out.push({ id: r.sleeperId, pos: r.pos, points: rosSummary(r, scoring).total });
  }
  return out;
}

/** Next season: points per game × expected games. */
export function nextWinNowLines(rows: readonly NextSeasonRow[], scoring: Record<string, number>): WinNowLine[] {
  const out: WinNowLine[] = [];
  for (const r of rows) {
    if (!r.sleeperId) continue;
    out.push({ id: r.sleeperId, pos: r.pos, points: nextSeasonSummary(r, scoring).total });
  }
  return out;
}

/** Which horizon the lines come from: what's left of this season while any game is ahead, else next season. */
export function winNowHorizon(ros: readonly RosRow[], next: readonly NextSeasonRow[]): WinNowHorizon | null {
  if (ros.some((r) => r.weeks.length > 0)) return "ros";
  return next.length > 0 ? "next" : null;
}
