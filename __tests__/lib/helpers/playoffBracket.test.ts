import { describe, it, expect } from "vitest";
import {
  bracketFinal, bracketStanding, bracketTitleOdds, myPlayoffStatus, playoffStatusText, readBracket, settleFromScores, walkBracket, walkPlaces,
  type BracketWalk, type PlayoffBracket,
} from "@/lib/helpers/playoffBracket";
import type { BracketMatch } from "@/lib/helpers/money/payouts";

// The brackets below are Sleeper's own shapes, read off real leagues on 2026-12-09, with roster id = seed so a
// test reads plainly: six teams (match 1 is 4 v 5, match 2 is 6 v 3, the 1 and 2 seeds wait in matches 3 and 4),
// fixed (the second round linked to the first) and re-seeded (the second round left empty), and seven teams.

const fixed6 = (): BracketMatch[] => [
  { m: 1, r: 1, w: null, l: null, t1: 4, t2: 5 },
  { m: 2, r: 1, w: null, l: null, t1: 6, t2: 3 },
  { m: 3, r: 2, w: null, l: null, t1: 1, t2: null, t2_from: { w: 1 } },
  { m: 4, r: 2, w: null, l: null, t1: 2, t2: null, t2_from: { w: 2 } },
  { m: 5, r: 2, p: 5, w: null, l: null, t1: null, t2: null, t1_from: { l: 1 }, t2_from: { l: 2 } },
  { m: 6, r: 3, p: 1, w: null, l: null, t1: null, t2: null, t1_from: { w: 3 }, t2_from: { w: 4 } },
  { m: 7, r: 3, p: 3, w: null, l: null, t1: null, t2: null, t1_from: { l: 3 }, t2_from: { l: 4 } },
];

const reseed6 = (): BracketMatch[] => [
  { m: 1, r: 1, w: null, l: null, t1: 4, t2: 5 },
  { m: 2, r: 1, w: null, l: null, t1: 6, t2: 3 },
  { m: 3, r: 2, w: null, l: null, t1: 1, t2: null },
  { m: 4, r: 2, w: null, l: null, t1: 2, t2: null },
  { m: 5, r: 2, p: 5, w: null, l: null, t1: null, t2: null },
  { m: 6, r: 3, p: 1, w: null, l: null, t1: null, t2: null, t1_from: { w: 3 }, t2_from: { w: 4 } },
  { m: 7, r: 3, p: 3, w: null, l: null, t1: null, t2: null, t1_from: { l: 3 }, t2_from: { l: 4 } },
];

const fixed7 = (): BracketMatch[] => [
  { m: 1, r: 1, w: null, l: null, t1: 4, t2: 5 },
  { m: 2, r: 1, w: null, l: null, t1: 2, t2: 7 },
  { m: 3, r: 1, w: null, l: null, t1: 3, t2: 6 },
  { m: 4, r: 2, w: null, l: null, t1: 1, t2: null, t2_from: { w: 1 } },
  { m: 5, r: 2, w: null, l: null, t1: null, t2: null, t1_from: { w: 2 }, t2_from: { w: 3 } },
  { m: 6, r: 2, w: null, l: null, t1: null, t2: null, t1_from: { l: 2 }, t2_from: { l: 3 } },
  { m: 7, r: 3, p: 1, w: null, l: null, t1: null, t2: null, t1_from: { w: 4 }, t2_from: { w: 5 } },
  { m: 8, r: 3, p: 3, w: null, l: null, t1: null, t2: null, t1_from: { l: 4 }, t2_from: { l: 5 } },
  { m: 9, r: 3, p: 5, w: null, l: null, t1: null, t2: null, t1_from: { l: 1 }, t2_from: { w: 6 } },
];

const ORDER = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const read = (matches: BracketMatch[], order = ORDER): PlayoffBracket => readBracket(matches, order)!;
const decide = (matches: BracketMatch[], results: Record<number, [winner: number, loser: number]>): BracketMatch[] =>
  matches.map((match) => (results[match.m!] ? { ...match, w: results[match.m!][0], l: results[match.m!][1] } : match));
const titleGames = (bracket: PlayoffBracket) => bracket.games.filter((game) => game.title).map((game) => game.id);
const percent = (odds: Map<number, number>, teams: number[]) => teams.map((team) => Math.round((odds.get(team) ?? 0) * 1000) / 10);
/** Plays the bracket out with one rule for who wins, and hands back the walk. */
const playOut = (bracket: PlayoffBracket, winner: (a: number, b: number, gameId: number) => number): BracketWalk => {
  let out: BracketWalk | null = null;
  walkBracket(bracket, (game, a, b) => [[winner(a, b, game.id), 1]], (walk) => { out = walk; });
  return out!;
};
const better = (a: number, b: number) => Math.min(a, b);
const worse = (a: number, b: number) => Math.max(a, b);

