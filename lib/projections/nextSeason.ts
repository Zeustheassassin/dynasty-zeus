// ============================================================
// Next season (stage 14 of the 2026-11-29 prediction-model plan): each
// veteran's per-game stat line and expected games for the season after this
// one. Pure: the fit (scripts/model/fit-next-season.ts), its backtest and the
// cron build the same inputs. Rookies with no NFL season are stage 16's.
// ============================================================
// Per position, each stat (attempts, yards, TDs, targets, catches…) per game
// played next season is its own small ridge regression on:
//   this season   his per-game number (pulled toward the position's average
//                 by a few games' worth), the games behind it, and his last
//                 six games (a role that grew or shrank late)
//   last season   the same number a year back ("no earlier season" when he
//                 has none)
//   age           his age next September, as a curve on this season's number
//                 (fitted, per position: × this season's line and on its own)
//   second year   a player coming off his rookie season
//   new team      changed teams between the seasons
//   vacated work  the share of his new team's targets (carries for backs and
//                 QBs) that left since last season minus what arrived,
//                 weighted by how much the players who left lined up where
//                 he does (PFF: wide / slot / inline / backfield)
//   draft pick    for a player coming off his rookie season: where he was
//                 drafted (the user, 2026-12-03: "I'd be more scared of a
//                 rookie who plays an entire season and significantly
//                 underperforms than one who is drafted in the early rounds
//                 and plays 4 games due to injury")
//   draft slot    an early pick (rounds 1-2) at running back or receiver coming
//                 off his rookie season: his own games count for games ÷ 10
//                 of each stat, the rest is what second-year players drafted
//                 where he was went on to post (RookiePrior, 2026-12-05). With
//                 under four games, or none, that is how he gets a line at all
// Games: a ridge on this season's games, his points per game (better players
// keep their jobs), and age; the games he missed while on a reserve list (an
// injury: measured 2018-2025, a starter who finished the season on one played
// 9.6 games the next season where the same line without it said 7.4, and one
// who missed as many games off it played 6.2); and a rookie's draft pick. The
// other stats of his line (first downs, sacks, 2-point tries, fumbles) follow
// their parent stat at this season's ratio.
// Rookies arriving and his depth chart (offseason depth chart plan D3,
// 2026-12-13; measured in scripts/model/depth-chart-measure.ts):
//   rookies in    the draft capital his next team spends at his position that
//                 spring (draftCapital summed over its picks), a term in every
//                 position's fit. Live: the real picks once the class's draft
//                 is in; before it, the user's draft adds on his chart (a
//                 representative pick per round); else the position's average.
//   his chart     for a player in a room the user ordered, his place (top /
//                 backup / deep) read by a second fit trained on the real
//                 Week-1 charts, and the line = (1 − trust) × the line above +
//                 trust × that fit's. trust is per position: QB 0.5, RB 0
//                 (measured: a chart wrong about 1 player in 5 keeps most of
//                 the QB gain at half weight and none of the RB one). D6 moves
//                 it with his graded record.
// A lost season (startup draft plan M1, 2026-12-10): a veteran with under four
// games who is on a reserve list has no season to read, so the season before
// it is read in its place (LOST_MIN_GAMES+ games), at the age he comes back
// at, each stat × what players who lost a season went on to post next to that
// line (LostSeason). His games come from the same games fit: the games he did
// play, how good he was the season before, every game missed an injury.
// ============================================================

import { computeLeagueFpts, DEFAULT_SCORING } from "../helpers/scoring";
import type { PlayerGameRow } from "../nflverse/ingest";
import { predictLinear, type LinearModel } from "./linearModel";
import {
  countsAsMoved, hasNoLine, nextSeasonTeam, rosterMoves, rosterReason, seasonShares, vacatedWork,
  type RosterClock, type RosterFacts, type RosterView, type SeasonShare,
} from "./offseason";
import { shareTeamQbGames, type NextSeasonRow } from "./outlook";
import type { ChartRead } from "./depthChartRead";
import type { PffRoleIndex } from "./pffRoles";
import { MODEL_POSITIONS, playedGame, TIER_CUTS, type ModelPosition } from "./playerLayer";

/** The stats projected directly, per position. */
export const NEXT_COMPONENTS: Readonly<Record<ModelPosition, readonly string[]>> = {
  QB: ["pass_att", "pass_cmp", "pass_yd", "pass_td", "pass_int", "rush_att", "rush_yd", "rush_td"],
  RB: ["rush_att", "rush_yd", "rush_td", "rec_tgt", "rec", "rec_yd", "rec_td"],
  WR: ["rec_tgt", "rec", "rec_yd", "rec_td", "rush_att", "rush_yd", "rush_td"],
  TE: ["rec_tgt", "rec", "rec_yd", "rec_td"],
};
/** The age each position's curve is centered on. */
export const AGE_MID: Readonly<Record<ModelPosition, number>> = { QB: 28, RB: 25, WR: 26, TE: 27 };
/** Games of the position's average mixed into this season's per-game number. */
export const SHRINK_GAMES = 3;
/** His last games of the season read as "late". */
export const LATE_GAMES = 6;
/** Under this many games this season he gets no next-season line, unless he is an early pick in his rookie season at
 *  a position the draft-slot line is fitted for (RookiePrior): then his slot's line stands in for the games he lacks. */
export const NEXT_MIN_GAMES = 4;
/** A veteran who lost this season (under NEXT_MIN_GAMES games, on a reserve list) is read from the season before it
 *  when that one had this many games. */
export const LOST_MIN_GAMES = 8;
/** The games a lost season misses at the least (17 − 3): the markdown is fitted on seasons that missed these or more,
 *  and one still being played counts for its missed games ÷ this. */
