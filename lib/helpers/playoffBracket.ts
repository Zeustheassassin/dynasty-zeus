// ============================================================
// A league's real playoff bracket, read from Sleeper (2026-12-09). Pure.
// ============================================================
// From a league's first playoff week the Season Simulator has no regular-season
// week left to play. Until this file it replayed the whole bracket from the final
// seeding, whatever had really happened: a team knocked out in week 15 still showed
// title odds in week 16. Sleeper's winners bracket says who plays whom, who has
// already won, and where each winner goes next, so the Simulator keeps the games
// that are decided and plays only the ones left (lib/helpers/simulation.ts).
//
// What a bracket looks like, read off the user's 36 leagues and their 33 finished
// 2025 brackets (12/09):
//  - A match has a round `r`, an id `m`, two teams `t1` / `t2` (roster ids), and
//    once played a winner `w` and loser `l`. A match that decides a final place
//    carries it in `p` (1 = the final, 3 and 5 = the placement games).
//  - A team not known yet is a link: `t1_from: { w: 3 }` = the winner of match 3,
//    `{ l: 3 }` its loser. Sleeper writes the team in once the match is played.
//  - A re-seeded bracket (playoff_seed_type 1) can't link its second round: the
//    best seed left plays the worst, so those slots stay empty until the first
//    round is over. Here they are filled the way Sleeper filled all ten re-seeded
//    2025 brackets: the best bye team gets the worst first-round winner.
//  - The bracket is already filled in during the regular season, with the seeds as
//    they stand that day, so it is read only from the first playoff week.
//  - Six playoff teams, either type: match 3's first team is the 1 seed and match
//    4's the 2 seed (the byes), match 1 is 4 v 5 and match 2 is 6 v 3. The layout
//    isn't relied on: seeds are the bye teams in match order, then the rest by
//    record and points (65 of 67 brackets; the other two are leagues with
//    divisions, where only the order of the first-round teams can differ).
// ============================================================

import type { BracketMatch } from "./money/payouts";
import { ordinal } from "./math";

/** Where one side of a game comes from. */
export type BracketSlot =
  | { kind: "team"; team: number }
  | { kind: "from"; game: number; take: "w" | "l" }
  /** Neither a team nor a link: a re-seeded round, filled from the round before by seed. */
  | { kind: "open" };

export interface BracketGame {
  id: number;
  /** 1 = the first round. */
  round: number;
  /** The final place the game decides (its loser gets the next one); null for a game on the way. */
  place: number | null;
  a: BracketSlot;
  b: BracketSlot;
  /** Roster ids once the game is decided. */
  winner: number | null;
  loser: number | null;
  /** On the road to the title: its winner can still be champion. */
  title: boolean;
}

export interface PlayoffBracket {
  /** By round, then id. */
  games: BracketGame[];
  rounds: number;
  /** Every playoff team, best seed first (the byes in match order, then the rest in the order given). */
  teams: number[];
  /** The teams that sit out the first round. */
  byes: number[];
}

const rosterId = (value: unknown): number | null => {
  const n = Number(value);
  return value != null && Number.isInteger(n) && n > 0 ? n : null;
};

/**
 * Reads Sleeper's winners bracket. `standingsOrder`: every roster, best record first, for the seeds of the teams
 * that play the first round. Null when it can't be played from: empty, a first round without its teams, no final,
 * or a team that isn't one of `standingsOrder`'s rosters.
 */
