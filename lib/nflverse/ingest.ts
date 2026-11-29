// ============================================================
// nflverse + PFF → the stage 2 tables' rows (migration 112). Pure.
// ============================================================
// The daily cron (app/api/cron/nfl-data) and the offline history script
// (scripts/model/fetch-nfl-history.ts) both build their rows here, so the
// model trains on exactly what it reads live. Regular season only (weeks
// 1–18). Every builder dedupes on its table's primary key (an upsert batch
// can't touch one row twice).
// ============================================================

import type { PffPlayerGameRow } from "../pff/nflGameRows";
import type { PlayerGamePbp, TeamGamePbp } from "./pbp";
import {
  compactStats, PLAYER_GAME_POSITIONS,
  type InjuryReport, type NflGame, type PlayerIds, type PlayerWeek, type SnapCount, type TeamWeek, type WeeklyDepthChart,
} from "./weekly";

export const MAX_REG_WEEK = 18;
const isRegWeek = (week: number | null | undefined) => week != null && week >= 1 && week <= MAX_REG_WEEK;

/** The seasons the tables hold: the current one (from March) and the one before. */
export function modelDataSeasons(now: Date): { current: number; previous: number } {
  const current = now.getUTCMonth() >= 2 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  return { current, previous: current - 1 };
}

/** How long after kickoff a game still counts as this week's. */
const WEEK_HOLD_MS = 12 * 3_600_000;
/** The regular-season week whose games are next (a game < 12 h past kickoff still counts); the last week once all are past; null with no games. */
export function currentNflWeek(games: readonly NflGame[], season: number, now: number): number | null {
  const reg = games.filter((g) => g.season === season && g.gameType === "REG" && isRegWeek(g.week));
  if (!reg.length) return null;
  const ahead = reg.filter((g) => g.kickoffAt == null || g.kickoffAt + WEEK_HOLD_MS > now).map((g) => g.week);
  return ahead.length ? Math.min(...ahead) : Math.max(...reg.map((g) => g.week));
}

// ── nfl_player_ids ───────────────────────────────────────────

export interface PlayerIdRow {
  gsis_id: string; sleeper_id: string | null; pff_id: number | null; espn_id: string | null; pfr_id: string | null;
  name: string | null; position: string | null; team: string | null; birth_date: string | null; entry_year: number | null;
  rookie_year: number | null; draft_number: number | null; draft_club: string | null; last_season: number | null; last_week: number | null;
}

export const toPlayerIdRows = (ids: Map<string, PlayerIds>): PlayerIdRow[] =>
  [...ids.values()].map((p) => ({
    gsis_id: p.gsisId, sleeper_id: p.sleeperId, pff_id: p.pffId, espn_id: p.espnId, pfr_id: p.pfrId, name: p.name,
    position: p.position, team: p.team, birth_date: p.birthDate, entry_year: p.entryYear, rookie_year: p.rookieYear,
    draft_number: p.draftNumber, draft_club: p.draftClub, last_season: p.lastSeason, last_week: p.lastWeek,
  }));

/** Reverse lookups into gsis ids. */
export function idIndex(ids: Map<string, PlayerIds>): { byPfr: Map<string, string>; byPff: Map<number, string> } {
  const byPfr = new Map<string, string>(), byPff = new Map<number, string>();
  for (const p of ids.values()) {
    if (p.pfrId && !byPfr.has(p.pfrId)) byPfr.set(p.pfrId, p.gsisId);
    if (p.pffId != null && !byPff.has(p.pffId)) byPff.set(p.pffId, p.gsisId);
  }
  return { byPfr, byPff };
}

// ── nfl_games / nfl_game_lines ───────────────────────────────

export interface GameRow {
  game_id: string; season: number; week: number; kickoff_at: string | null; away_team: string; home_team: string;
  away_score: number | null; home_score: number | null; neutral_site: boolean; away_rest: number | null; home_rest: number | null;
  spread_line: number | null; total_line: number | null; away_moneyline: number | null; home_moneyline: number | null;
  div_game: boolean | null; roof: string | null; surface: string | null; temp: number | null; wind: number | null;
  away_qb_gsis: string | null; home_qb_gsis: string | null; away_qb_name: string | null; home_qb_name: string | null;
  away_coach: string | null; home_coach: string | null; referee: string | null; stadium_id: string | null; stadium: string | null;
  pff_game_id: number | null; espn_game_id: string | null; pfr_game_id: string | null;
}

