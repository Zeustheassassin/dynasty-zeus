// ============================================================
// The team layer (stage 4 of the 2026-11-29 prediction-model plan): each
// team's expected volume and scoring in one game, the top of the chain
// team plays → pass / run → shares → per-touch efficiency → stat lines.
// ============================================================
// Targets per team-game (the offense):
//   dropbacks        passes + sacks + scrambles (nflverse qb_dropback)
//   designed_rushes  runs that weren't scrambles
//   points, pass_yd, rush_yd, pass_td, rush_td
//
// Features, all known before kickoff:
//   ratings      each team's offense and defense on RATED_STATS, a weighted
//                average of its earlier games (this season and last; weight
//                halves every `halfLife` games, last season's games × `carry`)
//                pulled toward last season's league average by `prior`
//                pseudo-games. Offense vs the opponent's defense for
//                everything; the opponent's offense and his own defense too
//                (game script: shootouts, leads, the opponent's pace).
//   situation    home / away / neutral, rest and the opponent's, short week,
//                off a bye, dome or closed roof, time zones traveled, a
//                west-coast team at a 1 pm ET kickoff, division game, a new
//                starting QB (either side)
//   context      (stage 8, teamContext.ts, the groups the model was fit
//                with) the game's weather, the starting QB's own profile as
//                a gap to the offense's rating (a backup starting), the
//                play-caller's tendencies as a gap to it (a new staff), how
//                new the caller and head coach are
//   Vegas        (the "+ Vegas" variant only) the implied team total, margin
//                and game total from nflverse's line (spread_line > 0 = home
//                favored). The user's call (11/29): Vegas only if it truly
//                makes the model better; both variants are graded and the
//                user decides at checkpoint 1.
// Each target is its own ridge regression (linearModel.ts); the weights
// (halfLife, carry, prior, λ) are fitted per target on held-out seasons by
// scripts/model/fit-team-layer.ts, which also writes the shipped model.
// Pure: rows in (nfl_team_games / nfl_games shapes, the same offline and in
// Supabase), numbers out.
// ============================================================

import type { GameRow, TeamGameRow } from "../nflverse/ingest";
import { gameStadiumId, playedIndoors } from "../weather/nflStadiums";
import { predictLinear, type LinearModel } from "./linearModel";
import {
  CONTEXT_FEATURES, contextFeatureNames, contextFeatures, type ContextGroup, type ContextParams, type GapRatings, type TeamGameContext,
} from "./teamContext";

// ── What a team is rated on ──────────────────────────────────

interface RatedStat {
  key: string;
  num: (r: TeamGameRow) => number;
  /** 1 for a per-game stat. */
  den: (r: TeamGameRow) => number;
}

const bx = (r: TeamGameRow, k: string) => r.box?.[k] ?? 0;
const pb = (r: TeamGameRow, k: string) => r.pbp?.[k] ?? 0;
const perGame = (key: string, num: (r: TeamGameRow) => number): RatedStat => ({ key, num, den: () => 1 });
const rate = (key: string, num: (r: TeamGameRow) => number, den: (r: TeamGameRow) => number): RatedStat => ({ key, num, den });

