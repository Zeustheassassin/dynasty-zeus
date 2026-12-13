import { describe, it, expect } from "vitest";
import { OWNER_PICK_WEIGHT, type OwnerPickSignal } from "@/lib/helpers/draftPrediction";
import { isPracticeDraftId } from "@/lib/helpers/practiceDraft";
import {
  ROOKIE_PRACTICE_SESSION_VERSION, ROOKIE_ROOM_MODEL, ROOKIE_ROOM_REACH,
  readRookiePracticeSession, rookieBoardPredictions, rookieColumnsWithSeat, rookiePracticeBack, rookiePracticeBoardPicks, rookiePracticeClock,
  rookiePracticeDraft, rookiePracticeDraftId, rookiePracticeFits, rookiePracticeKeyIn, rookiePracticeMarket, rookiePracticeMarketOrder,
  rookiePracticeMovePick, rookiePracticeOdds, rookiePracticeOrder, rookiePracticePlan, rookiePracticePool, rookiePracticeRestart, rookiePracticeRun, rookiePracticeSession,
  rookiePracticeSetup, rookiePracticeSinceMine, rookiePracticeSleeperPicks, rookiePracticeStart, rookiePracticeTake, rookieRoomDraw, rookieRoomOdds,
  type RookiePracticePlan, type RookiePracticePlanInput, type RookiePracticePlayer, type RookiePracticeState,
} from "@/lib/helpers/practiceRookie";
import type { RookieBoardPlayer } from "@/lib/types";

// The practice rookie draft's engine (practice draft plan P3, 2026-12-12).

const TEAMS = 4;
const rosters = Array.from({ length: TEAMS }, (_, i) => ({ roster_id: i + 1, owner_id: `u${i + 1}`, co_owners: null }));
/** Each team's own pick in rounds 1 to 3 of `season`, with `moved` (`round|from` → holder) applied. */
const picksOf = (season: string, moved: Record<string, number> = {}, rounds = 3) =>
  Array.from({ length: rounds }, (_, r) => rosters.map((t) => ({
    season, round: r + 1, roster_id: t.roster_id, owner_id: moved[`${r + 1}|${t.roster_id}`] ?? t.roster_id,
  }))).flat();
const input = (over: Partial<RookiePracticePlanInput> = {}): RookiePracticePlanInput => ({
  picks: [...picksOf("2027"), ...picksOf("2028")], rosters, myRosterId: 2, boardClass: 2027, ...over,
});
const planOf = (over: Partial<RookiePracticePlanInput> = {}): RookiePracticePlan => {
  const r = rookiePracticePlan(input(over));
  if (!r.ok) throw new Error(r.why);
  return r.plan;
};
/** A name of letters alone (a normalized name drops digits), one per number. */
const nameOf = (i: number): string => `Player ${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(97 + (i % 26))}`;
const rookie = (i: number, over: Partial<RookieBoardPlayer> = {}): RookieBoardPlayer =>
  ({ player_id: `p${i}`, name: nameOf(i), position: ["QB", "RB", "WR", "TE"][i % 4], team: "", adp: i, fcValue: 5000 - i * 10, ...over });
const market = (n = 40): RookieBoardPlayer[] => Array.from({ length: n }, (_, i) => rookie(i + 1));
const pool = (n = 40): RookiePracticePlayer[] => rookiePracticePool(market(n));
const start = (over: Partial<RookiePracticePlanInput> = {}, seed = 7): RookiePracticeState =>
  rookiePracticeStart(rookiePracticeSetup(planOf(over), { seed, leagueId: "L1", startedAt: 1 }));
const draft = (over: Record<string, unknown>) => ({
  draft_id: "D1", league_id: "L1", season: "2027", status: "pre_draft", type: "linear", settings: { teams: TEAMS, rounds: 3 }, rounds: 3, ...over,
}) as never;