export const toGameRows = (games: readonly NflGame[]): GameRow[] =>
  games.filter((g) => g.gameType === "REG" && isRegWeek(g.week)).map((g) => ({
    game_id: g.gameId, season: g.season, week: g.week, kickoff_at: g.kickoffAt == null ? null : new Date(g.kickoffAt).toISOString(),
    away_team: g.awayTeam, home_team: g.homeTeam, away_score: g.awayScore, home_score: g.homeScore, neutral_site: g.neutralSite,
    away_rest: g.awayRest, home_rest: g.homeRest, spread_line: g.spreadLine, total_line: g.totalLine,
    away_moneyline: g.awayMoneyline, home_moneyline: g.homeMoneyline, div_game: g.divGame, roof: g.roof, surface: g.surface,
    temp: g.temp, wind: g.wind, away_qb_gsis: g.awayQbGsis, home_qb_gsis: g.homeQbGsis, away_qb_name: g.awayQbName,
    home_qb_name: g.homeQbName, away_coach: g.awayCoach, home_coach: g.homeCoach, referee: g.referee,
    stadium_id: g.stadiumId, stadium: g.stadium, pff_game_id: g.pffGameId, espn_game_id: g.espnGameId, pfr_game_id: g.pfrGameId,
  }));

export interface GameLineRow {
  game_id: string; taken_on: string; spread_line: number | null; total_line: number | null;
  away_moneyline: number | null; home_moneyline: number | null;
}

/** Today's line for each regular-season game not yet kicked off that has one (the line history: one row a game a day). */
export const toGameLineRows = (games: readonly NflGame[], takenOn: string, now: number): GameLineRow[] =>
  games
    .filter((g) => g.gameType === "REG" && isRegWeek(g.week) && g.kickoffAt != null && g.kickoffAt > now && (g.spreadLine != null || g.totalLine != null))
    .map((g) => ({
      game_id: g.gameId, taken_on: takenOn, spread_line: g.spreadLine, total_line: g.totalLine,
      away_moneyline: g.awayMoneyline, home_moneyline: g.homeMoneyline,
    }));

// ── nfl_player_games ─────────────────────────────────────────

export interface PlayerGameRow {
  season: number; week: number; gsis_id: string; game_id: string | null; team: string | null; opponent: string | null;
  position: string; name: string | null; sleeper_id: string | null; offense_snaps: number | null; offense_pct: number | null;
  st_snaps: number | null; stats: Record<string, number>; usage: Record<string, number>;
}

/**
 * One row per QB / RB / WR / TE / FB per regular-season game: the weekly stat
 * line, the snap count (joined on the PFR id), and play-by-play extras. A
 * player who took offensive snaps without a stat line (a blocking TE, a WR
 * never targeted) gets a row too, with an empty line.
 */
