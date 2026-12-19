// ============================================================
// The Gameday board (site revamp R15b, built to the R0 Gameday board the user
// approved 12/02: "Perfect on the Gameday Hub"). The user's matchup in every
// league read one way (GD-4 "Simplify it"): five counts (Winning, Close,
// Losing, Not started, Projected week), then one scoreboard with the closest
// games first. Built from the Gameday Dashboard's scored entries
// (buildGamedayDashboardEntries), so live polling re-scores it for free.
// In a league's playoffs (2026-12-19) the user's winners-bracket games lead the
// scoreboard, whatever their score: "They are priority and i want to see those
// first before any other games".
// Pure: components/GamedayHub/GamedayBoard.tsx renders it.
// ============================================================
import { GAMEDAY_CLOSE_MARGIN, getGamedayResultStatus } from "./gameday";
import { formatDayTime } from "./formatting";
import { playoffGameThisWeek, winnersBracketGameThisWeek, type WinnersBracketGame } from "./playoffBracket";
import type { BracketMatch } from "./money/payouts";
import type { GamedayDashboardEntry, GamedayMatchup, GamedayTeamView, SleeperLeague, TeamGameState } from "../types";

/** A win chance this close to 50% (either way) is a Close game (the R0 board's rule). */
export const BOARD_CLOSE_BAND = 0.1;

export type BoardState = "winning" | "close" | "losing" | "notStarted" | "won" | "lost" | "tied";

export const BOARD_STATE_LABEL: Record<BoardState, string> = {
  winning: "Winning", close: "Close", losing: "Losing", notStarted: "Not started", won: "Won", lost: "Lost", tied: "Tied",
};

export interface BoardGame {
  league: SleeperLeague;
  my: GamedayTeamView;
  opp: GamedayTeamView;
  /** The user's chance to win, 0-1 (1 / 0 / 0.5 once final); null while there's nothing to predict from. */
  win: number | null;
  state: BoardState;
  /** Every starter on both sides is done. */
  final: boolean;
  /** Any starter on either side has kicked off. */
  started: boolean;
  /** The winners-bracket game this is, in the league's playoffs; null for every other game (the regular season, a
   *  consolation or losers-bracket game, or a bracket that can't be read yet). */
  playoff: WinnersBracketGame | null;
}

/** What the board reads the playoffs from: the week, and each league's Sleeper winners bracket (useSimDataLoads). */
export interface BoardPlayoffs {
  week: number;
  winnersBrackets: Readonly<Record<string, readonly BracketMatch[] | undefined>>;
}

export interface BoardCounts {
  /** Ahead now, wins included. */
  winning: number;
  close: number;
  /** Behind now, losses included. */
  losing: number;
  notStarted: number;
}

export interface GamedayBoard {
  /** The user's winners-bracket playoff games first (the road to the title, then placement games), then every other
   *  game; within each, closest first and finished games last. */
  games: BoardGame[];
  /** How many of `games` are winners-bracket playoff games: they are the first this many. */
  playoffGames: number;
  counts: BoardCounts;
  /** Each game called for its favorite (finished games as they ended). */
  projected: { wins: number; losses: number; ties: number };
  /** Leagues where the user sits out this week of the winners bracket on a bye. */
  byes: SleeperLeague[];
  /** Leagues with no matchup this week (a bye week, or a league between seasons), the playoff byes aside. */
  noMatchup: SleeperLeague[];
  /** Leagues whose read failed (a refresh tries again). */
  failed: SleeperLeague[];
}

const hasStarted = (team: GamedayTeamView) => team.finishedStarters + team.liveStarters > 0;

/** One matchup's place on the board. `playoff`: the winners-bracket game it is, if it is one. */
export function boardGameOf(
  league: SleeperLeague, my: GamedayTeamView, opp: GamedayTeamView, playoff: WinnersBracketGame | null = null,
): BoardGame {
  const result = getGamedayResultStatus(my, opp);
  const final = result?.final ?? false;
  const started = hasStarted(my) || hasStarted(opp);
  const win = result?.winProbability ?? null;
  let state: BoardState;
  if (final) {
    state = my.actualPoints > opp.actualPoints ? "won" : my.actualPoints < opp.actualPoints ? "lost" : "tied";
  } else if (!started) {
    state = "notStarted";
  } else if (win != null) {
    state = Math.abs(win - 0.5) <= BOARD_CLOSE_BAND ? "close" : win > 0.5 ? "winning" : "losing";
  } else {
    // No spread to read a chance from: the projected finals' margin, as the old dashboard reads close.
    const margin = my.projectedFinal - opp.projectedFinal;
    state = Math.abs(margin) <= GAMEDAY_CLOSE_MARGIN ? "close" : margin > 0 ? "winning" : "losing";
  }
  return { league, my, opp, win, state, final, started, playoff };
}

