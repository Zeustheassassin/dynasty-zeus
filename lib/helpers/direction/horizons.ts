// ============================================================
// Direction's three seasons, per player and per team (stage 20 of the
// 2026-11-30 Trade Finder rework plan). Pure and client-safe.
// ============================================================
//   a player    points a week he is expected to give a lineup in each of the
//               three seasons, the league's scoring:
//                 in season   the rest of this season (chance to play × line,
//                             averaged over the weeks ahead through week 17),
//                             next season (points a game × expected games ÷ 17)
//                             and the season after (modelValue.ts's fitted
//                             later-season ratios; a rookie's from the rookie
//                             model)
//                 otherwise   next season and the two after it (the user's
//                             D12: once week 17 is played, "this season" is the
//                             coming one)
//               With no model save: the market's redraft and dynasty values on
//               the Simulator's own divisors (÷ 250, ÷ 425), an old player's
//               later seasons cut by age. A stand-in, flagged as such.
//               Each is also kept as a line (points when he plays) and a
//               chance to play, a week at a time for the rest of this season
//               and a season at a time after it: what the bench is read from
//   a team      its strength (2026-12-13, the user: "direction should always
//               count the bench, entire team basically"): the lineup's
//               expected points a week with every player's chance to play
//               counted (../valueEngine/lineupPoints.ts expectedLineup): a
//               starter out is replaced by the best player behind him. Week
//               by week for the rest of this season (byes, injuries), a
//               season at a time after it. The value engine's own lineups,
//               to the digit (scripts/model/three-years-check.ts). Its best
//               lineup (who starts when everyone plays) is still read for
//               who the starters are: the old core, the tank tells, the age
//               picture
//   fading      a starter whose season after next projects under FADE_RATIO
//               of his next one (D4: fitted seasons left, not an age line:
//               the model's own later-season ratios put that at about RB 27,
//               WR 28, TE 30 and QB 37). Two full seasons are compared, never
//               a healthy week now with a season that has missed games in it.
// ============================================================

import { computeLeagueFpts } from "../scoring";
import { pickLineupSlots } from "../lineup";
import { playerSeasons, type ModelValueModel } from "../../projections/modelValue";
import type { NextSeasonRow, RosRow } from "../../projections/outlook";
import { expectedLineup, type Seat } from "../valueEngine/lineupPoints";
import { FADE_RATIO } from "./teamDirection";

export type HorizonPosition = "QB" | "RB" | "WR" | "TE";
const POSITIONS: readonly string[] = ["QB", "RB", "WR", "TE"];
const SEASON_WEEKS = 17;
/** Fantasy seasons end with week 17: the NFL's last week isn't a lineup week. */
export const LAST_LINEUP_WEEK = 17;

export interface PlayerHorizon {
  pos: HorizonPosition;
  /** Points a week in the season in play, the next one and the one after. */
  w: readonly [number, number, number];
}

/** A player in one period: points when he plays, and the chance he plays (0–1). */
export interface HorizonLine {
  line: number;
  p: number;
}

/** One period a team's strength is read over: a week of the season in play (`week`), or a whole later season (null). */
export interface HorizonPeriod {
  year: 0 | 1 | 2;
  week: number | null;
}

export interface Horizons {
  byId: Map<string, PlayerHorizon>;
  /** The periods behind the three seasons and each player's line in every one of them (null: he gives nothing
   *  there). Absent: one period a season, each player's points a week as a line he always plays (the stand-in). */
  periods?: HorizonPeriod[];
  lines?: Map<string, (HorizonLine | null)[]>;
  /** The season in play (the first of the three). */
  season: number;
  /** "ros": a season is under way and its remaining weeks are the first horizon. "next": the coming season is. */
  mode: "ros" | "next";
  source: "model" | "market";
  /** On the model's lines: the players the model has no next-season line for (a season lost to injury leaves it
   *  nothing to project from), whose later seasons are the market stand-in's (stage 21). */
  standIn?: Set<string>;
}

/**
 * From the model's saves. `nextSeason` = the season the next-season rows project. With rest-of-season weeks ahead the
 * season in play is the one before it.
 */
