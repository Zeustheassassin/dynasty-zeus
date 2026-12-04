// ============================================================
// Rest of season (stage 14 of the 2026-11-29 prediction-model plan): every
// game still ahead projected from what's known now, with the real opponents.
// Pure: the cron (live tables) and the backtest (history cut off at the
// as-of week) build the same rows. outlook.ts holds the rows' shape and what
// the browser does with them.
// ============================================================
// For each later week:
//   who suits up   liveTeamGames as of now (who played for the team this
//                  season, the chart's starters, trades), each one's chance
//                  to play that week from aheadChance: a healthy player's
//                  weekly miss rate that far out (position, age, durability
//                  tag); a player hurt or on a list now, his chance of being
//                  back by then (injury type, games already missed) × the
//                  same miss rate. A player unlikely to be back by a week is
//                  a flip there: he gets a line given he plays, and his
//                  teammates' lines are mixed over both.
//   the offense    the team layer for that game (its ratings as of now, the
//                  opponent, home / away, rest, weather: the forecast inside
//                  7 days, the stadium's climate beyond), + Vegas where the
//                  line is already posted (next week), the model alone after
//   the lines      the player layer as in the weekly run (the opposing
//                  defense's tilts included), given he plays
//   the scale      each later line × a fitted number by position and weeks
//                  ahead (the lines far out ran a few percent high: roles
//                  fade, and the mixture adds each teammate's absence on its
//                  own)
//   a QB's job     his chance for a later week × the chance he still has the
//                  job by then (fitted by how weak a starter his line says
//                  he is: benchings, which the injury curves don't see)
//   the matchup    the same lines again with every opponent league-average
//                  and no defense tilts: line ÷ that = how the schedule moves
//                  him, week by week
// The week whose games are next comes from the weekly save's own rows (the
// injury report, inactives and the user's calls are in those), passed in.
// ============================================================

import { computeLeagueFpts, DEFAULT_SCORING } from "../helpers/scoring";
import { returnChance, weeklyMissRate, type AvailabilityModel, type DurabilityTag, type InjuryGroup } from "./availability";
import {
  liveTeamGames, neutralOpponentContext, projectWeek, withLiveStarters,
  type AheadCandidate, type DirectoryPlayer, type LiveWeek, type LiveWeekInput, type ModelContext, type ModelPlayerRow,
} from "./modelRun";
import { aheadScaleOf, compactLine, qbJobFactor, type OutlookWeek, type RosRow, type SeasonSimModel } from "./outlook";
import { playedGame, type ModelPosition } from "./playerLayer";

/** Under this chance to play a later week he gets no line for it. */
export const ROS_MIN_PLAY = 0.1;
/** At or past this chance a player counts as sure in a later week's mixture. Under it he is a flip, healthy players
 *  too: a healthy player misses a later game 9–25% of the time, and his targets and carries go to the teammates who
 *  play (with every healthy player counted as sure, the lines of the players who did play ran 5–10% short). */
export const ROS_MIX_SURE = 0.97;
/** The most flips per offense in a later week (the players most in doubt first). */
export const ROS_MAX_FLIPS = 12;
/** Past the fitted miss curve's last week (8 ahead) the chance of missing keeps growing this much a week (injuries
 *  that end a season, lost jobs; measured in the rest-of-season backtest, 2022–2025). */
export const MISS_PAST_CURVE = 0.008;
/** × his chance in the season's last week (starters rested: the top 200 played 72% of week-18 games against 80%
 *  by the curve; measured the same way). */
export const LAST_WEEK_PLAY = 0.9;
/** A player who played for the team this season is a candidate (a starter on injured reserve since September). */
export const ROS_RECENT_GAMES = 18;
/** A row is kept with this many expected points still to come (default scoring), or this many already scored. */
export const ROS_MIN_POINTS = 1;
export const ROS_MIN_BANKED = 20;

export interface AheadInput {
  pos: ModelPosition;
  /** His chance to play the week whose games are next (0 = ruled out). */
  pNow: number;
  /** Not on the report or a list, and not ruled out: the weekly miss rate alone. */
  healthy: boolean;
  injury: InjuryGroup | null;
  /** His team's games in a row he has missed coming into this week. */
  missed: number;
  age: number | null;
  tag: DurabilityTag | null;
}

/**
 * P(he plays the game `weeksAhead` weeks after the one that's next), from what's known now. Healthy: the fitted chance
 * of missing a game that far out, never above his chance this week (a backup who rarely suits up stays one). Hurt or on
 * a list: he plays this week (pNow) or is back within `weeksAhead` games of missing it too (the fitted return rates by
 * injury type and games out), × the same miss rate.
 */
