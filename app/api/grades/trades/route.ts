// ============================================================
// POST /api/grades/trades { leagueIds } — fill in the account's offseason
// transactions (2026-12-19, lib/server/offseasonTransactions.ts)
// ============================================================
// The trade results go back to the day a league rolled over into this season,
// and the transactions the cron kept began months after that. The app asks
// once per league and device (hooks/useOwnerBook.ts): for each of the caller's
// dynasty leagues named in `leagueIds`, leg 1 (the whole offseason) is read
// from Sleeper and every completed transaction not held yet is saved.
// 4 Sleeper calls a league, each behind the pacer and a background slot in the
// app-wide budget; what doesn't fit in the time comes back as `pending` and
// the app asks again.
//
// The caller's own session does the writes (RLS: their rows). The leagues
// come from Sleeper: `leagueIds` only narrows them, and an id that isn't one
// of the caller's dynasty leagues is answered as done (nothing to fill), so
// the app stops asking about it.
//
// Answers { done, added, pending }.
// ============================================================

import { NextRequest } from "next/server";
import { checkRateLimit } from "../../../../lib/rateLimit";
import { apiError, SLEEPER_ID_RE } from "../../../../lib/apiHelpers";
import { requireUser } from "../../../../lib/server/requireUser";
import { isDynastyLeague } from "../../../../lib/helpers";
import { loadLiveLeagues } from "../../../../lib/leagueChain";
import { withoutArchived } from "../../../../lib/leagueArchive";
import { readAccountArchivedLeagues } from "../../../../lib/server/archivedLeagues";
import { SLEEPER_BASE_URL } from "../../../../lib/constants";
import { logger } from "../../../../lib/logger";
import { makePacedFetch } from "../../../../lib/server/simRun";
import { fillOffseasonTransactions } from "../../../../lib/server/offseasonTransactions";
import type { SleeperLeague } from "../../../../lib/types";

const log = logger("api/grades/trades");

export const maxDuration = 300;

/** Sleeper calls a minute for one account's fill (each also takes a background slot in the app-wide budget). */
const RUN_RPM = 300;
/** No new league starts after this long, so leagues in flight finish well inside maxDuration. */
const START_BUDGET_MS = 200_000;
/** League ids one request may name (an account's whole list fits). */
const MAX_LEAGUES = 200;

export async function POST(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit(req, 12, 10 * 60_000, "grades-trades");
  if (!rl.allowed) return rl.response;

  const caller = await requireUser(req);
  if ("response" in caller) return caller.response;
  const { supabase: db, user } = caller;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError("Bad JSON in request body", 400, "INVALID_JSON");
  }
  const raw = (body as { leagueIds?: unknown } | null)?.leagueIds;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_LEAGUES || !raw.every((id) => typeof id === "string" && SLEEPER_ID_RE.test(id))) {
    return apiError(`leagueIds must be 1 to ${MAX_LEAGUES} Sleeper league ids`, 400, "INVALID_LEAGUE_IDS");
  }
  const asked = new Set(raw as string[]);

  const { data: link } = await db.from("user_sleeper_links").select("sleeper_user_id").eq("user_id", user.id).maybeSingle();
  const sleeperUserId = link?.sleeper_user_id ? String(link.sleeper_user_id) : null;
  if (!sleeperUserId) return apiError("No linked Sleeper account", 403, "NO_SLEEPER_LINK");

  const startedAt = Date.now();
  const { paced } = makePacedFetch(RUN_RPM, "background", startedAt + START_BUDGET_MS + 60_000);

  try {
    const allLeagues = await loadLiveLeagues((season) => paced<SleeperLeague[]>(`${SLEEPER_BASE_URL}/user/${sleeperUserId}/leagues/nfl/${season}`));
    if (!Array.isArray(allLeagues) || !allLeagues.length) return Response.json({ done: [], added: 0, pending: asked.size });
    // A league archived in Sleeper is one the account has left: asked about, it is answered as not one of the caller's.
    const mine = withoutArchived(allLeagues.filter(isDynastyLeague), await readAccountArchivedLeagues(db, user.id));
    const mineIds = new Set(mine.map((l) => String(l.league_id)));
    const report = await fillOffseasonTransactions({
      db, userId: user.id, leagues: mine.filter((l) => asked.has(String(l.league_id))), paced, stopStartingAt: startedAt + START_BUDGET_MS,
    });
    // Asked about, and not one of the caller's dynasty leagues: nothing to fill there.
    const notMine = [...asked].filter((id) => !mineIds.has(id));
    return Response.json({ ...report, done: [...report.done, ...notMine] });
  } catch (err) {
    log.error("offseason fill failed", { err: err instanceof Error ? err.message : String(err) });
    return apiError("The offseason read couldn't run", 502, "OFFSEASON_FILL_FAILED");
  }
}