describe("rookiePracticePlan: what a practice of the league's next rookie draft would be", () => {
  it("drafts the earliest class the league holds picks of, in the app's projected order when Sleeper has none", () => {
    const plan = planOf({ projectedSlot: (rid) => ({ 1: 3, 2: 1, 3: 4, 4: 2 })[rid] ?? null });
    expect(plan.season).toBe("2027");
    expect(plan.orderSource).toBe("projected");
    expect(plan.columns).toEqual([2, 4, 1, 3]);
    expect(plan.mySeat).toBe(1);
    expect(plan.typeSet).toBe(false);
  });

  it("falls back to the standings when the projection has no read for every team", () => {
    const plan = planOf({ projectedSlot: (rid) => (rid === 1 ? 1 : null), standingRank: (rid) => 5 - rid });
    expect(plan.orderSource).toBe("standings");
    expect(plan.columns).toEqual([4, 3, 2, 1]);
  });

  it("takes Sleeper's order, rounds and type from the class's own draft when it is listed and not started", () => {
    const plan = planOf({ drafts: [draft({ type: "snake", settings: { teams: TEAMS, rounds: 5 }, slot_to_roster_id: { 1: 3, 2: 1, 3: 2, 4: 4 } })] });
    expect(plan.orderSource).toBe("set");
    expect(plan.columns).toEqual([3, 1, 2, 4]);
    expect(plan.rounds).toBe(5);
    expect(plan.type).toBe("snake");
    expect(plan.typeSet).toBe(true);
    expect(plan.mySeat).toBe(3);
  });

  it("reads the order through draft_order and each user's roster when the slots aren't mapped", () => {
    const plan = planOf({ drafts: [draft({ draft_order: { u4: 1, u3: 2, u2: 3, u1: 4 } })] });
    expect(plan.orderSource).toBe("set");
    expect(plan.columns).toEqual([4, 3, 2, 1]);
  });

  it("an order Sleeper hasn't finished is not an order", () => {
    const plan = planOf({ drafts: [draft({ slot_to_roster_id: { 1: 3, 2: 1 } })] });
    expect(plan.orderSource).toBe("standings");
    // The draft still says how long it is and what type.
    expect(plan.typeSet).toBe(true);
  });

  it("borrows the type of the league's last rookie draft until the class's own is listed", () => {
    const last = draft({ season: "2026", status: "complete", type: "snake", settings: { teams: TEAMS, rounds: 5 } });
    const plan = planOf({ drafts: [last] });
    expect(plan.type).toBe("snake");
    expect(plan.typeSet).toBe(false);
    // How long: the league's setting, else the rounds it holds picks of, else its last draft's.
    expect(plan.rounds).toBe(3);
    expect(planOf({ leagueDraftRounds: 4, drafts: [last] }).rounds).toBe(4);
    const roundless = picksOf("2027").map((p) => ({ ...p, round: 0 }));
    expect(planOf({ picks: roundless, drafts: [last] }).rounds).toBe(5);
    expect(planOf({ picks: roundless }).rounds).toBe(4);
  });

  it("a startup is never the rookie draft", () => {
    const plan = planOf({ drafts: [draft({ status: "drafting", settings: { teams: TEAMS, rounds: 28 }, rounds: 28 })] });
    expect(plan.orderSource).toBe("standings");
  });

  it("has nothing to practice once the class's real draft has started or finished", () => {
    const live = rookiePracticePlan(input({ drafts: [draft({ status: "drafting" })] }));
    expect(live.ok).toBe(false);
    if (!live.ok) expect(live.why).toContain("under way");
    const done = rookiePracticePlan(input({ drafts: [draft({ status: "complete" })] }));
    expect(done.ok).toBe(false);
    if (!done.ok) expect(done.why).toContain("is done");
  });

  it("drafts the class the user's board is on, or none", () => {
    const ahead = rookiePracticePlan(input({ picks: picksOf("2028"), boardClass: 2027 }));
    expect(ahead.ok).toBe(false);
    if (!ahead.ok) expect(ahead.why).toContain("2028");
    const behind = rookiePracticePlan(input({ boardClass: 2028 }));
    expect(behind.ok).toBe(false);
    // The class not known yet: the league alone decides.
    expect(rookiePracticePlan(input({ boardClass: null })).ok).toBe(true);
  });

  it("needs picks and a team of the user's", () => {
    expect(rookiePracticePlan(input({ picks: [] })).ok).toBe(false);
    expect(rookiePracticePlan(input({ myRosterId: null })).ok).toBe(false);
    expect(rookiePracticePlan(input({ myRosterId: 9 })).ok).toBe(false);
  });

  it("carries the picks that have changed hands", () => {
    const plan = planOf({ picks: picksOf("2027", { "1|1": 2, "3|4": 1 }) });
    expect(plan.owners).toEqual({ "1|1": 2, "3|4": 1 });
  });

  it("kicker picks are the whole order, each held by whoever holds the kicker", () => {
    const kickers = [1, 2].flatMap((round) => [3, 1, 4, 2].map((owner, i) => ({
      season: "2027", round, roster_id: owner, owner_id: owner, slot: `${round}.${String(i + 1).padStart(2, "0")}`, kicker: { player_id: `k${round}${i}`, name: "K" },
    }))) as never;
    const plan = planOf({ picks: kickers });
    expect(plan.orderSource).toBe("kickers");
    expect(plan.rounds).toBe(2);
    expect(plan.mySeat).toBeNull();
    expect(plan.kickerOrder?.map((o) => o.rosterId)).toEqual([3, 1, 4, 2, 3, 1, 4, 2]);
    expect(plan.kickerOrder?.every((o) => o.fromRosterId === null)).toBe(true);
    // A round of kickers still being drafted isn't an order.
    const part = rookiePracticePlan(input({ picks: (kickers as never[]).slice(0, 3) }));
    expect(part.ok).toBe(false);
  });
});

