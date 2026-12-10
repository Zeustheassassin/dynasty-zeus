// ============================================================
// The season sim on the server (site revamp R6, 2026-12-02)
// ============================================================
// One engine for every sim that runs without the browser: the hourly cron
// (app/api/cron/simulation-history: every linked account's leagues that are
// due, lib/helpers/simSchedule.ts) and the app's own run (POST
// /api/sims/run: the account's catch-up when the app opens, and the Re-run
// buttons). Moved here from the weekly history cron, which it replaces.
//
// It rebuilds the inputs the in-app Simulator reads (rosters, standings, the
// weekly matchups, the league's FantasyCalc values, Sleeper's
// projections and usage, Sleeper's remaining-week projections, this week's
// scoreboard, and in the offseason a mock rookie draft) and calls the SAME
// simulateLeague. A league's values are priced as the app prices the league
// on screen (lib/helpers/scoringValue.ts leagueValues: player by player from
// the model's next-season save, read all year for that since 2026-12-07;
// until then this file scaled the market by the flat per-position
// multipliers). Each league's result is saved to every account given for
// it (league_simulations: the saved odds every screen reads) and, with a
// service-role client, to the shared week-by-week history
// (league_simulation_history: the odds chart).
//
// Where it reads differently from the in-app Simulator (both are measured
// choices, see HANDOFF R6):
//   - In season each league is run on its accounts' Consensus | Model pick
//     (2026-12-09; the account's setting, ./projectionPicks.ts), the same
//     lines their lineup tools, in-app Simulator and trade previews read. An
//     account that never picked follows the switch rule (pickSimModel). A
//     league whose accounts read different lines is run once on each and
//     each account is saved its own. Outside the regular season it is always
//     the model's next-season save (the in-app Simulator's lines with Model
//     on); with no save it doesn't run.
//   - The consensus is Sleeper's projections alone; the browser blends four
//     sources. In season with the model in charge it only fills players the
//     model has no line for.
//   - The offseason mock rookie draft: a team a linked account owns picks
//     down that account's board in the league's order (with the cron's
//     service-role client every linked account's board; with an account's
//     own client only its own); everyone else takes the market's best
//     available (lib/helpers/simRookies.ts).
//
// Every Sleeper request goes through the caller's PacedFetch (a pacer plus
// the global Sleeper budget, lib/server/sleeperBudget.ts). A call that waits
// past the deadline throws, failing its league (no odds written for it)
// instead of simulating on missing weeks.
// ============================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { safeFetch, withConcurrency, createPacer } from "../sleeperServer";
import { getFcValues, type FcRawEntry } from "./fcValues";
import {
  CURRENT_YEAR, BASE_YEAR,
  computeLeagueFpts,
  getLeagueNumQbs, DEFAULT_SCORING,
  buildLeaguePickPool,
  applyPickValueOverrides, cleanPickValueOverrides, parseFantasyCalcValues,
} from "../helpers";
import {
  SLEEPER_BASE_URL, SLEEPER_PROJECTIONS_BASE,
  SLEEPER_PLAYERS_TIMEOUT_MS, SLEEPER_REQUEST_TIMEOUT_MS, ESPN_SCOREBOARD_BASE_URL,
} from "../constants";
import { parseEspnScoreboard, type EspnEvent } from "../espnScoreboard";
import { waitForSleeperSlot, SleeperBudgetTimeoutError, type SleeperCallPriority } from "./sleeperBudget";
import { readLeagueStartup, seasonRookieDraft } from "../helpers/kickerPicks";
import { simulateLeague, type SimulateLeagueArgs } from "../helpers/simulation";
import type { BracketMatch } from "../helpers/money/payouts";
import { leagueValues, type LeagueValues } from "../helpers/scoringValue";
import { buildStandingRows } from "../helpers/standings";
import {
  getRegularSeasonWeeks, scoreWeeklyProjections, simMatchupWeeks, simProjectionWeeks, trimSleeperProjectionWeek,
  type WeeklyProjectionWeek,
} from "../helpers/weeklyProjections";
import { projectRookiesByRoster, rookieDraftDone } from "../helpers/rookieProjection";
import { rookieMarketPool, ROOKIE_ADP_QUERY } from "../helpers/rookiePool";
import {
  consensusPlaceholder, leagueRookieLists, ownerBoardRows, rosterOwnerUserId, type OwnerBoard,
} from "../helpers/simRookies";
import { pickValueCurve } from "../helpers/leagueBoard";
import {
  DRAFT_BOARD_COLUMNS, DRAFT_BOARD_POSITIONS, sortDraftBoard, type DraftBoardProspect,
} from "../helpers/draftBoard";
import { finishedSeasons, type SeasonLine } from "../helpers/nflSeasonLines";
import { getSeasonLines } from "./nflSeasonLines";
import { logger } from "../logger";
import type {
  SleeperLeague, SleeperRoster, SleeperUser, SleeperDraft, SleeperDraftPick, SleeperTradedPick, SleeperTransaction,
  SleeperMatchup, SleeperNFLState, SleeperPlayer, StandingRow, ProjectionRow,
  RookieBoardPlayer, AugmentedPick, TeamGameState, SimulationTeamRow,
} from "../types";
import type { PlayerUsage } from "../../hooks/usePlayerStats";
import { fantasySkillPosition } from "../helpers/playerPosition";
import { pickSimModel, type SimModelPick } from "../projections/simModelData";
import { sourceGroups, type ProjectionPick } from "./projectionPicks";
import { readNextSeasonSave, nextSeasonLines, type NextSeasonSave } from "../projections/nextSeasonSave";
import { hubSeason } from "../projections/hubRows";
import { lastTradeTime, type TradeTimeSource } from "../helpers/simSchedule";

const log = logger("server/simRun");

/** Leagues simulated at once. */
const LEAGUE_CONCURRENCY = 5;

