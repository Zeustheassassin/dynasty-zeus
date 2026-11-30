// ============================================================
// Lineups on the simulated games (stage 12 of the 2026-11-29 prediction-
// model plan: the Lineup Coach's real floor / ceiling and win-probability
// lean, Gameday's win odds). Pure and client-safe: the stage-10 simulation
// (gameSim.ts) run per game, lazily, with the lineup tools' lines; a player's
// points in every simulated game with any league's scoring; sums of those
// per simulated game (draws line up by simulated game, so a QB and his WR, or
// two players in one shootout, rise and fall together); a lineup's range,
// the chance one total beats another, and the lineup with the best chance.
// ============================================================

import { gamesOf, scoreDraws, simulateGame, type PlayerDraws, type RangesModel, type SimGameInput, type WeekSimRow } from "./gameSim";
import { getLineupSlotEligiblePositions } from "../helpers/lineup";

/** One player's points in every simulated game (0 where he doesn't play) and whether he played. */
export interface DrawSet {
  pts: Float32Array;
  played: Uint8Array;
}

/** A line the simulation reads: the model's line given he plays and his chance to play now. */
export interface SimLine {
  sleeperId: string | null;
  gsis: string;
  gameId: string;
  team: string;
  pos: WeekSimRow["pos"];
  stats: Readonly<Record<string, number>>;
  chance: number;
}

/**
 * The week's simulated games, each simulated the first time one of its players is asked for (about 20 ms a game), and
 * each player's points per scoring kept once scored. One instance per set of lines: build a new one when the lines or
 * the chances change.
 */
export class WeekDraws {
  private readonly games: Map<string, SimGameInput>;
  private readonly where = new Map<string, { gameId: string; gsis: string }>();
  private readonly simulated = new Map<string, Map<string, PlayerDraws>>();
  private readonly scored = new Map<string, DrawSet>();

  constructor(private readonly model: RangesModel, lines: readonly SimLine[], readonly sims: number, private readonly seed = 0) {
    const rows: WeekSimRow[] = lines.map((l) => ({ id: l.gsis, gameId: l.gameId, team: l.team, pos: l.pos, stats: l.stats, pPlay: l.chance }));
    this.games = new Map(gamesOf(rows).map((g) => [g.gameId, g]));
    for (const l of lines) if (l.sleeperId) this.where.set(l.sleeperId, { gameId: l.gameId, gsis: l.gsis });
  }

  has(sleeperId: string): boolean {
    return this.where.has(sleeperId);
  }

  /** His simulated games' points with this scoring (null: no model line). `scoringKey` names the scoring for the cache. */
  points(sleeperId: string, scoring: Readonly<Record<string, number>>, scoringKey: string): DrawSet | null {
    const key = `${scoringKey}|${sleeperId}`;
    const hit = this.scored.get(key);
    if (hit) return hit;
    const at = this.where.get(sleeperId);
    if (!at) return null;
    let game = this.simulated.get(at.gameId);
    if (!game) {
      const input = this.games.get(at.gameId);
      if (!input) return null;
      game = new Map(simulateGame(this.model, input, { sims: this.sims, seed: this.seed }).map((d) => [d.id, d]));
      this.simulated.set(at.gameId, game);
    }
    const d = game.get(at.gsis);
    if (!d) return null;
    const set = { pts: scoreDraws(d, scoring), played: d.played };
    this.scored.set(key, set);
    return set;
  }
}

// ── Sums, ranges, the chance to win ──────────────────────────

/** Adds `b` into `a` (same length) and returns `a`. */
export function addInto(a: Float32Array, b: ArrayLike<number>): Float32Array {
  for (let s = 0; s < a.length; s++) a[s] += b[s];
  return a;
}

export interface DrawRange {
  mean: number;
  p20: number;
  p50: number;
  p80: number;
}

const round1 = (x: number) => Math.round(x * 10) / 10;

function quantile(sorted: Float32Array, q: number): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const at = Math.min(n - 1, Math.max(0, q * (n - 1)));
  const lo = Math.floor(at), hi = Math.min(n - 1, lo + 1);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo);
}

/** Average, bust (20th percentile), median and boom (80th) of a total over the simulated games, plus `fixed` points. */
export function drawsRange(total: Float32Array, fixed = 0): DrawRange {
  const sorted = Float32Array.from(total).sort();
  let sum = 0;
  for (let s = 0; s < total.length; s++) sum += total[s];
  const n = Math.max(1, total.length);
  return { mean: round1(fixed + sum / n), p20: round1(fixed + quantile(sorted, 0.2)), p50: round1(fixed + quantile(sorted, 0.5)), p80: round1(fixed + quantile(sorted, 0.8)) };
}

/** The range of his games given he plays (the hub's bust – boom), or null when he plays in none. */
export function playedRange(set: DrawSet): DrawRange | null {
  const pts: number[] = [];
  for (let s = 0; s < set.pts.length; s++) if (set.played[s]) pts.push(set.pts[s]);
  return pts.length ? drawsRange(Float32Array.from(pts)) : null;
}