export function readBracket(
  matches: readonly BracketMatch[] | null | undefined,
  standingsOrder: readonly number[],
): PlayoffBracket | null {
  const ids = new Set<number>();
  const games: BracketGame[] = [];
  for (const match of matches ?? []) {
    const id = rosterId(match?.m);
    const round = rosterId(match?.r);
    if (id == null || round == null || ids.has(id)) continue;
    ids.add(id);
    const place = rosterId(match.p);
    games.push({
      id, round, place, title: false,
      a: { kind: "open" }, b: { kind: "open" },
      winner: rosterId(match.w), loser: rosterId(match.l),
    });
  }
  if (!games.length) return null;
  const byId = new Map(games.map((game) => [game.id, game]));
  const slotOf = (team: unknown, from: BracketMatch["t1_from"]): BracketSlot => {
    const known = rosterId(team);
    if (known != null) return { kind: "team", team: known };
    const w = rosterId(from?.w);
    if (w != null && byId.has(w)) return { kind: "from", game: w, take: "w" };
    const l = rosterId(from?.l);
    if (l != null && byId.has(l)) return { kind: "from", game: l, take: "l" };
    return { kind: "open" };
  };
  for (const match of matches ?? []) {
    const game = byId.get(rosterId(match?.m) ?? -1);
    if (!game || game.round !== rosterId(match?.r)) continue;
    game.a = slotOf(match.t1, match.t1_from);
    game.b = slotOf(match.t2, match.t2_from);
  }
  games.sort((x, y) => x.round - y.round || x.id - y.id);

  const firstRound = games.filter((game) => game.round === 1);
  if (!firstRound.length || firstRound.some((game) => game.a.kind !== "team" || game.b.kind !== "team")) return null;
  const rounds = games[games.length - 1].round;
  const final = games.filter((game) => game.place === 1).pop();
  if (!final) return null;

  // The road to the title, from the final back. A game is on it when a title game takes its winner, or when the
  // next round has a title game with a side that isn't a link (a bye team, or a re-seeded slot) and no game at all
  // takes its winner. A game whose winner goes on to a placement game isn't.
  final.title = true;
  const winnerTaken = new Set<number>();
  for (const game of games) for (const slot of [game.a, game.b]) if (slot.kind === "from" && slot.take === "w") winnerTaken.add(slot.game);
  for (let round = final.round; round > 1; round--) {
    const titleGames = games.filter((game) => game.round === round && game.title);
    const unlinked = titleGames.some((game) => game.a.kind !== "from" || game.b.kind !== "from");
    for (const game of titleGames) {
      for (const slot of [game.a, game.b]) if (slot.kind === "from" && slot.take === "w") byId.get(slot.game)!.title = true;
    }
    if (unlinked) {
      for (const game of games) {
        if (game.round === round - 1 && game.place == null && !winnerTaken.has(game.id)) game.title = true;
      }
    }
  }

  // Seeds: the teams that sit out the first round, in match order, then the rest by the standings.
  const inFirstRound = new Set<number>();
  for (const game of firstRound) for (const slot of [game.a, game.b]) if (slot.kind === "team") inFirstRound.add(slot.team);
  const byes: number[] = [];
  for (const game of games) {
    for (const slot of [game.a, game.b]) {
      if (slot.kind === "team" && !inFirstRound.has(slot.team) && !byes.includes(slot.team)) byes.push(slot.team);
    }
  }
  const place = new Map(standingsOrder.map((id, index) => [id, index]));
  const rest = [...inFirstRound].sort((x, y) => (place.get(x) ?? Infinity) - (place.get(y) ?? Infinity) || x - y);
  const teams = [...byes, ...rest];
  if (teams.some((team) => !place.has(team))) return null;
  return { games, rounds, teams, byes };
}

/**
 * Decides the games Sleeper hasn't settled yet whose week is over, from that week's scores: the week rolls over
 * before Sleeper writes the winners in. `pointsOf(round, team)`: the team's points in that round's week, null when
 * the week isn't over or the score isn't in hand. A tie or a missing score leaves the game undecided. Returns the
 * same bracket when nothing changed.
 */
export function settleFromScores(
  bracket: PlayoffBracket,
  pointsOf: (round: number, team: number) => number | null,
): PlayoffBracket {
  const games = bracket.games.map((game) => ({ ...game }));
  const byId = new Map(games.map((game) => [game.id, game]));
  const teamOf = (slot: BracketSlot): number | null => {
    if (slot.kind === "team") return slot.team;
    if (slot.kind === "open") return null;
    const source = byId.get(slot.game);
    return (slot.take === "w" ? source?.winner : source?.loser) ?? null;
  };
  let changed = false;
  for (const game of games) {
    if (game.winner != null) continue;
    const a = teamOf(game.a);
    const b = teamOf(game.b);
    if (a == null || b == null) continue;
    const aPoints = pointsOf(game.round, a);
    const bPoints = pointsOf(game.round, b);
    if (aPoints == null || bPoints == null || aPoints === bPoints) continue;
    game.winner = aPoints > bPoints ? a : b;
    game.loser = aPoints > bPoints ? b : a;
    changed = true;
  }
  return changed ? { ...bracket, games } : bracket;
}

