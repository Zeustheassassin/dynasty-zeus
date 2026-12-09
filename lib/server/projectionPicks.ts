// ============================================================
// Each account's Consensus | Model pick, for the sims that run on the server
// (2026-12-09). The user: "If its set to Model in one location i want it to be
// model in all locations ... I dont want some to read consensus and some to
// read Model". The pick is the account's (`user_settings`, migration 130;
// lib/settings/appSettings.ts `projectionSource`), so the saved odds for an
// account's leagues are run on the lines its lineup tools, its Simulator and
// its trade previews read. An account that never picked follows the switch
// rule, as before.
//
// The hourly cron reads every account's row (service role); the app's own
// run (POST /api/sims/run) reads the caller's (RLS). A read that fails is
// logged and answers no picks: the run goes on by the switch rule.
// ============================================================
import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "../logger";
import { normalizeSettings } from "../settings/appSettings";
import type { LineupSource } from "../projections/lineupModel";

const log = logger("lib/server/projectionPicks");

export interface ProjectionPick {
  source: LineupSource;
  /** When the account last changed it (ms; null: not stamped). A league's odds saved before it are due a run. */
  at: number | null;
}

/** The picks of the accounts given, by account id. An account with no row, or no pick in it, isn't in the map. */
export async function readProjectionPicks(db: SupabaseClient, userIds: readonly string[]): Promise<Map<string, ProjectionPick>> {
  const out = new Map<string, ProjectionPick>();
  const ids = [...new Set(userIds)];
  try {
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await db.from("user_settings").select("user_id, settings").in("user_id", ids.slice(i, i + 100));
      if (error) throw new Error(error.message);
      for (const row of (data ?? []) as { user_id: string; settings: unknown }[]) {
        const s = normalizeSettings(row.settings);
        if (!s.projectionSource) continue;
        const at = s.projectionSourceAt ? Date.parse(s.projectionSourceAt) : NaN;
        out.set(String(row.user_id), { source: s.projectionSource, at: Number.isFinite(at) ? at : null });
      }
    }
  } catch (err) {
    // Half the accounts' picks would run a shared league on the wrong lines for the rest: none at all.
    log.warn("user_settings read failed: the sims follow the switch rule", { err: err instanceof Error ? err.message : String(err) });
    return new Map();
  }
  return out;
}

/** The newest pick change among a league's accounts (null: none stamped). */
export function newestPickAt(picks: ReadonlyMap<string, ProjectionPick>, userIds: readonly string[]): number | null {
  let newest: number | null = null;
  for (const id of userIds) {
    const at = picks.get(id)?.at ?? null;
    if (at != null && (newest == null || at > newest)) newest = at;
  }
  return newest;
}

/**
 * A league's accounts by the lines their saved odds are run on: an account's own pick, else the switch rule's
 * (`ruleSource`). The rule's lines come first when any account reads them (the shared week-by-week history keeps
 * the first group's odds). A league with no account given (a measuring run) is one group on the rule's lines.
 */
export function sourceGroups(
  userIds: readonly string[], picks: ReadonlyMap<string, ProjectionPick>, ruleSource: LineupSource
): { source: LineupSource; userIds: string[] }[] {
  if (userIds.length === 0) return [{ source: ruleSource, userIds: [] }];
  const by = new Map<LineupSource, string[]>();
  for (const id of userIds) {
    const source = picks.get(id)?.source ?? ruleSource;
    by.set(source, [...(by.get(source) ?? []), id]);
  }
  return [...by].map(([source, ids]) => ({ source, userIds: ids })).sort((a, b) => Number(b.source === ruleSource) - Number(a.source === ruleSource));
}
