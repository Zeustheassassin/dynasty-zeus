// ============================================================
// The model's own player values (stage 17 of the 2026-11-29 prediction-
// model plan; the user's F5 answer, 12/01: "a model rankings page: model
// rank vs market rank, redraft and dynasty"). Pure and client-safe. The
// Trade Finder rework's value engine (its stage 21) starts from this.
// ============================================================
//   seasons   each player's expected points, the league's scoring: what is
//             still to come this season (rest-of-season save, chance to play
//             included), next season (points a game × expected games), and
//             the seasons after it: next season × how much players of his
//             position and age went on to score in those seasons next to
//             their next one, retirements and lost jobs included
//             (modelValue.json, scripts/model/fit-model-value.ts on
//             2014-2025); a rookie's years 2-3 from the rookie model
//   above     points above a replacement starter, season by season: the
//             best player left at his position once every team in the
//             league fills its starting lineup (winNow.ts replacementLevels:
//             the league's slots, flexes and Superflex). Later seasons use
//             next season's replacement level (the pool is refilled by new
//             rookies the model can't see yet). Counted with the season's
//             spread (a lognormal around the expected points, wider each
//             season further out): a player projected right at replacement
//             still finishes above it a fair share of the time, so he keeps
//             some value, and a star's value isn't his whole lead every year
//   redraft   this season's points above replacement (next season's once
//             this season's games are over)
//   dynasty   this season's + each later season's points above replacement,
//             each later season counting VALUE_DECAY of the one before, over
//             the fitted seasons (next season + 3)
//   scale     each total × one number so the players the model values are
//             worth together what the market gives them: the model moves
//             value between players, it doesn't invent or remove any
// Draft picks and prospects not yet drafted aren't valued here.
// ============================================================

import { replacementLevels, type WinNowLine } from "./winNow";
import { nextSeasonSummary, rosSummary, type NextSeasonRow, type RosRow } from "./outlook";
import type { ModelPosition } from "./playerLayer";

/** Each later season counts this much of the one before: the user's Dynasty weights (D5, 12/01: 40 / 35 / 25 over
 *  three seasons ≈ × 0.8 a season). On the week-13 saves the model's value ÷ the market's moved −1.7% a year of age
 *  with it (−1.1% at 0.7, −2.9% at 1.0): the market and the model agree on how much later seasons count. */
export const VALUE_DECAY = 0.8;
/** A season this short (games this season behind the next-season line) is flagged: the line carries part of the
 *  missed time into next season's games (12+ point-a-game players with 5-6 games averaged 7.2 the season after,
 *  2018-2025), and the market often reads it as a one-off. Since 2026-12-03 the line tells an injury from a lost job
 *  (games missed on a reserve list come back more) and reads a rookie's draft pick beside a short rookie year
 *  (nextSeason.ts gamesFeatures): before that every short season was marked down alike. */
export const SHORT_SEASON_GAMES = 8;
/** This season's rest: the log spread of a player's points still to come (used when no number is passed). */
export const ROS_SPREAD = 0.3;

/** The fitted file (scripts/model/fit-model-value.ts). */
export interface ModelValueModel {
  builtAt: string;
  trainedOn: number[];
  pos: Record<ModelPosition, {
    /** By age on September 1 of next season: Σ points in each later season ÷ Σ points next season (k[0] = the season
     *  after next). Ages past the ends read the end. */
    later: { age: number; k: number[] }[];
    /** Log spread of next season's total around its projection. */
    sigmaNext: number;
    /** How much it widens each season further out (variances add). */
    sigmaYear: number;
  }>;
}

/** The later-season ratios at an age, clamped to the fitted ends (null = no fit: next season alone). */
export function laterRatios(model: ModelValueModel | null | undefined, pos: ModelPosition, age: number | null): number[] | null {
  const table = model?.pos[pos]?.later;
  if (!table || table.length === 0) return null;
  if (age == null) return table.find((t) => t.age === 26)?.k ?? table[Math.floor(table.length / 2)].k;
  const a = Math.round(age);
  if (a <= table[0].age) return table[0].k;
  const lastRow = table[table.length - 1];
  if (a >= lastRow.age) return lastRow.k;
  return table.find((t) => t.age === a)?.k ?? null;
}