/** Where a walk of the bracket stands: each game's two teams as they were resolved, and its result. */
export interface BracketWalk {
  teams: Map<number, readonly [number | null, number | null]>;
  winner: Map<number, number | null>;
  loser: Map<number, number | null>;
}

interface WalkState extends BracketWalk {
  /** A re-seeded round's teams, per game and side, once that round is reached. */
  filled: Map<number, [number | null, number | null]>;
  filledRounds: Set<number>;
}

/**
 * Walks the bracket in order, keeping every decided game and asking `pick` for the rest: the ways the game can go,
 * each a winner and its chance. One way plays the bracket out (`done` is called once); two ways with their chances
 * walks every result (`done` once per result, with the chance of it). A game with one team known is a walkover; one
 * with neither is skipped. `titleOnly`: only the games on the road to the title.
 */
export function walkBracket(
  bracket: PlayoffBracket,
  pick: (game: BracketGame, a: number, b: number) => ReadonlyArray<readonly [winner: number, chance: number]>,
  done: (walk: BracketWalk, chance: number) => void,
  titleOnly = false,
): void {
  const games = titleOnly ? bracket.games.filter((game) => game.title) : bracket.games;
  const seed = new Map(bracket.teams.map((team, index) => [team, index]));
  const bySeed = (ids: Array<number | null | undefined>): number[] =>
    ids.filter((id): id is number => id != null).sort((x, y) => (seed.get(x) ?? Infinity) - (seed.get(y) ?? Infinity));

  /** Fills a round's open sides from the round before: the best team already there gets the worst seed coming. */
  const fillRound = (round: number, state: WalkState): void => {
    state.filledRounds.add(round);
    const here = games.filter((game) => game.round === round);
    const before = bracket.games.filter((game) => game.round === round - 1);
    const known = (slot: BracketSlot): number | null =>
      slot.kind === "team" ? slot.team
        : slot.kind === "from" ? (slot.take === "w" ? state.winner.get(slot.game) : state.loser.get(slot.game)) ?? null
        : null;
    const taken = new Set<number>();
    for (const game of here) for (const slot of [game.a, game.b]) { const team = known(slot); if (team != null) taken.add(team); }
    const free = (ids: Array<number | null | undefined>) => bySeed(ids).filter((id) => !taken.has(id));
    const assign = (list: BracketGame[], pools: number[][]): void => {
      const pool = (): number[] => pools.find((p) => p.length > 0) ?? [];
      const open = list.filter((game) => game.a.kind === "open" || game.b.kind === "open");
      const oneOpen = open.filter((game) => (game.a.kind === "open") !== (game.b.kind === "open"))
        .sort((x, y) => (seed.get(known(x.a.kind === "open" ? x.b : x.a) ?? -1) ?? Infinity) - (seed.get(known(y.a.kind === "open" ? y.b : y.a) ?? -1) ?? Infinity));
      for (const game of oneOpen) {
        const team = pool().pop() ?? null;
        state.filled.set(game.id, game.a.kind === "open" ? [team, null] : [null, team]);
      }
      for (const game of open.filter((g) => g.a.kind === "open" && g.b.kind === "open")) {
        const from = pool();
        state.filled.set(game.id, [from.shift() ?? null, from.pop() ?? null]);
      }
    };
    assign(here.filter((game) => game.title), [free(before.filter((g) => g.title).map((g) => state.winner.get(g.id)))]);
    if (!titleOnly) {
      assign(
        here.filter((game) => !game.title).sort((x, y) => (x.place ?? Infinity) - (y.place ?? Infinity) || x.id - y.id),
        [
          free(before.filter((g) => g.title).map((g) => state.loser.get(g.id))),
          free(before.filter((g) => !g.title).map((g) => state.winner.get(g.id))),
          free(before.filter((g) => !g.title).map((g) => state.loser.get(g.id))),
        ],
      );
    }
  };

  const step = (index: number, state: WalkState, chance: number): void => {
    if (index === games.length) { done(state, chance); return; }
    const game = games[index];
    const sideOf = (slot: BracketSlot, side: 0 | 1): number | null => {
      if (slot.kind === "team") return slot.team;
      if (slot.kind === "from") return (slot.take === "w" ? state.winner.get(slot.game) : state.loser.get(slot.game)) ?? null;
      if (!state.filledRounds.has(game.round)) fillRound(game.round, state);
      return state.filled.get(game.id)?.[side] ?? null;
    };
    const a = sideOf(game.a, 0);
    const b = sideOf(game.b, 1);
    const record = (into: WalkState, winner: number | null, loser: number | null): void => {
      into.teams.set(game.id, [a, b]);
      into.winner.set(game.id, winner);
      into.loser.set(game.id, loser);
    };
    if (game.winner != null) {
      record(state, game.winner, game.loser ?? (game.winner === a ? b : game.winner === b ? a : null));
      step(index + 1, state, chance);
      return;
    }
    if (a == null || b == null) {
      record(state, a ?? b, null);
      step(index + 1, state, chance);
      return;
    }
    const ways = pick(game, a, b);
    if (ways.length === 1) {
      record(state, ways[0][0], ways[0][0] === a ? b : a);
      step(index + 1, state, chance * ways[0][1]);
      return;
    }
    for (const [winner, share] of ways) {
      if (!(share > 0)) continue;
      const branch: WalkState = {
        teams: new Map(state.teams), winner: new Map(state.winner), loser: new Map(state.loser),
        filled: new Map(state.filled), filledRounds: new Set(state.filledRounds),
      };
      record(branch, winner, winner === a ? b : a);
      step(index + 1, branch, chance * share);
    }
  };
  step(0, { teams: new Map(), winner: new Map(), loser: new Map(), filled: new Map(), filledRounds: new Set() }, 1);
}

