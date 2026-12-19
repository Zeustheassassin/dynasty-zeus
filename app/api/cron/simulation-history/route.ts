// ============================================================
// Cron — the season sims, run on their own (site revamp R6, 2026-12-02)
// ============================================================
// Hourly. For every account with a linked Sleeper account, finds each
// dynasty league whose saved odds are due (lib/helpers/simSchedule.ts: in
// season once a day after 09:00 UTC, otherwise once a week after Tuesday
// 09:00 UTC, and either way again after a trade completes in the league)
// and runs those through the server sim (lib/server/simRun.ts). Each result
// is saved to every linked account in the league (league_simulations, the
// odds every screen reads) and to the shared week-by-week history
// (league_simulation_history, the odds chart). Until R6 this was a weekly
// history-only run (Tuesdays) and the accounts' own odds came only from the
// browser's Run All Sims.
//
// A league shared by several accounts is simulated once. Trades are read
// from league_transactions_cache (the league-transactions cron fills it every
// 2 hours August to February, every 6 the rest of the year), so an hourly run
// costs Sleeper nothing but the league lists when nothing is due; the app's
// own catch-up (POST /api/sims/run) checks Sleeper directly when it opens.
//
// Auth and pacing mirror the other crons: Authorization: Bearer CRON_SECRET,
// the service-role client, every Sleeper call through one pacer at
// SIM_HISTORY_CRON_RPM and the global budget's background share.
// ============================================================

import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "../../../../lib/supabaseAdmin";
import { withConcurrency } from "../../../../lib/sleeperServer";
import { isDynastyLeague, isValidNflState } from "../../../../lib/helpers";
import { loadLiveLeagues } from "../../../../lib/leagueChain";
import { withoutArchived } from "../../../../lib/leagueArchive";
import { readArchivedLeagues } from "../../../../lib/server/archivedLeagues";
import {
  SLEEPER_BASE_URL, SIM_HISTORY_CRON_RPM, SLEEPER_BUDGET_JOB_GRACE_MS, SIM_HISTORY_CRON_TIME_BUDGET_MS,
} from "../../../../lib/constants";
import { logger } from "../../../../lib/logger";
import { verifyCron } from "../../../../lib/server/verifyCron";
import { makePacedFetch, runLeagueSims, savedRunTimes, cachedTradeTimes, type SimTarget } from "../../../../lib/server/simRun";
import { lastSimMark, simDueReason, simInSeason, type SimDueReason } from "../../../../lib/helpers/simSchedule";
import { newestPickAt, readProjectionPicks, type ProjectionPick } from "../../../../lib/server/projectionPicks";
import type { SleeperLeague, SleeperNFLState } from "../../../../lib/types";

const log = logger("cron/simulation-history");

// 800s needs Vercel Pro. A full in-season pass of ~90 leagues takes ~5 minutes at the background budget.
export const maxDuration = 800;

const CONCURRENCY = 5;
/** Trades older than this are never read: every league runs at least weekly, so nothing older can be newer than
 *  its last run. */
const TRADE_LOOKBACK_MS = 8 * 24 * 60 * 60 * 1000;
/** Run order: leagues never run, then those with a new trade, then the schedule's. */
const DUE_ORDER: Record<SimDueReason, number> = { never: 0, trade: 1, source: 2, schedule: 3 };

