// ============================================================
// The longer views of the projection model (stage 14 of the 2026-11-29
// prediction-model plan): rest of season and next season. Pure and
// client-safe: the saved rows' shapes (restOfSeason.ts and nextSeason.ts
// build them in the cron), each league's numbers from them, and the finish
// odds, simulated in the browser per scoring.
// ============================================================
//   RosRow        one player: a stat line for every game still ahead (given
//                 he plays), his chance to play each one, how the opponent
//                 moves the line (the matchup), and his season so far
//   rosSummary    one league's view: expected games, points per game played,
//                 the total still to come, the fantasy-playoff weeks (15–17),
//                 schedule strength, and the season total with what he has
//                 already scored
//   simulateFinish  the finish odds: every season simulated (who plays each
//                 week: his chances, a missed week making the next one more
//                 likely missed; how good he turns out to be: one draw per
//                 player for the rest of the season; each game's noise), the
//                 players ranked at their position in each one
// The simulation's spreads (seasonSim.json) are fitted in the rest-of-season
// backtest (scripts/model/ros-backtest.ts) on 2022–2025.
// ============================================================

import { computeLeagueFpts, DEFAULT_SCORING } from "../helpers/scoring";
import { makeRng } from "./gameSim";
import type { RosterStatus } from "./offseason";
import type { ModelPosition } from "./playerLayer";

// ── Saved rows ───────────────────────────────────────────────

/** One game still ahead. */
export interface OutlookWeek {
  w: number;
  opp: string | null;
  /** P(he plays it), from what's known now. */
  p: number;
  /** His stat line given he plays (Sleeper keys). */
  st: Record<string, number>;
  /** The matchup: his line (the model alone) ÷ the same line against a league-average opponent. Null when the line
   *  is too small to compare, and for the week whose games are next (the weekly save's own line). */
  mu?: number | null;
}

/** His season so far (nflverse's lines, the weeks loaded when the save was made). */
export interface OutlookPlayed {
  g: number;
  st: Record<string, number>;
}

export interface RosRow {
  gsis: string;
  sleeperId: string | null;
  name: string | null;
  pos: ModelPosition;
  team: string | null;
  weeks: OutlookWeek[];
  played: OutlookPlayed | null;
}

/** The fantasy playoffs in most leagues (Sleeper's default). */
export const PLAYOFF_WEEKS: readonly number[] = [15, 16, 17];

/** Stat values to 2 decimals, the tiny ones dropped (a season of weeks is saved per player). */
export function compactLine(stats: Readonly<Record<string, number>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(stats)) {
    if (!Number.isFinite(v) || k.startsWith("bonus_")) continue;
    const r = Math.round(v * 100) / 100;
    if (r !== 0) out[k] = r;
  }
  return out;
}

// ── One league's view ────────────────────────────────────────

export interface RosSummary {
  /** Expected games still to play (Σ chance). */
  games: number;
  /** Expected points still to come (Σ chance × line). */
  total: number;
  /** Points per game he plays (total ÷ games; 0 with no game ahead). */
  ppg: number;
  /** The same over the fantasy-playoff weeks. */
  playoffGames: number;
  playoffTotal: number;
  /** Schedule strength: expected points ÷ the same against league-average opponents (1.05 = 5% easier than average).
   *  Null when no week ahead has a matchup. */
  sos: number | null;
  playoffSos: number | null;
  /** Scored so far, and the games behind it. */
  banked: number;
  bankedGames: number;
  /** banked + total. */
  season: number;
}