/** The final: the game that decides first place. */
export const bracketFinal = (bracket: PlayoffBracket): BracketGame =>
  bracket.games.filter((game) => game.place === 1).pop()!;

/**
 * Every playoff team's final place after a walk of the whole bracket, champion first. A placement game puts its
 * winner in its place and its loser in the next; teams no placement game covers follow, the ones that went
 * furthest first, then by seed.
 */
export function walkPlaces(bracket: PlayoffBracket, walk: BracketWalk): number[] {
  const placed = new Map<number, number>();
  for (const game of bracket.games) {
    if (game.place == null) continue;
    const winner = walk.winner.get(game.id);
    const loser = walk.loser.get(game.id);
    if (winner != null && !placed.has(winner)) placed.set(winner, game.place);
    if (loser != null && !placed.has(loser)) placed.set(loser, game.place + 1);
  }
  const lastRound = new Map<number, number>();
  for (const game of bracket.games) {
    for (const team of walk.teams.get(game.id) ?? []) if (team != null) lastRound.set(team, Math.max(lastRound.get(team) ?? 0, game.round));
  }
  const seed = new Map(bracket.teams.map((team, index) => [team, index]));
  return [...bracket.teams].sort((x, y) => {
    const px = placed.get(x);
    const py = placed.get(y);
    if (px != null || py != null) return (px ?? Infinity) - (py ?? Infinity);
    return (lastRound.get(y) ?? 0) - (lastRound.get(x) ?? 0) || (seed.get(x) ?? 0) - (seed.get(y) ?? 0);
  });
}

/**
 * Each playoff team's chance of the title from where the bracket stands, every result of the games left weighed by
 * `winChance(game, a, b)`, the chance `a` beats `b`. Teams that can't win it any more read 0.
 */
export function bracketTitleOdds(
  bracket: PlayoffBracket,
  winChance: (game: BracketGame, a: number, b: number) => number,
): Map<number, number> {
  const odds = new Map<number, number>(bracket.teams.map((team) => [team, 0]));
  const final = bracketFinal(bracket);
  walkBracket(bracket, (game, a, b) => {
    const p = Math.min(1, Math.max(0, winChance(game, a, b)));
    return [[a, p], [b, 1 - p]];
  }, (walk, chance) => {
    const champion = walk.winner.get(final.id);
    if (champion != null) odds.set(champion, (odds.get(champion) ?? 0) + chance);
  }, true);
  return odds;
}

export interface BracketStanding {
  /** The round being played: the first with a title game still to decide. Null once the final is decided. */
  round: number | null;
  champion: number | null;
  /** Teams that can still win the title (the champion alone once it is decided). */
  alive: Set<number>;
  /** The round a team was knocked out of the title in. */
  outRound: Map<number, number>;
}

/** A playoff team's place in the bracket in words, for the Simulator's team line (null: not a playoff team, or no
 *  bracket read). */