describe("the order of a practice", () => {
  const plan = { teams: 4, rounds: 2, columns: [10, 20, 30, 40], owners: { "2|20": 40 }, kickerOrder: null };

  it("linear repeats the columns and a trade follows the roster the pick came from", () => {
    const order = rookiePracticeOrder(plan, "linear");
    expect(order.map((o) => o.slot)).toEqual(["1.01", "1.02", "1.03", "1.04", "2.01", "2.02", "2.03", "2.04"]);
    expect(order.map((o) => o.rosterId)).toEqual([10, 20, 30, 40, 10, 40, 30, 40]);
    expect(order[5].fromRosterId).toBe(20);
  });

  it("a snake runs the even rounds back", () => {
    const order = rookiePracticeOrder(plan, "snake");
    expect(order.slice(4).map((o) => o.fromRosterId)).toEqual([40, 30, 20, 10]);
    // 2.03 is roster 20's own pick, traded to 40.
    expect(order[6]).toMatchObject({ slot: "2.03", rosterId: 40, fromRosterId: 20 });
  });

  it("the user's seat moves him and leaves the others in their order", () => {
    expect(rookieColumnsWithSeat([10, 20, 30, 40], 30, 1)).toEqual([30, 10, 20, 40]);
    expect(rookieColumnsWithSeat([10, 20, 30, 40], 10, 4)).toEqual([20, 30, 40, 10]);
    expect(rookieColumnsWithSeat([10, 20, 30, 40], 10, 99)).toEqual([20, 30, 40, 10]);
    expect(rookieColumnsWithSeat([10, 20, 30, 40], 99, 1)).toEqual([10, 20, 30, 40]);
  });

  it("the setup applies his seat and type only where Sleeper hasn't said", () => {
    const free = planOf();
    const moved = rookiePracticeSetup(free, { seed: 1, leagueId: "L1", seat: 4, type: "snake" });
    expect(moved.columns[3]).toBe(2);
    expect(moved.type).toBe("snake");
    expect(moved.variance).toBe("real");
    const set = planOf({ drafts: [draft({ slot_to_roster_id: { 1: 3, 2: 1, 3: 2, 4: 4 } })] });
    const kept = rookiePracticeSetup(set, { seed: 1, leagueId: "L1", seat: 1, type: "snake" });
    expect(kept.columns).toEqual([3, 1, 2, 4]);
    expect(kept.type).toBe("linear");
  });
});