export const LOST_FULL_MISSED = 14;
/** A season with no game played, as a line (an early pick who missed his whole rookie year). */
export const NO_GAMES: SeasonLine = { games: 0, perGame: {}, late: {} };
export const SEASON_GAMES = 17;
/** League-average team targets / designed runs a game: what a vacated share is worth in touches. */
const TEAM_TARGETS = 33, TEAM_CARRIES = 25;

/** One season of one player: per-game numbers over the games he played. */
export interface SeasonLine {
  games: number;
  /** His team's games so far when the season isn't over (absent = a full season): the features read his games as
   *  a 17-game pace, so 11 of 11 in November doesn't look like six missed. */
  of?: number;
  perGame: Record<string, number>;
  /** The same over his last LATE_GAMES games. */
  late: Record<string, number>;
}

/** A player's season from his game rows (any order). Null with no game played. */
export function seasonLine(rows: readonly Pick<PlayerGameRow, "week" | "stats" | "offense_snaps">[]): SeasonLine | null {
  const played = rows.filter(playedGame).sort((a, b) => a.week - b.week);
  if (played.length === 0) return null;
  const avg = (list: typeof played) => {
    const sum: Record<string, number> = {};
    for (const g of list) for (const [k, v] of Object.entries(g.stats ?? {})) if (typeof v === "number" && Number.isFinite(v)) sum[k] = (sum[k] ?? 0) + v;
    return Object.fromEntries(Object.entries(sum).map(([k, v]) => [k, v / list.length]));
  };
  return { games: played.length, perGame: avg(played), late: avg(played.slice(-LATE_GAMES)) };
}

export interface NextSeasonInput {
  pos: ModelPosition;
  /** His age on September 1 of the season projected (null = unknown: the position's middle age). */
  age: number | null;
  /** Coming off his rookie season. */
  secondYear: boolean;
  cur: SeasonLine;
  prev: SeasonLine | null;
  /** Changed teams between the seasons. */
  moved: boolean;
  /** Net share of his (new) team's targets / carries vacated, weighted by alignment overlap (0 = unknown or none). */
  vacTgt: number;
  vacCarry: number;
  /** His overall draft pick (null or absent = undrafted or unknown). Read only for a player coming off his rookie
   *  season: a short rookie year says little, and where he was drafted says the rest. */
  pick?: number | null;
  /** On a reserve list (injured reserve, PUP, NFI) when the season ended, or now while it is being played: the games
   *  he missed were an injury, not a lost job. */
  reserve?: boolean;
  /** He lost this season (LostSeason): `cur` is the season BEFORE it, the one his line is read from, `prev` the one
   *  before that (null where it isn't held), `secondYear` whether `cur` was his rookie season, and this is the lost
   *  season as he played it. */
  lost?: LostPlayed;
  /** Draft capital (draftCapital, summed) his next team spends at his position this spring (D3). Absent = unknown: the
   *  position's average (NextSeasonModel.rookiesIn.mean). */
  rookiesIn?: number;
  /** Where that number comes from, for the reasons: the real draft, or the user's chart's draft adds. */
  rookiesFrom?: { from: "draft" | "chart"; label: string };
  /** His place in a room the user ordered on his depth chart (D3): 1 top, 2 backup, 3 deep, and its label ("QB1").
   *  Absent = not on his chart: the line without it. */
  chart?: { place: ChartPlace; label: string; team: string };
}

/** A place on a depth chart: 1 the starter (QB1 / RB1 / WR1–3 / TE1), 2 the next two (WR4–5), 3 below that. */
export type ChartPlace = 1 | 2 | 3;

/** The chart fit's extra terms, after NEXT_FEATURES (in the stat's own units, like sy_late) and GAMES_FEATURES. */
export const CHART_FEATURES = ["x_top", "x_deep", "x_top_cur", "x_deep_cur"] as const;
export const CHART_GAMES_FEATURES = ["x_top", "x_deep"] as const;

/** A place's flags. Null (not listed on a Week-1 chart in the fit) = the position's average of each. */
export function chartFlags(place: ChartPlace | null, avg: { top: number; deep: number }): { top: number; deep: number } {
  return place == null ? avg : { top: place === 1 ? 1 : 0, deep: place === 3 ? 1 : 0 };
}

/** The place for an index in a room (0 = first), as playerLayer.ts chartTiers reads a Week-1 chart (TIER_CUTS: QB / RB /
 *  TE 1 top, 2 backup, 3+ deep; WR 1–3 top, 4–5 backup). Until D6 (2026-12-13) this read a third QB / RB / TE as a
 *  backup, where the chart fit was trained with him deep. */
export function placeAt(pos: ModelPosition, index: number): ChartPlace {
  const [top, backup] = TIER_CUTS[pos];
  return index < top ? 1 : index < backup ? 2 : 3;
}

/** The pick a draft add stands for, per round (1, 2, 3, 4 = Day 3): the middle of the round. */
export const DRAFT_ADD_PICK: Readonly<Record<1 | 2 | 3 | 4, number>> = { 1: 16, 2: 48, 3: 80, 4: 160 };

/** The season a veteran lost, as far as he played it. */
export interface LostPlayed {
  /** Under NEXT_MIN_GAMES. */
  games: number;
  /** His team's games so far (absent = the season is over). */
  of?: number;
  /** Per game over the games he played ({} with none). */
  perGame: Record<string, number>;
}

/**
 * A veteran who lost a season to injury. Measured on every one since 2016 with 8+ games the season before, under 4 in
 * the lost one and a reserve list at its end (fit-next-season.ts, "Veterans who lost a season"): 186, of whom 66 had
 * scored 8+ points a game. The season before, read by the fit as if it were the season just played, ran 1.8 points a
 * game high for those 66 (and their games, read the same way, 3.5 high). `rate`: × each stat a game, what they went on
 * to post next to that line; fitted for running backs and receivers together and quarterbacks and tight ends
 * together (one position alone has too few). Games need no term of their own: the games fit, given the games he
 * did play, the season before's line for how good he is and every missed game as an injury, was the closest read
 * tried (0.1 games low on the 66).
 */
