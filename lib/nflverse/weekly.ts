// ============================================================
// nflverse weekly files → typed rows (prediction model stage 2)
// ============================================================
// One parser per nflverse file the model reads, all over NflverseTable
// (table.ts), so CSV and parquet read the same way:
//   stats_player_week   playerWeeksFromTable   per player-game stat line
//                       (Sleeper stat keys, as Sleeper scores them) + usage
//                       (targets, air yards, shares, EPA… as nflverse names)
//   stats_team_week     teamWeeksFromTable     per team-game box score
//   snap_counts         snapCountsFromTable    PFR snap counts (pfr ids)
//   roster_weekly       playerIdsFromRosters   gsis ↔ sleeper / pff / espn /
//                       pfr ids (players.csv has no sleeper_id; the weekly
//                       rosters do)
//   injuries            injuriesFromTable      weekly report + practice status
//   schedules/games     gamesFromTable         schedule, Vegas lines, rest,
//                       roof / surface / temp / wind, head coaches, QBs
//   depth_charts        weeklyDepthCharts      one chart per team-week: ESPN's
//                       daily snapshots (2025+) → the last one before the
//                       team's kickoff; the older weekly format as is
// Teams are stored in Sleeper's spelling (LA → LAR); game ids stay nflverse's.
// The season lines (lib/helpers/nflSeasonLines.ts) read playerWeeksFromTable.
// Pure.
// ============================================================

import { normalizeTeam } from "../helpers/teamCode";
import { cellInt, cellNum, cellStr, columnOrNull, type NflverseTable } from "./table";

// ── Player weeks ─────────────────────────────────────────────

export const PLAYER_GAME_POSITIONS = ["QB", "RB", "WR", "TE", "FB"] as const;

/** Sleeper stat key → nflverse weekly column. The order is the season lines' key order. */
export const SLEEPER_STAT_COLUMNS: Record<string, string> = {
  pass_yd: "passing_yards", pass_td: "passing_tds", pass_int: "passing_interceptions", pass_2pt: "passing_2pt_conversions",
  pass_cmp: "completions", pass_att: "attempts", pass_fd: "passing_first_downs", pass_sack: "sacks_suffered",
  pass_cmp_40p: "passing_40",
  rush_yd: "rushing_yards", rush_td: "rushing_tds", rush_att: "carries", rush_fd: "rushing_first_downs",
  rush_2pt: "rushing_2pt_conversions", rush_40p: "rushing_40",
  rec: "receptions", rec_yd: "receiving_yards", rec_td: "receiving_tds", rec_fd: "receiving_first_downs",
  rec_2pt: "receiving_2pt_conversions", rec_40p: "receiving_40",
  fum: "fumbles_total", fum_lost: "fumbles_lost_total",
};

/** Per-game bonuses: 1 when the game is at or past the line (Sleeper pays each one it hits). */
export const GAME_BONUSES: { key: string; at: number; of: (g: Record<string, number>) => number }[] = [
  { key: "bonus_pass_yd_300", at: 300, of: (g) => g.pass_yd },
  { key: "bonus_pass_yd_400", at: 400, of: (g) => g.pass_yd },
  { key: "bonus_pass_cmp_25", at: 25, of: (g) => g.pass_cmp },
  { key: "bonus_rush_yd_100", at: 100, of: (g) => g.rush_yd },
  { key: "bonus_rush_yd_200", at: 200, of: (g) => g.rush_yd },
  { key: "bonus_rush_att_20", at: 20, of: (g) => g.rush_att },
  { key: "bonus_rec_yd_100", at: 100, of: (g) => g.rec_yd },
  { key: "bonus_rec_yd_200", at: 200, of: (g) => g.rec_yd },
  { key: "bonus_rush_rec_yd_100", at: 100, of: (g) => g.rush_yd + g.rec_yd },
  { key: "bonus_rush_rec_yd_200", at: 200, of: (g) => g.rush_yd + g.rec_yd },
];

/** Every Sleeper key a player-game line carries (rec_tgt last; the season lines leave it out). */
export const PLAYER_GAME_STAT_KEYS: readonly string[] = [
  ...Object.keys(SLEEPER_STAT_COLUMNS), "pass_inc", "rec_10_19", ...GAME_BONUSES.map((b) => b.key), "rec_tgt",
];

