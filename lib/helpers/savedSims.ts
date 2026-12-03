// ============================================================
// The account's saved odds in the browser (site revamp R6, 2026-12-02)
// ============================================================
// league_simulations is written by the server's sims (the hourly cron, the
// app's catch-up and Re-run) and by the Simulator's Save. The browser keeps
// two copies: leagueSimCache (the rows as saved) and committedSimsByLeague
// (localStorage, so odds paint before the read comes back). Until R6 the
// committed copy was only ever written by this device's own Run All Sims, so
// a run from anywhere else never replaced it and the screens that read it
// first (League Overview, Home tiles, To-Do, Gameday) kept the device's old
// odds. Now a league's saved run replaces both copies whenever it is newer.
// Pure; tested in __tests__/lib/helpers/savedSims.test.ts.
// ============================================================
import type { CachedSimRow, CommittedSimsByLeague, SimRow } from "../types";

/** Rows by league, then roster. */
export function savedSimsByLeague(rows: readonly CachedSimRow[]): Record<string, Record<number, CachedSimRow>> {
  const out: Record<string, Record<number, CachedSimRow>> = {};
  for (const row of rows) {
    (out[row.league_id] ??= {})[Number(row.roster_id)] = row;
  }
  return out;
}

const timeOf = (iso: string | null | undefined): number => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : 0;
};

/** When a league's saved run was computed: its newest row. */
export function leagueRunAt(rows: Readonly<Record<number, { computed_at?: string | null }>> | undefined): number {
  let at = 0;
  for (const row of Object.values(rows ?? {})) at = Math.max(at, timeOf(row?.computed_at));
  return at;
}

/** The saved rows merged into what the device holds: per league, the newer run wins whole (a league's rosters are
 *  never mixed from two runs). Returns `prev` itself when nothing changed. */
export function mergeSavedSims(
  prev: Record<string, Record<number, CachedSimRow>>,
  saved: Record<string, Record<number, CachedSimRow>>,
): Record<string, Record<number, CachedSimRow>> {
  let next = prev;
  for (const [leagueId, rows] of Object.entries(saved)) {
    if (prev[leagueId] && leagueRunAt(prev[leagueId]) >= leagueRunAt(rows)) continue;
    if (next === prev) next = { ...prev };
    next[leagueId] = rows;
  }
  return next;
}

/** The device's committed rows with every league whose saved run is newer replaced by it. A committed league
 *  saved before R6 has no time and counts as older than any saved run. Returns `prev` itself when nothing changed. */
export function committedFromSaved(
  prev: CommittedSimsByLeague,
  saved: Record<string, Record<number, CachedSimRow>>,
): CommittedSimsByLeague {
  let next = prev;
  for (const [leagueId, rows] of Object.entries(saved)) {
    const savedAt = leagueRunAt(rows);
    if (!savedAt) continue;
    const mine = prev[leagueId];
    const mineAt = mine ? Math.max(0, ...Object.values(mine).map((r) => r.savedAt ?? 0)) : -1;
    if (mine && mineAt >= savedAt) continue;
    if (next === prev) next = { ...prev };
    next[leagueId] = Object.fromEntries(Object.values(rows).map((row): [number, SimRow] => {
      const rosterId = Number(row.roster_id);
      const old = mine?.[rosterId];
      return [rosterId, {
        rosterId,
        // The saved row has no record; the old committed one's stays (nothing reads it for odds).
        wins: old?.wins ?? 0,
        losses: old?.losses ?? 0,
        ties: old?.ties ?? 0,
        pointsFor: old?.pointsFor ?? 0,
        playoffOdds: Number(row.playoff_odds) || 0,
        oneOhOneOdds: row.one_oh_one_odds == null ? undefined : Number(row.one_oh_one_odds),
        savedAt,
      }];
    }));
  }
  return next;
}
