// ============================================================
// Gameday / kickoff timing helpers.
// Used by GamedayHub to determine game state and display times.
// ============================================================
import { sum } from "./math";
import { recomputeConsensusFpts, DEFAULT_SCORING, projectionScoringKey } from "./scoring";
import { liveChance } from "../projections/lineupChance";
import { drawsRange, remainingDraws, winChance, type WeekDraws } from "../projections/lineupSim";
import {
  gameFractionRemaining, formatGameDetail, playerAvailability, projectRemainingPoints,
  playerRemainingStdDev, winProbability, computeBenchRegret, projectRemainingFromStats,
  liveStatsMatchOfficialPoints, teamVariance, crossTeamCovariance,
  type CorrelatedPlayer, type StatLine,
} from "./gamedayLive";
import type {
  SleeperLeague, SleeperRoster, SleeperMatchup, SleeperPlayer, SleeperUser,
  ProjectionRow, GamedayMatchup, GamedayTeamView, GamedayLineupRow,
  GamedayReserveRow, GamedayDashboardEntry, GamedayDashboardRaw, TeamGameState, EarlyLockDay,
  CommittedSimsByLeague, CachedSimRow, LeagueOverviewEntry,
} from "../types";

interface KickoffSource {
  kickoffAt?: unknown;
  kickoff_at?: unknown;
  gameTime?: unknown;
  game_time?: unknown;
  startTime?: unknown;
  start_time?: unknown;
}

/** Extracts a kickoff timestamp (ms) from a raw Sleeper projection object,
 *  trying multiple field name variants returned by different API versions. */
export const getProjectionKickoffAt = (projection: KickoffSource | Record<string, unknown> | null | undefined): number | null => {
  if (!projection) return null;
  const rawCandidates = [
    projection.kickoffAt,
    projection.kickoff_at,
    projection.gameTime,
    projection.game_time,
    projection.startTime,
    projection.start_time,
  ];
  const parsed = rawCandidates
    .map((value) => Number(value))
    .find((value) => Number.isFinite(value) && value > 0);
  return parsed || null;
};

/** Returns the current game state: "Upcoming", "Live", or "Final".
 *  A game is considered Live for up to 6 hours after kickoff.
 *  Fallback heuristic only — prefer `resolveGameState` below, which uses the
 *  real per-team schedule when available. This stays because a kickoff
 *  timestamp is all we have when a team is missing from that schedule
 *  (bye week, fetch failure). */
export const getKickoffState = (kickoffAt: number | null, now = Date.now()) => {
  if (!kickoffAt) return "Upcoming";
  if (now < kickoffAt) return "Upcoming";
  if (now - kickoffAt < 6 * 60 * 60 * 1000) return "Live";
  return "Final";
};

/** Formats a kickoff timestamp as a short local time string (e.g. "1:00 PM"). */
export const formatKickoffTime = (kickoffAt: number | null) => {
  if (!kickoffAt) return "--";
  try {
    return new Date(kickoffAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  } catch {
    return "--";
  }
};

const ET_WEEKDAY = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short" });

/** Days whose games lock before the Sunday slate, in kickoff order. A lineup move involving
 *  one of their players has to be made by then. */
export const EARLY_LOCK_DAYS: readonly EarlyLockDay[] = ["Wed", "Thu", "Fri", "Sat"];

/** The early-lock day a kickoff falls on, US Eastern, or null for Sunday through Tuesday.
 *  Eastern, not the viewer's zone: Thursday night's 8:15 PM ET kickoff is already Friday in UTC. */
export const getEarlyLockDay = (kickoffAt: number): EarlyLockDay | null => {
  const day = ET_WEEKDAY.format(kickoffAt);
  return EARLY_LOCK_DAYS.find((d) => d === day) ?? null;
};

const ET_DAY_HOUR = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", weekday: "short", hour: "numeric", hourCycle: "h23",
});
/** Sunday cut-off, Eastern: the international games kick off at 9:30 a.m.; the 1 p.m. games'
 *  inactives come out at 11:30, and a deadline that late belongs with the main slate. */