describe("the market a practice room drafts from", () => {
  it("keeps the four positions, each rookie once, by Sleeper id or name", () => {
    const p = rookiePracticePool([
      rookie(1), rookie(1), rookie(2, { position: "K" }), rookie(3, { player_id: null, name: "No Id Jr." }), rookie(4, { player_id: "x", name: "No Id" }),
    ]);
    expect(p.map((x) => x.key)).toEqual(["p1", "name:noid"]);
    expect(rookiePracticeKeyIn(p, { player_id: null, name: "No Id" })).toBe("name:noid");
    expect(rookiePracticeKeyIn(p, { player_id: "p1", name: "Somebody Else" })).toBe("p1");
    expect(rookiePracticeKeyIn(p, { player_id: "zz", name: "Nobody" })).toBeNull();
    expect(rookiePracticeMarket(p)[1]).toMatchObject({ player_id: null, name: "No Id Jr." });
  });

  it("orders the rookies the market reads, and puts the rest after by name, never in the board's order", () => {
    const list = [
      rookie(1, { name: "Zed Unread", fcValue: 0, adp: Number.MAX_SAFE_INTEGER }),
      rookie(2, { name: "Abe Unread", fcValue: 0, adp: Number.MAX_SAFE_INTEGER }),
      rookie(3, { name: "Low Value", fcValue: 100 }),
      rookie(4, { name: "High Value", fcValue: 900 }),
      rookie(5, { name: "Adp Only", fcValue: 0, adp: 12 }),
    ];
    const out = rookiePracticeMarketOrder(list, { valueOf: (r) => r.fcValue, consensusPickOf: () => undefined, consensusActive: false });
    expect(out.read).toBe(3);
    expect(out.market.map((r) => r.name)).toEqual(["High Value", "Low Value", "Adp Only", "Abe Unread", "Zed Unread"]);
  });
});

