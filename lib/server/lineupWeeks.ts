// ============================================================
// Lineups set, week by week — SERVER-ONLY (Grades v2, site revamp R7,
// migration 126).
// ============================================================
// league_lineup_weeks holds one row per league and finished regular-season
// week: for every team, how many starting slots were dead (empty, or a player
// who did not play) and how many of those a bench player could have filled
// (lib/helpers/owners/lineupMarks.ts). A finished week never changes, so a row
// is written once and only missing weeks are read from Sleeper: one matchups
// call a league-week, one stats call a week, one rosters call a league, and
// the player directory once (positions), all behind the caller's pacer.
//
// Rows belong to the account (RLS) and are written through the caller's own
// session, like the saved sims. They carry the league's chain id (R4's rule),
// so an owner's lineups follow the league through a renewal.
//
// Until migration 126 is applied the first read fails: nothing is fetched from
// Sleeper and `table: false` comes back, so the grade simply has no lineup
// part yet.
// ============================================================
import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "@/lib/logger";
import { withConcurrency } from "@/lib/concurrency";
import { SLEEPER_BASE_URL, SLEEPER_PLAYERS_TIMEOUT_MS } from "@/lib/constants";
import { fantasySkillPosition } from "@/lib/helpers/playerPosition";
import { finishedLineupWeeks, lineupWeekMarks, weekStatReads, type LineupWeekMark, type LineupWeekMatchup } from "@/lib/helpers/owners/lineupMarks";
import type { SleeperLeague, SleeperNFLState, SleeperRoster } from "@/lib/types";

const log = logger("lib/server/lineupWeeks");

export const LINEUP_WEEKS_TABLE = "league_lineup_weeks";
const LEAGUE_CONCURRENCY = 4;
const WRITE_CHUNK = 100;
const READ_PAGE = 1000;

export type LineupPacedFetch = <T>(url: string, timeoutMs?: number) => Promise<T | null>;

export interface LineupWeekRow {
  user_id: string;
  league_id: string;
  chain_id: string;
  season: string;
  week: number;
  marks: LineupWeekMark[];
  computed_at: string;
}

export interface FillLineupWeeksInput {
  /** The caller's own session. */
  db: SupabaseClient;
  userId: string;
  leagues: readonly SleeperLeague[];
  /** The chain ids of the leagues with weeks to read (asked only when there are some); a league with none is left
   *  for a later call. */
  chainIds: (leagueIds: string[]) => Promise<Map<string, string>>;
  nflState: Pick<SleeperNFLState, "season" | "season_type" | "week">;
  paced: LineupPacedFetch;
  /** No new league starts after this moment. */
  stopStartingAt: number;
}

export interface FillLineupWeeksReport {
  /** False until migration 126 is applied (or the table can't be read). */
  table: boolean;
  /** League-weeks written this call. */
  added: number;
  /** League-weeks still missing (out of time, Sleeper failed, or no chain id yet). */
  pending: number;
}

export type WeekStats = Record<string, { gp?: number | null; off_snp?: number | null } | null>;
type PlayerDirectory = Record<string, { position?: string; fantasy_positions?: string[] } | null>;

/** Each player's fantasy position from Sleeper's directory (a two-way player listed on defense plays his fantasy
 *  position; a team defense's id is its abbreviation). Null when the directory can't be read. */
export async function loadPositionOf(paced: LineupPacedFetch): Promise<((id: string) => string | null) | null> {
  const directory = await paced<PlayerDirectory>(`${SLEEPER_BASE_URL}/players/nfl`, SLEEPER_PLAYERS_TIMEOUT_MS);
  if (!directory) return null;
  return (id: string): string | null => {
    const p = directory[id];
    if (!p) return /^[A-Z]{2,3}$/.test(id) ? "DEF" : null;
    return fantasySkillPosition(p.position, p.fantasy_positions) || null;
  };
}

/** Who played, by season and week, fetched once however many leagues need the week. */
export function weekStatsReader(paced: LineupPacedFetch): (season: string, week: number) => Promise<WeekStats | null> {
  const statsOf = new Map<string, Promise<WeekStats | null>>();
  return (season, week) => {
    const key = `${season}|${week}`;
    let hit = statsOf.get(key);
    if (!hit) {
      hit = paced<WeekStats>(`${SLEEPER_BASE_URL}/stats/nfl/regular/${season}/${week}`);
      statsOf.set(key, hit);
    }
    return hit;
  };
}

export interface ReadLineupWeeksInput {
  league: Pick<SleeperLeague, "league_id" | "season" | "roster_positions">;
  /** The finished weeks to read. */
  weeks: readonly number[];
  /** The league's rosters (who owns each team, and its taxi squad). */
  rosters: readonly Pick<SleeperRoster, "roster_id" | "owner_id" | "taxi">[];
  paced: LineupPacedFetch;
  weekStats: (season: string, week: number) => Promise<WeekStats | null>;
  positionOf: (id: string) => string | null;
  /** Weeks read at once (default 1: one after another). */
  concurrency?: number;
  /** Called as each week is settled, read or not (the fill counts a league's progress with it). */
  onWeek?: (week: number, read: boolean) => void;
}

/**
 * One league's finished weeks → each team's lineup marks. A week with no matchups or no stats (Sleeper failed, or
 * the week isn't posted yet) is left out and counted in `unread`: with no stats every starter would read as dead.
 */