const SUNDAY_EARLY_BEFORE_HOUR_ET = 11;

/** A deadline ahead of Sunday's main slate: an early-lock day (Wednesday through Saturday), or
 *  Sunday before 11 a.m. ET (London / Germany games). Monday and Tuesday come after the slate. */
export function isBeforeSundaySlate(at: number): boolean {
  const parts = ET_DAY_HOUR.formatToParts(at);
  const day = parts.find((p) => p.type === "weekday")?.value;
  const hour = Number(parts.find((p) => p.type === "hour")?.value);
  if (day === "Sun") return hour < SUNDAY_EARLY_BEFORE_HOUR_ET;
  return EARLY_LOCK_DAYS.some((d) => d === day);
}

/** A scoreboard covering fewer teams than this is treated as a failed/partial
 *  fetch, not proof that a missing team is on bye. A real week has 12+ teams
 *  playing even in the sparsest bye weeks. (Code-review catch: this was 8,
 *  contradicting its own comment — a truncated ESPN response of 5-6 games
 *  would have been trusted as complete, silently zeroing out every player on
 *  a missing team that actually had a game in progress.) */
const MIN_TEAMS_TO_TRUST_SCHEDULE = 12;

/**
 * Resolves a player's real game state from the NFL scoreboard, keyed by team
 * (kickoff/live/final is a property of the game, not any one player — every
 * player on the same team must agree).
 *
 * A team missing from a *complete* scoreboard has no game this week ("No
 * game": bye week) and can't score. A team missing from an empty/partial one
 * (fetch failed, hasn't loaded yet) falls back to the kickoff-timestamp
 * heuristic above, so a missing schedule degrades gracefully instead of
 * zeroing everyone out.
 */
export const resolveGameState = (
  team: string | null | undefined,
  scheduleByTeam: Record<string, TeamGameState>,
  fallbackKickoffAt: number | null
): { state: string; kickoffAt: number | null } => {
  const scheduled = team ? scheduleByTeam[team] : undefined;
  if (scheduled) return { state: scheduled.state, kickoffAt: scheduled.kickoffAt };
  if (team && Object.keys(scheduleByTeam).length >= MIN_TEAMS_TO_TRUST_SCHEDULE) {
    return { state: "No game", kickoffAt: null };
  }
  return { state: getKickoffState(fallbackKickoffAt), kickoffAt: fallbackKickoffAt };
};

/** True once a game is Live or Final, the point Sleeper locks a player's slot.
 *  "No game" (a bye) never locks: a player on bye can be moved all week. */
export const isGameStartedState = (state: string) => state === "Live" || state === "Final";

/** True once this team's game this week has kicked off (Live or Final), from the real scoreboard
 *  only. Sleeper locks the player then, so he can't be moved to IR until the week turns over —
 *  the IR-eligible flags (Roster Overview, To-Do, Injury Report) leave him out. With no scoreboard
 *  loaded (offseason, failed fetch) nobody counts as started. */
export const hasTeamGameStarted = (
  team: string | null | undefined,
  scheduleByTeam: Record<string, TeamGameState>
): boolean => isGameStartedState(resolveGameState(team, scheduleByTeam, null).state);

/** Probability team A beats team B: 0/1/0.5 once every starter on both sides
 *  is done, otherwise from each side's projected final and remaining spread.
 *  Returns null when games remain but neither side has any uncertainty left —
 *  that's the "projections haven't loaded" state (or every remaining starter is
 *  out), where a 100%/0% would be a made-up certainty rather than a prediction. */