export function buildPlayerGameRows(input: {
  weeks: readonly PlayerWeek[]; snaps: readonly SnapCount[]; pbpPlayers: readonly PlayerGamePbp[];
  ids: Map<string, PlayerIds>; seasons: ReadonlySet<number>;
}): PlayerGameRow[] {
  const { byPfr } = idIndex(input.ids);
  const snapBy = new Map<string, SnapCount>();
  for (const s of input.snaps) {
    const gsis = byPfr.get(s.pfrId);
    if (gsis) snapBy.set(`${s.gameId}|${gsis}`, s);
  }
  const pbpBy = new Map(input.pbpPlayers.map((p) => [`${p.gameId}|${p.gsisId}`, p.stats]));
  const out = new Map<string, PlayerGameRow>();

  for (const w of input.weeks) {
    if (w.season == null || !input.seasons.has(w.season) || w.seasonType !== "REG" || !isRegWeek(w.week)) continue;
    const snap = w.gameId ? snapBy.get(`${w.gameId}|${w.gsisId}`) : undefined;
    const extra = w.gameId ? pbpBy.get(`${w.gameId}|${w.gsisId}`) : undefined;
    out.set(`${w.season}|${w.week}|${w.gsisId}`, {
      season: w.season, week: w.week as number, gsis_id: w.gsisId, game_id: w.gameId, team: w.team, opponent: w.opponent,
      position: w.position, name: w.name, sleeper_id: input.ids.get(w.gsisId)?.sleeperId ?? null,
      offense_snaps: snap?.offenseSnaps ?? null, offense_pct: snap?.offensePct ?? null, st_snaps: snap?.stSnaps ?? null,
      stats: compactStats(w.stats), usage: { ...w.usage, ...(extra ?? {}) },
    });
  }

  const skill = new Set<string>(PLAYER_GAME_POSITIONS);
  for (const s of input.snaps) {
    if (!input.seasons.has(s.season) || s.gameType !== "REG" || !isRegWeek(s.week) || s.offenseSnaps <= 0) continue;
    const gsis = byPfr.get(s.pfrId);
    if (!gsis) continue;
    const key = `${s.season}|${s.week}|${gsis}`;
    if (out.has(key)) continue;
    const id = input.ids.get(gsis);
    const position = s.position && skill.has(s.position) ? s.position : id?.position && skill.has(id.position) ? id.position : null;
    if (!position) continue;
    out.set(key, {
      season: s.season, week: s.week, gsis_id: gsis, game_id: s.gameId, team: s.team, opponent: s.opponent, position,
      name: id?.name ?? s.name, sleeper_id: id?.sleeperId ?? null, offense_snaps: s.offenseSnaps, offense_pct: s.offensePct,
      st_snaps: s.stSnaps, stats: {}, usage: { ...(pbpBy.get(`${s.gameId}|${gsis}`) ?? {}) },
    });
  }
  return [...out.values()];
}

// ── nfl_team_games ───────────────────────────────────────────

export interface TeamGameRow {
  game_id: string; team: string; season: number; week: number; opponent: string; is_home: boolean;
  points_for: number | null; points_against: number | null; box: Record<string, number>; pbp: Record<string, number>;
}

/** Both teams' rows for each regular-season game that has a box score or play-by-play. */
export function buildTeamGameRows(input: {
  games: readonly NflGame[]; teamWeeks: readonly TeamWeek[]; pbpTeams: readonly TeamGamePbp[]; seasons: ReadonlySet<number>;
}): TeamGameRow[] {
  const box = new Map(input.teamWeeks.map((t) => [`${t.gameId}|${t.team}`, t.box]));
  const pbp = new Map(input.pbpTeams.map((t) => [`${t.gameId}|${t.team}`, t.stats]));
  const out: TeamGameRow[] = [];
  for (const g of input.games) {
    if (!input.seasons.has(g.season) || g.gameType !== "REG" || !isRegWeek(g.week)) continue;
    for (const home of [false, true]) {
      const team = home ? g.homeTeam : g.awayTeam, opp = home ? g.awayTeam : g.homeTeam;
      const b = box.get(`${g.gameId}|${team}`), p = pbp.get(`${g.gameId}|${team}`);
      if (!b && !p) continue;
      out.push({
        game_id: g.gameId, team, season: g.season, week: g.week, opponent: opp, is_home: home,
        points_for: home ? g.homeScore : g.awayScore, points_against: home ? g.awayScore : g.homeScore,
        box: b ?? {}, pbp: p ?? {},
      });
    }
  }
  return out;
}

// ── nfl_injury_reports ───────────────────────────────────────

export interface PracticeLogEntry { on: string; practice: string | null; report: string | null }

/** The practice log with today's statuses: appended when they changed, replacing an entry from the same day. */
export function mergePracticeLog(log: readonly PracticeLogEntry[] | null | undefined, on: string, practice: string | null, report: string | null): PracticeLogEntry[] {
  const list = [...(log ?? [])];
  const last = list[list.length - 1];
  if (last && last.practice === practice && last.report === report) return list;
  if (last && last.on === on) list.pop();
  list.push({ on, practice, report });
  return list;
}

export interface InjuryRow {
  season: number; week: number; gsis_id: string; team: string | null; position: string | null; name: string | null;
  sleeper_id: string | null; report_status: string | null; report_primary: string | null; report_secondary: string | null;
  practice_status: string | null; practice_primary: string | null; practice_secondary: string | null;
  practice_log: PracticeLogEntry[];
}

