"use client";
import { useEffect, useRef, useState } from "react";
import { getLeagueNumQbs } from "../../lib/helpers";
import { getRegularSeasonWeeks, simMatchupWeeks } from "../../lib/helpers/weeklyProjections";
import { LIVE_WEEK_MATCHUPS_MAX_AGE_MS, WINNERS_BRACKET_BEHIND_RETRY_MS, WINNERS_BRACKET_MAX_AGE_MS } from "../../lib/constants";
import { bracketBehindWeek } from "../../lib/helpers/playoffBracket";
import type { BracketMatch } from "../../lib/helpers/money/payouts";
import { sleeperApi } from "../../lib/sleeperApi";
import { losersBracketCounts, type AppSettings } from "../../lib/settings/appSettings";
import type { useCalcValues } from "../../hooks/useCalcValues";
import type { EVERY_EXTRA_SOURCE, useProjections } from "../../hooks/useProjections";
import type { SleeperLeague, SleeperMatchup } from "../../lib/types";
import type { useActivityState } from "./useActivityState";
import type { useHubRouting } from "./useHubRouting";
import type { useNflSchedule } from "./useNflSchedule";
import type { useNflState } from "./useNflState";

/**
 * Loads that follow the open screen and run after the Simulator's own effects: this week's projections and
 * schedule for the Overview dot, To-Do and Home, the selected league's weekly matchups (the real schedule and
 * played-week scores) for the Season Simulator and the trade previews, and in the league's playoffs its bracket.
 * Moved whole out of useAppState, called where the effects sat (follow-up F8, 2026-12-04).
 */
