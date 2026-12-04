"use client";
import { useEffect, useRef, useState } from "react";
import { getLeagueNumQbs } from "../../lib/helpers";
import { getRegularSeasonWeeks } from "../../lib/helpers/weeklyProjections";
import { LIVE_WEEK_MATCHUPS_MAX_AGE_MS } from "../../lib/constants";
import { sleeperApi } from "../../lib/sleeperApi";
import type { useCalcValues } from "../../hooks/useCalcValues";
import type { EVERY_EXTRA_SOURCE, useProjections } from "../../hooks/useProjections";
import type { SleeperLeague, SleeperMatchup } from "../../lib/types";
import type { useActivityState } from "./useActivityState";
import type { useHubRouting } from "./useHubRouting";
import type { useNflSchedule } from "./useNflSchedule";
import type { useNflState } from "./useNflState";

/**
 * Two loads that follow the open screen and run after the Simulator's own effects: this week's projections and
 * schedule for the Overview dot, To-Do and Home, and the selected league's weekly matchups (the real schedule and
 * played-week scores) for the Season Simulator and the trade previews. Moved whole out of useAppState, called where
 * the effects sat (follow-up F8, 2026-12-04).
 */
export function useSimDataLoads({
  mainTab, leagueHubTab, tradeHubSection, onLeaguePage, showsSim, selectedLeague, currentNflWeek,
  projectionWeek, setProjectionWeek, projectionLoaded, setProjectionLoaded, projectionSources, loadProjections,
  loadRedraftValues, loadNflState, loadSchedule,
  leagueWeeklyMatchups, setLeagueWeeklyMatchups, setLoadingLeagueWeeklyMatchups,
}: Pick<ReturnType<typeof useHubRouting>, "mainTab" | "leagueHubTab" | "tradeHubSection">
  & Pick<ReturnType<typeof useProjections>, "projectionWeek" | "setProjectionWeek" | "projectionLoaded" | "setProjectionLoaded" | "loadProjections">
  & Pick<ReturnType<typeof useCalcValues>, "loadRedraftValues">
  & Pick<ReturnType<typeof useNflState>, "loadNflState">
  & Pick<ReturnType<typeof useNflSchedule>, "loadSchedule">
  & Pick<ReturnType<typeof useActivityState>, "leagueWeeklyMatchups" | "setLeagueWeeklyMatchups" | "setLoadingLeagueWeeklyMatchups">
  & {
    /** The one-league page is open. */
    onLeaguePage: boolean;
    /** The league page's Simulator part is open. */
    showsSim: boolean;
    selectedLeague: SleeperLeague | null;
    currentNflWeek: number;
    projectionSources: typeof EVERY_EXTRA_SOURCE;
  }) {
  const [liveWeekMatchupsFetchedAt, setLiveWeekMatchupsFetchedAt] = useState<Record<string, number>>({});

  useEffect(() => {
    // The To-Do hub's lineup items read the same leagueLineupStatus as the Overview dot, so it needs
    // this week's projections and schedule too; so does Home's Needs doing (site revamp R13).
    if ((mainTab === "LEAGUES" && (leagueHubTab === "OVERVIEW" || onLeaguePage)) || mainTab === "TODO" || mainTab === "DASHBOARD") {
      loadNflState();
      // The selected league's format, like the league-switch effect above — a no-arg call reused
      // whatever format loaded last and, early in a session, could supersede that effect's load.
      loadRedraftValues(selectedLeague ? getLeagueNumQbs(selectedLeague) : undefined);
      const simulatorProjectionWeek = currentNflWeek;
      if (projectionWeek !== simulatorProjectionWeek) {
        setProjectionWeek(simulatorProjectionWeek);
        setProjectionLoaded(false);
        loadProjections(simulatorProjectionWeek === 0 ? "season" : simulatorProjectionWeek, projectionSources);
      } else if (!projectionLoaded) {
        loadProjections(simulatorProjectionWeek === 0 ? "season" : simulatorProjectionWeek, projectionSources);
      }
      // OVERVIEW's League Overview lineup-status dot (and the To-Do hub's lineup items) need real
      // per-team game state for the same lock-out reason as the Starters effect above.
      loadSchedule(simulatorProjectionWeek);
    }
    // projectionWeek/projectionLoaded are in deps and set inside this effect; the conditional guards prevent loops
  }, [mainTab, leagueHubTab, onLeaguePage, selectedLeague, currentNflWeek, projectionWeek, projectionLoaded, projectionSources, loadRedraftValues, loadProjections, loadNflState, loadSchedule, setProjectionLoaded, setProjectionWeek]);

  // Weekly matchups (the real schedule + played-week scores) for the Season Simulator and the trade previews.
  // Without them simulateLeague falls back to a generated round-robin and projections alone.
  // Not gated on NFL's season_type: Sleeper generates each league's schedule right after its rookie
  // draft, weeks before the NFL regular season starts. Always try fetching it — simulateLeague
  // already falls back to a generated round-robin for any week Sleeper returns no matchups for, so
  // this is safe pre-draft too.
  // Keyed by league and never cancelled: a load that finishes after a league switch still lands, so
  // the next visit (or run) reuses it instead of asking Sleeper again — except the regular-season
  // week being played (2026-10-30): its scores feed the sim's already-played games, so it's
  // re-fetched when older than LIVE_WEEK_MATCHUPS_MAX_AGE_MS on a Simulator visit.
  const weeklyMatchupsInFlightRef = useRef(new Set<string>());
  useEffect(() => {
    const leagueId = selectedLeague?.league_id;
    if (!leagueId) return;
    // The Trade Finder and Calculator measure trades with this sim too. Without these scores it
    // runs on a generated schedule with no past results, not the league's real season.
    const measuresTrades = mainTab === "TRADE_HUB" && tradeHubSection === "FIND";
    if (!(showsSim || measuresTrades)) return;
    const inFlight = weeklyMatchupsInFlightRef.current;
    if (inFlight.has(leagueId)) return;
    const regularSeasonWeeks = getRegularSeasonWeeks(selectedLeague);
    const liveWeek = currentNflWeek >= 1 && currentNflWeek <= regularSeasonWeeks ? currentNflWeek : 0;
    const existing = leagueWeeklyMatchups[leagueId];
    const fetchedAt = liveWeekMatchupsFetchedAt[leagueId];
    const liveWeekStale = liveWeek > 0 && (
      fetchedAt == null
      || Date.now() - fetchedAt > LIVE_WEEK_MATCHUPS_MAX_AGE_MS
    );
    if (existing && !liveWeekStale) return;

    const loadLeagueWeeklyHistory = async () => {
      inFlight.add(leagueId);
      setLoadingLeagueWeeklyMatchups(true);
      try {
        if (!existing) {
          const weeks = Array.from({ length: regularSeasonWeeks }, (_, idx) => idx + 1);
          const results = await Promise.all(
            weeks.map(async (week) => {
              const data = await sleeperApi.getLeagueMatchups(leagueId, week)
                .catch(() => [] as SleeperMatchup[]);
              return {
                week,
                matchups: Array.isArray(data) ? data : [],
              };
            })
          );
          setLeagueWeeklyMatchups((prev) => ({
            ...prev,
            [leagueId]: results,
          }));
        } else {
          const data = await sleeperApi.getLeagueMatchups(leagueId, liveWeek).catch(() => null);
          // A failed refresh keeps the scores already in hand rather than holding a run up.
          if (Array.isArray(data)) {
            setLeagueWeeklyMatchups((prev) => ({
              ...prev,
              [leagueId]: (prev[leagueId] ?? existing).map((w) => (w.week === liveWeek ? { week: liveWeek, matchups: data } : w)),
            }));
          }
        }
        if (liveWeek > 0) setLiveWeekMatchupsFetchedAt((prev) => ({ ...prev, [leagueId]: Date.now() }));
      } finally {
        inFlight.delete(leagueId);
        if (inFlight.size === 0) setLoadingLeagueWeeklyMatchups(false);
      }
    };

    loadLeagueWeeklyHistory();
  }, [mainTab, leagueHubTab, showsSim, tradeHubSection, selectedLeague, currentNflWeek, leagueWeeklyMatchups, liveWeekMatchupsFetchedAt, setLeagueWeeklyMatchups, setLoadingLeagueWeeklyMatchups]);
}
