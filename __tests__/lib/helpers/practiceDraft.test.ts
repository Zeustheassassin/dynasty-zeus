// Practice draft plan P1 (2026-12-12): the practice room. The user, 12/12: "add the practice mock drafts idea i love it
// and it will help me see exactlly how the entire system will work and if it works as effectivly as a i hope it will."
// And on the room's picks: "can we put a little bit of variance in the computers decisions? Like have them chose from
// the top 3 choices etc". A practice startup is shaped like one of Sleeper's, the other teams are drawn from the fitted
// room model one pick at a time, and the same seed and the same picks of his give the same room.

import { describe, it, expect } from "vitest";
import {
  LOOSE_REACHES, PRACTICE_PREFIX, PRACTICE_REACH_MODEL, TIGHT_TOP_REST, isPracticeDraftId, pickSeed, practiceBack, practiceClock, practiceDraftId,
  practiceListedDraft, practiceOdds, practiceOrder, practicePool, practiceRestart, practiceRoom, practiceRun, practiceSetup, practiceSleeperPicks,
  practiceStart, practiceTake, practiceTradedPicks, reachShare, tightTop, practiceMovePick, practiceMovePicks,
  practiceReplayPicks, practiceRoomRun, practiceSession, practiceSetupForLeague, practiceSinceMine, readPracticeSession, realSeat,
  type PracticeKicker, type PracticeOptions, type PracticePlayer, type PracticePool, type PracticeReachModel, type PracticeSetupInput, type PracticeState,
} from "@/lib/helpers/practiceDraft";
import { draftPickOrder, type ListedDraft } from "@/lib/helpers/myDrafts";
import { readStartup } from "@/lib/helpers/startupClass";
import { MARKET_BOARD } from "@/lib/helpers/startupMarketBoard";
import type { StartupPoolRow } from "@/lib/helpers/startupPool";
import { roomReach, roomTeamsFromPicks, type StartupRoomModel } from "@/lib/helpers/startupRoom";

/** Models with round numbers, so a test doesn't move when a fit is run again. */
const M: StartupRoomModel = {
  adpShare: 0.7, reach: [12, 2], outside: 0.06, depthPower: 0.5, rank: -0.7, logRank: -0.4,
  need: { QB: [1.4, 1.3, 0, -0.2, -0.1], RB: [0.2, 0.25, 0, -0.6, -0.8, -0.75, -0.9], WR: [0.65, 0.4, 0, -0.35, -0.55, -0.75, -0.9], TE: [1.2, 0, -0.25, -0.55] },
  run: 0.25, age: 0.06, late: 0, posAge: { QB: 27.5, RB: 25.2, WR: 25.4, TE: 26.1 }, pick: { base: 1.5, have: 0.5, lean: 0 },
  fitted: { at: "test", drafts: 0, picks: 0 },
};
const R: PracticeReachModel = {
  far: [-1.4, -0.25], pos: { QB: 1, RB: 0.3, WR: 0, TE: 0.9 }, team: 0.8, byDepth: [[10, 2], [100, 0.5], [300, 1.5]], pickTaste: 0,
  fitted: { at: "test", drafts: 0, picks: 0 },
};
const OPTS: PracticeOptions = { model: M, reach: R };
const SLOTS = { QB: 2, RB: 2, WR: 2, TE: 1 };
const POS = ["QB", "RB", "WR", "TE"];
/** Player i (1 = the room's first), usually taken at pick i. */
const player = (i: number, over: Partial<PracticePlayer> = {}): PracticePlayer => ({
  key: `p${i}`, playerId: `p${i}`, name: `Player Number${i}`, pos: POS[(i - 1) % 4], team: "KC", age: 22 + (i % 9), usual: i, ...over,
});
const kicker = (n: number, usual: number): PracticeKicker => ({ key: `pick:${Math.ceil(n / 12)}.${String(((n - 1) % 12) + 1).padStart(2, "0")}`, n, name: `Rookie pick ${n}`, usual });
const POOL: PracticePool = { players: Array.from({ length: 400 }, (_, i) => player(i + 1)), kickers: [] };
/** The same players with 24 rookie picks, the first usually gone at pick 12 and one every seventh pick after. */
const KICKER_POOL: PracticePool = { players: POOL.players.map((p) => ({ ...p, usual: p.usual + 0.5 })), kickers: Array.from({ length: 24 }, (_, i) => kicker(i + 1, 12 + 7 * i)) };

const setupOf = (over: Partial<PracticeSetupInput> = {}) => practiceSetup({
  seed: 7, leagueId: "L1", season: "2027", teams: 12, rounds: 25, kind: "rookies", slots: SLOTS, seat: 5, myRosterId: 3,
  rosterIds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], ...over,
});
const started = (over: Partial<PracticeSetupInput> = {}): PracticeState => practiceStart(setupOf(over));
/** His pick: the best left on the room's board. */
const takeBest = (state: PracticeState, pool: PracticePool = POOL): PracticeState => {
  const gone = new Set(state.picks.map((p) => p.key));
  const best = [...pool.players].sort((a, b) => a.usual - b.usual).find((p) => !gone.has(p.key))!;
  const r = practiceTake(state, pool, best.key, OPTS);
  if (!r.ok) throw new Error(r.why);
  return r.state;
};
/** A whole practice with him taking the room's best left at each of his picks. */
const playOut = (state: PracticeState, pool: PracticePool = POOL, opts: PracticeOptions = OPTS): PracticeState => {
  let s = state;
  for (;;) {
    s = practiceRun(s, pool, { to: "mine", ...opts });
    if (practiceClock(s).done) return s;
    s = takeBest(s, pool);
  }
};