export function useSimDataLoads({
  mainTab, leagueHubTab, tradeHubSection, onLeaguePage, showsSim, selectedLeague, leagues, currentNflWeek,
  projectionWeek, setProjectionWeek, projectionLoaded, setProjectionLoaded, projectionSources, loadProjections,
  loadRedraftValues, loadNflState, loadSchedule,
  leagueWeeklyMatchups, setLeagueWeeklyMatchups, setLoadingLeagueWeeklyMatchups, setLeagueWinnersBrackets,
  setLeagueLosersBrackets, losersBracketSettings,
}: Pick<ReturnType<typeof useHubRouting>, "mainTab" | "leagueHubTab" | "tradeHubSection">
  & Pick<ReturnType<typeof useProjections>, "projectionWeek" | "setProjectionWeek" | "projectionLoaded" | "setProjectionLoaded" | "loadProjections">
  & Pick<ReturnType<typeof useCalcValues>, "loadRedraftValues">
  & Pick<ReturnType<typeof useNflState>, "loadNflState">
  & Pick<ReturnType<typeof useNflSchedule>, "loadSchedule">
  & Pick<ReturnType<typeof useActivityState>, "leagueWeeklyMatchups" | "setLeagueWeeklyMatchups" | "setLoadingLeagueWeeklyMatchups" | "setLeagueWinnersBrackets" | "setLeagueLosersBrackets">
  & {
    /** The one-league page is open. */
    onLeaguePage: boolean;
    /** The league page's Simulator part is open. */
    showsSim: boolean;
    selectedLeague: SleeperLeague | null;
    /** Every league: each one's bracket is read once it is in its playoffs. */
    leagues: readonly SleeperLeague[];
    currentNflWeek: number;
    /** The leagues whose losers bracket counts (the account's settings): theirs is read with the winners'. */
    losersBracketSettings: Pick<AppSettings, "losersBracketLeagues">;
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
  // the next visit (or run) reuses it instead of asking Sleeper again — except the week being
  // played (2026-10-30): its scores feed the sim's already-played games, so it's re-fetched when
  // older than LIVE_WEEK_MATCHUPS_MAX_AGE_MS on a Simulator visit. In the league's playoffs the
  // playoff weeks so far are loaded too (2026-12-09: simMatchupWeeks), this week's the live one.
  // When the week changes while the app is open, the week that was live is read once more (the copy
  // in hand can be from the middle of its games, and in the playoffs a round Sleeper hasn't settled
  // yet is decided from those scores), and so is any week the first load didn't have.
  const weeklyMatchupsInFlightRef = useRef(new Set<string>());
  const lastLiveWeekRef = useRef<Record<string, number>>({});
  useEffect(() => {
    const leagueId = selectedLeague?.league_id;
    if (!leagueId) return;
    // The Trade Finder and Calculator measure trades with this sim too. Without these scores it
    // runs on a generated schedule with no past results, not the league's real season.
    const measuresTrades = mainTab === "TRADE_HUB" && tradeHubSection === "FIND";
    if (!(showsSim || measuresTrades)) return;
    const inFlight = weeklyMatchupsInFlightRef.current;
    if (inFlight.has(leagueId)) return;
    const weeks = simMatchupWeeks(selectedLeague, currentNflWeek);
    const liveWeek = currentNflWeek >= 1 && currentNflWeek <= weeks.length ? currentNflWeek : 0;
    const existing = leagueWeeklyMatchups[leagueId];
    const fetchedAt = liveWeekMatchupsFetchedAt[leagueId];
    const liveWeekStale = liveWeek > 0 && (
      fetchedAt == null
      || Date.now() - fetchedAt > LIVE_WEEK_MATCHUPS_MAX_AGE_MS
    );
    const lastLive = lastLiveWeekRef.current[leagueId] ?? 0;
    const refetch = existing
      ? [...new Set([
          ...weeks.filter((week) => !existing.some((w) => w.week === week)),
          ...(lastLive > 0 && lastLive !== liveWeek ? [lastLive] : []),
          ...(liveWeekStale ? [liveWeek] : []),
        ])].filter((week) => week > 0)
      : [];
    if (existing && refetch.length === 0) return;

    const loadLeagueWeeklyHistory = async () => {
      inFlight.add(leagueId);
      setLoadingLeagueWeeklyMatchups(true);
      try {
        if (!existing) {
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
          const loaded = await Promise.all(refetch.map(async (week) => ({
            week,
            data: await sleeperApi.getLeagueMatchups(leagueId, week).catch(() => null),
          })));
          // A failed refresh keeps the scores already in hand rather than holding a run up.
          const fresh = loaded.filter((entry): entry is { week: number; data: SleeperMatchup[] } => Array.isArray(entry.data));
          if (fresh.length > 0) {
            setLeagueWeeklyMatchups((prev) => ({
              ...prev,
              [leagueId]: [
                ...(prev[leagueId] ?? existing).filter((w) => !fresh.some((entry) => entry.week === w.week)),
                ...fresh.map((entry) => ({ week: entry.week, matchups: entry.data })),
              ].sort((x, y) => x.week - y.week),
            }));
          }
        }
        lastLiveWeekRef.current[leagueId] = liveWeek;
        if (liveWeek > 0) setLiveWeekMatchupsFetchedAt((prev) => ({ ...prev, [leagueId]: Date.now() }));
      } finally {
        inFlight.delete(leagueId);
        if (inFlight.size === 0) setLoadingLeagueWeeklyMatchups(false);
      }
    };

    loadLeagueWeeklyHistory();
  }, [mainTab, leagueHubTab, showsSim, tradeHubSection, selectedLeague, currentNflWeek, leagueWeeklyMatchups, liveWeekMatchupsFetchedAt, setLeagueWeeklyMatchups, setLoadingLeagueWeeklyMatchups]);

  // Every league's playoff bracket, once that league is in its playoffs (2026-12-09; every league, not only the
  // selected one, since 12/16). The Season Simulator plays the selected league's from where it really stands:
  // decided games kept, teams knocked out left out (simulateLeague's winnersBracket). Its odds feed Direction and
  // the trade previews everywhere, and without the bracket a team that is out would still read title odds. The
  // league sidebar marks each league the user is still alive in, and dims the ones they are out of
  // (useShellLeagues), and the lineup status reads whether the user has a game this week (useLineupStatus, 12/18): for
  // that the losers bracket is read too, in the few leagues where it counts (AppSettings.losersBracketLeagues). One
  // small read a league, asked again when older than WINNERS_BRACKET_MAX_AGE_MS (it changes only as a round is
  // settled).
  // A copy that is behind the week (2026-12-23: bracketBehindWeek, a round played with no winner written in or this
  // week's round without its teams) can't place a team that played the round before, so the user's semifinal read as
  // no winners-bracket game. A copy like that from this browser is asked for again from Sleeper at once; one Sleeper
  // itself gave (it is still writing the round in) is asked for again after WINNERS_BRACKET_BEHIND_RETRY_MS.
  const bracketReadsRef = useRef<Record<"winners" | "losers", Record<string, { at: number; behind: boolean }>>>({ winners: {}, losers: {} });
  useEffect(() => {
    if (!(currentNflWeek > 0)) return;
    const load = (
      kind: "winners" | "losers",
      league: SleeperLeague,
      get: (leagueId: string, fresh?: boolean) => Promise<BracketMatch[] | null>,
      keep: (leagueId: string, bracket: BracketMatch[]) => void,
    ): void => {
      const leagueId = league.league_id;
      const reads = bracketReadsRef.current[kind];
      const last = reads[leagueId];
      if (last && Date.now() - last.at < (last.behind ? WINNERS_BRACKET_BEHIND_RETRY_MS : WINNERS_BRACKET_MAX_AGE_MS)) return;
      const mark = { at: Date.now(), behind: last?.behind ?? false };
      reads[leagueId] = mark;
      const read = (fresh: boolean): Promise<void> => get(leagueId, fresh).then((bracket) => {
        // A failed read is asked again on the next visit; the bracket in hand (if any) stays.
        if (!Array.isArray(bracket)) { if (reads[leagueId] === mark) delete reads[leagueId]; return; }
        const behind = bracketBehindWeek(league, bracket, currentNflWeek);
        if (behind && !fresh) return read(true);
        mark.behind = behind;
        keep(leagueId, bracket);
      });
      void read(last?.behind ?? false);
    };
    for (const league of leagues) {
      if (!league.league_id || !(currentNflWeek > getRegularSeasonWeeks(league))) continue;
      load("winners", league, sleeperApi.getLeagueWinnersBracket, (leagueId, bracket) => setLeagueWinnersBrackets((prev) => ({ ...prev, [leagueId]: bracket })));
      if (!losersBracketCounts(losersBracketSettings, league)) continue;
      load("losers", league, sleeperApi.getLeagueLosersBracket, (leagueId, bracket) => setLeagueLosersBrackets((prev) => ({ ...prev, [leagueId]: bracket })));
    }
  }, [mainTab, leagueHubTab, selectedLeague, leagues, currentNflWeek, setLeagueWinnersBrackets, setLeagueLosersBrackets, losersBracketSettings]);
}