export function playoffStatusText(row: { playoffStatus?: "alive" | "out" | "champion"; playoffOutRound?: number }): string | null {
  if (row.playoffStatus === "champion") return "champion";
  if (row.playoffStatus === "alive") return "still in";
  if (row.playoffStatus === "out") return row.playoffOutRound ? `out in round ${row.playoffOutRound}` : "out";
  return null;
}

/** The user's team in a league's playoffs, for the league sidebar (2026-12-16). */
export type MyPlayoffStatus =
  | { kind: "alive"; round: number | null }
  | { kind: "champion" }
  | { kind: "out"; round: number | null }
  /** Not one of the winners bracket's teams. */
  | { kind: "missed" };

/**
 * Where the user's team stands in a league's winners bracket (the user, 12/16: "which teams are still alive in the
 * winners bracket and which are either not in the playoffs or already lost"). `rosters`: the league's rosters, for the
 * user's team and the standings that seed the first round. Null when the bracket can't be read or the user has no
 * team there. Read from the games Sleeper has settled: a round's results show once Sleeper writes them in.
 */
export function myPlayoffStatus(
  matches: readonly BracketMatch[] | null | undefined,
  rosters: ReadonlyArray<{ roster_id: number; owner_id?: string | null; co_owners?: readonly string[] | null; settings?: { wins?: number; fpts?: number; fpts_decimal?: number } | null }>,
  userId: string,
): MyPlayoffStatus | null {
  const mine = rosters.find((r) => String(r.owner_id) === userId || (r.co_owners ?? []).some((id) => String(id) === userId));
  if (!mine) return null;
  const points = (r: (typeof rosters)[number]) => Number(r.settings?.fpts || 0) + Number(r.settings?.fpts_decimal || 0) / 100;
  const order = [...rosters]
    .sort((a, b) => Number(b.settings?.wins || 0) - Number(a.settings?.wins || 0) || points(b) - points(a) || a.roster_id - b.roster_id)
    .map((r) => Number(r.roster_id));
  const bracket = readBracket(matches, order);
  if (!bracket) return null;
  const me = Number(mine.roster_id);
  if (!bracket.teams.includes(me)) return { kind: "missed" };
  const standing = bracketStanding(bracket);
  if (standing.champion === me) return { kind: "champion" };
  if (standing.alive.has(me)) return { kind: "alive", round: standing.round };
  return { kind: "out", round: standing.outRound.get(me) ?? null };
}

/** Why a team has no game that counts in a playoff week: a bye, not one of the bracket's teams, or its games that
 *  count are over (knocked out with no placement game left, out of the race a losers bracket is played for, or the
 *  playoffs are finished). */
export type NoPlayoffGame = "bye" | "missed" | "done";

/** A team's playoff week: a game that counts, or none and why. */
export type PlayoffWeekRead = { game: true } | { game: false; why: NoPlayoffGame };

type PlayoffLeague = { settings?: { playoff_week_start?: number | null; playoff_round_type?: number | null } | null } | null | undefined;

/**
 * Whether a team plays a game that counts in one bracket in `week` of its league's playoffs (2026-12-18). Read off
 * Sleeper's raw bracket, the winners' or the losers' (the two have the same shape). Checked on 49 leagues in week 15
 * of 2026: the winners-bracket teams in no game of the round were exactly the bye teams, each with no matchup that
 * week.
 *
 * Every game counts by default (the winners bracket: a placement game sets draft order). `titleOnly`: only the games
 * on the road to the bracket's final count (a losers bracket played for a pick: only its winner gets one), so a team
 * that has lost one of those is done whatever game it still has.
 *
 * Null = can't tell, and the lineup is read as always: before the playoffs, no bracket in hand, a first round without
 * its teams, a round whose teams Sleeper hasn't written in yet (the days after the week rolls over), or rounds of two
 * weeks (playoff_round_type 1 or 2: none of those leagues has them, so the round a week belongs to isn't worked out;
 * a team outside the bracket still reads "missed").
 */
