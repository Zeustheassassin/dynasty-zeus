"use client";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { getGamedayPollPlan, PROJECTION_REFRESH_MS } from "../../lib/helpers";
import type { EVERY_EXTRA_SOURCE, useProjections } from "../../hooks/useProjections";
import type { useSleeperUser } from "../../hooks/useSleeperUser";
import type { SleeperLeague, TeamGameState } from "../../lib/types";
import type { useGamedayDashboard } from "./useGamedayDashboard";
import type { useGamedayLiveData } from "./useGamedayLiveData";
import type { useHubRouting } from "./useHubRouting";
import type { useNflSchedule } from "./useNflSchedule";
import type { useNflState } from "./useNflState";
import { useVisibilityPolling } from "./useVisibilityPolling";

type Board = ReturnType<typeof useGamedayDashboard>;
type LiveData = ReturnType<typeof useGamedayLiveData>;

/**
 * Gameday's live polling: the scoreboard, live stat lines, ESPN's injury report, the matchups of leagues with a
 * live starter, the catch-ups when games go live and when the last one ends, and the projections re-pull once
 * inactives are due. Moved whole out of useAppState (follow-up F8, 2026-12-04).
 */
export function useGamedayPolling({
  mainTab, currentNflWeek, nflState, user, leagues, scheduleByTeam,
  loadSchedule, loadLiveStats, loadInjuries,
  gamedayDashboardEntries, gamedayDashboardWeek, gamedayLeagueView, gamedayLeagueViewId,
  loadGamedayDashboard, refreshGamedayDashboardMatchups,
  projectionLoaded, projectionSources, loadProjections,
}: {
  mainTab: ReturnType<typeof useHubRouting>["mainTab"];
  currentNflWeek: number;
  nflState: ReturnType<typeof useNflState>["nflState"];
  user: ReturnType<typeof useSleeperUser>["user"];
  leagues: SleeperLeague[];
  scheduleByTeam: Record<string, TeamGameState>;
  loadSchedule: ReturnType<typeof useNflSchedule>["loadSchedule"];
  loadLiveStats: LiveData["loadLiveStats"];
  loadInjuries: LiveData["loadInjuries"];
  gamedayDashboardEntries: Board["gamedayDashboardEntries"];
  gamedayDashboardWeek: Board["gamedayDashboardWeek"];
  gamedayLeagueView: Board["gamedayLeagueView"];
  /** The league Gameday's League tab is showing, or null while that tab is closed. */
  gamedayLeagueViewId: string | null;
  loadGamedayDashboard: Board["loadGamedayDashboard"];
  refreshGamedayDashboardMatchups: Board["refreshGamedayDashboardMatchups"];
  projectionLoaded: boolean;
  projectionSources: typeof EVERY_EXTRA_SOURCE;
  loadProjections: ReturnType<typeof useProjections>["loadProjections"];
}) {
  // Same gate as currentNflWeek, kept under its Gameday-facing name: it is part of this hook's
  // return contract and threaded through HubRouter into the Gameday board.
  const gamedayWeek = currentNflWeek;
  // Manual refreshes bypass every cache layer (browser TTL + the proxy's 5-minute
  // server cache) — the scores themselves are what the user is asking to re-check.
  const onRefreshGamedayDashboard = useCallback(() => {
    if (!gamedayWeek) return;
    loadSchedule(gamedayWeek, { bypass: true });
    loadGamedayDashboard(leagues, user, gamedayWeek, { bypass: true });
  }, [gamedayWeek, loadSchedule, loadGamedayDashboard, leagues, user]);

  // ── Live polling ──────────────────────────────────────────
  // Matchup points only move while a game is Live, so only the (cheap, 30s
  // server-cached) scoreboard is polled outside that. Every poll is visibility-
  // gated and silent: a failed tick keeps what's on screen instead of blanking it.
  const gamedayPollPlan = useMemo(() => getGamedayPollPlan(scheduleByTeam), [scheduleByTeam]);
  const gamedayHubActive = mainTab === "GAMEDAY_HUB" && gamedayWeek > 0;
  const gamedayLive = gamedayHubActive && gamedayPollPlan.anyLive;

  useVisibilityPolling(
    () => loadSchedule(gamedayWeek, { bypass: true }),
    gamedayHubActive ? gamedayPollPlan.scoreboardMs : null
  );
  // Live stat lines feed the per-stat pace model: one shared, server-cached fetch,
  // made immediately when a game goes live, then polled.
  const nflSeason = nflState?.season ?? null;
  useVisibilityPolling(
    () => nflSeason ? loadLiveStats(nflSeason, gamedayWeek) : undefined,
    gamedayHubActive ? gamedayPollPlan.matchupsMs : null
  );
  useEffect(() => {
    if (gamedayLive && nflSeason) loadLiveStats(nflSeason, gamedayWeek);
  }, [gamedayLive, nflSeason, gamedayWeek, loadLiveStats]);
  // ESPN injury report: loaded all regular season, not just in the Gameday Hub —
  // the Lineup Coach and the League Overview dot read its fresher statuses and
  // news notes too. Every 10 minutes while the tab is visible (statuses move
  // around inactives time, not second to second; the route caches 5 minutes).
  const injuryFeedActive = gamedayHubActive || currentNflWeek > 0;
  useEffect(() => {
    if (injuryFeedActive) loadInjuries();
  }, [injuryFeedActive, loadInjuries]);
  useVisibilityPolling(() => loadInjuries(), injuryFeedActive ? 10 * 60_000 : null);

  // Cross-league: one request per league, so poll slower and only leagues that
  // actually have a live starter (either side) — see POLL_LIVE_DASHBOARD_MS.
  // The League tab's league (F3) joins them while any matchup in it is live, the user's or not: the same one
  // request re-reads the league's whole matchup list.
  const leagueViewLiveId = gamedayLeagueView?.matchups.some((m) => m.teams.some((t) => t.liveStarters > 0))
    ? gamedayLeagueView.league.league_id
    : null;
  const liveDashboardLeagueIds = useMemo(
    () => {
      const ids = gamedayDashboardEntries
        .filter((entry) => (entry.myTeam?.liveStarters ?? 0) + (entry.oppTeam?.liveStarters ?? 0) > 0)
        .map((entry) => entry.league.league_id);
      return leagueViewLiveId && !ids.includes(leagueViewLiveId) ? [...ids, leagueViewLiveId] : ids;
    },
    [gamedayDashboardEntries, leagueViewLiveId]
  );
  // The live polls above only re-read leagues where the user's own game is live, so another league's matchups can be
  // as old as the board's last full load: opening the League tab (or another league on it) re-reads that one league.
  useEffect(() => {
    if (!gamedayLeagueViewId || !gamedayWeek || gamedayDashboardWeek !== gamedayWeek) return;
    refreshGamedayDashboardMatchups([gamedayLeagueViewId], gamedayWeek);
  }, [gamedayLeagueViewId, gamedayWeek, gamedayDashboardWeek, refreshGamedayDashboardMatchups]);
  useVisibilityPolling(
    () => refreshGamedayDashboardMatchups(liveDashboardLeagueIds, gamedayWeek),
    gamedayHubActive ? gamedayPollPlan.dashboardMs : null
  );

  // A board last loaded before games went live: catch up immediately instead of
  // waiting a full poll interval on stale numbers.
  useEffect(() => {
    if (!gamedayLive || gamedayDashboardWeek !== gamedayWeek) return;
    refreshGamedayDashboardMatchups(liveDashboardLeagueIds, gamedayWeek);
    // liveDashboardLeagueIds intentionally omitted: this is a go-live catch-up, not a poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gamedayLive, gamedayWeek, gamedayDashboardWeek, refreshGamedayDashboardMatchups]);

  // When the last live game ends, the final matchup poll can predate the final
  // whistle (and Sleeper posts stat corrections a few minutes later) — re-pull
  // once shortly after and once again a couple of minutes on.
  const finalCatchUpRef = useRef<() => void>(() => {});
  useEffect(() => {
    finalCatchUpRef.current = () => {
      refreshGamedayDashboardMatchups(gamedayDashboardEntries.map((entry) => entry.league.league_id), gamedayWeek);
    };
  });
  const wasLiveRef = useRef(false);
  useEffect(() => {
    const wasLive = wasLiveRef.current;
    wasLiveRef.current = gamedayLive;
    if (!wasLive || gamedayLive) return;
    const timers = [30_000, 150_000].map((ms) => setTimeout(() => finalCatchUpRef.current(), ms));
    return () => timers.forEach(clearTimeout);
  }, [gamedayLive]);

  // Projections are a pre-game snapshot, but inactives land ~90 min before kickoff
  // and the proxies cache for an hour. Once a game is inside that window, re-pull
  // (bypassing the proxy caches) at most every PROJECTION_REFRESH_MS.
  const lastFreshProjectionAtRef = useRef(0);
  useEffect(() => {
    if (!gamedayHubActive || !gamedayPollPlan.refreshProjections || !projectionLoaded) return;
    if (Date.now() - lastFreshProjectionAtRef.current < PROJECTION_REFRESH_MS) return;
    lastFreshProjectionAtRef.current = Date.now();
    loadProjections(gamedayWeek, projectionSources, { fresh: true });
  }, [gamedayHubActive, gamedayPollPlan, projectionLoaded, gamedayWeek, projectionSources, loadProjections]);

  return { gamedayWeek, onRefreshGamedayDashboard, gamedayLive };
}
