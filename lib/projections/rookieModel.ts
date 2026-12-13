// ============================================================
// The rookie model (stage 16 of the 2026-11-29 prediction-model plan): a
// first-year player's per-game stat line, expected games, range, hit chance
// and years 2–3, from his draft pick and the room he walks into. Pure: the
// fit (scripts/model/fit-rookies.ts), the cron and the browser (the draft
// board on draft night) build the same inputs with the functions here.
// ============================================================
//   capital     each stat per game he plays = e^(a line in ln pick, straight
//               between two knots; an undrafted rookie has his own level);
//               games of 17 = a share on the same curve. Fitted on the
//               2015–2025 classes, an older class counting half every 2
//               classes (drafted WRs averaged 44 points as rookies in the
//               2015–2018 classes and 67 since).
//   the room    rookieTeamContext: the share of the team's carries (backs),
//               targets (catchers) or pass attempts (QBs) that left since
//               last season, net of the veterans who came, and the best
//               veteran still there. In the fits where it paid on held-out
//               classes: a back's line and games, a receiver's line, a QB's
//               games. No team yet = the average room.
//   weight      a tight end's, past the first round (lighter ones catch more
//               than their pick says).
//   not in      age, the team's volume, a second rookie in the room, the 40,
//               and the room weighted by where he really lined up as a rookie
//               (a perfect read of his role): none beat the pick on the
//               2019–2025 classes. Nor did (D1 of the offseason depth chart
//               plan, 2026-12-13) the draft capital his team spent on his
//               position's other rookies (season total miss 41.5 → 44.1,
//               worst at QB), or his Week-1 depth chart place, the most a
//               chart can know (41.5 → 42.5: receivers 42.5 → 40.7, backs
//               43.4 → 46.9). Both stay test-only inputs. The user's scouting grades can't be
//               tested (no class before 2027 was charted this way), so they
//               stay out until stage 18 grades them.
// The fits' links: stats e^x, games and hit chance 1 / (1 + e^−x); the
// coefficients sit in linearModel.ts's shape (per standard deviation).
// ============================================================

import { computeLeagueFpts, DEFAULT_SCORING } from "../helpers/scoring";
import type { PlayerGameRow } from "../nflverse/ingest";
import { predictLinear, type LinearModel } from "./linearModel";
import { NEXT_COMPONENTS, SEASON_GAMES, seasonLine } from "./nextSeason";
import { DEFAULT_ALIGN, rosterMoves, vacatedWork, type Align, type SeasonShare } from "./offseason";
import type { ModelPosition } from "./playerLayer";

// ── The room a rookie walks into ─────────────────────────────

/** One team's room at one position going into a season, read from the season before and today's rosters. */
export interface RookieRoom {
  /** Net share of the team's targets that left at his spots (leavers − veteran arrivals, weighted by alignment
   *  overlap with a player of his position; offseason.ts vacatedWork). */
  vacTgt: number;
  /** The same for carries, between backs. */
  vacCarry: number;
  /** QBs: net share of the team's pass attempts that left. */
  vacPass: number;
  /** The veterans at his position on the team now: the best one's points per game last season (default scoring;
   *  0 = none), and that player's share of his team's targets (WR / TE), carries (RB) or pass attempts (QB). */
  topPpg: number;
  topShare: number;
  /** Their shares added up. */
  held: number;
  /** The team's pass attempts and carries a game last season. */
  passPg: number;
  rushPg: number;
}

export interface RookieTeamContext {
  room: (team: string, pos: ModelPosition, align?: Align) => RookieRoom;
}

/**
 * Every team's rooms going into the season after `season`: `shares` = seasonShares of `season`, `teamNext` = each of
 * those veterans' team now (null = gone / unsigned).
 */
