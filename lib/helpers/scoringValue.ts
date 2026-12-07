// ============================================================
// A league's scoring in a player's value, player by player (2026-12-05).
// Pure and client-safe. Replaces the flat per-position multipliers
// (./scoring.ts computeScoringMultipliers) wherever the model's next-season
// lines can be read; they stay as the fallback where none can.
// ============================================================
// The user, 2026-12-05: "in League of Average Gentlemen Gibbs has scored
// 329.40 points and in NFL Legends Gibbs has scored 402.65 this is a 22.2%
// difference. But ... Gibbs has a 10,845 Trade Value in League of Average
// Gentlemen and a 11,281 in trade value in NFL Legends thats a 4% difference
// ... all positions arent getting adjusted properly in regards to the
// scoring rules for there specific positions". And on Trey McBride at a TE
// premium of 1.0 against 0.5: "18% scoring difference and only a 9% value
// difference ... Seems light to me".
//
// Why it was light: the flat multipliers read five settings (points per
// catch, the TE / RB / WR catch premiums, passing TD points) and one catch
// count per position (45 for every back, 55 for every tight end). Points per
// carry, per completion, per first down, interception points and a sixth
// passing yard a point moved no value, and a tight end who catches 110 balls
// got the same lift as one who catches 30.
//
// What this does instead, in the league's own format (its starting slots and
// its number of teams):
//
//   his line     the model's next-season line for him (stats a game × games,
//                and the fitted later seasons: lib/projections/modelValue.ts
//                playerSeasons), scored twice: at the scoring FantasyCalc's
//                values are priced on (VALUE_BASELINE_SCORING: full PPR,
//                4-point passing TDs, no premiums) and at the league's
//   over repl.   each as points above a replacement starter over the seasons
//                the model values (modelValues: dynasty = every season, each
//                counting 0.8 of the one before; redraft = the first). The
//                replacement level moves with the scoring too: where every
//                back gains 60 points a back's edge over the last starter
//                grows by less than 60, and a receiver's shrinks
//   the price    the market's own price of a point over replacement at the
//                baseline (the modeled players' market value ÷ their points
//                over replacement: nothing is invented, the same rate
//                modelValues scales by)
//   the shift    SCORING_SHARE × the price × (points over replacement at the
//                league's scoring − at the baseline), added to his market
//                value, held within SHIFT_FLOOR and SHIFT_CEILING of it
//
// SCORING_SHARE is 0.5, a call: the same half the Finder gives the model's
// value next to the market's (generator/tradeGain.ts MODEL_SHARE). At the
// full number a TE premium of 0.5 lifts Trey McBride 38% and of 1.0 77%,
// four to five times what owners pay for the same rule; at half, the gap
// between two leagues lands near the gap in the points he scores in them
// (McBride 16% for an 18% scoring gap, Gibbs 17% for 22%, measured that
// day), which is what the user asked the values to show.
//
// A player with no next-season line (a rookie who hasn't played, a season
// lost to injury) moves as the players at his position priced nearest him
// do: the middle ratio of his NEIGHBORS nearest by market value.
//
// Not read, because the lines don't carry them: yardage-game bonuses
// (bonus_rush_yd_100 …) and long-play bonuses (rush_40p …). They are small
// and nearly even across starters.
// ============================================================

import { modelValues, playerSeasons, type ModelValueModel } from "../projections/modelValue";
import type { NextSeasonRow } from "../projections/outlook";
import { MODEL_POSITIONS, type ModelPosition } from "../projections/playerLayer";
import { modelLineupSlots } from "../projections/teamOutlook";
import modelValueJson from "../projections/models/modelValue.json";
import { applyScoringMultipliers, computeScoringMultipliers, FC_BASELINE_SCORING } from "./scoring";

const MODEL_VALUE = modelValueJson as unknown as ModelValueModel;

/** The scoring FantasyCalc's values are read as priced on: its baseline, with the lost fumble nearly every league has. */
export const VALUE_BASELINE_SCORING: Readonly<Record<string, number>> = { ...FC_BASELINE_SCORING, fum_lost: -2 };
/** How much of the model's read of a scoring rule goes into the market's value (see the header). */
export const SCORING_SHARE = 0.5;
/** A player's value never moves past these shares of his market value. */
export const SHIFT_FLOOR = 0.6;
export const SHIFT_CEILING = 1.6;
/** A player with no line moves as this many players at his position priced nearest him do (their middle ratio). */
export const NEIGHBORS = 7;