export function aheadChance(model: Pick<AvailabilityModel, "missAhead" | "ageLift" | "durability" | "returnHazard">, x: AheadInput, weeksAhead: number): number {
  const curve = (model.missAhead[x.pos] ?? model.missAhead.WR).length;
  const rate = (k: number) => weeklyMissRate(model, x.pos, k, x.age, x.tag);
  // The curve counts weeks from his last game played. The week after next is two games on, but this week's injury
  // report is already known, so its rate sits halfway between one game on and two (the top 200 played 94% of those
  // games; two games on alone says 91%).
  const miss = weeksAhead === 1 ? (rate(1) + rate(2)) / 2 : rate(weeksAhead + 1);
  const stays = Math.max(0, 1 - miss - MISS_PAST_CURVE * Math.max(0, weeksAhead + 1 - curve));
  if (x.healthy) return Math.min(x.pNow, stays);
  const back = x.pNow + (1 - x.pNow) * returnChance(model, x.injury, x.missed + 1, weeksAhead);
  return stays * back;
}

export interface RosInput {
  /** The week whose games are next. */
  week: number;
  /** The season's last week (default 18). */
  lastWeek?: number;
  directory: Readonly<Record<string, DirectoryPlayer>> | null;
  report: LiveWeekInput["report"];
  /** When the report was read (LiveWeekInput.reportAsOf): a mid-week practice line doesn't count yet. */
  reportAsOf?: LiveWeekInput["reportAsOf"];
  lastReport?: LiveWeekInput["lastReport"];
  availability: AvailabilityModel;
  /** This week's rows from the weekly save (games still ahead), kept as they are. */
  current?: readonly ModelPlayerRow[];
  tagOf?: (gsis: string) => DurabilityTag | null;
  /** The matchup pass (default on). */
  matchups?: boolean;
  /** × each later week's line by position and weeks ahead (outlook.ts aheadScaleOf; fitted in the backtest). */
  scale?: SeasonSimModel["scale"] | null;
  /** A QB's weekly chance of losing the job, by his line (outlook.ts qbJobFactor; fitted in the backtest). */
  qbJob?: SeasonSimModel["qbJob"] | null;
}

export interface RosResult {
  rows: RosRow[];
  info: { weeks: number[]; teamGames: number; flips: number; players: number; ms: number };
  /** Each later week's list (the backtest reads the chances). */
  lives: Map<number, LiveWeek>;
}

const fptsOf = (stats: Record<string, number>, pos: ModelPosition) => computeLeagueFpts(stats, DEFAULT_SCORING, pos);

/** Every stat of a line × k. */
export const scaleLine = (stats: Readonly<Record<string, number>>, k: number): Record<string, number> =>
  Object.fromEntries(Object.entries(stats).map(([key, v]) => [key, v * k]));

