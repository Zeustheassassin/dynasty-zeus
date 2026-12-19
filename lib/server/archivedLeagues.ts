// ============================================================
// Each account's leagues archived in Sleeper, for the server's own reads of
// an account's league list (2026-12-19; the rules are in lib/leagueArchive.ts).
// ============================================================
// The user: "Sleeper doesnt let you leave a league after scoring has begun so
// the only way you 'leave the league' is by archiving it". An archived league
// is one the account has left as far as the app goes, so the server stops
// following it for that account too: the saved sims, the league transactions
// feed, the Sunday lineup-holes push, the lineup and trade grades and the
// projections face-off.
//
// The list is the account's (`user_settings`, migration 130;
// AppSettings.archivedLeagues), written by the app when it reads the marks
// from Sleeper (hooks/useArchivedLeagues.ts), so no server run spends a
// Sleeper call a league on it. It is as fresh as the account's last visit.
//
// The crons read every account's row (service role); a route run for one
// account reads the caller's (RLS). A read that fails is logged and answers
// no archived leagues: every league is followed, as before this existed.
// ============================================================
import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "../logger";
import { normalizeSettings } from "../settings/appSettings";

const log = logger("lib/server/archivedLeagues");

const NONE: ReadonlySet<string> = new Set();

/** The archived leagues of the accounts given, by account id. An account with none (or no row) isn't in the map. */
export async function readArchivedLeagues(db: SupabaseClient, userIds: readonly string[]): Promise<Map<string, ReadonlySet<string>>> {
  const out = new Map<string, ReadonlySet<string>>();
  const ids = [...new Set(userIds)];
  try {
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await db.from("user_settings").select("user_id, settings").in("user_id", ids.slice(i, i + 100));
      if (error) throw new Error(error.message);
      for (const row of (data ?? []) as { user_id: string; settings: unknown }[]) {
        const archived = normalizeSettings(row.settings).archivedLeagues;
        if (archived.length) out.set(String(row.user_id), new Set(archived));
      }
    }
  } catch (err) {
    log.warn("user_settings read failed: no league is left out as archived", { err: err instanceof Error ? err.message : String(err) });
    return new Map();
  }
  return out;
}

/** One account's archived leagues (none when it has no row or the read failed). */
export async function readAccountArchivedLeagues(db: SupabaseClient, userId: string): Promise<ReadonlySet<string>> {
  return (await readArchivedLeagues(db, [userId])).get(userId) ?? NONE;
}