export function rosSummary(row: RosRow, scoring: Record<string, number>, playoffWeeks: readonly number[] = PLAYOFF_WEEKS): RosSummary {
  let games = 0, total = 0, pg = 0, pt = 0, num = 0, den = 0, pnum = 0, pden = 0;
  for (const wk of row.weeks) {
    const pts = computeLeagueFpts(wk.st, scoring, row.pos);
    const inPlayoffs = playoffWeeks.includes(wk.w);
    games += wk.p;
    total += wk.p * pts;
    if (inPlayoffs) { pg += wk.p; pt += wk.p * pts; }
    if (wk.mu != null && wk.mu > 0) {
      num += wk.p * pts;
      den += (wk.p * pts) / wk.mu;
      if (inPlayoffs) { pnum += wk.p * pts; pden += (wk.p * pts) / wk.mu; }
    }
  }
  const banked = row.played ? computeLeagueFpts(row.played.st, scoring, row.pos) : 0;
  return {
    games, total, ppg: games > 0 ? total / games : 0, playoffGames: pg, playoffTotal: pt,
    sos: den > 0 ? num / den : null, playoffSos: pden > 0 ? pnum / pden : null,
    banked, bankedGames: row.played?.g ?? 0, season: banked + total,
  };
}

// ── The finish odds ──────────────────────────────────────────

export interface SeasonSimModel {
  builtAt: string;
  trainedOn: number[];
  /** Per position. talentSd: the spread (log scale) of how his points per game the rest of the way turn out next to
   *  the projection, one draw per player-season. weekSd: one game's spread around that = a + b × his line. */
  pos: Record<ModelPosition, { talentSd: number; weekSd: [number, number] }>;
  /** How much a missed week carries into the next (0 = each week on its own, 1 = out once, out for good). */
  phi: number;
  /** × a later week's line by position and weeks ahead (AHEAD_BUCKETS; absent = 1): real ÷ projected points of the
   *  players who played, measured in the same backtest. */
  scale?: Record<ModelPosition, number[]>;
  /** A starting QB's chance of losing the job each week ahead, by his line this week (default scoring): hazard[i] under
   *  edges[i], the last one at or past every edge. The injury curves alone had QBs playing 83% of games 5–8 weeks
   *  out against a real 75% (benchings), 80% against 64% for the weakest starters. Absent = none. */
  qbJob?: { edges: number[]; hazard: number[] };
}

/** Weeks ahead (1 = the week after the one that's next) → the scale's bucket: 1, 2–4, 5–8, 9+. */
export const AHEAD_BUCKETS: readonly string[] = ["1", "2–4", "5–8", "9+"];
export const aheadBucket = (weeksAhead: number): number => (weeksAhead <= 1 ? 0 : weeksAhead <= 4 ? 1 : weeksAhead <= 8 ? 2 : 3);
export const aheadScaleOf = (scale: SeasonSimModel["scale"] | null | undefined, pos: ModelPosition, weeksAhead: number): number =>
  (weeksAhead >= 1 ? scale?.[pos]?.[aheadBucket(weeksAhead)] : null) ?? 1;

/**
 * × a QB's chance to play a later week: (1 − his weekly chance of losing the job)^weeks ahead, the chance read from
 * his line this week (the weaker the starter, the likelier a benching). 1 without the fit, and for the week that's next.
 */
export function qbJobFactor(job: SeasonSimModel["qbJob"] | null | undefined, line: number, weeksAhead: number): number {
  if (!job || weeksAhead < 1) return 1;
  let tier = job.edges.findIndex((edge) => line < edge);
  if (tier < 0) tier = job.edges.length;
  return Math.pow(1 - Math.min(1, Math.max(0, job.hazard[tier] ?? 0)), weeksAhead);
}

/** Top-N finishes the odds are counted for. */
export const FINISH_CUTS: readonly number[] = [5, 12, 24, 36];
/** How many at a position are simulated: nobody past these makes the top 36. */
export const FINISH_POOL: Readonly<Record<ModelPosition, number>> = { QB: 48, RB: 100, WR: 130, TE: 56 };
export const FINISH_SIMS = 2000;