/** Weekly-matchup fetches at once WITHIN one league (the league fan-out above already runs 5 at a time, so an
 *  uncapped Promise.all over 17 weeks peaked at 5 × 17 calls in flight). */
const WEEKLY_MATCHUP_CONCURRENCY = 4;

/** safeFetch behind a run's pacer and the global budget: null when Sleeper fails; throws
 *  SleeperBudgetTimeoutError when no budget slot came in time. */
export type PacedFetch = <T>(url: string, timeoutMs?: number) => Promise<T | null>;

/** A paced fetch with its own counter: `rpm` calls a minute at most, each taking a slot of `priority` in the
 *  global Sleeper budget, giving up past `deadlineAt`. */
export function makePacedFetch(rpm: number, priority: SleeperCallPriority, deadlineAt: number): { paced: PacedFetch; calls: () => number } {
  const pace = createPacer(rpm);
  let calls = 0;
  const paced: PacedFetch = async <T,>(url: string, timeoutMs?: number) => {
    await pace();
    await waitForSleeperSlot(priority, { deadlineAt });
    calls++;
    return safeFetch<T>(url, timeoutMs);
  };
  return { paced, calls: () => calls };
}

// ── Slim player shape: the fields simulateLeague / projectRookiesByRoster read (app/api/players' SlimPlayer).
interface SimPlayer {
  player_id: string;
  full_name: string;
  position: string;
  team: string | null;
  years_exp: number | null;
  value?: number;
}

async function fetchSlimPlayers(paced: PacedFetch): Promise<Record<string, SimPlayer>> {
  const raw = await paced<Record<string, Record<string, unknown>>>(`${SLEEPER_BASE_URL}/players/nfl`, SLEEPER_PLAYERS_TIMEOUT_MS);
  const players: Record<string, SimPlayer> = {};
  if (!raw) return players;
  for (const id of Object.keys(raw)) {
    const p = raw[id];
    if (!p || typeof p !== "object") continue;
    players[id] = {
      player_id: (p.player_id as string) ?? id,
      full_name: (p.full_name as string) ?? "",
      // A two-way player listed at a defensive position plays his fantasy one (Travis Hunter: DB → WR).
      position: fantasySkillPosition(p.position as string | undefined, p.fantasy_positions as string[] | undefined),
      team: (p.team as string | null) ?? null,
      years_exp: (p.years_exp as number | null) ?? null,
    };
  }
  return players;
}

// ── FantasyCalc (getFcValues hands back the raw API response, the array fc_values_cache stores).
interface FcValueMap {
  bySleeperId: Record<string, number>;
  /** The response itself: the rookie market pool and the pick values read it too. */
  raw: readonly FcRawEntry[];
}

function parseFcRawEntries(raw: FcRawEntry[]): FcValueMap {
  const bySleeperId: Record<string, number> = {};
  raw.forEach((entry) => {
    if (entry.player?.position === "PICK") return;
    if (typeof entry.value !== "number" || entry.value <= 0) return;
    const sid = entry.player?.sleeperId;
    if (sid) bySleeperId[String(sid)] = entry.value;
  });
  return { bySleeperId, raw };
}

/** One format's FantasyCalc values, or null when there is nothing usable (a league in that format must NOT be
 *  simulated then: with an empty map every projection-less player scores 0 and the odds would be stored). */
async function loadFcMap(numQbs: number, isDynasty: boolean): Promise<FcValueMap | null> {
  const result = await getFcValues(numQbs === 1 ? 1 : 2, isDynasty);
  return result ? parseFcRawEntries(result.data) : null;
}

// ── Sleeper-only projections (hooks/useProjections.ts's Sleeper branch; scored per league below).
interface RawProjItem {
  player_id?: string | number;
  player?: { position?: string };
  stats?: Record<string, number>;
}

const PROJ_POS_PARAMS = "position[]=QB&position[]=RB&position[]=WR&position[]=TE";

async function fetchRawProjections(season: string, currentWeek: number, paced: PacedFetch): Promise<{ items: RawProjItem[]; isSeasonMode: boolean }> {
  if (currentWeek <= 0) {
    const data = await paced<RawProjItem[]>(`${SLEEPER_PROJECTIONS_BASE}/${season}?season_type=regular&${PROJ_POS_PARAMS}`);
    return { items: Array.isArray(data) ? data : [], isSeasonMode: true };
  }
  const data = await paced<RawProjItem[]>(`${SLEEPER_PROJECTIONS_BASE}/${season}/${currentWeek}?season_type=regular&${PROJ_POS_PARAMS}`);
  return { items: Array.isArray(data) ? data : [], isSeasonMode: false };
}

/** Trimmed Sleeper projections for each of `weeks`. The current week reuses the items already fetched; a week
 *  that fails or comes back empty is left out, and simulateLeague falls back for it. */
async function fetchWeeklyProjectionWeeks(
  season: string, weeks: number[], currentWeekItems: RawProjItem[] | null, currentWeek: number, paced: PacedFetch,
): Promise<Record<number, WeeklyProjectionWeek>> {
  const out: Record<number, WeeklyProjectionWeek> = {};
  await withConcurrency(weeks, async (week) => {
    const items = week === currentWeek && currentWeekItems
      ? currentWeekItems
      : await paced<RawProjItem[]>(`${SLEEPER_PROJECTIONS_BASE}/${season}/${week}?season_type=regular&${PROJ_POS_PARAMS}`, SLEEPER_PLAYERS_TIMEOUT_MS);
    const trimmed = trimSleeperProjectionWeek(Array.isArray(items) ? items : []);
    if (Object.keys(trimmed).length > 0) out[week] = trimmed;
    else log.warn("weekly projections missing: a regular-season week falls back to hashed byes, a playoff week to the whole team", { season, week });
  }, WEEKLY_MATCHUP_CONCURRENCY);
  return out;
}

