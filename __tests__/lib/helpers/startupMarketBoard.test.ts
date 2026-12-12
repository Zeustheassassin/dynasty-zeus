// The room's board with Sleeper's ADP switched off (2026-12-12). The user: "since there is no true updated sleeper ADP
// since probably August the true value of the players is all screwed until a true sleeper ADP starts to come up can we
// make a toggle that turns it off and follows essentially fantasy calcs values? I was also thinking if we could learn
// from the previous drafts by basically saying typical WR7 goes bettween pick A and B. WR 14 goes bettween pick C and D".
// Off, the room is read on FantasyCalc's order moved by position as his past rooms took players; the slots are kept to
// plan by.

import { describe, it, expect } from "vitest";
import {
  MARKET_BOARD, ROOM_BOARDS, isRoomBoard, marketBoardOrder, marketShift, placeToPick, roomModelFor, slotCurves, slotOf,
  type MarketBoardModel,
} from "@/lib/helpers/startupMarketBoard";
import { ROOM_SPREAD, roomSpread } from "@/lib/helpers/startupPicks";
import { ROOM_POSITIONS, STARTUP_ROOM_MODEL, roomFeatureNames, roomVector } from "@/lib/helpers/startupRoom";

/** Round numbers, so a test doesn't move when the fit is run again: receivers 10% later, tight ends 20% earlier at the
 *  10th place and 10% earlier at the 100th, nothing by the 400th. */
const M: Pick<MarketBoardModel, "shift" | "shiftEnd"> = {
  shift: { WR: { at: [Math.log(10), Math.log(100)], by: [Math.log(1.1), Math.log(1.1)] }, TE: { at: [Math.log(10), Math.log(100)], by: [Math.log(0.8), Math.log(0.9)] } },
  shiftEnd: 400,
};

describe("marketShift: how far rooms move a position from a value site's place", () => {
  it("is level before the first point, a line between the points, and fades to nothing by the end", () => {
    expect(marketShift("TE", 1, M)).toBeCloseTo(Math.log(0.8), 9);
    expect(marketShift("TE", 10, M)).toBeCloseTo(Math.log(0.8), 9);
    expect(marketShift("TE", 100, M)).toBeCloseTo(Math.log(0.9), 9);
    const mid = marketShift("TE", Math.sqrt(1000), M);
    expect(mid).toBeCloseTo((Math.log(0.8) + Math.log(0.9)) / 2, 9);
    expect(marketShift("TE", 200, M)).toBeCloseTo(Math.log(0.9) / 2, 9);
    expect(marketShift("TE", 400, M)).toBe(0);
    expect(marketShift("TE", 900, M)).toBe(0);
  });

  it("is nothing for a position with no shift (quarterbacks and backs stay where the site has them)", () => {
    expect(marketShift("QB", 20, M)).toBe(0);
    expect(marketShift("RB", 20, M)).toBe(0);
    expect(marketShift("PICK", 20, M)).toBe(0);
    expect(marketShift("WR", 0, M)).toBe(0);
  });
});

describe("marketBoardOrder: a value site's order as the room's board", () => {
  const item = (key: string, pos: string, place: number) => ({ key, pos, place });

  it("moves a tight end ahead of the players priced just over him and a receiver behind those just under", () => {
    // Places 18 to 22: a back, a receiver, a back, a tight end, a back.
    const order = marketBoardOrder([item("rb1", "RB", 18), item("wr", "WR", 19), item("rb2", "RB", 20), item("te", "TE", 21), item("rb3", "RB", 22)], M);
    // The tight end reads as about place 17, the receiver as about 21.
    expect(order).toEqual(["te", "rb1", "rb2", "wr", "rb3"]);
  });

  it("never changes the order within a position, and leaves an order of one position alone", () => {
    const wrs = Array.from({ length: 30 }, (_, i) => item(`w${i + 1}`, "WR", i + 1));
    expect(marketBoardOrder(wrs, M)).toEqual(wrs.map((x) => x.key));
    const mixed = Array.from({ length: 120 }, (_, i) => item(`x${i + 1}`, ROOM_POSITIONS[i % 4], i + 1));
    const order = marketBoardOrder(mixed, M);
    for (const pos of ROOM_POSITIONS) {
      const own = order.filter((k) => mixed.find((x) => x.key === k)!.pos === pos);
      expect(own).toEqual(mixed.filter((x) => x.pos === pos).map((x) => x.key));
    }
    expect(new Set(order).size).toBe(mixed.length);
  });

  it("a steep stretch of a shift can't put a position's later player ahead of its earlier one", () => {
    const steep: typeof M = { shift: { TE: { at: [Math.log(10), Math.log(11)], by: [0, -2] } }, shiftEnd: 400 };
    expect(marketBoardOrder([item("t1", "TE", 10), item("t2", "TE", 11)], steep)).toEqual(["t1", "t2"]);
  });

  it("doesn't depend on the order the players are given in", () => {
    const items = [item("a", "TE", 30), item("b", "WR", 28), item("c", "QB", 29), item("d", "RB", 27)];
    expect(marketBoardOrder([...items].reverse(), M)).toEqual(marketBoardOrder(items, M));
  });
});