/** Where a game sits on the scoreboard: a winners-bracket game on the road to the title, a winners-bracket placement
 *  game, then everything else. */
const boardTier = (g: BoardGame): number => (g.playoff ? (g.playoff.title ? 0 : 1) : 2);

/** How far a game is from a coin flip: 0 = dead even. With no win chance, the projected margin stands in. */
const closeness = (g: BoardGame): number =>
  g.win != null ? Math.abs(g.win - 0.5) : Math.min(0.5, Math.abs(g.my.projectedFinal - g.opp.projectedFinal) / 50);

/**
 * `playoffs`: the week and each league's winners bracket. With them, a league in its playoffs has the user's
 * winners-bracket game lead the board, and a league he sits out on a playoff bye is named as one. Without them (or
 * outside the playoffs, or where a bracket can't be read yet) every game is ordered as always.
 */
export function buildGamedayBoard(entries: readonly GamedayDashboardEntry[], playoffs: BoardPlayoffs | null = null): GamedayBoard {
  const games: BoardGame[] = [];
  const byes: SleeperLeague[] = [];
  const noMatchup: SleeperLeague[] = [];
  const failed: SleeperLeague[] = [];
  for (const entry of entries) {
    if (entry.error) { failed.push(entry.league); continue; }
    const bracket = playoffs && entry.myRosterId != null ? playoffs.winnersBrackets[entry.league.league_id] : undefined;
    if (!entry.myTeam || !entry.oppTeam) {
      const read = bracket ? playoffGameThisWeek(entry.league, bracket, entry.myRosterId!, playoffs!.week) : null;
      (read && !read.game && read.why === "bye" ? byes : noMatchup).push(entry.league);
      continue;
    }
    const playoff = bracket ? winnersBracketGameThisWeek(entry.league, bracket, entry.myRosterId!, playoffs!.week) : null;
    games.push(boardGameOf(entry.league, entry.myTeam, entry.oppTeam, playoff));
  }
  games.sort((a, b) => {
    const tier = boardTier(a) - boardTier(b);
    if (tier !== 0) return tier;
    if (a.final !== b.final) return a.final ? 1 : -1;
    if (!a.final) {
      const diff = closeness(a) - closeness(b);
      if (diff !== 0) return diff;
    }
    return a.league.name.localeCompare(b.league.name);
  });

  const counts: BoardCounts = { winning: 0, close: 0, losing: 0, notStarted: 0 };
  const projected = { wins: 0, losses: 0, ties: 0 };
  for (const g of games) {
    if (g.state === "winning" || g.state === "won") counts.winning += 1;
    else if (g.state === "losing" || g.state === "lost") counts.losing += 1;
    else if (g.state === "close" || g.state === "tied") counts.close += 1;
    else counts.notStarted += 1;

    const lead = g.final
      ? g.my.actualPoints - g.opp.actualPoints
      : g.win != null ? g.win - 0.5 : g.my.projectedFinal - g.opp.projectedFinal;
    if (lead > 0) projected.wins += 1;
    else if (lead < 0) projected.losses += 1;
    else projected.ties += 1;
  }
  return { games, playoffGames: games.filter((g) => g.playoff).length, counts, projected, byes, noMatchup, failed };
}

// ── The League tab (F3, 2026-12-04) ──────────────────────────────
// The user: "Just show whats happening for the whole league." Every matchup in one league, in the board's style.

export type LeagueGameState = "live" | "close" | "final" | "notStarted";

export const LEAGUE_STATE_LABEL: Record<LeagueGameState, string> = {
  live: "Live", close: "Close", final: "Final", notStarted: "Not started",
};