/** Model inputs kept under nflverse's own names (not scored). */
export const USAGE_COLUMNS = [
  "targets", "target_share", "receiving_air_yards", "air_yards_share", "wopr", "racr",
  "receiving_yards_after_catch", "receiving_epa", "receiving_fumbles",
  "passing_air_yards", "passing_yards_after_catch", "passing_epa", "passing_cpoe", "pacr",
  "sack_yards_lost", "sack_fumbles", "sack_fumbles_lost",
  "rushing_epa", "rushing_fumbles", "rushing_10", "rushing_20", "receiving_10", "receiving_20", "passing_10", "passing_20",
] as const;

export interface PlayerWeek {
  gsisId: string;
  name: string | null;
  position: string;
  team: string | null;
  opponent: string | null;
  /** null only when the file has no such column (the season lines' tests). */
  season: number | null;
  week: number | null;
  seasonType: string | null;
  gameId: string | null;
  /** Every PLAYER_GAME_STAT_KEYS key, zeros included. */
  stats: Record<string, number>;
  /** USAGE_COLUMNS with a non-zero value. */
  usage: Record<string, number>;
}

/** Player-game rows of the given positions. Throws when the file has no player_id / position column. */
export function playerWeeksFromTable(t: NflverseTable, positions: readonly string[] = PLAYER_GAME_POSITIONS): PlayerWeek[] {
  const id = t.column("player_id"), pos = t.column("position");
  if (!id || !pos) throw new Error("nflverse weekly stats: no player_id / position column");
  const name = t.column("player_display_name") ?? columnOrNull(t, "player_name");
  const [team, opp, season, week, type, game] = ["team", "opponent_team", "season", "week", "season_type", "game_id"].map((c) => columnOrNull(t, c));
  const hasSeason = t.column("season") != null, hasWeek = t.column("week") != null, hasType = t.column("season_type") != null;
  const sums = Object.entries(SLEEPER_STAT_COLUMNS).map(([key, c]) => [key, columnOrNull(t, c)] as const);
  const targets = columnOrNull(t, "targets");
  const r10 = t.column("receiving_10"), r20 = t.column("receiving_20");
  const usage = USAGE_COLUMNS.map((c) => [c, columnOrNull(t, c)] as const);
  const keep = new Set(positions);

  const out: PlayerWeek[] = [];
  for (let i = 0; i < t.numRows; i++) {
    const p = cellStr(pos(i));
    if (!p || !keep.has(p)) continue;
    const gsis = cellStr(id(i));
    if (!gsis) continue;
    const g: Record<string, number> = {};
    for (const [key, read] of sums) g[key] = cellNum(read(i)) ?? 0;
    g.pass_inc = Math.max(0, g.pass_att - g.pass_cmp);
    g.rec_10_19 = r10 && r20 ? Math.max(0, (cellNum(r10(i)) ?? 0) - (cellNum(r20(i)) ?? 0)) : 0;
    for (const b of GAME_BONUSES) g[b.key] = b.of(g) >= b.at ? 1 : 0;
    g.rec_tgt = cellNum(targets(i)) ?? 0;
    const u: Record<string, number> = {};
    for (const [c, read] of usage) {
      const v = cellNum(read(i));
      if (v != null && v !== 0) u[c] = v;
    }
    out.push({
      gsisId: gsis, name: cellStr(name(i)), position: p,
      team: normalizeTeam(cellStr(team(i))), opponent: normalizeTeam(cellStr(opp(i))),
      season: hasSeason ? cellInt(season(i)) : null, week: hasWeek ? cellInt(week(i)) : null,
      seasonType: hasType ? cellStr(type(i)) : null, gameId: cellStr(game(i)),
      stats: g, usage: u,
    });
  }
  return out;
}

/** A stat line without its zeros (what the tables store; a missing key reads as 0). */
export function compactStats(stats: Record<string, number>, digits = 3): Record<string, number> {
  const out: Record<string, number> = {};
  const f = 10 ** digits;
  for (const [k, v] of Object.entries(stats)) {
    if (!Number.isFinite(v) || v === 0) continue;
    out[k] = Math.round(v * f) / f;
  }
  return out;
}

// ── Team weeks ───────────────────────────────────────────────

