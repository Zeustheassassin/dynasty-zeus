// ============================================================
// Cron — Weekly simulator odds-snapshot history
// ============================================================
// Runs on a Vercel cron schedule. Discovers every dynasty league any
// registered user belongs to (deduped by league_id — a league shared
// by several registered users is simulated once), reconstructs the
// same inputs the interactive Simulator tab uses (rosters, standings,
// weekly matchup history, league-adjusted FantasyCalc values, Sleeper
// projections/stats, and — offseason only — a projected rookie pool),
// and calls the SAME `simulateLeague` engine the client uses. Results
// are appended (not overwritten) to league_simulation_history so a
// later chart (Phase F stage F2) can plot playoff/title odds over
// time. This is separate from `league_simulations`, the per-user
// "last run" cache the client's "Run All Sims" button writes to —
// that table and flow are untouched.
//
// Deliberate simplifications vs. the interactive tab (both inherent
// to being a shared, non-personalized background job — see
// [[project_platform_upgrade_plan_july15]] Phase F / stage F1):
//   - Projections use the Sleeper source only (FantasyPros/numberFire
//     are per-user opt-in toggles with no server equivalent).
//   - The offseason mock rookie draft (positional value stage 8,
//     2026-11-28; the user's H-5 call, "the same split as the live draft"):
//     a team a registered user owns picks down that user's board in the
//     league's order, everyone else takes the market's best available — the
//     class's rookies off Sleeper's ADP list and FantasyCalc's it doesn't list
//     yet (lib/helpers/rookiePool.ts, which the browser's pool is built with
//     too). See lib/helpers/simRookies.ts. Until then every team took the best
//     available off a Google Sheet's names (a 2026-only list, now gone).
//     The in-app Simulator splits the same way. A rookie FantasyCalc hasn't
//     valued yet is worth his consensus place's pick value until it does.
//
// Auth + idempotency mirror app/api/cron/league-transactions:
//   - Authorization: Bearer ${CRON_SECRET}
//   - Service-role Supabase client bypasses RLS
//   - Upsert with onConflict (league_id, roster_id, season, week) so a
//     retried/duplicate run for the same week overwrites cleanly
//     instead of accumulating dupes.
//
// Every Sleeper request (api.sleeper.app and the api.sleeper.com
// projections host) goes through one createPacer at SIM_HISTORY_CRON_RPM
// (Sleeper call-budget plan Stage 2, 2026-10-10). Its concurrency caps alone
// bounded calls in flight, not calls per minute — 5 leagues x (4 core + 4
// matchup) in flight at ~150ms each is far past Sleeper's ~1000/min.
// Each call also takes a "background" slot in the global Sleeper budget
// (lib/server/sleeperBudget.ts, Stage 4), so the run only calls while the
// shared 10s window is under 60. A call still waiting past the time budget
// + grace throws, failing its league (no odds written for it) instead of
// simulating on missing weeks.
// ============================================================

import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "../../../../lib/supabaseAdmin";
import { safeFetch, withConcurrency, createPacer } from "../../../../lib/sleeperServer";
import { getFcValues, type FcRawEntry } from "../../../../lib/server/fcValues";
import {
  CURRENT_YEAR, BASE_YEAR,
  computeScoringMultipliers, applyScoringMultipliers, computeLeagueFpts,
  getLeagueNumQbs, DEFAULT_SCORING, isDynastyLeague,
  buildLeaguePickPool, isValidNflState,
  applyPickValueOverrides, cleanPickValueOverrides, parseFantasyCalcValues,
} from "../../../../lib/helpers";
import { loadLiveLeagues } from "../../../../lib/leagueChain";
import {
  SLEEPER_BASE_URL, SLEEPER_PROJECTIONS_BASE,
  SLEEPER_PLAYERS_TIMEOUT_MS, SLEEPER_REQUEST_TIMEOUT_MS, SIM_HISTORY_CRON_RPM, SLEEPER_BUDGET_JOB_GRACE_MS,
  SIM_HISTORY_CRON_TIME_BUDGET_MS, ESPN_SCOREBOARD_BASE_URL,
} from "../../../../lib/constants";
import { parseEspnScoreboard, type EspnEvent } from "../../../../lib/espnScoreboard";
import { waitForSleeperSlot } from "../../../../lib/server/sleeperBudget";
import { simulateLeague } from "../../../../lib/helpers/simulation";
import { buildStandingRows } from "../../../../lib/helpers/standings";
import {
  getRegularSeasonWeeks, remainingRegularSeasonWeeks, scoreWeeklyProjections, trimSleeperProjectionWeek,
  type WeeklyProjectionWeek,
} from "../../../../lib/helpers/weeklyProjections";
import { projectRookiesByRoster, rookieDraftDone } from "../../../../lib/helpers/rookieProjection";
import { rookieMarketPool, ROOKIE_ADP_QUERY } from "../../../../lib/helpers/rookiePool";
import {
  consensusPlaceholder, leagueRookieLists, ownerBoardRows, rosterOwnerUserId, type OwnerBoard,
} from "../../../../lib/helpers/simRookies";
import { pickValueCurve } from "../../../../lib/helpers/leagueBoard";
import {
  DRAFT_BOARD_COLUMNS, DRAFT_BOARD_POSITIONS, sortDraftBoard, type DraftBoardProspect,
} from "../../../../lib/helpers/draftBoard";
import { finishedSeasons, type SeasonLine } from "../../../../lib/helpers/nflSeasonLines";
import { getSeasonLines } from "../../../../lib/server/nflSeasonLines";
import { logger } from "../../../../lib/logger";
import { verifyCron } from "../../../../lib/server/verifyCron";
import type {
  SleeperLeague, SleeperRoster, SleeperUser, SleeperDraft, SleeperTradedPick,
  SleeperMatchup, SleeperNFLState, SleeperPlayer, StandingRow, ProjectionRow,
  RookieBoardPlayer, AugmentedPick, TeamGameState,
} from "../../../../lib/types";
import type { PlayerUsage } from "../../../../hooks/usePlayerStats";
import { fantasySkillPosition } from "../../../../lib/helpers/playerPosition";
import { pickSimModel, type SimModelPick } from "../../../../lib/projections/simModelData";