export function getMatchupWinProbability(a: GamedayTeamView, b: GamedayTeamView): number | null {
  const done = a.upcomingStarters === 0 && a.liveStarters === 0
    && b.upcomingStarters === 0 && b.liveStarters === 0;
  if (done) return a.actualPoints > b.actualPoints ? 1 : a.actualPoints < b.actualPoints ? 0 : 0.5;
  if (a.remainingStdDev === 0 && b.remainingStdDev === 0) return null;
  // The model's simulated games (stage 12): both sides' points still to come, game by game, so a shared QB and
  // his receiver, or two players in one shootout, move together as they really do.
  if (a.remainingDraws && b.remainingDraws && a.remainingDraws.length === b.remainingDraws.length) {
    return winChance(a.remainingDraws, b.remainingDraws, a.actualPoints, b.actualPoints);
  }
  // Starters on opposite sides who share an NFL team/game move together, which
  // tightens the spread of the score *difference*.
  const covariance = crossTeamCovariance(toCorrelated(a), toCorrelated(b));
  return winProbability(a.projectedFinal, a.remainingStdDev, b.projectedFinal, b.remainingStdDev, covariance);
}

const toCorrelated = (team: GamedayTeamView): CorrelatedPlayer[] =>
  team.starterRows
    .filter((row) => row.player && row.remainingStdDev > 0)
    .map((row) => ({
      position: row.player?.position ?? "",
      team: row.player?.team ?? null,
      opponent: row.nflOpponent,
      stdDev: row.remainingStdDev,
    }));

/** A projected margin this size or smaller (either way) is a close game on the Gameday
 *  Dashboard: yellow outline when winning, orange when losing, until the matchup is final. */
export const GAMEDAY_CLOSE_MARGIN = 10;

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Win/loss read on a Gameday Dashboard matchup: projected (from
 *  projectedFinal) while any starter on either side hasn't finished yet,
 *  actual (from actualPoints) once every starter on both sides is Final.
 *  `winProbability` moves with the game; `pointsNeeded` is what my remaining
 *  players must add to match the opponent's projected final. `close` = not
 *  final and the projected finals, as shown (one decimal), are within
 *  GAMEDAY_CLOSE_MARGIN. */
export function getGamedayResultStatus(
  myTeam: GamedayTeamView | null | undefined,
  oppTeam: GamedayTeamView | null | undefined
): { status: "win" | "loss" | "tie"; final: boolean; close: boolean; winProbability: number | null; pointsNeeded: number } | null {
  if (!myTeam || !oppTeam) return null;
  const final = myTeam.upcomingStarters === 0 && myTeam.liveStarters === 0
    && oppTeam.upcomingStarters === 0 && oppTeam.liveStarters === 0;
  const myScore = final ? myTeam.actualPoints : myTeam.projectedFinal;
  const oppScore = final ? oppTeam.actualPoints : oppTeam.projectedFinal;
  const status = myScore > oppScore ? "win" : myScore < oppScore ? "loss" : "tie";
  return {
    status,
    final,
    close: !final && Math.abs(round1(round1(myScore) - round1(oppScore))) <= GAMEDAY_CLOSE_MARGIN,
    winProbability: getMatchupWinProbability(myTeam, oppTeam),
    pointsNeeded: final ? 0 : Math.max(Math.round((oppTeam.projectedFinal - myTeam.actualPoints) * 10) / 10, 0),
  };
}

/** Stage 12: the model in Gameday (the lineup tools' toggle). With the model's rows as `projectionData`, the week's
 *  simulated games give each team's points still to come game by game (the win chance and the range), and
 *  `chanceAt` is the moment chances to play are read at (useLineupProjections). */
export interface GamedayModelInputs {
  draws: WeekDraws | null;
  chanceAt: number;
}

/**
 * Builds this week's full matchup grid for one league: groups raw Sleeper
 * matchup rows by matchup_id, and for each roster computes actual/remaining/
 * projected-final points per starter slot plus sorted bench/taxi. Shared by
 * the single-league Gameday view and the cross-league Gameday Dashboard so
 * the two never drift apart.
 * A model row (ProjectionRow.model, stage 12) is his line given he plays: his
 * chance to play stands in for the tag-based share until his game starts,
 * an Out tag still zeroes him, and once he's playing he counts fully.
 */