export const RATED_STATS: readonly RatedStat[] = [
  perGame("plays", (r) => pb(r, "plays")),
  perGame("dropbacks", (r) => pb(r, "dropbacks")),
  perGame("designed_rushes", (r) => pb(r, "designed_rushes")),
  perGame("drives", (r) => pb(r, "drives")),
  perGame("points", (r) => r.points_for ?? 0),
  perGame("pass_yd", (r) => bx(r, "passing_yards")),
  perGame("rush_yd", (r) => bx(r, "rushing_yards")),
  perGame("pass_td", (r) => bx(r, "passing_tds")),
  perGame("rush_td", (r) => bx(r, "rushing_tds")),
  rate("neutral_proe", (r) => pb(r, "neutral_pass") - pb(r, "neutral_xpass_sum"), (r) => pb(r, "neutral_xpass_n")),
  rate("neutral_sec_snap", (r) => pb(r, "neutral_gap_s"), (r) => pb(r, "neutral_gaps")),
  rate("epa_dropback", (r) => pb(r, "epa_pass"), (r) => pb(r, "pass_plays")),
  rate("epa_rush", (r) => pb(r, "epa_rush"), (r) => pb(r, "designed_rushes")),
  rate("success_pass", (r) => pb(r, "success_pass"), (r) => pb(r, "pass_plays")),
  rate("success_rush", (r) => pb(r, "success_rush"), (r) => pb(r, "designed_rushes")),
  rate("sack_rate", (r) => bx(r, "sacks_suffered"), (r) => pb(r, "dropbacks")),
  rate("int_rate", (r) => bx(r, "passing_interceptions"), (r) => pb(r, "dropbacks")),
  rate("points_drive", (r) => r.points_for ?? 0, (r) => pb(r, "drives")),
  rate("td_drive", (r) => pb(r, "td_drives"), (r) => pb(r, "drives")),
  rate("rz_drive", (r) => pb(r, "rz_drives"), (r) => pb(r, "drives")),
];
const STAT_INDEX = new Map(RATED_STATS.map((s, i) => [s.key, i]));

/** The opponent's offense and his own defense: the few that carry game script and pace. */
const SCRIPT_STATS = ["points", "epa_dropback", "epa_rush", "plays", "neutral_sec_snap"] as const;

// ── Targets ──────────────────────────────────────────────────

export interface TeamTarget {
  key: string;
  label: string;
  get: (r: TeamGameRow) => number;
  /** "+ Vegas" starts from this and fits only the correction (the ridge pulls toward Vegas as is,
   *  not toward the league average): points start from the implied team total. */
  vegasOffset?: (v: { margin: number; teamTotal: number; total: number }) => number;
}

export const TEAM_TARGETS: readonly TeamTarget[] = [
  { key: "dropbacks", label: "Dropbacks", get: (r) => pb(r, "dropbacks") },
  { key: "designed_rushes", label: "Designed runs", get: (r) => pb(r, "designed_rushes") },
  { key: "points", label: "Points", get: (r) => r.points_for ?? 0, vegasOffset: (v) => v.teamTotal },
  { key: "pass_yd", label: "Passing yards", get: (r) => bx(r, "passing_yards") },
  { key: "rush_yd", label: "Rushing yards", get: (r) => bx(r, "rushing_yards") },
  { key: "pass_td", label: "Passing TDs", get: (r) => bx(r, "passing_tds") },
  { key: "rush_td", label: "Rushing TDs", get: (r) => bx(r, "rushing_tds") },
];

// ── Time zones (hours from Eastern, Sleeper team codes) ──────

/** Arizona keeps standard time, so it sits between Mountain and Pacific over a season. */
export const TEAM_TZ: Readonly<Record<string, number>> = {
  ATL: 0, BAL: 0, BUF: 0, CAR: 0, CIN: 0, CLE: 0, DET: 0, IND: 0, JAX: 0, MIA: 0, NE: 0, NYG: 0, NYJ: 0, PHI: 0, PIT: 0, TB: 0, WAS: 0,
  CHI: -1, DAL: -1, GB: -1, HOU: -1, KC: -1, MIN: -1, NO: -1, TEN: -1,
  DEN: -2, ARI: -2.5,
  LV: -3, LAC: -3, LAR: -3, SF: -3, SEA: -3,
};

const ET_HOUR = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" });
export const easternHour = (iso: string | null): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? Number(ET_HOUR.format(new Date(t))) % 24 : null;
};

// ── One team-game, ready to rate ─────────────────────────────

export interface TeamGame {
  gameId: string;
  season: number;
  week: number;
  team: string;
  opponent: string;
  /** 1 home, −1 away, 0 neutral site. */
  home: number;
  /** nflverse's listed home side (the side its spread_line is written for, neutral sites too). */
  listedHome: boolean;
  rest: number | null;
  oppRest: number | null;
  indoor: boolean;
  divGame: boolean;
  kickoffHourEt: number | null;
  /** This game's starting QB (nflverse), when known. */
  qb: string | null;
  oppQb: string | null;
  /** nflverse's line: > 0 = home favored. */
  spreadLine: number | null;
  totalLine: number | null;
  /** This team's head coach (nflverse), the stadium (venue fixes applied) and nflverse's roof, the kickoff. */
  headCoach: string | null;
  stadiumId: string | null;
  roof: string | null;
  kickoffAt: string | null;
  /** The offense's own row (the outcomes), null for a game not played yet. */
  row: TeamGameRow | null;
  /** The opponent's row (what this team's defense allowed). */
  oppRow: TeamGameRow | null;
}