describe("a practice startup is shaped like one of Sleeper's", () => {
  it("puts his roster in the seat he asks for and the other rosters in the other columns, in their order", () => {
    const s = setupOf({ seat: 5, myRosterId: 3 });
    expect(s.seats["5"]).toBe(3);
    expect(Object.values(s.seats).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect([s.seats["1"], s.seats["2"], s.seats["3"], s.seats["4"], s.seats["6"]]).toEqual([1, 2, 4, 5, 6]);
    // No rosters given: 1 to teams, his the first, column 1.
    const plain = practiceSetup({ seed: 1, leagueId: "L", season: "2027", teams: 10, rounds: 20, kind: "kickers", slots: SLOTS });
    expect(plain.myRosterId).toBe(1);
    expect(plain.seats["1"]).toBe(1);
    expect(Object.keys(plain.seats)).toHaveLength(10);
    expect(plain.variance).toBe("real");
  });

  it("takes a real startup's own order as it is", () => {
    const slotToRoster = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [String(i + 1), 12 - i]));
    const s = setupOf({ slotToRoster, myRosterId: 4, seat: 1 });
    expect(s.seats).toEqual(slotToRoster);
    expect(s.myRosterId).toBe(4);
    // An order that doesn't name every column is not used.
    expect(setupOf({ slotToRoster: { "1": 9 }, seat: 2 }).seats["2"]).toBe(3);
  });

  it("snakes, with or without a third round reversal, and follows a pick that has changed hands", () => {
    const snake = practiceOrder(setupOf({ seat: 1 }));
    expect(snake).toHaveLength(300);
    const mineOf = (order: typeof snake) => order.filter((p) => p.ownerRosterId === 3).slice(0, 4).map((p) => p.pickNo);
    expect(mineOf(snake)).toEqual([1, 24, 25, 48]);
    // Third round reversal: round 3 runs like round 2.
    expect(mineOf(practiceOrder(setupOf({ seat: 1, reversalRound: 3 })))).toEqual([1, 24, 36, 37]);
    // Roster 1 (column 2) has given him its second-round pick.
    const traded = setupOf({ seat: 1, trades: [{ round: 2, rosterId: 1, ownerId: 3 }] });
    expect(mineOf(practiceOrder(traded))).toEqual([1, 23, 24, 25]);
    expect(practiceTradedPicks(traded)).toEqual([{ season: "2027", round: 2, roster_id: 1, previous_owner_id: 1, owner_id: 3 }]);
  });

  it("reads as a draft under way to everything that reads Sleeper's, under an id no real draft has", () => {
    const state = started();
    const draft = practiceListedDraft(state);
    expect(draft.status).toBe("drafting");
    expect(draft.type).toBe("snake");
    expect(draft.settings).toMatchObject({ teams: 12, rounds: 25, reversal_round: 0 });
    expect(draft.draft_id).toBe(practiceDraftId(state.setup));
    expect(draft.draft_id.startsWith(PRACTICE_PREFIX)).toBe(true);
    expect(isPracticeDraftId(draft.draft_id)).toBe(true);
    expect(isPracticeDraftId("1332557011031707648")).toBe(false);
    expect(isPracticeDraftId(null)).toBe(false);
    // The startup screens' own read of who holds each pick gives the practice's order.
    expect(draftPickOrder(draft, [], practiceTradedPicks(state.setup))).toEqual(practiceOrder(state.setup));
  });
});

describe("who is on the clock", () => {
  it("counts the picks to his next one, and his picks still to make", () => {
    const clock = practiceClock(started({ seat: 5 }));
    expect(clock).toMatchObject({ done: false, mine: false, myNextIn: 4, made: 0, total: 300 });
    expect(clock.pick).toMatchObject({ pickNo: 1, slot: "1.01", draftSlot: 1 });
    expect(clock.myPicks).toHaveLength(25);
    expect(clock.myPicks[0].pickNo).toBe(5);
    expect(practiceClock(started({ seat: 1 }))).toMatchObject({ mine: true, myNextIn: 0 });
  });
});

describe("one pick of the room", () => {
  const room = (over: Partial<Parameters<typeof practiceRoom>[0]> = {}) => practiceRoom({ seed: 11, pool: POOL, teams: 12, slots: SLOTS, model: M, reach: R, ...over });

  it("gives everyone who can go a chance: the window by the fitted weights, the rest as a reach", () => {
    const odds = room().odds(30, 4);
    expect(odds.reduce((s, o) => s + o.chance, 0)).toBeCloseTo(1, 9);
    const window = roomReach(M, 30);
    expect(odds.filter((o) => !o.far)).toHaveLength(window);
    expect(odds.filter((o) => o.far)).toHaveLength(400 - window);
    expect(odds.every((o, i) => o.place === i + 1)).toBe(true);
    // The share of picks that reach is the model's, by depth.
    expect(odds.filter((o) => o.far).reduce((s, o) => s + o.chance, 0)).toBeCloseTo(reachShare(M.outside, R, 30), 9);
    // A reach is likeliest just past the window, and a quarterback's odds there beat a receiver's beside him.
    const far = odds.filter((o) => o.far);
    expect(far[0].chance).toBeGreaterThan(far[40].chance);
    const posOf = (key: string) => POOL.players.find((p) => p.key === key)!.pos;
    const qb = far.findIndex((o) => posOf(o.key) === "QB"), wr = far.findIndex((o) => posOf(o.key) === "WR");
    expect(Math.abs(qb - wr)).toBeLessThanOrEqual(3);
    expect(far[qb].chance).toBeGreaterThan(1.5 * far[wr].chance);
  });

  it("draws by those chances", () => {
    const r = room();
    const odds = r.odds(1, 1);
    const tally = new Map<string, number>();
    const N = 6000;
    let far = 0;
    for (let seed = 1; seed <= N; seed++) {
      const c = practiceRoom({ seed, pool: POOL, teams: 12, slots: SLOTS, model: M, reach: R }).draw(1, 1)!;
      tally.set(c.key, (tally.get(c.key) ?? 0) + 1);
      if (c.far) far++;
    }
    for (const o of odds.slice(0, 5)) {
      const se = Math.sqrt(o.chance * (1 - o.chance) / N);
      expect(Math.abs((tally.get(o.key) ?? 0) / N - o.chance)).toBeLessThan(4 * se);
    }
    const share = reachShare(M.outside, R, 1);
    expect(Math.abs(far / N - share)).toBeLessThan(4 * Math.sqrt(share * (1 - share) / N));
  });

  it("is seeded: the same seed and pick draw the same player, whatever was drawn before", () => {
    expect(room().draw(17, 2)).toEqual(room().draw(17, 2));
    const a = room();
    a.draw(3, 1);
    a.draw(9, 1);
    expect(a.draw(17, 2)).toEqual(room().draw(17, 2));
    expect(pickSeed(11, 17)).not.toBe(pickSeed(11, 18));
    expect(pickSeed(11, 17)).not.toBe(pickSeed(12, 17));
  });

  it("a team short at a position takes it more often, as the forecast's room does", () => {
    const r = room({ reach: { ...R, byDepth: [[1, 0]] } });
    // Roster 1 has three quarterbacks, roster 2 none.
    for (const key of ["p1", "p5", "p9"]) r.apply(1, key);
    const qbShare = (rosterId: number) => r.odds(40, rosterId).filter((o) => POOL.players.find((p) => p.key === o.key)!.pos === "QB").reduce((s, o) => s + o.chance, 0);
    expect(qbShare(2)).toBeGreaterThan(2 * qbShare(1));
  });

  it("takes nobody twice, and says why a pick can't be made", () => {
    const r = room();
    expect(r.blocked("p1")).toBeNull();
    expect(r.apply(1, "p1")).toBe(true);
    expect(r.apply(2, "p1")).toBe(false);
    expect(r.blocked("p1")).toMatch(/already taken/);
    expect(r.blocked("nobody")).toMatch(/pool/);
    expect(r.playersLeft()).toBe(399);
    expect(r.team(1).counts).toEqual([1, 0, 0, 0]);
    expect(r.odds(2, 2).some((o) => o.key === "p1")).toBe(false);
  });

  it("the share of reaches follows the depth: a line between the points, level past the ends", () => {
    expect(reachShare(0.06, R, 1)).toBeCloseTo(0.12, 9);
    expect(reachShare(0.06, R, 10)).toBeCloseTo(0.12, 9);
    expect(reachShare(0.06, R, 55)).toBeCloseTo(0.06 * 1.25, 9);
    expect(reachShare(0.06, R, 100)).toBeCloseTo(0.03, 9);
    expect(reachShare(0.06, R, 999)).toBeCloseTo(0.09, 9);
    expect(reachShare(0.06, { byDepth: [] }, 50)).toBeCloseTo(0.06, 9);
    expect(reachShare(0.9, R, 1)).toBe(0.5);
  });
});