/** Team box-score columns kept (nflverse names). */
export const TEAM_BOX_COLUMNS = [
  "completions", "attempts", "passing_yards", "passing_tds", "passing_interceptions", "sacks_suffered", "sack_yards_lost",
  "sack_fumbles_lost", "passing_air_yards", "passing_yards_after_catch", "passing_first_downs", "passing_epa", "passing_cpoe",
  "passing_2pt_conversions", "carries", "rushing_yards", "rushing_tds", "rushing_fumbles_lost", "rushing_first_downs",
  "rushing_epa", "rushing_2pt_conversions", "receptions", "targets", "receiving_yards", "receiving_tds", "receiving_air_yards",
  "receiving_yards_after_catch", "receiving_fumbles_lost", "fumbles_lost_total", "def_sacks", "def_qb_hits",
  "def_interceptions", "def_pass_defended", "def_tds", "def_safeties", "special_teams_tds", "penalties", "penalty_yards",
  "fg_made", "fg_att", "pat_made", "pat_att",
] as const;

export interface TeamWeek {
  gameId: string;
  season: number;
  week: number;
  seasonType: string | null;
  team: string;
  opponent: string | null;
  box: Record<string, number>;
}

export function teamWeeksFromTable(t: NflverseTable): TeamWeek[] {
  const [game, season, week, type, team, opp] = ["game_id", "season", "week", "season_type", "team", "opponent_team"].map((c) => columnOrNull(t, c));
  const cols = TEAM_BOX_COLUMNS.map((c) => [c, columnOrNull(t, c)] as const);
  const out: TeamWeek[] = [];
  for (let i = 0; i < t.numRows; i++) {
    const gameId = cellStr(game(i)), tm = normalizeTeam(cellStr(team(i)));
    const s = cellInt(season(i)), w = cellInt(week(i));
    if (!gameId || !tm || s == null || w == null) continue;
    const box: Record<string, number> = {};
    for (const [c, read] of cols) {
      const v = cellNum(read(i));
      if (v != null && v !== 0) box[c] = Math.round(v * 1000) / 1000;
    }
    out.push({ gameId, season: s, week: w, seasonType: cellStr(type(i)), team: tm, opponent: normalizeTeam(cellStr(opp(i))), box });
  }
  return out;
}

// ── Snap counts ──────────────────────────────────────────────

export interface SnapCount {
  gameId: string;
  season: number;
  week: number;
  gameType: string | null;
  pfrId: string;
  name: string | null;
  position: string | null;
  team: string | null;
  opponent: string | null;
  offenseSnaps: number;
  offensePct: number;
  defenseSnaps: number;
  defensePct: number;
  stSnaps: number;
  stPct: number;
}

export function snapCountsFromTable(t: NflverseTable): SnapCount[] {
  const r = Object.fromEntries(
    ["game_id", "season", "week", "game_type", "pfr_player_id", "player", "position", "team", "opponent",
      "offense_snaps", "offense_pct", "defense_snaps", "defense_pct", "st_snaps", "st_pct"].map((c) => [c, columnOrNull(t, c)])
  );
  const out: SnapCount[] = [];
  for (let i = 0; i < t.numRows; i++) {
    const gameId = cellStr(r.game_id(i)), pfrId = cellStr(r.pfr_player_id(i));
    const season = cellInt(r.season(i)), week = cellInt(r.week(i));
    if (!gameId || !pfrId || season == null || week == null) continue;
    out.push({
      gameId, season, week, gameType: cellStr(r.game_type(i)), pfrId, name: cellStr(r.player(i)), position: cellStr(r.position(i)),
      team: normalizeTeam(cellStr(r.team(i))), opponent: normalizeTeam(cellStr(r.opponent(i))),
      offenseSnaps: cellInt(r.offense_snaps(i)) ?? 0, offensePct: cellNum(r.offense_pct(i)) ?? 0,
      defenseSnaps: cellInt(r.defense_snaps(i)) ?? 0, defensePct: cellNum(r.defense_pct(i)) ?? 0,
      stSnaps: cellInt(r.st_snaps(i)) ?? 0, stPct: cellNum(r.st_pct(i)) ?? 0,
    });
  }
  return out;
}

// ── Player ids (weekly rosters) ──────────────────────────────

export interface PlayerIds {
  gsisId: string;
  sleeperId: string | null;
  pffId: number | null;
  espnId: string | null;
  pfrId: string | null;
  name: string | null;
  position: string | null;
  team: string | null;
  birthDate: string | null;
  entryYear: number | null;
  rookieYear: number | null;
  draftNumber: number | null;
  draftClub: string | null;
  /** The roster week the name / team / position come from. */
  lastSeason: number | null;
  lastWeek: number | null;
}

