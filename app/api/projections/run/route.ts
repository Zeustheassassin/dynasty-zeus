// ============================================================
// POST /api/projections/run — run the projection model now (2026-12-04)
// ============================================================
// The "Run the model now" button on Projections → Players. The model saves
// on a schedule (the hourly cron: a routine save every morning, one before
// each kickoff window); this makes the same save at the moment it is asked
// for, with what is known right then: Sleeper's teams and injury tags, the
// saved injury report, and the game statuses teams have just posted (ESPN's
// feed, lib/projections/liveReport.ts), so Friday afternoon's reports are in
// the lines on Friday evening instead of Saturday morning.
//
// The save is the cron's own (lib/server/projectionLiveRun.ts runLive, kind
// "manual"): the week whose games are next, only the games that haven't
// kicked off, written with the service role into the shared tables every
// signed-in user reads. It takes about 16 seconds. A run asked for within
// three minutes of the week's latest save answers with that save instead
// (`fresh`), so two people pressing the button don't make two saves.
//
// Any signed-in user may ask (the lines are the same for everyone; a fresher
// save changes nobody's data but the shared model rows). Rate limited.
//
// Answers { ok, week, saved, rows, takenAt?, fresh?, skipped?, liveStatuses? }.
// ============================================================

import { NextRequest } from "next/server";
import { checkRateLimit } from "../../../../lib/rateLimit";
import { apiError } from "../../../../lib/apiHelpers";
import { requireUser } from "../../../../lib/server/requireUser";
import { getSupabaseAdmin } from "../../../../lib/supabaseAdmin";
import { logger } from "../../../../lib/logger";
import { fetchSleeperPlayers, fetchSleeperState } from "../../../../lib/server/projectionSources";
import { modelDataSeasons } from "../../../../lib/nflverse/ingest";
import { prepareLiveModel, resetColumnChecks, runLive, type Directory, type Prepared } from "../../../../lib/server/projectionLiveRun";

const log = logger("api/projections/run");

export const maxDuration = 120;

export async function POST(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit(req, 6, 10 * 60_000, "projections-run");
  if (!rl.allowed) return rl.response;

  const caller = await requireUser(req);
  if ("response" in caller) return caller.response;

  const admin = getSupabaseAdmin();
  if (!admin) {
    log.error("Supabase service-role env vars not configured");
    return apiError("Server misconfiguration", 500, "SERVER_MISCONFIGURED");
  }

  const started = Date.now();
  const { current: season } = modelDataSeasons(new Date(started));
  const state = await fetchSleeperState();
  if (!(state?.season_type === "regular" && Number(state.season) === season && state.week)) {
    return Response.json({ ok: true, saved: false, skipped: "The weekly model only runs during the regular season." });
  }

  resetColumnChecks();
  let prepared: Promise<Prepared> | null = null;
  let directory: Promise<Directory> | null = null;
  try {
    const result = await runLive(
      admin, season, Number(state.week), () => (prepared ??= prepareLiveModel(admin, season)), () => (directory ??= fetchSleeperPlayers()), { manual: true }
    );
    if ("error" in result) return apiError("This week's schedule is unavailable right now", 502, "SCHEDULE_UNAVAILABLE");
    log.info("manual run", { user: caller.user.id, week: result.week, label: result.plan?.label ?? null, ms: Date.now() - started });
    if ("fresh" in result && result.fresh) return Response.json({ ok: true, week: result.week, saved: false, fresh: result.fresh });
    if ("skipped" in result && result.skipped) return Response.json({ ok: true, week: result.week, saved: false, skipped: "No games left to project this week." });
    if (!("saved" in result)) return Response.json({ ok: true, week: result.week, saved: false, skipped: "Nothing to save." });
    return Response.json({
      ok: true, week: result.week, saved: result.saved, rows: result.rows, kind: result.plan.kind, teamGames: result.teamGames,
      ruledOut: result.ruledOut, liveStatuses: result.liveStatuses, ms: Date.now() - started,
    });
  } catch (err) {
    log.error("manual run failed", { err: err instanceof Error ? err.message : String(err) });
    return apiError("The model couldn't run: a data source is down", 502, "MODEL_RUN_FAILED");
  }
}