export interface LostSeason {
  /** Games the season before the lost one that it takes to read him from it (LOST_MIN_GAMES at the fit). */
  minGames: number;
  rate: Record<ModelPosition, number>;
  /** The lost seasons behind each position's rate (those back for NEXT_MIN_GAMES+ games). */
  n: Record<ModelPosition, number>;
}

/** × each stat a game for a lost season: the position's rate once LOST_FULL_MISSED games are missed, a share of the
 *  markdown before that (a season still being played: three weeks on injured reserve aren't a lost year). 1 without the
 *  fit, and for a player who lost no season. */
export function lostRate(lost: LostSeason | null | undefined, pos: ModelPosition, played: LostPlayed | null | undefined): number {
  const full = lost?.rate[pos];
  if (full == null || !played) return 1;
  const missed = Math.max(0, (played.of ?? SEASON_GAMES) - played.games);
  return 1 - (1 - full) * Math.min(1, missed / LOST_FULL_MISSED);
}

/** Undrafted reads as this pick (the rookie model's UDFA_PICK). */
const UNDRAFTED_PICK = 270;
/** Draft capital from 1 (the first pick) down to 0 (undrafted), falling fastest early: pick 3 = 0.80, 12 = 0.56,
 *  32 = 0.38, 64 = 0.26, 100 = 0.18, 200 = 0.05. */
export function draftCapital(pick: number | null | undefined): number {
  if (pick == null || !(pick >= 1)) return 0;
  return Math.max(0, 1 - Math.log(pick) / Math.log(UNDRAFTED_PICK));
}
/** How late a pick is: 0 through round 2 (pick 64), rising to 1 for an undrafted player. */
const ROUND_2_CAPITAL = 1 - Math.log(64) / Math.log(UNDRAFTED_PICK);
export const lateness = (pick: number | null | undefined): number => Math.max(0, ROUND_2_CAPITAL - draftCapital(pick)) / ROUND_2_CAPITAL;


/**
 * What second-year players drafted where he was went on to do, per game: `a + b × draftCapital(pick)` for each
 * projected stat (fitted on every second-year pair). A player coming off his rookie season who was taken in the first
 * `maxPick` picks is read partly from it: his own games count for games ÷ `full` of his line, all of it from `full`
 * games on (rookieOwnShare). The user, 2026-12-05, on Jeremiyah Love (pick 3, six games): "it is basing it on a what
 * looks like really bad rookie season and probably saying hes going to be bad". Measured on rookies who played a full
 * year, read from their first games only (fit-next-season.ts, "A rookie year cut short"): for rounds 1-2 the line
 * without the blend ran 1.5 points a game low from four games and 0.9 low from six; for later picks the blend made
 * the line worse, so it stops at `maxPick`.
 */
export interface RookiePrior {
  full: number;
  maxPick: number;
  /** A pick above this one reads as this one. The line is fitted on almost nobody above it (2018-2024: one back and
   *  two receivers in the top five), and a straight line in draft capital runs away there: it gave a back taken
   *  third 24 points a game, where Saquon Barkley, Bijan Robinson and Jahmyr Gibbs posted 19 to 21. Absent: no cap. */
  topPick?: number;
  stats: Record<string, { a: number; b: number }>;
}

/** How much of a second-year player's line is his own rookie year (1 = all of it: a late pick, a full season, or a
 *  model fitted without the prior). */
export function rookieOwnShare(prior: RookiePrior | null | undefined, games: number, pick: number | null | undefined): number {
  if (!prior || !(prior.full > 0) || pick == null || !(pick >= 1) || pick > prior.maxPick) return 1;
  return Math.min(1, Math.max(0, games) / prior.full);
}

/** His draft slot's line: each projected stat a game, as second-year players drafted where he was went on to post. */
export function rookiePriorLine(prior: RookiePrior, pos: ModelPosition, pick: number | null | undefined): Record<string, number> {
  const capital = draftCapital(pick != null && prior.topPick != null ? Math.max(pick, prior.topPick) : pick);
  return Object.fromEntries(NEXT_COMPONENTS[pos].flatMap((stat) => { const p = prior.stats[stat]; return p ? [[stat, Math.max(0, p.a + p.b * capital)]] : []; }));
}

export interface NextSeasonModel {
  builtAt: string;
  trainedOn: number[];
  /** A veteran who lost the season is read from the one before it (absent on a model fitted before 2026-12-10: he
   *  gets no line). */
  lost?: LostSeason;
  /** Rookies arriving (D3; absent on a model fitted before 2026-12-13: the term isn't in its fits). mean: the capital a
   *  team spends at the position in an average spring, read where the spring isn't known. */
  rookiesIn?: { mean: Record<ModelPosition, number> };
  /** His depth chart (D3): how much of the chart fit's line a place on the user's chart gets, per position (0 = not
   *  read), and the average flags a place nobody listed read as in the fit. */
  chart?: { trust: Record<ModelPosition, number>; avg: Record<ModelPosition, { top: number; deep: number }> };
  pos: Record<ModelPosition, {
    /** The chart fit (D3): NEXT_FEATURES + CHART_FEATURES per stat, GAMES_FEATURES + CHART_GAMES_FEATURES for games,
     *  trained on the real Week-1 charts. Absent: no chart is read at the position. */
    chart?: { stats: Record<string, LinearModel>; games: LinearModel };
    /** An early pick coming off his rookie season is read partly from his draft slot's line, by the games behind his
     *  rookie year (absent on a model fitted before 2026-12-05: no blend). */
    rookie?: RookiePrior;
    /** The position's average per-game number for each projected stat (what a short season is pulled toward). */
    mean: Record<string, number>;
    stats: Record<string, LinearModel>;
    games: LinearModel;
    /** The fitted age curve for the hub. mult: next season's points per game for the same season's line at that age ÷
     *  the same at the position's middle age (AGE_MID); step: the average player's at that age ÷ his season before. */
    curve: { age: number; mult: number; step: number }[];
  }>;
}