const ID_TEXT = (v: unknown): string | null => {
  const s = cellStr(v);
  if (!s) return null;
  // Parquet / CSV can carry whole-number ids as "4307.0".
  return /^\d+\.0+$/.test(s) ? s.replace(/\.0+$/, "") : s;
};

/** One player's roster status in one regular-season week (the availability fit, stage 9). */
export interface RosterStatusRow {
  season: number;
  week: number;
  gsis_id: string;
  team: string | null;
  position: string | null;
  /** ACT (active roster), INA (game-day inactive), RES (IR / PUP / NFI…), CUT, DEV (practice squad), RET… */
  status: string | null;
  /** The league's transaction code: A01 active, I01 / I02 inactive, R01 IR, R48 IR to return, R04 PUP, P01 practice squad… */
  code: string | null;
}

/** Each QB / RB / WR / TE / FB's regular-season roster status by week (weekly rosters' status columns). */
export function rosterStatusFromTable(t: NflverseTable): RosterStatusRow[] {
  const r = Object.fromEntries(
    ["season", "week", "game_type", "gsis_id", "team", "position", "status", "status_description_abbr"].map((c) => [c, columnOrNull(t, c)])
  );
  const out: RosterStatusRow[] = [];
  for (let i = 0; i < t.numRows; i++) {
    const gsis = cellStr(r.gsis_id(i)), season = cellInt(r.season(i)), week = cellInt(r.week(i));
    const position = cellStr(r.position(i));
    if (!gsis || season == null || week == null || week < 1 || week > 18 || (cellStr(r.game_type(i)) ?? "REG") !== "REG") continue;
    if (!position || !["QB", "RB", "WR", "TE", "FB"].includes(position)) continue;
    out.push({
      season, week, gsis_id: gsis, team: normalizeTeam(cellStr(r.team(i))), position,
      status: cellStr(r.status(i)), code: cellStr(r.status_description_abbr(i)),
    });
  }
  return out;
}

/**
 * One entry per gsis id: its ids from any roster week (a later week's id wins,
 * a missing one doesn't erase an earlier one), its name / team / position from
 * its latest week. `into` merges more seasons into an existing map.
 */
export function playerIdsFromRosters(t: NflverseTable, into: Map<string, PlayerIds> = new Map()): Map<string, PlayerIds> {
  const r = Object.fromEntries(
    ["gsis_id", "sleeper_id", "pff_id", "espn_id", "pfr_id", "full_name", "position", "team", "birth_date", "entry_year",
      "rookie_year", "draft_number", "draft_club", "season", "week"].map((c) => [c, columnOrNull(t, c)])
  );
  for (let i = 0; i < t.numRows; i++) {
    const gsis = cellStr(r.gsis_id(i));
    if (!gsis) continue;
    const season = cellInt(r.season(i)), week = cellInt(r.week(i)) ?? 0;
    const prev = into.get(gsis);
    const later = !prev || (season ?? 0) * 100 + week >= (prev.lastSeason ?? 0) * 100 + (prev.lastWeek ?? 0);
    const pick = <T>(mine: T | null, theirs: T | null | undefined): T | null => (later ? mine ?? theirs ?? null : theirs ?? mine ?? null);
    const pff = cellInt(r.pff_id(i));
    into.set(gsis, {
      gsisId: gsis,
      sleeperId: pick(ID_TEXT(r.sleeper_id(i)), prev?.sleeperId),
      pffId: pick(pff, prev?.pffId),
      espnId: pick(ID_TEXT(r.espn_id(i)), prev?.espnId),
      pfrId: pick(cellStr(r.pfr_id(i)), prev?.pfrId),
      name: pick(cellStr(r.full_name(i)), prev?.name),
      position: pick(cellStr(r.position(i)), prev?.position),
      team: later ? normalizeTeam(cellStr(r.team(i))) : prev?.team ?? null,
      birthDate: pick(cellStr(r.birth_date(i))?.slice(0, 10) ?? null, prev?.birthDate),
      entryYear: pick(cellInt(r.entry_year(i)), prev?.entryYear),
      rookieYear: pick(cellInt(r.rookie_year(i)), prev?.rookieYear),
      draftNumber: pick(cellInt(r.draft_number(i)), prev?.draftNumber),
      draftClub: pick(normalizeTeam(cellStr(r.draft_club(i))), prev?.draftClub),
      lastSeason: later ? season : prev?.lastSeason ?? null,
      lastWeek: later ? week : prev?.lastWeek ?? null,
    });
  }
  return into;
}