export async function GET(req: NextRequest): Promise<Response> {
  const unauthorized = verifyCron(req, log);
  if (unauthorized) return unauthorized;

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    log.error("Supabase service-role env vars not configured");
    return NextResponse.json({ error: "Server misconfiguration" }, { status: 500 });
  }

  const runStartedAt = Date.now();
  const { paced, calls } = makePacedFetch(SIM_HISTORY_CRON_RPM, "background", runStartedAt + SIM_HISTORY_CRON_TIME_BUDGET_MS + SLEEPER_BUDGET_JOB_GRACE_MS);

  // ── 1. Every linked account's leagues; a league shared by several accounts is one target ──
  const { data: links, error: linksErr } = await supabase.from("user_sleeper_links").select("user_id,sleeper_user_id");
  if (linksErr) {
    log.error("user_sleeper_links read failed", { err: linksErr.message });
    return NextResponse.json({ error: "DB read failed" }, { status: 500 });
  }
  const userIdBySleeperId = new Map<string, string>();
  for (const l of (links ?? []) as { user_id?: string | null; sleeper_user_id?: string | null }[]) {
    if (l.sleeper_user_id && l.user_id && !userIdBySleeperId.has(String(l.sleeper_user_id))) {
      userIdBySleeperId.set(String(l.sleeper_user_id), String(l.user_id));
    }
  }
  // A league an account has archived in Sleeper is one it has left (lib/leagueArchive.ts): not run for that account.
  const archivedByUser = await readArchivedLeagues(supabase, [...userIdBySleeperId.values()]);
  const leaguesBySleeperId = new Map<string, SleeperLeague[]>();
  const targetsById = new Map<string, { league: SleeperLeague; userIds: Set<string> }>();
  await withConcurrency([...userIdBySleeperId.keys()], async (sleeperUserId) => {
    // This season's leagues, plus last season's that haven't renewed yet (lib/leagueChain.ts), as the app lists them.
    const listed = await loadLiveLeagues((season) => paced<SleeperLeague[]>(`${SLEEPER_BASE_URL}/user/${sleeperUserId}/leagues/nfl/${season}`));
    const userId = userIdBySleeperId.get(sleeperUserId)!;
    const list = withoutArchived(Array.isArray(listed) ? listed : [], archivedByUser.get(userId));
    leaguesBySleeperId.set(sleeperUserId, list);
    for (const league of list.filter(isDynastyLeague)) {
      const t = targetsById.get(league.league_id) ?? { league, userIds: new Set<string>() };
      t.userIds.add(userId);
      targetsById.set(league.league_id, t);
    }
  }, CONCURRENCY);
  const targets: SimTarget[] = [...targetsById.values()].map((t) => ({ league: t.league, userIds: [...t.userIds] }));
  if (!targets.length) return NextResponse.json({ ok: true, leaguesFound: 0, due: 0 });

  // ── 2. Which are due ──
  // A failed or malformed state must not pass for the offseason (week 0): every league would run on the wrong mode.
  const nflState = await paced<SleeperNFLState>(`${SLEEPER_BASE_URL}/state/nfl`);
  if (!isValidNflState(nflState)) {
    log.error("Sleeper /state/nfl unavailable or malformed: not running rather than guessing the week");
    return NextResponse.json({ ok: false, error: "NFL state unavailable" }, { status: 502 });
  }
  const inSeason = simInSeason(nflState);
  const mark = lastSimMark(runStartedAt, inSeason);
  let runTimes: Map<string, number>;
  try {
    runTimes = await savedRunTimes(supabase, targets.map((t) => ({ leagueId: t.league.league_id, userIds: t.userIds })));
  } catch (err) {
    log.error("saved sims unreadable: not running", { err: String(err) });
    return NextResponse.json({ ok: false, error: "DB read failed" }, { status: 500 });
  }
  const trades = await cachedTradeTimes(supabase, targets.map((t) => t.league.league_id), runStartedAt - TRADE_LOOKBACK_MS);
  // Each account's Consensus | Model pick: its leagues are run on it, and again once it changes (in season; outside
  // it every run reads the model's next-season save).
  const picks = inSeason ? await readProjectionPicks(supabase, [...new Set(targets.flatMap((t) => t.userIds))]) : new Map<string, ProjectionPick>();
  const due = targets
    .map((t) => ({ t, reason: simDueReason({
      lastRunAt: runTimes.get(t.league.league_id) ?? null, lastTradeAt: trades.get(t.league.league_id) ?? null, mark,
      sourceAt: newestPickAt(picks, t.userIds),
    }) }))
    .filter((d): d is { t: SimTarget; reason: SimDueReason } => d.reason != null)
    .sort((a, b) => DUE_ORDER[a.reason] - DUE_ORDER[b.reason]);
  const dueCounts = { never: 0, trade: 0, source: 0, schedule: 0 } as Record<SimDueReason, number>;
  due.forEach((d) => { dueCounts[d.reason]++; });
  if (!due.length) {
    return NextResponse.json({ ok: true, leaguesFound: targets.length, due: 0, inSeason, sleeperCalls: calls() });
  }

  // ── 3. Run them ──
  try {
    const report = await runLeagueSims({
      db: supabase,
      historyDb: supabase,
      paced,
      nflState,
      targets: due.map((d) => d.t),
      owners: { userIdBySleeperId, leaguesBySleeperId },
      stopStartingAt: runStartedAt + SIM_HISTORY_CRON_TIME_BUDGET_MS,
      picks,
    });
    if (report.notStarted.length) {
      log.error("sims cron hit its time budget: the rest run next hour", { simulated: report.simulated.length, notStarted: report.notStarted.length, sleeperCalls: calls() });
    }
    // Every league skipped for missing FantasyCalc values is a failed run, not a quiet success: answer non-2xx so it
    // shows in the Vercel cron log instead of reading as "ok, 0 rows".
    const allSkipped = report.skippedNoValues.length > 0 && report.skippedNoValues.length === due.length;
    return NextResponse.json({
      ok: !allSkipped,
      leaguesFound: targets.length,
      due: due.length,
      dueBecause: dueCounts,
      inSeason,
      leaguesSimulated: report.simulated.length,
      leaguesSkipped: report.skippedNoValues.length,
      leaguesFailed: report.failed.length,
      leaguesSkippedTimeBudget: report.notStarted.length,
      accountRowsWritten: report.accountRowsWritten,
      rowsWritten: report.historyRowsWritten,
      season: report.season,
      currentWeek: report.currentWeek,
      sleeperCalls: calls(),
      ownBoardTeams: report.ownBoardTeams,
      projectionSource: report.projectionSource,
      projectionSourceReason: report.projectionSourceReason,
      // League runs by the lines read: an account's Consensus | Model pick, else the rule's (projectionSource).
      runsBySource: report.runsBySource,
      // Leagues priced by the flat multipliers in place of player-by-player values (0 is the normal answer).
      leaguesPricedFlat: report.pricedFlat.length,
    }, { status: allSkipped ? 502 : 200 });
  } catch (err) {
    log.error("sims cron could not start", { err: err instanceof Error ? err.message : String(err) });
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 502 });
  }
}