export function playoffGameThisWeek(
  league: PlayoffLeague,
  matches: readonly BracketMatch[] | null | undefined,
  myRosterId: number,
  week: number,
  titleOnly = false,
): PlayoffWeekRead | null {
  const start = Number(league?.settings?.playoff_week_start || 15);
  if (!(week >= start) || !Array.isArray(matches)) return null;
  const games = matches
    .map((match) => ({ id: rosterId(match?.m), round: rosterId(match?.r), teams: [rosterId(match?.t1), rosterId(match?.t2)], loser: rosterId(match?.l) }))
    .filter((game): game is { id: number | null; round: number; teams: Array<number | null>; loser: number | null } => game.round != null);
  const first = games.filter((game) => game.round === 1);
  if (!first.length || first.some((game) => game.teams.includes(null))) return null;
  const me = Number(myRosterId);
  if (!games.some((game) => game.teams.includes(me))) return { game: false, why: "missed" };
  // The games on the road to the final (readBracket's `title`; the seeds don't matter to it, so any order does).
  let counts = (_id: number | null): boolean => true;
  if (titleOnly) {
    const teams = [...new Set(games.flatMap((game) => game.teams).filter((team): team is number => team != null))];
    const read = readBracket(matches, teams);
    if (!read) return null;
    const title = new Set(read.games.filter((game) => game.title).map((game) => game.id));
    counts = (id) => id != null && title.has(id);
    if (games.some((game) => counts(game.id) && game.loser === me)) return { game: false, why: "done" };
  }
  if (Number(league?.settings?.playoff_round_type || 0) !== 0) return null;
  const round = week - start + 1;
  const now = games.filter((game) => game.round === round);
  if (!now.length) return { game: false, why: "done" };
  const mine = now.find((game) => game.teams.includes(me));
  if (mine) return counts(mine.id) ? { game: true } : { game: false, why: "done" };
  if (now.some((game) => game.teams.includes(null))) return null;
  return { game: false, why: games.some((game) => game.round < round && game.teams.includes(me)) ? "done" : "bye" };
}

/**
 * Whether a copy of a bracket (the winners' or the losers') is behind `week` of the league's playoffs: a round already
 * played has a game with no winner, or the round being played has a game without both its teams. Such a copy can't
 * place a team that played the round before: its next game isn't written in (2026-12-23, the user alive in a
 * semifinal the app read as "can't tell": the copy in hand was from before round one was settled). The app asks
 * Sleeper again, and sooner, while this holds (useSimDataLoads). False where it can't be told: before the playoffs, no
 * bracket, rounds of two weeks.
 */
export function bracketBehindWeek(
  league: PlayoffLeague,
  matches: readonly BracketMatch[] | null | undefined,
  week: number,
): boolean {
  const start = Number(league?.settings?.playoff_week_start || 15);
  if (!(week >= start) || !Array.isArray(matches)) return false;
  if (Number(league?.settings?.playoff_round_type || 0) !== 0) return false;
  const round = week - start + 1;
  return matches.some((match) => {
    const r = rosterId(match?.r);
    if (r == null) return false;
    if (r < round) return rosterId(match.w) == null;
    return r === round && (rosterId(match.t1) == null || rosterId(match.t2) == null);
  });
}

/**
 * Whether the user's lineup counts in `week` of a league's playoffs. The user, 12/18: on a playoff bye "i do not have
 * to set a lineup", "same thing goes once eliminated", but "if i am in the winners bracket ... i need to set a lineup
 * if i have a game for example if i am in the 5th and 6th place game"; and the losers bracket "99% of the time ...
 * doesnt mean anything but everyonce in a while the winner of the losers bracket gets an extra pick".
 *
 * So: a winners-bracket team's lineup counts in a week it has a game there, a title game or a placement game alike. A
 * team outside the winners bracket has none to set, unless the league's losers bracket counts (`losers.counts`, the
 * user's switch per league: AppSettings.losersBracketLeagues): then it counts while the team can still win that
 * bracket. Null = can't tell (playoffGameThisWeek), and the lineup is read as always.
 */
export function playoffLineupWeek(
  league: PlayoffLeague,
  winners: readonly BracketMatch[] | null | undefined,
  losers: { counts: boolean; matches: readonly BracketMatch[] | null | undefined },
  myRosterId: number,
  week: number,
): PlayoffWeekRead | null {
  const inWinners = playoffGameThisWeek(league, winners, myRosterId, week);
  if (!inWinners || inWinners.game || inWinners.why !== "missed" || !losers.counts) return inWinners;
  return playoffGameThisWeek(league, losers.matches, myRosterId, week, true);
}

