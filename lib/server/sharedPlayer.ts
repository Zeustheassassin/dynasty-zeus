// Reads one shared player page for the public /player/{token} page (migration 135).
// The anon key is enough: get_shared_prospect is SECURITY DEFINER and returns only
// the report and when it was saved, for the one token.

import { cache } from "react";
import { createClient } from "@supabase/supabase-js";
import { logger } from "../logger";
import { parseSharedPlayerReport, PLAYER_TOKEN_RE, type SharedPlayerResult } from "../scouting/sharedPlayer";

const log = logger("lib/server/sharedPlayer");

interface SharedPlayerRpcRow {
  report: unknown;
  updated_at: string;
}

/** The player page a token names. Deduped per request (the page and its metadata both ask). */
export const loadSharedPlayer = cache(async (token: string): Promise<SharedPlayerResult> => {
  if (!PLAYER_TOKEN_RE.test(token)) return { status: "missing" };
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) {
    log.error("shared player: Supabase env missing");
    return { status: "error" };
  }
  const supabase = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await supabase.rpc("get_shared_prospect", { p_token: token });
  if (error) {
    // Before migration 135 the function doesn't exist: every link reads as not found.
    const missingFn = error.code === "PGRST202" || error.code === "42883";
    if (missingFn) {
      log.warn("get_shared_prospect missing (apply migration 135)");
      return { status: "missing" };
    }
    log.error("shared player load", { msg: error.message, code: error.code });
    return { status: "error" };
  }
  const row = (Array.isArray(data) ? data[0] : null) as SharedPlayerRpcRow | null | undefined;
  const report = row ? parseSharedPlayerReport(row.report) : null;
  if (!row || !report) return { status: "missing" };
  return { status: "ready", player: { report, updatedAt: String(row.updated_at) } };
});