// ── Injuries ─────────────────────────────────────────────────

export interface InjuryReport {
  season: number;
  week: number;
  gameType: string | null;
  team: string | null;
  gsisId: string;
  position: string | null;
  name: string | null;
  /** Out / Doubtful / Questionable, or null (no game status). */
  reportStatus: string | null;
  reportPrimary: string | null;
  reportSecondary: string | null;
  /** "Full Participation in Practice" / "Limited Participation in Practice" / "Did Not Participate In Practice" / null. */
  practiceStatus: string | null;
  practicePrimary: string | null;
  practiceSecondary: string | null;
}

export function injuriesFromTable(t: NflverseTable): InjuryReport[] {
  const r = Object.fromEntries(
    ["season", "week", "game_type", "team", "gsis_id", "position", "full_name", "report_status", "report_primary_injury",
      "report_secondary_injury", "practice_status", "practice_primary_injury", "practice_secondary_injury"].map((c) => [c, columnOrNull(t, c)])
  );
  const out: InjuryReport[] = [];
  for (let i = 0; i < t.numRows; i++) {
    const gsis = cellStr(r.gsis_id(i)), season = cellInt(r.season(i)), week = cellInt(r.week(i));
    if (!gsis || season == null || week == null) continue;
    out.push({
      season, week, gameType: cellStr(r.game_type(i)), team: normalizeTeam(cellStr(r.team(i))), gsisId: gsis,
      position: cellStr(r.position(i)), name: cellStr(r.full_name(i)),
      reportStatus: cellStr(r.report_status(i)), reportPrimary: cellStr(r.report_primary_injury(i)),
      reportSecondary: cellStr(r.report_secondary_injury(i)), practiceStatus: cellStr(r.practice_status(i)),
      practicePrimary: cellStr(r.practice_primary_injury(i)), practiceSecondary: cellStr(r.practice_secondary_injury(i)),
    });
  }
  return out;
}

// ── Schedule (games.csv) ─────────────────────────────────────

export interface NflGame {
  gameId: string;
  season: number;
  /** REG, WC, DIV, CON, SB. */
  gameType: string;
  week: number;
  /** Kickoff in UTC ms (gameday + gametime are Eastern), or null when the time isn't set. */
  kickoffAt: number | null;
  awayTeam: string;
  homeTeam: string;
  awayScore: number | null;
  homeScore: number | null;
  neutralSite: boolean;
  awayRest: number | null;
  homeRest: number | null;
  /** Home team's spread: positive = home favored (nflverse's sign). */
  spreadLine: number | null;
  totalLine: number | null;
  awayMoneyline: number | null;
  homeMoneyline: number | null;
  divGame: boolean | null;
  roof: string | null;
  surface: string | null;
  temp: number | null;
  wind: number | null;
  awayQbGsis: string | null;
  homeQbGsis: string | null;
  awayQbName: string | null;
  homeQbName: string | null;
  awayCoach: string | null;
  homeCoach: string | null;
  referee: string | null;
  stadiumId: string | null;
  stadium: string | null;
  pffGameId: number | null;
  espnGameId: string | null;
  pfrGameId: string | null;
}

const ET_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});
function easternWall(ms: number): number {
  const p = Object.fromEntries(ET_PARTS.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute));
}

/** An Eastern wall-clock date ("2026-12-03") and time ("20:15") → UTC ms. Null when unreadable. */
export function easternToUtc(date: string | null, time: string | null): number | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(date ?? "");
  if (!d) return null;
  const t = /^(\d{1,2}):(\d{2})/.exec(time ?? "") ?? ["", "0", "0"];
  const wall = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2]));
  // The wall time read as UTC is off by the Eastern offset; correct twice for DST edges.
  let guess = wall + (wall - easternWall(wall));
  guess += wall - easternWall(guess);
  return guess;
}

const flag = (v: unknown): boolean | null => {
  const n = cellNum(v);
  return n == null ? null : n !== 0;
};