/** This week's NFL scoreboard by team (ESPN, the parse /api/nfl-scoreboard uses), so games already played count
 *  their real points. Null in the offseason or when ESPN fails: the week is simulated whole. */
async function fetchCurrentWeekGames(currentWeek: number): Promise<Record<string, TeamGameState> | null> {
  if (currentWeek <= 0) return null;
  try {
    const res = await fetch(`${ESPN_SCOREBOARD_BASE_URL}?week=${currentWeek}&seasontype=2`, { signal: AbortSignal.timeout(SLEEPER_REQUEST_TIMEOUT_MS) });
    if (!res.ok) return null;
    const json = await res.json();
    const games = parseEspnScoreboard(Array.isArray(json?.events) ? (json.events as EspnEvent[]) : []);
    return Object.keys(games).length > 0 ? games : null;
  } catch (err) {
    log.warn("ESPN scoreboard unavailable: this week is simulated whole", { err: String(err) });
    return null;
  }
}

function buildProjectionRows(rawItems: RawProjItem[], isSeasonMode: boolean, scoringSettings: Record<string, number>, players: Record<string, SimPlayer>): ProjectionRow[] {
  const rows: ProjectionRow[] = [];
  rawItems.forEach((item) => {
    const pos = item.player?.position ?? "";
    if (!["QB", "RB", "WR", "TE"].includes(pos) || !item.player_id) return;
    const fpts = computeLeagueFpts(item.stats ?? {}, scoringSettings, pos);
    if (fpts <= 0) return;
    const id = String(item.player_id);
    const p = players[id];
    rows.push({
      sleeperId: id, full_name: p?.full_name ?? "", position: pos, team: p?.team ?? null,
      fpts: isSeasonMode ? fpts / 17 : fpts, sources: ["sleeper"], kickoffAt: null, stats: null, sourceFpts: null,
    });
  });
  return rows;
}

// ── Player usage (hooks/usePlayerStats.ts's pure aggregate; that hook is "use client"). In season only.
interface RawStatItem { off_snp?: number; tm_off_snp?: number; rec_tgt?: number; rush_att?: number }

async function fetchPlayerStats(season: string, currentWeek: number, paced: PacedFetch): Promise<Record<string, PlayerUsage> | null> {
  if (currentWeek < 2) return null;
  const lookback = 4;
  const weeks: number[] = [];
  for (let w = currentWeek - 1; w >= Math.max(1, currentWeek - lookback); w--) weeks.push(w);
  if (!weeks.length) return null;
  const recentWeeks = weeks.slice(0, 2);
  // Path shape matters: the older /stats/nfl/{season}/{week}?season_type=regular form returns {} for every player.
  const weekData = await Promise.all(weeks.map((w) => paced<Record<string, RawStatItem>>(`${SLEEPER_BASE_URL}/stats/nfl/regular/${season}/${w}`)));
  type Acc = { targets: number; carries: number; snaps: number; teamSnaps: number; weeks: number };
  const playerMap: Record<string, Acc> = {};
  const recentMap: Record<string, Acc> = {};
  const add = (map: Record<string, Acc>, pid: string, s: RawStatItem) => {
    if (!map[pid]) map[pid] = { targets: 0, carries: 0, snaps: 0, teamSnaps: 0, weeks: 0 };
    map[pid].targets += s.rec_tgt ?? 0;
    map[pid].carries += s.rush_att ?? 0;
    map[pid].snaps += s.off_snp ?? 0;
    map[pid].teamSnaps += s.tm_off_snp ?? 0;
    map[pid].weeks += 1;
  };
  weeks.forEach((w, idx) => {
    const isRecent = recentWeeks.includes(w);
    for (const [pid, s] of Object.entries(weekData[idx] ?? {})) {
      if ((s.off_snp ?? 0) < 5 && (s.rec_tgt ?? 0) === 0 && (s.rush_att ?? 0) === 0) continue;
      add(playerMap, pid, s);
      if (isRecent) add(recentMap, pid, s);
    }
  });
  const result: Record<string, PlayerUsage> = {};
  for (const [pid, d] of Object.entries(playerMap)) {
    if (d.weeks === 0) continue;
    const avgTargets = d.targets / d.weeks;
    const avgCarries = d.carries / d.weeks;
    const snapPct = d.teamSnaps > 0 ? d.snaps / d.teamSnaps : 0;
    const rd = recentMap[pid];
    const recentTargets = rd && rd.weeks > 0 ? rd.targets / rd.weeks : avgTargets;
    const recentCarries = rd && rd.weeks > 0 ? rd.carries / rd.weeks : avgCarries;
    const recentSnapPct = rd && rd.weeks > 0 && rd.teamSnaps > 0 ? rd.snaps / rd.teamSnaps : snapPct;
    result[pid] = {
      avgTargets, avgCarries, snapPct, gamesPlayed: d.weeks, recentTargets, recentCarries, recentSnapPct,
      targetTrend: recentTargets - avgTargets, carryTrend: recentCarries - avgCarries, snapTrend: recentSnapPct - snapPct,
    };
  }
  return result;
}

// ── The offseason mock rookie draft's lists (positional value stage 8).
async function fetchRookieMarket(classYear: number, fc2qb: FcValueMap, paced: PacedFetch): Promise<RookieBoardPlayer[]> {
  const adpRaw = await paced<unknown[]>(`${SLEEPER_PROJECTIONS_BASE}/${encodeURIComponent(String(classYear))}${ROOKIE_ADP_QUERY}`, SLEEPER_PLAYERS_TIMEOUT_MS);
  return rookieMarketPool(Array.isArray(adpRaw) ? adpRaw : [], fc2qb.raw, classYear);
}

/** One account's board for the class, their pick values and leagues; null when the board can't be read (their
 *  team then takes the market's best available, like everyone else's). */
