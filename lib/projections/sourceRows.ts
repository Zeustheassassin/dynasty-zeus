// ============================================================
// Projection sources → one row shape (stage 1 of the 2026-11-29
// prediction-model plan: save every source's weekly projections).
// ============================================================
// Pure parsing and mapping, shared by the projection-snapshot cron and the
// FantasyPros proxy. Every source's stat line is written in Sleeper's stat
// keys (pass_yd, rec, rush_att, ...), so computeLeagueFpts can score any of
// them with any league's rules later.
//
//   Sleeper (RotoWire)  full stat line, Sleeper ids
//   FantasyPros         consensus stat line + PPR points; past weeks too
//   ESPN                stat line + ESPN's own points; past weeks too
//   numberFire          stat line + its points; the current week only
// ============================================================

import { normalizeProjName } from "../helpers/scoring";
import { fantasySkillPosition } from "../helpers/playerPosition";
import type { TeamGameState } from "../types";

export const PROJECTION_SOURCES = ["sleeper", "fantasypros", "numberfire", "espn"] as const;
export type ProjectionSource = (typeof PROJECTION_SOURCES)[number];

const SKILL = ["QB", "RB", "WR", "TE"] as const;
const isSkill = (pos: string) => (SKILL as readonly string[]).includes(pos);

/** One player's projection from one source. */
export interface SourceProjectionRow {
  source: ProjectionSource;
  name: string;
  position: string;
  team: string | null;
  /** Filled by matchSleeperIds (Sleeper's own rows carry it). Null = no match. */
  sleeperId: string | null;
  /** The source's own points (FantasyPros: PPR; numberFire and ESPN: their default scoring;
   *  Sleeper: none). The stat line is what gets scored. */
  fpts: number | null;
  stats: Record<string, number>;
}

/** Keys that are rankings, draft position or a pre-scored total, not a stat. */
const NOT_A_STAT = /^(pts_|adp_|pos_adp_|rank_|pos_rank_)/;

/** Keeps finite non-zero stats, rounded to 3 decimals, minus rankings and pre-scored totals. */
export function cleanStatLine(stats: Record<string, unknown> | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  if (!stats) return out;
  for (const [key, raw] of Object.entries(stats)) {
    if (NOT_A_STAT.test(key)) continue;
    const value = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
    if (!Number.isFinite(value)) continue;
    const rounded = Math.round(value * 1000) / 1000;
    if (rounded !== 0) out[key] = rounded;
  }
  return out;
}

/** True when the line projects any real work (an attempt, a target, a catch or yards). Sleeper
 *  lists ~1,700 players a week, most with nothing projected. */
export function hasProjectedVolume(stats: Record<string, number>): boolean {
  return ["pass_att", "rush_att", "rec_tgt", "rec", "pass_yd", "rush_yd", "rec_yd"].some((k) => (stats[k] ?? 0) > 0);
}

const TEAM_ALIASES: Record<string, string> = { JAC: "JAX", WSH: "WAS", LA: "LAR", OAK: "LV", SD: "LAC", STL: "LAR" };
/** A team code in Sleeper's spelling. */
export const normalizeTeam = (team: string | null | undefined): string | null => {
  if (!team) return null;
  const upper = team.trim().toUpperCase();
  if (!upper || upper === "FA") return null;
  return TEAM_ALIASES[upper] ?? upper;
};

// ── Sleeper ──────────────────────────────────────────────────

export interface SleeperProjectionItem {
  player_id?: string | number;
  player?: { position?: string; fantasy_positions?: string[]; first_name?: string; last_name?: string };
  team?: string | null;
  stats?: Record<string, unknown>;
}

export function mapSleeperProjections(items: readonly SleeperProjectionItem[]): SourceProjectionRow[] {
  const rows: SourceProjectionRow[] = [];
  for (const item of items) {
    const position = fantasySkillPosition(item.player?.position, item.player?.fantasy_positions);
    if (!isSkill(position) || item.player_id == null) continue;
    const stats = cleanStatLine(item.stats);
    if (!hasProjectedVolume(stats)) continue;
    rows.push({
      source: "sleeper",
      name: `${item.player?.first_name ?? ""} ${item.player?.last_name ?? ""}`.trim(),
      position,
      team: normalizeTeam(item.team ?? null),
      sleeperId: String(item.player_id),
      fpts: null,
      stats,
    });
  }
  return rows;
}

// ── FantasyPros ──────────────────────────────────────────────
// Since FantasyPros' redesign (seen 2026-11-29) the page carries its table as JSON
// ("table": {"fields": [...], "rows": [...]}) instead of <tr class="mpb-player-…"> rows.