export interface FinishOdds {
  /** His rank at his position by expected points. */
  rank: number;
  /** The simulated totals' median and 20th / 80th percentiles. */
  median: number;
  p20: number;
  p80: number;
  /** His median finish. */
  medianRank: number;
  /** P(top N) for each of FINISH_CUTS. */
  top: number[];
}

/** Φ⁻¹ (Acklam's rational approximation; |error| < 1.2e−9 after no refinement, far finer than a chance to play). */
export function normalInv(p: number): number {
  if (!(p > 0)) return -Infinity;
  if (!(p < 1)) return Infinity;
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  if (p < lo) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - lo) return -normalInv(1 - p);
  const q = p - 0.5, r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/**
 * Who plays each week of one simulated season: each week's chance holds on its own, and a hidden health score carries
 * from week to week (× phi), so a missed week makes the next one more likely missed. `thresholds` = normalInv(chance).
 * Writes 1 / 0 into `out`.
 */
export function simulatePlays(thresholds: ArrayLike<number>, phi: number, normal: () => number, out: Uint8Array): void {
  const keep = Math.sqrt(Math.max(0, 1 - phi * phi));
  let z = normal();
  for (let k = 0; k < thresholds.length; k++) {
    if (k > 0) z = phi * z + keep * normal();
    out[k] = z < thresholds[k] ? 1 : 0;
  }
}

export interface FinishOptions {
  sims?: number;
  seed?: number;
  /** Count what he has scored so far (the season's finish); false = the rest of the season alone. */
  banked?: boolean;
  /** Only these weeks (the fantasy playoffs); banked points never count then. */
  weeks?: readonly number[];
}

const quantile = (sorted: Float64Array, q: number) => {
  if (sorted.length === 0) return 0;
  const at = q * (sorted.length - 1);
  const lo = Math.floor(at), hi = Math.ceil(at);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo);
};

/**
 * The finish odds for one scoring: at each position the FINISH_POOL players with the most expected points are
 * simulated `sims` times and ranked in every one. Keyed by gsis id.
 */
export function simulateFinish(rows: readonly RosRow[], scoring: Record<string, number>, model: SeasonSimModel, opts: FinishOptions = {}): Map<string, FinishOdds> {
  const sims = opts.sims ?? FINISH_SIMS;
  const useBanked = (opts.banked ?? true) && !opts.weeks;
  const rng = makeRng(opts.seed ?? 14);
  const out = new Map<string, FinishOdds>();
  const byPos = new Map<ModelPosition, { row: RosRow; lines: number[]; thr: number[]; banked: number; expected: number }[]>();
  for (const row of rows) {
    const weeks = opts.weeks ? row.weeks.filter((w) => opts.weeks!.includes(w.w)) : row.weeks;
    const lines = weeks.map((w) => computeLeagueFpts(w.st, scoring, row.pos));
    const banked = useBanked && row.played ? computeLeagueFpts(row.played.st, scoring, row.pos) : 0;
    const expected = banked + weeks.reduce((s, w, k) => s + w.p * lines[k], 0);
    if (!(expected > 0)) continue;
    const list = byPos.get(row.pos) ?? byPos.set(row.pos, []).get(row.pos)!;
    list.push({ row, lines, thr: weeks.map((w) => normalInv(w.p)), banked, expected });
  }
  for (const [pos, all] of byPos) {
    const pool = [...all].sort((a, b) => b.expected - a.expected).slice(0, FINISH_POOL[pos]);
    const n = pool.length;
    const par = model.pos[pos];
    const totals = pool.map(() => new Float64Array(sims));
    const maxWeeks = pool.reduce((m, p) => Math.max(m, p.lines.length), 0);
    const plays = new Uint8Array(maxWeeks);
    pool.forEach((p, i) => {
      const t = totals[i];
      for (let s = 0; s < sims; s++) {
        let pts = p.banked;
        if (p.lines.length) {
          const talent = Math.exp(par.talentSd * rng.normal() - (par.talentSd * par.talentSd) / 2);
          simulatePlays(p.thr, model.phi, rng.normal, plays);
          for (let k = 0; k < p.lines.length; k++) {
            if (!plays[k]) continue;
            const line = p.lines[k] * talent;
            pts += Math.max(0, line + (par.weekSd[0] + par.weekSd[1] * p.lines[k]) * rng.normal());
          }
        }
        t[s] = pts;
      }
    });
    // Rank within the position in every simulated season.
    const top = pool.map(() => FINISH_CUTS.map(() => 0));
    const ranks = pool.map(() => new Float64Array(sims));
    const order = pool.map((_, i) => i);
    for (let s = 0; s < sims; s++) {
      order.sort((a, b) => totals[b][s] - totals[a][s]);
      for (let r = 0; r < n; r++) {
        const i = order[r];
        ranks[i][s] = r + 1;
        FINISH_CUTS.forEach((cut, c) => { if (r < cut) top[i][c]++; });
      }
    }
    pool.forEach((p, i) => {
      const sorted = totals[i].slice().sort();
      const rk = ranks[i].slice().sort();
      out.set(p.row.gsis, {
        rank: i + 1, median: quantile(sorted, 0.5), p20: quantile(sorted, 0.2), p80: quantile(sorted, 0.8),
        medianRank: Math.round(quantile(rk, 0.5)), top: top[i].map((c) => c / sims),
      });
    });
  }
  return out;
}

