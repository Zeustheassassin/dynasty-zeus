// Startup draft plan S7 (2026-12-10): startup picks as assets. The user, 12/09: startups are "always Snake and they
// are frequently Third Round Reversal and there are very frequently draftpick trades galore during a startup". A
// startup pick is worth the player it takes: on the user's side the best of his board the room is likely to leave, on
// the market's the Nth best still there; depth counts for less, as rooms trade it (257 real trades of startup picks).

import { describe, it, expect } from "vitest";
import { MARKET_BOARD, marketShift } from "@/lib/helpers/startupMarketBoard";
import {
  LIKELY_SHOWN, ROOM_SPREAD, STARTUP_DEPTH, depthFloor, depthValue, plainPickOrder, roomOrder, startupPickModel, stillThere,
  type StartupPickModelInput,
} from "@/lib/helpers/startupPicks";
import type { StartupPoolRow } from "@/lib/helpers/startupPool";
import { packageValue } from "@/lib/helpers/valueEngine/packageValue";

const TEAMS = 4, ROUNDS = 10;
/** Player i (1 = best): worth 6,000 falling 4% a place on both sides, usually taken at pick i. */
const valueOf = (i: number) => Math.round(6000 * 0.96 ** (i - 1));
const row = (i: number, over: Partial<StartupPoolRow> = {}): StartupPoolRow => ({
  key: `p${i}`, kind: "player", playerId: `p${i}`, name: `Player ${i}`, pos: "WR", team: null, age: null,
  market: valueOf(i), model: valueOf(i), own: null, blend: valueOf(i), basis: "both", gap: 0, adp: i,
  rank: i, posRank: i, marketRank: i, modelRank: i, taken: false, ...over,
});
const pickRow = (n: number, value: number, over: Partial<StartupPoolRow> = {}): StartupPoolRow => ({
  key: `pick:1.0${n}`, kind: "pick", playerId: null, name: `Rookie pick 1.0${n}`, pos: "PICK", team: null, age: null,
  market: value, model: null, own: value, blend: value, basis: "own", gap: 0, adp: null,
  rank: 0, posRank: n, marketRank: null, modelRank: null, taken: false, pick: { n, slot: `1.0${n}`, round: 1, inRound: n, next: n === 1 }, ...over,
});
const ranked = (rows: StartupPoolRow[]): StartupPoolRow[] =>
  [...rows].sort((a, b) => b.blend - a.blend).map((r, i) => ({ ...r, rank: i + 1 }));
const POOL = Array.from({ length: 60 }, (_, i) => row(i + 1));
const model = (over: Partial<StartupPickModelInput> = {}) => startupPickModel({
  rows: POOL, teams: TEAMS, order: plainPickOrder(TEAMS, ROUNDS), made: new Set(), myRosterIds: new Set(), ...over,
});
/** An order in which roster 1 holds the given picks and roster 2 the rest. */
const orderWithMine = (mine: number[]) => plainPickOrder(TEAMS, ROUNDS).map((o) => ({ ...o, ownerRosterId: mine.includes(o.pickNo) ? 1 : 2, originalRosterId: 2 }));

describe("depth: under the market's value at the end of round 7, a value counts for less", () => {
  it("the floor is the market's value at the last pick of round 7, of the whole pool", () => {
    expect(STARTUP_DEPTH).toEqual({ round: 7, power: 0.9 });
    expect(depthFloor(POOL, TEAMS)).toBe(valueOf(28));
    // Taken rows count: the floor doesn't move as the draft goes. A pool that isn't that deep has none.
    expect(depthFloor(POOL.map((r) => ({ ...r, taken: true })), TEAMS)).toBe(valueOf(28));
    expect(depthFloor(POOL.slice(0, 20), TEAMS)).toBe(0);
    expect(depthFloor(POOL, 0)).toBe(0);
  });

  it("a value at the floor or over is itself; under it, v0 × (v ÷ v0)^1.9", () => {
    expect(depthValue(5000, 2860)).toBe(5000);
    expect(depthValue(2860, 2860)).toBe(2860);
    expect(depthValue(1430, 2860)).toBeCloseTo(2860 * 0.5 ** 1.9, 6);
    expect(depthValue(1430, 2860)).toBeLessThan(1430 * 0.55);
    expect(depthValue(0, 2860)).toBe(0);
    expect(depthValue(900, 0)).toBe(900);
  });

  it("the real 1-for-2s of deep picks come out near even on it, where the plain values had the two picks far ahead", () => {
    // 150 for 176 + 198, on the market's curve of 12/10 (1,698 for 1,418 + 1,213), floor 2,860, k 1.45.
    const plain = packageValue([1418, 1213], 1.45) / 1698;
    const deep = packageValue([depthValue(1418, 2860), depthValue(1213, 2860)], 1.45) / depthValue(1698, 2860);
    expect(plain).toBeGreaterThan(1.2);
    expect(deep).toBeGreaterThan(0.95);
    expect(deep).toBeLessThan(1.1);
  });
});

