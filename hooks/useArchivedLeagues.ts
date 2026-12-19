"use client";
// ============================================================
// The leagues the account has archived in Sleeper (2026-12-19; the rules are
// in lib/leagueArchive.ts). An archived league is out of the app's league
// list: this hook takes everything Sleeper lists and hands back the list
// without them.
// ============================================================
// Sleeper keeps the mark on each league's member list, so it is one
// league-users read a league: the same read the League Overview makes for
// every league in the list (sleeperApi's shared cache, 10 minutes in the
// browser, 30 on the server), plus one for each archived league. A change made
// in Sleeper is therefore seen within about half an hour of opening the app;
// Settings has a "Check Sleeper now" that reads past both caches.
//
// Until the marks are read, the list saved to the account stands
// (AppSettings.archivedLeagues, mirrored on the device), so an archived
// league doesn't show for a moment on every load. A league whose member list
// can't be read keeps what was held for it. Once every league is read and the
// account's settings row is in, a changed list is saved back, where the
// server's own league reads find it (lib/server/archivedLeagues.ts).
// ============================================================
import { useCallback, useEffect, useMemo, useState } from "react";
import { sleeperApi } from "../lib/sleeperApi";
import { archivedAfterRead, archivedMark, sameIds, withoutArchived } from "../lib/leagueArchive";
import type { SleeperLeague } from "../lib/types";

export interface UseArchivedLeaguesInput {
  /** The Sleeper member whose marks are read (null: not connected). */
  userId: string | null;
  /** Every dynasty league Sleeper lists for the member, archived or not. */
  listed: SleeperLeague[];
  /** The archived leagues saved on the account (AppSettings.archivedLeagues). */
  held: readonly string[];
  /** The account's settings row has been read: a changed list may be saved over it. */
  canSave: boolean;
  save: (leagueIds: string[]) => void;
}

export interface UseArchivedLeagues {
  /** The app's league list: everything listed, without the archived leagues. */
  leagues: SleeperLeague[];
  /** The archived leagues, in Sleeper's order. */
  archived: SleeperLeague[];
  archivedIds: ReadonlySet<string>;
  /** The marks are being read from Sleeper. */
  checking: boolean;
  /** When the marks were last read (ms; null: not yet). */
  checkedAt: number | null;
  /** Leagues whose mark couldn't be read on the last read (what was held for them stands). */
  unread: number;
  /** Read every league's mark again, past the caches. */
  recheck: () => void;
}

/** What Settings shows of it. */
export type ArchivedLeaguesView = Pick<UseArchivedLeagues, "archived" | "checking" | "checkedAt" | "unread" | "recheck">;

interface Read {
  key: string;
  userId: string;
  marks: Map<string, boolean | null>;
  at: number;
}

export function useArchivedLeagues({ userId, listed, held, canSave, save }: UseArchivedLeaguesInput): UseArchivedLeagues {
  const [read, setRead] = useState<Read | null>(null);
  const [turn, setTurn] = useState(0);
  const listedKey = useMemo(() => listed.map((l) => l.league_id).join(","), [listed]);
  const key = userId && listedKey ? `${userId}|${turn}|${listedKey}` : "";

  useEffect(() => {
    if (!userId || !listedKey) return;
    let cancelled = false;
    const ids = listedKey.split(",");
    // sleeperApi queues and paces the requests; getLeagueUsers answers [] when one fails (the mark is then unknown).
    Promise.all(ids.map(async (id) => [id, archivedMark(await sleeperApi.getLeagueUsers(id, turn > 0), userId)] as const))
      .then((pairs) => {
        if (!cancelled) setRead({ key: `${userId}|${turn}|${listedKey}`, userId, marks: new Map(pairs), at: Date.now() });
      });
    return () => { cancelled = true; };
  }, [userId, listedKey, turn]);

  // Marks from an earlier read still stand for the leagues they cover while a new read is on its way.
  const marks = read && read.userId === userId ? read.marks : null;
  const archivedList = useMemo(
    () => archivedAfterRead(listed, marks ?? new Map<string, boolean | null>(), held),
    [listed, marks, held],
  );
  const archivedKey = archivedList.join(",");
  const archivedIds = useMemo((): ReadonlySet<string> => new Set(archivedKey ? archivedKey.split(",") : []), [archivedKey]);
  const leagues = useMemo(() => withoutArchived(listed, archivedIds), [listed, archivedIds]);
  const archived = useMemo(() => listed.filter((l) => archivedIds.has(l.league_id)), [listed, archivedIds]);

  // Saved once this list's marks are in, and only when the list changed (a league archived or brought back, or a
  // held league that is no longer listed).
  const readDone = !!key && read?.key === key;
  useEffect(() => {
    if (!readDone || !canSave) return;
    const next = archivedKey ? archivedKey.split(",") : [];
    if (!sameIds(next, held)) save(next);
  }, [readDone, canSave, archivedKey, held, save]);

  const recheck = useCallback(() => setTurn((t) => t + 1), []);
  const unread = useMemo(() => {
    if (!marks) return 0;
    return listed.filter((l) => marks.get(l.league_id) == null).length;
  }, [listed, marks]);

  return { leagues, archived, archivedIds, checking: !!key && !readDone, checkedAt: marks ? read!.at : null, unread, recheck };
}