// ── Next season ──────────────────────────────────────────────

/** One player's next season (nextSeason.ts): per-game stats in a full healthy game, expected games, and why. */
export interface NextSeasonRow {
  gsis: string;
  sleeperId: string | null;
  name: string | null;
  pos: ModelPosition;
  team: string | null;
  /** His age on September 1 of the season projected. */
  age: number | null;
  /** Expected games (of 17). */
  games: number;
  /** His stat line per game played (Sleeper keys). */
  st: Record<string, number>;
  /** This season's per-game line it started from. */
  base: Record<string, number>;
  /** Games this season behind `base`. */
  baseGames: number;
  /** Plain-language reasons. */
  why: string[];
  /** Stage 15: how his team for next season was read (offseason.ts RosterStatus; absent on saves before it). */
  status?: RosterStatus;
  /** The team of his last game this season, when `team` isn't it. */
  from?: string | null;
  /** Stage 16: a first-year player's row (rookieModel.ts): `base` is empty and `baseGames` 0. */
  rookie?: RookieInfo;
  /** A quarterback behind another on his team next season (shareTeamQbGames): that one's name. */
  behind?: string | null;
  /** A quarterback who is a backup in the NFL: behind another on his team, or under QB_STARTER_PPG over two seasons
   *  (shareTeamQbGames). */
  backup?: boolean;
  /** Last season's points a game (default scoring) and games (absent on saves before 2026-12-03: read from `why`). */
  prev?: { ppg: number; games: number } | null;
  /** On a reserve list (injured reserve, PUP) when the line was read: his missed games count as an injury. The
   *  daily run keeps it once the season is over, after Sleeper has cleared the status. */
  hurt?: boolean;
  /** A veteran who lost this season to injury (nextSeason.ts LostSeason): `base` is the lost season as he played it
   *  (`baseGames` under 4, or 0), and the line was read from the season before, which is `prev`. */
  lost?: boolean;
  /** His overall draft pick, on a row coming off a rookie season (read beside a short rookie year). */
  pick?: number | null;
}

/** What a rookie's row carries beside his line. */
export interface RookieInfo {
  /** His draft class (the season projected). */
  classYear: number;
  /** Overall pick (null = undrafted, or projected to be). A projected pick can be a fraction. */
  pick: number | null;
  /** The pick is the consensus big board's projection, not a real one (before the draft). */
  projected?: boolean;
  /** P(a top-`hitCut` season at his position, by points a game, within three years). */
  hit: number;
  hitCut: number;
  /** × his points a game: bust (20th percentile) / median / boom (80th). */
  range: [number, number, number];
  /** Years 2 and 3: × his year-1 points a game, and expected games. */
  later: { mult: number; games: number }[];
}