const FANTASYPROS_KEYS: Record<string, string> = {
  pass_att: "pass_att", pass_cmp: "pass_cmp", pass_yds: "pass_yd", pass_tds: "pass_td", pass_ints: "pass_int",
  rush_att: "rush_att", rush_yds: "rush_yd", rush_tds: "rush_td",
  rec_att: "rec", rec_yds: "rec_yd", rec_tds: "rec_td",
  fumbles: "fum_lost", // the FL column: fumbles lost
};

/** The JSON array that starts at `start` (an index of "["), read with string escapes respected. */
function sliceJsonArray(text: string, start: number): string | null {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === "\"") inString = false;
      continue;
    }
    if (ch === "\"") inString = true;
    else if (ch === "[" || ch === "{") depth++;
    else if (ch === "]" || ch === "}") {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

interface FantasyProsRawRow {
  player?: { name?: string; team?: string };
  fpts?: number;
  [key: string]: unknown;
}

/** One FantasyPros projections page (one position) → rows. Empty when the page has none yet
 *  ("Not enough sources to calculate…") or its layout changed again. */
export function parseFantasyProsPage(html: string, position: string): SourceProjectionRow[] {
  const tableAt = html.indexOf("\"table\":{\"fields\"");
  if (tableAt < 0) return [];
  const rowsKey = html.indexOf("\"rows\":[", tableAt);
  if (rowsKey < 0) return [];
  const json = sliceJsonArray(html, rowsKey + "\"rows\":".length);
  if (!json) return [];
  let raw: FantasyProsRawRow[];
  try {
    raw = JSON.parse(json);
  } catch {
    return [];
  }
  const pos = position.toUpperCase();
  const rows: SourceProjectionRow[] = [];
  for (const entry of Array.isArray(raw) ? raw : []) {
    const name = entry?.player?.name?.trim();
    if (!name) continue;
    const mapped: Record<string, unknown> = {};
    for (const [from, to] of Object.entries(FANTASYPROS_KEYS)) mapped[to] = entry[from];
    const fpts = typeof entry.fpts === "number" && Number.isFinite(entry.fpts) ? Math.round(entry.fpts * 100) / 100 : null;
    rows.push({ source: "fantasypros", name, position: pos, team: normalizeTeam(entry.player?.team), sleeperId: null, fpts, stats: cleanStatLine(mapped) });
  }
  return rows;
}

// ── numberFire (FanDuel Research GraphQL) ────────────────────

export const NUMBERFIRE_QUERY = `
  query GetProjections($input: ProjectionsInput!) {
    getProjections(input: $input) {
      ... on NflSkill {
        player { name position }
        team { abbreviation }
        fantasy
        completionsAttempts passingYards passingTouchdowns interceptionsThrown sacks
        rushingAttempts rushingYards rushingTouchdowns
        receptions targets receivingYards receivingTouchdowns
        fumLost tpcP tpcR tpcV fortyPass fortyRush fortyRec
      }
    }
  }
`;

export interface NumberFireRaw {
  player?: { name?: string; position?: string };
  team?: { abbreviation?: string };
  fantasy?: number | null;
  completionsAttempts?: string | null;
  [key: string]: unknown;
}

const NUMBERFIRE_KEYS: Record<string, string> = {
  passingYards: "pass_yd", passingTouchdowns: "pass_td", interceptionsThrown: "pass_int", sacks: "pass_sack",
  rushingAttempts: "rush_att", rushingYards: "rush_yd", rushingTouchdowns: "rush_td",
  receptions: "rec", targets: "rec_tgt", receivingYards: "rec_yd", receivingTouchdowns: "rec_td",
  fumLost: "fum_lost",
  // Two-point conversions: P passing, R rushing, V receiving (QBs carry P, backs R and V).
  tpcP: "pass_2pt", tpcR: "rush_2pt", tpcV: "rec_2pt",
  fortyPass: "pass_cmp_40p", fortyRush: "rush_40p", fortyRec: "rec_40p",
};

export function mapNumberFireProjections(raw: readonly NumberFireRaw[]): SourceProjectionRow[] {
  const rows: SourceProjectionRow[] = [];
  for (const entry of raw) {
    const position = entry.player?.position ?? "";
    const name = entry.player?.name?.trim();
    if (!name || !isSkill(position)) continue;
    const mapped: Record<string, unknown> = {};
    for (const [from, to] of Object.entries(NUMBERFIRE_KEYS)) mapped[to] = entry[from];
    // "24.73/33.09" = completions / attempts.
    const [cmp, att] = String(entry.completionsAttempts ?? "").split("/").map(Number);
    mapped.pass_cmp = cmp;
    mapped.pass_att = att;
    const stats = cleanStatLine(mapped);
    const fpts = typeof entry.fantasy === "number" && Number.isFinite(entry.fantasy) ? entry.fantasy : null;
    if (!hasProjectedVolume(stats) && !(fpts && fpts > 0)) continue;
    rows.push({ source: "numberfire", name, position, team: normalizeTeam(entry.team?.abbreviation), sleeperId: null, fpts, stats });
  }
  return rows;
}

/** numberFire only serves "this week", and it rolls over to the new week a day or two after
 *  Monday night. Its projections are stale when most players it shares with the previous week's
 *  saved numbers read exactly the same. */
export function isStaleNumberFire(
  current: readonly SourceProjectionRow[],
  previousWeek: readonly SourceProjectionRow[]
): boolean {
  const prior = new Map(previousWeek.map((row) => [`${row.name}|${row.position}`, row.fpts]));
  let shared = 0;
  let same = 0;
  for (const row of current) {
    const key = `${row.name}|${row.position}`;
    if (!prior.has(key) || row.fpts == null) continue;
    shared++;
    if (prior.get(key) === row.fpts) same++;
  }
  return shared >= 20 && same / shared >= 0.9;
}

// ── ESPN ─────────────────────────────────────────────────────

/** ESPN stat ids → Sleeper keys. Ids per ESPN's fantasy API (the app's ESPN proxy reads the
 *  scoring subset); checked against real rows 2026-11-29. */
export const ESPN_STAT_KEYS: Record<string, string> = {
  "0": "pass_att", "1": "pass_cmp", "3": "pass_yd", "4": "pass_td", "19": "pass_2pt", "20": "pass_int",
  "23": "rush_att", "24": "rush_yd", "25": "rush_td", "26": "rush_2pt",
  "53": "rec", "58": "rec_tgt", "42": "rec_yd", "43": "rec_td", "44": "rec_2pt",
  "72": "fum_lost",
};

export const ESPN_POSITIONS: Record<number, string> = { 1: "QB", 2: "RB", 3: "WR", 4: "TE" };

export interface EspnPlayerRaw {
  fullName?: string;
  defaultPositionId?: number;
  stats?: Array<{ scoringPeriodId?: number; seasonId?: number; statSourceId?: number; appliedTotal?: number; stats?: Record<string, number> }>;
}

/** ESPN players (kona_player_info) → that week's projection rows (statSourceId 1). */
export function mapEspnProjections(players: readonly EspnPlayerRaw[], season: number, week: number): SourceProjectionRow[] {
  const rows: SourceProjectionRow[] = [];
  for (const p of players) {
    const position = ESPN_POSITIONS[p?.defaultPositionId ?? -1];
    const name = p?.fullName?.trim();
    if (!position || !name) continue;
    const block = (p.stats ?? []).find((s) => s.statSourceId === 1 && s.seasonId === season && s.scoringPeriodId === week);
    if (!block?.stats) continue;
    const mapped: Record<string, unknown> = {};
    for (const [id, key] of Object.entries(ESPN_STAT_KEYS)) mapped[key] = block.stats[id];
    const stats = cleanStatLine(mapped);
    if (!hasProjectedVolume(stats)) continue;
    const fpts = typeof block.appliedTotal === "number" && Number.isFinite(block.appliedTotal) ? Math.round(block.appliedTotal * 100) / 100 : null;
    rows.push({ source: "espn", name, position, team: null, sleeperId: null, fpts, stats });
  }
  return rows;
}

// ── Matching names to Sleeper ids ────────────────────────────

export interface MatchablePlayer {
  player_id: string;
  full_name?: string | null;
  position?: string | null;
  fantasy_positions?: string[] | null;
  team?: string | null;
  active?: boolean | null;
}

/** Fills sleeperId on rows that lack it: name + position first (on a tie, the player on the row's
 *  team, then an active player on a team), then name alone when only one player has the name. */
export function matchSleeperIds(rows: SourceProjectionRow[], players: Record<string, MatchablePlayer>): { matched: number; unmatched: number } {
  const byNamePos = new Map<string, MatchablePlayer[]>();
  const byName = new Map<string, MatchablePlayer[]>();
  const add = (map: Map<string, MatchablePlayer[]>, key: string, p: MatchablePlayer) => {
    const list = map.get(key);
    if (!list) map.set(key, [p]);
    else if (!list.includes(p)) list.push(p);
  };
  for (const p of Object.values(players)) {
    const position = fantasySkillPosition(p.position, p.fantasy_positions);
    if (!isSkill(position) || !p.full_name) continue;
    const parts = p.full_name.split(" ");
    const keys = [normalizeProjName(p.full_name)];
    if (parts.length >= 2) keys.push(normalizeProjName(parts[0][0] + parts.slice(1).join("")));
    for (const key of keys) {
      if (!key) continue;
      add(byNamePos, `${key}|${position}`, p);
      add(byName, key, p);
    }
  }
  const pick = (list: MatchablePlayer[] | undefined, team: string | null): MatchablePlayer | null => {
    if (!list || list.length === 0) return null;
    if (list.length === 1) return list[0];
    const onTeam = team ? list.filter((p) => normalizeTeam(p.team) === team) : [];
    if (onTeam.length === 1) return onTeam[0];
    const rostered = list.filter((p) => p.active && p.team);
    return rostered.length === 1 ? rostered[0] : null;
  };
  let matched = 0;
  let unmatched = 0;
  for (const row of rows) {
    if (row.sleeperId) { matched++; continue; }
    const key = normalizeProjName(row.name);
    const hit = pick(byNamePos.get(`${key}|${row.position}`), row.team)
      ?? ((byName.get(key)?.length ?? 0) === 1 ? byName.get(key)![0] : null);
    if (hit) {
      row.sleeperId = hit.player_id;
      if (!row.team) row.team = normalizeTeam(hit.team);
      matched++;
    } else unmatched++;
  }
  return { matched, unmatched };
}

// ── When to save ─────────────────────────────────────────────

/** Days and the Eastern-time hours of the routine saves: Tuesday, Wednesday, Friday and Sunday
 *  mornings. The cron runs hourly at :40, and the label keeps it to one save a day. */
export const ROUTINE_DAYS = ["Tue", "Wed", "Fri", "Sun"] as const;
export const ROUTINE_HOURS_ET = [7, 8] as const;
/** Days the finished week's real stats are pulled again (Sleeper applies stat corrections). */
export const ACTUALS_DAYS = ["Tue", "Wed", "Fri"] as const;
/** A pre-kickoff save happens when a kickoff is this far ahead (after inactives, ~90 min before). */
export const PRE_KICKOFF_MIN_MS = 5 * 60_000;
export const PRE_KICKOFF_MAX_MS = 65 * 60_000;

const ET = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", weekday: "short", hour: "numeric", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
});