/** Both teams' sides of every regular-season game, from the schedule (games not played yet included). */
export function teamGames(games: readonly GameRow[], rows: readonly TeamGameRow[]): TeamGame[] {
  const byKey = new Map(rows.map((r) => [`${r.game_id}|${r.team}`, r]));
  const out: TeamGame[] = [];
  for (const g of games) {
    const indoor = playedIndoors(gameStadiumId(g), g.roof);
    const hour = easternHour(g.kickoff_at);
    for (const side of ["home", "away"] as const) {
      const team = side === "home" ? g.home_team : g.away_team;
      const opponent = side === "home" ? g.away_team : g.home_team;
      out.push({
        gameId: g.game_id, season: g.season, week: g.week, team, opponent,
        home: g.neutral_site ? 0 : side === "home" ? 1 : -1,
        listedHome: side === "home",
        rest: side === "home" ? g.home_rest : g.away_rest,
        oppRest: side === "home" ? g.away_rest : g.home_rest,
        indoor, divGame: !!g.div_game, kickoffHourEt: hour,
        qb: side === "home" ? g.home_qb_gsis : g.away_qb_gsis,
        oppQb: side === "home" ? g.away_qb_gsis : g.home_qb_gsis,
        spreadLine: g.spread_line, totalLine: g.total_line,
        headCoach: side === "home" ? g.home_coach : g.away_coach, stadiumId: gameStadiumId(g), roof: g.roof, kickoffAt: g.kickoff_at,
        row: byKey.get(`${g.game_id}|${team}`) ?? null,
        oppRow: byKey.get(`${g.game_id}|${opponent}`) ?? null,
      });
    }
  }
  return out.sort((a, b) => a.season - b.season || a.week - b.week || a.gameId.localeCompare(b.gameId) || a.team.localeCompare(b.team));
}

// ── Ratings ──────────────────────────────────────────────────

export interface RatingParams {
  /** Games until an earlier game's weight halves. */
  halfLife: number;
  /** Extra weight on last season's games (1 = same as this season's). */
  carry: number;
  /** Pseudo-games of last season's league average mixed in. */
  prior: number;
}

interface LeagueMean { mean: number[]; den: number[] }

/** Each season's league average per rated stat (Σ num ÷ Σ den) and average denominator per game. */
export function leagueMeans(rows: readonly TeamGameRow[]): Map<number, LeagueMean> {
  const acc = new Map<number, { num: number[]; den: number[]; n: number }>();
  for (const r of rows) {
    let a = acc.get(r.season);
    if (!a) acc.set(r.season, (a = { num: RATED_STATS.map(() => 0), den: RATED_STATS.map(() => 0), n: 0 }));
    RATED_STATS.forEach((s, i) => { a.num[i] += s.num(r); a.den[i] += s.den(r); });
    a.n++;
  }
  const out = new Map<number, LeagueMean>();
  for (const [season, a] of acc) out.set(season, { mean: a.num.map((v, i) => (a.den[i] > 0 ? v / a.den[i] : 0)), den: a.den.map((d) => d / a.n) });
  return out;
}

export interface TeamRatings {
  off: number[];
  def: number[];
  /** The starting QB of his previous game (null = none). */
  lastQb: string | null;
  /** Weighted games behind the rating (this season and last). */
  games: number;
}

/**
 * Every team's ratings before each of its games: `${gameId}|${team}` → ratings from his
 * earlier games only (this season and last).
 */
