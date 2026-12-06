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
// ============================================================

import { computeLeagueFpts, DEFAULT_SCORING } from "../helpers/scoring";
import type { PlayerGameRow } from "../nflverse/ingest";
import { predictLinear, type LinearModel } from "./linearModel";
import {
  countsAsMoved, hasNoLine, nextSeasonTeam, rosterMoves, rosterReason, seasonShares, vacatedWork,
  type RosterClock, type RosterFacts, type RosterView, type SeasonShare,
} from "./offseason";
import { shareTeamQbGames, type NextSeasonRow } from "./outlook";
import type { PffRoleIndex } from "./pffRoles";
import { MODEL_POSITIONS, playedGame, type ModelPosition } from "./playerLayer";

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
  pos: Record<ModelPosition, {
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
  "sy_late",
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
  ];
}

export const GAMES_FEATURES = [
  "games", "ppg", "age", "age2", "second_year", "prev_games", "no_prev",
  "missed_hurt", "missed_hurt_ppg", "sy_capital_missed",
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
  return [full, ppg, a, a * a, x.secondYear ? 1 : 0, x.prev?.games ?? 0, x.prev ? 0 : 1, hurt, hurt * ppg, capital * missed];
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

export function projectNextSeason(model: NextSeasonModel, x: NextSeasonInput): NextSeasonLine {
  const m = model.pos[x.pos];
  const st: Record<string, number> = {};
  for (const stat of NEXT_COMPONENTS[x.pos]) {
    const fit = m.stats[stat];
    if (fit) st[stat] = Math.max(0, predictLinear(fit, nextSeasonFeatures(x, stat, m.mean[stat] ?? 0)));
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
  const games = Math.max(0, Math.min(SEASON_GAMES, predictLinear(m.games, gamesFeatures(forGames)), predictLinear(m.games, gamesFeatures(healthy))));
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
  const why: string[] = [
    x.cur.games === 0 ? "This season: no game played" :
    `This season: ${one(pts(x.cur.perGame))} points a game over ${x.cur.games} game${x.cur.games === 1 ? "" : "s"}` +
      (x.cur.games > LATE_GAMES ? `, ${one(pts(x.cur.late))} over his last ${LATE_GAMES}` : ""),
    x.prev ? `Last season: ${one(pts(x.prev.perGame))} a game over ${x.prev.games} games` : "No earlier season to read",
  ];
  const effect = ageEffect(model, x.pos, x.age);
  if (x.age != null) why.push(`Age ${Math.round(x.age)} next September${effect != null && Math.round(x.age) !== AGE_MID[x.pos] ? `: ×${effect.toFixed(2)} next to a ${AGE_MID[x.pos]}-year-old ${x.pos} with the same season` : ""}`);
  if (x.secondYear) {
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
  if (x.reserve) why.push("On injured reserve: the games he missed are read as an injury, not a lost job");
  why.push(`Expected games: ${one(line.games)} of ${SEASON_GAMES} (${x.cur.of != null && x.cur.of < SEASON_GAMES ? `${x.cur.games} of his team's ${x.cur.of} games so far` : "this season's games"}, how good he is, his age${x.reserve ? ", the injury" : ""}${x.secondYear && x.pick != null ? ", his draft pick" : ""})`);
  return {
    ...who, pos: x.pos, age: x.age == null ? null : Math.round(x.age * 10) / 10, games: Math.round(line.games * 10) / 10,
    st: round(line.st), base: round(x.cur.perGame), baseGames: x.cur.games, why,
    prev: x.prev ? { ppg: Math.round(pts(x.prev.perGame) * 10) / 10, games: x.prev.games } : null,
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
  const out: NextSeasonRow[] = [];
  for (const [gsis, a] of byPlayer) {
    if (!MODEL_POSITIONS.includes(a.pos)) continue;
    const who = input.who(gsis);
    if (!who) continue;
    const played = seasonLine(a.cur);
    // Too few games for a line of his own: only an early pick in his rookie season gets one, from his draft slot's.
    if ((!played || played.games < NEXT_MIN_GAMES) && !(who.exp === 0 && rookieOwnShare(model.pos[a.pos]?.rookie, played?.games ?? 0, who.pick) < 1)) continue;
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
      out.push(nextSeasonRow(model, { ...base, moved: countsAsMoved(view.status), ...vac },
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
