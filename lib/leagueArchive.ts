// ============================================================
// Leagues archived in Sleeper (2026-12-19). Pure.
// ============================================================
// The user: "Sleeper doesnt let you leave a league after scoring has begun so
// the only way you 'leave the league' is by archiving it ... Is there anyway
// that this app can pick up that tag and see the ones that i Archived already
// for this year so they are no longer on the feed?"
//
// Sleeper keeps the archive on the member, not on the league: a league's user
// list (/league/{id}/users) carries `metadata.archived` = "on" | "off" for each
// member (read on his account 12/19: 10 of 36 leagues "on"). The league itself
// still comes back in the member's league list, so nothing dropped it here.
//
// An archived league is one the account has left as far as the app goes: it is
// out of the league list, so out of every screen, count and feed built from it.
// Nothing saved under it is removed, and un-archiving it in Sleeper brings it
// back as it was.
//
//   archivedMark        one league's mark for one member, from its user list
//   archivedAfterRead   the archived leagues after a read of the marks
//   withoutArchived     a league list without them
//
// The browser reads the marks (hooks/useArchivedLeagues.ts) and saves the ids
// to the account (AppSettings.archivedLeagues), where the server's own reads
// of the league list find them (lib/server/archivedLeagues.ts).
// ============================================================
import type { SleeperUser } from "./types";

type LeagueIds = { league_id: string; previous_league_id?: string | null };

/**
 * Whether the member has the league archived in Sleeper, from the league's user list. Null when the list doesn't
 * say: it couldn't be read, or the member isn't on it.
 */
export function archivedMark(
  users: readonly Pick<SleeperUser, "user_id" | "metadata">[] | null | undefined,
  userId: string,
): boolean | null {
  if (!Array.isArray(users)) return null;
  const me = users.find((u) => u && String(u.user_id) === String(userId));
  if (!me) return null;
  return me.metadata?.archived === "on";
}

/**
 * The archived leagues after a read, sorted: each listed league by its mark. A league whose mark couldn't be read
 * keeps what was held for it, or for the season it renewed from (Sleeper gives a renewed league a new id). A held
 * league that is no longer listed drops out.
 */
export function archivedAfterRead(
  listed: readonly LeagueIds[],
  marks: ReadonlyMap<string, boolean | null>,
  held: readonly string[],
): string[] {
  const heldSet = new Set(held);
  const out: string[] = [];
  for (const league of listed) {
    const id = String(league.league_id);
    const mark = marks.get(id) ?? null;
    const previous = league.previous_league_id ? String(league.previous_league_id) : null;
    const archived = mark ?? (heldSet.has(id) || (!!previous && heldSet.has(previous)));
    if (archived) out.push(id);
  }
  return [...new Set(out)].sort();
}

/** The leagues without the archived ones. The same array back when none of them is archived. */
export function withoutArchived<T extends { league_id: string }>(leagues: T[], archived: Iterable<string> | null | undefined): T[] {
  const set = archived instanceof Set ? (archived as ReadonlySet<string>) : new Set(archived ?? []);
  if (set.size === 0) return leagues;
  const kept = leagues.filter((l) => !set.has(String(l.league_id)));
  return kept.length === leagues.length ? leagues : kept;
}

/** Two sorted id lists hold the same ids. */
export function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}