export function buildGamedayMatchups(
  league: SleeperLeague | null | undefined,
  rosters: SleeperRoster[],
  matchups: SleeperMatchup[],
  week: number,
  players: Record<string, SleeperPlayer>,
  projectionData: ProjectionRow[],
  usersByOwnerOrRoster: Record<string | number, string>,
  scheduleByTeam: Record<string, TeamGameState>,
  /** Live cumulative stat lines by Sleeper player id (see /api/stats/sleeper-live).
   *  Optional: without it — or when it disagrees with Sleeper's official points —
   *  pace is read from points instead. */
  liveStatsByPlayerId: Record<string, StatLine> = {},
  model: GamedayModelInputs | null = null
): GamedayMatchup[] {
  if (!league || !rosters.length || !week) return [];

  const starterSlots = (league.roster_positions || []).filter(
    (slot: string) => !["BN", "IR", "TAXI"].includes(slot)
  );
  const rosterMap = new Map(rosters.map((entry) => [Number(entry.roster_id), entry]));
  const projectionByPlayerId = new Map(
    projectionData.map((row) => [String(row.sleeperId), row])
  );
  const matchupMap = new Map<number, SleeperMatchup[]>();

  // projectionData's fpts is baked with whatever league's scoring was
  // selected when it was fetched (see useProjections) — not necessarily
  // THIS league's. Re-derive each player's points under this league's own
  // scoring_settings so a cross-league view (the Gameday Dashboard) can't
  // leak one league's scoring into another's projected numbers. No-ops back
  // to `fpts` for rows without stats/sourceWeights (tests, older snapshots).
  const leagueScoring = league.scoring_settings ?? DEFAULT_SCORING;
  const scoringKey = projectionScoringKey(leagueScoring);
  const scoreProjection = (projection: ProjectionRow | null | undefined): number =>
    projection ? recomputeConsensusFpts(projection, leagueScoring) : 0;
  const now = Date.now();

  matchups.forEach((entry) => {
    const matchupId = Number(entry?.matchup_id || 0);
    if (!matchupId) return;
    if (!matchupMap.has(matchupId)) matchupMap.set(matchupId, []);
    matchupMap.get(matchupId)?.push(entry);
  });

  /** One player's live line: game state, what's left, and how uncertain it is.
   *  Shared by starters and reserves so the two can never disagree. */
  const buildPlayerLine = (player: SleeperPlayer | null | undefined, playerId: string, actualPoints: number) => {
    const projection = playerId ? projectionByPlayerId.get(playerId) : null;
    const fallbackKickoffAt = getProjectionKickoffAt(projection);
    const { state: gameState, kickoffAt } = resolveGameState(player?.team, scheduleByTeam, fallbackKickoffAt);
    const scheduled = player?.team ? scheduleByTeam[player.team] : undefined;
    const projected = scoreProjection(projection);
    const tagAvailability = playerAvailability(player, { kickoffAt, now, started: gameState !== "Upcoming" });
    // A model line is given he plays: an Out tag still rules him out, his game under way means he's playing, and
    // before it his chance to play (the model's, settled once the inactives are out) stands in for the tag's share.
    const availability = projection?.model
      ? tagAvailability === 0 ? 0 : gameState !== "Upcoming" ? 1 : liveChance(projection.model, model?.chanceAt ?? now)
      : tagAvailability;

    // Fraction of the game left. null = Live with no clock data (older payload,
    // or the game state came from the kickoff heuristic because the team isn't
    // on the scoreboard) — falls back to "projection minus points so far".
    let fraction: number | null;
    if (gameState === "Upcoming") fraction = 1;
    else if (gameState === "Live") fraction = gameFractionRemaining(scheduled);
    else fraction = 0; // Final, No game

    const lead = scheduled?.score != null && scheduled?.oppScore != null
      ? scheduled.score - scheduled.oppScore
      : null;
    const position = player?.position ?? "";

    let remainingProjection: number;
    let paceSource: "projection" | "points" | "stats" = "projection";
    if (gameState === "Live" && fraction === null) {
      // Live but no clock: nothing to scale by.
      remainingProjection = Math.max(projected * availability - actualPoints, 0);
      paceSource = "points";
    } else {
      // Per-stat pace needs the projection's stat line AND a live stat line that
      // agrees with Sleeper's official points (the feed can lag the matchup feed).
      const liveStats = gameState === "Live" ? liveStatsByPlayerId[playerId] : undefined;
      const fromStats = liveStats && projection?.stats && fraction !== null
        ? projectRemainingFromStats({
            projectedStats: projection.stats,
            observedStats: liveStats,
            projectedFpts: projected,
            fractionRemaining: fraction,
            position,
            lead,
            availability,
            scoring: leagueScoring,
          })
        : null;
      if (fromStats && liveStatsMatchOfficialPoints(fromStats.observedFpts, actualPoints)) {
        remainingProjection = fromStats.remaining;
        paceSource = "stats";
      } else {
        remainingProjection = projectRemainingPoints({
          projected,
          actual: actualPoints,
          fractionRemaining: fraction ?? 0,
          position,
          lead,
          availability,
        });
        if (gameState === "Live") paceSource = "points";
      }
    }

    return {
      gameState,
      kickoffAt,
      kickoffLabel: formatKickoffTime(kickoffAt),
      gameDetail: formatGameDetail(scheduled, player?.team),
      nflOpponent: scheduled?.opponent ?? null,
      paceSource,
      actualPoints,
      remainingProjection,
      projectedFinal: actualPoints + remainingProjection,
      remainingStdDev: playerRemainingStdDev(projection, projected, fraction ?? 0.5, availability),
      preGame: projected,
      fractionRemaining: fraction ?? 0.5,
      fromModel: !!projection?.model,
    };
  };

  // The team's points still to come in each simulated game (the model only): each starter's own draws, scaled to what
  // Gameday expects him to add (pace and all), the spread narrowing as his game runs out.
  const teamDraws = (rows: GamedayLineupRow[]): Float32Array | null => {
    const draws = model?.draws;
    if (!draws) return null;
    const total = new Float32Array(draws.sims);
    for (const row of rows) {
      if (!row.playerId || !(row.remainingProjection > 0)) continue;
      const set = draws.points(row.playerId, leagueScoring, scoringKey);
      const rd = remainingDraws(set, row.remainingProjection, row.fractionRemaining, draws.sims);
      for (let s = 0; s < total.length; s++) total[s] += rd[s];
    }
    return total;
  };

  const buildTeamView = (entry: SleeperMatchup): GamedayTeamView => {
    const rosterId = Number(entry?.roster_id || 0);
    const rosterEntry = rosterMap.get(rosterId);
    const starterIds = Array.isArray(entry?.starters) && entry.starters.length > 0
      ? entry.starters.map((id) => String(id || ""))
      : (rosterEntry?.starters || []).map((id) => String(id || ""));
    const playerPoints = entry?.players_points || {};
    const starterRows: GamedayLineupRow[] = starterSlots.map((slot: string, index: number) => {
      const playerId = starterIds[index] ? String(starterIds[index]) : "";
      const player = playerId ? players[playerId] : null;
      const actualPoints = Number(playerId ? playerPoints[playerId] ?? entry?.starters_points?.[index] ?? 0 : 0);
      return { slot, playerId, player, ...buildPlayerLine(player, playerId, actualPoints) };
    });

    const starterIdSet = new Set(starterRows.map((row) => row.playerId).filter(Boolean));
    const taxiIdSet = new Set((rosterEntry?.taxi || []).map((id) => String(id)));
    const reserveIdSet = new Set((rosterEntry?.reserve || []).map((id) => String(id)));
    const buildReserveRow = (playerId: string): GamedayReserveRow => {
      const player = players[playerId];
      return { playerId, player, ...buildPlayerLine(player, playerId, Number(playerPoints[playerId] ?? 0)) };
    };

    const benchRows = (rosterEntry?.players || [])
      .map((id) => String(id))
      .filter((playerId: string) => !starterIdSet.has(playerId) && !taxiIdSet.has(playerId))
      .map(buildReserveRow)
      .filter((row) => row.player)
      .sort((a, b) => (b.remainingProjection + b.actualPoints) - (a.remainingProjection + a.actualPoints));

    const taxiRows = (rosterEntry?.taxi || [])
      .map((id) => String(id))
      .map(buildReserveRow)
      .filter((row) => row.player)
      .sort((a, b) => (b.remainingProjection + b.actualPoints) - (a.remainingProjection + a.actualPoints));

    // Hindsight lineup check on points so far. IR can't be started, taxi neither.
    const toRegretPlayer = (row: GamedayLineupRow | GamedayReserveRow, isStarter: boolean) => ({
      playerId: row.playerId,
      name: row.player?.full_name ?? row.playerId,
      position: row.player?.position ?? "",
      points: row.actualPoints,
      isStarter,
    });
    const benchRegret = computeBenchRegret(
      starterSlots,
      starterRows.filter((row) => row.player).map((row) => toRegretPlayer(row, true)),
      benchRows.filter((row) => !reserveIdSet.has(row.playerId)).map((row) => toRegretPlayer(row, false))
    );

    const ownerId = rosterEntry?.owner_id ?? "";
    const remainingTotal = sum(starterRows.map((row) => row.remainingProjection));
    const remainingDrawsTotal = teamDraws(starterRows);
    const range = remainingDrawsTotal ? drawsRange(remainingDrawsTotal, Number(entry?.points || 0)) : null;
    return {
      rosterId,
      ownerId,
      ownerName: usersByOwnerOrRoster[ownerId] || usersByOwnerOrRoster[rosterId] || `Team ${rosterId}`,
      actualPoints: Number(entry?.points || 0),
      remainingProjection: Math.round(remainingTotal * 10) / 10,
      projectedFinal: Math.round((Number(entry?.points || 0) + remainingTotal) * 10) / 10,
      // Variances add, plus QB↔pass-catcher (same NFL team) covariance.
      remainingStdDev: Math.sqrt(teamVariance(
        starterRows
          .filter((row) => row.player && row.remainingStdDev > 0)
          .map((row) => ({ position: row.player?.position ?? "", team: row.player?.team ?? null, opponent: row.nflOpponent, stdDev: row.remainingStdDev }))
      )),
      finishedStarters: starterRows.filter((row) => row.gameState === "Final" && row.playerId).length,
      liveStarters: starterRows.filter((row) => row.gameState === "Live" && row.playerId).length,
      upcomingStarters: starterRows.filter((row) => row.gameState === "Upcoming" && row.playerId).length,
      noGameStarters: starterRows.filter((row) => row.gameState === "No game" && row.playerId).length,
      totalStarters: starterRows.filter((row) => row.playerId).length,
      starterRows,
      benchRows,
      taxiRows,
      benchRegret,
      remainingDraws: remainingDrawsTotal,
      finalRange: range ? { p20: range.p20, p80: range.p80 } : null,
    };
  };

  return [...matchupMap.entries()]
    .map(([matchupId, entries]) => {
      const teams = entries
        .map((entry) => buildTeamView(entry))
        .sort((a, b) => b.actualPoints - a.actualPoints);
      const sortKickoff = teams
        .flatMap((team) => team.starterRows.map((row) => row.kickoffAt).filter((k): k is number => k !== null))
        .sort((a, b) => a - b)[0] || Number.MAX_SAFE_INTEGER;

      return {
        matchupId,
        teams,
        sortKickoff,
      };
    })
    .sort((a, b) => {
      if (a.sortKickoff !== b.sortKickoff) return a.sortKickoff - b.sortKickoff;
      return a.matchupId - b.matchupId;
    });
}