describe("how much the room strays", () => {
  it("his numbers: the top 3 left through round 3, then 4, 5, 7, and about 11 the rest of the way", () => {
    expect([1, 3, 4, 6, 7, 9, 10, 12, 13, 30].map(tightTop)).toEqual([3, 3, 4, 4, 5, 5, 7, 7, TIGHT_TOP_REST, TIGHT_TOP_REST]);
  });

  it("a tight room never goes past his numbers and never reaches", () => {
    const done = practiceRun(started({ variance: "tight" }), POOL, { to: "end", seat: "room", ...OPTS });
    expect(done.picks).toHaveLength(300);
    for (const p of done.picks) {
      expect(p.far).toBe(false);
      expect(p.place!).toBeLessThanOrEqual(tightTop(Math.ceil(p.pickNo / 12)));
    }
  });

  it("a room like a real one reaches past the window now and then, a loose one about twice as often and further from the board", () => {
    const play = (variance: "real" | "loose") => [1, 2, 3, 4, 5, 6].flatMap((seed) => practiceRun(started({ variance, seed }), POOL, { to: "end", seat: "room", ...OPTS }).picks);
    const real = play("real"), loose = play("loose");
    const farShare = (ps: typeof real) => ps.filter((p) => p.far).length / ps.length;
    const expected = real.reduce((s, p) => s + reachShare(M.outside, R, p.pickNo), 0) / real.length;
    expect(farShare(real)).toBeGreaterThan(0.6 * expected);
    expect(farShare(real)).toBeLessThan(1.5 * expected);
    expect(farShare(loose) / farShare(real)).toBeGreaterThan(0.7 * LOOSE_REACHES);
    for (const p of real) expect(p.far).toBe(p.place! > roomReach(M, p.pickNo));
    const meanPlace = (ps: typeof real) => ps.filter((p) => !p.far).reduce((s, p) => s + p.place!, 0) / ps.filter((p) => !p.far).length;
    expect(meanPlace(loose)).toBeGreaterThan(meanPlace(real));
  });
});