export interface ScoringPar {
  pos: ModelPosition;
  /** Points over replacement at the baseline scoring and at the league's: every season the model values (dynasty),
   *  and the first of them (redraft). */
  dynasty: { base: number; league: number };
  redraft: { base: number; league: number };
}

export interface LeagueFormat {
  scoring_settings?: Record<string, number> | null;
  roster_positions?: readonly string[] | null;
}

// One read per next-season save and league format (the All leagues board reads dozens of leagues on a few formats).
const parCache = new WeakMap<readonly NextSeasonRow[], Map<string, Map<string, ScoringPar>>>();

/**
 * Every modeled player's points over replacement at the baseline scoring and at the league's, in the league's own
 * lineup and size. Null when the league's format can't be read (no scoring, no slot the model fills, no lines).
 */
export function scoringPar(next: readonly NextSeasonRow[] | null | undefined, league: LeagueFormat, teams: number): Map<string, ScoringPar> | null {
  const scoring = league.scoring_settings;
  const slots = modelLineupSlots(league.roster_positions ?? []);
  if (!next || next.length === 0 || !scoring || slots.length === 0 || !(teams >= 2)) return null;
  const key = `${teams}|${slots.join(",")}|${JSON.stringify(scoring)}`;
  let byFormat = parCache.get(next);
  if (!byFormat) { byFormat = new Map(); parCache.set(next, byFormat); }
  const hit = byFormat.get(key);
  if (hit) return hit;
  const read = (sc: Record<string, number>) => {
    const players = playerSeasons([], next, sc, MODEL_VALUE);
    return { players, values: modelValues({ players, slots, teams, marketDynasty: {}, marketRedraft: {}, model: MODEL_VALUE }).values };
  };
  const base = read(VALUE_BASELINE_SCORING as Record<string, number>), mine = read(scoring);
  const out = new Map<string, ScoringPar>();
  for (const p of base.players) {
    const b = base.values.get(p.id), l = mine.values.get(p.id);
    if (!b || !l) continue;
    out.set(p.id, { pos: p.pos, dynasty: { base: b.dynastyPar, league: l.dynastyPar }, redraft: { base: b.redraftPar, league: l.redraftPar } });
  }
  byFormat.set(key, out);
  return out;
}

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length === 0 ? 1 : s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/**
 * Market values moved by what the league's scoring does to each player (`kind`: which of his two totals). A player
 * the market doesn't price stays at nothing; one with no line follows his position's nearest-priced neighbors.
 */
export function shiftValues(
  values: Readonly<Record<string, number>>, par: ReadonlyMap<string, ScoringPar>, kind: "dynasty" | "redraft",
  players: Readonly<Record<string, { position?: string | null } | undefined>>,
): Record<string, number> {
  // The market's price of a point over replacement at the baseline, over the players both sides know.
  let market = 0, points = 0;
  for (const [id, p] of par) { const v = values[id] ?? 0; if (v > 0) { market += v; points += p[kind].base; } }
  const price = points > 0 ? market / points : 0;
  const out: Record<string, number> = {};
  // Modeled players, and each position's (market value, ratio) pairs for the ones without a line.
  const known = new Map<string, Array<{ v: number; ratio: number }>>(MODEL_POSITIONS.map((pos) => [pos, []]));
  for (const [id, p] of par) {
    const v = values[id] ?? 0;
    if (!(v > 0)) continue;
    const moved = v + SCORING_SHARE * price * (p[kind].league - p[kind].base);
    const next = Math.round(Math.min(SHIFT_CEILING * v, Math.max(SHIFT_FLOOR * v, moved)));
    out[id] = next;
    known.get(p.pos)?.push({ v, ratio: next / v });
  }
  for (const list of known.values()) list.sort((a, b) => a.v - b.v);
  const neighborRatio = (pos: string, v: number): number => {
    const list = known.get(pos);
    if (!list || list.length === 0) return 1;
    // The NEIGHBORS nearest by market value: a window around where he would sit.
    let lo = 0, hi = list.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid].v < v) lo = mid + 1; else hi = mid; }
    let a = lo - 1, b = lo;
    const picked: number[] = [];
    while (picked.length < NEIGHBORS && (a >= 0 || b < list.length)) {
      const left = a >= 0 ? v - list[a].v : Infinity, right = b < list.length ? list[b].v - v : Infinity;
      if (left <= right) picked.push(list[a--].ratio); else picked.push(list[b++].ratio);
    }
    return median(picked);
  };
  for (const [id, v] of Object.entries(values)) {
    if (id in out) continue;
    const pos = players[id]?.position ?? "";
    out[id] = v > 0 && known.has(pos) ? Math.round(v * neighborRatio(pos, v)) : v;
  }
  return out;
}