export function ratingsBeforeGames(tgs: readonly TeamGame[], means: Map<number, LeagueMean>, p: RatingParams): Map<string, TeamRatings> {
  const byTeam = new Map<string, TeamGame[]>();
  for (const g of tgs) {
    const list = byTeam.get(g.team);
    if (list) list.push(g);
    else byTeam.set(g.team, [g]);
  }
  const K = RATED_STATS.length;
  const out = new Map<string, TeamRatings>();
  for (const list of byTeam.values()) {
    list.sort((a, b) => a.season - b.season || a.week - b.week);
    for (let i = 0; i < list.length; i++) {
      const g = list[i];
      const m = means.get(g.season - 1) ?? means.get(g.season) ?? { mean: new Array<number>(K).fill(0), den: new Array<number>(K).fill(1) };
      const offNum = m.mean.map((mu, k) => p.prior * mu * m.den[k]);
      const offDen = m.den.map((d) => p.prior * d);
      const defNum = [...offNum];
      const defDen = [...offDen];
      let games = 0;
      let lastQb: string | null = null;
      let ago = 0;
      for (let j = i - 1; j >= 0; j--) {
        const e = list[j];
        if (e.season < g.season - 1) break;
        if (!e.row || !e.oppRow) continue;
        if (ago === 0) lastQb = e.qb;
        const w = Math.pow(0.5, ago / p.halfLife) * (e.season < g.season ? p.carry : 1);
        ago++;
        games += w;
        for (let k = 0; k < K; k++) {
          const s = RATED_STATS[k];
          offNum[k] += w * s.num(e.row);
          offDen[k] += w * s.den(e.row);
          defNum[k] += w * s.num(e.oppRow);
          defDen[k] += w * s.den(e.oppRow);
        }
      }
      out.set(`${g.gameId}|${g.team}`, {
        off: offNum.map((v, k) => (offDen[k] > 0 ? v / offDen[k] : m.mean[k])),
        def: defNum.map((v, k) => (defDen[k] > 0 ? v / defDen[k] : m.mean[k])),
        lastQb, games,
      });
    }
  }
  return out;
}

// ── Features ─────────────────────────────────────────────────

const SITUATION = ["home", "rest", "opp_rest", "short_week", "off_bye", "opp_off_bye", "indoor", "tz_shift", "west_early", "div_game", "new_qb", "opp_new_qb"] as const;
const VEGAS = ["vegas_team_total", "vegas_margin", "vegas_total"] as const;

export type TeamVariant = "alone" | "vegas";

export const teamFeatureNames = (variant: TeamVariant, groups: readonly ContextGroup[] = []): string[] => [
  ...RATED_STATS.map((s) => `off_${s.key}`),
  ...RATED_STATS.map((s) => `opp_def_${s.key}`),
  ...SCRIPT_STATS.map((k) => `own_def_${k}`),
  ...SCRIPT_STATS.map((k) => `opp_off_${k}`),
  ...SITUATION,
  ...contextFeatureNames(groups),
  ...(variant === "vegas" ? VEGAS : []),
];

/** The context a feature vector reads (stage 8): each team-game's (teamContexts), the groups, the QB prior. */
export interface TeamContextInput {
  byGame: ReadonlyMap<string, TeamGameContext>;
  groups: readonly ContextGroup[];
  qbPrior: ContextParams["qbPrior"];
}

const gapRatings = (off: readonly number[]): GapRatings => ({
  epa_dropback: off[STAT_INDEX.get("epa_dropback")!], sack_rate: off[STAT_INDEX.get("sack_rate")!], int_rate: off[STAT_INDEX.get("int_rate")!],
  neutral_proe: off[STAT_INDEX.get("neutral_proe")!], neutral_sec_snap: off[STAT_INDEX.get("neutral_sec_snap")!],
});

const clampRest = (d: number | null) => (d == null ? 7 : Math.max(3, Math.min(14, d)));

/** The Vegas view of one team's game: margin (> 0 = favored), implied team total, game total. Null without a line. */
export function vegasView(g: Pick<TeamGame, "listedHome" | "spreadLine" | "totalLine">): { margin: number; teamTotal: number; total: number } | null {
  if (g.spreadLine == null || g.totalLine == null) return null;
  const margin = g.listedHome ? g.spreadLine : -g.spreadLine;
  return { margin, teamTotal: g.totalLine / 2 + margin / 2, total: g.totalLine };
}