const isRush = (stat: string) => stat.startsWith("rush_");

/** His games this season as a full season's (17 × games ÷ his team's games so far; the count itself once it's over). */
export const fullSeasonGames = (line: SeasonLine): number =>
  line.of != null && line.of > 0 && line.of < SEASON_GAMES ? Math.min(SEASON_GAMES, (SEASON_GAMES * line.games) / line.of) : line.games;

// New features go on the end: a model file fitted before they existed still reads its own (shorter) list.
export const NEXT_FEATURES = [
  "cur", "late", "prev", "no_prev", "no_prev_cur", "games", "age", "age2", "cur_age", "cur_age2", "second_year", "second_year_cur", "moved", "moved_cur", "vacated",
  "sy_late", "rk", "rk_cur",
] as const;

/** One stat's feature vector (NEXT_FEATURES order). `mean`: the position's average for it. */
export function nextSeasonFeatures(x: NextSeasonInput, stat: string, mean: number): number[] {
  const raw = x.cur.perGame[stat] ?? 0;
  const cur = (x.cur.games * raw + SHRINK_GAMES * mean) / (x.cur.games + SHRINK_GAMES);
  const late = x.cur.late[stat] ?? 0;
  const prev = x.prev ? x.prev.perGame[stat] ?? 0 : cur;
  const a = (x.age ?? AGE_MID[x.pos]) - AGE_MID[x.pos];
  const vac = isRush(stat) || stat.startsWith("pass_") ? x.vacCarry * TEAM_CARRIES : x.vacTgt * TEAM_TARGETS;
  const full = fullSeasonGames(x.cur);
  return [
    cur, late, prev, x.prev ? 0 : 1, x.prev ? 0 : cur, full, a, a * a, cur * a, cur * a * a,
    x.secondYear ? 1 : 0, x.secondYear ? cur : 0, x.moved ? 1 : 0, x.moved ? cur : 0, stat.startsWith("pass_") ? 0 : vac,
    // Coming off his rookie season as a late pick or undrafted (0 through round 2, rising to 1 for undrafted), in
    // the stat's own units (× the position's average): his rookie line is pulled toward the position's average like
    // anyone's, and for him that pull runs high.
    x.secondYear ? lateness(x.pick) * mean : 0,
    // Rookies arriving at his position on his next team (D3), in the stat's own units: on its own and × his number.
    (x.rookiesIn ?? 0) * mean, (x.rookiesIn ?? 0) * cur,
  ];
}

/** The chart fit's terms for one stat (after nextSeasonFeatures). */
export function chartStatFeatures(x: NextSeasonInput, stat: string, mean: number, flags: { top: number; deep: number }): number[] {
  const raw = x.cur.perGame[stat] ?? 0;
  const cur = (x.cur.games * raw + SHRINK_GAMES * mean) / (x.cur.games + SHRINK_GAMES);
  return [flags.top * mean, flags.deep * mean, flags.top * cur, flags.deep * cur];
}

export const GAMES_FEATURES = [
  "games", "ppg", "age", "age2", "second_year", "prev_games", "no_prev",
  "missed_hurt", "missed_hurt_ppg", "sy_capital_missed", "rk",
] as const;

export function gamesFeatures(x: NextSeasonInput): number[] {
  const a = (x.age ?? AGE_MID[x.pos]) - AGE_MID[x.pos];
  const full = fullSeasonGames(x.cur);
  const ppg = computeLeagueFpts(x.cur.perGame, DEFAULT_SCORING, x.pos);
  const missed = SEASON_GAMES - full;
  // The games he missed while on a reserve list (an injury: most come back), and the same × how good he is (a
  // starter comes back to his job).
  const hurt = x.reserve ? missed : 0;
  const capital = x.secondYear ? draftCapital(x.pick) : 0;
  // (Tried and left out, 2026-12-03: "in the lineup for his team's last four games". Held out it moved nothing in
  // the pool and made the short rookie years worse.)
  // The pick counts through the games he missed only. (Its own term was fitted and dropped: with a few dozen early
  // picks a position it came out as large as −8 games for a first pick at tight end, noise the held-out seasons
  // couldn't see.)
  return [full, ppg, a, a * a, x.secondYear ? 1 : 0, x.prev?.games ?? 0, x.prev ? 0 : 1, hurt, hurt * ppg, capital * missed, x.rookiesIn ?? 0];
}

/** The stats that follow a projected one at this season's ratio: stat → its parent. */
function parentOf(stat: string, pos: ModelPosition): string | null {
  if (stat.startsWith("pass_")) return pos === "QB" ? "pass_att" : null;
  if (stat.startsWith("rec_")) return "rec";
  if (stat.startsWith("rush_")) return "rush_att";
  return null;
}

/** Sleeper's injury statuses that mean a reserve list: his missed games are an injury (NextSeasonInput.reserve). */
export const isReserveStatus = (status: string | null | undefined): boolean => status === "IR" || status === "PUP";

export interface NextSeasonLine {
  /** Per game played. */
  st: Record<string, number>;
  games: number;
}

/** A feature vector in a fit's own order, by name: the chart fit's terms come after the base list, so reading it by
 *  position would shift them the day a base feature is added and the file isn't refitted. A name the fit has that
 *  isn't given reads 0. */
function byName(fit: Pick<LinearModel, "features">, names: readonly string[], values: readonly number[]): number[] {
  const at = new Map(names.map((n, i) => [n, values[i] ?? 0]));
  return fit.features.map((n) => at.get(n) ?? 0);
}

