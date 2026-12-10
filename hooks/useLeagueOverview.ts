"use client";
import { useState, useRef, useEffect, useCallback } from "react";
import { logger } from "../lib/logger";
import { fetchLeagueCore } from "./leagueCoreFetch";
import { fetchLeagueStartup } from "./leagueStartupFetch";
import type { StartupClass } from "../lib/helpers/startupClass";
import type { LeagueStartupPicks } from "../lib/helpers/kickerPicks";
import { buildLeaguePickPool } from "../lib/helpers";
import { withConcurrency } from "../lib/concurrency";
import { LEAGUE_OVERVIEW_CONCURRENCY, ROSTER_DATA_MAX_AGE_MS } from "../lib/constants";
import type {
  SleeperLeague,
  LeagueOverviewEntry,
} from "../lib/types";

const log = logger("hooks/useLeagueOverview");

interface SleeperUserShape {
  user_id: string;
}

export interface LoadLeagueOverviewOpts {
  /** Skip the browser + server roster and traded-pick caches (Refresh on Roster Overview and Roster Crunch). */
  freshRosters?: boolean;
}

export interface UseLeagueOverviewReturn {
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  loadingLeagueOverview: boolean;
  leagueOverviewLoaded: boolean;
  leagueOverviewError: string | null;
  leagueOverviewUpdatedAt: number | null;
  loadLeagueOverview: (opts?: LoadLeagueOverviewOpts) => Promise<void>;
}