export interface LeagueValues {
  dynasty: Record<string, number>;
  redraft: Record<string, number>;
  /** "player": read player by player from the model's lines. "position": the flat multipliers (no lines to read, or a
   *  league format the model can't fill). "raw": the league has no scoring to read. */
  source: "player" | "position" | "raw";
}

/**
 * FantasyCalc's dynasty and redraft values as this league's scoring prices them: the "league-adjusted" values.
 * Player by player when the model's next-season lines are in; the flat per-position multipliers until then.
 *
 * The one way a league is priced (2026-12-07, league values alignment V1). Everything that shows or reads one
 * league's values calls this with the league as Sleeper gives it: the league on screen (useAppState), the Finder's
 * all-leagues board (generator/allLeagues.ts), User Scout (useSpyState), the Danger list (rosterCrunch.ts, through
 * the values its callers hand it), the server's sims (lib/server/simRun.ts) and, through everyLeagueValues below,
 * whatever reads every league at once (ValuesContext's valuesByLeague). The rules that used to differ by
 * caller live here: a league with no scoring reads the market's values untouched, and the team count is the
 * league's own setting, then the rosters read. The flat multipliers (./scoring.ts) are this function's fallback and
 * nobody else's: __tests__/lib/helpers/leagueValuesOneSource.test.ts fails when another file reaches for them.
 */
export function leagueValues(input: {
  dynasty: Readonly<Record<string, number>>;
  redraft: Readonly<Record<string, number>>;
  players: Readonly<Record<string, { position?: string | null } | undefined>>;
  /** The league as Sleeper gives it: its scoring, its lineup and its team count are read. */
  league: (LeagueFormat & { total_rosters?: number | null }) | null | undefined;
  /** How many rosters were read for the league: the team count when the league carries none of its own. */
  rosterCount: number;
  next: readonly NextSeasonRow[] | null | undefined;
}): LeagueValues {
  const scoring = input.league?.scoring_settings;
  if (!input.league || !scoring) return { dynasty: input.dynasty as Record<string, number>, redraft: input.redraft as Record<string, number>, source: "raw" };
  const teams = Number(input.league.total_rosters) || input.rosterCount;
  const par = scoringPar(input.next, input.league, teams);
  if (!par || par.size === 0) {
    const multipliers = computeScoringMultipliers(scoring);
    const flat = (values: Readonly<Record<string, number>>) => applyScoringMultipliers(values as Record<string, number>, multipliers, input.players as Record<string, { position?: string } | undefined>);
    return { dynasty: flat(input.dynasty), redraft: flat(input.redraft), source: "position" };
  }
  return {
    dynasty: shiftValues(input.dynasty, par, "dynasty", input.players),
    redraft: shiftValues(input.redraft, par, "redraft", input.players),
    source: "player",
  };
}

/**
 * Every league's own values at once: league id → its leagueValues, each from the league as Sleeper gives it and the
 * rosters read for it. For what shows or reads many leagues side by side, each on its own scoring (the All leagues
 * table, every league's Direction on Home and To-Do, the owner book): until 2026-12-07 those laid the league on
 * screen's values over every league. The market maps are one QB format's (the caller's), as on the Finder's
 * all-leagues board.
 */
export function everyLeagueValues(input: {
  dynasty: Readonly<Record<string, number>>;
  redraft: Readonly<Record<string, number>>;
  players: Readonly<Record<string, { position?: string | null } | undefined>>;
  /** League id → the league and its rosters (the League Overview's entries). */
  leagues: Readonly<Record<string, { league: (LeagueFormat & { total_rosters?: number | null }) | null | undefined; rosters?: readonly unknown[] | null }>>;
  next: readonly NextSeasonRow[] | null | undefined;
}): Record<string, LeagueValues> {
  const out: Record<string, LeagueValues> = {};
  for (const [leagueId, entry] of Object.entries(input.leagues)) {
    out[leagueId] = leagueValues({
      dynasty: input.dynasty, redraft: input.redraft, players: input.players,
      league: entry.league, rosterCount: entry.rosters?.length ?? 0, next: input.next,
    });
  }
  return out;
}
