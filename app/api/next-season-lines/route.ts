// GET /api/next-season-lines
//
// The projection model's newest next-season save (every veteran's and every
// drafted rookie's per-game line and expected games), readable without a
// login. The public roster page (/roster/{leagueId}/{rosterId},
// components/PublicRosterView.tsx) prices a league from it with the same
// leagueValues call the app makes (lib/helpers/scoringValue.ts), so a shared
// roster shows the numbers its owner sees on the League page (league values
// alignment V3, 2026-12-07). Until then the page had no lines to read, because
// the save's tables are readable by signed-in users only (migration 120), and
// stayed on the flat per-position multipliers.
//
// The user's call, 2026-12-07: the model's lines being public is fine; the
// share page agreeing with the app is what matters. Nothing personal is in
// them (no league, no roster, no account).
//
// Read with the service role through readNextSeasonSave, the server sims' own
// reader, so the rows are the ones the app maps for itself (each team's
// quarterbacks already sharing its season). Cached at the CDN for 15 minutes
// and not served stale past that: the save changes once a morning, and a link
// opened once a day would otherwise show yesterday's lines against the app's
// today's.

import { NextRequest, NextResponse } from "next/server";
import { apiError } from "../../../lib/apiHelpers";
import { logger } from "../../../lib/logger";
import { checkRateLimit } from "../../../lib/rateLimit";
import { getSupabaseAdmin } from "../../../lib/supabaseAdmin";
import { hubSeason } from "../../../lib/projections/hubRows";
import { readNextSeasonSave, type NextSeasonSave } from "../../../lib/projections/nextSeasonSave";

const log = logger("api/next-season-lines");

const NEXT_LINES_CDN_MAX_AGE_S = 900;

export async function GET(req: NextRequest) {
  const rl = await checkRateLimit(req, 30, 60_000, "next-season-lines");
  if (!rl.allowed) return rl.response;

  // No service key (local dev, previews): the page goes on with the flat stand-in.
  const db = getSupabaseAdmin();
  if (!db) return apiError("The next-season lines can't be read here: the server has no database key.", 503, "NEXT_LINES_NOT_CONFIGURED");

  try {
    const save = await readNextSeasonSave(db, hubSeason(new Date()));
    if (!save || save.rows.length === 0) return apiError("No next-season save yet.", 404, "NEXT_LINES_NONE");
    return NextResponse.json<NextSeasonSave>(save, {
      headers: { "Cache-Control": `public, s-maxage=${NEXT_LINES_CDN_MAX_AGE_S}` },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log.warn("next-season lines failed", { err: msg });
    return apiError(`The next-season lines couldn't be read: ${msg}`, 502, "NEXT_LINES_FAILED");
  }
}
