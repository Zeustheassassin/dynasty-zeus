// Practice draft plan P5 (2026-12-13): "The board drafts his seat about 200 times three ways (its 'take now' advice,
// the top of the blend, the market's order) and the teams are compared; and a real finished draft replayed with the
// other teams making their real picks (the room model only when their player is gone)."

import { describe, it, expect } from "vitest";
import {
  practiceReplayPicks, practiceRun, practiceSetup, practiceSleeperPicks, practiceStart,
  type PracticeKicker, type PracticePlayer, type PracticePool, type PracticeReachModel, type PracticeSetupInput,
} from "@/lib/helpers/practiceDraft";
import {
  SEAT_RULES, playSeat, practiceTrial, runTrial, trialClear, trialDraftOf, trialRealTeam, trialSeeds, trialSummary, trialTeam,
  type TrialContext, type TrialDraft, type TrialRoom, type TrialRow, type TrialTeam,
} from "@/lib/helpers/practiceTrial";
import type { StartupRoomModel } from "@/lib/helpers/startupRoom";

/** Round numbers, so a test doesn't move when a fit is run again. The room follows its board closely. */
const M: StartupRoomModel = {
  adpShare: 0.7, reach: [12, 2], outside: 0, depthPower: 0.5, rank: -0.7, logRank: -0.4,
  need: { QB: [0.6, 0.4, 0, -0.2, -0.1], RB: [0.2, 0.25, 0, -0.3, -0.4, -0.4, -0.5], WR: [0.3, 0.2, 0, -0.2, -0.3, -0.4, -0.5], TE: [0.5, 0, -0.25, -0.55] },
  run: 0.1, age: 0, late: 0, posAge: { QB: 27.5, RB: 25.2, WR: 25.4, TE: 26.1 }, pick: { base: 1.5, have: 0.5, lean: 0 },
  fitted: { at: "test", drafts: 0, picks: 0 },
};
const R: PracticeReachModel = {
  far: [-1.4, -0.25], pos: { QB: 1, RB: 0.3, WR: 0, TE: 0.9 }, team: 0.8, byDepth: [[10, 1]], pickTaste: 0, fitted: { at: "test", drafts: 0, picks: 0 },
};
const SLOTS = { QB: 2, RB: 2, WR: 2, TE: 1 };
const POS = ["QB", "RB", "WR", "TE"];
const ROSTER_POSITIONS = ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "SUPER_FLEX", "BN", "BN"];

/** Player i (1 = the room's first), usually taken at pick i. */
const player = (i: number, over: Partial<PracticePlayer> = {}): PracticePlayer => ({
  key: `p${i}`, playerId: `p${i}`, name: `Player Number${i}`, pos: POS[(i - 1) % 4], team: "KC", age: 25, usual: i, ...over,
});
const kicker = (n: number, usual: number): PracticeKicker => ({ key: `pick:${Math.ceil(n / 12)}.${String(((n - 1) % 12) + 1).padStart(2, "0")}`, n, name: `Rookie pick ${n}`, usual });
const POOL: PracticePool = { players: Array.from({ length: 300 }, (_, i) => player(i + 1)), kickers: [] };
const KICKER_POOL: PracticePool = { players: POOL.players.map((p) => ({ ...p, usual: p.usual + 0.5 })), kickers: Array.from({ length: 24 }, (_, i) => kicker(i + 1, 12 + 7 * i)) };

/** The board over a pool: `blendOf` and `marketOf` by the player's number (a rookie pick: by its kicker's). */
function rowsOf(pool: PracticePool, blendOf: (i: number) => number, marketOf: (i: number) => number = blendOf): TrialRow[] {
  const rows: Omit<TrialRow, "rank">[] = [
    ...pool.players.map((p) => {
      const i = Number(p.key.slice(1));
      return { key: p.key, kind: "player" as const, playerId: p.playerId, name: p.name, pos: p.pos, team: p.team, age: p.age, market: marketOf(i), model: blendOf(i), own: null, blend: blendOf(i), basis: "both" as const, adp: p.usual, tier: 1 };
    }),
    ...pool.kickers.map((k) => ({
      key: k.key, kind: "pick" as const, playerId: null, name: k.name, pos: "PICK", team: null, age: null, market: 3000 - 100 * k.n, model: null, own: 5000 - 150 * k.n,
      blend: 5000 - 150 * k.n, basis: "own" as const, adp: null, tier: 1, pick: { n: k.n, slot: k.key.slice(5) },
    })),
  ];
  return [...rows].sort((a, b) => b.blend - a.blend).map((r, i) => ({ ...r, rank: i + 1 }));
}
/** His board is the room's board: the room's first is worth the most. */
const PLAIN = rowsOf(POOL, (i) => 9000 - 25 * i);