/** Weekday ("Tue"), hour (0–23) and date (YYYY-MM-DD) in Eastern time. */
export function easternClock(now: number): { weekday: string; hour: number; date: string } {
  const parts = Object.fromEntries(ET.formatToParts(new Date(now)).map((p) => [p.type, p.value]));
  return { weekday: parts.weekday, hour: Number(parts.hour) % 24, date: `${parts.year}-${parts.month}-${parts.day}` };
}

/** Distinct kickoff times still ahead in a week's schedule (team → game state), earliest first. */
export function upcomingKickoffs(schedule: Record<string, TeamGameState>): number[] {
  const times = new Set<number>();
  for (const game of Object.values(schedule)) {
    if (game?.state === "Upcoming" && Number.isFinite(game.kickoffAt) && game.status !== "postponed") times.add(game.kickoffAt);
  }
  return [...times].sort((a, b) => a - b);
}

export interface SnapshotPlan {
  /** Label of the save to make now, or null. */
  label: string | null;
  kind: "routine" | "pre_kickoff" | null;
  /** The kickoff a pre-kickoff save is for. */
  windowKickoffAt: number | null;
  /** Pull the finished week's real stats on this run. */
  pullActuals: boolean;
}

/** What this hourly run should do for the week whose games are next (`existingLabels` = the
 *  labels already saved for that week). */