/** How much of the chart fit's line his place on the user's chart gets (0 = none: not charted, or not read there). */
export function chartWeight(model: NextSeasonModel, x: Pick<NextSeasonInput, "pos" | "chart">): number {
  if (!x.chart || !model.chart || !model.pos[x.pos].chart) return 0;
  return Math.max(0, Math.min(1, model.chart.trust[x.pos] ?? 0));
}

export function projectNextSeason(model: NextSeasonModel, input: NextSeasonInput): NextSeasonLine {
  const m = model.pos[input.pos];
  // Rookies arriving: the spring's capital where it is known, else the position's average.
  const x: NextSeasonInput = { ...input, rookiesIn: input.rookiesIn ?? model.rookiesIn?.mean[input.pos] ?? 0 };
  const w = chartWeight(model, x);
  const flags = w > 0 ? chartFlags(x.chart!.place, model.chart!.avg[x.pos]) : null;
  const st: Record<string, number> = {};
  for (const stat of NEXT_COMPONENTS[x.pos]) {
    const fit = m.stats[stat];
    if (!fit) continue;
    const base = predictLinear(fit, nextSeasonFeatures(x, stat, m.mean[stat] ?? 0));
    const cf = flags ? m.chart!.stats[stat] : undefined;
    const charted = cf ? predictLinear(cf, byName(cf, [...NEXT_FEATURES, ...CHART_FEATURES], [...nextSeasonFeatures(x, stat, m.mean[stat] ?? 0), ...chartStatFeatures(x, stat, m.mean[stat] ?? 0, flags!)])) : base;
    st[stat] = Math.max(0, (1 - w) * base + w * charted);
  }
  // Coming off his rookie season: his own games count next to what players drafted where he was went on to do. Six
  // games say less about him than his draft slot does; seventeen say more.
  // The games he actually played, not their 17-game pace: it is how much there is to read, not how available he was.
  const own = x.secondYear ? rookieOwnShare(m.rookie, x.cur.games, x.pick) : 1;
  // How good he is, as the games fit reads it ("better players keep their jobs"): the same blend of the games he
  // played and his draft slot's line, so one scoreless game doesn't read as a player nobody will keep.
  let forGames = x;
  if (own < 1 && m.rookie) {
    const slot = rookiePriorLine(m.rookie, x.pos, x.pick);
    for (const stat of NEXT_COMPONENTS[x.pos]) if (slot[stat] != null && st[stat] != null) st[stat] = own * st[stat] + (1 - own) * slot[stat];
    const perGame = { ...x.cur.perGame };
    for (const [stat, v] of Object.entries(slot)) perGame[stat] = own * (x.cur.perGame[stat] ?? 0) + (1 - own) * v;
    forGames = { ...x, cur: { ...x.cur, perGame } };
  }
  // A lost season: the line above is read from the season before it, and players who missed a year posted this
  // share of it. His games: the ones he did play, the season before's line for how good he is, the rest an injury.
  if (x.lost) {
    const rate = lostRate(model.lost, x.pos, x.lost);
    for (const stat of NEXT_COMPONENTS[x.pos]) if (st[stat] != null) st[stat] *= rate;
    forGames = { ...x, secondYear: false, pick: null, reserve: true, prev: x.cur, cur: { games: x.lost.games, of: x.lost.of, perGame: x.cur.perGame, late: x.cur.late } };
  }
  // A line that can happen: catches within targets, completions within attempts.
  if (st.rec != null && st.rec_tgt != null) st.rec = Math.min(st.rec, st.rec_tgt);
  if (st.pass_cmp != null && st.pass_att != null) { st.pass_cmp = Math.min(st.pass_cmp, st.pass_att); st.pass_inc = st.pass_att - st.pass_cmp; }
  // Everything else he recorded follows its parent stat at this season's ratio (fumbles: all his touches).
  const touches = (s: Record<string, number>) => (s.rush_att ?? 0) + (s.rec ?? 0) + (x.pos === "QB" ? s.pass_att ?? 0 : 0);
  for (const [stat, v] of Object.entries(x.cur.perGame)) {
    if (st[stat] != null || stat.startsWith("bonus_") || !(v > 0)) continue;
    if (stat === "fum" || stat === "fum_lost") {
      const base = touches(x.cur.perGame);
      if (base > 0) st[stat] = (v * touches(st)) / base;
      continue;
    }
    const parent = parentOf(stat, x.pos);
    const base = parent ? x.cur.perGame[parent] ?? 0 : 0;
    if (parent && base > 0 && st[parent] != null) st[stat] = (v * st[parent]) / base;
  }
  // Games: never more than the same player would get after playing all of this season. An injury and a high pick
  // both hand back missed games; together they can't make him sturdier than a player who missed none.
  const healthy: NextSeasonInput = { ...forGames, reserve: false, cur: { ...forGames.cur, games: SEASON_GAMES, of: undefined } };
  const gamesOf = (fit: LinearModel, extra: readonly number[]) => {
    const names = [...GAMES_FEATURES, ...CHART_GAMES_FEATURES.slice(0, extra.length)];
    const at = (y: NextSeasonInput) => predictLinear(fit, extra.length ? byName(fit, names, [...gamesFeatures(y), ...extra]) : gamesFeatures(y));
    return Math.max(0, Math.min(SEASON_GAMES, at(forGames), at(healthy)));
  };
  const baseGames = gamesOf(m.games, []);
  const games = flags ? (1 - w) * baseGames + w * gamesOf(m.chart!.games, [flags.top, flags.deep]) : baseGames;
  return { st, games };
}

/** The age curve at his age next season: the same season's line ÷ what it would be worth at the position's middle age
 *  (null outside the curve). */
export function ageEffect(model: NextSeasonModel, pos: ModelPosition, age: number | null): number | null {
  if (age == null) return null;
  return model.pos[pos].curve.find((c) => c.age === Math.round(age))?.mult ?? null;
}

