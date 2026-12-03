// ============================================================
// The model in the Season Simulator (stage 13 of the 2026-11-29 prediction-
// model plan: Simulator in-season, the server's sims (lib/server/simRun.ts), User
// Scout). Pure and client-safe; the browser and the cron build it the same
// way from the same saved rows (simModelData.ts reads them).
// ============================================================
//   this week   the week's lines as the lineup tools read them (each game
//               from the newest save before its kickoff, the user's calls
//               applied) and their simulated games, chance to play included:
//               a player sits in the simulated games he doesn't play, and
//               players in one NFL game rise and fall together.
//   later       each player's newest line (next week's save once there is
//               one, else this week's, else the last SIM_LOOKBACK_WEEKS
//               weeks': a player on bye this week keeps last week's) and
//               its simulated games given he plays, each team's offense
//               simulated on its own (teammates move together; the
//               opponent of a later week isn't known before stage 14). Who
//               plays a later week stays the Simulator's: Sleeper's weekly
//               projections (byes, return dates) and the injury roll.
//   forLeague   one league's scoring: a player's line in its points (his
//               strength: who starts) and his points per simulated game,
//               scored once per scoring and cached.
//   rest of season  (stage 14) with the cron's rest-of-season save
//               (restOfSeason.ts: every later game projected with its real
//               opponent, teammates' likely absences mixed in), a player's
//               strength is his expected points per game over the weeks
//               still ahead, and each later week's simulated points are
//               scaled to that week's line (weekScale), so a soft or hard
//               stretch of schedule, a bye and a returning teammate are in
//               the weeks they happen. The spread and the teammates moving
//               together still come from the offense simulated on its own:
//               simulating every later game against its opponent for every
//               scoring would hold ~130 MB of draws in September.
// A player with no model line in the window (a deep backup, a long injury
// with no recent line) isn't in here: the Simulator reads the consensus
// chain for him and counts him (fallbackStarters).
// ============================================================

import { computeLeagueFpts, projectionScoringKey } from "../helpers/scoring";
import { liveChance, type ModelLine, type ModelWeek } from "./lineupModel";
import { WeekDraws, type DrawSet } from "./lineupSim";
import { RANGES_MODEL } from "./rangesModel";
import type { RangesModel } from "./gameSim";
import type { OutlookWeek } from "./outlook";

/** Weeks back a player's newest line is looked for (a bye, a short absence). */
export const SIM_LOOKBACK_WEEKS = 2;
/** Simulated games per NFL game the Simulator draws from (each season draws one per week). */
export const SIM_MODEL_DRAWS = 1000;

/** The rows the Simulator's model reads (simModelData.ts). */
export interface SimModelData {
  season: number;
  /** Sleeper's current week (the Simulator's). */
  week: number;
  /** This week's lines (null: no save for the week yet). */
  current: ModelWeek | null;
  /** Lines of the other weeks read, newest week first (next week's saves, then the weeks before). */
  others: readonly ModelWeek[];
  /** Stage 14: the rest-of-season save by Sleeper id (null / absent: none saved, the newest weekly line every week). */
  ros?: ReadonlyMap<string, SimRosPlayer> | null;
}

/** One player of the rest-of-season save: his games still ahead. */
export interface SimRosPlayer {
  pos: ModelLine["pos"];
  weeks: readonly OutlookWeek[];
}

/** A later week's line never moves his simulated points by more than this factor either way. */
export const WEEK_SCALE_MAX = 2;

/** One league's view of the model (simulateLeague's `model`). */
export interface SimLeagueModel {
  /** The week `current` draws are for. */
  week: number;
  /** His line given he plays this week, in this league's points (null: no line this week = he doesn't play). */
  currentLine(id: string): number | null;
  /** His points in each of this week's simulated games, 0 in the ones he sits (null: no line this week). */
  current(id: string): DrawSet | null;
  /** His newest line given he plays, in this league's points (null: the model has none: the consensus chain). */
  laterLine(id: string): number | null;
  /** His points in each simulated later game given he plays (null: no weekly line in the window). */
  later(id: string): Float32Array | null;
  /** Stage 14: × his later draws in `week` (that week's rest-of-season line ÷ the line the draws were simulated
   *  from; 1 without a rest-of-season line that week). */
  weekScale(id: string, week: number): number;
  /** Stage 14: his rest-of-season line in `week`, given he plays (null: none that week). */
  weekLine(id: string, week: number): number | null;
}

interface BaseLine extends ModelLine {
  /** The week the line is from. */
  fromWeek: number;
}

/** Each player's newest line: next week's, this week's, then back. */
export function newestLines(data: SimModelData): Map<string, BaseLine> {
  const weeks = [data.current, ...data.others].filter((w): w is ModelWeek => !!w).sort((a, b) => b.week - a.week);
  const out = new Map<string, BaseLine>();
  for (const w of weeks) {
    for (const l of w.simLines) {
      if (!l.sleeperId || out.has(l.sleeperId)) continue;
      out.set(l.sleeperId, { ...l, fromWeek: w.week });
    }
  }
  return out;
}

/** The later weeks' simulated games: each team's offense on its own, by the week its lines come from (one week's
 *  lines split the team's work), everyone given he plays. Simulated lazily per offense. */