describe("a practice draft", () => {
  it("plays the room up to his pick and waits for him", () => {
    const at = practiceRun(started({ seat: 5 }), POOL, { to: "mine", ...OPTS });
    expect(at.picks.map((p) => p.pickNo)).toEqual([1, 2, 3, 4]);
    expect(at.picks.every((p) => p.by === "room")).toBe(true);
    expect(practiceClock(at)).toMatchObject({ mine: true, myNextIn: 0 });
    // Nothing more happens until he picks.
    expect(practiceRun(at, POOL, { to: "mine", ...OPTS })).toBe(at);
    expect(practiceRun(at, POOL, { to: "end", ...OPTS })).toBe(at);
    // One pick at a time.
    expect(practiceRun(started({ seat: 5 }), POOL, { to: "one", ...OPTS }).picks).toHaveLength(1);
  });

  it("his pick: any player still there, only on his turn", () => {
    const fresh = started({ seat: 5 });
    expect(practiceTake(fresh, POOL, "p1", OPTS)).toEqual({ ok: false, why: "It isn't your pick." });
    const at = practiceRun(fresh, POOL, { to: "mine", ...OPTS });
    const gone = at.picks[0].key;
    expect(practiceTake(at, POOL, gone, OPTS)).toMatchObject({ ok: false });
    expect(practiceTake(at, POOL, "nobody", OPTS)).toMatchObject({ ok: false });
    const left = POOL.players.find((p) => !at.picks.some((x) => x.key === p.key))!;
    const took = practiceTake(at, POOL, left.key, OPTS);
    expect(took.ok).toBe(true);
    if (!took.ok) return;
    expect(took.state.picks[4]).toMatchObject({ pickNo: 5, rosterId: 3, key: left.key, by: "me", kicker: 0 });
    expect(practiceClock(took.state)).toMatchObject({ mine: false, made: 5 });
    // The state he had is not touched.
    expect(at.picks).toHaveLength(4);
  });

  it("is a function of its setup and his picks: played twice it is the same draft; a new seed is a new room", () => {
    const a = playOut(started()), b = playOut(started());
    expect(a.picks).toEqual(b.picks);
    expect(a.picks).toHaveLength(300);
    expect(new Set(a.picks.map((p) => p.key)).size).toBe(300);
    expect(practiceClock(a)).toMatchObject({ done: true, pick: null, mine: false, myNextIn: null });
    expect(practiceListedDraft(a).status).toBe("complete");
    const other = playOut(started({ seed: 8 }));
    expect(other.picks.map((p) => p.key)).not.toEqual(a.picks.map((p) => p.key));
    // Every pick was made by the roster holding it.
    const order = practiceOrder(a.setup);
    expect(a.picks.every((p, i) => p.pickNo === order[i].pickNo && p.rosterId === order[i].ownerRosterId)).toBe(true);
    expect(a.picks.filter((p) => p.by === "me")).toHaveLength(25);
  });

  it("steps back to his last pick, and the room plays the same way again when he takes the same player", () => {
    let s = practiceRun(started({ seat: 5 }), POOL, { to: "mine", ...OPTS });
    s = takeBest(s);
    s = practiceRun(s, POOL, { to: "mine", ...OPTS });
    s = takeBest(s);
    const later = practiceRun(s, POOL, { to: "mine", ...OPTS });
    expect(later.picks.length).toBeGreaterThan(21);
    // Back to his last pick (20): it is on the clock again.
    const back = practiceBack(later, "myLast");
    expect(back.picks).toHaveLength(19);
    expect(practiceClock(back)).toMatchObject({ mine: true });
    expect(practiceClock(back).pick!.pickNo).toBe(20);
    // The same player again: the same room after it.
    expect(practiceRun(takeBest(back), POOL, { to: "mine", ...OPTS }).picks).toEqual(later.picks);
    // Somebody else: the picks before his are as they were, and the draws after it are the same draws on a board one
    // player different.
    const second = [...POOL.players].sort((a, b) => a.usual - b.usual).filter((p) => !back.picks.some((x) => x.key === p.key))[1];
    const other = practiceTake(back, POOL, second.key, OPTS);
    expect(other.ok).toBe(true);
    if (!other.ok) return;
    const replay = practiceRun(other.state, POOL, { to: "mine", ...OPTS });
    expect(replay.picks.slice(0, 19)).toEqual(later.picks.slice(0, 19));
    expect(replay.picks[19].key).toBe(second.key);
    // One pick back, back to a pick number, back with none of his made.
    expect(practiceBack(later, "one").picks).toHaveLength(later.picks.length - 1);
    expect(practiceBack(later, 10).picks.map((p) => p.pickNo)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(practiceBack(later, 999)).toBe(later);
    expect(practiceBack(practiceRun(started({ seat: 5 }), POOL, { to: "mine", ...OPTS }), "myLast").picks).toHaveLength(0);
  });

  it("starts over as the same room, or as a new one with a new seed", () => {
    const s = playOut(started());
    expect(practiceRestart(s)).toEqual(started());
    expect(practiceRestart(s, 99).setup.seed).toBe(99);
    expect(practiceRestart(s, 99).picks).toHaveLength(0);
  });

  it("ends early when the pool runs out", () => {
    const small: PracticePool = { players: POOL.players.slice(0, 30), kickers: [] };
    const done = practiceRun(started(), small, { to: "end", seat: "room", ...OPTS });
    expect(done.picks).toHaveLength(30);
    expect(done.ended).toBe(true);
    expect(practiceClock(done)).toMatchObject({ done: true, pick: null });
    expect(practiceListedDraft(done).status).toBe("complete");
    expect(practiceRun(done, small, { to: "end", seat: "room", ...OPTS })).toBe(done);
    expect(practiceTake(done, small, "p1", OPTS)).toMatchObject({ ok: false });
    expect(practiceBack(done, "one").ended).toBe(false);
  });

  it("says what the room would do at the pick on the clock", () => {
    const s = started({ seat: 5 });
    const odds = practiceOdds(s, POOL, OPTS);
    expect(odds.reduce((sum, o) => sum + o.chance, 0)).toBeCloseTo(1, 9);
    expect(odds[0]).toMatchObject({ key: "p1", place: 1, far: false });
    expect(practiceOdds(playOut(s), POOL, OPTS)).toEqual([]);
  });
});

describe("a startup of kicker picks", () => {
  const kickers = (over: Partial<PracticeSetupInput> = {}) => started({ kind: "kickers", ...over });

  it("takes the rookie picks in order, only the next one at a time, and never as a reach", () => {
    for (const seed of [1, 2, 3]) {
      const done = practiceRun(kickers({ seed }), KICKER_POOL, { to: "end", seat: "room", ...OPTS });
      const ks = done.picks.filter((p) => p.kicker > 0);
      expect(ks.map((p) => p.kicker)).toEqual(ks.map((_, i) => i + 1));
      expect(ks.length).toBeGreaterThan(18);
      expect(ks.every((p) => !p.far)).toBe(true);
      expect(new Set(done.picks.map((p) => p.key)).size).toBe(done.picks.length);
    }
  });

  it("he can take the next rookie pick and no other", () => {
    const at = practiceRun(kickers({ seat: 1 }), KICKER_POOL, { to: "mine", ...OPTS });
    expect(practiceTake(at, KICKER_POOL, KICKER_POOL.kickers[2].key, OPTS)).toEqual({ ok: false, why: "Only the next rookie pick can be taken." });
    const took = practiceTake(at, KICKER_POOL, KICKER_POOL.kickers[0].key, OPTS);
    expect(took.ok).toBe(true);
    if (!took.ok) return;
    expect(took.state.picks[0]).toMatchObject({ kicker: 1, by: "me" });
    const next = practiceRun(took.state, KICKER_POOL, { to: "mine", ...OPTS });
    expect(practiceTake(next, KICKER_POOL, KICKER_POOL.kickers[0].key, OPTS)).toEqual({ ok: false, why: "That rookie pick is already taken." });
  });

  it("each room has its own taste for rookie picks, drawn from its seed", () => {
    const first = (seed: number, pickTaste: number) => {
      const r = practiceRoom({ seed, pool: KICKER_POOL, teams: 12, slots: SLOTS, model: M, reach: { ...R, pickTaste } });
      return r.odds(12, 1).find((o) => o.kicker === 1)!.chance;
    };
    // No taste: every room weighs the first rookie pick alike.
    expect(first(1, 0)).toBeCloseTo(first(2, 0), 12);
    const chances = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => first(seed, 1));
    expect(new Set(chances.map((c) => c.toFixed(6))).size).toBe(8);
    expect(Math.max(...chances)).toBeGreaterThan(first(1, 0));
    expect(Math.min(...chances)).toBeLessThan(first(1, 0));
    // The same room all draft long.
    expect(first(3, 1)).toBe(first(3, 1));
  });

  // The user's first practice, 12/13: rookie picks sat on the board rounds after real rooms have them gone.
  it("a rookie pick that has slid past its usual pick is pulled harder the further it slides, and not before", () => {
    // The first rookie pick usually goes at pick 12. The room's chance of it with everyone before that pick's turn taken.
    const chance = (pickSlide: number, pickNo: number) => {
      const r = practiceRoom({ seed: 1, pool: KICKER_POOL, teams: 12, slots: SLOTS, model: M, reach: { ...R, pickSlide } });
      for (let i = 1; i < pickNo; i++) r.apply(((i - 1) % 12) + 1, `p${i}`);
      return r.odds(pickNo, ((pickNo - 1) % 12) + 1).find((o) => o.kicker === 1)?.chance ?? 0;
    };
    // At its usual pick or before: no pull.
    expect(chance(3, 12)).toBeCloseTo(chance(0, 12), 12);
    expect(chance(3, 10)).toBeCloseTo(chance(0, 10), 12);
    // Past it: more, and more again the further it has slid.
    expect(chance(3, 20)).toBeGreaterThan(chance(0, 20));
    expect(chance(3, 36) / chance(0, 36)).toBeGreaterThan(chance(3, 20) / chance(0, 20));
    expect(chance(6, 20)).toBeGreaterThan(chance(3, 20));
    // A model fitted before the slide plays as it did.
    const { pickSlide: _none, ...old } = { ...R, pickSlide: 0 };
    const at = (reach: PracticeReachModel) => practiceRoom({ seed: 1, pool: KICKER_POOL, teams: 12, slots: SLOTS, model: M, reach }).odds(12, 1).map((o) => o.chance);
    expect(at(old as PracticeReachModel)).toEqual(at({ ...R, pickSlide: 0 }));
  });

  it("with the pull, a room that cares little for rookie picks still takes every one", () => {
    // Eight rookie picks usually gone by pick 61, in a draft of 25 rounds; rooms with a strong taste either way.
    const left = (pickSlide: number) => [1, 2, 3, 4, 5, 6].map((seed) => {
      const done = practiceRun(kickers({ seed }), KICKER_POOL, { to: "end", seat: "room", model: M, reach: { ...R, pickTaste: 2.5, pickSlide } });
      return 24 - done.picks.filter((p) => p.kicker > 0).length;
    });
    expect(left(3)).toEqual([0, 0, 0, 0, 0, 0]);
    // And each goes sooner, or when it did, in the room that waited longest for the last one.
    const last = (pickSlide: number) => Math.max(...[1, 2, 3, 4, 5, 6].map((seed) => {
      const done = practiceRun(kickers({ seed }), KICKER_POOL, { to: "end", seat: "room", model: M, reach: { ...R, pickTaste: 2.5, pickSlide } });
      return done.picks.filter((p) => p.kicker > 0).pop()?.pickNo ?? Infinity;
    }));
    expect(last(3)).toBeLessThanOrEqual(last(0));
  });

  it("reads back as Sleeper's picks: the startup screens number its kickers and the forecast reads its teams", () => {
    const s = practiceRun(takeBest(practiceRun(kickers({ seat: 5 }), KICKER_POOL, { to: "mine", ...OPTS }), KICKER_POOL), KICKER_POOL, { to: "end", seat: "room", ...OPTS });
    const picks = practiceSleeperPicks(s, KICKER_POOL, "user-1");
    expect(picks).toHaveLength(300);
    const made = s.picks.filter((p) => p.kicker > 0);
    // Pick 5 was his.
    expect(picks[4]).toMatchObject({ pick_no: 5, round: 1, draft_slot: 5, roster_id: 3, picked_by: "user-1", draft_id: practiceDraftId(s.setup) });
    expect(picks[4].metadata).toMatchObject({ first_name: "Player", position: s.picks[4].kicker ? "K" : KICKER_POOL.players.find((p) => p.key === s.picks[4].key)!.pos, team: "KC" });
    expect(picks[0].picked_by).toBe("");
    // Round 2 of a snake runs right to left.
    expect(picks[12]).toMatchObject({ pick_no: 13, round: 2, draft_slot: 12 });
    // startupClass.ts: kickers, numbered in the order taken, each the next rookie pick.
    const read = readStartup({ draft: practiceListedDraft(s), picks, league: { roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "SUPER_FLEX", "BN"], settings: { draft_rounds: 2 } }, call: "kickers" });
    expect(read.kind).toBe("kickers");
    expect(read.kickers).toHaveLength(made.length);
    expect(read.kickers[0]).toMatchObject({ n: 1, slot: "1.01", startupPickNo: made[0].pickNo, takenBy: made[0].rosterId });
    // startupRoom.ts: the teams the forecast reads from those picks are the practice room's own.
    const state = roomTeamsFromPicks(picks.map((p) => ({ pickNo: p.pick_no, rosterId: p.roster_id, pos: String(p.metadata.position), age: KICKER_POOL.players.find((x) => x.playerId === p.player_id)?.age ?? null })), true, M);
    expect(state.kickersTaken).toBe(made.length);
    const room = practiceRoom({ seed: s.setup.seed, pool: KICKER_POOL, teams: 12, slots: SLOTS, model: M, reach: R });
    for (const p of s.picks) room.apply(p.rosterId, p.key);
    for (const rosterId of [1, 3, 12]) {
      const mine = room.team(rosterId), theirs = state.teams.get(rosterId)!;
      expect(theirs.counts).toEqual(mine.counts);
      expect(theirs.kickers).toBe(mine.kickers);
      expect(theirs.ageOver).toBeCloseTo(mine.ageOver, 9);
    }
  });

  it("marks a rookie of the class in a startup that takes the class", () => {
    const pool: PracticePool = { players: [player(1, { rookie: true, name: "Solo" }), ...POOL.players.slice(1)], kickers: [] };
    const took = practiceTake(started({ seat: 1 }), pool, "p1", OPTS);
    expect(took.ok).toBe(true);
    if (!took.ok) return;
    const [pick] = practiceSleeperPicks(took.state, pool);
    expect(pick.metadata).toMatchObject({ first_name: "Solo", last_name: "", years_exp: "0" });
  });
});