const one = (x: number) => x.toFixed(1);

/** The saved row (outlook.ts NextSeasonRow) with plain-language reasons. */
export function nextSeasonRow(
  model: NextSeasonModel, x: NextSeasonInput, who: { gsis: string; sleeperId: string | null; name: string | null; team: string | null },
  roster?: { view: RosterView; lastTeam: string; season: number }
): NextSeasonRow {
  const line = projectNextSeason(model, x);
  const pts = (s: Record<string, number>) => computeLeagueFpts(s, DEFAULT_SCORING, x.pos);
  const round = (s: Record<string, number>) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Math.round(v * 1000) / 1000]).filter(([, v]) => v !== 0)) as Record<string, number>;
  const own = x.secondYear ? rookieOwnShare(model.pos[x.pos].rookie, x.cur.games, x.pick) : 1;
  const lost = x.lost ?? null;
  const lostBy = lostRate(model.lost, x.pos, lost);
  const why: string[] = lost ? [
    lost.games === 0 ? "This season: no game played, on injured reserve" : `This season: ${lost.games} game${lost.games === 1 ? "" : "s"}, then injured reserve: too few to read`,
    `Last season: ${one(pts(x.cur.perGame))} a game over ${x.cur.games} games: his line is read from it, a year on`,
    lostBy < 0.995
      ? `A lost season: ×${lostBy.toFixed(2)} on every stat, what ${x.pos}s who missed a season went on to post next to the line their season before pointed to`
      : `A lost season: no markdown (${x.pos}s who missed a season came back at the line their season before pointed to)`,
  ] : [
    x.cur.games === 0 ? "This season: no game played" :
    `This season: ${one(pts(x.cur.perGame))} points a game over ${x.cur.games} game${x.cur.games === 1 ? "" : "s"}` +
      (x.cur.games > LATE_GAMES ? `, ${one(pts(x.cur.late))} over his last ${LATE_GAMES}` : ""),
    x.prev ? `Last season: ${one(pts(x.prev.perGame))} a game over ${x.prev.games} games` : "No earlier season to read",
  ];
  const effect = ageEffect(model, x.pos, x.age);
  if (x.age != null) why.push(`Age ${Math.round(x.age)} next September${effect != null && Math.round(x.age) !== AGE_MID[x.pos] ? `: ×${effect.toFixed(2)} next to a ${AGE_MID[x.pos]}-year-old ${x.pos} with the same season` : ""}`);
  if (x.secondYear && lost) why.push(x.pick != null ? `Last season was his rookie year: pick ${x.pick} of his draft counts beside it` : "Last season was his rookie year (undrafted: nothing beside it to read)");
  else if (x.secondYear) {
    why.push(own < 1
      ? x.cur.games === 0
        ? `Coming off a rookie season he missed: the line is what second-year ${x.pos}s drafted near pick ${x.pick} went on to post`
        : `Coming off his rookie season: ${x.cur.games} game${x.cur.games === 1 ? " is" : "s are"} a small sample, so ${Math.round(own * 100)}% of the line is his own and the rest is what second-year ${x.pos}s drafted near pick ${x.pick} went on to post`
      : x.pick != null
        ? `Coming off his rookie season: pick ${x.pick} of his draft counts beside it (a rookie year is a small sample, and where he was drafted says the rest)`
        : "Coming off his rookie season (undrafted: nothing beside it to read)");
  }
  const rosterLine = roster ? rosterReason(roster.view, roster.lastTeam, roster.season) : null;
  if (rosterLine) why.push(rosterLine);
  else if (x.moved) why.push("Changed teams");
  if (Math.abs(x.vacTgt) >= 0.03) why.push(`${x.vacTgt > 0 ? "Targets opened up" : "Targets added"} on his team at his spots: ${(100 * Math.abs(x.vacTgt)).toFixed(0)}% of the team's`);
  if (Math.abs(x.vacCarry) >= 0.05) why.push(`${x.vacCarry > 0 ? "Carries opened up" : "Carries added"} on his team: ${(100 * Math.abs(x.vacCarry)).toFixed(0)}% of the team's`);
  if (x.rookiesFrom && model.rookiesIn) {
    why.push(x.rookiesFrom.from === "draft"
      ? (x.rookiesIn ?? 0) > 0 ? `His team drafted ${x.pos}s this spring: ${x.rookiesFrom.label}` : `His team drafted no ${x.pos} this spring`
      : `Your depth chart's draft adds at ${x.pos} on his team: ${x.rookiesFrom.label}`);
  }
  if (x.chart) {
    const w = chartWeight(model, x);
    why.push(w > 0
      ? `Your depth chart: ${x.chart.label} at ${x.chart.team} (counts ${Math.round(w * 100)}% as much as a real Week-1 chart would)`
      : `Your depth chart: ${x.chart.label} at ${x.chart.team} (the order isn't read at ${x.pos}: it didn't make ${x.pos} lines better once a chart is partly wrong)`);
  }
  if (x.reserve && !lost) why.push("On injured reserve: the games he missed are read as an injury, not a lost job");
  why.push(lost
    ? `Expected games: ${one(line.games)} of ${SEASON_GAMES} (${lost.games} of his team's ${lost.of != null && lost.of < SEASON_GAMES ? `${lost.of} games so far` : "games this season"}, how good he was last season, his age, the injury)`
    : `Expected games: ${one(line.games)} of ${SEASON_GAMES} (${x.cur.of != null && x.cur.of < SEASON_GAMES ? `${x.cur.games} of his team's ${x.cur.of} games so far` : "this season's games"}, how good he is, his age${x.reserve ? ", the injury" : ""}${x.secondYear && x.pick != null ? ", his draft pick" : ""})`);
  // The row says what happened: `base` is this season as he played it (a lost one: the few games, or none) and
  // `prev` the season before, which for a lost season is the one the line was read from.
  const before = lost ? x.cur : x.prev;
  return {
    ...who, pos: x.pos, age: x.age == null ? null : Math.round(x.age * 10) / 10, games: Math.round(line.games * 10) / 10,
    st: round(line.st), base: round(lost ? lost.perGame : x.cur.perGame), baseGames: lost ? lost.games : x.cur.games, why,
    prev: before ? { ppg: Math.round(pts(before.perGame) * 10) / 10, games: before.games } : null,
    ...(lost ? { lost: true } : {}),
    ...(x.reserve ? { hurt: true } : {}),
    ...(x.secondYear && x.pick != null ? { pick: x.pick } : {}),
    ...(roster ? { status: roster.view.status, from: roster.view.team === roster.lastTeam ? null : roster.lastTeam } : {}),
  };
}