const setupOf = (over: Partial<PracticeSetupInput> = {}) => practiceSetup({
  seed: 7, leagueId: "L1", season: "2027", teams: 12, rounds: 8, kind: "rookies", slots: SLOTS, seat: 5, myRosterId: 3,
  rosterIds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], ...over,
});
const draftOf = (pool: PracticePool = POOL, over: Partial<PracticeSetupInput> = {}): TrialDraft => ({ ...trialDraftOf(setupOf(over), pool), model: M, reach: R });
const CTX: TrialContext = {
  teams: Array.from({ length: 12 }, (_, i) => ({ rosterId: i + 1, name: `Team ${i + 1}` })), myRosterId: 3, rosterPositions: ROSTER_POSITIONS, modelShare: 0.5,
};
const myKeys = (picks: readonly { rosterId: number; key: string }[]) => picks.filter((p) => p.rosterId === 3).map((p) => p.key);

describe("a practice as a trial plays it", () => {
  it("is the practice's own order: every pick with who holds it, his marked, pick trades followed", () => {
    const d = trialDraftOf(setupOf({ trades: [{ round: 2, rosterId: 1, ownerId: 3 }] }), POOL);
    expect(d.order).toHaveLength(96);
    expect(d.order[4]).toMatchObject({ pickNo: 5, slot: "1.05", rosterId: 3, mine: true });
    // Round 2 snakes: column 1 (roster 1) picks last, and that pick is his now.
    expect(d.order[23]).toMatchObject({ pickNo: 24, rosterId: 3, originalRosterId: 1, mine: true });
    expect(d.order.filter((o) => o.mine)).toHaveLength(9);
    expect(d.replay).toBeNull();
  });

  it("makes as many seeds as asked, the same from the same seed", () => {
    expect(trialSeeds(5, 4)).toEqual(trialSeeds(5, 4));
    expect(new Set(trialSeeds(5, 50)).size).toBe(50);
    expect(trialSeeds(5, 3)).not.toEqual(trialSeeds(6, 3));
  });
});