describe("one pick of the room", () => {
  const at = { pickNo: 1, round: 1, rosterId: 1 };

  it("spreads a pick over those left: the chances sum to 1 and the best left is the likeliest", () => {
    const odds = rookieRoomOdds(pool(), new Set(["p1", "p3"]), at);
    expect(odds.reduce((s, o) => s + o.chance, 0)).toBeCloseTo(1, 10);
    expect(odds[0]).toMatchObject({ key: "p2", market: 2, place: 1 });
    expect(odds[1]).toMatchObject({ key: "p4", market: 4, place: 2 });
    expect(odds.every((o, i) => i === 0 || o.chance <= odds[i - 1].chance)).toBe(true);
  });

  it("follows the market closest in round 1 and strays further the deeper the pick", () => {
    const p = pool(200);
    const top = (pickNo: number, round: number) => rookieRoomOdds(p, new Set(), { pickNo, round, rosterId: 1 })[0].chance;
    expect(top(1, 1)).toBeGreaterThan(top(13, 2));
    expect(top(13, 2)).toBeGreaterThan(top(37, 4));
    // The fitted room, as the check measured it: about 6 in 10 at the top of round 1, about 1 in 4 to 1 in 5 after.
    expect(top(6, 1)).toBeGreaterThan(0.5);
    expect(top(6, 1)).toBeLessThan(0.7);
    expect(top(30, 3)).toBeGreaterThan(0.15);
    expect(top(30, 3)).toBeLessThan(0.3);
  });

  it("reads no further down than the reach", () => {
    expect(rookieRoomOdds(pool(300), new Set(), at)).toHaveLength(ROOKIE_ROOM_REACH);
  });

  it("a tight room picks among the user's top numbers; a loose one spreads wider", () => {
    const p = pool();
    expect(rookieRoomOdds(p, new Set(), { pickNo: 14, round: 2, rosterId: 1 }, "tight")).toHaveLength(3);
    expect(rookieRoomOdds(p, new Set(), { pickNo: 40, round: 4, rosterId: 1 }, "tight")).toHaveLength(4);
    const real = rookieRoomOdds(p, new Set(), { pickNo: 14, round: 2, rosterId: 1 })[0].chance;
    const loose = rookieRoomOdds(p, new Set(), { pickNo: 14, round: 2, rosterId: 1 }, "loose")[0].chance;
    expect(loose).toBeLessThan(real);
  });

  it("a manager who took a player in his other drafts is likelier to take him, by the board's weight", () => {
    const signal: OwnerPickSignal = { drafts: 3, completeDrafts: 3, took: new Map([["p6", 3]]), goneInLive: new Map() };
    const signals = new Map([[1, signal]]);
    const p = pool();
    const pick = { pickNo: 14, round: 2, rosterId: 1 };
    const plain = rookieRoomOdds(p, new Set(), pick);
    const lean = rookieRoomOdds(p, new Set(), pick, "real", { signals });
    const at6 = (odds: typeof plain) => odds.find((o) => o.key === "p6")!;
    expect(at6(lean).chance).toBeGreaterThan(at6(plain).chance * 5);
    expect(at6(lean).took).toEqual({ took: 3, of: 3 });
    expect(at6(plain).took).toBeNull();
    // The other teams read nothing of his.
    expect(rookieRoomOdds(p, new Set(), { ...pick, rosterId: 2 }, "real", { signals })).toEqual(plain);
    // The ratio against a player he never took is e^(weight × share), share = took ÷ (of + 3).
    const ratio = (at6(lean).chance / lean[0].chance) / (at6(plain).chance / plain[0].chance);
    expect(ratio).toBeCloseTo(Math.exp(OWNER_PICK_WEIGHT * (3 / 6)), 6);
  });

  it("a pool rookie with no Sleeper id is found in a manager's drafts by name", () => {
    const signal: OwnerPickSignal = { drafts: 1, completeDrafts: 1, took: new Map([["s9", 1]]), goneInLive: new Map() };
    const p = rookiePracticePool([rookie(1), rookie(2, { player_id: null, name: "Name Only" })]);
    const odds = rookieRoomOdds(p, new Set(), { pickNo: 14, round: 2, rosterId: 1 }, "real", { signals: new Map([[1, signal]]), nameIds: new Map([["nameonly", "s9"]]) });
    expect(odds[1].took).toEqual({ took: 1, of: 1 });
  });

  it("draws by the seed and the pick number alone", () => {
    const odds = rookieRoomOdds(pool(), new Set(), at);
    expect(rookieRoomDraw(odds, 11, 5)).toEqual(rookieRoomDraw(odds, 11, 5));
    const drawn = new Set(Array.from({ length: 200 }, (_, seed) => rookieRoomDraw(odds, seed, 5)!.key));
    expect(drawn.size).toBeGreaterThan(2);
    expect(rookieRoomDraw([], 1, 1)).toBeNull();
  });

  it("the shipped room is the fitted one", () => {
    expect(ROOKIE_ROOM_MODEL.left).toBeLessThan(0);
    expect(ROOKIE_ROOM_MODEL.round1).toBeLessThan(0);
    expect(ROOKIE_ROOM_MODEL.depth).toBeLessThan(0);
    expect(ROOKIE_ROOM_MODEL.fitted?.drafts).toBeGreaterThan(50);
  });
});

