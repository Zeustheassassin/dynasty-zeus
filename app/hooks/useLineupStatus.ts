"use client";
import { useCallback, useMemo } from "react";
import {
  buildInjuryNewsFlags, buildLeagueLineupStatus, getLineupAvailabilityChecks, getProjectionKickoffAt,
  isGameStartedState, lineupWeekKey, resolveGameState,
  type LineupAvailability,
} from "../../lib/helpers";
import { expectedProjectionFpts } from "../../lib/projections/lineupChance";
import type { useLeagueOverview } from "../../hooks/useLeagueOverview";
import type { useProjections } from "../../hooks/useProjections";
import type {
  LeagueLineupStatus, LineupAvailabilityOverride, LineupAvailabilityOverrides,
  SleeperLeague, SleeperPlayer, SleeperRoster, TeamGameState,
} from "../../lib/types";
import type { useGamedayLiveData } from "./useGamedayLiveData";
import type { useLineupProjections } from "./useLineupProjections";
import type { useNflState } from "./useNflState";
import type { usePlayerAnnotations } from "./usePlayerAnnotations";

type Overview = ReturnType<typeof useLeagueOverview>;
type LiveData = ReturnType<typeof useGamedayLiveData>;
type LineupModel = ReturnType<typeof useLineupProjections>;

/**
 * What the Lineup Coach knows about who can play this week, and every league's "is this week's lineup already the
 * best one" status (the League Overview dot, To-Do's lineup items). Moved whole out of useAppState (follow-up F8,
 * 2026-12-04).
 */