/** A rookie plays the games he's expected to and sits the rest, so as one weekly strength (the Simulator's) his
 *  points a game are scaled by his expected games against a full healthy season's (15 of 17). */
export const ROOKIE_FULL_GAMES = 15;
export const rookieStrength = (ppg: number, games: number): number => ppg * Math.min(1, games / ROOKIE_FULL_GAMES);

export interface NextSeasonSummary {
  ppg: number;
  games: number;
  total: number;
  /** This season's points per game, same scoring. */
  basePpg: number;
}

// ── The saved rows as read from projection_outlook_rows ──────

export interface OutlookDbRow {
  gsis_id: string; sleeper_id: string | null; name: string | null; position: string; team: string | null;
  data: Record<string, unknown>;
}

const whoFromDb = (r: OutlookDbRow) => ({ gsis: r.gsis_id, sleeperId: r.sleeper_id, name: r.name, pos: r.position as ModelPosition, team: r.team });

export const rosRowFromDb = (r: OutlookDbRow): RosRow => ({
  ...whoFromDb(r), weeks: (r.data.weeks as OutlookWeek[] | undefined) ?? [], played: (r.data.played as OutlookPlayed | null | undefined) ?? null,
});

export const nextRowFromDb = (r: OutlookDbRow): NextSeasonRow => ({
  ...whoFromDb(r), age: (r.data.age as number | null | undefined) ?? null, games: Number(r.data.games) || 0, st: (r.data.st as Record<string, number> | undefined) ?? {},
  base: (r.data.base as Record<string, number> | undefined) ?? {}, baseGames: Number(r.data.baseGames) || 0, why: (r.data.why as string[] | undefined) ?? [],
  ...(typeof r.data.status === "string" ? { status: r.data.status as RosterStatus, from: (r.data.from as string | null | undefined) ?? null } : {}),
  ...(r.data.rookie && typeof r.data.rookie === "object" ? { rookie: r.data.rookie as RookieInfo } : {}),
  ...(typeof r.data.behind === "string" ? { behind: r.data.behind } : {}),
  ...(r.data.backup === true ? { backup: true } : {}),
  ...(r.data.prev && typeof r.data.prev === "object" ? { prev: r.data.prev as { ppg: number; games: number } } : {}),
  ...(r.data.hurt === true ? { hurt: true } : {}),
  ...(r.data.lost === true ? { lost: true } : {}),
});

/** nextSeason.ts writes "Last season: 16.8 a game over 14 games" on every row with a season before. */
const LAST_SEASON_WHY = /^Last season: (-?[\d.]+) a game over (\d+) games/;

/**
 * Who is a team's starter: points a game over his last two seasons, every game he played counted (a relief appearance
 * scores little, so a career backup reads low). Projected points a game alone put a backup with four good starts
 * ahead of the starter he filled in for (Drew Lock ahead of Sam Darnold, 2026); both orders measured the same on
 * 2019–2025 season totals (69.0 points either way, every quarterback with 4+ games).
 */
export function twoSeasonPpg(r: NextSeasonRow): number {
  const cur = computeLeagueFpts(r.base, DEFAULT_SCORING, "QB") * r.baseGames;
  let prev = r.prev ?? null;
  if (prev === undefined || prev === null) {
    const m = r.why.map((w) => LAST_SEASON_WHY.exec(w)).find(Boolean);
    prev = m ? { ppg: Number(m[1]), games: Number(m[2]) } : null;
  }
  const games = r.baseGames + (prev?.games ?? 0);
  return games > 0 ? (cur + (prev ? prev.ppg * prev.games : 0)) / games : 0;
}