describe("his seat drafted by a rule", () => {
  it("the top of the blend: the best of his board still there at every pick of his", () => {
    // His board runs the other way to the room's: the room's last are his best, and they are all still there.
    const rows = rowsOf(POOL, (i) => 1000 + 25 * i);
    const play = runTrial(playSeat(draftOf(), rows, "blend", 11));
    expect(play.picks).toHaveLength(96);
    expect(play.mine).toBe(8);
    expect(myKeys(play.picks)).toEqual(["p300", "p299", "p298", "p297", "p296", "p295", "p294", "p293"]);
    expect(play.off).toBe(0);
    expect(play.picks.filter((p) => p.by === "me")).toHaveLength(8);
  });

  it("the market's order: the most FantasyCalc values still there, whatever his blend says", () => {
    const rows = rowsOf(POOL, (i) => 9000 - 25 * i, (i) => 1000 + 25 * i);
    const play = runTrial(playSeat(draftOf(), rows, "market", 11));
    expect(myKeys(play.picks).slice(0, 3)).toEqual(["p300", "p299", "p298"]);
    // Every one of them passed over the top of his blend.
    expect(play.off).toBe(8);
  });

  it("the room's own board: the best left where rooms usually take players", () => {
    const rows = rowsOf(POOL, (i) => 1000 + 25 * i);
    const play = runTrial(playSeat(draftOf(), rows, "room", 11));
    const mine = myKeys(play.picks).map((k) => Number(k.slice(1)));
    // His first pick is the fifth of the draft: one of the room's first five.
    expect(mine[0]).toBeLessThanOrEqual(5);
    expect(mine.every((n, i) => i === 0 || n > mine[i - 1])).toBe(true);
  });

  it("the three face the same room: the same seed is the same draft until his own picks part them", () => {
    const rows = rowsOf(POOL, (i) => 9000 - 25 * i, (i) => 1000 + 25 * i);
    const a = runTrial(playSeat(draftOf(), rows, "blend", 11)), b = runTrial(playSeat(draftOf(), rows, "market", 11));
    expect(a.picks.slice(0, 4)).toEqual(b.picks.slice(0, 4));
    expect(a.picks[4].key).not.toBe(b.picks[4].key);
    expect(runTrial(playSeat(draftOf(), rows, "blend", 11)).picks).toEqual(a.picks);
    expect(runTrial(playSeat(draftOf(), rows, "blend", 12)).picks).not.toEqual(a.picks);
  });

  it("the advice: a forecast at each of his picks, and the first card is taken", () => {
    const gen = playSeat(draftOf(), PLAIN, "advice", 11, { sims: 200 });
    let turns = 0;
    let step = gen.next();
    while (!step.done) { turns++; step = gen.next(); }
    const play = step.value;
    // It hands control back once a pick of his.
    expect(turns).toBe(8);
    expect(play.mine).toBe(8);
    expect(play.advised).toBe(8);
    expect(play.ended).toBe(false);
    expect(new Set(play.picks.map((p) => p.key)).size).toBe(96);
  });

  it("the advice waits on a player the room leaves, and ends with more than the top of the blend does", () => {
    // His two best by far sit 150th and 160th on the room's board: the room leaves them all draft. The top of the
    // blend spends his first two picks on them; the advice takes players the room is about to take and still gets both.
    const rows = rowsOf(POOL, (i) => (i === 150 ? 20000 : i === 160 ? 19000 : 9000 - 25 * i));
    const draft = draftOf(POOL, { rounds: 4 });
    const greedy = runTrial(playSeat(draft, rows, "blend", 3));
    expect(myKeys(greedy.picks).slice(0, 2)).toEqual(["p150", "p160"]);
    const plan = runTrial(playSeat(draft, rows, "wait", 3, { sims: 300 }));
    expect(myKeys(plan.picks)).toContain("p150");
    expect(myKeys(plan.picks)).toContain("p160");
    expect(myKeys(plan.picks)[0]).not.toBe("p150");
    expect(plan.off).toBeGreaterThan(0);
    const a = trialTeam(plan.picks, draft, rows, CTX)!, b = trialTeam(greedy.picks, draft, rows, CTX)!;
    expect(a.blend).toBeGreaterThan(b.blend);
  });

  it("a startup of kicker picks: a rookie pick is taken only as the next one, by any rule", () => {
    const rows = rowsOf(KICKER_POOL, (i) => 9000 - 25 * i);
    const draft = draftOf(KICKER_POOL, { kind: "kickers", rounds: 6 });
    for (const rule of ["advice", "blend", "market", "room"] as const) {
      const play = runTrial(playSeat(draft, rows, rule, 21, { sims: 150 }));
      const ns = play.picks.filter((p) => p.kicker).map((p) => p.kicker);
      expect(ns).toEqual(ns.map((_, i) => i + 1));
      expect(play.picks).toHaveLength(72);
      expect(new Set(play.picks.map((p) => p.key)).size).toBe(72);
    }
    // The rookie picks are the best of his blend from the first pick: the top of the blend takes one at every turn.
    const rich = rowsOf(KICKER_POOL, (i) => 2000 - 5 * i);
    const play = runTrial(playSeat(draft, rich, "blend", 21));
    expect(play.picks.filter((p) => p.by === "me").every((p) => p.kicker > 0)).toBe(true);
  });
});

describe("a team, as the Report reads it", () => {
  it("adds up what he took, his best lineup and the slots left open, with his place among the teams", () => {
    const draft = draftOf();
    const play = runTrial(playSeat(draft, PLAIN, "blend", 11));
    const t = trialTeam(play.picks, draft, PLAIN, CTX)!;
    const mine = myKeys(play.picks).map((k) => PLAIN.find((r) => r.key === k)!);
    expect(t.picks).toBe(8);
    expect(t.blend).toBe(mine.reduce((s, r) => s + r.blend, 0));
    expect(t.market).toBe(t.blend);
    expect(t.counts.QB + t.counts.RB + t.counts.WR + t.counts.TE).toBe(8);
    expect(t.starters).toBeLessThanOrEqual(t.blend);
    expect(t.open).toBeGreaterThanOrEqual(0);
    expect(t.place.blend).toBeGreaterThanOrEqual(1);
    expect(t.place.blend).toBeLessThanOrEqual(12);
    // Nobody at his seat: no team.
    expect(trialTeam(play.picks.filter((p) => p.rosterId !== 3), draft, PLAIN, CTX)).toBeNull();
  });
});