async function loadOwnerBoard(
  db: SupabaseClient, userId: string, classYear: number, marketPickValues: Record<string, number>, leagues: readonly SleeperLeague[],
): Promise<OwnerBoard | null> {
  const [prospects, overrides] = await Promise.all([
    db.from("prospects").select(DRAFT_BOARD_COLUMNS).eq("user_id", userId).eq("draft_class_year", classYear).in("position", [...DRAFT_BOARD_POSITIONS]),
    db.from("pick_value_overrides").select("overrides").eq("user_id", userId).maybeSingle(),
  ]);
  if (prospects.error) {
    log.warn("owner board read failed: that team takes the market's best available", { err: prospects.error.message });
    return null;
  }
  if (overrides.error) log.warn("pick_value_overrides read failed: FantasyCalc's pick values", { err: overrides.error.message });
  const own = overrides.error ? {} : cleanPickValueOverrides((overrides.data as { overrides?: unknown } | null)?.overrides ?? {});
  return {
    prospects: sortDraftBoard((prospects.data ?? []) as unknown as DraftBoardProspect[]),
    pickValues: applyPickValueOverrides(marketPickValues, own),
    leagues,
  };
}

// ── Per-league core data (hooks/useLeagueOverview.ts's shape through safeFetch).
interface LeagueCore {
  rosters: SleeperRoster[];
  userNames: Record<string, string>;
  allPicks: AugmentedPick[];
  draftSettings: SleeperDraft | null;
  standings: StandingRow[];
}

async function fetchLeagueCore(league: SleeperLeague, paced: PacedFetch): Promise<LeagueCore | null> {
  const [rosters, users, tradedPicks, drafts] = await Promise.all([
    paced<SleeperRoster[]>(`${SLEEPER_BASE_URL}/league/${league.league_id}/rosters`),
    paced<SleeperUser[]>(`${SLEEPER_BASE_URL}/league/${league.league_id}/users`),
    paced<SleeperTradedPick[]>(`${SLEEPER_BASE_URL}/league/${league.league_id}/traded_picks`),
    paced<SleeperDraft[]>(`${SLEEPER_BASE_URL}/league/${league.league_id}/drafts`),
  ]);
  const rosterList = Array.isArray(rosters) ? rosters : [];
  if (!rosterList.length) return null;
  const userNames: Record<string, string> = {};
  (Array.isArray(users) ? users : []).forEach((u) => { userNames[u.user_id] = u.display_name || u.username || "Team"; });
  const draftList = Array.isArray(drafts) ? drafts : [];
  const tradedList = Array.isArray(tradedPicks) ? tradedPicks : [];
  // The league's startups, as the app reads them (startup draft plan S3): the mock rookie draft is made with the
  // kicker picks while they stand for the season's, and not at all once a startup took the rookies. Read on the
  // picks alone (an account's own call on a startup isn't read here); unreadable = the picks as Sleeper has them.
  const startup = await readLeagueStartup(
    { leagueId: league.league_id, league, drafts: draftList, rosters: rosterList, tradedPicks: tradedList },
    {
      draftPicks: (draftId) => paced<SleeperDraftPick[]>(`${SLEEPER_BASE_URL}/draft/${draftId}/picks`),
      transactions: (leagueId, leg) => paced<SleeperTransaction[]>(`${SLEEPER_BASE_URL}/league/${leagueId}/transactions/${leg}`),
    },
  ).catch((err: unknown) => {
    // A budget timeout stops the run, as for every other call.
    if (err instanceof SleeperBudgetTimeoutError) throw err;
    log.warn("startup read failed: the league's picks are Sleeper's own", { leagueId: league.league_id, err: String(err) });
    return null;
  });
  // The picks feed only the offseason mock rookie draft: the "perLeague" mode the in-app Simulator's picks come
  // from (every round the league drafts, a pick labelled by its roster when the draft order isn't set).
  const allPicks = buildLeaguePickPool(rosterList, tradedList, draftList, "perLeague", league.season, league.settings?.draft_rounds, startup);
  return {
    rosters: rosterList, userNames, allPicks,
    draftSettings: seasonRookieDraft(draftList, CURRENT_YEAR, startup),
    standings: buildStandingRows(rosterList),
  };
}

// ── Writes ──
interface HistoryRow {
  league_id: string; roster_id: number; season: string; week: number;
  playoff_odds: number; title_odds: number; expected_wins: number; avg_finish: number; finish_range: string; computed_at: string;
}

/** Upserts one league's history rows (shared, week by week: a later run in the same week replaces the row). */
async function writeHistoryRows(db: SupabaseClient, rows: HistoryRow[]): Promise<number> {
  let written = 0;
  for (let i = 0; i < rows.length; i += 200) {
    const { error, data } = await db.from("league_simulation_history")
      .upsert(rows.slice(i, i + 200), { onConflict: "league_id,roster_id,season,week" }).select("id");
    if (error) { log.error("league_simulation_history upsert failed", { batchStart: i, err: error.message }); continue; }
    written += Array.isArray(data) ? data.length : 0;
  }
  return written;
}

/** The row league_simulations keeps per roster (the same columns the browser's Save writes). */
export function accountSimRows(userId: string, leagueId: string, rows: readonly SimulationTeamRow[], computedAt: string) {
  return rows.map((row) => ({
    user_id: userId,
    league_id: leagueId,
    roster_id: row.rosterId,
    playoff_odds: row.playoffOdds ?? 0,
    title_odds: row.titleOdds ?? 0,
    expected_wins: row.expectedWins ?? 0,
    avg_finish: row.avgFinish ?? 0,
    finish_range: row.finishRange ?? "",
    one_oh_one_odds: row.oneOhOneOdds ?? 0,
    computed_at: computedAt,
  }));
}

