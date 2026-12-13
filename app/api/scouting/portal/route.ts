// POST /api/scouting/portal  { season, fresh? }  (Authorization: Bearer <access token>)
//
// A season's transfer portal list (QB / RB / WR / TE / ATH), for Scouting's
// Declared / Returning / Transferred status. Served from the shared
// cfd_transfer_portal cache (migration 140) and fetched from
// CollegeFootballData only when the stored list is half a day old, or an hour
// old with `fresh` (lib/cfd/portal.ts). The hub then matches the rows to the
// caller's prospects and saves the sure ones itself.

import { NextRequest, NextResponse } from "next/server";
import { apiError } from "../../../../lib/apiHelpers";
import { getCfdReader } from "../../../../lib/cfd/client";
import { loadPortalSeason } from "../../../../lib/cfd/portal";
import { logger } from "../../../../lib/logger";
import { checkRateLimit } from "../../../../lib/rateLimit";
import type { PortalResponse } from "../../../../lib/scouting/collegeStatus";
import { requireUser } from "../../../../lib/server/requireUser";

export const maxDuration = 60;

const log = logger("api/scouting/portal");
const MIGRATION_HINT = "Apply migration 140 (supabase/migrations/140_college_status.sql) first.";
const missingTable = (msg: string) => /PGRST205|42P01|cfd_transfer_portal|cfd_fetch_log/.test(msg) && /exist|schema cache|relation/i.test(msg);

export async function POST(req: NextRequest) {
  const rl = await checkRateLimit(req, 10, 60_000, "scouting-portal");
  if (!rl.allowed) return rl.response;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const body = (await req.json().catch(() => null)) as { season?: unknown; fresh?: unknown } | null;
  const season = body?.season;
  const thisYear = new Date().getUTCFullYear();
  // The cycle in view is this year's or, from September, next year's.
  if (typeof season !== "number" || !Number.isInteger(season) || season < thisYear - 1 || season > thisYear + 1) {
    return apiError(`season must be ${thisYear - 1} to ${thisYear + 1}`, 400, "INVALID_SEASON");
  }

  try {
    const run = await loadPortalSeason(auth.supabase, getCfdReader(), season, { fresh: body?.fresh === true });
    if (run.fetched) log.info("Transfer portal fetched from CollegeFootballData", { season, rows: run.rows.length, remaining: run.remaining });
    return NextResponse.json<PortalResponse>(run);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log.error("Transfer portal load failed", { season, err: msg });
    return apiError(missingTable(msg) ? MIGRATION_HINT : msg, 500, missingTable(msg) ? "MIGRATION_MISSING" : "PORTAL_FAILED");
  }
}