/** P(a + aFixed > b + bFixed) over the simulated games (a tie counts half). */
export function winChance(a: Float32Array, b: Float32Array, aFixed = 0, bFixed = 0): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return aFixed > bFixed ? 1 : aFixed < bFixed ? 0 : 0.5;
  let w = 0;
  for (let s = 0; s < n; s++) {
    const d = a[s] + aFixed - (b[s] + bFixed);
    w += d > 1e-6 ? 1 : d < -1e-6 ? 0 : 0.5;
  }
  return w / n;
}

/**
 * A player's points still to come in every simulated game, averaging `remaining` (what the caller expects him to add:
 * Gameday's paced number, or his expected points before kickoff). His game not started (`fraction` 1): his own draws,
 * rescaled to `remaining` (a chance to play that moved since the simulation, or a different pace, moves the average,
 * not the shape). Under way: he's playing, so his spread given he plays shrinks with the square root of the game
 * left (variance grows with time) and never goes below 0. No draws (no model line): `remaining` in every game.
 */
export function remainingDraws(set: DrawSet | null, remaining: number, fraction: number, sims: number): Float32Array {
  const n = set?.pts.length ?? sims;
  const out = new Float32Array(n);
  if (!(remaining > 0) || !(fraction > 0)) return out;
  if (!set) return out.fill(remaining);
  if (fraction >= 1) {
    let sum = 0;
    for (let s = 0; s < n; s++) sum += set.pts[s];
    if (!(sum > 0)) return out.fill(remaining);
    const k = remaining / (sum / n);
    for (let s = 0; s < n; s++) out[s] = set.pts[s] * k;
    return out;
  }
  let sum = 0, games = 0;
  for (let s = 0; s < n; s++) if (set.played[s]) { sum += set.pts[s]; games++; }
  if (!(games > 0) || !(sum > 0)) return out.fill(remaining);
  const mean = sum / games, root = Math.sqrt(Math.min(1, fraction));
  for (let s = 0; s < n; s++) {
    const r = set.played[s] ? set.pts[s] / mean : 1;
    out[s] = remaining * (1 - root + root * r);
  }
  return out;
}

// ── The lineup with the best chance to win ───────────────────

export interface WinSearchInput {
  /** The open slots (roster_positions entries). */
  slots: readonly string[];
  /** Who holds each open slot now (the most-points lineup; null: empty). */
  start: readonly (string | null)[];
  /** Everyone who may take an open slot (the starters above included). */
  candidates: readonly { id: string; position: string }[];
  /** His points per simulated game (an all-zero array when he has none). */
  drawsOf: (id: string) => Float32Array;
  /** The lineup's points that can't move, per simulated game (locked starters). */
  fixed: Float32Array;
  /** The opponent's total per simulated game. */
  opp: Float32Array;
  /** Stop when the best change adds less than this to the win chance. */
  minGain?: number;
  maxSteps?: number;
}

export interface WinSearchResult {
  /** Who holds each open slot in the best lineup found. */
  ids: (string | null)[];
  win: number;
  startWin: number;
}

/** Best-improvement search over one-player changes (a bench player into a slot he can fill), on the same simulated
 *  games throughout, so two lineups differ by what changed, not by noise. */
export function bestWinLineup(input: WinSearchInput): WinSearchResult {
  const minGain = input.minGain ?? 0.002;
  const maxSteps = input.maxSteps ?? 8;
  const ids = [...input.start];
  const n = input.opp.length;
  const total = Float32Array.from(input.fixed);
  for (const id of ids) if (id) addInto(total, input.drawsOf(id));
  const startWin = winChance(total, input.opp);
  let win = startWin;
  const trial = new Float32Array(n);
  for (let step = 0; step < maxSteps; step++) {
    let best: { slot: number; id: string; win: number } | null = null;
    const inLineup = new Set(ids.filter((x): x is string => !!x));
    for (let i = 0; i < input.slots.length; i++) {
      const eligible = getLineupSlotEligiblePositions(input.slots[i]);
      const out = ids[i] ? input.drawsOf(ids[i]!) : null;
      for (const c of input.candidates) {
        if (inLineup.has(c.id) || !eligible.includes(c.position)) continue;
        const d = input.drawsOf(c.id);
        for (let s = 0; s < n; s++) trial[s] = total[s] + d[s] - (out ? out[s] : 0);
        const w = winChance(trial, input.opp);
        if (!best || w > best.win) best = { slot: i, id: c.id, win: w };
      }
    }
    if (!best || best.win - win < minGain) break;
    const out = ids[best.slot] ? input.drawsOf(ids[best.slot]!) : null;
    const d = input.drawsOf(best.id);
    for (let s = 0; s < n; s++) total[s] += d[s] - (out ? out[s] : 0);
    ids[best.slot] = best.id;
    win = best.win;
  }
  return { ids, win, startWin };
}