/** One team-game's feature vector (order = teamFeatureNames with the context's groups). Null without both teams'
 *  ratings (or, for "+ Vegas", without a line). */
export function teamFeatures(
  g: TeamGame, ratings: Map<string, TeamRatings>, variant: TeamVariant, context: TeamContextInput | null = null, neutralOpponent: TeamRatings | null = null
): number[] | null {
  const own = ratings.get(`${g.gameId}|${g.team}`);
  // `neutralOpponent` (stage 14, schedule strength): the opponent's ratings replaced by a league-average team's.
  const opp = neutralOpponent ?? ratings.get(`${g.gameId}|${g.opponent}`);
  if (!own || !opp) return null;
  const tz = TEAM_TZ[g.team] ?? 0;
  const venueTz = g.home === -1 ? (TEAM_TZ[g.opponent] ?? 0) : tz;
  const tzShift = g.home === 0 ? 0 : Math.abs(tz - venueTz);
  const westEarly = tz <= -2 && venueTz >= -1 && g.kickoffHourEt != null && g.kickoffHourEt < 14 ? 1 : 0;
  const situation = [
    g.home, clampRest(g.rest), clampRest(g.oppRest),
    (g.rest ?? 7) <= 5 ? 1 : 0, (g.rest ?? 7) >= 12 && g.week > 1 ? 1 : 0, (g.oppRest ?? 7) >= 12 && g.week > 1 ? 1 : 0,
    g.indoor ? 1 : 0, tzShift, westEarly, g.divGame ? 1 : 0,
    g.qb && own.lastQb && g.qb !== own.lastQb ? 1 : 0,
    g.oppQb && opp.lastQb && g.oppQb !== opp.lastQb ? 1 : 0,
  ];
  const x = [
    ...own.off, ...opp.def,
    ...SCRIPT_STATS.map((k) => own.def[STAT_INDEX.get(k)!]),
    ...SCRIPT_STATS.map((k) => opp.off[STAT_INDEX.get(k)!]),
    ...situation,
  ];
  if (context && context.groups.length) {
    x.push(...contextFeatures(
      context.groups, context.byGame.get(`${g.gameId}|${g.team}`), context.byGame.get(`${g.gameId}|${g.opponent}`),
      gapRatings(own.off), gapRatings(opp.off), context.qbPrior,
    ));
  }
  if (variant === "vegas") {
    const v = vegasView(g);
    if (!v) return null;
    x.push(v.teamTotal, v.margin, v.total);
  }
  return x;
}

// ── The naive benchmark: his last 4 games ────────────────────

export function lastGamesTeamMean(tgs: readonly TeamGame[], target: TeamTarget, n = 4): Map<string, number | null> {
  const byTeam = new Map<string, TeamGame[]>();
  for (const g of tgs) {
    const list = byTeam.get(g.team);
    if (list) list.push(g);
    else byTeam.set(g.team, [g]);
  }
  const out = new Map<string, number | null>();
  for (const list of byTeam.values()) {
    list.sort((a, b) => a.season - b.season || a.week - b.week);
    const played: number[] = [];
    for (const g of list) {
      const last = played.slice(-n);
      out.set(`${g.gameId}|${g.team}`, last.length ? last.reduce((s, v) => s + v, 0) / last.length : null);
      if (g.row) played.push(target.get(g.row));
    }
  }
  return out;
}

// ── The shipped model ────────────────────────────────────────

export interface TeamTargetModel {
  /** The rating weights each variant was fitted with. */
  params: Record<TeamVariant, RatingParams>;
  models: Record<TeamVariant, LinearModel>;
  /** "+ Vegas" fits the correction to the target's Vegas start (TeamTarget.vegasOffset). */
  vegasOffset: boolean;
}

export interface TeamLayerModel {
  builtAt: string;
  trainedOn: number[];
  targets: Record<string, TeamTargetModel>;
  /** Stage 8: the context the model was fit with (absent = none: the stage-4 model). */
  context?: ContextParams;
}

