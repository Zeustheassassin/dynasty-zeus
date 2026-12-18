"use client";
import { useCallback, useMemo } from "react";
import {
  buildInjuryNewsFlags, buildLeagueLineupStatus, getLineupAvailabilityChecks, getProjectionKickoffAt,
  lineupWeekKey,
  type LineupAvailability,
} from "../../lib/helpers";
import { leagueLineupStatusInput, noGameLineupStatus, type LineupWeekContext } from "../../lib/helpers/lineupStatus";
import { playoffLineupWeek } from "../../lib/helpers/playoffBracket";
import type { BracketMatch } from "../../lib/helpers/money/payouts";
import { losersBracketCounts, type AppSettings } from "../../lib/settings/appSettings";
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
  winnersBrackets, losersBrackets, losersBracketSettings,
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
  /** Each league's Sleeper winners bracket once it is in its playoffs (useSimDataLoads), and the losers bracket of
   *  the leagues where that one counts (`losersBracketSettings`, the account's switch per league). */
  winnersBrackets: Record<string, readonly BracketMatch[]>;
  losersBrackets: Record<string, readonly BracketMatch[]>;
  losersBracketSettings: Pick<AppSettings, "losersBracketLeagues">;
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
    // The week every league is read against: the same Out/In calls, ESPN statuses and news reads as the Starters
    // tab, the real schedule, and a projection row's own kickoff (if its source sent one) only as the fallback for a
    // team missing from a partial schedule (resolveGameState).
    const week: LineupWeekContext = {
      players: lineupAvailability.players,
      checks: getLineupAvailabilityChecks(lineupAvailability),
      scheduleByTeam,
      rowKickoffFn: (id) => {
        const row = projectionBySleeperId.get(String(id));
        return row ? getProjectionKickoffAt(row) : null;
      },
    };

    Object.values(leagueOverviewData).forEach(({ league, rosters: leagueRosters, rostersAsOf }) => {
      const isSelectedLeague = league.league_id === selectedLeague?.league_id;
      const useSelectedRoster = isSelectedLeague && !!roster;
      const myRoster = useSelectedRoster
        ? roster
        : leagueRosters.find((r) => r.owner_id === userId);
      if (!myRoster) { status[league.league_id] = null; return; }

      // The playoffs (12/18): a week with no game that counts has no lineup to set, so nothing is suggested: a bye, a
      // team outside the winners bracket (unless the league's losers bracket counts and it can still win it), or a
      // team whose bracket games are over. Not told yet (the bracket still loading, Sleeper yet to write a round's
      // teams in) reads as always.
      const playoff = playoffLineupWeek(
        league, winnersBrackets[league.league_id],
        { counts: losersBracketCounts(losersBracketSettings, league), matches: losersBrackets[league.league_id] },
        Number(myRoster.roster_id), currentNflWeek,
      );
      if (playoff && !playoff.game) {
        status[league.league_id] = noGameLineupStatus(playoff.why, useSelectedRoster ? rosterAsOf : rostersAsOf ?? null);
        return;
      }

      const scoringSettings = league.scoring_settings;
      // The consensus as always; a model row (stage 12) is his line × his chance to play.
      const scoreFn = (id: string) => {
        const row = projectionBySleeperId.get(String(id));
        if (!row) return 0;
        return expectedProjectionFpts(row, scoringSettings, lineupChanceAt);
      };

      // The coach run, T/F/S stakes, no-backup risks and the To-Do hub's swap / empty-slot lists all come out of one
      // call (lib/helpers/lineupStatus.ts), on the league's input built the one way (leagueLineupStatusInput: the
      // server's Sunday lineup-holes push builds it there too).
      status[league.league_id] = buildLeagueLineupStatus(
        leagueLineupStatusInput(week, league, myRoster, scoreFn, useSelectedRoster ? rosterAsOf : rostersAsOf ?? null),
      );
    });

    return status;
  }, [leagueOverviewData, leagueOverviewLoaded, lineupProjectionData, lineupProjectionReady, lineupChanceAt, lineupAvailability, scheduleByTeam, loadingSchedule, roster, rosterAsOf, currentNflWeek, userId, selectedLeague?.league_id, winnersBrackets, losersBrackets, losersBracketSettings]);

  return { lineupAvailability, leagueLineupStatus };
}