describe("the Startup Board's pool as a practice room reads it", () => {
  const row = (i: number, over: Partial<StartupPoolRow> = {}): StartupPoolRow => ({
    key: `p${i}`, kind: "player", playerId: `p${i}`, name: `Player ${i}`, pos: "WR", team: "KC", age: 25,
    market: 6000 - 50 * i, model: 6000 - 50 * i, own: null, blend: 6000 - 50 * i, basis: "both", gap: 0, adp: i,
    rank: i, posRank: i, marketRank: i, modelRank: i, taken: false, ...over,
  });
  const pickRow = (n: number): StartupPoolRow => ({
    key: `pick:1.0${n}`, kind: "pick", playerId: null, name: `Rookie pick 1.0${n}`, pos: "PICK", team: null, age: null,
    market: 3000, model: null, own: 3000, blend: 3000, basis: "own", gap: 0, adp: null,
    rank: 0, posRank: n, marketRank: null, modelRank: null, taken: n === 1, pick: { n, slot: `1.0${n}`, round: 1, inRound: n, next: n === 2 },
  });

  it("keeps every row, taken or not, with the pick where the room usually takes it", () => {
    const rows = [...Array.from({ length: 40 }, (_, i) => row(i + 1, i === 3 ? { taken: true } : i === 9 ? { kind: "rookie" } : {})), pickRow(1), pickRow(2)];
    const pool = practicePool(rows, (n) => ({ pickNo: n === 1 ? 6 : 15 }));
    expect(pool.players).toHaveLength(40);
    expect(pool.kickers.map((k) => [k.key, k.n, k.usual])).toEqual([["pick:1.01", 1, 6], ["pick:1.02", 2, 15]]);
    // The players fill the picks around the two kickers, in the ADP's order.
    expect(pool.players.slice(0, 7).map((p) => p.usual)).toEqual([1, 2, 3, 4, 5, 7, 8]);
    expect(pool.players[9]).toMatchObject({ key: "p10", rookie: true, pos: "WR", team: "KC", age: 25 });
    expect(pool.players[0].rookie).toBe(false);
  });

  // 2026-12-12: Sleeper's ADP switched off.
  it("with the ADP off the room's pool is the market's order, whatever the ADP says", () => {
    // The ADP has the 40 backs upside down.
    const rows = Array.from({ length: 40 }, (_, i) => row(i + 1, { pos: "RB", adp: 40 - i }));
    const on = practicePool(rows), off = practicePool(rows, null, "market");
    expect(on.players.find((p) => p.key === "p40")!.usual).toBeLessThan(10);
    expect(off.players.map((p) => p.usual)).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
  });
});