describe("readBracket", () => {
  it("six teams, fixed: the seeds, the byes and the road to the title", () => {
    const bracket = read(fixed6());
    expect(bracket.rounds).toBe(3);
    expect(bracket.byes).toEqual([1, 2]);
    expect(bracket.teams).toEqual([1, 2, 3, 4, 5, 6]);
    expect(titleGames(bracket)).toEqual([1, 2, 3, 4, 6]);
    expect(bracketFinal(bracket).id).toBe(6);
  });

  it("six teams, re-seeded: the unlinked second round is still on the road to the title, the 5th-place game isn't", () => {
    const bracket = read(reseed6());
    expect(bracket.byes).toEqual([1, 2]);
    expect(titleGames(bracket)).toEqual([1, 2, 3, 4, 6]);
  });

  it("seven teams: one bye, and the losers' game for 5th place is off the road", () => {
    const bracket = read(fixed7());
    expect(bracket.byes).toEqual([1]);
    expect(bracket.teams).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(titleGames(bracket)).toEqual([1, 2, 3, 4, 5, 7]);
  });

  it("the bye teams are the bracket's, in match order, whatever the standings say (a league with divisions)", () => {
    // By record roster 3 is ahead of roster 2 and 6 ahead of 5, but Sleeper gave roster 2 the second bye.
    const bracket = read(fixed6(), [1, 3, 2, 4, 6, 5, 7, 8]);
    expect(bracket.byes).toEqual([1, 2]);
    expect(bracket.teams).toEqual([1, 2, 3, 4, 6, 5]);
  });

  it("once a round is played Sleeper writes the teams in: they are read over the links", () => {
    const filled = decide(reseed6(), { 1: [5, 4], 2: [3, 6] }).map((match) =>
      match.m === 3 ? { ...match, t2: 5 } : match.m === 4 ? { ...match, t2: 3 } : match.m === 5 ? { ...match, t1: 4, t2: 6 } : match);
    const bracket = read(filled);
    expect(titleGames(bracket)).toEqual([1, 2, 3, 4, 6]);
    expect(percent(bracketTitleOdds(bracket, () => 0.5), [1, 2, 3, 4, 5, 6])).toEqual([25, 25, 25, 0, 25, 0]);
  });

  it("can't be played from: nothing, a first round without its teams, no final, a team that isn't a roster", () => {
    expect(readBracket(null, ORDER)).toBeNull();
    expect(readBracket([], ORDER)).toBeNull();
    expect(readBracket(fixed6().map((match) => (match.m === 1 ? { ...match, t2: null } : match)), ORDER)).toBeNull();
    expect(readBracket(fixed6().filter((match) => match.p !== 1), ORDER)).toBeNull();
    expect(readBracket(fixed6(), [1, 2, 3, 4, 5])).toBeNull();
  });
});

describe("bracketTitleOdds", () => {
  it("even teams: a bye halves the games to win", () => {
    expect(percent(bracketTitleOdds(read(fixed6()), () => 0.5), [1, 2, 3, 4, 5, 6])).toEqual([25, 25, 12.5, 12.5, 12.5, 12.5]);
    expect(percent(bracketTitleOdds(read(reseed6()), () => 0.5), [1, 2, 3, 4, 5, 6])).toEqual([25, 25, 12.5, 12.5, 12.5, 12.5]);
    expect(percent(bracketTitleOdds(read(fixed7()), () => 0.5), [1, 2, 3, 4, 5, 6, 7])).toEqual([25, 12.5, 12.5, 12.5, 12.5, 12.5, 12.5]);
  });

  it("adds up to 1 whatever the games' odds", () => {
    const odds = bracketTitleOdds(read(reseed6()), (_game, a, b) => (a < b ? 0.7 : 0.3));
    expect([...odds.values()].reduce((sum, chance) => sum + chance, 0)).toBeCloseTo(1, 10);
    expect(odds.get(1)!).toBeGreaterThan(odds.get(3)!);
  });

  it("a decided game stays decided: the loser reads 0 and the winner goes on", () => {
    const bracket = read(decide(fixed6(), { 1: [5, 4], 2: [3, 6] }));
    expect(percent(bracketTitleOdds(bracket, () => 0.5), [1, 2, 3, 4, 5, 6])).toEqual([25, 25, 25, 0, 25, 0]);
    const lastFour = read(decide(fixed6(), { 1: [5, 4], 2: [3, 6], 3: [5, 1], 4: [2, 3] }));
    expect(percent(bracketTitleOdds(lastFour, (_game, a) => (a === 5 ? 0.6 : 0.4)), [1, 2, 3, 4, 5, 6])).toEqual([0, 40, 0, 0, 60, 0]);
  });
});

