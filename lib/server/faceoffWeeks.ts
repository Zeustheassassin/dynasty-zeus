// ============================================================
// The start / sit face-off, week by week — SERVER-ONLY (follow-up F2,
// 2026-12-04, migration 132).
// ============================================================
// lineup_faceoff_weeks holds one row per league and finished week: the
// model's best lineup against the consensus's from the user's roster, scored
// with the real points (lib/projections/faceoff.ts has the rules). A row is
// written once the week is over and read once more after the stat
// corrections (`settled`); only missing weeks are read:
//
//   from the database  the season's games and the saves' list once, then per
//                      week the saves its plan names (the model's rows, the
//                      outside sources' rows, who was ruled out, the real
//                      stat lines)
//   from Sleeper       one rosters call a league (the user's team and its
//                      taxi squad) and one matchups call a league-week (that
//                      week's roster, what was started, the real points),
//                      all behind the caller's pacer
//
// Rows belong to the account (RLS) and are written through the caller's own
// session, like the lineups-set weeks. Weeks are read newest first, so the
// week just finished shows up before the backfill of the earlier ones.
//
// Until migration 132 is applied the first read fails: nothing is fetched
// from Sleeper and `table: false` comes back.
// ============================================================
import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "@/lib/logger";
import { withConcurrency } from "@/lib/concurrency";
import { SLEEPER_BASE_URL } from "@/lib/constants";
import { selectAll } from "@/lib/supabasePages";
import {
  buildFaceoffBook, faceoffLeagueWeek, planFaceoffWeek, FACEOFF_LAST_WEEK, FACEOFF_VERSION,
  type FaceoffActual, type FaceoffBook, type FaceoffGame, type FaceoffKind, type FaceoffModelRow, type FaceoffPlan, type FaceoffResult,
  type FaceoffRunMeta, type FaceoffSnapMeta, type FaceoffSnapRow,
} from "@/lib/projections/faceoff";
import type { SleeperLeague, SleeperNFLState, SleeperRoster } from "@/lib/types";

const log = logger("lib/server/faceoffWeeks");

export const FACEOFF_TABLE = "lineup_faceoff_weeks";
/** A week read this soon after its last kickoff is read once more later (stat corrections land by Thursday). */
export const FACEOFF_SETTLE_MS = 60 * 60 * 60_000;
/** A week counts as over this long after its last kickoff, whatever Sleeper's week says. */
const GAME_OVER_MS = 5 * 60 * 60_000;
const LEAGUE_CONCURRENCY = 4;
const READ_PAGE = 1000;

export type FaceoffPacedFetch = <T>(url: string, timeoutMs?: number) => Promise<T | null>;

export interface FaceoffTableRow {
  user_id: string;
  league_id: string;
  season: number;
  week: number;
  roster_id: number;
  league_name: string;
  kind: FaceoffKind;
  version: number;
  settled: boolean;
  result: FaceoffResult;
  computed_at: string;
}

export interface FillFaceoffInput {
  /** The caller's own session. */
  db: SupabaseClient;
  userId: string;
  /** The caller's linked Sleeper account (whose team is faced off in each league). */
  sleeperUserId: string;
  leagues: readonly SleeperLeague[];
  nflState: Pick<SleeperNFLState, "season" | "season_type" | "week">;
  paced: FaceoffPacedFetch;
  /** No new week starts after this moment. */
  stopStartingAt: number;
  now?: number;
}

export interface FillFaceoffReport {
  /** False until migration 132 is applied (or the table can't be read). */
  table: boolean;
  /** League-weeks written this call. */
  added: number;
  /** League-weeks still to read (out of time, or Sleeper failed). */
  pending: number;
}

interface WeekMatchup {
  roster_id: number;
  starters?: Array<string | null> | null;
  players?: string[] | null;
  players_points?: Record<string, number | null> | null;
}

/** The weeks of `season` that are over, by Sleeper's NFL state (1 to 17: fantasy playoffs count, lineups are still set). */
export function finishedFaceoffWeeks(season: number, nflState: Pick<SleeperNFLState, "season" | "season_type" | "week">): number {
  const now = Number(nflState.season);
  if (!Number.isFinite(season) || !Number.isFinite(now) || season > now) return 0;
  if (season < now || nflState.season_type === "post") return FACEOFF_LAST_WEEK;
  if (nflState.season_type !== "regular") return 0;
  return Math.min(FACEOFF_LAST_WEEK, Math.max(0, Number(nflState.week ?? 0) - 1));
}

interface Existing { version: number; settled: boolean }