export interface PlayerSeasons {
  /** Sleeper id. */
  id: string;
  pos: ModelPosition;
  name: string | null;
  team: string | null;
  /** Age on September 1 of next season. */
  age: number | null;
  /** Expected points still to come this season (null: no game ahead, or out of season). */
  ros: number | null;
  /** Expected points in each season from next season on (empty without a next-season row). */
  seasons: number[];
  /** Next season's points a game and expected games. */
  nextPpg: number | null;
  nextGames: number | null;
  /** Games this season behind the next-season line (null for a rookie row or without one). */
  baseGames: number | null;
  rookie: boolean;
  /** He lost this season to injury: `baseGames` is the handful he played and the line is read from the season before
   *  (nextSeason.ts LostSeason). Absent: not one. */
  lost?: boolean;
}

/** Each player's expected points season by season, the league's scoring. Players without a Sleeper id are left out. */
export function playerSeasons(
  ros: readonly RosRow[], next: readonly NextSeasonRow[], scoring: Record<string, number>, model: ModelValueModel | null
): PlayerSeasons[] {
  const out = new Map<string, PlayerSeasons>();
  for (const r of ros) {
    if (!r.sleeperId || r.weeks.length === 0) continue;
    out.set(r.sleeperId, {
      id: r.sleeperId, pos: r.pos, name: r.name, team: r.team, age: null,
      ros: rosSummary(r, scoring).total, seasons: [], nextPpg: null, nextGames: null, baseGames: null, rookie: false,
    });
  }
  for (const r of next) {
    if (!r.sleeperId) continue;
    const s = nextSeasonSummary(r, scoring);
    const first = s.ppg * s.games;
    const ratios = laterRatios(model, r.pos, r.age) ?? [];
    const seasons = [first, ...ratios.map((k) => first * k)];
    // A rookie's years 2-3 come from the rookie model (× his year-1 points a game, and expected games); a season
    // after those keeps the fitted ratio between the last two.
    const later = r.rookie?.later ?? [];
    later.forEach((l, i) => { if (i + 1 < seasons.length) seasons[i + 1] = s.ppg * l.mult * l.games; });
    if (later.length > 0 && later.length + 1 < seasons.length) {
      const i = later.length;
      const step = ratios[i - 1] > 0 ? ratios[i] / ratios[i - 1] : 1;
      for (let j = i + 1; j < seasons.length; j++) seasons[j] = seasons[j - 1] * step;
    }
    const prev = out.get(r.sleeperId);
    out.set(r.sleeperId, {
      id: r.sleeperId, pos: r.pos, name: r.name ?? prev?.name ?? null, team: r.team ?? prev?.team ?? null, age: r.age,
      ros: prev?.ros ?? null, seasons, nextPpg: s.ppg, nextGames: s.games, baseGames: r.rookie ? null : r.baseGames, rookie: !!r.rookie,
      ...(r.lost ? { lost: true } : {}),
    });
  }
  return [...out.values()];
}

/** Standard normal CDF (Abramowitz & Stegun 7.1.26 erf; |error| < 1.5e-7). */
export function normalCdf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return x >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/**
 * Expected points above replacement when the season's total is lognormal with mean `points` and log spread `sigma`:
 * E[max(0, X − R)] = P·Φ(d1) − R·Φ(d1 − σ), d1 = (ln(P/R) + σ²/2) ÷ σ. With no spread it is max(0, P − R).
 */
export function expectedAbove(points: number, replacement: number, sigma: number): number {
  if (!(points > 0)) return 0;
  if (!(replacement > 0)) return points;
  if (!(sigma > 0)) return Math.max(0, points - replacement);
  const d1 = (Math.log(points / replacement) + (sigma * sigma) / 2) / sigma;
  return Math.max(0, points * normalCdf(d1) - replacement * normalCdf(d1 - sigma));
}