/** Games of the given seasons (all when omitted). */
export function gamesFromTable(t: NflverseTable, seasons?: ReadonlySet<number>): NflGame[] {
  const r = Object.fromEntries(
    ["game_id", "season", "game_type", "week", "gameday", "gametime", "away_team", "home_team", "away_score", "home_score",
      "location", "away_rest", "home_rest", "spread_line", "total_line", "away_moneyline", "home_moneyline", "div_game", "roof",
      "surface", "temp", "wind", "away_qb_id", "home_qb_id", "away_qb_name", "home_qb_name", "away_coach", "home_coach", "referee",
      "stadium_id", "stadium", "pff", "espn", "pfr"].map((c) => [c, columnOrNull(t, c)])
  );
  const out: NflGame[] = [];
  for (let i = 0; i < t.numRows; i++) {
    const season = cellInt(r.season(i));
    if (season == null || (seasons && !seasons.has(season))) continue;
    const gameId = cellStr(r.game_id(i)), week = cellInt(r.week(i));
    const away = normalizeTeam(cellStr(r.away_team(i))), home = normalizeTeam(cellStr(r.home_team(i)));
    if (!gameId || week == null || !away || !home) continue;
    out.push({
      gameId, season, gameType: cellStr(r.game_type(i)) ?? "REG", week,
      kickoffAt: easternToUtc(cellStr(r.gameday(i)), cellStr(r.gametime(i))),
      awayTeam: away, homeTeam: home, awayScore: cellInt(r.away_score(i)), homeScore: cellInt(r.home_score(i)),
      neutralSite: cellStr(r.location(i)) === "Neutral",
      awayRest: cellInt(r.away_rest(i)), homeRest: cellInt(r.home_rest(i)),
      spreadLine: cellNum(r.spread_line(i)), totalLine: cellNum(r.total_line(i)),
      awayMoneyline: cellInt(r.away_moneyline(i)), homeMoneyline: cellInt(r.home_moneyline(i)),
      divGame: flag(r.div_game(i)), roof: cellStr(r.roof(i)), surface: cellStr(r.surface(i)),
      temp: cellInt(r.temp(i)), wind: cellInt(r.wind(i)),
      awayQbGsis: cellStr(r.away_qb_id(i)), homeQbGsis: cellStr(r.home_qb_id(i)),
      awayQbName: cellStr(r.away_qb_name(i)), homeQbName: cellStr(r.home_qb_name(i)),
      awayCoach: cellStr(r.away_coach(i)), homeCoach: cellStr(r.home_coach(i)), referee: cellStr(r.referee(i)),
      stadiumId: cellStr(r.stadium_id(i)), stadium: cellStr(r.stadium(i)),
      pffGameId: cellInt(r.pff(i)), espnGameId: ID_TEXT(r.espn(i)), pfrGameId: cellStr(r.pfr(i)),
    });
  }
  return out;
}

// ── Depth charts ─────────────────────────────────────────────

export interface DepthChartEntry {
  name: string | null;
  gsis: string | null;
  espn: string | null;
  /** ESPN's formation group ("3WR 1TE", "Base 4-3 D") or the older files' "Offense" / "Defense". */
  group: string | null;
  /** Spot: WR / LT / QB / LCB / NB… (older files: depth_position, e.g. LWR, RCB). */
  pos: string | null;
  /** ESPN's slot within the group (the three WR spots are slots 1, 2 and 8); null in the older files. */
  slot: number | null;
  /** 1 = starter. */
  rank: number | null;
}

export interface WeeklyDepthChart {
  season: number;
  week: number;
  team: string;
  /** The ESPN snapshot used (ISO), or null for the older weekly files. */
  takenAt: string | null;
  chart: DepthChartEntry[];
}

const SPECIAL_TEAMS = /special teams/i;

/**
 * One chart per team-week. ESPN's daily snapshots (a `dt` column, 2025+): the
 * last snapshot at or before the team's kickoff that week (a game still ahead
 * gets the latest). Older files (a `week` column, ≤ 2024): that week's rows.
 * Either way only team-weeks with a game in `games` get a chart (no byes; the
 * 2018 file has "REG" rows for a week 18 that season didn't have). Special
 * teams are left out; weeks without a snapshot before kickoff (the file
 * starts later) get none.
 */
export function weeklyDepthCharts(t: NflverseTable, games: readonly NflGame[]): WeeklyDepthChart[] {
  const dt = t.column("dt");
  return dt ? espnDepthCharts(t, dt, games) : legacyDepthCharts(t, games);
}