describe("walkBracket", () => {
  it("fixed: the 1 seed gets the 4 v 5 winner however 6 v 3 goes", () => {
    const upsets = playOut(read(fixed6()), (a, b, id) => (id <= 2 ? worse(a, b) : better(a, b)));
    expect(upsets.teams.get(3)).toEqual([1, 5]);
    expect(upsets.teams.get(4)).toEqual([2, 6]);
  });

  it("re-seeded: the best seed left plays the worst", () => {
    const bracket = read(reseed6());
    // 5 and 6 win: the 1 seed draws the 6, the 2 seed the 5.
    const upsets = playOut(bracket, (a, b, id) => (id <= 2 ? worse(a, b) : better(a, b)));
    expect(upsets.teams.get(3)).toEqual([1, 6]);
    expect(upsets.teams.get(4)).toEqual([2, 5]);
    // 4 and 3 win: the 1 seed draws the 4, the 2 seed the 3.
    const chalk = playOut(bracket, better);
    expect(chalk.teams.get(3)).toEqual([1, 4]);
    expect(chalk.teams.get(4)).toEqual([2, 3]);
    // The first round's losers play for 5th.
    expect([...chalk.teams.get(5)!].sort()).toEqual([5, 6]);
  });

  it("the places: the placement games', every playoff team once", () => {
    const bracket = read(fixed6());
    const walk = playOut(bracket, better);
    // 1 beats 2 in the final, 3 beats 4 for third, 5 beats 6 for fifth.
    expect(walkPlaces(bracket, walk)).toEqual([1, 2, 3, 4, 5, 6]);
    const seven = read(fixed7());
    // Seven teams: 5th place is the 4 v 5 loser against the winner of the other two losers; the last one is 7th.
    expect(walkPlaces(seven, playOut(seven, better))).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(walkPlaces(seven, playOut(seven, worse)).length).toBe(7);
    expect(new Set(walkPlaces(seven, playOut(seven, worse))).size).toBe(7);
  });

  it("keeps the games already decided and plays only the rest", () => {
    const bracket = read(decide(fixed6(), { 1: [5, 4], 2: [3, 6], 5: [6, 4] }));
    const asked: number[] = [];
    const walk = playOut(bracket, (a, b, id) => { asked.push(id); return better(a, b); });
    expect(asked).toEqual([3, 4, 6, 7]);
    expect(walk.teams.get(3)).toEqual([1, 5]);
    expect(walkPlaces(bracket, walk)).toEqual([1, 2, 3, 5, 6, 4]);
  });
});