export interface LeagueGame {
  matchupId: number;
  /** The user's team first in their own matchup; otherwise the lower roster id first, so live scores never swap
   *  the two lines over. */
  a: GamedayTeamView;
  b: GamedayTeamView;
  /** Team a's chance to win, 0-1 (1 / 0 / 0.5 once final); null while there's nothing to predict from. */
  winA: number | null;
  state: LeagueGameState;
  final: boolean;
  started: boolean;
  /** The user's own matchup: pinned first, and read as the board reads it (Winning / Losing ...). */
  mine: boolean;
  /** For the user's own matchup, the board's read of it. */
  myState: BoardState | null;
}

export interface LeagueBoard {
  /** The user's matchup first, then games under way (closest first), then not started (closest first), then finals. */
  games: LeagueGame[];
  /** Each game in one bucket: Close is a game under way within the close band, Live the rest under way. */
  counts: Record<LeagueGameState, number>;
  /** The week's top score so far (null before anyone has a point). */
  high: { ownerName: string; points: number; mine: boolean } | null;
}

const gameCloseness = (g: LeagueGame): number =>
  g.winA != null ? Math.abs(g.winA - 0.5) : Math.min(0.5, Math.abs(g.a.projectedFinal - g.b.projectedFinal) / 50);

const STATE_RANK: Record<LeagueGameState, number> = { close: 0, live: 0, notStarted: 1, final: 2 };

/** One league's week, every matchup read the board's way. Matchups without two teams (an odd-sized league's bye)
 *  are left out. */
export function buildLeagueBoard(
  league: SleeperLeague,
  matchups: readonly GamedayMatchup[],
  myRosterId: number | null,
): LeagueBoard {
  const games: LeagueGame[] = [];
  for (const m of matchups) {
    if (m.teams.length !== 2) continue;
    const [first, second] = [...m.teams].sort((x, y) => {
      if (myRosterId != null && (x.rosterId === myRosterId) !== (y.rosterId === myRosterId)) return x.rosterId === myRosterId ? -1 : 1;
      return x.rosterId - y.rosterId;
    });
    const mine = myRosterId != null && first.rosterId === myRosterId;
    const read = boardGameOf(league, first, second);
    let state: LeagueGameState;
    if (read.final) state = "final";
    else if (!read.started) state = "notStarted";
    else state = read.state === "close" ? "close" : "live";
    games.push({
      matchupId: m.matchupId, a: first, b: second, winA: read.win, state, final: read.final, started: read.started,
      mine, myState: mine ? read.state : null,
    });
  }
  games.sort((x, y) => {
    if (x.mine !== y.mine) return x.mine ? -1 : 1;
    const rank = STATE_RANK[x.state] - STATE_RANK[y.state];
    if (rank !== 0) return rank;
    if (x.state !== "final") {
      const diff = gameCloseness(x) - gameCloseness(y);
      if (diff !== 0) return diff;
    }
    return x.matchupId - y.matchupId;
  });

  const counts: Record<LeagueGameState, number> = { live: 0, close: 0, final: 0, notStarted: 0 };
  let high: LeagueBoard["high"] = null;
  for (const g of games) {
    counts[g.state] += 1;
    for (const team of [g.a, g.b]) {
      if (team.actualPoints > 0 && (high == null || team.actualPoints > high.points)) {
        high = { ownerName: team.ownerName, points: team.actualPoints, mine: myRosterId != null && team.rosterId === myRosterId };
      }
    }
  }
  return { games, counts, high };
}

/** NFL games in progress now, from the scoreboard (each game is two teams). */
export function liveGameCount(scheduleByTeam: Record<string, TeamGameState>): number {
  let teams = 0;
  for (const game of Object.values(scheduleByTeam)) if (game.state === "Live") teams += 1;
  return Math.ceil(teams / 2);
}

/** Any NFL game this week has kicked off: the lineup fixes left are "before the late games", not "before kickoff". */
export function anyGameStarted(scheduleByTeam: Record<string, TeamGameState>): boolean {
  return Object.values(scheduleByTeam).some((game) => game.state === "Live" || game.state === "Final");
}

/** A starter row's phase: Final, the live readout ("Q3 4:12 · SF 17-10"), Bye, or the kickoff with its day
 *  ("Sun 4:25 PM": a week runs Thursday to Monday). */
export function starterPhase(row: { gameState: string; gameDetail: string; kickoffAt: number | null }): string {
  if (row.gameState === "Final") return "Final";
  if (row.gameState === "Live") return row.gameDetail || "Live";
  if (row.gameState === "No game") return "Bye";
  return row.kickoffAt != null ? formatDayTime(row.kickoffAt) : "Upcoming";
}
