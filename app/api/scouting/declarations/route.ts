// POST /api/scouting/declarations  { cycle, fresh? }  (Authorization: Bearer <access token>)
//
// The public declaration lists for the `cycle` draft (PFN's and Draftanomics'
// trackers, the Senior Bowl's accepted invites): QB / RB / WR / TE / ATH rows,
// for Scouting's Declared / Returning status and all-star invites. Read
// through Next's Data Cache (six hours; `fresh` reads past it), so nothing is
// stored here. The hub matches the rows to the caller's prospects
// (lib/scouting/declarationLists.ts planLists) and saves the sure ones itself.

import { NextRequest, NextResponse } from "next/server";
import { apiError } from "../../../../lib/apiHelpers";
import { logger } from "../../../../lib/logger";
import { checkRateLimit } from "../../../../lib/rateLimit";
import type { DeclarationsResponse } from "../../../../lib/scouting/declarationLists";
import { readDeclarationLists } from "../../../../lib/server/declarationLists";
import { requireUser } from "../../../../lib/server/requireUser";

export const maxDuration = 60;

const log = logger("api/scouting/declarations");

export async function POST(req: NextRequest) {
  const rl = await checkRateLimit(req, 10, 60_000, "scouting-declarations");
  if (!rl.allowed) return rl.response;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const body = (await req.json().catch(() => null)) as { cycle?: unknown; fresh?: unknown } | null;
  const cycle = body?.cycle;
  const thisYear = new Date().getUTCFullYear();
  // The cycle in view is this year's or, from September, next year's.
  if (typeof cycle !== "number" || !Number.isInteger(cycle) || cycle < thisYear || cycle > thisYear + 1) {
    return apiError(`cycle must be ${thisYear} or ${thisYear + 1}`, 400, "INVALID_CYCLE");
  }

  const run = await readDeclarationLists(cycle, { fresh: body?.fresh === true });
  for (const s of run.sources) {
    if (!s.ok) log.warn("Declaration list not read", { source: s.source, cycle, err: s.error });
  }
  return NextResponse.json<DeclarationsResponse>(run);
}
