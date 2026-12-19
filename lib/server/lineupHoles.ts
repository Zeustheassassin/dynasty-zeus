// ============================================================
// Lineup holes, read on the server — SERVER-ONLY (stage W9 of the 2026-12-12
// competitor sweep).
// ============================================================
// What the Sunday lineup-holes push reads (app/api/cron/lineup-holes): every
// league's empty starting slots through the app's own Lineup Coach run
// (lib/helpers/lineupStatus.ts: leagueLineupStatusInput, then
// buildLeagueLineupStatus), on the inputs the app reads them on:
//   - Sleeper's player map, slimmed the way /api/players slims it
//     (lib/server/sleeperPlayers.ts), with ESPN's fresher statuses laid over
//     (applyInjuryOverrides) and this week's ESPN news reads
//     (buildInjuryNewsFlags) from the report /api/injuries/espn serves
//     (lib/server/espnInjuries.ts)
//   - this week's scoreboard, parsed as /api/nfl-scoreboard parses it (no
//     run on an empty one: a missing schedule can't tell a bye)
//   - the user's own Out / In calls for the week (the caller reads them)
//   - the roster's starters and players as Sleeper has them now
//   - in a league's playoffs (2026-12-18) its winners bracket, and its
//     losers bracket where the account's settings say that one counts: a
//     week with no game that counts gets no push (lib/helpers/
//     playoffBracket.ts playoffLineupWeek, the rule the app's lineup status
//     follows). Until then a league in its playoffs (Sleeper's status
//     "post_season") wasn't read at all, so the push went quiet in the weeks
//     a hole costs the most.
// The Lineup Coach's points only order players of the same standing (healthy,
// ruled out, on bye), so which slots are holes doesn't hang on them; the
// caller passes FantasyCalc's redraft values to order them (the app's
// projections aren't read here). Which of two ruled-out players a push names
// can differ from the app's in that one case.
//
// No Supabase here: the caller reads the database (the cron with the service
// role, scripts/model/lineup-holes-dry-run.ts read-only with psql) and hands
// in what it read, so both run the very same code.
// ============================================================
import { ESPN_SCOREBOARD_BASE_URL, SLEEPER_BASE_URL, SLEEPER_PLAYERS_TIMEOUT_MS } from "../constants";
import { withConcurrency } from "../concurrency";
import { parseEspnScoreboard, type EspnEvent } from "../espnScoreboard";
import { applyInjuryOverrides, type EspnInjuryEntry } from "../helpers/injuryOverrides";
import { buildInjuryNewsFlags } from "../helpers/injuryNews";
import { getLineupAvailabilityChecks } from "../helpers/lineupAvailability";
import { buildLeagueLineupStatus, leagueLineupStatusInput, type LineupWeekContext } from "../helpers/lineupStatus";
import { lineupHolePush, lineupHoleRefs, lineupHoleSkip, type LineupHolePush, type LineupHoleSkip } from "../helpers/lineupHolesPush";
import { getCurrentNflWeek } from "../helpers/season";
import { playoffLineupWeek } from "../helpers/playoffBracket";
import type { BracketMatch } from "../helpers/money/payouts";
import { losersBracketCounts, type AppSettings } from "../settings/appSettings";
import { loadEspnInjuries } from "./espnInjuries";
import { slimSleeperPlayers } from "./sleeperPlayers";
import type {
  LineupAvailabilityOverride, LineupStatusEmptySlot, SleeperLeague, SleeperMatchup, SleeperNFLState, SleeperPlayer, SleeperRoster,
  TeamGameState,
} from "../types";

/** A Sleeper read: null when it failed (the cron's pacer, or the script's plain fetch). */
export type HolesFetch = <T>(url: string, timeoutMs?: number) => Promise<T | null>;

const LEAGUE_CONCURRENCY = 4;