export function useLeagueOverview(
  leagues: SleeperLeague[],
  user: SleeperUserShape | null,
  /** The account's calls on what each startup takes (AppSettings.startupCalls). */
  startupCalls?: Readonly<Record<string, StartupClass>> | null,
): UseLeagueOverviewReturn {
  const [leagueOverviewData, setLeagueOverviewData] = useState<Record<string, LeagueOverviewEntry>>({});
  const [loadingLeagueOverview, setLoadingLeagueOverview] = useState(false);
  const [leagueOverviewLoaded, setLeagueOverviewLoaded] = useState(false);
  const [leagueOverviewError, setLeagueOverviewError] = useState<string | null>(null);
  const [leagueOverviewUpdatedAt, setLeagueOverviewUpdatedAt] = useState<number | null>(null);

  // Stable refs so loadLeagueOverview stays a stable callback
  const leaguesRef = useRef(leagues);
  const userRef = useRef(user);
  useEffect(() => { leaguesRef.current = leagues; }, [leagues]);
  useEffect(() => { userRef.current = user; }, [user]);
  // Each league's last good startup read, for a pass where it can't be read.
  const lastStartupRef = useRef(new Map<string, LeagueStartupPicks | null>());
  const startupCallsRef = useRef(startupCalls);
  useEffect(() => { startupCallsRef.current = startupCalls; }, [startupCalls]);
  // Monotonic guard so an earlier in-flight load can't overwrite a newer one.
  const overviewSeq = useRef(0);
  // Dedupes calls landing in the same render pass — e.g. the OVERVIEW-tab effect and the
  // player-profile-open effect in useAppState.ts can both call loadLeagueOverview() before
  // leagueOverviewLoaded flips true, each previously starting its own full per-league fan-out.
  // A call made while one is already running now joins that same in-flight promise instead of
  // firing a redundant fetch (Sept 22 code-review 50-league-scalability, Tier 2 finding #7).
  // A freshRosters call never joins: a cached poll already in flight can't stand in for a Refresh
  // that skips the roster caches, so it starts its own pass and the older one is discarded.
  const inFlightRef = useRef<Promise<void> | null>(null);

  const loadLeagueOverview = useCallback((opts?: LoadLeagueOverviewOpts): Promise<void> => {
    const freshRosters = opts?.freshRosters === true;
    if (inFlightRef.current && !freshRosters) return inFlightRef.current;

    const run = async () => {
      const currentLeagues = leaguesRef.current;
      const currentUser = userRef.current;
      if (!currentLeagues.length || !currentUser) return;
      const seq = ++overviewSeq.current;
      setLoadingLeagueOverview(true);
      setLeagueOverviewError(null);
      try {
        const fetchLeague = async (league: SleeperLeague) => {
          try {
            const fetchedAt = Date.now();
            const { rosters, tradedPicks, drafts, userMap } = await fetchLeagueCore(league.league_id, {
              bypassRosters: freshRosters,
              bypassTradedPicks: freshRosters,
            });

            // Pick pool: shared with useAppState.loadRoster/useSpyState via buildLeaguePickPool.
            // Every round the league's rookie draft has, like the other two callers (it stopped at
            // round 4 until 2026-12-09, so a 5th-round pick was in no all-leagues read); only the
            // slot labels differ — see __tests__/hooks/pickWindowCopies.test.ts.
            // A league with a startup (startup draft plan S3): a season whose rookies went in the startup has no
            // picks, and one of kicker picks is built from the kickers. A startup that can't be read this pass
            // keeps the league's last read of it (the rosters are still this pass's); with none, Sleeper's own picks.
            const startup = await fetchLeagueStartup(league, { rosters, tradedPicks, drafts }, startupCallsRef.current)
              .then((read) => { lastStartupRef.current.set(league.league_id, read); return read; })
              .catch((err: unknown) => {
                log.warn("startup read failed: the league's last read of it stands", { leagueId: league.league_id, err: String(err) });
                return lastStartupRef.current.get(league.league_id) ?? null;
              });
            const tempPicks = buildLeaguePickPool(rosters, tradedPicks, drafts, "overview", league.season, league.settings?.draft_rounds, startup);

            const rostersAsOf = freshRosters ? fetchedAt : fetchedAt - ROSTER_DATA_MAX_AGE_MS;
            return { league, rosters, picks: tempPicks, userMap, rostersAsOf, tradedPicks, drafts, startup };
          } catch (err) {
            log.warn("loadLeagueOverview league fetch error", { err: String(err) });
            return null;
          }
        };

        // Fetched LEAGUE_OVERVIEW_CONCURRENCY leagues at a time (4 Sleeper calls each) rather
        // than firing every league at once — an uncapped fan-out here hit the same 429 risk
        // Batch 5 found and fixed for cross-league intel (Sept 22 code-review P1 finding #3).
        const results = await withConcurrency(currentLeagues, fetchLeague, LEAGUE_OVERVIEW_CONCURRENCY, {
          shouldBail: () => seq !== overviewSeq.current, // a newer load started — stop fetching for this one
        });

        if (seq !== overviewSeq.current) return; // a newer load started — discard stale result
        const byLeague: Record<string, LeagueOverviewEntry> = {};
        results
          .filter((r): r is NonNullable<typeof r> => r !== null)
          .forEach(({ league, rosters: lr, picks, userMap, rostersAsOf, tradedPicks, drafts, startup }) => {
            byLeague[league.league_id] = { league, rosters: lr, picks, userMap, rostersAsOf, tradedPicks, drafts, startup };
          });
        // A league that failed this pass (a 429, a blip) keeps its last good entry instead of
        // dropping out. This map now feeds the injury report, Shares and the Dashboard too
        // (useAppState's allLeagueData) and is re-polled every couple of minutes, so dropping it
        // would make a league flicker out of all of them on one transient failure. Leagues the
        // user is no longer in are still pruned.
        setLeagueOverviewData((prev) => {
          const next: Record<string, LeagueOverviewEntry> = {};
          for (const league of currentLeagues) {
            const entry = byLeague[league.league_id] ?? prev[league.league_id];
            if (entry) next[league.league_id] = entry;
          }
          return next;
        });
        setLeagueOverviewLoaded(true);
        // If every league failed (empty result on a non-empty league list), surface an error.
        if (Object.keys(byLeague).length === 0 && currentLeagues.length > 0) {
          setLeagueOverviewError("Couldn't load league data. Sleeper may be unavailable — try again.");
        } else {
          setLeagueOverviewUpdatedAt(Date.now());
        }
      } catch (err) {
        log.error("loadLeagueOverview failed", { err: String(err) });
        if (seq === overviewSeq.current) {
          setLeagueOverviewError("Couldn't load league data. Sleeper may be unavailable — try again.");
        }
      } finally {
        if (seq === overviewSeq.current) setLoadingLeagueOverview(false);
      }
    };

    const promise: Promise<void> = run().finally(() => {
      // Only clear our own slot — a freshRosters pass may have replaced it while this one ran.
      if (inFlightRef.current === promise) inFlightRef.current = null;
    });
    inFlightRef.current = promise;
    return promise;
  }, []);

  return {
    leagueOverviewData,
    loadingLeagueOverview,
    leagueOverviewLoaded,
    leagueOverviewError,
    leagueOverviewUpdatedAt,
    loadLeagueOverview,
  };
}