describe("a practice, pick by pick", () => {
  // Order (standings fallback, roster id order): 1, 2, 3, 4 each round; the user is roster 2.
  it("the clock knows whose pick it is and how far the user's next one is", () => {
    const s = start();
    const clock = rookiePracticeClock(s);
    expect(clock).toMatchObject({ done: false, mine: false, myNextIn: 1, made: 0, total: 12 });
    expect(clock.pick?.slot).toBe("1.01");
    expect(clock.myPicks.map((p) => p.slot)).toEqual(["1.02", "2.02", "3.02"]);
  });

  it("the room runs to the user's pick and stops; his pick is any rookie still there", () => {
    const p = pool();
    let s = rookiePracticeRun(start(), p, { to: "mine" });
    expect(s.picks).toHaveLength(1);
    expect(s.picks[0]).toMatchObject({ pickNo: 1, rosterId: 1, by: "room" });
    expect(s.picks[0].chance).toBeGreaterThan(0);
    expect(rookiePracticeRun(s, p, { to: "mine" })).toBe(s);
    expect(rookiePracticeOdds(s, p).some((o) => o.key === s.picks[0].key)).toBe(false);

    const gone = rookiePracticeTake(s, p, s.picks[0].key);
    expect(gone.ok).toBe(false);
    expect(rookiePracticeTake(s, p, "nobody").ok).toBe(false);
    const free = p.find((x) => x.key !== s.picks[0].key && x.key !== "p1" && x.key !== "p2")!;
    const mine = rookiePracticeTake(s, p, free.key);
    expect(mine.ok).toBe(true);
    if (!mine.ok) return;
    s = mine.state;
    expect(s.picks[1]).toMatchObject({ pickNo: 2, rosterId: 2, by: "me", key: free.key, chance: null });
    expect(s.picks[1].market).toBe(p.indexOf(free) + 1);
    // It isn't his pick any more.
    expect(rookiePracticeTake(s, p, "p9").ok).toBe(false);
  });

  it("one pick at a time, and the rest with the room in his seat", () => {
    const p = pool();
    const one = rookiePracticeRun(start(), p, { to: "one" });
    expect(one.picks).toHaveLength(1);
    // His pick is next: "one" leaves it to him.
    expect(rookiePracticeRun(one, p, { to: "one" })).toBe(one);
    const all = rookiePracticeRun(one, p, { to: "end", seat: "room" });
    expect(all.picks).toHaveLength(12);
    expect(new Set(all.picks.map((x) => x.key)).size).toBe(12);
    expect(rookiePracticeClock(all)).toMatchObject({ done: true, pick: null, mine: false, myNextIn: null });
    expect(rookiePracticeRun(all, p, { to: "end", seat: "room" })).toBe(all);
  });

  it("is a function of the seed, the market and his picks: the same again, another room on another seed", () => {
    const p = pool();
    const play = (seed: number) => rookiePracticeRun(start({}, seed), p, { to: "end", seat: "room" }).picks.map((x) => x.key);
    expect(play(7)).toEqual(play(7));
    const others = new Set(Array.from({ length: 12 }, (_, seed) => play(seed).join(",")));
    expect(others.size).toBeGreaterThan(6);
  });

  it("stepping back changes only what follows", () => {
    const p = pool();
    let s = rookiePracticeRun(start(), p, { to: "mine" });
    const first = s.picks[0].key;
    const take = (state: RookiePracticeState, n: number) => {
      const free = p.filter((x) => !state.picks.some((k) => k.key === x.key))[n];
      const r = rookiePracticeTake(state, p, free.key);
      if (!r.ok) throw new Error(r.why);
      return r.state;
    };
    s = rookiePracticeRun(take(s, 0), p, { to: "mine" });
    expect(s.picks).toHaveLength(5);
    const after = s.picks.slice(2).map((x) => x.key);

    const back = rookiePracticeBack(s, "myLast");
    expect(back.picks).toHaveLength(1);
    expect(back.picks[0].key).toBe(first);
    // The same pick of his: the same room after it.
    expect(rookiePracticeRun(take(back, 0), p, { to: "mine" }).picks.slice(2).map((x) => x.key)).toEqual(after);
    expect(rookiePracticeBack(s, "one").picks).toHaveLength(4);
    expect(rookiePracticeBack(rookiePracticeStart(s.setup), "one").picks).toHaveLength(0);
    expect(rookiePracticeSinceMine(s.picks)).toBe(2);
    expect(rookiePracticeSinceMine(back.picks)).toBe(0);

    expect(rookiePracticeRestart(s).picks).toHaveLength(0);
    expect(rookiePracticeRestart(s).setup.seed).toBe(s.setup.seed);
    expect(rookiePracticeRestart(s, 99).setup.seed).toBe(99);
  });

  it("ends when the pool runs out", () => {
    const p = pool(5);
    const s = rookiePracticeRun(start(), p, { to: "end", seat: "room" });
    expect(s.picks).toHaveLength(5);
    expect(s.ended).toBe(true);
    expect(rookiePracticeClock(s).done).toBe(true);
    expect(rookiePracticeBack(s, "one")).toMatchObject({ ended: false });
  });

  it("says what the board would have predicted at each pick: the best left, or the manager's own", () => {
    const p = pool();
    const s = rookiePracticeRun(start(), p, { to: "end", seat: "room" });
    const said = rookieBoardPredictions(s, p);
    expect(said).toHaveLength(12);
    // With nothing from other drafts the board predicts the best left on the market.
    const gone = new Set<string>();
    s.picks.forEach((pick, i) => {
      expect(said[i]).toBe(p.find((x) => !gone.has(x.key))!.key);
      gone.add(pick.key);
    });
    const signal: OwnerPickSignal = { drafts: 4, completeDrafts: 4, took: new Map([["p2", 4]]), goneInLive: new Map() };
    expect(rookieBoardPredictions(rookiePracticeStart(s.setup), p, { signals: new Map([[1, signal]]) })).toEqual([]);
    const first = { ...rookiePracticeStart(s.setup), picks: s.picks.slice(0, 1) };
    // Round 1's weight (4.7 × 4 ÷ 7) is worth more than the step from the market's first to its second.
    expect(rookieBoardPredictions(first, p, { signals: new Map([[1, signal]]) })).toEqual(["p2"]);
    expect(rookieBoardPredictions(first, p, { signals: new Map([[3, signal]]) })).toEqual(["p1"]);
  });
});