// 2026-12-12, the user: "can we make a toggle that turns it off and follows essentially fantasy calcs values".
describe("roomOrder with Sleeper's ADP off: the market's order, moved by position", () => {
  const order = (rows: StartupPoolRow[], kickerRoomOf?: (n: number) => { pickNo: number } | null) =>
    [...roomOrder(rows, kickerRoomOf, undefined, "market")].sort((a, b) => a[1] - b[1]).map(([k]) => k);

  it("doesn't read the ADP at all: a stale list can't move anybody", () => {
    // The ADP has the pool upside down; every player is a back, so the market's order is the board.
    const rows = POOL.map((r, i) => ({ ...r, pos: "RB", adp: POOL.length - i }));
    expect(order(rows)).toEqual(POOL.map((r) => r.key));
    // With the ADP on, the same rows follow the ADP.
    expect(roomOrder(rows).get("p60")).toBeLessThan(10);
    // And a pool with no ADP reads the same off as it does with one.
    expect(order(rows.map((r) => ({ ...r, adp: null })))).toEqual(order(rows));
  });

  it("takes a tight end earlier and a receiver later than the market has them, never out of order within a position", () => {
    const pos = ["QB", "RB", "WR", "TE"];
    const rows = POOL.map((r, i) => ({ ...r, pos: pos[i % 4] }));
    const at = roomOrder(rows, null, undefined, "market");
    // The fitted shift at the middle of the pool: tight ends up, receivers down.
    expect(marketShift("TE", 28)).toBeLessThan(0);
    expect(marketShift("WR", 27)).toBeGreaterThan(0);
    const moved = (key: string) => at.get(key)! - Number(key.slice(1));
    const tes = rows.filter((r) => r.pos === "TE").map((r) => moved(r.key)), wrs = rows.filter((r) => r.pos === "WR").map((r) => moved(r.key));
    expect(Math.max(...tes)).toBeLessThanOrEqual(0);
    expect(tes.some((x) => x < 0)).toBe(true);
    expect(Math.min(...wrs)).toBeGreaterThanOrEqual(0);
    expect(wrs.some((x) => x > 0)).toBe(true);
    for (const p of pos) {
      const own = rows.filter((r) => r.pos === p).map((r) => at.get(r.key)!);
      expect([...own].sort((a, b) => a - b)).toEqual(own);
    }
    expect(new Set(at.values()).size).toBe(rows.length);
  });

  it("a player the market doesn't price is read on the blend, one worth nothing sits last, and kickers keep their picks", () => {
    const rows = [row(1, { pos: "RB" }), row(2, { pos: "RB", market: 0, blend: valueOf(2) }), row(3, { pos: "RB" }), row(4, { pos: "RB", market: 0, blend: 0 }), pickRow(1, 5000)];
    expect(order(rows, () => ({ pickNo: 2 }))).toEqual(["p1", "pick:1.01", "p2", "p3", "p4"]);
  });

  it("the pick value chart reads the board it is given, with that board's spread", () => {
    const rows = POOL.map((r, i) => ({ ...r, pos: "RB", adp: POOL.length - i }));
    const on = startupPickModel({ rows, teams: TEAMS, order: plainPickOrder(TEAMS, ROUNDS), made: new Set(), myRosterIds: new Set() });
    const off = startupPickModel({ rows, teams: TEAMS, order: plainPickOrder(TEAMS, ROUNDS), made: new Set(), myRosterIds: new Set(), board: "market" });
    // On the ADP the room is said to leave the board's best for late picks (the list has him last); off, it isn't.
    expect(on.picks[20].yours).toBeGreaterThan(off.picks[20].yours);
    expect(off.picks[0].likely[0].key).toBe("p1");
    // Off, the curve is the market board's own (wider): the same board at the ADP's spread values a late pick lower.
    const narrow = startupPickModel({ rows, teams: TEAMS, order: plainPickOrder(TEAMS, ROUNDS), made: new Set(), myRosterIds: new Set(), board: "market", spread: ROOM_SPREAD });
    expect(MARKET_BOARD.spread).toBeGreaterThan(ROOM_SPREAD);
    expect(off.picks[20].yours).toBeGreaterThan(narrow.picks[20].yours);
  });
});