/** What stage 15 knows about next season's rosters (offseason.ts). Without it every player stays where Sleeper has him
 *  and no work is vacated (stage 14's rows). */
export interface NextSeasonRoster {
  /** PFF alignment for the season played (null: every receiver reads his position's usual spots). */
  pff: Pick<PffRoleIndex, "players"> | null;
  /** Sleeper's team now, the last season of his deal, the user's call. */
  facts: (gsis: string, sleeperId: string | null) => RosterFacts;
  clock: Omit<RosterClock, "season">;
  /** The user's depth chart as the model reads it (D3, lib/projections/depthChartRead.ts). Absent: none. */
  chart?: Pick<ChartRead, "place" | "rookiesIn">;
}

/** Each veteran's share of last season's work and his team going into next season (stage 15), as the next-season rows
 *  and the rookie rows (stage 16: the rooms rookies walk into) both read them. */
export interface RosterContext {
  shares: Map<string, SeasonShare>;
  views: Map<string, RosterView>;
}

export function rosterContext(input: {
  season: number;
  rows: readonly PlayerGameRow[];
  sleeperOf: (gsis: string) => string | null;
  modelPosition: (pos: string) => ModelPosition | null;
  roster: NextSeasonRoster;
}): RosterContext {
  const clock: RosterClock = { ...input.roster.clock, season: input.season };
  const shares = seasonShares(input.rows, input.season, input.roster.pff, input.modelPosition);
  const views = new Map<string, RosterView>();
  for (const s of shares.values()) views.set(s.gsis, nextSeasonTeam(s.team, input.roster.facts(s.gsis, input.sleeperOf(s.gsis)), clock));
  return { shares, views };
}

/** Rookies arriving at his position on his next team and his place on the user's chart (D3), as input fields. */
function chartInputs(chart: NextSeasonRoster["chart"], sleeperId: string | null, team: string | null, pos: ModelPosition): Pick<NextSeasonInput, "rookiesIn" | "rookiesFrom" | "chart"> {
  if (!chart) return {};
  const rk = chart.rookiesIn(team, pos), at = chart.place(sleeperId, team, pos);
  return {
    ...(rk ? { rookiesIn: rk.capital, rookiesFrom: { from: rk.from, label: rk.label } } : {}),
    ...(at && team ? { chart: { ...at, team } } : {}),
  };
}