describe("the board a practice room drafts from (2026-12-12)", () => {
  it("is Sleeper's ADP with the market unless set, and a practice kept before the switch reads as that", () => {
    expect(setupOf().board).toBe("adp");
    expect(setupOf({ board: "market" }).board).toBe("market");
    expect(practiceSetupForLeague({ seed: 1, leagueId: "L1", season: "2027", kind: "rookies", slots: SLOTS, rosterIds: [1, 2], myRosterId: 1, teams: 2, rounds: 4, board: "market", startedAt: 0 }).board).toBe("market");
    const old = JSON.parse(JSON.stringify(practiceSession(started(), POOL)));
    delete old.state.setup.board;
    expect(readPracticeSession(old, "L1")).not.toBeNull();
    expect(readPracticeSession({ ...old, state: { ...old.state, setup: { ...old.state.setup, board: "ktc" } } }, "L1")).toBeNull();
  });

  it("the room picks by the numbers fitted on its board: off the ADP it follows the board less closely", () => {
    // The same seed, pool and pick: the chance of the best left is lower on the market board's numbers.
    const top = (board: "adp" | "market") => practiceOdds(started({ board, seat: 12, myRosterId: 12 }), POOL)[0].chance;
    expect(MARKET_BOARD.room.rank).toBeGreaterThan(-1.8);
    expect(top("market")).toBeLessThan(top("adp"));
    // A model handed in (the offline check's) still wins over the setup's board.
    expect(practiceOdds(started({ board: "market", seat: 12, myRosterId: 12 }), POOL, OPTS)[0].chance)
      .toBe(practiceOdds(started({ board: "adp", seat: 12, myRosterId: 12 }), POOL, OPTS)[0].chance);
  });
});

describe("the fitted numbers", () => {
  const r = PRACTICE_REACH_MODEL;
  it("a reach falls off with distance, is a quarterback or a tight end more often than a receiver, and is commonest early", () => {
    expect(r.far[1]).toBeLessThan(0);
    expect(r.pos.QB).toBeGreaterThan(0.5);
    expect(r.pos.TE).toBeGreaterThan(0.5);
    expect(r.pos.WR).toBe(0);
    expect(r.team).toBeGreaterThan(0);
    expect(r.byDepth.length).toBeGreaterThanOrEqual(3);
    expect(r.byDepth[0][1]).toBeGreaterThan(1);
    expect(Math.min(...r.byDepth.map(([, k]) => k))).toBeLessThan(1);
    expect(r.pickTaste).toBeGreaterThan(0);
    // 12/13: a rookie pick past its usual pick is pulled back, so none sits on the board to the end.
    expect(r.pickSlide).toBeGreaterThan(0);
    expect(r.fitted.picks).toBeGreaterThan(300);
  });

  it("plays a whole 12-team startup of kicker picks on the shipped numbers", () => {
    const pool: PracticePool = { players: KICKER_POOL.players, kickers: Array.from({ length: 48 }, (_, i) => kicker(i + 1, 14 + 6 * i)) };
    const done = practiceRun(started({ kind: "kickers", rounds: 28, reversalRound: 3, seed: 2027 }), pool, { to: "end", seat: "room" });
    expect(done.picks).toHaveLength(336);
    expect(new Set(done.picks.map((p) => p.key)).size).toBe(336);
    const ks = done.picks.filter((p) => p.kicker > 0);
    expect(ks.map((p) => p.kicker)).toEqual(ks.map((_, i) => i + 1));
    expect(ks).toHaveLength(48);
    // Every team ends with quarterbacks.
    const room = practiceRoom({ seed: 2027, pool, teams: 12, slots: SLOTS });
    for (const p of done.picks) room.apply(p.rosterId, p.key);
    for (let rosterId = 1; rosterId <= 12; rosterId++) expect(room.team(rosterId).counts[0]).toBeGreaterThanOrEqual(2);
  });
});

// Practice draft plan P2 (2026-12-12): the practice on the Startup Board, kept in the browser.
describe("a practice of a league (P2)", () => {
  const base = {
    seed: 11, leagueId: "L1", season: "2027", kind: "kickers" as const, slots: SLOTS, rosterIds: [1, 2, 3, 4], myRosterId: 3, teams: 4, rounds: 20, startedAt: 5,
  };
  const real = (over: Partial<ListedDraft> = {}): ListedDraft => ({
    draft_id: "S1", league_id: "L1", season: "2027", status: "pre_draft", type: "snake",
    settings: { teams: 4, rounds: 28, reversal_round: 3 }, slot_to_roster_id: { 1: 4, 2: 3, 3: 2, 4: 1 }, ...over,
  }) as ListedDraft;

  it("with no real startup: his seat, the rounds and the order he sets, the others in their own order", () => {
    const setup = practiceSetupForLeague({ ...base, seat: 2, reversalRound: 3 });
    expect(setup).toMatchObject({ teams: 4, rounds: 20, reversalRound: 3, myRosterId: 3, seats: { 1: 1, 2: 3, 3: 2, 4: 4 }, trades: [], kind: "kickers", startedAt: 5 });
  });

  it("a real startup that hasn't started brings its size, rounds, reversal, order and its own pick trades of its season", () => {
    const setup = practiceSetupForLeague({
      ...base, seat: 1, draft: real(),
      tradedPicks: [
        { season: "2027", round: 2, roster_id: 4, owner_id: 3 },
        // Back with its own team, and another season's: neither is a trade of this startup.
        { season: "2027", round: 5, roster_id: 1, owner_id: 1 },
        { season: "2028", round: 1, roster_id: 2, owner_id: 3 },
      ],
    });
    expect(setup).toMatchObject({ teams: 4, rounds: 28, reversalRound: 3, seats: { 1: 4, 2: 3, 3: 2, 4: 1 }, trades: [{ round: 2, rosterId: 4, ownerId: 3 }] });
    // Column 2 is his; the traded 2nd is column 1's, last in round 2 (pick 8). Round 3 runs back again (the reversal).
    const mine = practiceClock(practiceStart(setup)).myPicks.map((p) => p.pickNo);
    expect(mine.slice(0, 4)).toEqual([2, 7, 8, 11]);
  });

  it("his seat in a real startup is read only when Sleeper's order is whole", () => {
    expect(realSeat(real(), 3)).toBe(2);
    expect(realSeat(real(), 9)).toBeNull();
    expect(realSeat(real({ slot_to_roster_id: { 1: 4, 2: 3 } }), 3)).toBeNull();
    expect(realSeat(real({ slot_to_roster_id: null }), 3)).toBeNull();
    expect(realSeat(null, 3)).toBeNull();
  });

  it("reads back a kept practice only when it is one, of this league", () => {
    const session = practiceSession(started(), POOL);
    const kept = JSON.parse(JSON.stringify(session));
    expect(readPracticeSession(kept, "L1")).toEqual(session);
    expect(readPracticeSession(kept, "L2")).toBeNull();
    expect(readPracticeSession(kept, null)).toBeNull();
    expect(readPracticeSession(null, "L1")).toBeNull();
    expect(readPracticeSession({ ...kept, v: 0 }, "L1")).toBeNull();
    expect(readPracticeSession({ ...kept, pool: { players: [] } }, "L1")).toBeNull();
    expect(readPracticeSession({ ...kept, state: { ...kept.state, setup: { ...kept.state.setup, variance: "wild" } } }, "L1")).toBeNull();
  });

  it("the room's picks since his last pick", () => {
    let s = started({ seat: 3, teams: 4, rounds: 4, rosterIds: [1, 2, 3, 4] });
    s = practiceRun(s, POOL, { to: "mine", ...OPTS });
    expect(practiceSinceMine(s.picks)).toBe(0);
    expect(practiceRoomRun(s).map((p) => p.pickNo)).toEqual([1, 2]);
    s = takeBest(s);
    expect(practiceRoomRun(s)).toEqual([]);
    s = practiceRun(s, POOL, { to: "mine", ...OPTS });
    expect(practiceSinceMine(s.picks)).toBe(3);
    // Picks 4 and 5, both column 4's (the end of round 1 and the start of round 2), then his 6.
    expect(practiceRoomRun(s).map((p) => p.pickNo)).toEqual([4, 5]);
  });
});

