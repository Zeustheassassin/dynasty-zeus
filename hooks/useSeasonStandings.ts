"use client";
// ============================================================
// useSeasonStandings — a league-season's final standings, read from Sleeper
// when asked for (site revamp R11).
// ============================================================
// A season's payouts (a league the user runs) and the user's suggested
// winnings need who finished where: the playoff bracket's placement matches,
// the regular season's points and records (lib/helpers/money/payouts.ts
// seasonResults). Four Sleeper reads for one league-season (the league, its
// rosters, its users, its winners bracket), made only when a screen asks for
// that season and kept for the visit.
// ============================================================
import { useEffect, useState } from "react";
import { sleeperApi } from "../lib/sleeperApi";
import { logger } from "../lib/logger";
import { seasonResults, type SeasonResults } from "../lib/helpers/money/payouts";

const log = logger("hooks/useSeasonStandings");

export interface SeasonStandings {
  leagueId: string;
  /** The season Sleeper has for this league id. */
  season: number;
  teams: number;
  /** Roster id → the owner's Sleeper id (teams with no owner left out). */
  ownerOf: Record<number, string>;
  /** Owner's Sleeper id → display name. */
  names: Record<string, string>;
  results: SeasonResults;
}

const cache = new Map<string, Promise<SeasonStandings | null>>();

/** One league-season's standings; null when Sleeper couldn't be read (asked again on the next request). */
export function loadSeasonStandings(leagueId: string): Promise<SeasonStandings | null> {
  const hit = cache.get(leagueId);
  if (hit) return hit;
  const promise = (async (): Promise<SeasonStandings | null> => {
    try {
      const [info, rosters, users, bracket] = await Promise.all([
        sleeperApi.getLeagueInfo(leagueId),
        sleeperApi.getLeagueRosters(leagueId),
        sleeperApi.getLeagueUsers(leagueId),
        sleeperApi.getLeagueWinnersBracket(leagueId),
      ]);
      const season = Number(info?.season);
      if (!info || !Number.isInteger(season) || !Array.isArray(rosters) || rosters.length === 0) return null;
      const ownerOf: Record<number, string> = {};
      for (const r of rosters) if (r.owner_id) ownerOf[Number(r.roster_id)] = String(r.owner_id);
      const names: Record<string, string> = {};
      for (const u of users) names[u.user_id] = u.display_name || u.username || "Team";
      return { leagueId, season, teams: rosters.length, ownerOf, names, results: seasonResults(rosters, bracket) };
    } catch (err) {
      log.warn("season standings unreadable", { leagueId, err: String(err) });
      return null;
    }
  })();
  cache.set(leagueId, promise);
  // A failed read isn't kept: the next request asks Sleeper again.
  void promise.then((value) => { if (value === null && cache.get(leagueId) === promise) cache.delete(leagueId); });
  return promise;
}

/**
 * The standings of the league ids asked for. A league id reads undefined while it is loading and null when Sleeper
 * couldn't be read.
 */
export function useSeasonStandings(leagueIds: readonly string[]): Record<string, SeasonStandings | null | undefined> {
  const [loaded, setLoaded] = useState<Record<string, SeasonStandings | null>>({});
  const key = [...new Set(leagueIds)].sort().join(",");
  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    for (const leagueId of key.split(",")) {
      void loadSeasonStandings(leagueId).then((value) => {
        if (!cancelled) setLoaded((prev) => (prev[leagueId] === value && leagueId in prev ? prev : { ...prev, [leagueId]: value }));
      });
    }
    return () => { cancelled = true; };
  }, [key]);
  return loaded;
}