/** Every veteran's next season from the live rows: this season's and last season's games by player. */
export function projectNextSeasonRows(model: NextSeasonModel, input: {
  season: number;
  rows: readonly PlayerGameRow[];
  /** gsis → Sleeper id, name, current team, age now (years), seasons of experience (0 = a rookie this season), his
   *  overall draft pick (read for a rookie only) and whether he is on a reserve list (injured reserve, PUP). */
  who: (gsis: string) => { sleeperId: string | null; name: string | null; team: string | null; age: number | null; exp: number | null; pick?: number | null; reserve?: boolean } | null;
  modelPosition: (pos: string) => ModelPosition | null;
  /** Fraction of a year from today to next September 1. */
  yearsToSeptember: number;
  roster?: NextSeasonRoster;
  /** This season's rookies taken early who may not have played a game (no game row to find them by): each gets a
   *  line from his draft slot's where the model has one for his position. One who has played is read from his rows. */
  unplayed?: readonly { gsis: string; position: string | null | undefined }[];
}): NextSeasonRow[] {
  const byPlayer = new Map<string, { pos: ModelPosition; cur: PlayerGameRow[]; prev: PlayerGameRow[]; lastTeam: string | null; prevTeam: string | null }>();
  for (const g of input.rows) {
    const pos = input.modelPosition(g.position);
    if (!pos || (g.season !== input.season && g.season !== input.season - 1)) continue;
    const a = byPlayer.get(g.gsis_id) ?? byPlayer.set(g.gsis_id, { pos, cur: [], prev: [], lastTeam: null, prevTeam: null }).get(g.gsis_id)!;
    (g.season === input.season ? a.cur : a.prev).push(g);
    if (g.season === input.season) { a.pos = pos; a.lastTeam = g.team ?? a.lastTeam; } else a.prevTeam = g.team ?? a.prevTeam;
  }
  for (const u of input.unplayed ?? []) {
    const pos = u.position ? input.modelPosition(u.position) : null;
    if (pos && !byPlayer.has(u.gsis)) byPlayer.set(u.gsis, { pos, cur: [], prev: [], lastTeam: null, prevTeam: null });
  }
  // Each team's games so far this season (a season in progress is read at its 17-game pace).
  const teamWeeks = new Map<string, Set<number>>();
  for (const g of input.rows) if (g.season === input.season && g.team) (teamWeeks.get(g.team) ?? teamWeeks.set(g.team, new Set()).get(g.team)!).add(g.week);
  // Stage 15: each player's team going into next season, and the work that opened up or closed around him.
  const roster = input.roster;
  const context = roster ? rosterContext({ season: input.season, rows: input.rows, sleeperOf: (gsis) => input.who(gsis)?.sleeperId ?? null, modelPosition: input.modelPosition, roster }) : null;
  const shares = context?.shares ?? null;
  const views = context?.views ?? new Map<string, RosterView>();
  const moves = shares ? rosterMoves(shares.values(), (s) => views.get(s.gsis)?.team ?? null) : null;
  const leagueWeeks = Math.max(0, ...[...teamWeeks.values()].map((w) => w.size));
  const clock: RosterClock | null = roster ? { ...roster.clock, season: input.season } : null;
  /**
   * A veteran who lost this season (LostSeason): on a reserve list, under NEXT_MIN_GAMES games, NEXT_MIN_GAMES or more
   * of his team's games missed (by then his teammates have lines of their own), and a season before it worth reading.
   * Null: no line. The season before that one isn't read: these rows hold two seasons, and the fit was graded the
   * same way.
   */
  const lostRow = (
    gsis: string, a: { pos: ModelPosition; lastTeam: string | null; prevTeam: string | null; prev: PlayerGameRow[] },
    who: NonNullable<ReturnType<typeof input.who>>, played: SeasonLine | null
  ): NextSeasonRow | null => {
    const last = seasonLine(a.prev);
    if (!model.lost || who.reserve !== true || !last || last.games < model.lost.minGames) return null;
    const games = played?.games ?? 0;
    const team = a.lastTeam ?? who.team;
    const of = Math.max(games, (team ? teamWeeks.get(team)?.size : null) ?? leagueWeeks);
    if (of - games < NEXT_MIN_GAMES) return null;
    // The team he was last seen with: this season's if he played, else the season before's.
    const lastTeam = a.lastTeam ?? a.prevTeam;
    const view = views.get(gsis) ?? (roster && clock && lastTeam ? nextSeasonTeam(lastTeam, roster.facts(gsis, who.sleeperId), clock) : null);
    // On no team with the preseason under way, or retired: no line, as for anyone.
    if (view && hasNoLine(view.status)) return null;
    const nextTeam = view ? view.team : who.team ?? null;
    return nextSeasonRow(model, {
      pos: a.pos, age: who.age == null ? null : who.age + input.yearsToSeptember, secondYear: who.exp === 1, cur: last, prev: null,
      // A new team since the season his line is read from (the fit's read: against that season's team).
      moved: (view ? countsAsMoved(view.status) : false) || (!!nextTeam && !!a.prevTeam && nextTeam !== a.prevTeam),
      // His own absence is most of what changed around him; the work vacated isn't read.
      vacTgt: 0, vacCarry: 0, pick: who.exp === 1 ? who.pick ?? null : null, reserve: true,
      // Rookies arriving, as for anyone; his place on the chart isn't read (the chart fit has no lost seasons in it).
      ...chartInputs(roster?.chart, null, nextTeam, a.pos),
      lost: { games, ...(of < SEASON_GAMES ? { of } : {}), perGame: played?.perGame ?? {} },
    }, { gsis, sleeperId: who.sleeperId, name: who.name, team: nextTeam }, view && lastTeam ? { view, lastTeam, season: input.season } : undefined);
  };
  const out: NextSeasonRow[] = [];
  for (const [gsis, a] of byPlayer) {
    if (!MODEL_POSITIONS.includes(a.pos)) continue;
    const who = input.who(gsis);
    if (!who) continue;
    const played = seasonLine(a.cur);
    if (!played || played.games < NEXT_MIN_GAMES) {
      // Too few games for a line of his own. An early pick in his rookie season gets one from his draft slot's (below).
      // A veteran on a reserve list who has missed NEXT_MIN_GAMES+ of his team's games gets one from the season before.
      const rookieLine = who.exp === 0 && rookieOwnShare(model.pos[a.pos]?.rookie, played?.games ?? 0, who.pick) < 1;
      if (!rookieLine) {
        const row = lostRow(gsis, a, who, played);
        if (row) out.push(row);
        continue;
      }
    }
    const cur: SeasonLine = played ?? { ...NO_GAMES };
    const curTeam = a.lastTeam ?? who.team;
    if (curTeam) cur.of = Math.max(cur.games, teamWeeks.get(curTeam)?.size ?? cur.games);
    const base = {
      pos: a.pos, age: who.age == null ? null : who.age + input.yearsToSeptember, secondYear: who.exp === 0, cur, prev: seasonLine(a.prev),
      pick: who.exp === 0 ? who.pick ?? null : null, reserve: who.reserve === true,
    };
    const share = shares?.get(gsis), view = views.get(gsis);
    if (roster && share && view && moves) {
      // On no team with the preseason under way (the user's S4 answer), or retired: no line.
      if (hasNoLine(view.status)) continue;
      // Work vacated on the team he's with next season (his own until a new one is known), as the fit read it.
      const vac = vacatedWork(share, view.team ?? share.team, moves);
      // Rookies arriving and his chart place are read on his next team only: with none known (a deal read as ending,
      // a "goes" with no destination, a free agent), the position's average and no place, not his old team's.
      out.push(nextSeasonRow(model, { ...base, moved: countsAsMoved(view.status), ...vac, ...chartInputs(roster.chart, who.sleeperId, view.team, a.pos) },
        { gsis, sleeperId: who.sleeperId, name: who.name, team: view.team }, { view, lastTeam: share.team, season: input.season }));
      continue;
    }
    const team = who.team ?? null;
    out.push(nextSeasonRow(model, {
      ...base,
      // A move between this season's last game and now (a trade, a signing).
      moved: !!team && !!a.lastTeam && team !== a.lastTeam, vacTgt: 0, vacCarry: 0,
    }, { gsis, sleeperId: who.sleeperId, name: who.name, team }));
  }
  // One team's quarterbacks share its season (a backup who filled in isn't projected as a second starter).
  return shareTeamQbGames(out);
}
