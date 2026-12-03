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
// Games: a ridge on this season's games, his points per game (better players
// keep their jobs), and age; it carries injuries and lost jobs both. The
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
/** Under this many games this season he gets no next-season line. */
export const NEXT_MIN_GAMES = 4;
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
}

export interface NextSeasonModel {
  builtAt: string;
  trainedOn: number[];
  pos: Record<ModelPosition, {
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

export const NEXT_FEATURES = [
  "cur", "late", "prev", "no_prev", "no_prev_cur", "games", "age", "age2", "cur_age", "cur_age2", "second_year", "second_year_cur", "moved", "moved_cur", "vacated",
] as const;

/** One stat's feature vector (NEXT_FEATURES order). `mean`: the position's average for it. */
export function nextSeasonFeatures(x: NextSeasonInput, stat: string, mean: number): number[] {
  const raw = x.cur.perGame[stat] ?? 0;
  const cur = (x.cur.games * raw + SHRINK_GAMES * mean) / (x.cur.games + SHRINK_GAMES);
  const late = x.cur.late[stat] ?? 0;
  const prev = x.prev ? x.prev.perGame[stat] ?? 0 : cur;
  const a = (x.age ?? AGE_MID[x.pos]) - AGE_MID[x.pos];
  const vac = isRush(stat) || stat.startsWith("pass_") ? x.vacCarry * TEAM_CARRIES : x.vacTgt * TEAM_TARGETS;
  return [
    cur, late, prev, x.prev ? 0 : 1, x.prev ? 0 : cur, fullSeasonGames(x.cur), a, a * a, cur * a, cur * a * a,
    x.secondYear ? 1 : 0, x.secondYear ? cur : 0, x.moved ? 1 : 0, x.moved ? cur : 0, stat.startsWith("pass_") ? 0 : vac,
  ];
}

export const GAMES_FEATURES = ["games", "ppg", "age", "age2", "second_year", "prev_games", "no_prev"] as const;

export function gamesFeatures(x: NextSeasonInput): number[] {
  const a = (x.age ?? AGE_MID[x.pos]) - AGE_MID[x.pos];
  return [fullSeasonGames(x.cur), computeLeagueFpts(x.cur.perGame, DEFAULT_SCORING, x.pos), a, a * a, x.secondYear ? 1 : 0, x.prev?.games ?? 0, x.prev ? 0 : 1];
}

/** The stats that follow a projected one at this season's ratio: stat → its parent. */
function parentOf(stat: string, pos: ModelPosition): string | null {
  if (stat.startsWith("pass_")) return pos === "QB" ? "pass_att" : null;
  if (stat.startsWith("rec_")) return "rec";
  if (stat.startsWith("rush_")) return "rush_att";
  return null;
}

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
  const games = Math.max(0, Math.min(SEASON_GAMES, predictLinear(m.games, gamesFeatures(x))));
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
  const why: string[] = [
    `This season: ${one(pts(x.cur.perGame))} points a game over ${x.cur.games} game${x.cur.games === 1 ? "" : "s"}` +
      (x.cur.games > LATE_GAMES ? `, ${one(pts(x.cur.late))} over his last ${LATE_GAMES}` : ""),
    x.prev ? `Last season: ${one(pts(x.prev.perGame))} a game over ${x.prev.games} games` : "No earlier season to read",
  ];
  const effect = ageEffect(model, x.pos, x.age);
  if (x.age != null) why.push(`Age ${Math.round(x.age)} next September${effect != null && Math.round(x.age) !== AGE_MID[x.pos] ? `: ×${effect.toFixed(2)} next to a ${AGE_MID[x.pos]}-year-old ${x.pos} with the same season` : ""}`);
  if (x.secondYear) why.push("Coming off his rookie season");
  const rosterLine = roster ? rosterReason(roster.view, roster.lastTeam, roster.season) : null;
  if (rosterLine) why.push(rosterLine);
  else if (x.moved) why.push("Changed teams");
  if (Math.abs(x.vacTgt) >= 0.03) why.push(`${x.vacTgt > 0 ? "Targets opened up" : "Targets added"} on his team at his spots: ${(100 * Math.abs(x.vacTgt)).toFixed(0)}% of the team's`);
  if (Math.abs(x.vacCarry) >= 0.05) why.push(`${x.vacCarry > 0 ? "Carries opened up" : "Carries added"} on his team: ${(100 * Math.abs(x.vacCarry)).toFixed(0)}% of the team's`);
  why.push(`Expected games: ${one(line.games)} of ${SEASON_GAMES} (${x.cur.of != null && x.cur.of < SEASON_GAMES ? `${x.cur.games} of his team's ${x.cur.of} games so far` : "this season's games"}, how good he is, his age)`);
  return {
    ...who, pos: x.pos, age: x.age == null ? null : Math.round(x.age * 10) / 10, games: Math.round(line.games * 10) / 10,
    st: round(line.st), base: round(x.cur.perGame), baseGames: x.cur.games, why,
    prev: x.prev ? { ppg: Math.round(pts(x.prev.perGame) * 10) / 10, games: x.prev.games } : null,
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
  /** gsis → Sleeper id, name, current team, age now (years), seasons of experience (0 = a rookie this season). */
  who: (gsis: string) => { sleeperId: string | null; name: string | null; team: string | null; age: number | null; exp: number | null } | null;
  modelPosition: (pos: string) => ModelPosition | null;
  /** Fraction of a year from today to next September 1. */
  yearsToSeptember: number;
  roster?: NextSeasonRoster;
}): NextSeasonRow[] {
  const byPlayer = new Map<string, { pos: ModelPosition; cur: PlayerGameRow[]; prev: PlayerGameRow[]; lastTeam: string | null; prevTeam: string | null }>();
  for (const g of input.rows) {
    const pos = input.modelPosition(g.position);
    if (!pos || (g.season !== input.season && g.season !== input.season - 1)) continue;
    const a = byPlayer.get(g.gsis_id) ?? byPlayer.set(g.gsis_id, { pos, cur: [], prev: [], lastTeam: null, prevTeam: null }).get(g.gsis_id)!;
    (g.season === input.season ? a.cur : a.prev).push(g);
    if (g.season === input.season) { a.pos = pos; a.lastTeam = g.team ?? a.lastTeam; } else a.prevTeam = g.team ?? a.prevTeam;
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
    const cur = seasonLine(a.cur);
    if (cur && a.lastTeam) cur.of = Math.max(cur.games, teamWeeks.get(a.lastTeam)?.size ?? cur.games);
    if (!cur || cur.games < NEXT_MIN_GAMES || !MODEL_POSITIONS.includes(a.pos)) continue;
    const who = input.who(gsis);
    if (!who) continue;
    const base = { pos: a.pos, age: who.age == null ? null : who.age + input.yearsToSeptember, secondYear: who.exp === 0, cur, prev: seasonLine(a.prev) };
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