describe("the fitted numbers", () => {
  it("move receivers later and tight ends earlier, and nobody else", () => {
    expect(Object.keys(MARKET_BOARD.shift).sort()).toEqual(["TE", "WR"]);
    for (const pos of ["WR", "TE"] as const) {
      const s = MARKET_BOARD.shift[pos]!;
      expect(s.at.length).toBe(s.by.length);
      expect(s.at.length).toBeGreaterThanOrEqual(4);
      expect([...s.at].sort((a, b) => a - b)).toEqual(s.at);
      for (const by of s.by) { if (pos === "WR") expect(by).toBeGreaterThan(0); else expect(by).toBeLessThan(0); }
      // Never so steep that the order within the position could turn.
      for (let i = 1; i < s.at.length; i++) expect((s.by[i] - s.by[i - 1]) / (s.at[i] - s.at[i - 1])).toBeGreaterThan(-1);
    }
    // The first receivers most: in Superflex the quarterbacks go ahead of them.
    expect(MARKET_BOARD.shift.WR!.by[0]).toBeGreaterThan(MARKET_BOARD.shift.WR!.by[1]);
    expect(MARKET_BOARD.shiftEnd).toBeGreaterThan(Math.exp(MARKET_BOARD.shift.WR!.at[MARKET_BOARD.shift.WR!.at.length - 1]));
  });

  it("a room follows the market board less closely than the ADP's, and the still-there curve is wider on it", () => {
    const room = MARKET_BOARD.room;
    expect(roomVector(room)).toHaveLength(roomFeatureNames().length);
    expect(room.rank).toBeLessThan(0);
    expect(room.rank).toBeGreaterThan(STARTUP_ROOM_MODEL.rank);
    expect(room.logRank).toBeLessThan(0);
    expect(room.late).toBe(0);
    expect(room.reach).toEqual(STARTUP_ROOM_MODEL.reach);
    expect(room.depthPower).toBe(STARTUP_ROOM_MODEL.depthPower);
    expect(room.outside).toBeGreaterThan(0);
    expect(room.outside).toBeLessThan(0.15);
    expect(room.fitted.drafts).toBeGreaterThanOrEqual(50);
    expect(MARKET_BOARD.spread).toBeGreaterThan(ROOM_SPREAD);
    expect(roomSpread("market")).toBe(MARKET_BOARD.spread);
    expect(roomSpread("adp")).toBe(ROOM_SPREAD);
    expect(roomSpread(null)).toBe(ROOM_SPREAD);
  });

  it("each board is played with its own room model", () => {
    expect(roomModelFor("adp")).toBe(STARTUP_ROOM_MODEL);
    expect(roomModelFor(undefined)).toBe(STARTUP_ROOM_MODEL);
    expect(roomModelFor("market")).toBe(MARKET_BOARD.room);
    expect(ROOM_BOARDS).toEqual(["adp", "market"]);
    expect(isRoomBoard("market")).toBe(true);
    expect(isRoomBoard("ktc")).toBe(false);
    expect(isRoomBoard(null)).toBe(false);
  });
});

describe("the slots: where the Nth of a position went", () => {
  it("has both kinds of startup, each position in order, the middle inside the middle half", () => {
    for (const kind of ["kickers", "rookies"] as const) {
      const curves = slotCurves(kind);
      for (const pos of ROOM_POSITIONS) {
        const c = curves[pos];
        expect(c.mid.length).toBeGreaterThanOrEqual(20);
        expect(c.lo.length).toBe(c.mid.length);
        expect(c.hi.length).toBe(c.mid.length);
        for (let i = 0; i < c.mid.length; i++) {
          expect(c.lo[i]).toBeLessThanOrEqual(c.mid[i]);
          expect(c.hi[i]).toBeGreaterThanOrEqual(c.mid[i]);
          if (i > 0) expect(c.mid[i]).toBeGreaterThanOrEqual(c.mid[i - 1]);
        }
      }
      // Superflex: the first quarterback goes in the first three picks, the first tight end well after.
      expect(curves.QB.mid[0]).toBeLessThanOrEqual(3);
      expect(curves.TE.mid[0]).toBeGreaterThan(curves.QB.mid[0]);
    }
    expect(MARKET_BOARD.fitted.kickers + MARKET_BOARD.fitted.rookies).toBe(MARKET_BOARD.fitted.drafts);
  });

  it("reads one rank, and nothing past the ranks learned", () => {
    const c = { mid: [2, 5, 9], lo: [1, 4, 7], hi: [3, 8, 12] };
    expect(slotOf(c, 2)).toEqual({ mid: 5, lo: 4, hi: 8 });
    expect(slotOf(c, 4)).toBeNull();
    expect(slotOf(c, 0)).toBeNull();
    expect(slotOf(undefined, 1)).toBeNull();
  });

  it("a place among the players becomes a pick of the draft once the kickers' picks are stepped over", () => {
    expect(placeToPick(10)).toBe(10);
    // Kickers usually go at picks 8, 11 and 30: the 10th player goes at pick 12.
    expect(placeToPick(10, [8, 11, 30])).toBe(12);
    expect(placeToPick(5, [8, 11, 30])).toBe(5);
    expect(placeToPick(27, [30, 8, 11])).toBe(29);
    expect(placeToPick(28, [8, 11, 30])).toBe(31);
  });
});
