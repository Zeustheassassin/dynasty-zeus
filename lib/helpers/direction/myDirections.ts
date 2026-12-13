// ============================================================
// The user's team in every league: the read behind useMyLeagueDirections
// (hooks/useLeagueDirections.ts: Home's league tiles, the All leagues table,
// the To-Do list) and useAppState's To-Do rules. Pure, with no hook or client
// import, so a script can run it (scripts/model/league-values-check.ts).
// Moved out of the hook file on 2026-12-07 (league values alignment V2).
// ============================================================
import { activeDirectionLane } from "../dispositions";
import type { LeagueValues } from "../scoringValue";
import type { CachedSimRow, CommittedSimsByLeague, DirectionLaneChoices, LeagueOverviewEntry, SleeperPlayer } from "../../types";
import { appLeagueDirections, newestSim, oddsFromSaved, type DirectionOutlook, type SimOdds } from "./appDirections";
import type { LeagueDirections } from "./leagueDirection";
import { applyLaneOverride, applyLeaving, type TeamDirection } from "./teamDirection";
import { leagueThreeYears, type TeamThreeYears } from "./threeYears";

const NO_VALUES: Readonly<Record<string, number>> = {};

export interface MyDirectionsInput {
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  myRosterIdByLeague: Record<string, number>;
  committedSimsByLeague: CommittedSimsByLeague;
  leagueSimCache: Record<string, Record<number, CachedSimRow>>;
  shared: Record<string, SimOdds>;
  outlook: DirectionOutlook | null;
  week: number;
  season: number;
  players: Record<string, SleeperPlayer>;
  pickFcValues: Record<string, number>;
  /** Every league's own dynasty and redraft values (lib/helpers/scoringValue.ts everyLeagueValues). A league not in
   *  it, or priced before the market's values are in, reads the value on the player map. */
  valuesByLeague: Readonly<Record<string, LeagueValues>>;
  directionLanes: DirectionLaneChoices;
  /** The leagues the user marked Leaving: only the season in play counts there (applyLeaving). */
  leavingLeagues?: ReadonlySet<string>;
}

/** Each league's Direction, read from the newer of the user's own saved run and the shared week (neither = lineup
 *  strength alone), with the user's own lane call and a Leaving mark laid over their team. */
function eachLeague(input: MyDirectionsInput, visit: (leagueId: string, rosterId: number, directions: LeagueDirections, mine: TeamDirection) => void): void {
  const { leagueOverviewData, myRosterIdByLeague, committedSimsByLeague, leagueSimCache, shared, outlook, week, season, players,
    pickFcValues, valuesByLeague, directionLanes, leavingLeagues } = input;
  for (const [leagueId, entry] of Object.entries(leagueOverviewData)) {
    const rosterId = myRosterIdByLeague[leagueId];
    if (rosterId == null || !entry.rosters.length) continue;
    const dynasty = valuesByLeague[leagueId]?.dynasty ?? NO_VALUES, redraft = valuesByLeague[leagueId]?.redraft ?? NO_VALUES;
    const directions = appLeagueDirections({
      league: entry.league, rosters: entry.rosters, picks: entry.picks, players, outlook, week, season,
      sim: newestSim(entry.rosters.map((r) => Number(r.roster_id)), oddsFromSaved(leagueSimCache[leagueId], committedSimsByLeague[leagueId]), shared[leagueId]),
      dynastyValue: (id) => dynasty[id] ?? players[id]?.value ?? 0,
      redraftValues: redraft, pickValues: pickFcValues,
    });
    const mine = directions?.teams.get(Number(rosterId));
    if (!directions || !mine) continue;
    const choice = activeDirectionLane(directionLanes[leagueId]);
    const laned = choice ? applyLaneOverride(mine, choice.lane, choice.until) : mine;
    visit(leagueId, Number(rosterId), directions, leavingLeagues?.has(leagueId) ? applyLeaving(laned) : laned);
  }
}

/** The user's team in every league (pure: the hook below and useAppState's To-Do rules read it). Each league's read
 *  from the newer of the user's own saved run and the shared week (neither = lineup strength alone), the user's own
 *  lane call laid over their team. */
export function myDirectionsByLeague(input: MyDirectionsInput): Record<string, TeamDirection> {
  const out: Record<string, TeamDirection> = {};
  eachLeague(input, (leagueId, _rosterId, _directions, mine) => { out[leagueId] = mine; });
  return out;
}

/** The user's team in a league: its Direction, and its three seasons and window (./threeYears.ts). */
export interface MyLeagueRead {
  direction: TeamDirection;
  years: TeamThreeYears;
}

/**
 * The same read with each league's three-season table beside it (stage W6 of the 2026-12-12 competitor sweep: the
 * user's window in every league). One build of each league for both, so a screen that shows the window takes this in
 * place of myDirectionsByLeague, not next to it.
 */
export function myReadsByLeague(input: MyDirectionsInput): Record<string, MyLeagueRead> {
  const out: Record<string, MyLeagueRead> = {};
  eachLeague(input, (leagueId, rosterId, directions, mine) => {
    // The table is read with the user's team as laid over (a Leaving league has only the season in play).
    const years = leagueThreeYears({ ...directions, teams: new Map(directions.teams).set(rosterId, mine) }).teams.get(rosterId);
    if (years) out[leagueId] = { direction: mine, years };
  });
  return out;
}