describe("a practice as the Live Draft Board reads a draft", () => {
  const p = rookiePracticePool([...market(10), rookie(50, { player_id: null, name: "Name Only", fcValue: 1 })]);
  const s = rookiePracticeRun(start({ picks: picksOf("2027", { "2|1": 2 }) }), p, { to: "end", seat: "room" });

  it("is a draft with a practice id, drafting until its last pick", () => {
    const open = rookiePracticeDraft(rookiePracticeStart(s.setup));
    expect(open.status).toBe("drafting");
    expect(isPracticeDraftId(open.draft_id)).toBe(true);
    expect(open.draft_id).toBe(rookiePracticeDraftId(s.setup));
    expect(open.settings.rounds).toBe(3);
    expect(open.slot_to_roster_id).toEqual({ 1: 1, 2: 2, 3: 3, 4: 4 });
    expect(rookiePracticeDraft({ ...s, picks: s.picks.slice(0, 11), ended: false }).status).toBe("drafting");
  });

  it("lists its picks as Sleeper does, a rookie with no id by his name key", () => {
    const picks = rookiePracticeSleeperPicks(s, p, "me");
    expect(picks).toHaveLength(11);
    expect(picks.map((x) => x.pick_no)).toEqual(Array.from({ length: 11 }, (_, i) => i + 1));
    expect(picks[4]).toMatchObject({ round: 2, draft_slot: 1, roster_id: 2 });
    const named = picks.find((x) => x.player_id === "name:nameonly")!;
    expect(named.metadata).toMatchObject({ first_name: "Name", last_name: "Only", years_exp: "0" });
    // The room's picks are nobody's account; his own are his.
    expect(picks.every((x) => x.picked_by === "")).toBe(true);
    const mine = rookiePracticeTake(rookiePracticeRun(rookiePracticeStart(s.setup), p, { to: "mine" }), p, "p10");
    if (!mine.ok) throw new Error(mine.why);
    expect(rookiePracticeSleeperPicks(mine.state, p, "me")[1].picked_by).toBe("me");
  });

  it("gives the grid every cell with who holds it", () => {
    const cells = rookiePracticeBoardPicks(s.setup);
    expect(cells).toHaveLength(12);
    expect(cells[4]).toMatchObject({ season: "2027", round: 2, slot: "2.01", roster_id: 1, owner_id: 2 });
  });
});