/**
 * The quarterback games one NFL team's quarterbacks share in a season. Measured on 2019–2025 (each season projected
 * from the one before, every quarterback with 4+ games): capping a team's projected quarterback games at this,
 * best first, cut the season-total miss on the ones behind another by 8% (51.2 → 47.3 points) and their lean from
 * +12.7 to +1.5; 18 leaned −2.2, 20 +4.7. A quarterback's games count relief appearances, so a team's add up to
 * more than 17.
 */
export const TEAM_QB_GAMES = 19;

/**
 * Under this many points a game over his last two seasons (default scoring, every game he played) a quarterback is
 * a backup in the NFL, whatever his team. Read off the 2026 list, not fitted: the career backups sit at 0–10 (Mason
 * Rudolph 2.8, Tommy DeVito 6.0, Drew Lock 7.4, Tyler Huntley 9.7, Mac Jones 10.0), the starters at 12 and up
 * (J.J. McCarthy 12.2, Michael Penix 13.5, Sam Darnold 14.2).
 */
export const QB_STARTER_PPG = 10.5;

/**
 * One team's quarterbacks share its season (the user, 2026-12-03: backups "thrown into starting roles due to injury"
 * were read as starters). The next-season model projects each player alone, so a backup who started four games for
 * an injured starter was given seven next season while the starter kept his fifteen. Each team's quarterbacks with
 * a known team, best first by twoSeasonPpg, keep their expected games up to what is left of
 * TEAM_QB_GAMES; every one after the first is marked `behind` him, and he and any quarterback under QB_STARTER_PPG
 * is marked `backup`. Rookie rows keep their own (the rookie model reads
 * the room he walks into). Runs where the rows are made and again where they are read, so a save from before it is
 * read the same way; a second run changes nothing.
 */
export function shareTeamQbGames(rows: readonly NextSeasonRow[]): NextSeasonRow[] {
  const out = rows.slice();
  const byTeam = new Map<string, number[]>();
  out.forEach((r, i) => {
    if (r.pos !== "QB" || !r.team || r.rookie) return;
    const list = byTeam.get(r.team) ?? [];
    list.push(i);
    byTeam.set(r.team, list);
  });
  for (const [team, list] of byTeam) {
    const key = new Map(list.map((i) => [i, twoSeasonPpg(out[i])]));
    list.sort((a, b) => key.get(b)! - key.get(a)! || out[b].games - out[a].games || out[a].gsis.localeCompare(out[b].gsis));
    const first = out[list[0]];
    let left = TEAM_QB_GAMES;
    list.forEach((i, k) => {
      const r = out[i];
      const games = Math.round(Math.min(r.games, Math.max(0, left)) * 10) / 10;
      left -= games;
      if (k === 0) return;
      const ahead = first.name ?? "another quarterback";
      const why = games < r.games
        ? [...r.why, `Behind ${ahead} at ${team}: ${games.toFixed(1)} of the team's games left to him, not ${r.games.toFixed(1)} (a team's quarterbacks play about ${TEAM_QB_GAMES} games between them)`]
        : r.why;
      out[i] = { ...r, games, why, behind: ahead };
    });
  }
  return out.map((r) => (r.pos === "QB" && !r.rookie && (!!r.behind || twoSeasonPpg(r) < QB_STARTER_PPG) ? { ...r, backup: true } : r));
}

/** A save's next-season rows as the app reads them: each row, then each team's quarterbacks sharing its season. */
export const nextRowsFromDb = (rows: readonly OutlookDbRow[]): NextSeasonRow[] => shareTeamQbGames(rows.map(nextRowFromDb));

export function nextSeasonSummary(row: NextSeasonRow, scoring: Record<string, number>): NextSeasonSummary {
  const ppg = computeLeagueFpts(row.st, scoring, row.pos);
  return { ppg, games: row.games, total: ppg * row.games, basePpg: computeLeagueFpts(row.base, scoring, row.pos) };
}