export function modelHorizons(input: {
  ros: readonly RosRow[];
  next: readonly NextSeasonRow[];
  nextSeason: number;
  scoring: Record<string, number>;
  model: ModelValueModel | null;
}): Horizons | null {
  const { ros, next, scoring } = input;
  if (next.length === 0) return null;
  const weeksAhead = new Set<number>();
  for (const r of ros) for (const wk of r.weeks) if (wk.w <= LAST_LINEUP_WEEK) weeksAhead.add(wk.w);
  const mode: "ros" | "next" = weeksAhead.size > 0 ? "ros" : "next";
  const byId = new Map<string, PlayerHorizon>();
  const now = new Map<string, number>();
  // The periods: each week left of the season in play, then each later season (the value engine's, engine.ts).
  const weekList = [...weeksAhead].sort((a, b) => a - b);
  const periods: HorizonPeriod[] = mode === "ros" ? weekList.map((w) => ({ year: 0, week: w })) : [];
  const firstSeason = periods.length;
  const seasonYears: (0 | 1 | 2)[] = mode === "ros" ? [1, 2] : [0, 1, 2];
  for (const year of seasonYears) periods.push({ year, week: null });
  const lines = new Map<string, (HorizonLine | null)[]>();
  const lineOf = (id: string) => lines.get(id) ?? lines.set(id, new Array<HorizonLine | null>(periods.length).fill(null)).get(id)!;
  if (mode === "ros") {
    for (const r of ros) {
      if (!r.sleeperId) continue;
      let total = 0;
      const own = lineOf(r.sleeperId);
      for (const wk of r.weeks) {
        if (wk.w > LAST_LINEUP_WEEK) continue;
        const pts = computeLeagueFpts(wk.st, scoring, r.pos);
        total += wk.p * pts;
        const i = weekList.indexOf(wk.w);
        if (i >= 0) own[i] = { line: pts, p: wk.p };
      }
      now.set(r.sleeperId, total / weeksAhead.size);
      byId.set(r.sleeperId, { pos: r.pos, w: [total / weeksAhead.size, 0, 0] });
    }
  }
  const laterGames = new Map<string, readonly { games: number }[]>();
  for (const r of next) if (r.sleeperId && r.rookie?.later) laterGames.set(r.sleeperId, r.rookie.later);
  for (const p of playerSeasons([], next, scoring, input.model)) {
    const s = p.seasons.map((pts) => pts / SEASON_WEEKS);
    const w: [number, number, number] = mode === "ros" ? [now.get(p.id) ?? 0, s[0] ?? 0, s[1] ?? 0] : [s[0] ?? 0, s[1] ?? 0, s[2] ?? 0];
    byId.set(p.id, { pos: p.pos, w });
    // A season's line: its points ÷ the games he is expected to play, and the chance he plays a week = those games ÷ 17
    // (a rookie's later seasons on the rookie model's own games).
    const later = laterGames.get(p.id) ?? [];
    const own = lineOf(p.id);
    seasonYears.forEach((_, k) => {
      const total = p.seasons[k] ?? 0;
      const games = k === 0 ? p.nextGames ?? 0 : later[k - 1]?.games ?? p.nextGames ?? 0;
      const chance = Math.min(1, Math.max(0, games / SEASON_WEEKS));
      own[firstSeason + k] = chance > 0 && total > 0 ? { line: total / (SEASON_WEEKS * chance), p: chance } : null;
    });
  }
  return { byId, season: mode === "ros" ? input.nextSeason - 1 : input.nextSeason, mode, source: "model", periods, lines };
}

/**
 * A player the model has no later-season line for, given the stand-in's (appDirections.ts appHorizons): his
 * points a week in each later season become a line he always plays, wherever the model has none (the value
 * engine fills the same way).
 */
export function fillStandInLines(horizons: Horizons, id: string): void {
  const h = horizons.byId.get(id);
  if (!h || !horizons.periods || !horizons.lines) return;
  const own = horizons.lines.get(id) ?? horizons.lines.set(id, new Array<HorizonLine | null>(horizons.periods.length).fill(null)).get(id)!;
  horizons.periods.forEach((period, i) => {
    if (period.week == null && !own[i] && h.w[period.year] > 0) own[i] = { line: h.w[period.year], p: 1 };
  });
}

/** Age from which the stand-in cuts a player's later seasons (the old Direction's lines, with QBs later). */
const MARKET_OLD_AGE: Readonly<Record<HorizonPosition, number>> = { QB: 33, RB: 26, WR: 29, TE: 29 };