/** Leagues per league_simulations read: ~12 rows a league per account, kept well under Supabase's 1,000-row cap. */
const RUN_TIMES_CHUNK = 25;

/** When each league's saved odds were last computed for every account saved to it (the oldest of their newest
 *  rows: a league one of its accounts hasn't had run is due for that account). A league missing a row for any of
 *  its accounts is left out (never run). */
export async function savedRunTimes(db: SupabaseClient, targets: readonly { leagueId: string; userIds: readonly string[] }[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const allUsers = [...new Set(targets.flatMap((t) => t.userIds))];
  if (!allUsers.length || !targets.length) return out;
  const newest = new Map<string, number>(); // `${user}|${league}` -> newest computed_at
  const leagueIds = targets.map((t) => t.leagueId);
  for (let i = 0; i < leagueIds.length; i += RUN_TIMES_CHUNK) {
    const { data, error } = await db.from("league_simulations").select("user_id, league_id, computed_at")
      .in("user_id", allUsers).in("league_id", leagueIds.slice(i, i + RUN_TIMES_CHUNK));
    if (error) throw new Error(`league_simulations read failed: ${error.message}`);
    for (const row of (data ?? []) as { user_id: string; league_id: string; computed_at: string | null }[]) {
      const at = row.computed_at ? Date.parse(row.computed_at) : NaN;
      if (!Number.isFinite(at)) continue;
      const key = `${row.user_id}|${row.league_id}`;
      newest.set(key, Math.max(newest.get(key) ?? 0, at));
    }
  }
  for (const { leagueId, userIds } of targets) {
    let oldest: number | null = null;
    for (const uid of userIds) {
      const at = newest.get(`${uid}|${leagueId}`);
      if (at == null) { oldest = null; break; }
      oldest = oldest == null ? at : Math.min(oldest, at);
    }
    if (oldest != null) out.set(leagueId, oldest);
  }
  return out;
}

/** The newest completed trade per league, read from Sleeper: this leg and the one before (Sleeper files a trade
 *  under the leg it was proposed in; the offseason is all leg 1). Two calls a league. A league whose calls fail is
 *  left out (its trades wait for the schedule or the transactions cache). */
export async function liveTradeTimes(paced: PacedFetch, leagueIds: readonly string[], nflState: Pick<SleeperNFLState, "leg" | "week"> | null): Promise<Map<string, number>> {
  const leg = Math.max(1, Math.min(18, Number(nflState?.leg ?? nflState?.week ?? 1) || 1));
  const legs = leg > 1 ? [leg, leg - 1] : [leg];
  const out = new Map<string, number>();
  await withConcurrency([...leagueIds], async (leagueId) => {
    try {
      const lists = await Promise.all(legs.map((l) => paced<TradeTimeSource[]>(`${SLEEPER_BASE_URL}/league/${leagueId}/transactions/${l}`)));
      const at = lastTradeTime(lists.flatMap((l) => (Array.isArray(l) ? l : [])));
      if (at != null) out.set(leagueId, at);
    } catch (err) {
      log.warn("trade check failed for a league", { leagueId, err: String(err) });
    }
  }, LEAGUE_CONCURRENCY);
  return out;
}

/** The newest completed trade per league from the transactions cache (league_transactions_cache, filled by the
 *  league-transactions cron every 2 to 6 hours). Rows are per account; any account's copy counts. */
export async function cachedTradeTimes(db: SupabaseClient, leagueIds: readonly string[], since: number): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (let i = 0; i < leagueIds.length; i += 100) {
    const { data, error } = await db.from("league_transactions_cache").select("league_id, payload")
      .in("league_id", leagueIds.slice(i, i + 100)).eq("payload->>type", "trade").gte("updated_at", new Date(since).toISOString())
      .limit(1000);
    if (error) { log.warn("league_transactions_cache read failed: trades wait for the schedule", { err: error.message }); return out; }
    for (const row of (data ?? []) as { league_id: string; payload: TradeTimeSource }[]) {
      const at = lastTradeTime([row.payload]);
      if (at != null && at > (out.get(row.league_id) ?? 0)) out.set(row.league_id, at);
    }
  }
  return out;
}

// ── The run ──

/** One league to simulate and the accounts its odds are saved to. */
export interface SimTarget {
  league: SleeperLeague;
  userIds: readonly string[];
}

/** Whose board a team picks down in the offseason mock rookie draft: linked Sleeper account -> app account, and
 *  each Sleeper account's leagues (a board's league order reads them). */
export interface SimBoardOwners {
  userIdBySleeperId: ReadonlyMap<string, string>;
  leaguesBySleeperId: ReadonlyMap<string, readonly SleeperLeague[]>;
}

export interface SimRunInput {
  /** Reads (model saves, boards, pick values) and the league_simulations writes. */
  db: SupabaseClient;
  /** Service-role client for the shared history; null leaves the history alone. */
  historyDb: SupabaseClient | null;
  paced: PacedFetch;
  nflState: SleeperNFLState;
  targets: readonly SimTarget[];
  owners: SimBoardOwners;
  /** No new league starts once this time has passed (in-flight leagues finish and save). */
  stopStartingAt: number;
  /** Each account's Consensus | Model pick (./projectionPicks.ts readProjectionPicks). Absent, or an account not in
   *  it: the switch rule. Read only in season. */
  picks?: ReadonlyMap<string, ProjectionPick>;
  /** A measuring run (scripts/model/sim-values-check.ts): the same run, read back as well as saved. Never set by the
   *  cron or the app's route. */
  measure?: {
    /** One seed for every league, so two runs differ only in what the script changed between them. */
    simSalt: number;
    /** Each league's rows as it finishes, and how its values were priced. */
    onLeague: (leagueId: string, rows: readonly SimulationTeamRow[], valueSource: LeagueValues["source"]) => void;
    /** The run as it priced a league before 2026-12-07: no next-season lines in the values, so every league reads
     *  the flat per-position multipliers. */
    flatValues?: boolean;
    /** Each league's exact simulateLeague input, before it runs (scripts/model/title-guide-measure.ts runs the same
     *  league again with a trade applied). */
    onInputs?: (leagueId: string, args: SimulateLeagueArgs) => void;
  };
}