/**
 * Scores every league's raw dashboard data into the entries the Gameday
 * Dashboard renders: the user's own matchup per league, split into my/opp
 * teams. Pure and cheap, so the hook re-derives it whenever the live
 * scoreboard or projections change instead of baking a snapshot at fetch time.
 */
export function buildGamedayDashboardEntries(
  raw: GamedayDashboardRaw[],
  user: Pick<SleeperUser, "user_id"> | null | undefined,
  week: number,
  players: Record<string, SleeperPlayer>,
  projectionData: ProjectionRow[],
  scheduleByTeam: Record<string, TeamGameState>,
  liveStatsByPlayerId: Record<string, StatLine> = {},
  model: GamedayModelInputs | null = null
): GamedayDashboardEntry[] {
  return raw.map((item): GamedayDashboardEntry => {
    const { league, rosters, users, matchups } = item;
    const none = { myTeam: null, oppTeam: null, myRosterId: null, myRecord: null };
    if (item.error) return { league, ...none, error: true };

    const myRoster = rosters.find((r) => r.owner_id === user?.user_id);
    if (!myRoster) return { league, ...none, error: false };

    const mine = {
      myRosterId: myRoster.roster_id,
      myRecord: {
        wins: myRoster.settings?.wins ?? 0,
        losses: myRoster.settings?.losses ?? 0,
        ties: myRoster.settings?.ties ?? 0,
      },
    };
    const myEntry = matchups.find((m) => Number(m.roster_id) === Number(myRoster.roster_id));
    if (!myEntry) return { league, myTeam: null, oppTeam: null, ...mine, error: false };

    const scopedMatchups = matchups.filter((m) => Number(m.matchup_id) === Number(myEntry.matchup_id));

    const userMap = ownerNamesOf(rosters, users);
    const [matchup] = buildGamedayMatchups(league, rosters, scopedMatchups, week, players, projectionData, userMap, scheduleByTeam, liveStatsByPlayerId, model);
    const myTeam = matchup?.teams.find((t) => t.rosterId === myRoster.roster_id) ?? null;
    const oppTeam = matchup?.teams.find((t) => t.rosterId !== myRoster.roster_id) ?? null;
    return { league, myTeam, oppTeam, ...mine, error: false };
  });
}