// P4 (2026-12-12): a pick still to come moved by hand, as a trade of it would.
describe("moving a pick in a practice", () => {
  it("moves a pick to another team as a pick trade, and moving it back undoes it", () => {
    const s = started();
    // 1.05 is his (seat 5); give him 1.06 (roster 6's column).
    const r = practiceMovePick(s, 6, 3);
    if (!r.ok) throw new Error(r.why);
    expect(r.state.setup.trades).toEqual([{ round: 1, rosterId: 6, ownerId: 3 }]);
    expect(practiceOrder(r.state.setup).find((p) => p.pickNo === 6)?.ownerRosterId).toBe(3);
    expect(practiceClock(r.state).myPicks.slice(0, 2).map((p) => p.slot)).toEqual(["1.05", "1.06"]);
    // Sleeper's shape carries it, so the board reads it as a real startup's trade.
    expect(practiceTradedPicks(r.state.setup)).toEqual([{ season: "2027", round: 1, roster_id: 6, previous_owner_id: 6, owner_id: 3 }]);
    const back = practiceMovePick(r.state, 6, 6);
    if (!back.ok) throw new Error(back.why);
    expect(back.state.setup.trades).toEqual([]);
  });

  it("refuses a pick already made, a team not in the practice, and the team that holds it", () => {
    const s = practiceRun(started(), POOL, { to: "mine", ...OPTS });
    expect(practiceMovePick(s, 1, 3)).toEqual({ ok: false, why: "Pick 1.01 is made already: only a pick still to come can move." });
    expect(practiceMovePick(s, 20, 99).ok).toBe(false);
    expect(practiceMovePick(s, 5, 3).ok).toBe(false);
    expect(practiceMovePick(s, 9999, 3).ok).toBe(false);
  });

  it("several at once are all made or none", () => {
    const s = started();
    const ok = practiceMovePicks(s, [{ pickNo: 6, toRosterId: 3 }, { pickNo: 29, toRosterId: 6 }]);
    if (!ok.ok) throw new Error(ok.why);
    expect(ok.state.setup.trades).toHaveLength(2);
    const bad = practiceMovePicks(s, [{ pickNo: 6, toRosterId: 3 }, { pickNo: 7, toRosterId: 99 }]);
    expect(bad.ok).toBe(false);
  });

  it("Back and Start over keep a move: it is part of the draft, not a pick", () => {
    const s = practiceRun(started(), POOL, { to: "mine", ...OPTS });
    const r = practiceMovePick(s, 30, 3);
    if (!r.ok) throw new Error(r.why);
    expect(practiceBack(r.state, "one").setup.trades).toHaveLength(1);
    expect(practiceRestart(r.state).setup.trades).toHaveLength(1);
  });
});