export function rookieTeamContext(input: {
  rows: readonly PlayerGameRow[];
  season: number;
  shares: ReadonlyMap<string, SeasonShare>;
  teamNext: (p: SeasonShare) => string | null;
  modelPosition: (pos: string) => ModelPosition | null;
}): RookieTeamContext {
  const moves = rosterMoves(input.shares.values(), input.teamNext);
  // Each player's points per game and pass attempts; each team's volume.
  const byPlayer = new Map<string, PlayerGameRow[]>();
  const teamPass = new Map<string, number>(), teamRush = new Map<string, number>(), teamWeeks = new Map<string, Set<number>>();
  for (const g of input.rows) {
    if (g.season !== input.season || !g.team || !input.modelPosition(g.position)) continue;
    (byPlayer.get(g.gsis_id) ?? byPlayer.set(g.gsis_id, []).get(g.gsis_id)!).push(g);
    teamPass.set(g.team, (teamPass.get(g.team) ?? 0) + (g.stats?.pass_att ?? 0));
    teamRush.set(g.team, (teamRush.get(g.team) ?? 0) + (g.stats?.rush_att ?? 0));
    (teamWeeks.get(g.team) ?? teamWeeks.set(g.team, new Set()).get(g.team)!).add(g.week);
  }
  const ppg = new Map<string, number>(), passShare = new Map<string, number>();
  for (const [gsis, list] of byPlayer) {
    const share = input.shares.get(gsis);
    if (!share) continue;
    const line = seasonLine(list);
    if (line) ppg.set(gsis, computeLeagueFpts(line.perGame, DEFAULT_SCORING, share.pos));
    const own = list.filter((g) => g.team === share.team).reduce((s, g) => s + (g.stats?.pass_att ?? 0), 0);
    passShare.set(gsis, own / Math.max(1, teamPass.get(share.team) ?? 0));
  }
  const here = new Map<string, SeasonShare[]>();
  for (const p of input.shares.values()) {
    const to = input.teamNext(p);
    if (to) (here.get(to) ?? here.set(to, []).get(to)!).push(p);
  }
  const shareOf = (p: SeasonShare) => (p.pos === "QB" ? passShare.get(p.gsis) ?? 0 : p.pos === "RB" ? p.carryShare : p.tgtShare);
  return {
    room(team, pos, align) {
      const vac = vacatedWork({ gsis: "", pos, align: align ?? DEFAULT_ALIGN[pos] }, team, moves);
      const qbNet = (list: SeasonShare[] | undefined) => (list ?? []).filter((o) => o.pos === "QB").reduce((s, o) => s + (passShare.get(o.gsis) ?? 0), 0);
      const vets = (here.get(team) ?? []).filter((p) => p.pos === pos);
      let top: SeasonShare | null = null;
      for (const p of vets) if (!top || (ppg.get(p.gsis) ?? 0) * shareOf(p) > (ppg.get(top.gsis) ?? 0) * shareOf(top)) top = p;
      const weeks = Math.max(1, teamWeeks.get(team)?.size ?? 17);
      return {
        vacTgt: vac.vacTgt, vacCarry: vac.vacCarry, vacPass: qbNet(moves.left.get(team)) - qbNet(moves.came.get(team)),
        topPpg: top ? ppg.get(top.gsis) ?? 0 : 0, topShare: top ? shareOf(top) : 0, held: vets.reduce((s, p) => s + shareOf(p), 0),
        passPg: (teamPass.get(team) ?? 0) / weeks, rushPg: (teamRush.get(team) ?? 0) / weeks,
      };
    },
  };
}

// ── The model ────────────────────────────────────────────────


/** The pick an undrafted rookie reads as on the capital curve (just past a draft's last pick; `udfa` carries the rest). */
export const UDFA_PICK = 270;

export interface RookieInput {
  pos: ModelPosition;
  /** Overall pick; null = undrafted. */
  pick: number | null;
  /** Age on September 1 of his rookie season (null = the position's average). */
  age: number | null;
  /** Same-position rookies his team drafted ahead of him. */
  ahead: number;
  /** His team's room (null = no team yet: the average room). */
  room: RookieRoom | null;
  /** Combine (or pro day) weight in pounds and 40 time; only a TE's are read. Null / absent = not measured. */
  wt?: number | null;
  forty?: number | null;
  /** Test-only (D1 of the offseason depth chart plan, 2026-12-13; no shipped fit names them): the draft capital his
   *  team spent on his position's other rookies in his class (nextSeason.ts draftCapital, summed), and his place on
   *  his team's Week-1 depth chart (1 top, 2 backup, 3 deep; null / absent = not listed, read as a backup). */
  rivals?: number;
  chart?: 1 | 2 | 3 | null;
}