describe("roomOrder: the pick at which rooms usually take each row", () => {
  it("is Sleeper's ADP order where the market agrees with it, whatever the user's board", () => {
    const rows = [row(1, { adp: 3, market: 100, blend: 9000 }), row(2, { adp: 1, market: 300, blend: 10 }), row(3, { adp: 2, market: 200, blend: 500 })];
    expect([...roomOrder(rows)]).toEqual([["p2", 1], ["p3", 2], ["p1", 3]]);
  });

  it("mixes the ADP's place with the market's (S9: 70% ADP on the user's past startups): the ADP leads, the market moves it", () => {
    // The ADP has p3 second and p1 third; the market has p1 first and p3 last. On the ADP alone p3 is ahead; at the
    // fitted share the market's first place carries p1 past him; on the market alone p1 is first.
    const rows = [row(1, { adp: 3 }), row(2, { adp: 1 }), row(3, { adp: 2 })];
    const order = (share?: number) => [...roomOrder(rows, null, share)].sort((a, b) => a[1] - b[1]).map(([k]) => k);
    expect(order(1)).toEqual(["p2", "p3", "p1"]);
    expect(order()).toEqual(["p2", "p1", "p3"]);
    expect(order(0)).toEqual(["p1", "p2", "p3"]);
    // Far apart on the ADP, the market doesn't undo it: 40 places behind stays behind.
    const far = POOL.map((r) => (r.key === "p1" ? { ...r, adp: 41.5 } : r));
    expect(roomOrder(far).get("p1")).toBeGreaterThan(8);
  });

  it("places a player with no ADP as the players priced nearest him are", () => {
    const rows = POOL.map((r) => (r.key === "p10" ? { ...r, adp: null } : r));
    const at = roomOrder(rows).get("p10")!;
    expect(at).toBeGreaterThanOrEqual(9);
    expect(at).toBeLessThanOrEqual(11);
  });

  it("with no ADP at all is the market's order, a player the market doesn't price last", () => {
    const rows = [row(1, { adp: null, market: 100, blend: 900 }), row(2, { adp: null, market: 300 }), row(3, { adp: null, market: 0, blend: 50 })];
    expect([...roomOrder(rows)].sort((a, b) => a[1] - b[1]).map(([k]) => k)).toEqual(["p2", "p1", "p3"]);
  });

  it("puts each kicker pick where the user's past kicker startups took that kicker, the players filling the picks between", () => {
    const rows = [row(1), row(2), row(3), row(4), pickRow(1, 5000), pickRow(2, 4000)];
    const at = roomOrder(rows, (n) => ({ pickNo: n === 1 ? 2 : 5 }));
    expect(at.get("pick:1.01")).toBe(2);
    expect(at.get("pick:1.02")).toBe(5);
    expect(["p1", "p2", "p3", "p4"].map((k) => at.get(k))).toEqual([1, 3, 4, 6]);
  });

  it("with no past startup, a kicker pick sits where its price puts it; never before the kicker ahead of it", () => {
    const rows = [row(1), row(2), row(3), pickRow(1, valueOf(2) + 1), pickRow(2, valueOf(1) + 1)];
    const at = roomOrder(rows);
    // Pick 1 is priced over player 2, so second; pick 2 is priced over everyone but can't go before pick 1.
    expect(at.get("pick:1.01")).toBe(2);
    expect(at.get("pick:1.02")).toBe(3);
    expect(at.get("p1")).toBe(1);
    expect(at.get("p2")).toBe(4);
  });
});