export function buildLaterDraws(data: SimModelData, model: RangesModel = RANGES_MODEL, sims = SIM_MODEL_DRAWS): WeekDraws {
  return new WeekDraws(model, [...newestLines(data).values()].map((l) => ({
    sleeperId: l.sleeperId, gsis: l.gsis, gameId: `later:${l.team}:${l.fromWeek}`, team: l.team, pos: l.pos, stats: l.stats, chance: 1,
  })), sims, data.season * 100 + data.week);
}

export interface SimModelOptions {
  /** The moment chances to play are read at (lineupModel's liveChance). */
  chanceAt: number;
  /** This week's draws already built with the same lines and chances (the lineup tools' WeekDraws). */
  currentDraws?: WeekDraws | null;
  /** buildLaterDraws(data) already built (kept while only the chances move). */
  laterDraws?: WeekDraws;
  model?: RangesModel;
  sims?: number;
}

export class SimModel {
  readonly week: number;
  readonly season: number;
  readonly currentDraws: WeekDraws | null;
  readonly laterDraws: WeekDraws;
  private readonly currentLines: ReadonlyMap<string, ModelLine>;
  private readonly laterLines: ReadonlyMap<string, BaseLine>;
  private readonly ros: ReadonlyMap<string, SimRosPlayer> | null;
  private readonly leagues = new Map<string, SimLeagueModel>();

  constructor(data: SimModelData, opts: SimModelOptions) {
    const model = opts.model ?? RANGES_MODEL;
    const sims = opts.sims ?? SIM_MODEL_DRAWS;
    this.week = data.week;
    this.season = data.season;
    this.currentLines = data.current?.lines ?? new Map();
    this.currentDraws = data.current
      ? opts.currentDraws ?? new WeekDraws(model, data.current.simLines.map((l) => ({
          sleeperId: l.sleeperId, gsis: l.gsis, gameId: l.gameId, team: l.team, pos: l.pos, stats: l.stats, chance: liveChance(l, opts.chanceAt),
        })), sims)
      : null;
    this.laterLines = newestLines(data);
    this.laterDraws = opts.laterDraws ?? buildLaterDraws(data, model, sims);
    this.ros = data.ros ?? null;
  }

  /** Players with a line anywhere in the window. */
  get size(): number {
    return this.laterLines.size;
  }

  /** Players with a rest-of-season line after this week (0: no save read). */
  get rosSize(): number {
    let n = 0;
    for (const p of this.ros?.values() ?? []) if (p.weeks.some((w) => w.w > this.week)) n++;
    return n;
  }

  /** The league's view, cached per scoring. */
  forLeague(scoring: Record<string, number>): SimLeagueModel {
    const key = projectionScoringKey(scoring);
    const hit = this.leagues.get(key);
    if (hit) return hit;
    const currentPts = new Map<string, number | null>();
    const laterPts = new Map<string, number | null>();
    const laterSets = new Map<string, Float32Array | null>();
    // His newest weekly line in this league's points: what his later draws were simulated from.
    const newestPts = (id: string): number | null => {
      let v = laterPts.get(id);
      if (v === undefined) {
        const l = this.laterLines.get(id);
        v = l ? computeLeagueFpts(l.stats, scoring, l.pos) : null;
        laterPts.set(id, v);
      }
      return v;
    };
    // The rest-of-season save: each later week's line, and his expected points per game played over them.
    const rosWeeks = new Map<string, { byWeek: Map<number, number>; perGame: number } | null>();
    const rosOf = (id: string) => {
      let v = rosWeeks.get(id);
      if (v === undefined) {
        const p = this.ros?.get(id);
        const later = p?.weeks.filter((w) => w.w > this.week) ?? [];
        if (!p || later.length === 0) v = null;
        else {
          const byWeek = new Map<number, number>();
          let total = 0, games = 0;
          for (const w of later) {
            const pts = computeLeagueFpts(w.st, scoring, p.pos);
            byWeek.set(w.w, pts);
            total += w.p * pts;
            games += w.p;
          }
          v = games > 0 ? { byWeek, perGame: total / games } : null;
        }
        rosWeeks.set(id, v);
      }
      return v;
    };
    const view: SimLeagueModel = {
      week: this.week,
      currentLine: (id) => {
        let v = currentPts.get(id);
        if (v === undefined) {
          const l = this.currentLines.get(id);
          v = l ? computeLeagueFpts(l.stats, scoring, l.pos) : null;
          currentPts.set(id, v);
        }
        return v;
      },
      current: (id) => (this.currentDraws && this.currentLines.has(id) ? this.currentDraws.points(id, scoring, key) : null),
      laterLine: (id) => rosOf(id)?.perGame ?? newestPts(id),
      weekLine: (id, week) => rosOf(id)?.byWeek.get(week) ?? null,
      weekScale: (id, week) => {
        const line = rosOf(id)?.byWeek.get(week);
        const base = newestPts(id);
        if (line == null || base == null || !(base > 0)) return 1;
        return Math.min(WEEK_SCALE_MAX, Math.max(1 / WEEK_SCALE_MAX, line / base));
      },
      later: (id) => {
        let v = laterSets.get(id);
        if (v === undefined) {
          v = this.laterLines.has(id) ? this.laterDraws.points(id, scoring, key)?.pts ?? null : null;
          laterSets.set(id, v);
        }
        return v;
      },
    };
    this.leagues.set(key, view);
    return view;
  }
}