export function projectRestOfSeason(base: ModelContext, input: RosInput): RosResult {
  const t0 = Date.now();
  const { season } = base;
  const lastWeek = input.lastWeek ?? 18;
  const model = input.availability;
  const ahead = (weeksAhead: number) => (c: AheadCandidate): ReturnType<NonNullable<LiveWeekInput["ahead"]>> => {
    const p = (input.week + weeksAhead === lastWeek ? LAST_WEEK_PLAY : 1) * aheadChance(model, {
      pos: c.pos, pNow: "a" in c.now ? c.now.a.p : 0, healthy: "a" in c.now && !c.hardOut && !c.listed,
      injury: c.injury, missed: c.missed, age: c.age, tag: input.tagOf?.(c.id) ?? null,
    }, weeksAhead);
    if (p < ROS_MIN_PLAY) return { out: `plays ${Math.round(p * 100)}% of the time ${weeksAhead} week${weeksAhead === 1 ? "" : "s"} on` };
    return { a: { p, usage: 1, input: null, post: false } };
  };

  const lives = new Map<number, LiveWeek>();
  for (let w = input.week + 1; w <= lastWeek; w++) {
    const games = base.games.filter((g) => g.season === season && g.week === w).map((g) => ({ gameId: g.game_id, home: g.home_team, away: g.away_team }));
    if (games.length === 0) continue;
    lives.set(w, liveTeamGames(base, {
      week: w, asOfWeek: input.week, games, directory: input.directory, report: input.report, reportAsOf: input.reportAsOf, lastReport: input.lastReport, availability: model,
      ahead: ahead(w - input.week), recentGames: ROS_RECENT_GAMES, maxFlips: ROS_MAX_FLIPS, mixSure: ROS_MIX_SURE,
    }));
  }
  // The team layer once more with the QB who suits up in each later game (nflverse lists none yet).
  const { ctx } = withLiveStarters(base, [...lives.values()].flatMap((l) => l.toProject));
  const neutral = input.matchups === false ? null : neutralOpponentContext(ctx, (g) => g.season === season && g.week > input.week);

  const byPlayer = new Map<string, RosRow>();
  const rowFor = (p: Pick<ModelPlayerRow, "gsis" | "sleeperId" | "name" | "pos" | "team">): RosRow => {
    let r = byPlayer.get(p.gsis);
    if (!r) byPlayer.set(p.gsis, (r = { gsis: p.gsis, sleeperId: p.sleeperId, name: p.name, pos: p.pos, team: p.team, weeks: [], played: null }));
    return r;
  };
  // A QB's line in his first game ahead (before the scale): what his chance of keeping the job reads.
  const qbLine = new Map<string, number>();
  const jobFactor = (p: Pick<ModelPlayerRow, "gsis" | "pos" | "stats">, weeksAhead: number): number => {
    if (p.pos !== "QB" || !input.qbJob) return 1;
    if (!qbLine.has(p.gsis)) qbLine.set(p.gsis, fptsOf(p.stats, "QB"));
    return qbJobFactor(input.qbJob, qbLine.get(p.gsis)!, weeksAhead);
  };
  for (const p of input.current ?? []) {
    jobFactor(p, 0);
    rowFor(p).weeks.push({ w: input.week, opp: p.opponent, p: p.pPlay, st: compactLine(p.stats) });
  }
  let teamGames = 0, flips = 0;
  for (const [w, live] of lives) {
    teamGames += live.toProject.length;
    flips += live.availability?.games.reduce((s, g) => s + g.flips.length, 0) ?? 0;
    const lines = projectWeek(ctx, live.toProject, { reasons: false, availability: live.availability }).players;
    // The matchup from the base lists alone (everyone likely to play, no mixture): the same players on both sides.
    const keyed = (c: ModelContext) => new Map(projectWeek(c, live.toProject, { reasons: false }).players.map((p) => [`${p.gameId}|${p.gsis}`, p]));
    const real = neutral ? keyed(ctx) : null;
    const even = neutral ? keyed(neutral) : null;
    for (const p of lines) {
      const k = aheadScaleOf(input.scale, p.pos, w - input.week);
      const job = jobFactor(p, w - input.week);
      const week: OutlookWeek = { w, opp: p.opponent, p: job === 1 ? p.pPlay : Math.round(p.pPlay * job * 1000) / 1000, st: compactLine(k === 1 ? p.stats : scaleLine(p.stats, k)) };
      const n = even?.get(`${p.gameId}|${p.gsis}`), r = real?.get(`${p.gameId}|${p.gsis}`);
      if (n && r) {
        const flat = fptsOf(n.stats, p.pos);
        week.mu = flat >= 1 ? Math.round((fptsOf(r.statsAlone ?? r.stats, p.pos) / flat) * 1000) / 1000 : null;
      }
      rowFor(p).weeks.push(week);
    }
  }

  // The season so far, from the player-game rows loaded.
  const played = new Map<string, { g: number; st: Record<string, number> }>();
  for (const g of base.inputs.rows) {
    if (g.season !== season || !playedGame(g)) continue;
    const a = played.get(g.gsis_id) ?? played.set(g.gsis_id, { g: 0, st: {} }).get(g.gsis_id)!;
    a.g++;
    for (const [k, v] of Object.entries(g.stats ?? {})) if (typeof v === "number" && Number.isFinite(v)) a.st[k] = (a.st[k] ?? 0) + v;
  }
  for (const [gsis, a] of played) {
    const pos = byPlayer.get(gsis)?.pos;
    if (pos) { byPlayer.get(gsis)!.played = { g: a.g, st: compactLine(a.st) }; continue; }
    // No game ahead (out for the year, cut): kept for the season's finish when he has scored enough.
    const last = base.obs.get(gsis)?.filter((o) => o.season === season).pop();
    if (!last || fptsOf(a.st, last.pos) < ROS_MIN_BANKED) continue;
    byPlayer.set(gsis, {
      gsis, sleeperId: base.sleeperOf.get(gsis) ?? null, name: base.nameOf.get(gsis) ?? null, pos: last.pos, team: null, weeks: [],
      played: { g: a.g, st: compactLine(a.st) },
    });
  }

  const rows = [...byPlayer.values()].filter((r) => {
    const ahead = r.weeks.reduce((s, w) => s + w.p * fptsOf(w.st, r.pos), 0);
    return ahead >= ROS_MIN_POINTS || (r.played != null && fptsOf(r.played.st, r.pos) >= ROS_MIN_BANKED);
  });
  for (const r of rows) r.weeks.sort((a, b) => a.w - b.w);
  return { rows, lives, info: { weeks: [...lives.keys()], teamGames, flips, players: rows.length, ms: Date.now() - t0 } };
}