/** The user's winners-bracket game in a playoff week, for Gameday's board (2026-12-19). */
export interface WinnersBracketGame {
  /** On the road to the title: its winner is champion or plays on for it. False for a placement game. */
  title: boolean;
  /** "Championship", "Semifinal", "Quarterfinal", "5th place game" ... */
  label: string;
}

/**
 * The winners-bracket game the user's team plays in `week`, or null: no such game (a bye, out of the bracket, its
 * games over), or can't tell (playoffGameThisWeek's null: before the playoffs, the bracket not in hand, a round whose
 * teams Sleeper hasn't written in, rounds of two weeks). A placement game is one too (the user, 12/18: "the 5th and
 * 6th place game" counts), marked `title: false`.
 */
export function winnersBracketGameThisWeek(
  league: PlayoffLeague,
  matches: readonly BracketMatch[] | null | undefined,
  myRosterId: number,
  week: number,
): WinnersBracketGame | null {
  const read = playoffGameThisWeek(league, matches, myRosterId, week);
  if (!read?.game) return null;
  const me = Number(myRosterId);
  const round = week - Number(league?.settings?.playoff_week_start || 15) + 1;
  const mine = (matches ?? []).find((match) => rosterId(match?.r) === round && (rosterId(match?.t1) === me || rosterId(match?.t2) === me));
  if (!mine) return null;
  const place = rosterId(mine.p);
  if (place === 1) return { title: true, label: "Championship" };
  if (place != null) return { title: false, label: `${ordinal(place)} place game` };
  // The road to the title (readBracket's `title`; the seeds don't matter to it, so any order does).
  const teams = [...new Set((matches ?? []).flatMap((match) => [rosterId(match?.t1), rosterId(match?.t2)]).filter((team): team is number => team != null))];
  const bracket = readBracket(matches, teams);
  const game = bracket?.games.find((g) => g.id === rosterId(mine.m));
  if (!bracket || !game) return { title: true, label: `Playoff round ${round}` };
  // A game whose winner only goes on to a placement game is one too. Read off Sleeper's own links as well: once the
  // next round's teams are written in, readBracket sees teams there, not links, and can take such a game for a title game.
  const title = new Set(bracket.games.filter((g) => g.title).map((g) => g.id));
  const takers = (matches ?? []).filter((match) => rosterId(match?.t1_from?.w) === game.id || rosterId(match?.t2_from?.w) === game.id);
  const feedsPlacement = takers.length > 0 && !takers.some((match) => title.has(rosterId(match?.m) ?? -1));
  if (!game.title || feedsPlacement) return { title: false, label: "Placement game" };
  const toFinal = bracketFinal(bracket).round - round;
  return { title: true, label: toFinal === 1 ? "Semifinal" : toFinal === 2 ? "Quarterfinal" : `Playoff round ${round}` };
}

/** A week with no game that counts, in words. */
export function noPlayoffGameText(why: NoPlayoffGame): string {
  if (why === "bye") return "Playoff bye this week: no lineup to set";
  if (why === "missed") return "Missed the playoffs: no lineup to set";
  return "No playoff game left that counts: no lineup to set";
}

/** The sidebar's playoff mark in words, for its tooltip and screen readers. */
export function myPlayoffTitle(status: MyPlayoffStatus): string {
  switch (status.kind) {
    case "champion": return "Champion";
    case "alive": return status.round ? `Still alive in the playoffs: round ${status.round}` : "Still alive in the playoffs";
    case "out": return status.round ? `Out of the playoffs: lost in round ${status.round}` : "Out of the playoffs";
    case "missed": return "Missed the playoffs";
  }
}

/** Where the bracket stands on the games decided so far. */
export function bracketStanding(bracket: PlayoffBracket): BracketStanding {
  const final = bracketFinal(bracket);
  const alive = new Set<number>();
  bracketTitleOdds(bracket, () => 0.5).forEach((chance, team) => { if (chance > 0) alive.add(team); });
  const outRound = new Map<number, number>();
  for (const game of bracket.games) {
    if (game.title && game.loser != null && !alive.has(game.loser)) outRound.set(game.loser, game.round);
  }
  const open = bracket.games.filter((game) => game.title && game.winner == null);
  return { round: open.length ? open[0].round : null, champion: final.winner, alive, outRound };
}