function espnDepthCharts(t: NflverseTable, dt: (i: number) => unknown, games: readonly NflGame[]): WeeklyDepthChart[] {
  const team = columnOrNull(t, "team"), grp = columnOrNull(t, "pos_grp");
  // Pass 1: each team's snapshot times (ISO strings sort by time).
  const times = new Map<string, Set<string>>();
  for (let i = 0; i < t.numRows; i++) {
    const tm = normalizeTeam(cellStr(team(i))), at = cellStr(dt(i));
    if (!tm || !at) continue;
    let s = times.get(tm);
    if (!s) times.set(tm, (s = new Set()));
    s.add(at);
  }
  // The snapshot each team-game reads (several weeks can share one: a bye, an early file).
  type Want = { season: number; week: number; team: string; takenAt: string };
  const sorted = new Map([...times].map(([tm, s]) => [tm, [...s].sort()]));
  const byTeamTime = new Map<string, Want[]>();
  for (const g of games) {
    for (const tm of [g.awayTeam, g.homeTeam]) {
      const list = sorted.get(tm) ?? [];
      const before = g.kickoffAt == null ? list : list.filter((x) => Date.parse(x) <= (g.kickoffAt as number));
      const takenAt = before[before.length - 1];
      if (!takenAt) continue;
      const k = `${tm}|${takenAt}`;
      byTeamTime.set(k, [...(byTeamTime.get(k) ?? []), { season: g.season, week: g.week, team: tm, takenAt }]);
    }
  }
  // Pass 2: only the rows of the chosen snapshots.
  const charts = new Map<string, WeeklyDepthChart>();
  const read = entryReaders(t);
  for (let i = 0; i < t.numRows; i++) {
    const tm = normalizeTeam(cellStr(team(i))), at = cellStr(dt(i));
    if (!tm || !at) continue;
    const targets = byTeamTime.get(`${tm}|${at}`);
    if (!targets || SPECIAL_TEAMS.test(cellStr(grp(i)) ?? "")) continue;
    const entry = read(i);
    for (const w of targets) {
      const key = `${w.season}|${w.week}|${tm}`;
      let c = charts.get(key);
      if (!c) charts.set(key, (c = { season: w.season, week: w.week, team: tm, takenAt: at, chart: [] }));
      c.chart.push(entry);
    }
  }
  return [...charts.values()];
}

function entryReaders(t: NflverseTable): (i: number) => DepthChartEntry {
  const r = Object.fromEntries(
    ["player_name", "gsis_id", "espn_id", "pos_grp", "pos_abb", "pos_slot", "pos_rank"].map((c) => [c, columnOrNull(t, c)])
  );
  return (i) => ({
    name: cellStr(r.player_name(i)), gsis: cellStr(r.gsis_id(i)), espn: ID_TEXT(r.espn_id(i)),
    group: cellStr(r.pos_grp(i)), pos: cellStr(r.pos_abb(i)), slot: cellInt(r.pos_slot(i)), rank: cellInt(r.pos_rank(i)),
  });
}

function legacyDepthCharts(t: NflverseTable, games: readonly NflGame[]): WeeklyDepthChart[] {
  const r = Object.fromEntries(
    ["season", "week", "club_code", "game_type", "depth_team", "formation", "gsis_id", "depth_position", "position", "full_name"]
      .map((c) => [c, columnOrNull(t, c)])
  );
  const played = new Set(games.flatMap((g) => [`${g.season}|${g.week}|${g.awayTeam}`, `${g.season}|${g.week}|${g.homeTeam}`]));
  const charts = new Map<string, WeeklyDepthChart>();
  for (let i = 0; i < t.numRows; i++) {
    const season = cellInt(r.season(i)), week = cellInt(r.week(i)), tm = normalizeTeam(cellStr(r.club_code(i)));
    const formation = cellStr(r.formation(i)), gameType = cellStr(r.game_type(i));
    if (season == null || week == null || !tm || SPECIAL_TEAMS.test(formation ?? "") || (gameType != null && gameType !== "REG")) continue;
    const key = `${season}|${week}|${tm}`;
    if (!played.has(key)) continue;
    let c = charts.get(key);
    if (!c) charts.set(key, (c = { season, week, team: tm, takenAt: null, chart: [] }));
    c.chart.push({
      name: cellStr(r.full_name(i)), gsis: cellStr(r.gsis_id(i)), espn: null, group: formation,
      pos: cellStr(r.depth_position(i)) ?? cellStr(r.position(i)), slot: null, rank: cellInt(r.depth_team(i)),
    });
  }
  return [...charts.values()];
}