describe("a practice kept in the browser", () => {
  const p = pool(8);
  const s = rookiePracticeRun(start(), p, { to: "mine" });

  it("reads back what it kept, for the league it was kept for", () => {
    const kept = JSON.parse(JSON.stringify(rookiePracticeSession(s, p)));
    expect(kept.v).toBe(ROOKIE_PRACTICE_SESSION_VERSION);
    const read = readRookiePracticeSession(kept, "L1");
    expect(read?.state.picks).toEqual(s.picks);
    expect(read?.pool).toEqual(p);
    expect(readRookiePracticeSession(kept, "L2")).toBeNull();
    expect(readRookiePracticeSession(kept, null)).toBeNull();
  });

  it("drops anything else", () => {
    const kept = JSON.parse(JSON.stringify(rookiePracticeSession(s, p)));
    expect(readRookiePracticeSession(null, "L1")).toBeNull();
    expect(readRookiePracticeSession("x", "L1")).toBeNull();
    expect(readRookiePracticeSession({ ...kept, v: 0 }, "L1")).toBeNull();
    expect(readRookiePracticeSession({ ...kept, pool: null }, "L1")).toBeNull();
    expect(readRookiePracticeSession({ ...kept, state: { ...kept.state, setup: { ...kept.state.setup, variance: "wild" } } }, "L1")).toBeNull();
    expect(readRookiePracticeSession({ ...kept, state: { ...kept.state, setup: { ...kept.state.setup, order: [] } } }, "L1")).toBeNull();
    expect(readRookiePracticeSession({ ...kept, state: { ...kept.state, setup: { ...kept.state.setup, type: "auction" } } }, "L1")).toBeNull();
  });

  it("fits the league while its class, teams and the user's team are the same", () => {
    const league = { season: "2027", rosterIds: [1, 2, 3, 4], myRosterId: 2 };
    expect(rookiePracticeFits(s.setup, league)).toBe(true);
    expect(rookiePracticeFits(s.setup, { ...league, season: "2028" })).toBe(false);
    expect(rookiePracticeFits(s.setup, { ...league, rosterIds: [1, 2, 3] })).toBe(false);
    expect(rookiePracticeFits(s.setup, { ...league, rosterIds: [1, 2, 3, 5] })).toBe(false);
    expect(rookiePracticeFits(s.setup, { ...league, myRosterId: 3 })).toBe(false);
  });
});

// P4 (2026-12-12): a pick still to come moved by hand.
describe("moving a pick in a practice rookie draft", () => {
  it("gives a pick still to come to another team; refuses one made, an unknown team, and its holder", () => {
    const s = start();
    const pick = s.setup.order[5];
    const to = pick.rosterId === 2 ? 3 : 2;
    const r = rookiePracticeMovePick(s, pick.pickNo, to);
    if (!r.ok) throw new Error(r.why);
    expect(r.state.setup.order[5].rosterId).toBe(to);
    expect(r.state.setup.order[5].fromRosterId).toBe(pick.fromRosterId);
    expect(rookiePracticeBoardPicks(r.state.setup)[5].owner_id).toBe(to);
    expect(rookiePracticeMovePick(s, pick.pickNo, pick.rosterId).ok).toBe(false);
    expect(rookiePracticeMovePick(s, pick.pickNo, 99).ok).toBe(false);
    const run = rookiePracticeRun(s, pool(), { to: "one", seat: "user" });
    expect(rookiePracticeMovePick(run, 1, to === 3 ? 2 : 3)).toEqual({ ok: false, why: `Pick ${s.setup.order[0].slot} is made already: only a pick still to come can move.` });
    // Start over keeps it.
    expect(rookiePracticeRestart(r.state).setup.order[5].rosterId).toBe(to);
  });
});
