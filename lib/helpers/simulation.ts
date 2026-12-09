// ============================================================
// simulateLeague — pure season-simulation engine
// ============================================================
// Extracted verbatim from the useSimulatorState memo so it can be
// called both by the connected-user simulator (one selected league)
// and by the read-only User Scout view (looping every target league
// with NO persistence). Behavior is identical to the original memo;
// the only change is that every closure input is now an explicit
// argument. Keep this in sync with useSimulatorState's dep list.
// ============================================================
import {
  createSeededRandom, randomNormal, buildRoundRobinSchedule,
  average, logisticWinProb, percentileFromCounts, mixSeed,
} from "./math";
import { LAST_NFL_WEEK, getRegularSeasonWeeks, playoffRoundWeeks, remainingRegularSeasonWeeks, type ScoredWeeklyProjections } from "./weeklyProjections";
import {
  bracketFinal, bracketStanding, bracketTitleOdds, readBracket, settleFromScores, walkBracket, walkPlaces,
  type BracketGame, type BracketWalk,
} from "./playoffBracket";
import type { BracketMatch } from "./money/payouts";
import { gameFractionRemaining, normalCdf } from "./gamedayLive";
import { pickLineupSlots } from "./lineup";
import { designationPlay, injuryGroup, reportCode, returnChance, weeklyMissRate } from "../projections/availability";
import { AVAILABILITY_MODEL } from "../projections/availabilityModel";
import { playerDurabilityTag } from "../projections/durability";
import { remainingDraws } from "../projections/lineupSim";
import type { SimLeagueModel } from "../projections/simModel";
import type { ModelPosition } from "../projections/playerLayer";
import type { PlayerUsage } from "../../hooks/usePlayerStats";
import type {
  SleeperLeague, SleeperRoster, SleeperPlayer, SleeperMatchup, SleeperNFLState,
  SimulationTeamRow, SimulationDisplayWeek, SimulationWeekMatchup, LeagueSimulation, ProjectionRow, StandingRow, TeamGameState,
} from "../types";

export type PoolPlayer = { id: string; position: string; nflTeam: string | null; score: number };

/**
 * Clones `rosters` with a hypothetical trade applied — moves `giveIds` off myRosterId onto
 * opponentRosterId and `receiveIds` the other way. Used to preview a trade's effect on
 * simulateLeague's output before it's actually made; does not touch picks (simulateLeague's
 * in-season math never reads them, so a pick-only trade would be a no-op anyway).
 */
export function buildRostersWithTrade(
  rosters: SleeperRoster[],
  myRosterId: number,
  opponentRosterId: number,
  giveIds: string[],
  receiveIds: string[],
): SleeperRoster[] {
  if (giveIds.length === 0 && receiveIds.length === 0) return rosters;
  const giveSet = new Set(giveIds);
  const receiveSet = new Set(receiveIds);
  return rosters.map((r) => {
    const rid = Number(r.roster_id);
    if (rid === myRosterId) {
      return { ...r, players: [...(r.players || []).filter((id) => !giveSet.has(id)), ...receiveIds] };
    }
    if (rid === opponentRosterId) {
      return { ...r, players: [...(r.players || []).filter((id) => !receiveSet.has(id)), ...giveIds] };
    }
    return r;
  });
}

/**
 * Measure what one trade does instead of forecasting the season (2026-11-04). Compare two runs
 * with the same `trials`, one on the real rosters and one with the trade applied. Three things
 * differ from a normal run, each because the normal way hides or drowns a trade's effect:
 *  - Same dice. Each team has its own random draws per week and each player his own injury roll,
 *    so a trade can't reshuffle anyone else's luck. In a normal run one changed roster shifts every
 *    later draw, which makes two runs independent samples: at 250 seasons their title odds differ
 *    by several points by chance alone.
 *  - Title odds are the exact chance of winning the bracket from each simulated seeding, not one
 *    played-out bracket per season, which removes the largest source of noise.
 *  - A team's past scores were earned by its real roster. The trade changes what it projects to
 *    score from here, so its full projected change counts, not the sliver left after blending with
 *    those past scores (65% of team strength once 8 games are in).
 */
export interface TradeImpactMeasure {
  /** Seasons to simulate. */
  trials: number;
  /** The rosters as they really stand: the players who actually scored the past points. */
  historyRosters: SleeperRoster[];
}

export interface SimulateLeagueArgs {
  selectedLeague: SleeperLeague | null;
  rosters: SleeperRoster[];
  players: Record<string, SleeperPlayer>;
  nflState: SleeperNFLState | null;
  projectionData: ProjectionRow[];
  projectionWeek: number;
  playerStats: Record<string, PlayerUsage> | null;
  leagueWeeklyMatchups: Record<string, { week: number; matchups: SleeperMatchup[] }[]>;
  standings: StandingRow[];
  users: Record<string, string>;
  leagueAdjustedFcValues: Record<string, number>;
  leagueAdjustedRedraftValues: Record<string, number>;
  projectedRookiesByRoster: Map<number, PoolPlayer[]>;
  /** Sleeper's projections for each remaining regular-season week and each week a playoff round is
   *  played in (weeklyProjections.ts simProjectionWeeks), scored for this league
   *  (scoreWeeklyProjections). In-season, when every regular-season week left to play is present,
   *  they decide who is available each week — byes, injury return dates, backups. Null or a missing
   *  regular-season week falls back to the hashed byes and this week's injury designations; a
   *  missing playoff week leaves that round to the whole team, as before 2026-12-08. */
  weeklyProjections: ScoredWeeklyProjections | null;
  /** The NFL scoreboard for the current week, keyed by team (ESPN, via /api/nfl-scoreboard). With
   *  this week's Sleeper matchups in leagueWeeklyMatchups, games that have kicked off count their
   *  real points and only the rest of the week is simulated. Null: the whole week is simulated. */
  currentWeekGames: Record<string, TeamGameState> | null;
  simSalt: number;
  /** Set only to measure a trade; see TradeImpactMeasure. Normal runs leave this out. */
  impact?: TradeImpactMeasure;
  /** The projection model for this league's scoring (stage 13, lib/projections/simModel.ts), in season only. Each
   *  player's strength is his model line, and a team's week is the sum of its starters' points in one simulated NFL
   *  week (this week's games with chance to play; later weeks each offense given he plays), so teammates and
   *  players in one game move together. Null / omitted: the consensus, as before. */
  model?: SimLeagueModel | null;
  /** Offseason only (stage 15): next season's points per game by Sleeper id, this league's scoring
   *  (lib/projections/outlook.ts nextSeasonSummary). A player in it reads that line as his strength instead of the
   *  season-long consensus projection; anyone else (players with under 4 games) keeps the consensus chain. Stage 16:
   *  a rookie's line is in it too (drafted ones by Sleeper id from the cron's save; the mock rookie draft's by
   *  rookiePoolId from the draft board), his points a game scaled by his expected games (outlook.ts rookieStrength).
   *  Null / omitted: the consensus, as before. */
  offseasonLines?: ReadonlyMap<string, number> | null;
  /** Sleeper's winners bracket for this league (2026-12-09), read only from the league's first playoff week
   *  (during the regular season Sleeper already fills it in with the seeds as they stand that day). The games it
   *  has decided are kept, teams knocked out stay out, and only the games left are played, each in its round's
   *  week (see "The fantasy playoffs" in simulateLeague). Null, omitted or unreadable: the bracket is replayed
   *  from the final seeding, as before. */
  winnersBracket?: readonly BracketMatch[] | null;
}

/** Brackets played out per run once a league is in its playoffs, by the bracket games still to play. There is no
 *  regular season left to simulate, so many more fit in the time 250 seasons took, and the fewer games are left
 *  the more of them: about 7,000 games a run (0.2 s on a real league, the in-app run blocks the page while it
 *  goes), so 1,000 brackets with a whole six-team bracket to play, 1,400 from the semifinals, 3,000 for the final
 *  and the third-place game. A final read at 250 moved about 3 points from run to run; at 3,000 it moves under 1. */
export function playoffSimCount(gamesLeft: number): number {
  return Math.min(3000, Math.max(1000, Math.round(7000 / Math.max(gamesLeft, 1) / 100) * 100));
}

/** The spread of a whole bracket week in the closed form (a trade measurement's exact title odds), as a share of the
 *  team's weeklyStdDev. A played-out week draws 0.82 of it and rolls injuries on top; on real rosters, where a bench
 *  covers most absences, the two together come to 0.88. Measured 2026-12-09 on the user's 36 leagues read as week 15
 *  (scripts/model/sim-playoffs-check.ts, 6,000 brackets a league): the favorite's title odds read 47.6 played out
 *  and 48.9 / 47.5 / 47.1 / 45.1 exact at 0.82 / 0.88 / 0.9 / 1. Model mode keeps the starters' simulated spread
 *  (not measured: the server's runs were on the consensus that week). */
export const BRACKET_SPREAD_SCALE = 0.88;

/**
 * Model mode: the weight on a team's weighted past mean (the last 4 weeks count twice), by weeks played. From the
 * 2026 team-week backtest (scripts/model/sim-team-backtest.ts: 9,625 team-weeks in 90 dynasty leagues, weeks 3–11,
 * the model's retro lines on players who suited up): MAE 24.04 with no blend, 23.55 at 0.3 from 2 weeks played,
 * 23.94 under the consensus's rule (none before 4 weeks, then 0.40 → 0.65); by weeks played the best weight ran
 * 0.2–0.4, so one flat weight. The consensus keeps its own rule.
 */
export function modelHistWeight(weeksPlayed: number): number {
  return weeksPlayed >= MODEL_HIST_MIN_WEEKS ? MODEL_HIST_WEIGHT : 0;
}
export const MODEL_HIST_MIN_WEEKS = 2;
export const MODEL_HIST_WEIGHT = 0.3;

/** Model mode: a team's simulated week = its mean + (draws − mean) × this. 1 = the player draws as simulated: in the
 *  backtest they put 19.3% of real team scores under their 20th percentile and 21.3% over the 80th (RMS z 1.05). */
export const MODEL_SPREAD_SCALE = 1;
/** Model mode: the team's spread stays the simulated one, not blended toward its past scores' SD (the same check). */
export const MODEL_KEEPS_SPREAD = true;