/** Each owner's display name, by owner id and by roster id (buildGamedayMatchups' lookup). */
function ownerNamesOf(rosters: SleeperRoster[], users: SleeperUser[]): Record<string | number, string> {
  const names: Record<string | number, string> = {};
  rosters.forEach((r) => {
    const u = users.find((lu) => lu.user_id === r.owner_id);
    if (u) {
      names[r.roster_id] = u.display_name;
      names[r.owner_id] = u.display_name;
    }
  });
  return names;
}

/** One league's week on Gameday's League tab (F3, 2026-12-04): every matchup, scored the way the user's own is. */
export interface GamedayLeagueView {
  league: SleeperLeague;
  matchups: GamedayMatchup[];
  /** The user's roster here (null: the user has none, e.g. a league they only watch). */
  myRosterId: number | null;
  /** Each roster's record off Sleeper (through last week), by roster id. */
  records: Record<number, { wins: number; losses: number; ties: number }>;
}

/**
 * The League tab's read of one league, from the raw data the Gameday board already fetched (useGamedayDashboard
 * holds every league's rosters, owners and full matchup list), so it costs no Sleeper call of its own. Null when the
 * league isn't in that data or its read failed.
 */
export function buildGamedayLeagueView(
  raw: readonly GamedayDashboardRaw[],
  leagueId: string | null | undefined,
  user: Pick<SleeperUser, "user_id"> | null | undefined,
  week: number,
  players: Record<string, SleeperPlayer>,
  projectionData: ProjectionRow[],
  scheduleByTeam: Record<string, TeamGameState>,
  liveStatsByPlayerId: Record<string, StatLine> = {},
  model: GamedayModelInputs | null = null
): GamedayLeagueView | null {
  if (!leagueId || !week) return null;
  const item = raw.find((r) => r.league.league_id === leagueId);
  if (!item || item.error) return null;
  const { league, rosters, users, matchups } = item;
  const myRoster = user?.user_id ? rosters.find((r) => r.owner_id === user.user_id) : undefined;
  const records: GamedayLeagueView["records"] = {};
  for (const r of rosters) {
    records[r.roster_id] = { wins: r.settings?.wins ?? 0, losses: r.settings?.losses ?? 0, ties: r.settings?.ties ?? 0 };
  }
  const built = buildGamedayMatchups(league, rosters, matchups, week, players, projectionData, ownerNamesOf(rosters, users), scheduleByTeam, liveStatsByPlayerId, model);
  return { league, matchups: built, myRosterId: myRoster?.roster_id ?? null, records };
}

