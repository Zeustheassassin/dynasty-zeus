// ============================================================
// POST /api/projections/faceoff — fill in the account's start / sit face-off
// weeks (follow-up F2, 2026-12-04)
// ============================================================
// Projections → Face-off asks when it opens (hooks/useFaceoff.ts). For every
// dynasty league of the caller's linked Sleeper account, each finished week
// with no row in lineup_faceoff_weeks (or one read before the stat
// corrections) is worked out and saved (lib/server/faceoffWeeks.ts): the
// model's best lineup against the consensus's from the caller's roster, with
// the real points. Nothing missing = two Sleeper calls (the league list, the
// NFL state) and a few table reads. The first call of a season is the big one
// (a rosters call a league and a matchups call a league-week); what doesn't
// fit in the time comes back as `pending` and the tab asks again.
//
// The caller's own session does the reads and the writes (RLS: their rows).
// The leagues come from Sleeper, never from the request.
//
// Answers { table, added, pending }: table false = migration 132 isn't applied.
// ============================================================

import { NextRequest } from "next/server";
import { checkRateLimit } from "../../../../lib/rateLimit";
import { apiError } from "../../../../lib/apiHelpers";
import { requireUser } from "../../../../lib/server/requireUser";
import { isDynastyLeague, isValidNflState } from "../../../../lib/helpers";
import { loadLiveLeagues } from "../../../../lib/leagueChain";
import { withoutArchived } from "../../../../lib/leagueArchive";
import { readAccountArchivedLeagues } from "../../../../lib/server/archivedLeagues";
import { SLEEPER_BASE_URL } from "../../../../lib/constants";
import { logger } from "../../../../lib/logger";
import { makePacedFetch } from "../../../../lib/server/simRun";
import { fillFaceoffWeeks } from "../../../../lib/server/faceoffWeeks";
import type { SleeperLeague, SleeperNFLState } from "../../../../lib/types";

const log = logger("api/projections/faceoff");

export const maxDuration = 300;

/** Sleeper calls a minute for one account's fill (each also takes a background slot in the app-wide budget). */
const RUN_RPM = 300;
/** No new week starts after this long, so the week in flight finishes well inside maxDuration. */
const START_BUDGET_MS = 200_000;

export async function POST(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit(req, 12, 10 * 60_000, "projections-faceoff");
  if (!rl.allowed) return rl.response;

  const caller = await requireUser(req);
  if ("response" in caller) return caller.response;
  const { supabase: db, user } = caller;

  const { data: link } = await db.from("user_sleeper_links").select("sleeper_user_id").eq("user_id", user.id).maybeSingle();
  const sleeperUserId = link?.sleeper_user_id ? String(link.sleeper_user_id) : null;
  if (!sleeperUserId) return apiError("No linked Sleeper account", 403, "NO_SLEEPER_LINK");

  const startedAt = Date.now();
  const { paced } = makePacedFetch(RUN_RPM, "background", startedAt + START_BUDGET_MS + 60_000);

  try {
    const allLeagues = await loadLiveLeagues((season) => paced<SleeperLeague[]>(`${SLEEPER_BASE_URL}/user/${sleeperUserId}/leagues/nfl/${season}`));
    // A league archived in Sleeper is one the account has left: no new weeks are read for it.
    const leagues = withoutArchived((Array.isArray(allLeagues) ? allLeagues : []).filter(isDynastyLeague), await readAccountArchivedLeagues(db, user.id));
    if (!leagues.length) return Response.json({ table: true, added: 0, pending: 0 });

    const nflState = await paced<SleeperNFLState>(`${SLEEPER_BASE_URL}/state/nfl`);
    if (!isValidNflState(nflState)) return apiError("Sleeper's NFL state is unavailable", 502, "NFL_STATE_UNAVAILABLE");

    const report = await fillFaceoffWeeks({
      db, userId: user.id, sleeperUserId, leagues, nflState, paced, stopStartingAt: startedAt + START_BUDGET_MS,
    });
    return Response.json(report);
  } catch (err) {
    log.error("face-off fill failed", { err: err instanceof Error ? err.message : String(err) });
    return apiError("The face-off read couldn't run", 502, "FACEOFF_FAILED");
  }
}
