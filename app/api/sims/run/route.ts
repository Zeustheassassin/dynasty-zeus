// ============================================================
// POST /api/sims/run — the account's season sims, run on the server
// (site revamp R6, 2026-12-02)
// ============================================================
// Two callers in the app (app/hooks/useSimulatorState.ts):
//   - The catch-up, when the app opens and every 30 minutes while it's
//     open: `{}` runs every league of the account that is due
//     (lib/helpers/simSchedule.ts), checking Sleeper for trades since each
//     league's last run, so a trade made a minute ago is in the odds
//     without waiting for the hourly cron.
//   - The Re-run buttons: `{ leagueIds, force: true }` runs those leagues
//     now (the League Overview sends every league a few at a time).
// Only leagues the caller's linked Sleeper account is in are run (read from
// Sleeper, never taken from the request). The caller's own session does the
// reads and the league_simulations writes (RLS: their own rows); the shared
// history is written with the service role when it is configured.
//
// Answers { simulated, failed, notStarted, due, checked }: notStarted are
// leagues the time ran out for (the app asks again for them).
// ============================================================

import { NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { checkRateLimit } from "../../../../lib/rateLimit";
import { apiError, isValidSleeperId } from "../../../../lib/apiHelpers";
import { getSupabaseAdmin } from "../../../../lib/supabaseAdmin";
import { isDynastyLeague, isValidNflState } from "../../../../lib/helpers";
import { loadLiveLeagues } from "../../../../lib/leagueChain";
import { withoutArchived } from "../../../../lib/leagueArchive";
import { readAccountArchivedLeagues } from "../../../../lib/server/archivedLeagues";
import { SLEEPER_BASE_URL } from "../../../../lib/constants";
import { logger } from "../../../../lib/logger";
import { makePacedFetch, runLeagueSims, savedRunTimes, liveTradeTimes, type SimTarget } from "../../../../lib/server/simRun";
import { newestPickAt, readProjectionPicks, type ProjectionPick } from "../../../../lib/server/projectionPicks";
import { lastSimMark, simDueReason, simInSeason } from "../../../../lib/helpers/simSchedule";
import type { SleeperLeague, SleeperNFLState } from "../../../../lib/types";

const log = logger("api/sims/run");

export const maxDuration = 300;

/** Sleeper calls a minute for one account's run (the interactive budget still holds the whole app under its cap). */
const RUN_RPM = 300;
/** No new league starts after this long, so leagues in flight finish well inside maxDuration. */
const START_BUDGET_MS = 200_000;
/** The most leagues one call runs; the app sends the rest in later calls. */
const MAX_LEAGUES_PER_CALL = 40;
/** For this long after the day's (or week's) mark the catch-up leaves leagues due only by the schedule to the hourly
 *  cron (its :30 run takes them all), so the two don't run the same leagues; past it, a league the cron missed runs
 *  here. Never-run and traded-in leagues run at once either way. */
const CRON_FIRST_MS = 60 * 60_000;

export async function POST(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit(req, 30, 10 * 60_000, "sims-run");
  if (!rl.allowed) return rl.response;

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return apiError("Missing access token", 401, "UNAUTHORIZED");

  let body: { leagueIds?: unknown; force?: unknown };
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const force = body.force === true;
  const askedIds = Array.isArray(body.leagueIds) ? body.leagueIds.filter((id): id is string => typeof id === "string" && isValidSleeperId(id)) : null;
  if (Array.isArray(body.leagueIds) && (askedIds?.length ?? 0) > MAX_LEAGUES_PER_CALL) {
    return apiError(`At most ${MAX_LEAGUES_PER_CALL} leagues a call`, 400, "TOO_MANY_LEAGUES");
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) {
    log.error("Supabase env vars not configured");
    return apiError("Server misconfiguration", 500, "SERVER_MISCONFIGURED");
  }
  // The caller's own session (never a client-supplied user id): their reads and their own rows only.
  const db = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: { user } } = await db.auth.getUser();
  if (!user) return apiError("Unauthorized: invalid or expired access token", 401, "UNAUTHORIZED");
  const { data: link } = await db.from("user_sleeper_links").select("sleeper_user_id").eq("user_id", user.id).maybeSingle();
  const sleeperUserId = link?.sleeper_user_id ? String(link.sleeper_user_id) : null;
  if (!sleeperUserId) return apiError("No linked Sleeper account", 403, "NO_SLEEPER_LINK");

  const startedAt = Date.now();
  const { paced } = makePacedFetch(RUN_RPM, force ? "interactive" : "background", startedAt + START_BUDGET_MS + 60_000);

  const allLeagues = await loadLiveLeagues((season) => paced<SleeperLeague[]>(`${SLEEPER_BASE_URL}/user/${sleeperUserId}/leagues/nfl/${season}`));
  // A league archived in Sleeper is one the account has left: its odds are no longer run.
  const mine = withoutArchived((Array.isArray(allLeagues) ? allLeagues : []).filter(isDynastyLeague), await readAccountArchivedLeagues(db, user.id));
  const asked = askedIds ? new Set(askedIds) : null;
  const leagues = asked ? mine.filter((l) => asked.has(l.league_id)) : mine;
  if (!leagues.length) return Response.json({ simulated: [], failed: [], notStarted: [], due: 0, checked: 0 });

  const nflState = await paced<SleeperNFLState>(`${SLEEPER_BASE_URL}/state/nfl`);
  if (!isValidNflState(nflState)) return apiError("Sleeper's NFL state is unavailable", 502, "NFL_STATE_UNAVAILABLE");

  // The account's Consensus | Model pick: its leagues are run on it, and are due again once it changes (in season).
  const inSeason = simInSeason(nflState);
  const picks = inSeason ? await readProjectionPicks(db, [user.id]) : new Map<string, ProjectionPick>();
  let run: SleeperLeague[] = leagues;
  if (!force) {
    const mark = lastSimMark(startedAt, inSeason);
    let runTimes: Map<string, number>;
    try {
      runTimes = await savedRunTimes(db, leagues.map((l) => ({ leagueId: l.league_id, userIds: [user.id] })));
    } catch (err) {
      log.error("saved sims unreadable", { err: String(err) });
      return apiError("Saved sims unreadable", 500, "DB_READ_FAILED");
    }
    const trades = await liveTradeTimes(paced, leagues.map((l) => l.league_id), nflState);
    const cronFirst = startedAt < mark + CRON_FIRST_MS;
    run = leagues.filter((l) => {
      const reason = simDueReason({
        lastRunAt: runTimes.get(l.league_id) ?? null, lastTradeAt: trades.get(l.league_id) ?? null, mark,
        sourceAt: newestPickAt(picks, [user.id]),
      });
      return reason != null && !(reason === "schedule" && cronFirst);
    });
  }
  run = run.slice(0, MAX_LEAGUES_PER_CALL);
  if (!run.length) return Response.json({ simulated: [], failed: [], notStarted: [], due: 0, checked: leagues.length });

  const targets: SimTarget[] = run.map((league) => ({ league, userIds: [user.id] }));
  try {
    const report = await runLeagueSims({
      db,
      historyDb: getSupabaseAdmin(),
      paced,
      nflState,
      targets,
      owners: { userIdBySleeperId: new Map([[sleeperUserId, user.id]]), leaguesBySleeperId: new Map([[sleeperUserId, allLeagues]]) },
      stopStartingAt: startedAt + START_BUDGET_MS,
      picks,
    });
    return Response.json({
      simulated: report.simulated,
      failed: [...report.failed, ...report.skippedNoValues],
      notStarted: report.notStarted,
      due: run.length,
      checked: leagues.length,
      // The lines the account's leagues were run on: its own pick, else the switch rule's.
      projectionSource: picks.get(user.id)?.source ?? report.projectionSource,
    });
  } catch (err) {
    log.error("sims run could not start", { err: err instanceof Error ? err.message : String(err) });
    return apiError("The sims couldn't run: a data source is down", 502, "SIM_INPUTS_UNAVAILABLE");
  }
}