/**
 * A roster's playoff odds in a league, read the way League Overview's Playoff% column reads them:
 * this device's committed copy first (replaced by any newer saved run), then the saved sim (league_simulations). Null for a league
 * that has never been simulated — not 0%.
 */
export function getPlayoffOdds(
  leagueId: string,
  rosterId: number,
  committedSimsByLeague: CommittedSimsByLeague,
  leagueSimCache: Record<string, Record<number, CachedSimRow>>
): number | null {
  return committedSimsByLeague[leagueId]?.[rosterId]?.playoffOdds
    ?? leagueSimCache[leagueId]?.[rosterId]?.playoff_odds
    ?? null;
}

/** The user's playoff odds in every league they have a roster in (getPlayoffOdds; null = never
 *  simulated), finding their roster in the League Overview rosters — the To-Do hub's league pills. */
export function getMyPlayoffOddsByLeague(
  leagueOverviewData: Record<string, LeagueOverviewEntry>,
  userId: string,
  committedSimsByLeague: CommittedSimsByLeague,
  leagueSimCache: Record<string, Record<number, CachedSimRow>>
): Record<string, number | null> {
  const odds: Record<string, number | null> = {};
  for (const [leagueId, entry] of Object.entries(leagueOverviewData)) {
    const myRoster = entry.rosters.find((r) => r.owner_id === userId);
    if (myRoster) odds[leagueId] = getPlayoffOdds(leagueId, myRoster.roster_id, committedSimsByLeague, leagueSimCache);
  }
  return odds;
}