describe("stillThere: the chance a player is left at a pick", () => {
  it("is a coin flip at the pick he usually goes, nearly sure well before it and nearly gone well after", () => {
    expect(ROOM_SPREAD).toBe(1.4);
    expect(stillThere(100, 100.5)).toBeCloseTo(0.5, 6);
    expect(stillThere(100, 70)).toBeGreaterThan(0.95);
    expect(stillThere(100, 130)).toBeLessThan(0.05);
    // Measured 12/10 (said 87 / 67 / 35% at 0.78×, 0.93× and 1.08× the usual pick; happened 88 / 68 / 34%).
    expect(stillThere(100, 93)).toBeGreaterThan(0.6);
    expect(stillThere(100, 93)).toBeLessThan(0.8);
    expect(stillThere(100, 108)).toBeGreaterThan(0.2);
    expect(stillThere(100, 108)).toBeLessThan(0.4);
  });

  it("the spread grows as the root of the pick: a first-rounder strays a pick or two, a 20th-rounder twenty", () => {
    expect(stillThere(4, 10)).toBeLessThan(0.1);
    expect(stillThere(240, 250)).toBeGreaterThan(0.3);
  });
});

describe("startupPickModel: what each pick still to make is worth", () => {
  it("lists every pick still to make, and the pick on the clock takes the best of the board for sure", () => {
    const m = model();
    expect(m.picks).toHaveLength(TEAMS * ROUNDS);
    expect(m.picks[0]).toMatchObject({ pickNo: 1, slot: "1.01", yours: valueOf(1), market: valueOf(1), board: valueOf(1), gap: 0, mine: false });
    expect(m.picks[0].likely[0]).toMatchObject({ key: "p1", name: "Player 1" });
    expect(m.picks[0].likely[0].chance).toBeCloseTo(1, 6);
    expect(m.floor).toBe(valueOf(28));
  });

  it("the market's price is the Nth best still there, deep values counted down, and never rises with the pick", () => {
    const m = model();
    expect(m.picks[9].market).toBe(valueOf(10));
    expect(m.picks[27].market).toBe(valueOf(28));
    expect(m.picks[35].market).toBe(Math.round(depthValue(valueOf(36), valueOf(28))));
    for (let i = 1; i < m.picks.length; i++) expect(m.picks[i].market).toBeLessThanOrEqual(m.picks[i - 1].market);
    expect(m.playerValue(valueOf(36))).toBeCloseTo(depthValue(valueOf(36), valueOf(28)), 6);
  });

  it("even when the room drafts in the board's own order, a pick finds a better player than the Nth: every room leaves someone", () => {
    // Measured 12/10 on 60 pairs of the user's startups, one room's order as the board and another drafting: the best
    // of the board still there at pick 12 was its 7th or 8th (the model said 6.8), at pick 24 its 15th (14.6).
    const m = model();
    for (const n of [12, 20, 28]) {
      const p = m.picks[n - 1];
      expect(p.board).toBe(Math.round(m.playerValue(valueOf(n))));
      expect(p.yours).toBeGreaterThan(valueOf(Math.ceil(n * 0.8)));
      expect(p.yours).toBeLessThan(valueOf(Math.floor(n * 0.55)));
    }
    expect(m.picks[19].likely.length).toBe(LIKELY_SHOWN);
    // And it never rises with the pick.
    for (let i = 1; i < m.picks.length; i++) expect(m.picks[i].yours).toBeLessThanOrEqual(m.picks[i - 1].yours);
  });

  it("a player the board has far ahead of the room is found later: the pick is worth more than the Nth on the board", () => {
    // The board's 3rd best, whom the room has 30th (Sleeper's ADP and the market both: the room's board mixes them).
    const rows = POOL.map((r) => (r.key === "p3" ? { ...r, adp: 30.5, market: valueOf(30) + 1 } : r));
    const m = model({ rows });
    const at12 = m.picks[11];
    expect(at12.likely[0].key).toBe("p3");
    expect(at12.likely[0].chance).toBeGreaterThan(0.9);
    expect(at12.board).toBe(valueOf(12));
    expect(at12.yours).toBeGreaterThan(valueOf(4));
    expect(at12.gap).toBeGreaterThan(0);
  });

  it("the user's earlier pick takes its player first: two picks close together aren't both valued on him", () => {
    const rows = POOL.map((r) => (r.key === "p3" ? { ...r, adp: 30.5, market: valueOf(30) + 1 } : r));
    const alone = model({ rows, order: orderWithMine([13]), myRosterIds: new Set([1]) });
    const both = model({ rows, order: orderWithMine([12, 13]), myRosterIds: new Set([1]) });
    expect(alone.picks[12].likely[0].key).toBe("p3");
    expect(both.picks[11].likely[0].key).toBe("p3");
    expect(both.picks[12].likely[0].key).not.toBe("p3");
    expect(both.picks[12].yours).toBeLessThan(alone.picks[12].yours * 0.8);
    expect(both.picks.filter((p) => p.mine).map((p) => p.pickNo)).toEqual([12, 13]);
    // A pick he doesn't hold is read "if it were yours": after his picks before it.
    expect(both.picks[13].likely[0].key).not.toBe("p3");
  });

  it("mid-draft: only the picks still to make, only who is left, and a player who has fallen is there for the pick on the clock", () => {
    // Twelve picks made; the room passed on player 2 and took player 13 in his place.
    const rows = POOL.map((r) => ({ ...r, taken: (Number(r.key.slice(1)) <= 13 && r.key !== "p2") }));
    const made = new Set(Array.from({ length: 12 }, (_, i) => i + 1));
    const m = model({ rows, made });
    expect(m.picks).toHaveLength(TEAMS * ROUNDS - 12);
    expect(m.picks[0]).toMatchObject({ pickNo: 13, yours: valueOf(2), market: valueOf(2) });
    expect(m.picks[0].likely[0].chance).toBeCloseTo(1, 6);
    // A room that left him this long isn't sure to take him with its next pick, but he won't last a round.
    const next = m.picks[1].likely.find((l) => l.key === "p2")?.chance ?? 0;
    expect(next).toBeGreaterThan(0.15);
    expect(next).toBeLessThan(0.7);
    expect(m.picks[4].likely.find((l) => l.key === "p2")?.chance ?? 0).toBeLessThan(0.1);
    expect(m.picks[1].market).toBe(valueOf(14));
  });

  it("a traded pick says who holds it and whose it was", () => {
    const order = plainPickOrder(TEAMS, ROUNDS).map((o) => ({ ...o, ownerRosterId: o.pickNo === 7 ? 1 : 3, originalRosterId: 3 }));
    const m = model({ order, myRosterIds: new Set([1]) });
    expect(m.picks[6]).toMatchObject({ pickNo: 7, holder: 1, original: 3, traded: true, mine: true });
    expect(m.picks[5]).toMatchObject({ holder: 3, original: 3, traded: false, mine: false });
  });

  it("of a kicker startup's rookie picks only the next kicker's can be taken, at its own value", () => {
    const rows = ranked([...POOL, pickRow(1, 9000), pickRow(2, 8000)]);
    const m = model({ rows, kickerRoomOf: (n) => ({ pickNo: n === 1 ? 6 : 14 }) });
    // On the clock: the next kicker's pick is the best of the board; the second can't be had yet.
    expect(m.picks[0].likely.map((l) => l.key)).toEqual(["pick:1.01"]);
    expect(m.picks[0].yours).toBe(9000);
    // A pick is a pick: its value isn't counted down as depth is, on either side.
    expect(m.picks[0].market).toBe(9000);
    expect(m.picks[1].market).toBe(8000);
    // Rooms take the first kicker near pick 6, so by pick 4 it is probably still there and the second is not on offer.
    const at4 = m.picks[3];
    expect(at4.likely[0].key).toBe("pick:1.01");
    expect(at4.likely[0].chance).toBeGreaterThan(0.6);
    expect(at4.likely.find((l) => l.key === "pick:1.02")?.chance ?? 0).toBeLessThan(0.2);
    // By pick 10 the first has usually gone and the second is the one to take.
    expect(m.picks[9].likely[0].key).toBe("pick:1.02");
  });

  it("with the first kicker gone, the second kicker's pick is the one on offer", () => {
    const rows = ranked([...POOL, pickRow(1, 9000, { taken: true }), pickRow(2, 8000, { pick: { n: 2, slot: "1.02", round: 1, inRound: 2, next: true } })]);
    const m = model({ rows, made: new Set([1]) });
    expect(m.picks[0]).toMatchObject({ pickNo: 2, yours: 8000 });
    expect(m.picks[0].likely.map((l) => l.key)).toEqual(["pick:1.02"]);
  });
});