describe("many rooms", () => {
  it("plays every seed once a rule and hands the rooms back as they finish", () => {
    const gen = practiceTrial({ draft: draftOf(POOL, { rounds: 3 }), rows: PLAIN, ctx: CTX, seeds: trialSeeds(1, 3), sims: 120 });
    const seen: number[] = [];
    let step = gen.next();
    while (!step.done) { seen.push(step.value.done); expect(step.value.of).toBe(3); step = gen.next(); }
    const rooms = step.value;
    expect(rooms).toHaveLength(3);
    expect(seen[seen.length - 1]).toBe(3);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    for (const r of rooms) {
      expect(Object.keys(r.teams).sort()).toEqual([...SEAT_RULES].sort());
      expect(r.advised).toBe(1);
      expect(r.off).not.toBeNull();
      expect(r.filled).toBe(0);
    }
  });

  it("sets each rule against the top of the blend room by room, and says when a difference is clear of chance", () => {
    const team = (blend: number, starters: number): TrialTeam => ({
      blend, yours: blend, market: blend, over: 0, starters, open: 0, counts: { QB: 2, RB: 2, WR: 3, TE: 1 }, rookiePicks: 0, picks: 8, place: { blend: 1, starters: 2, market: 3 },
    });
    const rooms: TrialRoom[] = [
      { seed: 1, teams: { advice: team(990, 620), blend: team(1000, 600), market: team(900, 500) }, advised: 1, off: 0.4, filled: 0 },
      { seed: 2, teams: { advice: team(1010, 640), blend: team(1020, 610), market: team(905, 505) }, advised: 1, off: 0.5, filled: 0 },
      { seed: 3, teams: { advice: team(1000, 615), blend: team(1010, 590) }, advised: 1, off: 0.3, filled: 0 },
    ];
    const [advice, blend, market] = trialSummary(rooms);
    expect(advice.rooms).toBe(3);
    expect(advice.blend).toBe(1000);
    expect(advice.vs!.blend.diff).toBeCloseTo(-10);
    // The same ten in every room: nothing of chance in it.
    expect(advice.vs!.blend.se).toBeCloseTo(0);
    expect(advice.vs!.blend.better).toBe(0);
    expect(trialClear(advice.vs!.blend)).toBe(true);
    expect(advice.vs!.starters.diff).toBeCloseTo(25);
    expect(advice.vs!.starters.better).toBe(1);
    expect(trialClear(advice.vs!.starters)).toBe(true);
    expect(blend.vs).toBeNull();
    expect(blend.counts.WR).toBe(3);
    // The market was played in two of the three rooms: its line and its pairs are of those two.
    expect(market.rooms).toBe(2);
    expect(market.vs!.blend.diff).toBeCloseTo(-107.5);
    expect(trialClear({ diff: 5, se: 10, better: 0.6 })).toBe(false);
    expect(trialClear({ diff: 5, se: null, better: 1 })).toBe(false);
  });
});

describe("a replay: the real room", () => {
  /** A real startup: a whole draft the room played from another seed, read back as Sleeper lists its picks. */
  const real = () => {
    const done = practiceRun(practiceStart(setupOf({ seed: 99, rounds: 5 })), POOL, { to: "end", seat: "room", model: M, reach: R });
    return { done, sleeper: practiceSleeperPicks(done, POOL, "me") };
  };
  const replayDraft = (sleeper: ReturnType<typeof real>["sleeper"]): TrialDraft => ({
    ...trialDraftOf(setupOf({ rounds: 5, replay: { draftId: "S1", finishedAt: 1, picks: practiceReplayPicks({ picks: sleeper, kickers: [], pool: POOL }) } }), POOL), model: M, reach: R,
  });

  it("the other teams make their real picks; the room model picks only for a team whose player he took", () => {
    const { done, sleeper } = real();
    const draft = replayDraft(sleeper);
    // His board is the room's: the top of his blend takes players other teams really took later.
    const play = runTrial(playSeat(draft, PLAIN, "blend", 5));
    const realKeys = done.picks.map((p) => p.key);
    const room = play.picks.filter((p) => p.by === "room");
    expect(room.filter((p) => p.real).every((p) => p.key === realKeys[p.pickNo - 1])).toBe(true);
    expect(play.filled).toBe(room.filter((p) => p.instead != null).length);
    expect(play.filled).toBeGreaterThan(0);
    expect(room.filter((p) => p.real).length + play.filled).toBe(room.length);
    // Before his first pick nothing differs from the real draft.
    expect(play.picks.slice(0, 4).map((p) => p.key)).toEqual(realKeys.slice(0, 4));
  });

  it("the team he really drafted is read on the same board, beside the played ones", () => {
    const { done, sleeper } = real();
    const draft = replayDraft(sleeper);
    const mine = trialRealTeam(draft, PLAIN, CTX)!;
    const realMine = done.picks.filter((p) => p.rosterId === 3).map((p) => PLAIN.find((r) => r.key === p.key)!);
    expect(mine.picks).toBe(5);
    expect(mine.blend).toBe(realMine.reduce((s, r) => s + r.blend, 0));
    expect(trialRealTeam(draftOf(), PLAIN, CTX)).toBeNull();
    // A trial of it: one room a seed, the room model's picks counted.
    const rooms = runTrial(practiceTrial({ draft, rows: PLAIN, ctx: CTX, seeds: [5], rules: ["blend", "market"] }));
    expect(rooms[0].filled).toBeGreaterThan(0);
    expect(rooms[0].advised).toBeNull();
  });
});