// Practice draft plan P5 (2026-12-13): "a real finished draft replayed with the other teams making their real picks
// (the room model only when their player is gone)".
describe("a replay of a finished real startup (P5)", () => {
  /** A real startup: a whole draft the room played from another seed, read back as Sleeper lists its picks. */
  const realDraft = (pool: PracticePool = POOL, over: Partial<PracticeSetupInput> = {}) => {
    const done = practiceRun(started({ seed: 99, rounds: 6, ...over }), pool, { to: "end", seat: "room", ...OPTS });
    return { done, sleeper: practiceSleeperPicks(done, pool, "me") };
  };
  const replayOf = (pool: PracticePool, sleeper: ReturnType<typeof realDraft>["sleeper"], kickers: { startupPickNo: number; slot: string | null }[] = [], over: Partial<PracticeSetupInput> = {}) =>
    started({ seed: 7, rounds: 6, ...over, replay: { draftId: "S1", finishedAt: 1000, picks: practiceReplayPicks({ picks: sleeper, kickers, pool }) } });

  it("reads the real picks against the pool: a player by his row, a kicker that stood for a rookie pick, anybody else as nobody", () => {
    const picks = practiceReplayPicks({
      picks: [
        { pick_no: 2, roster_id: 4, player_id: "p9", metadata: { first_name: "Player", last_name: "Number9", position: "QB" } },
        { pick_no: 1, roster_id: 3, player_id: "777", metadata: { first_name: "Leg", last_name: "Kicker", position: "K" } },
        { pick_no: 3, roster_id: 5, player_id: "DEN", metadata: { first_name: "Denver", last_name: "Broncos", position: "DEF" } },
        { pick_no: 4, roster_id: 6, player_id: "888", metadata: { first_name: "Late", last_name: "Kicker", position: "K" } },
        { pick_no: 5, roster_id: 7, player_id: "", metadata: {} },
      ] as never,
      kickers: [{ startupPickNo: 1, slot: "1.01" }, { startupPickNo: 4, slot: null }],
      pool: KICKER_POOL,
    });
    expect(picks).toEqual([
      { pickNo: 1, rosterId: 3, take: "kicker", key: "777", name: "Leg Kicker", pos: "K" },
      { pickNo: 2, rosterId: 4, take: "player", key: "p9", name: "Player Number9", pos: "QB" },
      { pickNo: 3, rosterId: 5, take: "other", key: "DEN", name: "Denver Broncos", pos: "DEF" },
      // A kicker past the rookie draft's last pick stood for nothing.
      { pickNo: 4, rosterId: 6, take: "other", key: "888", name: "Late Kicker", pos: "K" },
    ]);
  });

  it("every team making its real pick is the real draft again", () => {
    const { done, sleeper } = realDraft();
    const again = practiceRun(replayOf(POOL, sleeper), POOL, { to: "end", seat: "room", ...OPTS });
    expect(again.picks.map((p) => p.key)).toEqual(done.picks.map((p) => p.key));
    expect(again.picks.every((p) => p.real && p.instead == null)).toBe(true);
    // Each real pick with his place on the room's board when he went, as a room pick has.
    expect(again.picks.every((p) => p.place != null && p.place >= 1)).toBe(true);
    expect(again.picks[0].place).toBe(done.picks[0].place);
  });

  it("the other teams make their real picks around his own; the room model picks only for a team whose player he took", () => {
    const { done, sleeper } = realDraft();
    let s = practiceRun(replayOf(POOL, sleeper), POOL, { to: "mine", ...OPTS });
    // His seat is column 5: four real picks, then he is on the clock.
    expect(s.picks.map((p) => p.key)).toEqual(done.picks.slice(0, 4).map((p) => p.key));
    // He takes the player the next team really took.
    const stolen = done.picks[5];
    const took = practiceTake(s, POOL, stolen.key, OPTS);
    if (!took.ok) throw new Error(took.why);
    s = practiceRun(took.state, POOL, { to: "mine", ...OPTS });
    const forced = s.picks[5];
    expect(forced.key).not.toBe(stolen.key);
    expect(forced.real).toBeUndefined();
    expect(forced.instead).toBe(POOL.players.find((p) => p.key === stolen.key)!.name);
    // The seed's own draw for that pick, whatever he took: Back and the same pick give the same room.
    expect(practiceRun(took.state, POOL, { to: "mine", ...OPTS }).picks).toEqual(s.picks);
    // Everybody after makes his real pick unless that player is gone (his own real pick at 5 is still there to take).
    for (const p of s.picks.slice(6)) {
      if (p.by !== "room") continue;
      const real = done.picks[p.pickNo - 1];
      if (p.real) expect(p.key).toBe(real.key); else expect(p.instead).toBeTruthy();
    }
    expect(s.picks.filter((p) => p.by === "room" && p.real).length).toBeGreaterThan(10);
  });

  it("a real pick of somebody the pool doesn't list takes nobody and keeps its name", () => {
    const { sleeper } = realDraft();
    const withDefense = sleeper.map((p) => (p.pick_no === 2 ? { ...p, player_id: "DEN", metadata: { first_name: "Denver", last_name: "Broncos", position: "DEF", team: "DEN" } } : p));
    const start = replayOf(POOL, withDefense as never);
    const s = practiceRun(start, POOL, { to: "mine", ...OPTS });
    expect(s.picks[1]).toMatchObject({ pickNo: 2, key: "DEN", real: true, place: null });
    const read = practiceSleeperPicks(s, POOL, "me")[1];
    expect(read.player_id).toBe("DEN");
    expect(read.metadata).toMatchObject({ first_name: "Denver", last_name: "Broncos", position: "DEF" });
    // The player the real pick 2 took is still there for him.
    expect(practiceTake(s, POOL, sleeper[1].player_id, OPTS).ok).toBe(true);
  });

  it("a real kicker that stood for a rookie pick is the next rookie pick left, whoever took the ones before", () => {
    const { done, sleeper } = realDraft(KICKER_POOL, { kind: "kickers", rounds: 10 });
    const kickers = done.picks.filter((p) => p.kicker).map((p) => ({ startupPickNo: p.pickNo, slot: p.key.slice(5) }));
    expect(kickers.length).toBeGreaterThan(5);
    const start = replayOf(KICKER_POOL, sleeper, kickers, { kind: "kickers", rounds: 10 });
    expect(start.setup.replay!.picks.filter((p) => p.take === "kicker")).toHaveLength(kickers.length);
    const again = practiceRun(start, KICKER_POOL, { to: "end", seat: "room", ...OPTS });
    expect(again.picks.map((p) => p.key)).toEqual(done.picks.map((p) => p.key));
    // He takes the first rookie pick himself at his first turn: the team that really took it gets the second.
    let s = practiceRun(start, KICKER_POOL, { to: "mine", ...OPTS });
    if (!s.picks.some((p) => p.kicker)) {
      const took = practiceTake(s, KICKER_POOL, KICKER_POOL.kickers[0].key, OPTS);
      if (!took.ok) throw new Error(took.why);
      s = practiceRun(took.state, KICKER_POOL, { to: "end", ...OPTS, seat: "room" });
      const next = s.picks.find((p) => p.by === "room" && p.kicker);
      expect(next).toMatchObject({ kicker: 2, real: true });
    }
  });

  it("each pick is held by the roster that really made it, whatever the board's columns say", () => {
    const base = {
      seed: 11, leagueId: "L1", season: "2027", kind: "rookies" as const, slots: SLOTS, rosterIds: [1, 2, 3, 4], myRosterId: 3, teams: 4, rounds: 2, startedAt: 5,
    };
    const draft = { draft_id: "S1", league_id: "L1", season: "2027", status: "complete", type: "snake", settings: { teams: 4, rounds: 2 }, slot_to_roster_id: { 1: 4, 2: 3, 3: 2, 4: 1 } } as unknown as ListedDraft;
    // Round 1 as the columns have it; in round 2 roster 3 made roster 1's pick (5) and its own (7).
    const made = [[1, 4], [2, 3], [3, 2], [4, 1], [5, 3], [6, 2], [7, 3], [8, 4]].map(([pickNo, rosterId]) => ({ pickNo, rosterId, take: "player" as const, key: `p${pickNo}`, name: `Player Number${pickNo}`, pos: "QB" }));
    const setup = practiceSetupForLeague({
      ...base, draft, replay: { draftId: "S1", finishedAt: null, picks: made },
      // Sleeper's own list says the same of one and is wrong about another: the picks decide.
      tradedPicks: [{ season: "2027", round: 2, roster_id: 1, owner_id: 3 }, { season: "2027", round: 1, roster_id: 2, owner_id: 4 }],
    });
    expect(practiceOrder(setup).map((o) => o.ownerRosterId)).toEqual([4, 3, 2, 1, 3, 2, 3, 4]);
    expect(setup.trades).toEqual([{ round: 2, rosterId: 1, ownerId: 3 }]);
    expect(setup.replay?.draftId).toBe("S1");
    // No replay without the real draft; and a kept replay reads back.
    expect(practiceSetupForLeague({ ...base, replay: { draftId: "S1", finishedAt: null, picks: made } }).replay).toBeUndefined();
    const kept = JSON.parse(JSON.stringify(practiceSession(practiceStart(setup), POOL)));
    expect(readPracticeSession(kept, "L1")?.state.setup.replay?.picks).toHaveLength(8);
    expect(readPracticeSession({ ...kept, state: { ...kept.state, setup: { ...kept.state.setup, replay: { draftId: "S1" } } } }, "L1")).toBeNull();
  });
});