/** The features a fit may name. */
export const ROOKIE_FEATURES = ["lnp", "day2", "day3", "udfa", "age", "vac", "top", "held", "ahead", "vol", "wt", "wt_late", "forty", "no_forty", "rivals", "chart_top", "chart_deep"] as const;
/** The picks where the capital curve may change slope (it is straight in ln pick between them). A first-round QB is
 *  drafted to start and a second-round one isn't, so a QB's curve breaks after round 1; the other positions' rookie
 *  seasons hold up through round 2 and fall from there. */
export const CURVE_KNOTS: Readonly<Record<ModelPosition, readonly [number, number]>> = { QB: [32, 105], RB: [64, 140], WR: [64, 140], TE: [64, 140] };
/** The earliest pick the curve is read at: almost nobody at the position went earlier in the classes fitted (2015
 *  on: one back, one receiver, three tight ends), and a straight line in ln pick runs away above its data. A tight
 *  end's is the steepest (Brock Bowers at 13 and the 2025 first-rounders count most), so it stops at 12: the three
 *  taken earlier averaged about 150 points as rookies, under what pick 12 reads. */
export const CURVE_FLOOR: Readonly<Record<ModelPosition, number>> = { QB: 1, RB: 4, WR: 4, TE: 12 };
/** A tight end's weight is read from the pick after this one (the first round). */
export const WEIGHT_FROM_PICK = 32;
/** The 40 time a TE's is measured from. */
export const FORTY_MID = 4.7;
export type RookieFeature = (typeof ROOKIE_FEATURES)[number];

/** The share that opened up in his room: pass attempts for a QB, carries for a back, targets for a catcher. */
export const roomVacancy = (pos: ModelPosition, room: RookieRoom): number => (pos === "QB" ? room.vacPass : pos === "RB" ? room.vacCarry : room.vacTgt);

export function rookieFeature(name: string, x: RookieInput, m: Pick<RookiePositionModel, "room" | "age" | "wt">): number {
  const lnp = Math.log(Math.max(CURVE_FLOOR[x.pos], x.pick ?? UDFA_PICK));
  const room = x.room ?? m.room, meanAge = m.age;
  switch (name as RookieFeature) {
    case "lnp": return lnp;
    case "day2": return Math.max(0, lnp - Math.log(CURVE_KNOTS[x.pos][0]));
    case "day3": return Math.max(0, lnp - Math.log(CURVE_KNOTS[x.pos][1]));
    case "udfa": return x.pick == null ? 1 : 0;
    case "age": return (x.age ?? meanAge) - meanAge;
    case "vac": return roomVacancy(x.pos, room);
    case "top": return room.topPpg;
    case "held": return room.held;
    case "ahead": return Math.min(2, x.ahead);
    case "vol": return x.pos === "RB" ? room.rushPg : room.passPg;
    case "wt": return (x.wt ?? m.wt) - m.wt;
    // His weight past the first round only: a first-round tight end was drafted to catch passes whatever he weighs.
    case "wt_late": return x.pick != null && x.pick <= WEIGHT_FROM_PICK ? 0 : (x.wt ?? m.wt) - m.wt;
    case "forty": return x.forty != null ? x.forty - FORTY_MID : 0;
    case "no_forty": return x.forty == null ? 1 : 0;
    case "rivals": return x.rivals ?? 0;
    case "chart_top": return x.chart === 1 ? 1 : 0;
    case "chart_deep": return x.chart === 3 ? 1 : 0;
    default: return 0;
  }
}