const log = logger("cron/simulation-history");

// 800s needs Vercel Pro. 300 until Stage 4 of the Sleeper call-budget plan (2026-10-10): the global
// budget holds background jobs to 360 calls/min, and Week 17's ~1,880 calls take ~313s at that.
export const maxDuration = 800;

// Per-league / per-Sleeper-user concurrency cap — matches the other crons
// so overlapping runs keep a similar load profile against Sleeper.
const CONCURRENCY = 5;

// Cap on simultaneous weekly-matchup fetches WITHIN one league's simulateOneLeague call
// (code-review catch: this was an uncapped Promise.all over every elapsed week of the season —
// late-season that's up to 16 concurrent calls per league, and this whole block already runs
// inside the CONCURRENCY=5 outer per-league fan-out, so the real peak was up to 5*16=80
// concurrent Sleeper calls just for matchups, before fetchLeagueCore's own 4-per-league fan-out
// on top — the same "per-item cap alone still bursts when the outer loop isn't bounded" shape
// the cross-league-intel 429 incident hit). 4 keeps the per-league burst modest regardless of
// how far into the season a run happens, without adding a second wall-clock budget to reason
// about.
const WEEKLY_MATCHUP_CONCURRENCY = 4;

// Wall-clock ceiling for starting NEW league-simulation batches (the dominant
// cost — one fetchLeagueCore + simulateLeague per league — and the one whose
// size scales with total unique dynasty leagues across every registered
// user), well under `maxDuration` (800s) so in-flight work can finish and
// write its rows before Vercel kills the function outright — which would
// silently drop every remaining league's odds for this run instead of the
// graceful early-stop this guard gives. Same shape as
// league-transactions/route.ts's TIME_BUDGET_MS (720s of 800 here; 270 of 300 there).
const TIME_BUDGET_MS = SIM_HISTORY_CRON_TIME_BUDGET_MS;

/** safeFetch behind this run's pacer and the global budget — every Sleeper request goes through
 *  one. Null when Sleeper fails; throws SleeperBudgetTimeoutError when no budget slot came in time. */
type PacedFetch = <T>(url: string, timeoutMs?: number) => Promise<T | null>;

// ── Slim player shape — mirrors app/api/players/route.ts's SlimPlayer.
// Only the fields simulateLeague/projectRookiesByRoster actually read.
// Cast to Record<string, SleeperPlayer> at the simulateLeague boundary,
// same as the real client players map (which is this same slim shape
// merged with FC `.value`, see app/hooks/useAppState.ts's loadPlayers).
interface SimPlayer {
  player_id: string;
  full_name: string;
  position: string;
  team: string | null;
  years_exp: number | null;
  value?: number;
}