export async function readLineupWeeks(input: ReadLineupWeeksInput): Promise<{ weeks: Array<{ week: number; marks: LineupWeekMark[] }>; unread: number }> {
  const { league, rosters, paced, positionOf } = input;
  const ownerOf = new Map(rosters.map((r) => [Number(r.roster_id), r.owner_id ? String(r.owner_id) : null]));
  const taxiOf = new Map(rosters.map((r) => [Number(r.roster_id), new Set((r.taxi ?? []).map(String))]));
  const out: Array<{ week: number; marks: LineupWeekMark[] }> = [];
  let unread = 0;
  await withConcurrency([...input.weeks], async (week) => {
    const [matchups, stats] = await Promise.all([
      paced<LineupWeekMatchup[]>(`${SLEEPER_BASE_URL}/league/${league.league_id}/matchups/${week}`),
      input.weekStats(String(league.season), week),
    ]);
    const anyPlayed = !!stats && Object.values(stats).some((s) => Number(s?.gp) >= 1);
    if (!Array.isArray(matchups) || !matchups.length || !anyPlayed) { unread++; input.onWeek?.(week, false); return; }
    out.push({
      week,
      marks: lineupWeekMarks({
        slots: league.roster_positions ?? [],
        matchups,
        ...weekStatReads(stats ?? {}, positionOf),
        positionOf,
        ownerOf: (rid) => ownerOf.get(rid) ?? null,
        heldOut: (rid) => taxiOf.get(rid),
      }),
    });
    input.onWeek?.(week, true);
  }, Math.max(1, input.concurrency ?? 1));
  out.sort((a, b) => a.week - b.week);
  return { weeks: out, unread };
}

async function existingWeeks(db: SupabaseClient, userId: string, leagueIds: readonly string[]): Promise<Set<string> | null> {
  const have = new Set<string>();
  for (let from = 0; ; from += READ_PAGE) {
    const { data, error } = await db.from(LINEUP_WEEKS_TABLE).select("league_id, week")
      .eq("user_id", userId).in("league_id", leagueIds as string[]).order("league_id").order("week").range(from, from + READ_PAGE - 1);
    if (error) {
      log.warn("league_lineup_weeks unreadable (migration 126 not applied?)", { err: error.message });
      return null;
    }
    for (const row of (data ?? []) as Array<{ league_id: string; week: number }>) have.add(`${row.league_id}|${row.week}`);
    if ((data ?? []).length < READ_PAGE) return have;
  }
}

export async function fillLineupWeeks(input: FillLineupWeeksInput): Promise<FillLineupWeeksReport> {
  const { db, userId, leagues, nflState, paced } = input;
  if (!leagues.length) return { table: true, added: 0, pending: 0 };
  const have = await existingWeeks(db, userId, leagues.map((l) => l.league_id));
  if (!have) return { table: false, added: 0, pending: 0 };

  const missing: Array<{ league: SleeperLeague; weeks: number[] }> = [];
  for (const league of leagues) {
    const weeks = finishedLineupWeeks(league, nflState).filter((w) => !have.has(`${league.league_id}|${w}`));
    if (weeks.length) missing.push({ league, weeks });
  }
  if (!missing.length) return { table: true, added: 0, pending: 0 };
  const chains = await input.chainIds(missing.map((m) => m.league.league_id));
  const todo: Array<{ league: SleeperLeague; chainId: string; weeks: number[] }> = [];
  let pending = 0;
  for (const { league, weeks } of missing) {
    const chainId = chains.get(league.league_id);
    if (!chainId) { pending += weeks.length; continue; }
    todo.push({ league, chainId, weeks });
  }
  if (!todo.length) return { table: true, added: 0, pending };

  // Positions, once.
  const positionOf = await loadPositionOf(paced);
  if (!positionOf) {
    log.warn("Sleeper's player directory unavailable: no lineup weeks read this call");
    return { table: true, added: 0, pending: pending + todo.reduce((s, t) => s + t.weeks.length, 0) };
  }
  const weekStats = weekStatsReader(paced);

  let added = 0;
  await withConcurrency(todo, async ({ league, chainId, weeks }) => {
    if (Date.now() > input.stopStartingAt) { pending += weeks.length; return; }
    // Weeks of this league already counted as written or pending, so a throw part-way counts only the rest.
    let counted = 0;
    try {
      const rosters = await paced<SleeperRoster[]>(`${SLEEPER_BASE_URL}/league/${league.league_id}/rosters`);
      if (!Array.isArray(rosters) || !rosters.length) { pending += weeks.length; return; }
      // A week with no stats (Sleeper failed, or it isn't posted yet) is left for a later call.
      const read = await readLineupWeeks({
        league, weeks, rosters, paced, weekStats, positionOf,
        onWeek: (_week, ok) => { if (!ok) { pending++; counted++; } },
      });
      const rows: LineupWeekRow[] = read.weeks.map(({ week, marks }) => (
        { user_id: userId, league_id: league.league_id, chain_id: chainId, season: String(league.season), week, marks, computed_at: new Date().toISOString() }
      ));
      for (let i = 0; i < rows.length; i += WRITE_CHUNK) {
        const chunk = rows.slice(i, i + WRITE_CHUNK);
        const { error } = await db.from(LINEUP_WEEKS_TABLE).upsert(chunk, { onConflict: "user_id,league_id,week" });
        if (error) {
          log.error("league_lineup_weeks write failed", { leagueId: league.league_id, err: error.message });
          pending += chunk.length;
        } else {
          added += chunk.length;
        }
        counted += chunk.length;
      }
    } catch (err) {
      // A budget timeout or a thrown fetch: this league's weeks wait for the next call.
      log.warn("lineup weeks for a league failed", { leagueId: league.league_id, err: err instanceof Error ? err.message : String(err) });
      pending += weeks.length - counted;
    }
  }, LEAGUE_CONCURRENCY);

  return { table: true, added, pending };
}