describe("bracketStanding", () => {
  it("before a game: the first round, everyone alive", () => {
    const standing = bracketStanding(read(fixed6()));
    expect(standing.round).toBe(1);
    expect(standing.champion).toBeNull();
    expect([...standing.alive].sort()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(standing.outRound.size).toBe(0);
  });

  it("after the first round: the losers are out, in round 1", () => {
    const standing = bracketStanding(read(decide(fixed6(), { 1: [5, 4], 2: [3, 6] })));
    expect(standing.round).toBe(2);
    expect([...standing.alive].sort()).toEqual([1, 2, 3, 5]);
    expect([...standing.outRound]).toEqual([[4, 1], [6, 1]]);
  });

  it("a team still playing for third place is out of the title all the same", () => {
    const standing = bracketStanding(read(decide(fixed6(), { 1: [5, 4], 2: [3, 6], 3: [1, 5], 4: [3, 2] })));
    expect(standing.round).toBe(3);
    expect([...standing.alive].sort()).toEqual([1, 3]);
    expect(standing.outRound.get(5)).toBe(2);
    expect(standing.outRound.get(2)).toBe(2);
  });

  it("the final decided: a champion, nothing left to play", () => {
    const standing = bracketStanding(read(decide(fixed6(), { 1: [5, 4], 2: [3, 6], 3: [1, 5], 4: [3, 2], 5: [4, 6], 6: [3, 1], 7: [2, 5] })));
    expect(standing.round).toBeNull();
    expect(standing.champion).toBe(3);
    expect([...standing.alive]).toEqual([3]);
    expect(standing.outRound.get(1)).toBe(3);
  });
});

describe("playoffStatusText", () => {
  it("says still in, out and in which round, or champion; nothing for a team that missed the playoffs", () => {
    expect(playoffStatusText({ playoffStatus: "alive" })).toBe("still in");
    expect(playoffStatusText({ playoffStatus: "out", playoffOutRound: 2 })).toBe("out in round 2");
    expect(playoffStatusText({ playoffStatus: "out" })).toBe("out");
    expect(playoffStatusText({ playoffStatus: "champion" })).toBe("champion");
    expect(playoffStatusText({})).toBeNull();
  });
});

describe("settleFromScores", () => {
  const scores = (byRound: Record<number, Record<number, number>>) => (round: number, team: number) => byRound[round]?.[team] ?? null;

  it("decides a round Sleeper hasn't written the winners of, from that week's points", () => {
    const bracket = settleFromScores(read(fixed6()), scores({ 1: { 4: 101.5, 5: 130, 6: 90, 3: 120 } }));
    expect(bracket.games.find((game) => game.id === 1)).toMatchObject({ winner: 5, loser: 4 });
    expect(bracket.games.find((game) => game.id === 2)).toMatchObject({ winner: 3, loser: 6 });
    expect(bracket.games.find((game) => game.id === 3)!.winner).toBeNull();
    expect(bracketStanding(bracket).round).toBe(2);
  });

  it("follows the links: two rounds behind are both decided", () => {
    const bracket = settleFromScores(read(fixed6()), scores({
      1: { 4: 100, 5: 130, 6: 90, 3: 120 },
      2: { 1: 150, 5: 140, 2: 99, 3: 125, 4: 80, 6: 85 },
    }));
    expect(bracket.games.find((game) => game.id === 3)).toMatchObject({ winner: 1, loser: 5 });
    expect(bracket.games.find((game) => game.id === 4)).toMatchObject({ winner: 3, loser: 2 });
    expect(bracket.games.find((game) => game.id === 5)).toMatchObject({ winner: 6, loser: 4 });
    expect([...bracketStanding(bracket).alive].sort()).toEqual([1, 3]);
  });

  it("a tie, a missing score or a game already decided is left alone", () => {
    const start = read(decide(fixed6(), { 1: [4, 5] }));
    const same = settleFromScores(start, scores({ 1: { 4: 90, 5: 130, 6: 100, 3: 100 } }));
    expect(same).toBe(start);
    const partial = settleFromScores(start, scores({ 1: { 6: 100 } }));
    expect(partial).toBe(start);
  });
});

describe("myPlayoffStatus (the league sidebar's playoff mark, 12/16)", () => {
  // Twelve rosters, roster id = seed: the user's team is `mine`; the rest belong to others.
  const rosters = (mine: number) => ORDER.map((id) => ({
    roster_id: id,
    owner_id: id === mine ? "me" : `owner${id}`,
    co_owners: null,
    settings: { wins: 20 - id, fpts: 1500 - id * 10 },
  }));

  it("a bye team and a first-round team are alive before a game is played; a team outside the bracket missed", () => {
    expect(myPlayoffStatus(fixed6(), rosters(1), "me")).toEqual({ kind: "alive", round: 1 });
    expect(myPlayoffStatus(fixed6(), rosters(5), "me")).toEqual({ kind: "alive", round: 1 });
    expect(myPlayoffStatus(fixed6(), rosters(9), "me")).toEqual({ kind: "missed" });
  });

  it("a first-round loser is out in round 1, even with a 5th-place game left; the winner is alive in round 2", () => {
    const afterRound1 = decide(fixed6(), { 1: [4, 5], 2: [3, 6] });
    expect(myPlayoffStatus(afterRound1, rosters(5), "me")).toEqual({ kind: "out", round: 1 });
    expect(myPlayoffStatus(afterRound1, rosters(4), "me")).toEqual({ kind: "alive", round: 2 });
  });

  it("works on a re-seeded bracket, and the final's winner is champion, its loser out in round 3", () => {
    const done = decide(reseed6(), { 1: [4, 5], 2: [3, 6], 3: [1, 4], 4: [2, 3], 6: [2, 1] });
    expect(myPlayoffStatus(done, rosters(2), "me")).toEqual({ kind: "champion" });
    expect(myPlayoffStatus(done, rosters(1), "me")).toEqual({ kind: "out", round: 3 });
  });

  it("finds a team the user co-owns; null when the user has no team or the bracket can't be read", () => {
    const shared = rosters(0).map((r) => (r.roster_id === 3 ? { ...r, co_owners: ["me"] } : r));
    expect(myPlayoffStatus(fixed6(), shared, "me")).toEqual({ kind: "alive", round: 1 });
    expect(myPlayoffStatus(fixed6(), rosters(0), "me")).toBeNull();
    expect(myPlayoffStatus([], rosters(1), "me")).toBeNull();
  });
});