export function planSnapshotRun(now: number, schedule: Record<string, TeamGameState>, existingLabels: ReadonlySet<string>): SnapshotPlan {
  const clock = easternClock(now);
  const routineHour = (ROUTINE_HOURS_ET as readonly number[]).includes(clock.hour);
  const pullActuals = routineHour && (ACTUALS_DAYS as readonly string[]).includes(clock.weekday);
  const next = upcomingKickoffs(schedule).find((t) => t - now > PRE_KICKOFF_MIN_MS && t - now <= PRE_KICKOFF_MAX_MS);
  if (next != null) {
    const label = `pre_kickoff:${new Date(next).toISOString()}`;
    if (!existingLabels.has(label)) return { label, kind: "pre_kickoff", windowKickoffAt: next, pullActuals };
  }
  if (routineHour && (ROUTINE_DAYS as readonly string[]).includes(clock.weekday) && upcomingKickoffs(schedule).length > 0) {
    const label = `routine:${clock.date}`;
    if (!existingLabels.has(label)) return { label, kind: "routine", windowKickoffAt: null, pullActuals };
  }
  return { label: null, kind: null, windowKickoffAt: null, pullActuals };
}

/** Actual stats worth keeping: a skill player who played (gp) or recorded anything. */
export function cleanActualLine(stats: Record<string, unknown> | null | undefined): Record<string, number> | null {
  const line = cleanStatLine(stats);
  return Object.keys(line).length > 0 ? line : null;
}