async function existingRows(db: SupabaseClient, userId: string, leagueIds: readonly string[]): Promise<Map<string, Existing> | null> {
  const have = new Map<string, Existing>();
  for (let from = 0; ; from += READ_PAGE) {
    const { data, error } = await db.from(FACEOFF_TABLE).select("league_id, week, version, settled")
      .eq("user_id", userId).in("league_id", leagueIds as string[]).order("league_id").order("week").range(from, from + READ_PAGE - 1);
    if (error) {
      log.warn("lineup_faceoff_weeks unreadable (migration 132 not applied?)", { err: error.message });
      return null;
    }
    for (const row of (data ?? []) as Array<{ league_id: string; week: number; version: number; settled: boolean }>) {
      have.set(`${row.league_id}|${row.week}`, { version: Number(row.version), settled: !!row.settled });
    }
    if ((data ?? []).length < READ_PAGE) return have;
  }
}

interface SeasonIndex {
  games: Map<number, FaceoffGame[]>;
  runs: Map<number, FaceoffRunMeta[]>;
  snaps: Map<number, FaceoffSnapMeta[]>;
}

/** The season's games and the list of saves (no rows yet), by week. */
async function loadSeasonIndex(db: SupabaseClient, season: number): Promise<SeasonIndex> {
  const [games, runs, snaps] = await Promise.all([
    selectAll<FaceoffGame & { week: number }>((from, to) => db.from("nfl_games").select("game_id, week, kickoff_at, home_team, away_team")
      .eq("season", season).order("game_id").range(from, to)),
    selectAll<FaceoffRunMeta & { week: number }>((from, to) => db.from("projection_model_runs").select("id, week, kind, taken_at")
      .eq("season", season).order("taken_at").order("id").range(from, to)),
    selectAll<FaceoffSnapMeta & { week: number }>((from, to) => db.from("projection_snapshots").select("id, week, kind, label, taken_at, sources")
      .eq("season", season).order("taken_at").order("id").range(from, to)),
  ]);
  const byWeek = <T extends { week: number }>(list: readonly T[]) => {
    const out = new Map<number, T[]>();
    for (const x of list) {
      const hit = out.get(x.week);
      if (hit) hit.push(x);
      else out.set(x.week, [x]);
    }
    return out;
  };
  return { games: byWeek(games), runs: byWeek(runs), snaps: byWeek(snaps) };
}

/** One week's saved rows, as its plan names them. */
export async function loadFaceoffBook(db: SupabaseClient, season: number, week: number, plan: FaceoffPlan, index: SeasonIndex): Promise<FaceoffBook> {
  const [modelRows, snapRows, ruled, actuals] = await Promise.all([
    selectAll<FaceoffModelRow>((from, to) => db.from("projection_model_rows").select("run_id, sleeper_id, name, position, team, kickoff_at, stats, p_play")
      .in("run_id", plan.runIds).not("sleeper_id", "is", null).order("run_id").order("gsis_id").range(from, to)),
    selectAll<FaceoffSnapRow>((from, to) => db.from("projection_snapshot_rows").select("snapshot_id, source, sleeper_id, name, position, team, fpts, stats")
      .in("snapshot_id", plan.snapIds).not("sleeper_id", "is", null).order("id").range(from, to)),
    // Who each live save had ruled out (the app's injury tags at that moment). A retro week reads none.
    plan.kind === "live"
      ? db.from("projection_model_runs").select("id, ruled_out:inputs->ruledOut").in("id", plan.runIds)
        .then(({ data, error }) => {
          if (error) throw new Error(`projection_model_runs ruled-out read failed: ${error.message}`);
          return (data ?? []) as Array<{ id: string; ruled_out: Array<{ sleeperId?: string | null }> | null }>;
        })
      : Promise.resolve([]),
    selectAll<FaceoffActual>((from, to) => db.from("nfl_weekly_actuals").select("sleeper_id, position, team, stats")
      .eq("season", season).eq("week", week).order("sleeper_id").range(from, to)),
  ]);
  return buildFaceoffBook({
    plan, games: index.games.get(week) ?? [], runs: index.runs.get(week) ?? [], modelRows, snapRows, actuals,
    ruledOut: new Map(ruled.map((r) => [r.id, Array.isArray(r.ruled_out) ? r.ruled_out : []])),
  });
}

const isMine = (r: Pick<SleeperRoster, "owner_id" | "co_owners">, sleeperUserId: string) =>
  String(r.owner_id ?? "") === sleeperUserId || (r.co_owners ?? []).map(String).includes(sleeperUserId);