/**
 * The regular-season reports of the given seasons. `existingLogs` (key
 * season|week|gsis) are the saved practice logs; today's statuses are added
 * to them, so a week's Wednesday / Thursday / Friday pattern builds up as the
 * daily runs see nflverse's file change. Weeks before `logFromWeek` keep
 * their saved log as is (a finished week's file no longer changes), or an
 * empty one when first loaded (the days it changed weren't seen). Pass every
 * saved log of the season: a row upserted without its log would erase it.
 */
export function buildInjuryRows(input: {
  reports: readonly InjuryReport[]; ids: Map<string, PlayerIds>; seasons: ReadonlySet<number>;
  existingLogs: Map<string, PracticeLogEntry[]>; today: string; logFromWeek: { season: number; week: number } | null;
}): InjuryRow[] {
  const out = new Map<string, InjuryRow>();
  for (const r of input.reports) {
    if (!input.seasons.has(r.season) || (r.gameType != null && r.gameType !== "REG") || !isRegWeek(r.week)) continue;
    const key = `${r.season}|${r.week}|${r.gsisId}`;
    const saved = input.existingLogs.get(key) ?? null;
    const live = input.logFromWeek != null && r.season === input.logFromWeek.season && r.week >= input.logFromWeek.week;
    out.set(key, {
      season: r.season, week: r.week, gsis_id: r.gsisId, team: r.team, position: r.position, name: r.name,
      sleeper_id: input.ids.get(r.gsisId)?.sleeperId ?? null, report_status: r.reportStatus, report_primary: r.reportPrimary,
      report_secondary: r.reportSecondary, practice_status: r.practiceStatus, practice_primary: r.practicePrimary,
      practice_secondary: r.practiceSecondary,
      practice_log: live ? mergePracticeLog(saved, input.today, r.practiceStatus, r.reportStatus) : saved ?? [],
    });
  }
  return [...out.values()];
}

// ── nfl_depth_charts ─────────────────────────────────────────

export interface DepthChartRow {
  season: number; week: number; team: string; taken_at: string | null; chart: WeeklyDepthChart["chart"];
}

export const toDepthChartRows = (charts: readonly WeeklyDepthChart[], seasons: ReadonlySet<number>): DepthChartRow[] =>
  charts
    .filter((c) => seasons.has(c.season) && isRegWeek(c.week))
    .map((c) => ({ season: c.season, week: c.week, team: c.team, taken_at: c.takenAt, chart: c.chart }));

// ── Cron planning ────────────────────────────────────────────

/** Eastern hours the nflverse files are re-read (the PFF part runs every hour). */
export const NFLVERSE_HOURS_ET = [6, 18] as const;

/**
 * Weeks whose PFF game list should be read now: a regular-season week with a
 * game 36 h past kickoff and no PFF games saved yet. Newest first, at most
 * `limit` (one read each).
 */
export function pffWeeksToRegister(
  games: readonly { season: number; week: number; kickoffAt: number | null }[],
  registered: ReadonlySet<string>, now: number, firstReadAfterMs: number, limit: number
): { season: number; week: number }[] {
  const due = new Map<string, { season: number; week: number }>();
  for (const g of games) {
    if (!isRegWeek(g.week) || g.kickoffAt == null || now - g.kickoffAt < firstReadAfterMs) continue;
    const key = `${g.season}|${g.week}`;
    if (!registered.has(key)) due.set(key, { season: g.season, week: g.week });
  }
  return [...due.values()].sort((a, b) => b.season - a.season || b.week - a.week).slice(0, limit);
}

// ── nfl_pff_player_games ─────────────────────────────────────

export interface PffPlayerGameDbRow {
  pff_game_id: number; report: string; pff_player_id: number; season: number; week: number; team: string | null;
  gsis_id: string | null; name: string | null; position: string | null; stats: Record<string, number>;
}

export function toPffRows(
  game: { pffGameId: number; season: number; week: number }, report: string,
  rows: readonly PffPlayerGameRow[], byPff: Map<number, string>
): PffPlayerGameDbRow[] {
  const out = new Map<number, PffPlayerGameDbRow>();
  for (const r of rows) {
    out.set(r.playerId, {
      pff_game_id: game.pffGameId, report, pff_player_id: r.playerId, season: game.season, week: game.week,
      team: r.team, gsis_id: byPff.get(r.playerId) ?? null, name: r.name, position: r.position, stats: r.stats,
    });
  }
  return [...out.values()];
}