export function simulateLeague({
  selectedLeague,
  rosters,
  players,
  nflState,
  projectionData,
  projectionWeek,
  playerStats,
  leagueWeeklyMatchups,
  standings,
  users,
  leagueAdjustedFcValues,
  leagueAdjustedRedraftValues,
  projectedRookiesByRoster,
  weeklyProjections,
  currentWeekGames,
  simSalt,
  impact,
  model: modelArg,
  offseasonLines,
  winnersBracket,
}: SimulateLeagueArgs): LeagueSimulation | null {
  if (!selectedLeague || !rosters.length) return null;

  const leagueId = selectedLeague.league_id;
  const nflWeek = Number(nflState?.week || 0);
  const isRegularSeason = nflState?.season_type === "regular" && nflWeek > 0;
  const currentWeek = isRegularSeason ? nflWeek : 0;
  const simulationMode = (currentWeek > 0 ? "in_season" : "offseason") as "in_season" | "offseason";
  const regularSeasonWeeks = getRegularSeasonWeeks(selectedLeague);
  const playoffTeams = Number(selectedLeague?.settings?.playoff_teams || Math.ceil(rosters.length / 2));
  // A bracket fills the next power of two, and the top seeds sit out the difference: 6 teams get 2
  // byes, 7 get 1, 8 get none.
  const byeTeams = 2 ** Math.ceil(Math.log2(Math.max(playoffTeams, 1))) - playoffTeams;
  const weeklyHistory = (leagueWeeklyMatchups[leagueId] || []) as Array<{ week: number; matchups: SleeperMatchup[] }>;

  // The fantasy playoffs (2026-12-09). From a league's first playoff week no regular-season week is left, and until
  // now the bracket was replayed from the final seeding with every playoff team still in it, whatever had really
  // happened: a team knocked out in week 15 still showed title odds in week 16. With Sleeper's bracket in hand
  // (lib/helpers/playoffBracket.ts) the run is the bracket from where it stands:
  //  - the playoff teams, their seeds and the byes are the bracket's (playoff odds 100 or 0);
  //  - a decided game stays decided; one whose week is over but that Sleeper hasn't written the winner of yet is
  //    decided from that week's scores (one week a round only: playoff_round_type 0);
  //  - each game left is played as the week its round falls in, the way a regular-season week is: who is projected
  //    that week, this week's injury designations and the injury roll, and the points already scored in games that
  //    have kicked off. A round that is late (a two-week round in its second week) is played as this week.
  // Normal runs play the bracket out playoffSimCount times; a trade measurement reads each team's exact chance.
  const recordOf = (rosterEntry: SleeperRoster): { wins: number; losses: number; points: number; maxPf: number } => {
    const standing = standings.find((entry) => Number(entry.roster_id) === Number(rosterEntry.roster_id));
    return {
      wins: Number(standing?.wins || rosterEntry.settings?.wins || 0),
      losses: Number(standing?.losses || rosterEntry.settings?.losses || 0),
      points: Number(standing?.fpts || rosterEntry.settings?.fpts || 0),
      maxPf: Number(standing?.max_pf || rosterEntry.settings?.ppts || 0),
    };
  };
  const inPlayoffs = currentWeek > regularSeasonWeeks;
  const oneWeekRounds = !Number(selectedLeague?.settings?.playoff_round_type || 0);
  const bracket = (() => {
    if (!inPlayoffs) return null;
    const order = rosters
      .map((entry) => ({ id: Number(entry.roster_id), ...recordOf(entry) }))
      .sort((a, b) => b.wins - a.wins || b.points - a.points || a.id - b.id)
      .map((entry) => entry.id);
    const read = readBracket(winnersBracket, order);
    if (!read || !oneWeekRounds) return read;
    return settleFromScores(read, (round, team) => {
      const week = regularSeasonWeeks + round;
      if (week >= currentWeek) return null;
      const entry = weeklyHistory.find((w) => w.week === week)?.matchups?.find((m) => Number(m?.roster_id) === team);
      const points = Number(entry?.points ?? 0);
      return points > 0 ? points : null;
    });
  })();
  /** The week a bracket game of `round` (1 = the first) is played as: its round's week, this week when that is
   *  already past. Null past the NFL's last week: nothing to project, the game is played by the whole team. */
  const bracketGameWeek = (round: number): number | null => {
    const week = Math.max(regularSeasonWeeks + round, currentWeek);
    return week <= LAST_NFL_WEEK ? week : null;
  };
  /** Bracket mode: the weeks its undecided games are played in. */
  const bracketWeeksLeft = bracket
    ? [...new Set(bracket.games.filter((game) => game.winner == null).map((game) => bracketGameWeek(game.round)))]
        .filter((week): week is number => week != null).sort((a, b) => a - b)
    : [];
  const simCount = impact?.trials ?? (simulationMode === "offseason" ? 350
    : bracket ? playoffSimCount(bracket.games.filter((game) => game.winner == null).length)
    : 250);
  const projectionMap = new Map(
    ((projectionWeek === 0 || projectionWeek === currentWeek) ? projectionData : []).map((row) => [String(row.sleeperId), Number(row.fpts || 0)])
  );
  const lineupSlots = (selectedLeague?.roster_positions || []).filter(
    (slot: string) => !["BN", "IR", "TAXI"].includes(slot)
  );
  // Regular-season weeks only: in the playoffs the weeks loaded run on, and records, all-play and Max PF don't.
  const weeksPlayed = currentWeek > 0
    ? weeklyHistory.filter((week) => week.week < currentWeek && week.week <= regularSeasonWeeks).length
    : 0;
  const projectionIsSeason = projectionWeek === 0;

  // Weekly availability (2026-10-30). Sleeper projects a player to nothing in any week he won't
  // play — his bye, every week until it expects him back from an injury, or as a backup — so with
  // every remaining week's projections in hand, a player plays a simulated week only when Sleeper
  // projects him to score in it, and one projected for none of them leaves the team's pool.
  // All or nothing: one missing week keeps the hashed byes and this-week-only injury designations.
  const remainingWeeks = remainingRegularSeasonWeeks(currentWeek, regularSeasonWeeks);
  // Bracket mode: the weeks of the games left stand in for the regular season's.
  const weeklyMode = bracket
    ? bracketWeeksLeft.length > 0 && bracketWeeksLeft.every((week) => !!weeklyProjections?.[week])
    : remainingWeeks.length > 0 && remainingWeeks.every((week) => !!weeklyProjections?.[week]);
  const projectedToPlay = (playerId: string, week: number): boolean =>
    (weeklyProjections?.[week]?.[playerId] ?? 0) > 0;
  // The playoff rounds are weeks too (2026-12-08). The team's pool was the players projected in a
  // remaining REGULAR-season week, and the bracket was played with that pool at full strength. So in
  // the last regular-season week a player on bye (2026 week 14: Arizona and Dallas) was no part of
  // the playoff rounds he will play in, nor was one due back from an injury only for the playoffs,
  // while a fill-in starting this week only played every round. With the playoff weeks' projections
  // in hand, the pool is everyone projected in any week still to play, rounds included, and each
  // round is played by who is projected that week (playoffSitters below).
  // (Bracket mode plays each round as a real week instead: playBracketGame below.)
  const playoffWeeks = weeklyMode && !bracket ? playoffRoundWeeks(selectedLeague, playoffTeams) : [];
  /** The week bracket round `round` (0 = the first) is played in; null without its projections. */
  const playoffWeekOf = (round: number): number | null => {
    const week = playoffWeeks[round];
    return week != null && weeklyProjections?.[week] ? week : null;
  };
  /** Every week still to play that availability is read for: the regular season's, then the rounds'. */
  const availabilityWeeks = bracket
    ? bracketWeeksLeft
    : [...remainingWeeks, ...playoffWeeks.filter((week) => !!weeklyProjections?.[week])];
  /** A player's average projection over the weeks still to play he's projected in. */
  const averageWeeklyProjection = (playerId: string): number => {
    const weeks = availabilityWeeks.filter((week) => projectedToPlay(playerId, week));
    return weeks.length ? weeks.reduce((sum, week) => sum + (weeklyProjections?.[week]?.[playerId] ?? 0), 0) / weeks.length : 0;
  };

  // Model mode (stage 13): in season with the model's lines for this league. `modelThisWeek`: its lines are this
  // week's, so this week's games draw from them (chance to play included). A player the model has no line for in its
  // window reads the consensus chain below (`onConsensus`).
  const model = simulationMode === "in_season" && modelArg ? modelArg : null;
  const modelThisWeek = !!model && model.week === currentWeek;
  const onConsensus = (playerId: string): boolean => !model || model.laterLine(playerId) == null;
  // The consensus's weeklyStdDev includes the week-to-week availability swings the injury roll now draws on its own,
  // hence × 0.82; the model's is the starters' simulated spread given they play.
  const spreadScale = model ? 1 : 0.82;

  // A player's strength in a week he plays: the model's newest line (model mode), else this week's
  // projection, else (weekly mode) his average over the weeks Sleeper projects him back, else value-based.
  const nextSeasonLines = simulationMode === "offseason" ? offseasonLines ?? null : null;
  const scorePlayer = (playerId: string) => {
    const line = model?.laterLine(playerId);
    if (line != null) return line;
    // Offseason on the model: next season's per-game line, in the units the season-long projections are read in.
    const nextLine = nextSeasonLines?.get(String(playerId));
    if (nextLine != null) return nextLine * (projectionIsSeason ? regularSeasonWeeks : 1);
    const projected = projectionMap.get(String(playerId));
    if (typeof projected === "number" && projected > 0) return projected;
    if (weeklyMode) {
      const later = averageWeeklyProjection(playerId);
      if (later > 0) return later;
    }
    const redraftVal = leagueAdjustedRedraftValues[playerId] ?? 0;
    if (redraftVal > 0) return redraftVal / 250;
    const p = players[playerId] as SleeperPlayer | undefined;
    if (p?.years_exp === 0) {
      const fcVal = leagueAdjustedFcValues[playerId] ?? 0;
      if (fcVal > 0) return fcVal / 425;
    }
    return 0;
  };

  const teamByeWeekMap = new Map<string, number>();
  (Object.values(players) as SleeperPlayer[]).forEach((p) => {
    if (p.team && p.bye_week) teamByeWeekMap.set(p.team, p.bye_week);
  });

  const getPlayerByeWeek = (playerId: string, nflTeam: string | null): number => {
    const explicit = (players[playerId] as SleeperPlayer | undefined)?.bye_week;
    if (explicit) return explicit;
    if (nflTeam && teamByeWeekMap.has(nflTeam)) return teamByeWeekMap.get(nflTeam)!;
    if (nflTeam) {
      const hash = nflTeam.split("").reduce((acc, c) => acc + c.charCodeAt(0), 0);
      return 5 + (hash % 10);
    }
    return 0;
  };

  // Per-player weekly chance of missing a game (prediction model stage 9, fitted on 2018–2025: availability.ts,
  // models/availability.json), replacing the flat 6.5% × age band and the 25 / 75 / 97% this-week misses:
  //  - this week, a Sleeper designation reads the fitted rate for starters (Questionable plays ~71%, Doubtful ~1%,
  //    Out ~0.1%; IR / PUP / Sus never);
  //  - otherwise a player expected to play misses the game k weeks after his last one at the fitted rate for his
  //    position (5% the next game, rising to ~15% eight games on: injuries pile up), × his age band's lift;
  //  - without Sleeper's weekly projections (which already zero the weeks he's out), a player out now gets his
  //    injury type's chance of being back by that week (IR / PUP: none for the first 4 weeks).
  const getPlayerInjuryRate = (playerId: string, position: string, simWeek: number): number => {
    const p = players[playerId] as SleeperPlayer | undefined;
    const pos = position as ModelPosition;
    const status = (p?.injury_status ?? "").trim();
    const ahead = Math.max(0, simWeek - currentWeek);
    const plays = status ? designationPlay(AVAILABILITY_MODEL, status) : 1;
    // Stage 13: his durability tag (games missed hurt over the two seasons before) lifts or lowers the rate.
    const healthy = weeklyMissRate(AVAILABILITY_MODEL, pos, ahead + 1, p?.age, playerDurabilityTag(playerId, nflState?.season));
    if (ahead === 0) return plays < 1 ? Math.max(healthy, 1 - plays) : healthy;
    if (!weeklyMode && plays < 1) {
      const longTerm = reportCode(status) == null; // IR, PUP, Sus, NFI…
      if (longTerm && ahead < 4) return 1;
      const back = returnChance(AVAILABILITY_MODEL, injuryGroup(p?.injury_body_part), longTerm ? 4 : 1, ahead);
      return Math.max(healthy, 1 - back);
    }
    return healthy;
  };

  /** Known before any dice roll: on bye, or (weekly mode) not projected to play that week. Model mode, this week:
   *  no model line this week (bye, ruled out); whether he plays is in the simulated games. */
  const isOutForWeek = (p: PoolPlayer, week: number): boolean => {
    if (modelThisWeek && week === currentWeek && !onConsensus(p.id)) return model!.current(p.id) == null;
    if (weeklyMode) return !projectedToPlay(p.id, week);
    const byeWk = getPlayerByeWeek(p.id, p.nflTeam);
    return byeWk > 0 && byeWk === week;
  };

  // This runs for every team every simulated week, so each pool is sorted once. The sort is stable,
  // so filtering a sorted pool gives the same order as sorting the filtered one.
  const bestFirstPools = new WeakMap<PoolPlayer[], PoolPlayer[]>();
  const bestFirst = (pool: PoolPlayer[]): PoolPlayer[] => {
    let sorted = bestFirstPools.get(pool);
    if (!sorted) {
      sorted = [...pool].sort((a, b) => b.score - a.score);
      bestFirstPools.set(pool, sorted);
    }
    return sorted;
  };
  const pickBestStarters = (
    pool: PoolPlayer[],
    unavailableIds: Set<string>,
    slots: readonly string[] = lineupSlots,
  ): { score: number; used: Set<string> } => {
    const avail = bestFirst(pool).filter((p) => !unavailableIds.has(p.id));
    const used = new Set<string>();
    let score = 0;
    // Every slot type, W/T and W/R included (they were never filled before 11/29).
    pickLineupSlots(slots, avail, (p) => p.position).forEach((index) => {
      if (index < 0) return;
      used.add(avail[index].id);
      score += avail[index].score;
    });
    return { score, used };
  };

  const buildRosterPool = (rEntry: SleeperRoster): PoolPlayer[] => {
    const existing: PoolPlayer[] = ((rEntry?.players || []) as string[])
      .map((id: string) => {
        const p = players[id] as SleeperPlayer | undefined;
        if (!p || !["QB", "RB", "WR", "TE"].includes(p.position)) return null;
        return { id, position: p.position, nflTeam: p.team, score: scorePlayer(id) } as PoolPlayer;
      })
      .filter((p): p is PoolPlayer => p !== null)
      // Out for every week left, playoff rounds included (season-ending IR, a backup who won't play):
      // not part of the team.
      .filter((p) => !weeklyMode || availabilityWeeks.some((week) => projectedToPlay(p.id, week)));
    // Stage 16: on the model, a projected rookie with a rookie-model line reads it (his points a game scaled by
    // his expected games), in the units the pool's other strengths are in; without one he keeps FC ÷ 425.
    const rookieExtras: PoolPlayer[] = simulationMode === "offseason"
      ? (projectedRookiesByRoster.get(Number(rEntry.roster_id)) || []).map((p) => {
          const line = nextSeasonLines?.get(p.id);
          return line != null ? { ...p, score: line * (projectionIsSeason ? regularSeasonWeeks : 1) } : p;
        })
      : [];
    return [...existing, ...rookieExtras];
  };
  const rosterPoolMap = new Map<number, PoolPlayer[]>();
  rosters.forEach((rEntry) => rosterPoolMap.set(Number(rEntry.roster_id), buildRosterPool(rEntry)));

  // Model mode, this week: who starts is set by this week's line (a player with only a later line is out this week).
  const currentWeekScore = (playerId: string): number =>
    (modelThisWeek && !onConsensus(playerId) ? model!.currentLine(playerId) ?? 0 : scorePlayer(playerId));
  const currentPoolMap = new Map<number, PoolPlayer[]>();
  if (modelThisWeek) {
    rosterPoolMap.forEach((pool, rosterId) => currentPoolMap.set(rosterId, pool.map((p) => (onConsensus(p.id) ? p : { ...p, score: currentWeekScore(p.id) }))));
  }
  /** The pool ordered by the strength that sets `week`'s lineup. */
  const poolForWeek = (rosterId: number, week: number): PoolPlayer[] =>
    (modelThisWeek && week === currentWeek ? currentPoolMap.get(rosterId) : undefined) ?? rosterPoolMap.get(rosterId) ?? [];

  /** Model mode: the SD of a lineup's points over the later simulated games (a consensus player adds his strength). */
  const modelLineupSd = (pool: PoolPlayer[], used: Set<string>): number | null => {
    if (!model) return null;
    let total: Float64Array | null = null;
    let fixed = 0;
    for (const p of pool) {
      if (!used.has(p.id)) continue;
      const d = model.later(p.id);
      if (!d) { fixed += p.score; continue; }
      total ??= new Float64Array(d.length);
      for (let s = 0; s < total.length; s++) total[s] += d[s % d.length];
    }
    if (!total || total.length < 2) return null;
    let mean = 0;
    for (let s = 0; s < total.length; s++) mean += total[s];
    mean /= total.length;
    let v = 0;
    for (let s = 0; s < total.length; s++) v += (total[s] - mean) ** 2;
    return mean + fixed > 0 ? Math.sqrt(v / total.length) * MODEL_SPREAD_SCALE : null;
  };

  const buildLineupStrength = (pool: PoolPlayer[]) => {
    const { score: rawLineupScore, used } = pickBestStarters(pool, new Set());
    const bench = pool.filter((p) => !used.has(p.id));
    const rawBenchDepth = bench.slice(0, 5).reduce((s, p) => s + p.score, 0);
    const weeklyLineupScore = rawLineupScore / (projectionIsSeason ? regularSeasonWeeks : 1);
    const weeklyBenchDepth = rawBenchDepth / (projectionIsSeason ? regularSeasonWeeks : 1);

    const teamVolatilityMultiplier = (() => {
      const starters = pool.filter((p) => used.has(p.id) && players[p.id]);
      if (starters.length === 0) return 1.0;
      const posBase: Record<string, number> = { QB: 0.75, RB: 0.88, WR: 1.05, TE: 0.90 };
      let wVolSum = 0;
      let wSum = 0;
      starters.forEach((sp) => {
        const dynVal = leagueAdjustedFcValues[sp.id] ?? (players[sp.id] as SleeperPlayer | undefined)?.value ?? 0;
        const redVal = leagueAdjustedRedraftValues[sp.id] ?? 0;
        const base = posBase[sp.position] ?? 1.0;
        const ratio = redVal > 100 ? dynVal / redVal : 1.0;
        const ratioMod = ratio > 2.5 ? 1.22 : ratio > 1.8 ? 1.12 : ratio > 1.3 ? 1.05 : ratio < 0.7 ? 0.90 : 1.0;
        const stats = playerStats?.[sp.id];
        let usageMod = 1.0;
        if (stats && (stats.gamesPlayed ?? 0) >= 2) {
          if (sp.position === "WR" || sp.position === "TE") {
            const tgt = stats.avgTargets ?? 0;
            usageMod = tgt >= 8 ? 0.87 : tgt >= 5 ? 0.94 : tgt >= 3 ? 1.05 : 1.18;
          } else if (sp.position === "RB") {
            const touch = (stats.avgCarries ?? 0) + (stats.avgTargets ?? 0);
            usageMod = touch >= 15 ? 0.82 : touch >= 10 ? 0.91 : touch >= 6 ? 1.0 : 1.14;
          }
        }
        const vol = base * ratioMod * usageMod;
        const weight = Math.max(dynVal > 0 ? dynVal : 200, 200);
        wVolSum += vol * weight;
        wSum += weight;
      });
      const raw = wSum > 0 ? wVolSum / wSum : 1.0;
      return Math.max(0.75, Math.min(1.35, raw));
    })();

    // Model mode: the spread of the starters' simulated points (their own ranges and how they move together).
    const modelSd = modelLineupSd(pool, used);
    return {
      lineupScore: weeklyLineupScore,
      benchDepth: weeklyBenchDepth,
      powerScore: Math.round((weeklyLineupScore + weeklyBenchDepth * 0.35) * 10) / 10,
      weeklyStdDev: modelSd ?? Math.max(8, (weeklyLineupScore * 0.16 + weeklyBenchDepth * 0.08) * teamVolatilityMultiplier),
    };
  };

  const rows: SimulationTeamRow[] = rosters.map((rosterEntry) => {
    const pool = rosterPoolMap.get(Number(rosterEntry.roster_id)) || [];
    const strength = buildLineupStrength(pool);
    const record = recordOf(rosterEntry);
    const ownerName = users[rosterEntry.owner_id] || `Team ${rosterEntry.roster_id}`;
    return {
      rosterId: Number(rosterEntry.roster_id),
      ownerId: rosterEntry.owner_id,
      ownerName,
      actualWins: record.wins,
      actualLosses: record.losses,
      pointsFor: record.points,
      maxPf: record.maxPf,
      ...strength,
      projectedMaxPf: 0,
      expectedWins: 0,
      avgFinish: 0,
      projectedFinish: 0,
      finishRange: "",
      playoffOdds: 0,
      byeOdds: 0,
      titleOdds: 0,
      oneOhOneOdds: 0,
      luckScore: 0,
      allPlayWins: 0,
      allPlayLosses: 0,
      allPlayExpectedWins: 0,
      avgWinProb: 0,
      currentWeekWinProb: 0,
      currentOpponent: undefined,
      finishProbabilities: [],
      slotProbabilities: [],
      upcomingSchedule: [],
    } satisfies SimulationTeamRow;
  });

  const rowByRosterId = new Map(rows.map((row) => [row.rosterId, row]));
  const rosterIds = rows.map((row) => row.rosterId).sort((a, b) => a - b);
  const generatedSchedule = buildRoundRobinSchedule(rosterIds, regularSeasonWeeks);
  const actualScheduleByWeek = new Map<number, Array<[number, number]>>();
  weeklyHistory.forEach((week) => {
    const grouped = new Map<number, number[]>();
    (week.matchups || [])
      .filter((entry) => entry?.matchup_id && entry?.roster_id)
      .forEach((entry) => {
        const matchupId = Number(entry.matchup_id);
        if (!grouped.has(matchupId)) grouped.set(matchupId, []);
        grouped.get(matchupId)?.push(Number(entry.roster_id));
      });
    const pairs = [...grouped.values()]
      .filter((pair) => pair.length === 2)
      .map((pair) => [pair[0], pair[1]] as [number, number]);
    if (pairs.length > 0) actualScheduleByWeek.set(Number(week.week), pairs);
  });

  const scheduleByWeek = Array.from({ length: regularSeasonWeeks }, (_, idx) => {
    const week = idx + 1;
    const actualPairs = actualScheduleByWeek.get(week) || [];
    return {
      week,
      source: actualPairs.length > 0 ? "scheduled" : "generated",
      pairs: actualPairs.length > 0 ? actualPairs : generatedSchedule[idx] || [],
    };
  });

  /** Impact mode: the weekly strength of the roster that actually scored a team's past points. */
  const earnedLineupScore = (rosterId: number): number | null => {
    const earner = impact?.historyRosters.find((r) => Number(r.roster_id) === rosterId);
    if (!earner) return null;
    return pickBestStarters(buildRosterPool(earner), new Set()).score / (projectionIsSeason ? regularSeasonWeeks : 1);
  };

  const teamActualScores = new Map<number, number[]>();
  if (currentWeek > 0) {
    weeklyHistory
      .filter((w) => w.week < currentWeek)
      .forEach((w) => {
        (w.matchups || []).forEach((entry) => {
          const pts = Number(entry?.points ?? 0);
          if (!entry?.roster_id || pts === 0) return;
          const rid = Number(entry.roster_id);
          if (!teamActualScores.has(rid)) teamActualScores.set(rid, []);
          teamActualScores.get(rid)!.push(pts);
        });
      });

    rows.forEach((row) => {
      const scores = teamActualScores.get(row.rosterId);
      if (!scores || scores.length < 2) return;

      const recentN = Math.min(4, scores.length);
      const weights = scores.map((_, i) => (i >= scores.length - recentN ? 2 : 1));
      const totalWeight = weights.reduce((s, w) => s + w, 0);
      const weightedMean = scores.reduce((s, v, i) => s + v * weights[i], 0) / totalWeight;
      const wVariance = scores.reduce((s, v, i) => s + weights[i] * (v - weightedMean) ** 2, 0) / totalWeight;
      const historicalStdDev = Math.max(6, Math.sqrt(wVariance));

      const histWeight = model ? modelHistWeight(scores.length) : scores.length >= 4 ? Math.min(0.65, 0.40 + (scores.length - 4) * 0.0625) : 0;
      if (histWeight > 0) {
        // How far past scores ran from what the roster that scored them projected. On the real
        // roster the two lines agree; with a trade applied only the second is right.
        const earned = earnedLineupScore(row.rosterId);
        row.lineupScore = earned === null
          ? row.lineupScore * (1 - histWeight) + weightedMean * histWeight
          : row.lineupScore + (weightedMean - earned) * histWeight;
      }

      const formulaStdDev = row.weeklyStdDev;
      // Model mode keeps the starters' simulated spread (MODEL_KEEPS_SPREAD, from the team-week backtest).
      const keepSpread = !!model && MODEL_KEEPS_SPREAD;
      if (!keepSpread && scores.length >= 6) {
        row.weeklyStdDev = historicalStdDev;
      } else if (!keepSpread && scores.length >= 3) {
        const blend = (scores.length - 2) / 4;
        row.weeklyStdDev = formulaStdDev * (1 - blend) + historicalStdDev * blend;
      }

      row.powerScore = Math.round((row.lineupScore + row.benchDepth * 0.35) * 10) / 10;
    });
  }

  let scoreFloor = 40;
  if (currentWeek > 0) {
    const allActual = [...teamActualScores.values()].flat().sort((a, b) => a - b);
    if (allActual.length >= 10) {
      scoreFloor = Math.max(30, Math.round(allActual[Math.floor(allActual.length * 0.10)]));
    }
  }

  const rosterBaseScore = new Map<number, number>();
  rows.forEach((row) => {
    const pool = rosterPoolMap.get(row.rosterId) || [];
    const { score } = pickBestStarters(pool, new Set());
    rosterBaseScore.set(row.rosterId, score > 0 ? score : 1);
  });

  /** Share of a team's full lineup it can field in `week` from who is projected to play, before
   *  any injury roll (weekly mode only, else 1). Drives the schedule preview's projections. */
  const expectedWeekRatio = (rosterId: number, week: number): number => {
    const pool = rosterPoolMap.get(rosterId) || [];
    if (!weeklyMode || pool.length === 0) return 1;
    const out = new Set(pool.filter((p) => isOutForWeek(p, week)).map((p) => p.id));
    const baseRaw = rosterBaseScore.get(rosterId) || 1;
    return Math.max(0.35, Math.min(1.0, pickBestStarters(pool, out).score / baseRaw));
  };

  // Who sits a playoff round, and the share of its full lineup the team fields without them (see
  // playoffWeeks above). Known before any dice roll, so read once per team and round.
  const playoffSittersByRound = new Map<number, Map<number, { ids: Set<string>; ratio: number }>>();
  const playoffSitters = (rosterId: number, round: number): { ids: Set<string>; ratio: number } | null => {
    const week = playoffWeekOf(round);
    if (week == null) return null;
    let byRoster = playoffSittersByRound.get(round);
    if (!byRoster) { byRoster = new Map(); playoffSittersByRound.set(round, byRoster); }
    let sitters = byRoster.get(rosterId);
    if (!sitters) {
      const pool = rosterPoolMap.get(rosterId) || [];
      const ids = new Set(pool.filter((p) => !projectedToPlay(p.id, week)).map((p) => p.id));
      const baseRaw = rosterBaseScore.get(rosterId) || 1;
      const ratio = ids.size > 0 ? Math.max(0.35, Math.min(1.0, pickBestStarters(pool, ids).score / baseRaw)) : 1;
      sitters = { ids, ratio };
      byRoster.set(rosterId, sitters);
    }
    return sitters;
  };
  /** A team's strength in bracket round `round`: its lineup's, less whoever sits that week. */
  const playoffLineupScore = (row: SimulationTeamRow, round: number): number =>
    row.lineupScore * (round >= 0 ? playoffSitters(row.rosterId, round)?.ratio ?? 1 : 1);

  // This week's games already played (2026-10-30). Once a player's NFL game kicks off his points
  // are real: a started starter keeps what he's scored (plus, mid-game, the rest of his projection
  // for the share of the game left), and only the slots still open — starters who haven't played,
  // or on bye — are simulated, filled from players who haven't played yet, the way a manager sets
  // the rest of his lineup. Needs this week's Sleeper matchups and an NFL scoreboard for this week;
  // without either (or before any rostered player has played) the week is simulated whole.
  interface PartialWeek {
    /** Points this team's started starters have scored. */
    lockedPoints: number;
    /** Those starters' projected points still to come in live games (raw projection scale). */
    liveRemainingRaw: number;
    /** Lineup slots with no started starter in them. */
    openSlots: string[];
    /** The started starters (their slots aren't open). */
    lockedStarterIds: string[];
    /** Every rostered player whose game has started: points so far, raw projection still to come, and (model mode)
     *  what's still to come in each simulated game (lineupSim remainingDraws: his own spread, narrowing with the
     *  game left). */
    started: Map<string, { position: string; points: number; remainingRaw: number; remainingDraws?: Float32Array }>;
  }
  const fractionOfGameLeft = (team: string | null | undefined): number => {
    const game = team ? currentWeekGames?.[team] : undefined;
    // Not on the board: a bye, or a scoreboard that didn't load — nothing played either way.
    return game ? (gameFractionRemaining(game) ?? 0.5) : 1;
  };
  const partialWeekByRoster = new Map<number, PartialWeek>();
  if (currentWeek > 0 && currentWeekGames) {
    (weeklyHistory.find((week) => week.week === currentWeek)?.matchups || []).forEach((entry) => {
      const started = new Map<string, { position: string; points: number; remainingRaw: number; remainingDraws?: Float32Array }>();
      (entry.players || []).forEach((id) => {
        const p = players[id] as SleeperPlayer | undefined;
        if (!p || !["QB", "RB", "WR", "TE"].includes(p.position)) return;
        const left = fractionOfGameLeft(p.team);
        if (left >= 1) return;
        const remainingRaw = currentWeekScore(id) * left;
        const set = modelThisWeek && !onConsensus(id) ? model!.current(id) : null;
        started.set(id, {
          position: p.position, points: Number(entry.players_points?.[id] || 0), remainingRaw,
          ...(set ? { remainingDraws: remainingDraws(set, remainingRaw, left, set.pts.length) } : {}),
        });
      });
      if (started.size === 0) return;
      let lockedPoints = 0;
      let liveRemainingRaw = 0;
      const openSlots: string[] = [];
      const lockedStarterIds: string[] = [];
      // Sleeper lists starters in roster_positions order, so starters[i] fills lineupSlots[i].
      lineupSlots.forEach((slot: string, idx: number) => {
        const starter = entry.starters?.[idx];
        const done = starter ? started.get(starter) : undefined;
        if (starter && done) {
          lockedPoints += done.points;
          liveRemainingRaw += done.remainingRaw;
          lockedStarterIds.push(starter);
        } else {
          openSlots.push(slot);
        }
      });
      partialWeekByRoster.set(Number(entry.roster_id), { lockedPoints, liveRemainingRaw, openSlots, lockedStarterIds, started });
    });
  }

  /** This week's expected final score and remaining variance for a team that has already played
   *  some of it (no injury roll) — the schedule preview's "This Week". Null when nothing's played. */
  const partialWeekOutlook = (rosterId: number, row: SimulationTeamRow): { mean: number; variance: number } | null => {
    const partial = partialWeekByRoster.get(rosterId);
    if (!partial) return null;
    const pool = poolForWeek(rosterId, currentWeek);
    const out = new Set(pool.filter((p) => partial.started.has(p.id) || isOutForWeek(p, currentWeek)).map((p) => p.id));
    const restRaw = partial.liveRemainingRaw + pickBestStarters(pool, out, partial.openSlots).score;
    const baseRaw = rosterBaseScore.get(rosterId) || 1;
    const sd = row.weeklyStdDev * spreadScale;
    return {
      mean: partial.lockedPoints + row.lineupScore * (restRaw / baseRaw),
      variance: sd * sd * Math.min(1, restRaw / baseRaw),
    };
  };

  /** One team's simulated week: its points, its max PF before the bench-gap term, and the share of
   *  the week that gap applies to (all of it, unless part of the week is already played). */
  type WeekScore = { points: number; maxPf: number; gapShare: number };

  // Impact mode's dice (TradeImpactMeasure). Normal runs get the shared stream back unchanged, in
  // the same draw order, so their results don't move.
  let impactTrialSeed = 0;
  const playerSeedCache = new Map<string, number>();
  const playerSeed = (id: string): number => {
    let seed = playerSeedCache.get(id);
    if (seed === undefined) {
      seed = 0;
      for (let i = 0; i < id.length; i++) seed = (Math.imul(seed, 31) + id.charCodeAt(i)) | 0;
      playerSeedCache.set(id, seed);
    }
    return seed;
  };
  const teamDice = (rosterId: number, simWeek: number, rng: () => number): (() => number) =>
    impact && simWeek > 0 ? createSeededRandom(mixSeed(impactTrialSeed, simWeek, rosterId)) : rng;
  const injuryRoll = (playerId: string, simWeek: number, rng: () => number): number =>
    impact ? createSeededRandom(mixSeed(impactTrialSeed, simWeek, playerSeed(playerId), 1))() : rng();

  /**
   * `drawIndex` (model mode): which simulated NFL week this is, the same for every team in the fantasy week, so
   * players in one NFL game (or one offense) move together across fantasy teams too. Negative (playoffs): drawn here.
   * `playoffRound`: the bracket round a playoff game (simWeek 0) is played in, for who sits it; it draws no dice.
   */
  const playMatch = (aRosterId: number, bRosterId: number, simWeek: number, rng: () => number, drawIndex = -1, playoffRound = -1) => {
    const aRow = rowByRosterId.get(aRosterId);
    const bRow = rowByRosterId.get(bRosterId);
    if (!aRow || !bRow) {
      return { winner: aRosterId, loser: bRosterId, aPoints: 0, bPoints: 0, aMaxPf: 0, bMaxPf: 0, aGapShare: 1, bGapShare: 1 };
    }
    const s = model ? (drawIndex >= 0 ? drawIndex : Math.floor(rng() * 2 ** 31)) : 0;

    // Model mode (stage 13): the starters' points in simulated NFL week `s`. This week: who plays is in the simulated
    // games (a player sits in the ones he doesn't play, and the lineup fills around him, as the injury roll does);
    // later weeks and the playoffs: Sleeper's weekly projections and the injury roll decide who plays, the later
    // draws what they score. Scaled to the team's blended strength (row.lineupScore ÷ its raw lineup), as the
    // consensus's normal is; a player the model has no line for adds his strength.
    const computeModelScore = (rosterId: number, row: SimulationTeamRow, partial: PartialWeek | undefined): WeekScore => {
      const thisWeek = modelThisWeek && simWeek === currentWeek;
      const pool = poolForWeek(rosterId, simWeek);
      const drawOf = (p: PoolPlayer): number => {
        if (onConsensus(p.id)) return p.score;
        if (thisWeek) {
          const set = model!.current(p.id);
          return set ? set.pts[s % set.pts.length] : 0;
        }
        // Later weeks: his simulated points scaled to that week's rest-of-season line (stage 14: the real opponent,
        // teammates' likely absences); with no weekly line to simulate from, that week's line itself.
        const d = model!.later(p.id);
        if (!d) return (simWeek > 0 ? model!.weekLine(p.id, simWeek) : null) ?? p.score;
        return d[s % d.length] * (simWeek > 0 ? model!.weekScale(p.id, simWeek) : 1);
      };
      const unavail = new Set<string>();
      pool.forEach((p) => {
        if (partial?.started.has(p.id)) {
          unavail.add(p.id);
        } else if (thisWeek && !onConsensus(p.id)) {
          const set = model!.current(p.id);
          if (!set || !set.played[s % set.played.length]) unavail.add(p.id);
        } else if (simWeek > 0 && (isOutForWeek(p, simWeek) || injuryRoll(p.id, simWeek, rng) < getPlayerInjuryRate(p.id, p.position, simWeek))) {
          unavail.add(p.id);
        }
      });
      // A playoff round: whoever Sleeper doesn't project that week sits, and the lineup fills around him.
      if (playoffRound >= 0) playoffSitters(rosterId, playoffRound)?.ids.forEach((id) => unavail.add(id));
      const baseRaw = rosterBaseScore.get(rosterId) || 1;
      const calibration = row.lineupScore / baseRaw;
      const picked = pickBestStarters(pool, unavail, partial?.openSlots ?? lineupSlots);
      let openRaw = 0;
      pool.forEach((p) => { if (picked.used.has(p.id)) openRaw += drawOf(p); });
      let liveRaw = 0;
      for (const id of partial?.lockedStarterIds ?? []) {
        const st = partial!.started.get(id);
        if (st) liveRaw += st.remainingDraws ? st.remainingDraws[s % st.remainingDraws.length] : st.remainingRaw;
      }
      // MODEL_SPREAD_SCALE widens or narrows around the week's expected rest (1: as simulated).
      const expectedRaw = (partial?.liveRemainingRaw ?? 0) + picked.score;
      const restRaw = expectedRaw + (liveRaw + openRaw - expectedRaw) * MODEL_SPREAD_SCALE;
      const rest = Math.max(0, restRaw * calibration);
      const points = (partial?.lockedPoints ?? 0) + rest;
      if (!partial) return { points, maxPf: points, gapShare: 1 };
      // Max PF: the best lineup in hindsight, real points for those who've played and this simulated week's for the rest.
      const weekPlayers: PoolPlayer[] = [
        ...[...partial.started].map(([id, st]) => ({
          id, position: st.position, nflTeam: null,
          score: st.points + (st.remainingDraws ? st.remainingDraws[s % st.remainingDraws.length] : st.remainingRaw) * calibration,
        })),
        ...pool.filter((p) => !unavail.has(p.id)).map((p) => ({ ...p, score: drawOf(p) * calibration })),
      ];
      const maxPf = Math.max(points, pickBestStarters(weekPlayers, new Set()).score);
      return { points, maxPf, gapShare: Math.min(1, expectedRaw / baseRaw) };
    };

    const computePartialScore = (rosterId: number, row: SimulationTeamRow, partial: PartialWeek, pool: PoolPlayer[]): WeekScore => {
      const unavail = new Set<string>();
      pool.forEach((p) => {
        if (partial.started.has(p.id) || isOutForWeek(p, simWeek)) {
          unavail.add(p.id);
        } else if (injuryRoll(p.id, simWeek, rng) < getPlayerInjuryRate(p.id, p.position, simWeek)) {
          unavail.add(p.id);
        }
      });
      const baseRaw = rosterBaseScore.get(rosterId) || 1;
      // Raw projections → this team's calibrated weekly points (lineupScore is blended toward its
      // actual results; baseRaw is its full lineup's raw projection).
      const calibration = row.lineupScore / baseRaw;
      const restRaw = partial.liveRemainingRaw + pickBestStarters(pool, unavail, partial.openSlots).score;
      const restShare = Math.min(1, restRaw / baseRaw);
      const expectedRest = restRaw * calibration;
      const rest = Math.max(0, expectedRest + randomNormal(teamDice(rosterId, simWeek, rng)) * row.weeklyStdDev * 0.82 * Math.sqrt(restShare));
      const points = partial.lockedPoints + rest;
      // Max PF: the best lineup in hindsight from every rostered player's week — real points for
      // those who've played, and for those who haven't their projection moved by the same draw
      // as the team's simulated rest.
      const restScale = expectedRest > 0 ? rest / expectedRest : 0;
      const weekPlayers: PoolPlayer[] = [
        ...[...partial.started].map(([id, s]) => ({
          id, position: s.position, nflTeam: null, score: s.points + s.remainingRaw * calibration * restScale,
        })),
        ...pool.filter((p) => !unavail.has(p.id)).map((p) => ({ ...p, score: p.score * calibration * restScale })),
      ];
      const maxPf = Math.max(points, pickBestStarters(weekPlayers, new Set()).score);
      return { points, maxPf, gapShare: restShare };
    };

    const computeWholeWeekScore = (rosterId: number, row: SimulationTeamRow, pool: PoolPlayer[]): number => {
      if (simWeek > 0 && pool.length > 0) {
        const unavail = new Set<string>();
        // NOTE: rng() is only drawn for players who can play this week — a player
        // on bye (or, in weekly mode, not projected to play) consumes zero random
        // draws. Harmless since that is deterministic per player/week (same for a
        // given roster+simSalt every time), but it means the shape of the RNG
        // stream depends on roster composition and pool ordering. Do NOT reorder
        // `pool` or change the skip logic without expecting every subsequent
        // random draw in this sim to shift — that would silently change results
        // for otherwise-unrelated simSalt values, including already-committed sim rows.
        pool.forEach((p) => {
          if (isOutForWeek(p, simWeek)) {
            unavail.add(p.id);
          } else if (injuryRoll(p.id, simWeek, rng) < getPlayerInjuryRate(p.id, p.position, simWeek)) {
            unavail.add(p.id);
          }
        });
        const weekRaw = pickBestStarters(pool, unavail).score;
        const baseRaw = rosterBaseScore.get(rosterId) || weekRaw;
        const weeklyRaw = weekRaw / (projectionIsSeason ? regularSeasonWeeks : 1);
        const baseWeekly = baseRaw / (projectionIsSeason ? regularSeasonWeeks : 1);
        const ratio = baseWeekly > 0 ? Math.max(0.35, Math.min(1.0, weeklyRaw / baseWeekly)) : 1.0;
        return Math.max(scoreFloor, row.lineupScore * ratio + randomNormal(teamDice(rosterId, simWeek, rng)) * row.weeklyStdDev * 0.82);
      }
      return Math.max(scoreFloor, playoffLineupScore(row, playoffRound) + randomNormal(rng) * row.weeklyStdDev);
    };

    const computeScore = (rosterId: number, row: SimulationTeamRow): WeekScore => {
      const pool = rosterPoolMap.get(rosterId) || [];
      const partial = simWeek > 0 && simWeek === currentWeek ? partialWeekByRoster.get(rosterId) : undefined;
      if (model) return computeModelScore(rosterId, row, partial);
      if (partial) return computePartialScore(rosterId, row, partial, pool);
      const points = computeWholeWeekScore(rosterId, row, pool);
      return { points, maxPf: points, gapShare: 1 };
    };

    const a = computeScore(aRosterId, aRow);
    const b = computeScore(bRosterId, bRow);
    const scores = {
      aPoints: a.points, bPoints: b.points,
      aMaxPf: a.maxPf, bMaxPf: b.maxPf,
      aGapShare: a.gapShare, bGapShare: b.gapShare,
    };
    if (a.points === b.points) {
      return rng() < 0.5
        ? { winner: aRosterId, loser: bRosterId, ...scores }
        : { winner: bRosterId, loser: aRosterId, ...scores };
    }
    return a.points > b.points
      ? { winner: aRosterId, loser: bRosterId, ...scores }
      : { winner: bRosterId, loser: aRosterId, ...scores };
  };

  const seededIndex = (seededIds: number[], rosterId: number) => seededIds.indexOf(rosterId);
  // Sleeper's playoff_seed_type, read off real 2025 brackets. With 1 the bracket is re-seeded after
  // every round, so the best seed left plays the worst. With 0 it's fixed: neighbors below play, and
  // their winners meet in that order, so the 1 seed gets the 4/5 winner however 3 v 6 goes.
  const fixedBracket = selectedLeague?.settings?.playoff_seed_type === 0;
  // Each seed's place in a full bracket: 1 v 8, 4 v 5, 2 v 7, 3 v 6. A seed past the last playoff
  // team is a bye.
  const bracketSlotBySeed: number[] = [];
  {
    let order = [0];
    while (order.length < playoffTeams + byeTeams) {
      const lastSeed = order.length * 2 - 1;
      order = order.flatMap((seed) => [seed, lastSeed - seed]);
    }
    order.forEach((seed, slot) => { bracketSlotBySeed[seed] = slot; });
  }
  /** One round's games among the teams still alive, in the order they're played. */
  const pairRound = (alive: number[], seededIds: number[]): Array<[number, number]> => {
    const teams = [...alive].sort((a, b) => fixedBracket
      ? bracketSlotBySeed[seededIndex(seededIds, a)] - bracketSlotBySeed[seededIndex(seededIds, b)]
      : seededIndex(seededIds, a) - seededIndex(seededIds, b));
    const pairs: Array<[number, number]> = [];
    while (teams.length >= 2) pairs.push([teams.shift()!, fixedBracket ? teams.shift()! : teams.pop()!]);
    return pairs;
  };
  // Plays the bracket and returns every playoff team's final place, champion first. Teams knocked
  // out in the same round are separated by a placement game when there are exactly two of them
  // (Sleeper's 3rd- and 5th-place games), otherwise by seed. Placement games are played after the
  // final, so the champion comes from the same RNG draws as before they existed.
  const simulatePlayoffs = (seededIds: number[], rng: () => number): number[] => {
    if (seededIds.length <= 1) return [...seededIds];
    const bySeed = (ids: number[]) => [...ids].sort((a, b) => seededIndex(seededIds, a) - seededIndex(seededIds, b));
    const eliminatedByRound: number[][] = [];

    let roundTeams = [...seededIds];
    if (byeTeams > 0 && roundTeams.length > byeTeams) {
      const byes = roundTeams.slice(0, byeTeams);
      const winners = pairRound(roundTeams.slice(byeTeams), seededIds)
        .map(([high, low]) => playMatch(high, low, 0, rng, -1, eliminatedByRound.length).winner);
      eliminatedByRound.push(roundTeams.slice(byeTeams).filter((id) => !winners.includes(id)));
      roundTeams = bySeed([...byes, ...winners]);
    }

    while (roundTeams.length > 1) {
      // eliminatedByRound has one entry per round played, so its length is this round's number.
      const winners = pairRound(roundTeams, seededIds)
        .map(([high, low]) => playMatch(high, low, 0, rng, -1, eliminatedByRound.length).winner);
      eliminatedByRound.push(roundTeams.filter((id) => !winners.includes(id)));
      roundTeams = bySeed(winners);
    }

    const places = [...roundTeams];
    const lastRound = eliminatedByRound.length - 1;
    for (let round = lastRound; round >= 0; round--) {
      const out = bySeed(eliminatedByRound[round]);
      if (out.length === 2) {
        // A round's two losers play for their place the week after (3rd place in the final's week).
        const placement = playMatch(out[0], out[1], 0, rng, -1, Math.min(round + 1, lastRound));
        places.push(placement.winner, placement.loser);
      } else {
        places.push(...out);
      }
    }
    return places;
  };

  // Impact mode's title odds: each team's exact chance of winning the bracket from a seeding. A
  // playoff game is two normal draws around lineupScore, less whoever sits that round (playMatch at
  // week 0, no injury rolls), so the chance of winning one has a closed form, and the same pairings
  // as simulatePlayoffs give the rest. The score floor is left out: it only matters when both teams
  // are in their low tail.
  const playoffWinChance = (a: number, b: number, round: number): number => {
    const aRow = rowByRosterId.get(a);
    const bRow = rowByRosterId.get(b);
    if (!aRow || !bRow) return 0.5;
    const spread = Math.sqrt(aRow.weeklyStdDev ** 2 + bRow.weeklyStdDev ** 2);
    return spread > 0 ? normalCdf((playoffLineupScore(aRow, round) - playoffLineupScore(bRow, round)) / spread) : 0.5;
  };
  const titleOddsBySeeding = new Map<string, Map<number, number>>();
  const titleOddsFromSeeding = (seededIds: number[]): Map<number, number> => {
    const key = seededIds.join(",");
    const known = titleOddsBySeeding.get(key);
    if (known) return known;
    const odds = new Map<number, number>();
    const everyResult = (
      pairs: Array<[number, number]>,
      chance: number,
      round: number,
      then: (winners: number[], chance: number) => void,
      winners: number[] = [],
    ): void => {
      if (winners.length === pairs.length) { then(winners, chance); return; }
      const [high, low] = pairs[winners.length];
      const highWins = playoffWinChance(high, low, round);
      everyResult(pairs, chance * highWins, round, then, [...winners, high]);
      everyResult(pairs, chance * (1 - highWins), round, then, [...winners, low]);
    };
    const playRound = (roundTeams: number[], chance: number, round: number): void => {
      if (roundTeams.length <= 1) {
        if (roundTeams.length === 1) odds.set(roundTeams[0], (odds.get(roundTeams[0]) || 0) + chance);
        return;
      }
      everyResult(pairRound(roundTeams, seededIds), chance, round, (winners, next) => playRound(winners, next, round + 1));
    };
    if (byeTeams > 0 && seededIds.length > byeTeams) {
      const byes = seededIds.slice(0, byeTeams);
      everyResult(pairRound(seededIds.slice(byeTeams), seededIds), 1, 0, (winners, next) => playRound([...byes, ...winners], next, 1));
    } else {
      playRound(seededIds, 1, 0);
    }
    titleOddsBySeeding.set(key, odds);
    return odds;
  };

  rows.forEach((row) => {
    const others = rows.filter((other) => other.rosterId !== row.rosterId);
    row.avgWinProb = others.length
      ? average(others.map((other) => logisticWinProb(row.powerScore, other.powerScore, 14) * 100)) / 100
      : 0.5;
    row.currentWeekWinProb = row.avgWinProb;
    row.currentOpponent = undefined;
    row.allPlayWins = 0;
    row.allPlayLosses = 0;
    row.upcomingSchedule = [];
  });

  if (currentWeek > 0) {
    weeklyHistory
      .filter((week) => week.week < currentWeek && week.week <= regularSeasonWeeks)
      .forEach((week) => {
        const scored = (week.matchups || []).filter((matchup) => matchup?.roster_id);
        scored.forEach((entry) => {
          const row = rowByRosterId.get(Number(entry.roster_id));
          if (!row) return;
          const wins = scored.filter((other) => Number(other.roster_id) !== Number(entry.roster_id) && Number(entry.points || 0) > Number(other.points || 0)).length;
          const losses = scored.filter((other) => Number(other.roster_id) !== Number(entry.roster_id) && Number(entry.points || 0) < Number(other.points || 0)).length;
          row.allPlayWins += wins;
          row.allPlayLosses = (row.allPlayLosses ?? 0) + losses;
        });
      });
  }

  /** Writes one previewed game onto its two teams' rows (their schedule, and this week's opponent and odds). */
  const pushPreview = (
    week: number, source: string, aRow: SimulationTeamRow, bRow: SimulationTeamRow,
    aExpected: number, bExpected: number, aProb: number,
  ): SimulationWeekMatchup => {
    const bProb = 1 - aProb;
    const matchup = {
      week,
      source,
      aRosterId: aRow.rosterId,
      aName: aRow.ownerName,
      aWinProb: aProb,
      aProjected: Math.round(aExpected * 10) / 10,
      bRosterId: bRow.rosterId,
      bName: bRow.ownerName,
      bWinProb: bProb,
      bProjected: Math.round(bExpected * 10) / 10,
    };
    aRow.upcomingSchedule.push({
      week,
      opponentRosterId: bRow.rosterId,
      opponentName: bRow.ownerName,
      winProb: aProb,
      projectedPoints: matchup.aProjected,
      source,
    });
    bRow.upcomingSchedule.push({
      week,
      opponentRosterId: aRow.rosterId,
      opponentName: aRow.ownerName,
      winProb: bProb,
      projectedPoints: matchup.bProjected,
      source,
    });
    if (week === currentWeek) {
      aRow.currentWeekWinProb = aProb;
      bRow.currentWeekWinProb = bProb;
      aRow.currentOpponent = bRow.ownerName;
      bRow.currentOpponent = aRow.ownerName;
    }
    return matchup;
  };

  let displayWeeks: SimulationDisplayWeek[] = scheduleByWeek
    .filter((week) => week.week >= (currentWeek || 1))
    .slice(0, 4)
    .map((week) => {
      const matchups = week.pairs.map(([aRosterId, bRosterId]) => {
        const aRow = rowByRosterId.get(aRosterId);
        const bRow = rowByRosterId.get(bRosterId);
        if (!aRow || !bRow) return null;
        const aRatio = expectedWeekRatio(aRosterId, week.week);
        const bRatio = expectedWeekRatio(bRosterId, week.week);
        let aExpected = aRow.lineupScore * aRatio;
        let bExpected = bRow.lineupScore * bRatio;
        // Model mode: the chance one simulated week beats the other (each team's simulated spread).
        const modelSpread = model ? Math.hypot(aRow.weeklyStdDev * aRatio, bRow.weeklyStdDev * bRatio) : 0;
        let aProb = modelSpread > 0
          ? normalCdf((aExpected - bExpected) / modelSpread)
          : logisticWinProb(aRow.powerScore * aRatio, bRow.powerScore * bRatio, 14);
        // Part of this week already played: real points so far plus the expected rest, and the odds
        // from how much is still left to play on each side.
        const aOutlook = week.week === currentWeek ? partialWeekOutlook(aRosterId, aRow) : null;
        const bOutlook = week.week === currentWeek ? partialWeekOutlook(bRosterId, bRow) : null;
        if (aOutlook || bOutlook) {
          const wholeWeekVariance = (row: SimulationTeamRow) => (row.weeklyStdDev * spreadScale) ** 2;
          aExpected = aOutlook?.mean ?? aExpected;
          bExpected = bOutlook?.mean ?? bExpected;
          const spread = Math.sqrt((aOutlook?.variance ?? wholeWeekVariance(aRow)) + (bOutlook?.variance ?? wholeWeekVariance(bRow)));
          aProb = spread > 0
            ? normalCdf((aExpected - bExpected) / spread)
            : aExpected > bExpected ? 1 : aExpected < bExpected ? 0 : 0.5;
        }
        return pushPreview(week.week, week.source, aRow, bRow, aExpected, bExpected, aProb);
      }).filter((m): m is NonNullable<typeof m> => m !== null);
      return { week: week.week, source: week.source, matchups };
    });

  const simulationStats = Object.fromEntries(
    rows.map((row) => [row.rosterId, {
      winsSum: 0,
      finishCounts: Array.from({ length: rosters.length + 1 }, () => 0),
      slotCounts: Array.from({ length: rosters.length + 1 }, () => 0),
      maxPfSum: 0,
      playoffCount: 0,
      byeCount: 0,
      titleCount: 0,
    }])
  ) as Record<number, { winsSum: number; finishCounts: number[]; slotCounts: number[]; maxPfSum: number; playoffCount: number; byeCount: number; titleCount: number }>;

  // Sleeper's "play against the league median score" setting — each week,
  // on top of the normal head-to-head result, every roster also earns a win
  // or loss based on whether they scored above or below that week's median
  // across the whole league. Already-played weeks don't need this here:
  // `actualWins` above is seeded from Sleeper's own `standings.wins`, which
  // already has real median results baked in — this only covers weeks the
  // sim itself is projecting.
  const hasMedianMatch = Number(selectedLeague?.settings?.league_average_match || 0) === 1;

  // Rookie draft order (every league the user is in, 2026-10-27): playoff teams pick last by
  // playoff result (champion last, runner-up next, …), and every team outside the playoffs picks
  // by reverse max PF, so the lowest max PF among them gets the 1.01. Max PF starts from Sleeper's to-date figure (never
  // below PF); each simulated week adds the team's simulated score plus its average weekly gap
  // between max PF and PF so far (bench points it left on the table). Draws no random numbers.
  // A week already partly played adds its best lineup in hindsight instead (real points for those
  // who've played) plus the gap for only the share of the week still to play.
  const maxPfGainPerWeek = new Map<number, number>(rows.map((row) => [
    row.rosterId,
    weeksPlayed > 0 ? Math.max(0, (row.maxPf - row.pointsFor) / weeksPlayed) : 0,
  ]));

  const leagueSeed = String(leagueId).split("").reduce((acc, char, idx) => acc + char.charCodeAt(0) * (idx + 1), 0) + simSalt;
  const simStartWeek = currentWeek > 0 ? currentWeek : 1;

  // ── Bracket mode (see "The fantasy playoffs" above) ──
  const bracketTeams = new Set(bracket?.teams ?? []);
  const bracketByes = new Set(bracket?.byes ?? []);
  /** Teams in the playoffs each simulated season: the bracket's once it is read, else the league's setting. */
  const playoffSpots = bracket ? bracket.teams.length : playoffTeams;
  /** What a team is expected to score in a bracket game played as `week`, and the spread around it: the points
   *  already in plus the rest when part of this week is played, else its lineup less whoever sits that week, with
   *  a whole week's spread (BRACKET_SPREAD_SCALE). */
  const bracketSide = (rosterId: number, row: SimulationTeamRow, week: number): { mean: number; variance: number } => {
    const outlook = week === currentWeek ? partialWeekOutlook(rosterId, row) : null;
    if (outlook) return outlook;
    const sd = row.weeklyStdDev * (model ? 1 : BRACKET_SPREAD_SCALE);
    return { mean: row.lineupScore * expectedWeekRatio(rosterId, week), variance: sd * sd };
  };
  /** The chance `a` wins a bracket game still to play, in closed form (no injury roll). */
  const bracketWinChance = (game: BracketGame, a: number, b: number): number => {
    const aRow = rowByRosterId.get(a);
    const bRow = rowByRosterId.get(b);
    if (!aRow || !bRow) return 0.5;
    const week = bracketGameWeek(game.round);
    if (week == null) return playoffWinChance(a, b, -1);
    const aSide = bracketSide(a, aRow, week);
    const bSide = bracketSide(b, bRow, week);
    const spread = Math.sqrt(aSide.variance + bSide.variance);
    return spread > 0
      ? normalCdf((aSide.mean - bSide.mean) / spread)
      : aSide.mean > bSide.mean ? 1 : aSide.mean < bSide.mean ? 0 : 0.5;
  };
  /** How often each game's first team won across the brackets played out (the preview's odds for a game whose two
   *  teams are already known: the same seasons the title odds come from). */
  const bracketTally = new Map<number, { games: number; aWins: number }>();
  /** Plays the games left of the bracket once: the champion, and every playoff team's final place. */
  const playBracketOut = (rng: () => number, sim: number): { champion: number | null; places: number[] } => {
    let result: { champion: number | null; places: number[] } = { champion: null, places: [] };
    if (!bracket) return result;
    const final = bracketFinal(bracket);
    walkBracket(bracket, (game, a, b) => {
      const week = bracketGameWeek(game.round);
      // A round's week, played like a regular-season week (model mode: one simulated NFL week for all its games).
      const winner = week == null
        ? playMatch(a, b, 0, rng).winner
        : playMatch(a, b, week, rng, model ? mixSeed(leagueSeed, sim, week) : -1).winner;
      let tally = bracketTally.get(game.id);
      if (!tally) { tally = { games: 0, aWins: 0 }; bracketTally.set(game.id, tally); }
      tally.games += 1;
      if (winner === a) tally.aWins += 1;
      return [[winner, 1]];
    }, (walk: BracketWalk) => {
      result = { champion: walk.winner.get(final.id) ?? null, places: walkPlaces(bracket, walk) };
    });
    return result;
  };
  /** A trade measurement's title odds: each team's exact chance from where the bracket stands. */
  const bracketExactTitle = bracket && impact ? bracketTitleOdds(bracket, bracketWinChance) : null;

  for (let sim = 0; sim < simCount; sim++) {
    const rng = createSeededRandom(leagueSeed + sim * 7919 + regularSeasonWeeks * 17);
    impactTrialSeed = mixSeed(leagueSeed, sim);
    const winMap = new Map<number, number>(rows.map((row) => [row.rosterId, row.actualWins]));
    const pointMap = new Map<number, number>(rows.map((row) => [row.rosterId, row.pointsFor]));
    const maxPfMap = new Map<number, number>(rows.map((row) => [row.rosterId, Math.max(row.maxPf, row.pointsFor)]));

    scheduleByWeek
      .filter((week) => week.week >= simStartWeek)
      .forEach((week) => {
        const weekPoints = new Map<number, number>();
        // Model mode: one simulated NFL week for the whole fantasy week (a season's own, the same in a trade
        // measurement's two runs).
        const drawIndex = model ? mixSeed(leagueSeed, sim, week.week) : -1;
        week.pairs.forEach(([aRosterId, bRosterId]) => {
          const result = playMatch(aRosterId, bRosterId, week.week, rng, drawIndex);
          pointMap.set(aRosterId, (pointMap.get(aRosterId) || 0) + result.aPoints);
          pointMap.set(bRosterId, (pointMap.get(bRosterId) || 0) + result.bPoints);
          maxPfMap.set(aRosterId, (maxPfMap.get(aRosterId) || 0) + result.aMaxPf + (maxPfGainPerWeek.get(aRosterId) || 0) * result.aGapShare);
          maxPfMap.set(bRosterId, (maxPfMap.get(bRosterId) || 0) + result.bMaxPf + (maxPfGainPerWeek.get(bRosterId) || 0) * result.bGapShare);
          winMap.set(result.winner, (winMap.get(result.winner) || 0) + 1);
          weekPoints.set(aRosterId, result.aPoints);
          weekPoints.set(bRosterId, result.bPoints);
        });

        if (hasMedianMatch && weekPoints.size > 0) {
          const sortedScores = [...weekPoints.values()].sort((a, b) => a - b);
          const mid = Math.floor(sortedScores.length / 2);
          const median = sortedScores.length % 2 === 0
            ? (sortedScores[mid - 1] + sortedScores[mid]) / 2
            : sortedScores[mid];
          weekPoints.forEach((points, rosterId) => {
            if (points > median) winMap.set(rosterId, (winMap.get(rosterId) || 0) + 1);
          });
        }
      });

    const simStandings = rows
      .map((row) => ({
        rosterId: row.rosterId,
        wins: winMap.get(row.rosterId) || 0,
        points: pointMap.get(row.rosterId) || 0,
        powerScore: row.powerScore,
        maxPf: maxPfMap.get(row.rosterId) || 0,
      }))
      .sort((a, b) => {
        if (b.wins !== a.wins) return b.wins - a.wins;
        if (b.points !== a.points) return b.points - a.points;
        if (b.powerScore !== a.powerScore) return b.powerScore - a.powerScore;
        return b.maxPf - a.maxPf;
      });

    // Bracket mode: the playoff teams are the bracket's, in its seed order, whatever a tiebreak here would say.
    const standingIds = simStandings.map((entry) => entry.rosterId);
    const seededIds = bracket ? [...bracket.teams, ...standingIds.filter((id) => !bracketTeams.has(id))] : standingIds;
    seededIds.forEach((rosterId, index) => {
      const stats = simulationStats[rosterId];
      stats.winsSum += winMap.get(rosterId) || 0;
      stats.maxPfSum += maxPfMap.get(rosterId) || 0;
      stats.finishCounts[index + 1] += 1;
    });
    seededIds.slice(playoffSpots)
      .sort((a, b) => (maxPfMap.get(a) || 0) - (maxPfMap.get(b) || 0))
      .forEach((rosterId, index) => { simulationStats[rosterId].slotCounts[index + 1] += 1; });
    seededIds.slice(0, playoffSpots).forEach((rosterId, index) => {
      simulationStats[rosterId].playoffCount += 1;
      if (bracket ? bracketByes.has(rosterId) : index < byeTeams) simulationStats[rosterId].byeCount += 1;
    });
    if (bracket) {
      const played = playBracketOut(rng, sim);
      if (bracketExactTitle) {
        bracketExactTitle.forEach((chance, rosterId) => { simulationStats[rosterId].titleCount += chance; });
      } else if (played.champion != null) {
        simulationStats[played.champion].titleCount += 1;
      }
      played.places.forEach((rosterId, place) => { simulationStats[rosterId].slotCounts[rosters.length - place] += 1; });
      continue;
    }
    const playoffPlaces = simulatePlayoffs(seededIds.slice(0, playoffTeams), rng);
    if (impact) {
      titleOddsFromSeeding(seededIds.slice(0, playoffTeams)).forEach((chance, rosterId) => {
        simulationStats[rosterId].titleCount += chance;
      });
    } else if (playoffPlaces.length > 0) {
      simulationStats[playoffPlaces[0]].titleCount += 1;
    }
    playoffPlaces.forEach((rosterId, place) => { simulationStats[rosterId].slotCounts[rosters.length - place] += 1; });
  }

  // Bracket mode: the preview is the bracket's games whose two teams are known, in the weeks they are played, and
  // each team reads where it stands (still in, out and in which round, champion).
  const bracketNow = bracket ? bracketStanding(bracket) : null;
  if (bracket && bracketNow) {
    const gameById = new Map(bracket.games.map((game) => [game.id, game]));
    const teamNow = (slot: BracketGame["a"]): number | null =>
      slot.kind === "team" ? slot.team
        : slot.kind === "from" ? (slot.take === "w" ? gameById.get(slot.game)?.winner : gameById.get(slot.game)?.loser) ?? null
        : null;
    const byWeek = new Map<number, SimulationWeekMatchup[]>();
    for (const game of bracket.games) {
      if (game.winner != null) continue;
      const week = bracketGameWeek(game.round);
      const a = teamNow(game.a);
      const b = teamNow(game.b);
      const aRow = a != null ? rowByRosterId.get(a) : undefined;
      const bRow = b != null ? rowByRosterId.get(b) : undefined;
      if (week == null || a == null || b == null || !aRow || !bRow) continue;
      const tally = impact ? undefined : bracketTally.get(game.id);
      const aProb = tally?.games ? tally.aWins / tally.games : bracketWinChance(game, a, b);
      const matchup = pushPreview(week, "playoffs", aRow, bRow, bracketSide(a, aRow, week).mean, bracketSide(b, bRow, week).mean, aProb);
      byWeek.set(week, [...(byWeek.get(week) ?? []), matchup]);
    }
    displayWeeks = [...byWeek].sort((x, y) => x[0] - y[0]).slice(0, 4)
      .map(([week, matchups]) => ({ week, source: "playoffs", matchups }));
    rows.forEach((row) => {
      if (!bracketTeams.has(row.rosterId)) return;
      row.playoffStatus = bracketNow.champion === row.rosterId ? "champion" : bracketNow.alive.has(row.rosterId) ? "alive" : "out";
      const outRound = bracketNow.outRound.get(row.rosterId);
      if (outRound != null) row.playoffOutRound = outRound;
    });
  }

  rows.forEach((row) => {
    const stats = simulationStats[row.rosterId];
    const finishCounts = stats.finishCounts as number[];
    const slotCounts = stats.slotCounts as number[];
    const expectedFinish = finishCounts.reduce((total, count, finish) => total + finish * count, 0) / simCount;
    const likelyFinish = finishCounts.reduce((bestIdx, count, idx, arr) => count > arr[bestIdx] ? idx : bestIdx, 1);
    const floorFinish = percentileFromCounts(finishCounts, 0.2);
    const ceilingFinish = percentileFromCounts(finishCounts, 0.8);

    row.expectedWins = Math.round((stats.winsSum / simCount) * 10) / 10;
    // Max PF so far plus the sims' average for the rest of the regular season — the same figure
    // the 1.01 race below is decided on.
    row.projectedMaxPf = Math.round((stats.maxPfSum / simCount) * 10) / 10;
    row.avgFinish = Math.round(expectedFinish * 10) / 10;
    row.projectedFinish = likelyFinish;
    row.finishRange = `${floorFinish || likelyFinish}-${ceilingFinish || likelyFinish}`;
    row.playoffOdds = Math.round((stats.playoffCount / simCount) * 1000) / 10;
    row.byeOdds = Math.round((stats.byeCount / simCount) * 1000) / 10;
    row.titleOdds = Math.round((stats.titleCount / simCount) * 1000) / 10;
    row.finishProbabilities = finishCounts.map((count) => count / simCount);
    row.slotProbabilities = slotCounts.map((count) => count / simCount);
    row.allPlayExpectedWins = weeksPlayed > 0 ? Math.round((row.allPlayWins / Math.max(rosters.length - 1, 1)) * 10) / 10 : 0;
    row.luckScore = weeksPlayed > 0 ? Math.round((row.actualWins - row.allPlayExpectedWins) * 10) / 10 : 0;
    // Lowest max PF among the non-playoff teams (see the draft-order note above the sim loop).
    row.oneOhOneOdds = Math.round(((slotCounts[1] || 0) / simCount) * 1000) / 10;
    row.upcomingSchedule = row.upcomingSchedule.slice(0, 4);
  });

  // A trade measurement also keeps what each team is expected to score a week in the two parts of what is left of
  // the season, before any injury roll (2026-12-09). Since the playoff rounds became weeks of their own these are
  // two numbers for a team with a player who plays only some of the weeks: one on bye in the last regular-season
  // week moves the bracket and not this week's game, one hurt for the rest of the year the weeks before he went
  // down in a set-back season. `lineupScore` is neither (the full lineup, everyone in the pool playing). The title
  // guide is fitted on the two (scripts/model/title-guide-measure.ts, fit-title-guide.ts). Draws no dice.
  const fielded = impact ? new Map(rows.map((row) => {
    const pool = rosterPoolMap.get(row.rosterId) || [];
    const baseRaw = rosterBaseScore.get(row.rosterId) || 1;
    /** A regular-season week as playMatch reads it before the roll: the lineup less whoever is out that week. */
    const weekMean = (week: number): number => {
      const outlook = week === currentWeek ? partialWeekOutlook(row.rosterId, row) : null;
      if (outlook) return outlook.mean;
      if (pool.length === 0) return row.lineupScore;
      const out = new Set(pool.filter((p) => isOutForWeek(p, week)).map((p) => p.id));
      return row.lineupScore * Math.max(0.35, Math.min(1.0, pickBestStarters(pool, out).score / baseRaw));
    };
    const mean = (values: number[]): number | null => (values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null);
    const regular = mean(scheduleByWeek.filter((week) => week.week >= simStartWeek).map((week) => weekMean(week.week)));
    const rounds = playoffTeams > 1 ? Math.ceil(Math.log2(playoffTeams)) : 0;
    const inBracket = bracket
      ? mean(bracketWeeksLeft.map((week) => bracketSide(row.rosterId, row, week).mean))
      : mean(Array.from({ length: rounds }, (_, round) => playoffLineupScore(row, round)));
    return [row.rosterId, { regular, bracket: inBracket ?? row.lineupScore }] as const;
  })) : null;

  const ranked = [...rows].sort((a, b) => {
    if (b.playoffOdds !== a.playoffOdds) return b.playoffOdds - a.playoffOdds;
    if (b.titleOdds !== a.titleOdds) return b.titleOdds - a.titleOdds;
    if (b.expectedWins !== a.expectedWins) return b.expectedWins - a.expectedWins;
    return b.powerScore - a.powerScore;
  });

  return {
    currentWeek,
    simulationMode,
    regularSeasonWeeks,
    playoffTeams,
    byeTeams,
    weeksPlayed,
    simCount,
    rows: ranked,
    weeklyMatchups: displayWeeks,
    rowByRosterId: new Map(ranked.map((row) => [row.rosterId, row])),
    projectionSource: model ? "model" : "consensus",
    ...(bracket && bracketNow ? { playoffs: { rounds: bracket.rounds, round: bracketNow.round, champion: bracketNow.champion } } : {}),
    ...(fielded ? { fielded } : {}),
    ...(model ? {
      modelFallbackStarters: [...rosterPoolMap.values()].reduce((n, pool) => {
        const { used } = pickBestStarters(pool, new Set());
        return n + [...used].filter((id) => onConsensus(id)).length;
      }, 0),
    } : {}),
  };
}
