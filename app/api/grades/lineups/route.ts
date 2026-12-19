// ============================================================
// POST /api/grades/lineups — fill in the account's "lineups set" weeks
// (Grades v2, site revamp R7, 2026-12-02)
// ============================================================
// The app asks once a visit (hooks/useLineupWeeks.ts). For every dynasty
// league of the caller's linked Sleeper account, each finished regular-season
// week with no row in league_lineup_weeks is read from Sleeper and saved
// (lib/server/lineupWeeks.ts). Nothing missing = two Sleeper calls (the league
// list) and one table read. The first call of a season's worth is the big one
// (about 14 calls a league); what doesn't fit in the time comes back as
// `pending` and the app asks again.
//
// The caller's own session does the reads and the writes (RLS: their rows).
// The leagues come from Sleeper, never from the request.
//
// Answers { table, added, pending }: table false = migration 126 isn't applied.
// ============================================================

import { NextRequest } from "next/server";
import { checkRateLimit } from "../../../../lib/rateLimit";
import { apiError } from "../../../../lib/apiHelpers";
import { requireUser } from "../../../../lib/server/requireUser";
import { isDynastyLeague, isValidNflState } from "../../../../lib/helpers";
import { loadLiveLeagues, previousLeagueIdOf } from "../../../../lib/leagueChain";
import { withoutArchived } from "../../../../lib/leagueArchive";
import { readAccountArchivedLeagues } from "../../../../lib/server/archivedLeagues";
import { resolveLeagueChains } from "../../../../lib/server/leagueChain";
import { SLEEPER_BASE_URL } from "../../../../lib/constants";
import { logger } from "../../../../lib/logger";
import { makePacedFetch } from "../../../../lib/server/simRun";
import { fillLineupWeeks } from "../../../../lib/server/lineupWeeks";
import type { SleeperLeague, SleeperNFLState } from "../../../../lib/types";

const log = logger("api/grades/lineups");

export const maxDuration = 300;

/** Sleeper calls a minute for one account's fill (each also takes a background slot in the app-wide budget). */
const RUN_RPM = 300;
/** No new league starts after this long, so leagues in flight finish well inside maxDuration. */
const START_BUDGET_MS = 200_000;

export async function POST(req: NextRequest): Promise<Response> {
  const rl = await checkRateLimit(req, 12, 10 * 60_000, "grades-lineups");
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
    // A league archived in Sleeper is one the account has left: no new weeks are filled for it.
    const leagues = withoutArchived((Array.isArray(allLeagues) ? allLeagues : []).filter(isDynastyLeague), await readAccountArchivedLeagues(db, user.id));
    if (!leagues.length) return Response.json({ table: true, added: 0, pending: 0 });

    const nflState = await paced<SleeperNFLState>(`${SLEEPER_BASE_URL}/state/nfl`);
    if (!isValidNflState(nflState)) return apiError("Sleeper's NFL state is unavailable", 502, "NFL_STATE_UNAVAILABLE");

    const report = await fillLineupWeeks({
      db,
      userId: user.id,
      leagues,
      nflState,
      paced,
      stopStartingAt: startedAt + START_BUDGET_MS,
      chainIds: async (leagueIds) => {
        const { facts } = await resolveLeagueChains(leagueIds, async (leagueId) => {
          const info = await paced<{ season?: string; previous_league_id?: string | null }>(`${SLEEPER_BASE_URL}/league/${leagueId}`);
          // A failed read leaves the league unresolved (nothing saved for it); it is asked again next call.
          if (!info || typeof info.season !== "string" || !/^\d{4}$/.test(info.season)) return undefined;
          return { season: info.season, previousLeagueId: previousLeagueIdOf(info.previous_league_id) };
        }, () => Date.now() > startedAt + START_BUDGET_MS);
        return new Map(facts.map((f) => [f.leagueId, f.chainId]));
      },
    });
    return Response.json(report);
  } catch (err) {
    log.error("lineup weeks fill failed", { err: err instanceof Error ? err.message : String(err) });
    return apiError("The lineup read couldn't run", 502, "LINEUP_WEEKS_FAILED");
  }
}