/** The week every league is read against. */
export interface LineupHolesWeek {
  season: string;
  week: number;
  /** Sleeper's map with ESPN's statuses laid over: what the Lineup Coach reads. */
  players: Record<string, SleeperPlayer>;
  /** ESPN's report (the news reads come from it, per account with its own calls). */
  injuries: EspnInjuryEntry[];
  /** Sleeper's map as fetched (the news reads match against it, as the app's do). */
  sleeperPlayers: Record<string, SleeperPlayer>;
  scheduleByTeam: Record<string, TeamGameState>;
  /** ESPN's report was read fresh (false: none, or an older copy). */
  injuriesFresh: boolean;
}

export type LineupHolesWeekRead = { ok: true; week: LineupHolesWeek } | { ok: false; why: string };

/** This week's shared inputs. Not ok outside the regular season, or when Sleeper's map or the scoreboard can't be read. */
export async function loadLineupHolesWeek(sleeper: HolesFetch): Promise<LineupHolesWeekRead> {
  const state = await sleeper<SleeperNFLState>(`${SLEEPER_BASE_URL}/state/nfl`);
  const week = getCurrentNflWeek(state);
  if (!state || week <= 0) return { ok: false, why: "not the regular season" };
  const season = String(state.season);
  const [raw, injuryRead, schedule] = await Promise.all([
    sleeper<Record<string, Record<string, unknown>>>(`${SLEEPER_BASE_URL}/players/nfl`, SLEEPER_PLAYERS_TIMEOUT_MS),
    loadEspnInjuries(),
    loadSchedule(season, week),
  ]);
  if (!raw || Object.keys(raw).length === 0) return { ok: false, why: "Sleeper's player map unread" };
  if (!schedule || Object.keys(schedule).length === 0) return { ok: false, why: "no scoreboard for the week" };
  const sleeperPlayers = slimSleeperPlayers(raw) as unknown as Record<string, SleeperPlayer>;
  const injuries = injuryRead.players;
  return {
    ok: true,
    week: {
      season, week, sleeperPlayers, injuries, scheduleByTeam: schedule, injuriesFresh: injuryRead.ok,
      players: applyInjuryOverrides(sleeperPlayers, injuries),
    },
  };
}

/** The week's games by NFL team, as /api/nfl-scoreboard reads them (null: ESPN failed or sent another season). */
async function loadSchedule(season: string, week: number): Promise<Record<string, TeamGameState> | null> {
  try {
    const res = await fetch(`${ESPN_SCOREBOARD_BASE_URL}?week=${week}&seasontype=2&dates=${season}`, { cache: "no-store" });
    if (!res.ok) return null;
    const json = await res.json();
    if (Number(json?.season?.year) !== Number(season)) return null;
    const events: EspnEvent[] = Array.isArray(json?.events) ? json.events : [];
    return parseEspnScoreboard(events);
  } catch {
    return null;
  }
}

export interface LeagueHoles {
  leagueId: string;
  leagueName: string;
  /** Why the league gets no push (null: it is read). */
  skip: LineupHoleSkip | null;
  emptySlots: LineupStatusEmptySlot[];
  /** One push_sent ref a hole, in emptySlots order. */
  refs: string[];
  /** The push it would send (null: no hole). Sent only when `skip` is null and a ref is new. */
  push: LineupHolePush | null;
}

export interface AccountHolesInput {
  sleeper: HolesFetch;
  week: LineupHolesWeek;
  sleeperUserId: string;
  /** The user's Out / In calls for this week, by player id. */
  overrides: Record<string, LineupAvailabilityOverride>;
  /** The leagues the To-Do last read as tanking (AppSettings.todoTanking). */
  tanking: ReadonlySet<string>;
  /** Orders players of the same standing (FantasyCalc's redraft value). */
  scoreFn: (id: string) => number;
  /** The account's leagues whose losers bracket counts (AppSettings.losersBracketLeagues). Absent: none. */
  losersBracket?: Pick<AppSettings, "losersBracketLeagues">;
  /** The leagues the account has archived in Sleeper (AppSettings.archivedLeagues): left, so not read. Absent: none. */
  archived?: ReadonlySet<string>;
  now?: number;
}

export interface AccountHoles {
  leagues: LeagueHoles[];
  /** In-season leagues whose rosters couldn't be read. */
  unread: number;
  /** The account's league list couldn't be read. */
  listFailed: boolean;
}