/** The user's playoff odds per Gameday Dashboard league (getPlayoffOdds); never-simulated leagues
 *  are left out. */
export function getGamedayPlayoffOdds(
  entries: GamedayDashboardEntry[],
  committedSimsByLeague: CommittedSimsByLeague,
  leagueSimCache: Record<string, Record<number, CachedSimRow>>
): Record<string, number> {
  const odds: Record<string, number> = {};
  entries.forEach(({ league, myRosterId }) => {
    if (myRosterId == null) return;
    const value = getPlayoffOdds(league.league_id, myRosterId, committedSimsByLeague, leagueSimCache);
    if (value != null) odds[league.league_id] = value;
  });
  return odds;
}

/**
 * Gameday Dashboard order: best playoff odds first, as League Overview sorts its Playoff% column
 * (equal odds by league name). Leagues with no sim yet go last, by name. Odds only change when
 * sims are re-run, so live score polls never reshuffle the cards.
 */
export function sortGamedayDashboardEntries(
  entries: GamedayDashboardEntry[],
  playoffOddsByLeague: Record<string, number>
): GamedayDashboardEntry[] {
  return [...entries].sort((a, b) => {
    const oddsA = playoffOddsByLeague[a.league.league_id];
    const oddsB = playoffOddsByLeague[b.league.league_id];
    if (oddsA == null && oddsB != null) return 1;
    if (oddsB == null && oddsA != null) return -1;
    if (oddsA != null && oddsB != null && oddsA !== oddsB) return oddsB - oddsA;
    return a.league.name.localeCompare(b.league.name);
  });
}