export interface SimRunReport {
  simulated: string[];
  /** Leagues not simulated because FantasyCalc's values for their format couldn't be read (no Sleeper call spent). */
  skippedNoValues: string[];
  /** Leagues that ran but produced nothing to save (no rosters, a Sleeper call given up on, an error). */
  failed: string[];
  /** Leagues never started because the time ran out. */
  notStarted: string[];
  accountRowsWritten: number;
  historyRowsWritten: number;
  season: string;
  currentWeek: number;
  ownBoardTeams: number;
  /** In season, the switch rule's pick (what an account that never picked is run on); outside it, "model" (the
   *  next-season save). */
  projectionSource: SimModelPick["source"];
  projectionSourceReason: string;
  /** In season, how many league runs read each set of lines (an account's pick, else the rule's; a league whose
   *  accounts differ counts once on each). */
  runsBySource: { consensus: number; model: number };
  /** Leagues simulated on the flat per-position multipliers in place of player-by-player values: the next-season
   *  save couldn't be read (in season the run goes on without it), or the model can't fill the league's lineup. */
  pricedFlat: string[];
}

/** A run that can't start: an input every league needs is missing (the message says which). */
export class SimInputsUnavailable extends Error {}

/** Simulates every target league once and saves it. Throws SimInputsUnavailable only when the run can't start at all
 *  (Sleeper's player list, or FantasyCalc's superflex values in the offseason); one league failing never stops the
 *  others. */
