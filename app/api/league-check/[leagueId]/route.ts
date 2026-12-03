// ============================================================
// GET /api/league-check/[leagueId] — one league's public record, for the
// League check (site revamp R12, 2026-12-03)
// ============================================================
// Management → League check grades any Sleeper league from its id. The league
// may be one the account isn't in, so nothing about it is in the account's
// cached record: this reads it from Sleeper (lib/server/leagueCheck.ts, about
// 85 calls, 15 seconds or so) and answers with the facts. The grade itself is
// worked out in the browser by the same code that grades the account's own
// leagues (lib/helpers/leagueCheck.ts).
//
// Signed-in accounts only (it spends Sleeper calls), a handful a few minutes.
// Nothing is stored; the browser keeps the answer for the visit.
//
// 404 = Sleeper has no such league. 502 = Sleeper didn't answer.
// ============================================================
import type { NextRequest } from "next/server";
import { checkRateLimit } from "@/lib/rateLimit";
import { apiError, SLEEPER_ID_RE } from "@/lib/apiHelpers";
import { requireUser } from "@/lib/server/requireUser";
import { makePacedFetch } from "@/lib/server/simRun";
import { readLeagueCheckFacts } from "@/lib/server/leagueCheck";
import { logger } from "@/lib/logger";

const log = logger("api/league-check");

export const maxDuration = 120;

/** Sleeper calls a minute for one check: the most the app-wide budget gives a job that isn't a page load. */
const CHECK_RPM = 360;
/** A call still waiting for room in the budget this long after the start gives up (the check fails, nothing half-read). */
const CHECK_BUDGET_MS = 90_000;
/** Checks one address may start in ten minutes (each is about 85 Sleeper calls). */
const CHECKS_PER_10_MIN = 12;

export async function GET(req: NextRequest, ctx: { params: Promise<{ leagueId: string }> }): Promise<Response> {
  const rl = await checkRateLimit(req, CHECKS_PER_10_MIN, 10 * 60_000, "league-check");
  if (!rl.allowed) return rl.response;

  const caller = await requireUser(req);
  if ("response" in caller) return caller.response;

  const { leagueId } = await ctx.params;
  if (!SLEEPER_ID_RE.test(leagueId)) return apiError("Invalid league id", 400, "INVALID_LEAGUE_ID");

  const startedAt = Date.now();
  const { paced, calls } = makePacedFetch(CHECK_RPM, "background", startedAt + CHECK_BUDGET_MS);
  try {
    const facts = await readLeagueCheckFacts({ leagueId, paced, now: startedAt });
    if ("failure" in facts) {
      return facts.failure === "not-found"
        ? apiError("Sleeper has no league with that id", 404, "LEAGUE_NOT_FOUND")
        : apiError("Sleeper didn't answer", 502, "SLEEPER_UNAVAILABLE");
    }
    log.info("league checked", { leagueId, sleeperCalls: calls(), ms: Date.now() - startedAt, missing: facts.missing.length });
    return Response.json(facts, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    log.error("league check failed", { leagueId, sleeperCalls: calls(), err: err instanceof Error ? err.message : String(err) });
    return apiError("The league couldn't be read", 502, "LEAGUE_CHECK_FAILED");
  }
}