export interface RookiePositionModel {
  /** Each projected stat per game he plays: e^(linear). */
  stats: Record<string, LinearModel>;
  /** Games of 17: 17 ÷ (1 + e^−linear). */
  games: LinearModel;
  /** Every other stat he can record, as a ratio to its parent (first downs per catch, sacks per attempt…). */
  extras: Record<string, number>;
  /** The average room and age in the classes fitted (a rookie with no team yet, or no birth date). */
  room: RookieRoom;
  age: number;
  /** The average measured weight (a rookie who wasn't weighed). */
  wt: number;
  /** His real points per game ÷ the projection, at the 20th / 50th / 80th percentile (rookies with 4+ games), for
   *  early picks (the first two rounds) and the rest. */
  range: { early: [number, number, number]; late: [number, number, number] };
  /** A hit: a top-`cut` season at the position by points per game (8+ games, default scoring) in his first three. */
  hit: { cut: number; fit: LinearModel };
  /** Default-scoring points per game in year 1 (given he plays), and years 2 and 3 with their games: e^(linear) and
   *  17 ÷ (1 + e^−linear), from his pick and age alone. */
  ppg: LinearModel;
  later: { ppg: LinearModel; games: LinearModel }[];
}

export interface RookieModel {
  builtAt: string;
  /** The classes fitted. */
  trainedOn: number[];
  pos: Record<ModelPosition, RookiePositionModel>;
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
const vector = (fit: LinearModel, x: RookieInput, m: RookiePositionModel) => fit.features.map((f) => rookieFeature(f, x, m));
/** A pick in the first two rounds (the range's "early"). */
export const EARLY_PICK = 64;

export interface RookieLine {
  /** Per game he plays (Sleeper keys). */
  st: Record<string, number>;
  /** Year 1's default-scoring points per game from the pick-and-age fit (the base `later`'s multipliers apply to). */
  ppg: number;
  /** Expected games of 17. */
  games: number;
  /** × his points per game: bust (20th percentile) / median / boom (80th). */
  range: [number, number, number];
  /** P(a top-`hitCut` season at his position within three years). */
  hit: number;
  hitCut: number;
  /** Years 2 and 3: × his year-1 points per game, and expected games. */
  later: { mult: number; games: number }[];
}

/** The stats that follow a projected one: stat → its parent (nextSeason.ts's rule). */
export function rookieParent(stat: string, pos: ModelPosition): string | null {
  if (stat === "fum" || stat === "fum_lost") return "touches";
  if (stat.startsWith("pass_")) return pos === "QB" ? "pass_att" : null;
  if (stat.startsWith("rec_")) return "rec";
  if (stat.startsWith("rush_")) return "rush_att";
  return null;
}
export const rookieTouches = (s: Readonly<Record<string, number>>, pos: ModelPosition): number => (s.rush_att ?? 0) + (s.rec ?? 0) + (pos === "QB" ? s.pass_att ?? 0 : 0);

export function projectRookie(model: RookieModel, x: RookieInput): RookieLine {
  const m = model.pos[x.pos];
  const st: Record<string, number> = {};
  for (const stat of NEXT_COMPONENTS[x.pos]) {
    const fit = m.stats[stat];
    if (fit) st[stat] = Math.exp(predictLinear(fit, vector(fit, x, m)));
  }
  if (st.rec != null && st.rec_tgt != null) st.rec = Math.min(st.rec, st.rec_tgt);
  if (st.pass_cmp != null && st.pass_att != null) { st.pass_cmp = Math.min(st.pass_cmp, st.pass_att); st.pass_inc = st.pass_att - st.pass_cmp; }
  for (const [stat, ratio] of Object.entries(m.extras)) {
    if (st[stat] != null) continue;
    const parent = rookieParent(stat, x.pos);
    const base = parent === "touches" ? rookieTouches(st, x.pos) : parent ? st[parent] ?? 0 : 0;
    if (base > 0 && ratio > 0) st[stat] = ratio * base;
  }
  const games = SEASON_GAMES * sigmoid(predictLinear(m.games, vector(m.games, x, m)));
  const y1 = Math.exp(predictLinear(m.ppg, vector(m.ppg, x, m)));
  return {
    st, games, ppg: y1,
    range: x.pick != null && x.pick <= EARLY_PICK ? m.range.early : m.range.late,
    hit: sigmoid(predictLinear(m.hit.fit, vector(m.hit.fit, x, m))), hitCut: m.hit.cut,
    later: m.later.map((l) => ({
      mult: y1 > 0 ? Math.exp(predictLinear(l.ppg, vector(l.ppg, x, m))) / y1 : 1,
      games: SEASON_GAMES * sigmoid(predictLinear(l.games, vector(l.games, x, m))),
    })),
  };
}