export interface TeamProjection {
  gameId: string;
  team: string;
  opponent: string;
  /** Target key → expected value (never below 0). */
  values: Record<string, number>;
  variant: TeamVariant;
  /** Stage 8: what each context group adds to each target (the projection minus the same one with the group
   *  neutral: a calm day, the QB and caller matching the offense's own numbers). Only with a context model. */
  effects?: Partial<Record<ContextGroup, Record<string, number>>>;
}

/** A group's features at neutral: calm outdoor weather (indoor stays as is), no QB / caller gap, nothing new. */
function neutralize(x: number[], names: readonly string[], group: ContextGroup, qbPrior: ContextParams["qbPrior"]): number[] {
  const out = [...x];
  for (const f of CONTEXT_FEATURES[group]) {
    const j = names.indexOf(f);
    if (j < 0) continue;
    if (group === "weather") out[j] = f === "wx_wind" && x[j] > 0 ? 6 : 0;
    else if (f === "qb_ay_att") out[j] = qbPrior.ay;
    else if (f === "qb_scr_rate") out[j] = qbPrior.scr;
    else if (f === "qb_exp") continue;
    else out[j] = 0;
  }
  return out;
}

/**
 * Projects every team-game in `toProject` with the shipped model: ratings from `history`
 * (every earlier game this season and last), the "+ Vegas" variant when asked for and the
 * game has a line, else the model alone. `contexts`: every team-game's context (teamContexts),
 * read when the model was fit with one (a missing game's reads as no weather / an unknown QB
 * and caller).
 */
export function projectTeamGames(
  model: TeamLayerModel,
  games: readonly GameRow[],
  rows: readonly TeamGameRow[],
  toProject: (g: TeamGame) => boolean,
  useVegas: boolean,
  contexts: ReadonlyMap<string, TeamGameContext> | null = null,
  opts: { neutralOpponent?: boolean } = {}
): TeamProjection[] {
  const tgs = teamGames(games, rows);
  const means = leagueMeans(rows);
  const cache = new Map<string, Map<string, TeamRatings>>();
  const ratingsFor = (p: RatingParams) => {
    const key = `${p.halfLife}|${p.carry}|${p.prior}`;
    let r = cache.get(key);
    if (!r) cache.set(key, (r = ratingsBeforeGames(tgs, means, p)));
    return r;
  };
  const context: TeamContextInput | null = model.context?.groups.length
    ? { byGame: contexts ?? new Map(), groups: model.context.groups, qbPrior: model.context.qbPrior }
    : null;
  const out: TeamProjection[] = [];
  const K = RATED_STATS.length;
  for (const g of tgs.filter(toProject)) {
    const mean = opts.neutralOpponent ? (means.get(g.season - 1) ?? means.get(g.season))?.mean ?? new Array<number>(K).fill(0) : null;
    const neutral: TeamRatings | null = mean ? { off: mean, def: mean, lastQb: null, games: 0 } : null;
    const values: Record<string, number> = {};
    const effects: NonNullable<TeamProjection["effects"]> = {};
    let variant: TeamVariant = "alone";
    for (const [key, t] of Object.entries(model.targets)) {
      const xv = useVegas && !neutral ? teamFeatures(g, ratingsFor(t.params.vegas), "vegas", context) : null;
      const x = xv ?? teamFeatures(g, ratingsFor(t.params.alone), "alone", context, neutral);
      if (!x) continue;
      if (xv) variant = "vegas";
      const start = xv && t.vegasOffset ? (TEAM_TARGETS.find((tt) => tt.key === key)?.vegasOffset?.(vegasView(g)!) ?? 0) : 0;
      const m = xv ? t.models.vegas : t.models.alone;
      const y = predictLinear(m, x);
      values[key] = Math.max(0, start + y);
      if (context) {
        for (const group of context.groups) {
          const e = (effects[group] ??= {});
          e[key] = y - predictLinear(m, neutralize(x, m.features, group, context.qbPrior));
        }
      }
    }
    out.push({ gameId: g.gameId, team: g.team, opponent: g.opponent, values, variant, ...(context ? { effects } : {}) });
  }
  return out;
}