export async function runLeagueSims(input: SimRunInput): Promise<SimRunReport> {
  const { db, historyDb, paced, nflState, targets, owners, stopStartingAt } = input;
  const leagues = targets.map((t) => t.league);
  const currentWeek = nflState.season_type === "regular" && Number(nflState.week || 0) > 0 ? Number(nflState.week) : 0;
  const season = nflState.season ?? CURRENT_YEAR;
  const isOffseason = currentWeek === 0;
  const report: SimRunReport = {
    simulated: [], skippedNoValues: [], failed: [], notStarted: [], accountRowsWritten: 0, historyRowsWritten: 0, season, currentWeek,
    ownBoardTeams: 0, projectionSource: "consensus", projectionSourceReason: "offseason", pricedFlat: [],
    runsBySource: { consensus: 0, model: 0 },
  };
  if (!targets.length) return report;

  // In season, each league on its accounts' pick: the projection model for an account that picked it, or once the
  // switch rule passes for one that never picked, each league scoring it with its own scoring. Otherwise, or on a
  // read error: the consensus.
  const picks: ReadonlyMap<string, ProjectionPick> = (!isOffseason && input.picks) || new Map();
  const anyPickedModel = targets.some((t) => t.userIds.some((id) => picks.get(id)?.source === "model"));
  let simModelPick: SimModelPick = { model: null, source: "consensus", reason: "offseason" };
  if (!isOffseason) {
    try {
      simModelPick = await pickSimModel(db, Number(season), currentWeek, Date.now(), anyPickedModel);
    } catch (err) {
      log.warn("projection model read failed: this run uses the consensus", { err: err instanceof Error ? err.message : String(err) });
      simModelPick = { model: null, source: "consensus", reason: "model read failed" };
    }
  }
  report.projectionSource = simModelPick.source;
  report.projectionSourceReason = simModelPick.reason;

  // The projection model's next-season save, read all year. Every league's values are priced from it (leagueValues),
  // and outside the regular season it is also every player's strength (the user's call, 12/02: no sim on market
  // values or Sleeper's empty early-year projections). Outside the season no save to read = no run: the leagues keep
  // their last odds, and the in-app Simulator is still there. In season the run goes on without it: the players'
  // strengths don't come from it then, and the values fall back to the flat multipliers (report.pricedFlat).
  let nextSave: NextSeasonSave | null = null;
  try {
    nextSave = await readNextSeasonSave(db, hubSeason(new Date()));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (isOffseason) throw new SimInputsUnavailable(`next-season projections unreadable: ${message}`);
    log.warn("next-season save unreadable: this run's values use the flat multipliers", { err: message });
  }
  if (isOffseason) {
    if (!nextSave?.rows.length) throw new SimInputsUnavailable("no next-season projection save");
    report.projectionSource = "model";
    report.projectionSourceReason = `next-season save of ${nextSave.season} week ${nextSave.week} (${nextSave.rows.length} players, ${nextSave.takenAt})`;
  } else if (!nextSave?.rows.length) {
    log.warn("no next-season save: this run's values use the flat multipliers");
  }
  // The lines a league's values are priced from (null: the flat multipliers).
  const valueLines = input.measure?.flatValues ? null : nextSave?.rows ?? null;
  const linesByScoring = new Map<string, Map<string, number>>();
  const offseasonLinesFor = (scoring: Record<string, number>): Map<string, number> | null => {
    if (!isOffseason || !nextSave) return null;
    const key = JSON.stringify(scoring);
    let lines = linesByScoring.get(key);
    if (!lines) { lines = nextSeasonLines(nextSave.rows, scoring); linesByScoring.set(key, lines); }
    return lines;
  };

  // FantasyCalc values for the formats these leagues use, plus the superflex dynasty map the rookie market is
  // ranked by in the offseason. Each load refreshes its cache itself.
  const leagueQbFormats = [...new Set(leagues.map((l) => getLeagueNumQbs(l)))];
  const dynastyByNumQbs: Record<number, FcValueMap | null> = {};
  const redraftByNumQbs: Record<number, FcValueMap | null> = {};
  await Promise.all([
    ...[...new Set([...leagueQbFormats, ...(isOffseason ? [2] : [])])].map(async (n) => { dynastyByNumQbs[n] = await loadFcMap(n, true); }),
    ...leagueQbFormats.map(async (n) => { redraftByNumQbs[n] = await loadFcMap(n, false); }),
  ]);
  const fc2qb = dynastyByNumQbs[2];
  if (isOffseason && !fc2qb) throw new SimInputsUnavailable("FantasyCalc values unavailable");

  // The rookie class tracks the calendar (it rolls Jan 1), as the browser's pool does.
  const rookieClass = BASE_YEAR;
  const [players, { items: rawProjItems, isSeasonMode: projIsSeasonMode }, playerStats, rookies] = await Promise.all([
    fetchSlimPlayers(paced),
    fetchRawProjections(season, currentWeek, paced),
    fetchPlayerStats(season, currentWeek, paced),
    isOffseason && fc2qb ? fetchRookieMarket(rookieClass, fc2qb, paced) : Promise.resolve([]),
  ]);
  if (Object.keys(players).length === 0) throw new SimInputsUnavailable("Sleeper's player list unavailable");

  // Boards and the NFL seasons a league's order reads, loaded the first time a league needs them, once per run.
  const now = new Date();
  const marketPickValues = isOffseason && fc2qb ? parseFantasyCalcValues(fc2qb.raw).pickValues : {};
  const ownerBoards = new Map<string, Promise<OwnerBoard | null>>();
  const ownerBoardFor = (userId: string): Promise<OwnerBoard | null> => {
    let p = ownerBoards.get(userId);
    if (!p) {
      const theirLeagues = [...owners.userIdBySleeperId].filter(([, uid]) => uid === userId).flatMap(([sid]) => owners.leaguesBySleeperId.get(sid) ?? []);
      p = loadOwnerBoard(db, userId, rookieClass, marketPickValues, theirLeagues).catch((err: unknown) => {
        log.warn("owner board read failed: that team takes the market's best available", { err: String(err) });
        return null;
      });
      ownerBoards.set(userId, p);
    }
    return p;
  };
  let seasonLines: Promise<SeasonLine[] | null> | null = null;
  const seasonLinesOnce = (): Promise<SeasonLine[] | null> => {
    seasonLines ??= getSeasonLines(finishedSeasons(now)).catch((err: unknown) => {
      log.warn("NFL season lines unavailable: boards stay in OVR order", { err: String(err) });
      return null;
    });
    return seasonLines;
  };

  // Sleeper's projections for every regular-season week still to play, through the latest one any league plays
  // before its playoffs (byes, injury return dates), and for the weeks their playoff rounds are played in (who is
  // back for the bracket: a player on bye in the last regular-season week).
  const [weeklyProjectionWeeks, currentWeekGames] = await Promise.all([
    fetchWeeklyProjectionWeeks(season, simProjectionWeeks(currentWeek, leagues), projIsSeasonMode ? null : rawProjItems, currentWeek, paced),
    fetchCurrentWeekGames(currentWeek),
  ]);

  /** A league's Simulator input, everything but the lines it is run on (`model` null: the consensus). */
  const prepareOne = async (league: SleeperLeague): Promise<{ simArgs: SimulateLeagueArgs; valueSource: LeagueValues["source"] } | "no values" | null> => {
    const numQbs = getLeagueNumQbs(league);
    const fcDynasty = dynastyByNumQbs[numQbs];
    const fcRedraft = redraftByNumQbs[numQbs];
    if (!fcDynasty || !fcRedraft) {
      log.error("league not simulated: FantasyCalc values unavailable for its format", { leagueId: league.league_id, numQbs });
      return "no values";
    }
    const core = await fetchLeagueCore(league, paced);
    if (!core) return null;
    const scoringSettings = league.scoring_settings ?? DEFAULT_SCORING;
    const priced = leagueValues({
      dynasty: fcDynasty.bySleeperId, redraft: fcRedraft.bySleeperId, players, league, rosterCount: core.rosters.length, next: valueLines,
    });
    const leagueAdjustedFcValues = priced.dynasty;
    const leagueAdjustedRedraftValues = priced.redraft;

    // Every regular-season week, played or not: played weeks give the scores, the rest Sleeper's real schedule.
    // In the league's playoffs also the playoff weeks so far, and its bracket: the games decided stay decided and
    // only the ones left are played (simulateLeague's winnersBracket). A bracket that can't be read leaves the run
    // to replay the bracket from the final seeding, as before.
    let leagueWeeklyMatchups: Record<string, { week: number; matchups: SleeperMatchup[] }[]> = {};
    let winnersBracket: BracketMatch[] | null = null;
    if (currentWeek > 0) {
      const results = await withConcurrency(simMatchupWeeks(league, currentWeek), async (week) => ({
        week,
        matchups: (await paced<SleeperMatchup[]>(`${SLEEPER_BASE_URL}/league/${league.league_id}/matchups/${week}`)) ?? [],
      }), WEEKLY_MATCHUP_CONCURRENCY);
      leagueWeeklyMatchups = { [league.league_id]: results };
      if (currentWeek > getRegularSeasonWeeks(league)) {
        const bracket = await paced<BracketMatch[]>(`${SLEEPER_BASE_URL}/league/${league.league_id}/winners_bracket`);
        winnersBracket = Array.isArray(bracket) ? bracket : null;
        if (!winnersBracket) log.warn("winners bracket unreadable: the bracket is replayed from the final seeding", { leagueId: league.league_id });
      }
    }

    let projectedRookiesByRoster: ReturnType<typeof projectRookiesByRoster> = new Map();
    if (isOffseason && !rookieDraftDone(core.draftSettings)) {
      // A linked account's team picks down its board in this league's order; the rest take the market's best
      // available. Once the league has drafted there's nothing to project.
      const ownLists: { rosterId: number; rows: readonly DraftBoardProspect[] }[] = [];
      // A rookie FantasyCalc hasn't valued yet: his consensus place's pick value, off the first board in the league.
      let unvaluedRookieValue: ((r: RookieBoardPlayer) => number) | undefined;
      for (const roster of core.rosters) {
        const userId = rosterOwnerUserId(roster, owners.userIdBySleeperId);
        if (!userId) continue;
        const board = await ownerBoardFor(userId);
        if (!board?.prospects.length) continue;
        const lines = await seasonLinesOnce();
        ownLists.push({ rosterId: Number(roster.roster_id), rows: ownerBoardRows(board, league, lines, rookieClass, now) });
        unvaluedRookieValue ??= consensusPlaceholder(board.prospects, pickValueCurve(board.pickValues, rookieClass));
      }
      const lists = leagueRookieLists(rookies, ownLists, (id) => fc2qb?.bySleeperId[id]);
      projectedRookiesByRoster = projectRookiesByRoster({
        selectedLeague: league, nflState, draftSettings: core.draftSettings, rosters: core.rosters, rookies: lists.pool,
        allPicks: core.allPicks, leagueAdjustedFcValues, ownPickLists: lists.ownPickLists, unvaluedRookieValue,
      });
      if (projectedRookiesByRoster.size > 0) report.ownBoardTeams += lists.ownPickLists.size;
    }

    const simArgs: SimulateLeagueArgs = {
      selectedLeague: league,
      rosters: core.rosters,
      players: players as unknown as Record<string, SleeperPlayer>,
      nflState,
      projectionData: buildProjectionRows(rawProjItems, projIsSeasonMode, scoringSettings, players),
      projectionWeek: projIsSeasonMode ? 0 : currentWeek,
      playerStats,
      leagueWeeklyMatchups,
      standings: core.standings,
      users: core.userNames,
      leagueAdjustedFcValues,
      leagueAdjustedRedraftValues,
      projectedRookiesByRoster,
      weeklyProjections: scoreWeeklyProjections(weeklyProjectionWeeks, scoringSettings),
      currentWeekGames,
      // A fresh seed each run: no one browser's saved seed to match.
      simSalt: input.measure?.simSalt ?? Math.floor(Math.random() * 1_000_000),
      model: null,
      offseasonLines: offseasonLinesFor(scoringSettings),
      winnersBracket,
    };
    return { simArgs, valueSource: priced.source };
  };
  /** The model for a league run on `source` (null: the consensus; also when Model was picked and no save is in the
   *  window, as on the account's devices). */
  const modelFor = (source: SimModelPick["source"], league: SleeperLeague) => {
    const model = source === "model" ? simModelPick.picked ?? simModelPick.model : null;
    return model?.forLeague(league.scoring_settings ?? DEFAULT_SCORING) ?? null;
  };

  const started = await withConcurrency(
    [...targets],
    async (target) => {
      const leagueId = target.league.league_id;
      let prepared: Awaited<ReturnType<typeof prepareOne>> = null;
      try {
        prepared = await prepareOne(target.league);
      } catch (err) {
        log.error("league simulation failed", { leagueId, err: err instanceof Error ? err.message : String(err) });
      }
      if (prepared === "no values") { report.skippedNoValues.push(leagueId); return; }
      if (!prepared) { report.failed.push(leagueId); return; }
      const { simArgs, valueSource } = prepared;
      // The league's accounts by the lines they read (one group almost always; outside the season always). Each
      // group's odds go to its own accounts; the shared history keeps the first group's (the rule's lines when an
      // account reads them).
      const groups = isOffseason
        ? [{ source: simModelPick.source, userIds: [...target.userIds] }]
        : sourceGroups(target.userIds, picks, simModelPick.source);
      let saved = false;
      for (const [index, group] of groups.entries()) {
        let rows: SimulationTeamRow[] | null = null;
        try {
          const args: SimulateLeagueArgs = { ...simArgs, model: isOffseason ? null : modelFor(group.source, target.league) };
          input.measure?.onInputs?.(leagueId, args);
          rows = simulateLeague(args)?.rows ?? null;
        } catch (err) {
          log.error("league simulation failed", { leagueId, source: group.source, err: err instanceof Error ? err.message : String(err) });
        }
        if (!rows?.length) continue;
        if (!isOffseason) report.runsBySource[group.source]++;
        input.measure?.onLeague(leagueId, rows, valueSource);
        const computedAt = new Date().toISOString();
        // Saved as each league finishes, so a run cut short keeps every league already done.
        for (const userId of group.userIds) {
          const { error } = await db.from("league_simulations")
            .upsert(accountSimRows(userId, leagueId, rows, computedAt), { onConflict: "user_id,league_id,roster_id" });
          if (error) { log.error("league_simulations upsert failed", { leagueId, err: error.message }); continue; }
          report.accountRowsWritten += rows.length;
        }
        if (historyDb && index === 0) {
          const written = await writeHistoryRows(historyDb, rows.map((row) => ({
            league_id: leagueId, roster_id: row.rosterId, season, week: currentWeek,
            playoff_odds: row.playoffOdds ?? 0, title_odds: row.titleOdds ?? 0, expected_wins: row.expectedWins ?? 0,
            avg_finish: row.avgFinish ?? 0, finish_range: row.finishRange ?? "", computed_at: computedAt,
          })));
          report.historyRowsWritten += written;
        }
        saved = true;
      }
      if (!saved) { report.failed.push(leagueId); return; }
      if (valueSource === "position") report.pricedFlat.push(leagueId);
      report.simulated.push(leagueId);
    },
    LEAGUE_CONCURRENCY,
    { shouldBail: () => Date.now() > stopStartingAt },
  );
  report.notStarted = targets.slice(started.length).map((t) => t.league.league_id);
  return report;
}