async function fetchSlimPlayers(paced: PacedFetch): Promise<Record<string, SimPlayer>> {
  const raw = await paced<Record<string, Record<string, unknown>>>(
    `${SLEEPER_BASE_URL}/players/nfl`,
    SLEEPER_PLAYERS_TIMEOUT_MS
  );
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

// ── FantasyCalc raw-entry parsing (getFcValues hands back the raw FantasyCalc
// API response — the same array fc_values_cache / fc_redraft_values_cache store).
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

/** One format's FantasyCalc values, or null when there is nothing usable. getFcValues refreshes the
 *  cache itself (fresh cache -> live fetch -> expired cache), so this never depends on a user having
 *  warmed it — and null means a league in that format must NOT be simulated: with an empty map the
 *  sim silently scores every projection-less player 0 and the odds would be stored as a fake data point. */
async function loadFcMap(numQbs: number, isDynasty: boolean): Promise<FcValueMap | null> {
  const result = await getFcValues(numQbs === 1 ? 1 : 2, isDynasty);
  return result ? parseFcRawEntries(result.data) : null;
}

// ── Sleeper-only projections (mirrors hooks/useProjections.ts's Sleeper
// branch — raw stats are league-independent; per-league fpts are computed
// per-league below via computeLeagueFpts using each league's own scoring).
interface RawProjItem {
  player_id?: string | number;
  player?: { position?: string };
  stats?: Record<string, number>;
}

const PROJ_POS_PARAMS = "position[]=QB&position[]=RB&position[]=WR&position[]=TE";

async function fetchRawProjections(
  season: string,
  currentWeek: number,
  paced: PacedFetch
): Promise<{ items: RawProjItem[]; isSeasonMode: boolean }> {
  if (currentWeek <= 0) {
    const url = `${SLEEPER_PROJECTIONS_BASE}/${season}?season_type=regular&${PROJ_POS_PARAMS}`;
    const data = await paced<RawProjItem[]>(url);
    return { items: Array.isArray(data) ? data : [], isSeasonMode: true };
  }
  const url = `${SLEEPER_PROJECTIONS_BASE}/${season}/${currentWeek}?season_type=regular&${PROJ_POS_PARAMS}`;
  const data = await paced<RawProjItem[]>(url);
  return { items: Array.isArray(data) ? data : [], isSeasonMode: false };
}

/** Trimmed Sleeper projections for each of `weeks` (lib/helpers/weeklyProjections.ts). The current
 *  week reuses the raw items already fetched for projectionData; a week that fails or comes back
 *  empty is left out, and simulateLeague then falls back for every league this run. */
async function fetchWeeklyProjectionWeeks(
  season: string,
  weeks: number[],
  currentWeekItems: RawProjItem[] | null,
  currentWeek: number,
  paced: PacedFetch
): Promise<Record<number, WeeklyProjectionWeek>> {
  const out: Record<number, WeeklyProjectionWeek> = {};
  await withConcurrency(weeks, async (week) => {
    const items = week === currentWeek && currentWeekItems
      ? currentWeekItems
      : await paced<RawProjItem[]>(
          `${SLEEPER_PROJECTIONS_BASE}/${season}/${week}?season_type=regular&${PROJ_POS_PARAMS}`,
          SLEEPER_PLAYERS_TIMEOUT_MS
        );
    const trimmed = trimSleeperProjectionWeek(Array.isArray(items) ? items : []);
    if (Object.keys(trimmed).length > 0) out[week] = trimmed;
    else log.warn("weekly projections missing — leagues fall back to hashed byes", { season, week });
  }, WEEKLY_MATCHUP_CONCURRENCY);
  return out;
}

/** This week's NFL scoreboard keyed by team (ESPN — the same parse as /api/nfl-scoreboard), so games
 *  already played count their real points (simulateLeague's currentWeekGames; this run's matchup
 *  fetch has the scores). Null in the offseason or when ESPN fails: the week is simulated whole. */
async function fetchCurrentWeekGames(currentWeek: number): Promise<Record<string, TeamGameState> | null> {
  if (currentWeek <= 0) return null;
  try {
    const res = await fetch(`${ESPN_SCOREBOARD_BASE_URL}?week=${currentWeek}&seasontype=2`, {
      signal: AbortSignal.timeout(SLEEPER_REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const games = parseEspnScoreboard(Array.isArray(json?.events) ? (json.events as EspnEvent[]) : []);
    return Object.keys(games).length > 0 ? games : null;
  } catch (err) {
    log.warn("ESPN scoreboard unavailable — this week is simulated whole", { err: String(err) });
    return null;
  }
}

function buildProjectionRows(
  rawItems: RawProjItem[],
  isSeasonMode: boolean,
  scoringSettings: Record<string, number>,
  players: Record<string, SimPlayer>
): ProjectionRow[] {
  const rows: ProjectionRow[] = [];
  rawItems.forEach((item) => {
    const pos = item.player?.position ?? "";
    if (!["QB", "RB", "WR", "TE"].includes(pos) || !item.player_id) return;
    const fpts = computeLeagueFpts(item.stats ?? {}, scoringSettings, pos);
    if (fpts <= 0) return;
    const id = String(item.player_id);
    const p = players[id];
    rows.push({
      sleeperId: id,
      full_name: p?.full_name ?? "",
      position: pos,
      team: p?.team ?? null,
      fpts: isSeasonMode ? fpts / 17 : fpts,
      sources: ["sleeper"],
      kickoffAt: null,
      stats: null,
      sourceFpts: null,
    });
  });
  return rows;
}

// ── Player usage aggregation — ports hooks/usePlayerStats.ts's pure
// aggregate() logic (that hook itself is "use client" and can't be
// imported here). Only needed in-season.
interface RawStatItem {
  off_snp?: number;
  tm_off_snp?: number;
  rec_tgt?: number;
  rush_att?: number;
}

async function fetchPlayerStats(
  season: string,
  currentWeek: number,
  paced: PacedFetch
): Promise<Record<string, PlayerUsage> | null> {
  if (currentWeek < 2) return null;
  const lookback = 4;
  const weeks: number[] = [];
  for (let w = currentWeek - 1; w >= Math.max(1, currentWeek - lookback); w--) weeks.push(w);
  if (!weeks.length) return null;
  const recentWeeks = weeks.slice(0, 2);

  // Path shape matters: the older /stats/nfl/{season}/{week}?season_type=regular form
  // returns {} for every player, which silently zeroed all usage data.
  const weekData = await Promise.all(
    weeks.map((w) =>
      paced<Record<string, RawStatItem>>(`${SLEEPER_BASE_URL}/stats/nfl/regular/${season}/${w}`)
    )
  );

  const playerMap: Record<string, { targets: number; carries: number; snaps: number; teamSnaps: number; weeks: number }> = {};
  const recentMap: typeof playerMap = {};

  weeks.forEach((w, idx) => {
    const isRecent = recentWeeks.includes(w);
    const data = weekData[idx] ?? {};
    for (const [pid, s] of Object.entries(data)) {
      const snaps = s.off_snp ?? 0;
      const teamSnaps = s.tm_off_snp ?? 0;
      const targets = s.rec_tgt ?? 0;
      const carries = s.rush_att ?? 0;
      if (snaps < 5 && targets === 0 && carries === 0) continue;

      if (!playerMap[pid]) playerMap[pid] = { targets: 0, carries: 0, snaps: 0, teamSnaps: 0, weeks: 0 };
      playerMap[pid].targets += targets;
      playerMap[pid].carries += carries;
      playerMap[pid].snaps += snaps;
      playerMap[pid].teamSnaps += teamSnaps;
      playerMap[pid].weeks += 1;

      if (isRecent) {
        if (!recentMap[pid]) recentMap[pid] = { targets: 0, carries: 0, snaps: 0, teamSnaps: 0, weeks: 0 };
        recentMap[pid].targets += targets;
        recentMap[pid].carries += carries;
        recentMap[pid].snaps += snaps;
        recentMap[pid].teamSnaps += teamSnaps;
        recentMap[pid].weeks += 1;
      }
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
      avgTargets, avgCarries, snapPct, gamesPlayed: d.weeks,
      recentTargets, recentCarries, recentSnapPct,
      targetTrend: recentTargets - avgTargets,
      carryTrend: recentCarries - avgCarries,
      snapTrend: recentSnapPct - snapPct,
    };
  }
  return result;
}

// ── The offseason mock rookie draft's lists (positional value stage 8) ──
// The market: the class's rookies off Sleeper's ADP list (one paced call, ~2.9 MB; the list holds
// every player with a dynasty ADP, veterans too, so rookiePool keeps the class's only) and
// FantasyCalc's rookies of the class Sleeper doesn't list yet, by FC superflex dynasty value.
async function fetchRookieMarket(
  classYear: number,
  fc2qb: FcValueMap,
  paced: PacedFetch
): Promise<RookieBoardPlayer[]> {
  const adpRaw = await paced<unknown[]>(
    `${SLEEPER_PROJECTIONS_BASE}/${encodeURIComponent(String(classYear))}${ROOKIE_ADP_QUERY}`,
    SLEEPER_PLAYERS_TIMEOUT_MS
  );
  return rookieMarketPool(Array.isArray(adpRaw) ? adpRaw : [], fc2qb.raw, classYear);
}

/** One registered user's board for the class, their pick values and leagues; null when the board
 *  can't be read (their team then takes the market's best available, like everyone else's). */
async function loadOwnerBoard(
  supabase: SupabaseClient,
  userId: string,
  classYear: number,
  marketPickValues: Record<string, number>,
  leagues: readonly SleeperLeague[],
): Promise<OwnerBoard | null> {
  const [prospects, overrides] = await Promise.all([
    supabase
      .from("prospects")
      .select(DRAFT_BOARD_COLUMNS)
      .eq("user_id", userId)
      .eq("draft_class_year", classYear)
      .in("position", [...DRAFT_BOARD_POSITIONS]),
    supabase.from("pick_value_overrides").select("overrides").eq("user_id", userId).maybeSingle(),
  ]);
  if (prospects.error) {
    log.warn("owner board read failed — that team takes the market's best available", { err: prospects.error.message });
    return null;
  }
  // No pick values of their own (or a failed read): FantasyCalc's, as the app falls back.
  if (overrides.error) log.warn("pick_value_overrides read failed — FantasyCalc's pick values", { err: overrides.error.message });
  const own = overrides.error ? {} : cleanPickValueOverrides((overrides.data as { overrides?: unknown } | null)?.overrides ?? {});
  return {
    prospects: sortDraftBoard((prospects.data ?? []) as unknown as DraftBoardProspect[]),
    pickValues: applyPickValueOverrides(marketPickValues, own),
    leagues,
  };
}

// ── Per-league core data — the fetch itself ports hooks/useLeagueOverview.ts's shape using
// safeFetch instead of the client sleeperApi proxy (that hook is "use client" and its own
// localStorage-cached fetch layer can't run here); pick-slot assignment reuses the shared
// buildLeaguePickPool(..., "overview") directly, see the comment inside fetchLeagueCore below.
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
  const userList = Array.isArray(users) ? users : [];
  const tradedPicksList = Array.isArray(tradedPicks) ? tradedPicks : [];
  const draftList = Array.isArray(drafts) ? drafts : [];

  const userNames: Record<string, string> = {};
  userList.forEach((u) => {
    userNames[u.user_id] = u.display_name || u.username || "Team";
  });

  // Shared with useAppState.loadRoster/useSpyState/useLeagueOverview (lib/helpers/picks.ts; see
  // __tests__/hooks/pickWindowCopies.test.ts for the pinned per-mode behavior). The picks feed only
  // the offseason mock rookie draft, so this reads the "perLeague" mode the in-app Simulator's
  // picks come from (useAppState.loadRoster): every round the league drafts, and a pick labelled
  // by its roster when the draft order isn't set. Until 2026-11-28 it read "overview" (4 rounds,
  // a bare-round label without the order), which left a league with no draft order set with no
  // projected rookies at all.
  const allPicks: AugmentedPick[] = buildLeaguePickPool(rosterList, tradedPicksList, draftList, "perLeague", league.season);
  const currentDraft = draftList.find((d) => d.season === CURRENT_YEAR) ?? null;

  const standings: StandingRow[] = buildStandingRows(rosterList);

  return { rosters: rosterList, userNames, allPicks, draftSettings: currentDraft, standings };
}

interface HistoryRow {
  league_id: string;
  roster_id: number;
  season: string;
  week: number;
  playoff_odds: number;
  title_odds: number;
  expected_wins: number;
  avg_finish: number;
  finish_range: string;
  computed_at: string;
}

/** Upserts one league's rows, chunked to Supabase's per-request row limit. Called as soon as
 *  EACH league finishes (not once at the end of the whole run) so a Vercel hard-kill past
 *  maxDuration only loses the rows of leagues still in flight, not every league already
 *  simulated this run — see the TIME_BUDGET_MS comment above. */
async function writeHistoryRows(supabase: SupabaseClient, rows: HistoryRow[]): Promise<number> {
  let written = 0;
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    const { error, data } = await supabase
      .from("league_simulation_history")
      .upsert(chunk, { onConflict: "league_id,roster_id,season,week" })
      .select("id");
    if (error) {
      log.error("league_simulation_history upsert failed", { batchStart: i, err: error.message });
      continue;
    }
    written += Array.isArray(data) ? data.length : 0;
  }
  return written;
}

export async function GET(req: NextRequest): Promise<Response> {
  const unauthorized = verifyCron(req, log);
  if (unauthorized) return unauthorized;

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    log.error("Supabase service-role env vars not configured");
    return NextResponse.json({ error: "Server misconfiguration" }, { status: 500 });
  }

  const runStartedAt = Date.now();

  // Every Sleeper request this run waits its turn here, then for room in the
  // global budget's window — giving up (throwing) past the time budget + grace.
  const pace = createPacer(SIM_HISTORY_CRON_RPM);
  const budgetDeadline = runStartedAt + TIME_BUDGET_MS + SLEEPER_BUDGET_JOB_GRACE_MS;
  let sleeperCalls = 0;
  const paced: PacedFetch = async <T,>(url: string, timeoutMs?: number) => {
    await pace();
    await waitForSleeperSlot("background", { deadlineAt: budgetDeadline });
    sleeperCalls++;
    return safeFetch<T>(url, timeoutMs);
  };

  // ── 1. Discover unique dynasty leagues across every registered user ──
  const { data: links, error: linksErr } = await supabase
    .from("user_sleeper_links")
    .select("user_id,sleeper_user_id");
  if (linksErr) {
    log.error("user_sleeper_links read failed", { err: linksErr.message });
    return NextResponse.json({ error: "DB read failed" }, { status: 500 });
  }

  // Each linked Sleeper account's registered user: their team in a league picks down their board
  // in the offseason mock rookie draft.
  const userIdBySleeperId = new Map<string, string>();
  for (const l of (links ?? []) as { user_id?: string | null; sleeper_user_id?: string | null }[]) {
    if (l.sleeper_user_id && l.user_id && !userIdBySleeperId.has(String(l.sleeper_user_id))) {
      userIdBySleeperId.set(String(l.sleeper_user_id), String(l.user_id));
    }
  }
  const uniqueSleeperIds = [...new Set((links ?? []).map((l) => l.sleeper_user_id as string))];
  const leagueMap = new Map<string, SleeperLeague>();
  // Every league of each account's (not only the dynasty ones): a user's usual format reads them all.
  const leaguesBySleeperId = new Map<string, SleeperLeague[]>();
  await withConcurrency(
    uniqueSleeperIds,
    async (sleeperUserId) => {
      // This season's leagues, plus last season's that haven't renewed yet (lib/leagueChain.ts).
      const userLeagues = await loadLiveLeagues((season) =>
        paced<SleeperLeague[]>(`${SLEEPER_BASE_URL}/user/${sleeperUserId}/leagues/nfl/${season}`));
      const list = Array.isArray(userLeagues) ? userLeagues : [];
      leaguesBySleeperId.set(String(sleeperUserId), list);
      list.filter(isDynastyLeague).forEach((l) => leagueMap.set(l.league_id, l));
    },
    CONCURRENCY
  );
  const leagues = [...leagueMap.values()];

  if (!leagues.length) {
    return NextResponse.json({ ok: true, leaguesFound: 0, leaguesSimulated: 0, rowsWritten: 0 });
  }

  // ── 2. Shared, league-independent data — fetched once for the whole run ──
  const [players, nflState] = await Promise.all([
    fetchSlimPlayers(paced),
    paced<SleeperNFLState>(`${SLEEPER_BASE_URL}/state/nfl`),
  ]);
  // currentWeek/isOffseason drive every league's simulation mode this run — a failed fetch (or a
  // 200 response with an unexpected/malformed body — safeFetch casts the JSON with no runtime
  // shape check, so a bare null-check alone would miss that case) must not silently masquerade
  // as "offseason" (week 0), which would corrupt every league's history row (code-review catch:
  // isValidNflState added after the original null-check-only version shipped).
  if (!isValidNflState(nflState)) {
    log.error("Sleeper /state/nfl unavailable or malformed — aborting run rather than guessing the current week");
    return NextResponse.json({ ok: false, error: "NFL state unavailable" }, { status: 502 });
  }
  const currentWeek =
    nflState.season_type === "regular" && Number(nflState.week || 0) > 0 ? Number(nflState.week) : 0;
  const season = nflState.season ?? CURRENT_YEAR;
  const isOffseason = currentWeek === 0;

  // Stage 13 of the prediction-model plan: in season, the projection model once the switch rule passes (what every
  // device that never picked shows), read once for the run (lib/projections/simModelData.ts), each league scoring it
  // with its own scoring. Until then, with no save in the window, or on a read error: the consensus, as before.
  let simModelPick: SimModelPick = { model: null, source: "consensus", reason: "offseason" };
  if (!isOffseason) {
    try {
      simModelPick = await pickSimModel(supabase, Number(season), currentWeek, Date.now());
    } catch (err) {
      log.warn("projection model read failed — this run uses the consensus", { err: err instanceof Error ? err.message : String(err) });
      simModelPick = { model: null, source: "consensus", reason: "model read failed" };
    }
  }

  // FantasyCalc values for only the formats these leagues use (dynasty + redraft per numQbs), plus the
  // superflex dynasty map the canonical rookie board is ranked by in the offseason. Each load
  // refreshes the cache itself, so the weekly run never depends on a user having warmed it.
  const leagueQbFormats = [...new Set(leagues.map((l) => getLeagueNumQbs(l)))];
  const dynastyByNumQbs: Record<number, FcValueMap | null> = {};
  const redraftByNumQbs: Record<number, FcValueMap | null> = {};
  await Promise.all([
    ...[...new Set([...leagueQbFormats, ...(isOffseason ? [2] : [])])].map(async (n) => {
      dynastyByNumQbs[n] = await loadFcMap(n, true);
    }),
    ...leagueQbFormats.map(async (n) => {
      redraftByNumQbs[n] = await loadFcMap(n, false);
    }),
  ]);

  // Offseason odds project every league's rookies from the superflex board — without it every league
  // would be simulated with no projected rookies, so fail the run instead of storing that.
  const fc2qb = dynastyByNumQbs[2];
  if (isOffseason && !fc2qb) {
    log.error("FantasyCalc superflex dynasty values unavailable — aborting the offseason run");
    return NextResponse.json({ ok: false, error: "FantasyCalc values unavailable" }, { status: 502 });
  }

  // Independent, non-data-dependent fetches — run concurrently instead of adding their
  // latencies sequentially (code-review catch: this once-per-run setup phase eats into the
  // same TIME_BUDGET_MS that gates how many leagues get simulated before the cron stops early).
  // The rookie class tracks the calendar (it rolls Jan 1), as the browser's pool does; outside the
  // regular season that is also the Draft Hub board's class.
  const rookieClass = BASE_YEAR;
  const [
    { items: rawProjItems, isSeasonMode: projIsSeasonMode },
    playerStats,
    rookies,
  ] = await Promise.all([
    fetchRawProjections(season, currentWeek, paced),
    fetchPlayerStats(season, currentWeek, paced),
    isOffseason && fc2qb ? fetchRookieMarket(rookieClass, fc2qb, paced) : Promise.resolve([]),
  ]);

  // Registered users' boards and the NFL seasons a league's order reads, loaded the first time a
  // league needs them (offseason only, and only for a team a registered user owns), once per run.
  // The seasons failing leaves every board in OVR order, as the live draft falls back.
  const now = new Date();
  const marketPickValues = isOffseason && fc2qb ? parseFantasyCalcValues(fc2qb.raw).pickValues : {};
  const ownerBoards = new Map<string, Promise<OwnerBoard | null>>();
  const ownerBoardFor = (userId: string): Promise<OwnerBoard | null> => {
    let p = ownerBoards.get(userId);
    if (!p) {
      const leagues = [...userIdBySleeperId].filter(([, uid]) => uid === userId)
        .flatMap(([sid]) => leaguesBySleeperId.get(sid) ?? []);
      p = loadOwnerBoard(supabase, userId, rookieClass, marketPickValues, leagues).catch((err: unknown) => {
        log.warn("owner board read failed — that team takes the market's best available", { err: String(err) });
        return null;
      });
      ownerBoards.set(userId, p);
    }
    return p;
  };
  let seasonLines: Promise<SeasonLine[] | null> | null = null;
  const seasonLinesOnce = (): Promise<SeasonLine[] | null> => {
    seasonLines ??= getSeasonLines(finishedSeasons(now)).catch((err: unknown) => {
      log.warn("NFL season lines unavailable — boards stay in OVR order", { err: String(err) });
      return null;
    });
    return seasonLines;
  };

  // Sleeper's projections for every regular-season week still to play (byes, injury return dates —
  // see lib/helpers/weeklyProjections.ts), through the latest one any league plays before its
  // playoffs. This week's are the raw items fetched above; the rest come one ~2 MB week at a time.
  const lastRegularWeek = leagues.reduce(
    (max, l) => Math.max(max, getRegularSeasonWeeks(l)), 0);
  const [weeklyProjectionWeeks, currentWeekGames] = await Promise.all([
    fetchWeeklyProjectionWeeks(
      season, remainingRegularSeasonWeeks(currentWeek, lastRegularWeek),
      projIsSeasonMode ? null : rawProjItems, currentWeek, paced),
    fetchCurrentWeekGames(currentWeek),
  ]);

  // ── 3. Per-league simulate + collect rows ──
  let leaguesSimulated = 0;
  let leaguesSkipped = 0;
  let rowsWritten = 0;
  // Teams that picked down a registered user's board in the mock rookie draft.
  let ownBoardTeams = 0;
  const nowIso = new Date().toISOString();

  const simulateOneLeague = async (league: SleeperLeague): Promise<HistoryRow[]> => {
    try {
      // Checked before any Sleeper fan-out so a skipped league costs nothing.
      const numQbs = getLeagueNumQbs(league);
      const fcDynasty = dynastyByNumQbs[numQbs];
      const fcRedraft = redraftByNumQbs[numQbs];
      if (!fcDynasty || !fcRedraft) {
        log.error("skipping league — FantasyCalc values unavailable for its format", {
          leagueId: league.league_id, numQbs, dynasty: !!fcDynasty, redraft: !!fcRedraft,
        });
        leaguesSkipped++;
        return [];
      }

      const core = await fetchLeagueCore(league, paced);
      if (!core) return [];

      const scoringSettings = league.scoring_settings ?? DEFAULT_SCORING;
      const multipliers = computeScoringMultipliers(scoringSettings);
      const leagueAdjustedFcValues = applyScoringMultipliers(fcDynasty.bySleeperId, multipliers, players);
      const leagueAdjustedRedraftValues = applyScoringMultipliers(fcRedraft.bySleeperId, multipliers, players);

      const projectionData = buildProjectionRows(rawProjItems, projIsSeasonMode, scoringSettings, players);
      const projectionWeek = projIsSeasonMode ? 0 : currentWeek;

      // Every regular-season week, played or not, like the Simulator tab: played weeks give the
      // scores, the rest Sleeper's real schedule (until 2026-10-30 only played weeks were fetched,
      // so every week still to play was simulated against a generated round-robin opponent).
      let leagueWeeklyMatchups: Record<string, { week: number; matchups: SleeperMatchup[] }[]> = {};
      if (currentWeek > 0) {
        const regularSeasonWeeks = getRegularSeasonWeeks(league);
        const weeks = Array.from({ length: regularSeasonWeeks }, (_, i) => i + 1);
        const results = await withConcurrency(weeks, async (week) => ({
          week,
          matchups:
            (await paced<SleeperMatchup[]>(
              `${SLEEPER_BASE_URL}/league/${league.league_id}/matchups/${week}`
            )) ?? [],
        }), WEEKLY_MATCHUP_CONCURRENCY);
        leagueWeeklyMatchups = { [league.league_id]: results };
      }

      let projectedRookiesByRoster: ReturnType<typeof projectRookiesByRoster> = new Map();
      if (isOffseason && !rookieDraftDone(core.draftSettings)) {
        // A registered user's team picks down their board in this league's order; the rest take
        // the market's best available (lib/helpers/simRookies.ts). Once the league has drafted
        // there's nothing to project, so no board or NFL season is read for it.
        const owners: { rosterId: number; rows: readonly DraftBoardProspect[] }[] = [];
        // A rookie FantasyCalc hasn't valued yet: his consensus place's pick value, off the first
        // owner's board and Pick Values in the league (the user's call, 2026-11-28).
        let unvaluedRookieValue: ((r: RookieBoardPlayer) => number) | undefined;
        for (const roster of core.rosters) {
          const userId = rosterOwnerUserId(roster, userIdBySleeperId);
          if (!userId) continue;
          const board = await ownerBoardFor(userId);
          if (!board?.prospects.length) continue;
          const lines = await seasonLinesOnce();
          owners.push({ rosterId: Number(roster.roster_id), rows: ownerBoardRows(board, league, lines, rookieClass, now) });
          unvaluedRookieValue ??= consensusPlaceholder(board.prospects, pickValueCurve(board.pickValues, rookieClass));
        }
        // FC by Sleeper id for a linked prospect the market doesn't list: superflex, as the browser's player map.
        const lists = leagueRookieLists(rookies, owners, (id) => fc2qb?.bySleeperId[id]);
        projectedRookiesByRoster = projectRookiesByRoster({
          selectedLeague: league,
          nflState,
          draftSettings: core.draftSettings,
          rosters: core.rosters,
          rookies: lists.pool,
          allPicks: core.allPicks,
          leagueAdjustedFcValues,
          ownPickLists: lists.ownPickLists,
          unvaluedRookieValue,
        });
        if (projectedRookiesByRoster.size > 0) ownBoardTeams += lists.ownPickLists.size;
      }

      const simulation = simulateLeague({
        selectedLeague: league,
        rosters: core.rosters,
        players: players as unknown as Record<string, SleeperPlayer>,
        nflState,
        projectionData,
        projectionWeek,
        playerStats,
        leagueWeeklyMatchups,
        standings: core.standings,
        users: core.userNames,
        leagueAdjustedFcValues,
        leagueAdjustedRedraftValues,
        projectedRookiesByRoster,
        weeklyProjections: scoreWeeklyProjections(weeklyProjectionWeeks, scoringSettings),
        currentWeekGames,
        // Deliberately a fresh random seed each run, not the persisted per-
        // browser simSalt_v1 — this is a server cron with no single "the"
        // user session to match (each browser has its own persisted salt).
        // The daily snapshot is a historical trend point, not meant to be
        // byte-for-byte reproducible against any one live session's odds.
        simSalt: Math.floor(Math.random() * 1_000_000),
        model: simModelPick.model?.forLeague(scoringSettings) ?? null,
      });
      if (!simulation) return [];

      leaguesSimulated++;
      return simulation.rows.map((row) => ({
        league_id: league.league_id,
        roster_id: row.rosterId,
        season,
        week: currentWeek,
        playoff_odds: row.playoffOdds ?? 0,
        title_odds: row.titleOdds ?? 0,
        expected_wins: row.expectedWins ?? 0,
        avg_finish: row.avgFinish ?? 0,
        finish_range: row.finishRange ?? "",
        computed_at: nowIso,
      }));
    } catch (err) {
      log.error("league simulation failed", {
        leagueId: league.league_id,
        err: err instanceof Error ? err.message : String(err),
      });
      return [];
    }
  };

  // Each league's rows are upserted as soon as THAT league finishes — not accumulated for one
  // write at the very end, and no longer held behind a batch boundary — so a Vercel hard-kill
  // past maxDuration only drops the leagues actually in flight, matching the graceful early-stop
  // the TIME_BUDGET_MS guard implies. The batching this replaced was an artifact of the
  // hand-rolled chunk loop rather than the point of it; per-league writes deliver the same
  // intent strictly better, at the cost of one upsert per league instead of one per five.
  //
  // simulateOneLeague catches everything and returns [] on failure, and writeHistoryRows logs
  // and continues on an upsert error, so fn never rejects — one bad league can't take the run
  // down through withConcurrency's fail-fast batching.
  const processedLeagues = await withConcurrency(
    leagues,
    async (league) => {
      const rows = await simulateOneLeague(league);
      if (!rows.length) return;
      // Deliberately NOT `rowsWritten += await ...`: compound assignment reads the left side
      // BEFORE evaluating the right, so with leagues writing concurrently every worker would
      // read the same stale total and clobber the others' increments.
      const written = await writeHistoryRows(supabase, rows);
      rowsWritten += written;
    },
    CONCURRENCY,
    { shouldBail: () => Date.now() - runStartedAt > TIME_BUDGET_MS }
  );

  // Only leagues actually dispatched produce a result, so the tail that never started is what
  // the time-budget bail skipped.
  const leaguesSkippedTimeBudget = leagues.length - processedLeagues.length;
  if (leaguesSkippedTimeBudget > 0) {
    log.error("simulation-history cron hit its time budget — stopping early", {
      leaguesSimulated,
      leaguesSkipped,
      leaguesSkippedTimeBudget,
      sleeperCalls,
    });
  }

  // Every league skipped for missing FantasyCalc values is a failed run, not a quiet success — answer
  // non-2xx so it shows up in the Vercel cron log instead of reading as "ok, 0 rows".
  const allSkipped = leaguesSkipped > 0 && leaguesSkipped === leagues.length;
  return NextResponse.json(
    {
      ok: !allSkipped,
      leaguesFound: leagues.length,
      leaguesSimulated,
      leaguesSkipped,
      leaguesSkippedTimeBudget,
      rowsWritten,
      season,
      currentWeek,
      sleeperCalls,
      ownBoardTeams,
      projectionSource: simModelPick.source,
      projectionSourceReason: simModelPick.reason,
    },
    { status: allSkipped ? 502 : 200 }
  );
}