export interface ModelValue {
  id: string;
  /** Points above replacement this season (rest of it) and in each later season. */
  rosAbove: number;
  seasonsAbove: number[];
  /** Redraft and dynasty totals in points above replacement (before the scale). */
  redraftPar: number;
  dynastyPar: number;
  /** On the market's scale. */
  redraft: number;
  dynasty: number;
}

export interface ModelValueResult {
  values: Map<string, ModelValue>;
  /** Replacement points by position: this season's rest (null out of season) and next season's. */
  replacement: { ros: Record<ModelPosition, number> | null; next: Record<ModelPosition, number> | null };
  /** Market value per point above replacement (0 = the market's values can't be matched: nothing above replacement). */
  redraftScale: number;
  dynastyScale: number;
  /** Redraft is this season's rest ("ros") or next season ("next"). */
  redraftHorizon: "ros" | "next" | null;
}

export function modelValues(input: {
  players: readonly PlayerSeasons[];
  /** The league's starting slots (winNow.ts startingSlots). */
  slots: readonly string[];
  teams: number;
  marketDynasty: Readonly<Record<string, number>>;
  marketRedraft: Readonly<Record<string, number>>;
  model: ModelValueModel | null;
  decay?: number;
  /** This season's rest: log spread by position (default ROS_SPREAD). */
  rosSpread?: Partial<Record<ModelPosition, number>>;
}): ModelValueResult {
  const decay = input.decay ?? VALUE_DECAY;
  const { players, slots, teams, model } = input;
  const rosLines: WinNowLine[] = players.filter((p) => p.ros != null).map((p) => ({ id: p.id, pos: p.pos, points: p.ros! }));
  const nextLines: WinNowLine[] = players.filter((p) => p.seasons.length > 0).map((p) => ({ id: p.id, pos: p.pos, points: p.seasons[0] }));
  const rosRepl = rosLines.length > 0 ? replacementLevels(rosLines, slots, teams) : null;
  const nextRepl = nextLines.length > 0 ? replacementLevels(nextLines, slots, teams) : null;
  const redraftHorizon = rosRepl ? "ros" : nextRepl ? "next" : null;
  const spread = (pos: ModelPosition, k: number): number => {
    const m = model?.pos[pos];
    return m ? Math.sqrt(m.sigmaNext ** 2 + k * m.sigmaYear ** 2) : 0;
  };

  const raw = players.map((p) => {
    const rosAbove = rosRepl && p.ros != null ? expectedAbove(p.ros, rosRepl[p.pos], input.rosSpread?.[p.pos] ?? ROS_SPREAD) : 0;
    const seasonsAbove = nextRepl ? p.seasons.map((pts, k) => expectedAbove(pts, nextRepl[p.pos], spread(p.pos, k))) : [];
    const redraftPar = redraftHorizon === "ros" ? rosAbove : seasonsAbove[0] ?? 0;
    const dynastyPar = rosAbove + seasonsAbove.reduce((s, v, k) => s + v * Math.pow(decay, k), 0);
    return { p, rosAbove, seasonsAbove, redraftPar, dynastyPar };
  });

  const scaleOf = (key: "redraftPar" | "dynastyPar", market: Readonly<Record<string, number>>): number => {
    let par = 0, mkt = 0;
    for (const r of raw) { par += r[key]; mkt += market[r.p.id] ?? 0; }
    return par > 0 && mkt > 0 ? mkt / par : 0;
  };
  const redraftScale = scaleOf("redraftPar", input.marketRedraft);
  const dynastyScale = scaleOf("dynastyPar", input.marketDynasty);

  const values = new Map<string, ModelValue>();
  for (const r of raw) {
    values.set(r.p.id, {
      id: r.p.id, rosAbove: r.rosAbove, seasonsAbove: r.seasonsAbove, redraftPar: r.redraftPar, dynastyPar: r.dynastyPar,
      redraft: Math.round(r.redraftPar * redraftScale), dynasty: Math.round(r.dynastyPar * dynastyScale),
    });
  }
  return { values, replacement: { ros: rosRepl, next: nextRepl }, redraftScale, dynastyScale, redraftHorizon };
}