export function useLineupStatus({
  nflState, currentNflWeek, players, injuries, gamedayPlayers,
  lineupAvailabilityOverrides, setLineupAvailabilityOverride,
  userId, leagueOverviewData, leagueOverviewLoaded,
  lineupProjectionData, lineupProjectionReady, lineupChanceAt,
  scheduleByTeam, loadingSchedule,
  selectedLeague, roster, rosterAsOf,
}: {
  nflState: ReturnType<typeof useNflState>["nflState"];
  currentNflWeek: number;
  players: Record<string, SleeperPlayer>;
  injuries: LiveData["injuries"];
  gamedayPlayers: LiveData["gamedayPlayers"];
  lineupAvailabilityOverrides: LineupAvailabilityOverrides;
  setLineupAvailabilityOverride: ReturnType<typeof usePlayerAnnotations>["setLineupAvailabilityOverride"];
  /** The Sleeper user id (the status memo follows the id, not the user object). */
  userId: string | undefined;
  leagueOverviewData: Overview["leagueOverviewData"];
  leagueOverviewLoaded: boolean;
  /** The rows the lineup tools read: the model's while it is the chosen source, else the consensus. */
  lineupProjectionData: LineupModel["rows"] | ReturnType<typeof useProjections>["projectionData"];
  lineupProjectionReady: boolean;
  lineupChanceAt: LineupModel["chanceAt"];
  scheduleByTeam: Record<string, TeamGameState>;
  loadingSchedule: boolean;
  selectedLeague: SleeperLeague | null;
  /** The user's roster in the selected league, and the earliest moment it can reflect. */
  roster: SleeperRoster | null;
  rosterAsOf: number | null;
}) {
  // What the Lineup Coach knows beyond Sleeper's player map: ESPN's fresher
  // statuses (gamedayPlayers), this week's ESPN news reads, and the user's own
  // Out/In calls for the current week. One object so the Starters tab and the
  // status dot below can never read different inputs.
  const lineupSeason = nflState?.season ?? null;
  const injuryNewsFlags = useMemo(() => buildInjuryNewsFlags(players, injuries), [players, injuries]);
  const currentWeekAvailability = useMemo(
    () => (lineupSeason && currentNflWeek > 0
      ? lineupAvailabilityOverrides[lineupWeekKey(lineupSeason, currentNflWeek)] ?? {}
      : {}),
    [lineupAvailabilityOverrides, lineupSeason, currentNflWeek]
  );
  const setCurrentWeekAvailability = useCallback((playerId: string, value: LineupAvailabilityOverride | null) => {
    if (!lineupSeason || currentNflWeek <= 0) return;
    setLineupAvailabilityOverride(lineupSeason, currentNflWeek, playerId, value);
  }, [lineupSeason, currentNflWeek, setLineupAvailabilityOverride]);
  const lineupAvailability = useMemo((): LineupAvailability => ({
    players: gamedayPlayers,
    news: injuryNewsFlags,
    overrides: currentWeekAvailability,
    setOverride: setCurrentWeekAvailability,
  }), [gamedayPlayers, injuryNewsFlags, currentWeekAvailability, setCurrentWeekAvailability]);

  // Per-league "is this week's lineup already optimal" status for the League
  // Overview status dot. Reuses the exact same greedy fill (computeSuggestedLineup)
  // the Starters tab runs — never a separate calculation. Scoring ALWAYS goes
  // through recomputeConsensusFpts (expectedProjectionFpts: a model row × his chance to play) against that league's OWN scoring_settings,
  // unconditionally, for every league — the same "always score against the
  // league you're pointed at, never the globally selected one" rule
  // buildGamedayMatchups (lib/helpers/gameday.ts) already follows for the
  // Gameday Dashboard. There is deliberately no special case for whichever
  // league happens to also be selected: `row.fpts` is a fetch-time artifact
  // of whatever league was selected when projectionData was fetched, not a
  // property of the league being scored here, so trusting it even some of
  // the time reopens the exact cross-league scoring leak fixed for Gameday.
  // For the currently SELECTED league specifically, this also reuses the
  // exact same roster source (`roster`, RosterContext's up-to-date fetch)
  // the Starters tab itself reads — not the Overview page's own
  // separately-fetched `leagueOverviewData` snapshot — so the dot can't see
  // a different roster than Suggested Starters shows for the league the
  // user is looking at. Other (non-selected) leagues fall back to
  // leagueOverviewData's roster snapshot, since there's no live Suggested
  // Starters view open for them to match. In-season only; null everywhere
  // else (offseason, or before leagueOverviewData/projectionData have
  // loaded) so the dot stays hidden rather than reading as a false "needs
  // changes". This also guards against a cold-boot flash of wrong dots:
  // leagueOverviewLoaded/projectionLoaded only flip true once their fetch for
  // the CURRENT week has actually resolved (not just "some data, possibly
  // from the wrong week/a placeholder, happens to be sitting in state"), and
  // an empty scheduleByTeam mid-fetch would make isLockedFn's resolveGameState
  // fallback default every player to "Upcoming" — i.e. treat already-started
  // games as swappable — so that's gated too rather than computed against a
  // half-loaded schedule.
  const leagueLineupStatus = useMemo(() => {
    // This was the one site gating on season_type alone, with no week guard. In practice the
    // empty-scheduleByTeam check below already covered it (loadSchedule ignores a week of 0, so
    // a "regular season, week 0" state leaves the schedule empty), but gating on the shared
    // value makes the intent explicit instead of leaving it to an indirect guard.
    const isInSeason = currentNflWeek > 0;
    const status: Record<string, LeagueLineupStatus | null> = {};
    if (
      !isInSeason ||
      !userId ||
      !leagueOverviewLoaded ||
      !lineupProjectionReady ||
      lineupProjectionData.length === 0 ||
      loadingSchedule ||
      Object.keys(scheduleByTeam).length === 0
    ) return status;

    const projectionBySleeperId = new Map(lineupProjectionData.map((row) => [String(row.sleeperId), row]));
    // A projection row's own kickoff, if its source sent one — only the fallback for a team
    // missing from a partial schedule (resolveGameState); the schedule's kickoff wins below.
    const kickoffFn = (id: string) => {
      const row = projectionBySleeperId.get(String(id));
      return row ? getProjectionKickoffAt(row) : null;
    };
    // Same Out/In calls, ESPN statuses and news reads as the Starters tab.
    const { players: lineupPlayers } = lineupAvailability;
    const { isExcludedFn, isRiskFn, isUnavailableFn } = getLineupAvailabilityChecks(lineupAvailability);
    const scheduledKickoff = (id: string) =>
      resolveGameState(lineupPlayers[id]?.team, scheduleByTeam, kickoffFn(id)).kickoffAt;
    // A player's kickoff while his game is still to come — the T/F/S flags and each swap's lock time.
    const upcomingKickoff = (id: string) => {
      const game = resolveGameState(lineupPlayers[id]?.team, scheduleByTeam, kickoffFn(id));
      return game.state === "Upcoming" ? game.kickoffAt : null;
    };

    Object.values(leagueOverviewData).forEach(({ league, rosters: leagueRosters, rostersAsOf }) => {
      const isSelectedLeague = league.league_id === selectedLeague?.league_id;
      const useSelectedRoster = isSelectedLeague && !!roster;
      const myRoster = useSelectedRoster
        ? roster
        : leagueRosters.find((r) => r.owner_id === userId);
      if (!myRoster) { status[league.league_id] = null; return; }

      const scoringSettings = league.scoring_settings;
      // The consensus as always; a model row (stage 12) is his line × his chance to play.
      const scoreFn = (id: string) => {
        const row = projectionBySleeperId.get(String(id));
        if (!row) return 0;
        return expectedProjectionFpts(row, scoringSettings, lineupChanceAt);
      };
      const rosterPositions = league.roster_positions?.filter((p) => !["BN", "IR", "TAXI"].includes(p)) ?? [];
      const taxiSet = new Set((myRoster.taxi ?? []).map((id) => String(id)));
      const eligiblePlayerIds = (myRoster.players ?? []).filter((id) => !taxiSet.has(String(id)));

      // Same lock-out and bye rules as the Starters tab's Lineup Coach — a
      // bench player whose real-world game has already started can't legally
      // be suggested as a swap-in for this dot either, and a bye ("No game")
      // never locks.
      const gameState = (id: string) =>
        resolveGameState(lineupPlayers[id]?.team, scheduleByTeam, kickoffFn(id)).state;
      const isLockedFn = (id: string) => isGameStartedState(gameState(id));
      const isByeFn = (id: string) => gameState(id) === "No game";

      // The coach run, T/F/S stakes, no-backup risks and the To-Do hub's swap / empty-slot
      // lists all come out of one call (lib/helpers/lineupStatus.ts).
      status[league.league_id] = buildLeagueLineupStatus({
        lineup: {
          rosterPositions,
          starters: myRoster.starters,
          playerIds: eligiblePlayerIds,
          players: lineupPlayers,
          scoreFn,
          // The real schedule's kickoffs (projection feeds don't carry them), so the coach's
          // FLEX shuffle can see who plays first and the To-Do's flex moves come out of it.
          kickoffFn: scheduledKickoff,
          hasKickoffData: true,
          isLockedFn,
          isExcludedFn,
          isByeFn,
        },
        upcomingKickoffFn: upcomingKickoff,
        scheduledKickoffFn: scheduledKickoff,
        isRiskFn,
        isUnavailableFn,
        asOf: useSelectedRoster ? rosterAsOf : rostersAsOf ?? null,
      });
    });

    return status;
  }, [leagueOverviewData, leagueOverviewLoaded, lineupProjectionData, lineupProjectionReady, lineupChanceAt, lineupAvailability, scheduleByTeam, loadingSchedule, roster, rosterAsOf, currentNflWeek, userId, selectedLeague?.league_id]);

  return { lineupAvailability, leagueLineupStatus };
}