/** Every in-season league of the account where it has a team: its holes, its skip, its push. */
export async function accountLineupHoles(input: AccountHolesInput): Promise<AccountHoles> {
  const { sleeper, week, sleeperUserId } = input;
  const now = input.now ?? Date.now();
  const listed = await sleeper<SleeperLeague[]>(`${SLEEPER_BASE_URL}/user/${encodeURIComponent(sleeperUserId)}/leagues/nfl/${week.season}`);
  if (!Array.isArray(listed)) return { leagues: [], unread: 0, listFailed: true };
  // In season, its fantasy playoffs included (Sleeper's status turns "post_season" with the first playoff week).
  // A league archived in Sleeper is one the account has left (lib/leagueArchive.ts): no read, no push.
  const inSeason = listed.filter((l) => (l?.status === "in_season" || l?.status === "post_season") && !!l.league_id
    && !input.archived?.has(String(l.league_id)));

  const ctx: LineupWeekContext = {
    players: week.players,
    checks: getLineupAvailabilityChecks({
      players: week.players,
      news: buildInjuryNewsFlags(week.sleeperPlayers, week.injuries, now),
      overrides: input.overrides,
    }),
    scheduleByTeam: week.scheduleByTeam,
  };
  const name = (id: string) => week.players[id]?.full_name || id;
  const statusOf = (id: string) => week.players[id]?.injury_status || week.players[id]?.status || "";

  const out: LeagueHoles[] = [];
  let unread = 0;
  await withConcurrency(inSeason, async (league) => {
    const leagueId = String(league.league_id);
    const inPlayoffs = week.week >= Number(league.settings?.playoff_week_start || 15);
    const losersCount = inPlayoffs && !!input.losersBracket && losersBracketCounts(input.losersBracket, league);
    const [rosters, matchups, winners, losers] = await Promise.all([
      sleeper<SleeperRoster[]>(`${SLEEPER_BASE_URL}/league/${leagueId}/rosters`),
      sleeper<SleeperMatchup[]>(`${SLEEPER_BASE_URL}/league/${leagueId}/matchups/${week.week}`),
      inPlayoffs ? sleeper<BracketMatch[]>(`${SLEEPER_BASE_URL}/league/${leagueId}/winners_bracket`) : null,
      losersCount ? sleeper<BracketMatch[]>(`${SLEEPER_BASE_URL}/league/${leagueId}/losers_bracket`) : null,
    ]);
    if (!Array.isArray(rosters)) { unread++; return; }
    // The team the app reads as his (app/hooks/useLineupStatus.ts: the owner, not a co-owner).
    const mine = rosters.find((r) => String(r.owner_id) === sleeperUserId);
    if (!mine) return;
    const myMatchup = Array.isArray(matchups) ? matchups.find((m) => Number(m.roster_id) === Number(mine.roster_id)) : undefined;
    // The playoffs: a game that counts, by the brackets (a consolation game is a matchup too, and counts for nothing).
    // A bracket that can't be read leaves it to the matchup, as in the regular season.
    const playoff = inPlayoffs
      ? playoffLineupWeek(league, winners, { counts: losersCount, matches: losers }, Number(mine.roster_id), week.week)
      : null;
    const hasGame = playoff ? playoff.game
      : !Array.isArray(matchups) || matchups.length === 0 ? null : myMatchup?.matchup_id != null;
    const status = buildLeagueLineupStatus(leagueLineupStatusInput(ctx, league, mine, input.scoreFn, now), now);
    const emptySlots = status.emptySlots;
    out.push({
      leagueId,
      leagueName: league.name ?? "",
      skip: lineupHoleSkip({ tanking: input.tanking.has(leagueId), hasGame }),
      emptySlots,
      refs: lineupHoleRefs(leagueId, week.season, week.week, emptySlots),
      push: lineupHolePush({ leagueId, leagueName: league.name ?? "", emptySlots, name, statusOf }),
    });
  }, LEAGUE_CONCURRENCY);
  out.sort((a, b) => a.leagueName.localeCompare(b.leagueName));
  return { leagues: out, unread, listFailed: false };
}