// ── Ranks and gaps ───────────────────────────────────────────

export interface RankedPlayer {
  id: string;
  pos: ModelPosition;
  model: number;
  market: number;
  /** Overall and positional ranks (1 = best; null = no value on that side). */
  modelRank: number | null;
  marketRank: number | null;
  modelPosRank: number | null;
  marketPosRank: number | null;
  /** model − market, the market's scale. */
  gap: number;
}

/**
 * Model and market ranks over the same players: everyone the model values plus everyone else the market values at
 * `marketPool` positions (shown with no model rank). Ties broken by id so the order is stable.
 */
export function rankModelVsMarket(
  model: ReadonlyMap<string, { pos: ModelPosition; value: number }>,
  market: Readonly<Record<string, number>>,
  marketPos: (id: string) => ModelPosition | null
): RankedPlayer[] {
  const rows = new Map<string, RankedPlayer>();
  for (const [id, m] of model) {
    rows.set(id, { id, pos: m.pos, model: m.value, market: market[id] ?? 0, modelRank: null, marketRank: null, modelPosRank: null, marketPosRank: null, gap: 0 });
  }
  for (const [id, v] of Object.entries(market)) {
    if (rows.has(id) || !(v > 0)) continue;
    const pos = marketPos(id);
    if (pos) rows.set(id, { id, pos, model: 0, market: v, modelRank: null, marketRank: null, modelPosRank: null, marketPosRank: null, gap: 0 });
  }
  const list = [...rows.values()];
  const rank = (key: "model" | "market", set: (r: RankedPlayer, overall: number, pos: number) => void) => {
    const sorted = list.filter((r) => r[key] > 0).sort((a, b) => b[key] - a[key] || a.id.localeCompare(b.id));
    const byPos: Record<string, number> = {};
    sorted.forEach((r, i) => { byPos[r.pos] = (byPos[r.pos] ?? 0) + 1; set(r, i + 1, byPos[r.pos]); });
  };
  rank("model", (r, o, p) => { r.modelRank = o; r.modelPosRank = p; });
  rank("market", (r, o, p) => { r.marketRank = o; r.marketPosRank = p; });
  for (const r of list) r.gap = r.model - r.market;
  return list;
}

/** The smallest gap worth listing: GAP_MIN, or GAP_SHARE of the larger side, whichever is bigger. */
export const GAP_MIN = 500;
export const GAP_SHARE = 0.25;
/** Players the market or the model has at least this high are the ones a buy / sell list is about. */
export const GAP_FLOOR_VALUE = 1000;

export const gapWorthListing = (r: Pick<RankedPlayer, "model" | "market" | "gap">): boolean =>
  Math.max(r.model, r.market) >= GAP_FLOOR_VALUE && Math.abs(r.gap) >= Math.max(GAP_MIN, GAP_SHARE * Math.max(r.model, r.market));

/** Buy: the model above the market (biggest gap first). Sell: the market above the model. Players without a model line
 *  aren't on either list (no line ≠ no value). */
export function buySellLists(rows: readonly RankedPlayer[], limit = 40): { buy: RankedPlayer[]; sell: RankedPlayer[] } {
  const listed = rows.filter((r) => r.modelRank != null && gapWorthListing(r));
  return {
    buy: listed.filter((r) => r.gap > 0).sort((a, b) => b.gap - a.gap || a.id.localeCompare(b.id)).slice(0, limit),
    sell: listed.filter((r) => r.gap < 0).sort((a, b) => a.gap - b.gap || a.id.localeCompare(b.id)).slice(0, limit),
  };
}