export async function fillFaceoffWeeks(input: FillFaceoffInput): Promise<FillFaceoffReport> {
  const { db, userId, sleeperUserId, leagues, nflState, paced } = input;
  const now = input.now ?? Date.now();
  if (!leagues.length) return { table: true, added: 0, pending: 0 };
  const have = await existingRows(db, userId, leagues.map((l) => l.league_id));
  if (!have) return { table: false, added: 0, pending: 0 };

  // What is missing, by season and week (newest first).
  const seasons = [...new Set(leagues.map((l) => Number(l.season)).filter(Number.isFinite))].sort((a, b) => b - a);
  const todo: Array<{ season: number; week: number; plan: FaceoffPlan; index: SeasonIndex; leagues: SleeperLeague[] }> = [];
  for (const season of seasons) {
    const through = finishedFaceoffWeeks(season, nflState);
    if (through === 0) continue;
    const ofSeason = leagues.filter((l) => Number(l.season) === season);
    let index: SeasonIndex;
    try {
      index = await loadSeasonIndex(db, season);
    } catch (err) {
      // No projection tables (migrations 111–113) or a failed read: nothing can be faced off this call.
      log.warn("the season's saves are unreadable", { season, err: err instanceof Error ? err.message : String(err) });
      continue;
    }
    for (let week = through; week >= 1; week--) {
      const plan = planFaceoffWeek(index.games.get(week) ?? [], index.runs.get(week) ?? [], index.snaps.get(week) ?? []);
      // No saves for the week, or its last game isn't over: nothing to face off (not pending: asking again changes nothing).
      if (!plan || now < plan.lastKickoff + GAME_OVER_MS) continue;
      const canSettle = now >= plan.lastKickoff + FACEOFF_SETTLE_MS;
      const wanting = ofSeason.filter((l) => {
        const row = have.get(`${l.league_id}|${week}`);
        return !row || row.version < FACEOFF_VERSION || (!row.settled && canSettle);
      });
      if (wanting.length) todo.push({ season, week, plan, index, leagues: wanting });
    }
  }
  if (!todo.length) return { table: true, added: 0, pending: 0 };

  // The user's team in each league (and its taxi squad), asked once however many weeks need it. A failed read is
  // forgotten, so the next week asks again.
  const teams = new Map<string, Promise<{ rosterId: number; taxi: Set<string> } | null | undefined>>();
  const teamOf = (league: SleeperLeague) => {
    let hit = teams.get(league.league_id);
    if (!hit) {
      hit = paced<SleeperRoster[]>(`${SLEEPER_BASE_URL}/league/${league.league_id}/rosters`).then((rosters) => {
        if (!Array.isArray(rosters) || !rosters.length) { teams.delete(league.league_id); return undefined; }
        const mine = rosters.find((r) => isMine(r, sleeperUserId));
        return mine ? { rosterId: Number(mine.roster_id), taxi: new Set((mine.taxi ?? []).map(String)) } : null;
      });
      teams.set(league.league_id, hit);
    }
    return hit;
  };

  let added = 0;
  let pending = 0;
  for (const { season, week, plan, index, leagues: wanting } of todo) {
    if (Date.now() > input.stopStartingAt) { pending += wanting.length; continue; }
    let book: FaceoffBook;
    try {
      book = await loadFaceoffBook(db, season, week, plan, index);
    } catch (err) {
      log.warn("a week's saves couldn't be read", { season, week, err: err instanceof Error ? err.message : String(err) });
      pending += wanting.length;
      continue;
    }
    const settled = now >= plan.lastKickoff + FACEOFF_SETTLE_MS;
    await withConcurrency(wanting, async (league) => {
      try {
        const team = await teamOf(league);
        if (team === undefined) { pending++; return; }
        // No team of the caller's in this league (a league they only follow): nothing to face off.
        if (team === null) return;
        const matchups = await paced<WeekMatchup[]>(`${SLEEPER_BASE_URL}/league/${league.league_id}/matchups/${week}`);
        if (!Array.isArray(matchups)) { pending++; return; }
        const mine = matchups.find((m) => Number(m.roster_id) === team.rosterId);
        if (!mine || !(mine.players ?? []).length) return;
        const result = faceoffLeagueWeek(book, {
          slots: league.roster_positions ?? [],
          scoring: league.scoring_settings ?? {},
          roster: mine.players ?? [],
          starters: mine.starters ?? [],
          points: mine.players_points,
          taxi: team.taxi,
        });
        if (!result) return;
        const row: FaceoffTableRow = {
          user_id: userId, league_id: league.league_id, season, week, roster_id: team.rosterId, league_name: league.name ?? "",
          kind: plan.kind, version: FACEOFF_VERSION, settled, result, computed_at: new Date().toISOString(),
        };
        const { error } = await db.from(FACEOFF_TABLE).upsert(row, { onConflict: "user_id,league_id,week" });
        if (error) {
          log.error("lineup_faceoff_weeks write failed", { leagueId: league.league_id, week, err: error.message });
          pending++;
        } else added++;
      } catch (err) {
        // A budget timeout or a thrown fetch: this league-week waits for the next call.
        log.warn("a league-week's face-off failed", { leagueId: league.league_id, week, err: err instanceof Error ? err.message : String(err) });
        pending++;
      }
    }, LEAGUE_CONCURRENCY);
  }

  return { table: true, added, pending };
}