/** The stand-in when no model save can be read: the market's values as pseudo points a week. */
export function marketHorizons(input: {
  playerIds: Iterable<string>;
  positionOf: (id: string) => string | null | undefined;
  ageOf: (id: string) => number | null | undefined;
  redraft: Readonly<Record<string, number>>;
  dynasty: (id: string) => number;
  season: number;
  mode: "ros" | "next";
}): Horizons {
  const byId = new Map<string, PlayerHorizon>();
  for (const id of input.playerIds) {
    const pos = input.positionOf(id);
    if (!pos || !POSITIONS.includes(pos)) continue;
    const now = (input.redraft[id] ?? 0) / 250;
    const later = input.dynasty(id) / 425;
    const old = Number(input.ageOf(id) ?? 0) >= MARKET_OLD_AGE[pos as HorizonPosition];
    // Next season between the two. The one after on the dynasty value, held to the fading line from either side:
    // an old producer under it whatever the market still pays, a younger one at or over it (the market's two
    // numbers aren't on one scale, so their ratio alone would call most producers fading).
    const mid = (now + later) / 2;
    const w: [number, number, number] = [now, mid, old ? Math.min(later, mid * (FADE_RATIO - 0.1)) : Math.max(later, mid * FADE_RATIO)];
    byId.set(id, { pos: pos as HorizonPosition, w });
  }
  return { byId, season: input.season, mode: input.mode, source: "market" };
}

export interface TeamLineup {
  /** The best lineup's points a week. */
  total: number;
  /** Who is in it. */
  starters: string[];
}

const SEASON_PERIODS: readonly HorizonPeriod[] = [{ year: 0, week: null }, { year: 1, week: null }, { year: 2, week: null }];

/**
 * A team's strength in one of the three seasons: its lineup's expected points a week with every player's chance to
 * play counted, the bench filling in for a starter who is out, averaged over the season's periods (each week left of
 * the season in play; a later season at once). Picks not counted. On horizons with no lines (the stand-in) every
 * player always plays, so it is the best lineup's points.
 */
export function teamStrength(
  slots: readonly string[], ids: readonly string[], horizons: Pick<Horizons, "byId" | "periods" | "lines">, year: 0 | 1 | 2,
): number {
  const periods = horizons.periods ?? SEASON_PERIODS;
  let total = 0, count = 0;
  periods.forEach((period, i) => {
    if (period.year !== year) return;
    count++;
    const seats: Seat[] = [];
    for (const id of ids) {
      const h = horizons.byId.get(id);
      if (!h) continue;
      const l = horizons.lines ? horizons.lines.get(id)?.[i] : h.w[period.year] > 0 ? { line: h.w[period.year], p: 1 } : null;
      if (l) seats.push({ pos: h.pos, line: l.line, p: l.p });
    }
    total += expectedLineup(slots, seats);
  });
  return count ? total / count : 0;
}

/** A team's best lineup in one of the three seasons: who starts when everyone plays (the old core, the tank tells,
 *  the age picture). Its points leave the bench out: a team's strength is teamStrength. */
export function bestLineup(slots: readonly string[], ids: readonly string[], horizons: ReadonlyMap<string, PlayerHorizon>, year: 0 | 1 | 2): TeamLineup {
  const cands: { id: string; pos: string; pts: number }[] = [];
  for (const id of ids) {
    const h = horizons.get(id);
    if (h && h.w[year] > 0) cands.push({ id, pos: h.pos, pts: h.w[year] });
  }
  cands.sort((a, b) => b.pts - a.pts || a.id.localeCompare(b.id));
  let total = 0;
  const starters: string[] = [];
  for (const i of pickLineupSlots(slots, cands, (c) => c.pos)) {
    if (i < 0) continue;
    total += cands[i].pts;
    starters.push(cands[i].id);
  }
  return { total, starters };
}

/** He gives a lineup points now, and the later of two full seasons projects under FADE_RATIO of the earlier one
 *  (in season: next season and the one after; otherwise the coming season and the next). */
export const isFading = (h: PlayerHorizon | undefined, mode: "ros" | "next"): boolean => {
  if (!h || !(h.w[0] > 0)) return false;
  const [from, to] = mode === "ros" ? [h.w[1], h.w[2]] : [h.w[0], h.w[1]];
  return to < FADE_RATIO * from || !(from > 0);
};

/** The share of this season's lineup points that comes from fading starters, and who they are (most points first). */
export function oldCoreShare(lineup: TeamLineup, horizons: ReadonlyMap<string, PlayerHorizon>, mode: "ros" | "next"): { share: number; fading: string[] } {
  if (!(lineup.total > 0)) return { share: 0, fading: [] };
  const fading = lineup.starters.filter((id) => isFading(horizons.get(id), mode))
    .sort((a, b) => (horizons.get(b)?.w[0] ?? 0) - (horizons.get(a)?.w[0] ?? 0));
  const pts = fading.reduce((s, id) => s + (horizons.get(id)?.w[0] ?? 0), 0);
  return { share: pts / lineup.total, fading };
}