describe("startupPickModel.trade: one trade of startup picks", () => {
  const mine = model({ order: orderWithMine([5, 20, 33]), myRosterIds: new Set([1]) });

  it("values a pick the user gives in his draft as it stands, and one he gets in the draft he would have", () => {
    const t = mine.trade({ give: [20], get: [14, 38], from: "me" });
    expect(t.gives.map((p) => p.pickNo)).toEqual([20]);
    expect(t.gets.map((p) => [p.pickNo, p.slot])).toEqual([[14, "4.02"], [38, "10.02"]]);
    expect(t.gives[0].yours).toBeCloseTo(mine.picks[19].yours, 0);
    expect(t.gets[0].market).toBe(mine.picks[13].market);
    expect(t.k).toBe(1.45);
    expect(t.maxBehind).toBe(0.07);
    // The packages: best piece in full, each smaller one for less.
    expect(t.yours.gets).toBeCloseTo(packageValue(t.gets.map((p) => p.yours), 1.45), 6);
    expect(t.yours.gets).toBeLessThan(t.yours.sumGets);
    expect(t.yours.gives).toBeCloseTo(t.gives[0].yours, 6);
    expect(t.market.gives).toBeCloseTo(packageValue(t.gets.map((p) => p.market), 1.45), 6);
    expect(t.market.gets).toBeCloseTo(t.gives[0].market, 6);
  });

  it("an offer that leaves him far behind on the market reads as a lowball, with what would even it", () => {
    const t = mine.trade({ give: [33], get: [6], from: "me" });
    expect(t.kind).toBe("lowball");
    expect(t.headline).toBe("Reads as a lowball");
    expect(t.market.edge).toBeLessThan(-0.07);
    expect(t.market.behind).toBe("them");
    expect(t.market.evenUp).toBeGreaterThan(0);
    expect(t.summary).toContain("Past 7% the other owner is giving up too much to say yes");
    expect(t.yours.edge).toBeGreaterThan(0);
  });

  it("an offer that costs the user on his board says so", () => {
    const t = mine.trade({ give: [5], get: [21], from: "me" });
    expect(t.kind).toBe("behind");
    expect(t.yours.edge).toBeLessThan(0);
    expect(t.summary).toContain("On your board you come out behind by");
    expect(t.market.behind).toBe("user");
  });

  it("a fair swap is worth sending; the same offer from him is one to accept", () => {
    // Up four picks, down six later on.
    const t = mine.trade({ give: [20, 33], get: [16, 39], from: "me" });
    expect(Math.abs(t.market.edge)).toBeLessThan(0.07);
    expect(t.yours.edge).toBeGreaterThanOrEqual(0);
    expect(t.kind).toBe("send");
    expect(mine.trade({ give: [20, 33], get: [16, 39], from: "them" }).kind).toBe("accept");
  });

  it("an offer he made: a little behind is a counter, far behind a decline", () => {
    const close = mine.trade({ give: [20], get: [21], from: "them" });
    expect(close.yours.edge).toBeLessThan(0);
    expect(close.yours.edge).toBeGreaterThanOrEqual(-0.07);
    expect(close.kind).toBe("counter");
    expect(mine.trade({ give: [5], get: [21], from: "them" }).kind).toBe("decline");
  });

  it("counts what the trade does to the picks he keeps: a player his given pick would have taken can fall to his next", () => {
    const rows = POOL.map((r) => (r.key === "p3" ? { ...r, adp: 30.5 } : r));
    const m = model({ rows, order: orderWithMine([12, 16]), myRosterIds: new Set([1]) });
    // Pick 12 takes the board's 3rd; given away, he is likely still there for pick 16.
    const t = m.trade({ give: [12], get: [30], from: "me" });
    expect(t.yours.shift).toBeGreaterThan(500);
    expect(t.summary).toContain("your other picks gain");
    // And nothing shifts when he holds no other pick.
    expect(mine.trade({ give: [33], get: [34], from: "me" }).yours.shift).toBeCloseTo(0, 6);
  });

  it("anything else on a side counts at the values it is handed, and a pick not in the draft is left out", () => {
    const plain = mine.trade({ give: [20], get: [14], from: "me" });
    const more = mine.trade({ give: [20], get: [14], giveOther: [{ yours: 3000, market: 2500 }], from: "me" });
    expect(more.yours.gives).toBeCloseTo(packageValue([plain.gives[0].yours, 3000], 1.45), 6);
    expect(more.market.gets).toBeCloseTo(packageValue([plain.gives[0].market, 2500], 1.45), 6);
    expect(mine.trade({ give: [20, 999], get: [14], from: "me" }).gives.map((p) => p.pickNo)).toEqual([20]);
  });
});

describe("plainPickOrder", () => {
  it("numbers a startup's picks round by round with nobody holding them", () => {
    const order = plainPickOrder(12, 2);
    expect(order).toHaveLength(24);
    expect(order[12]).toEqual({ pickNo: 13, round: 2, slot: "2.01", ownerRosterId: null, originalRosterId: null });
  });
});
