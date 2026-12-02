import { describe, expect, it } from "vitest";
import {
  DRAFT_NIGHT_MODEL, slotShare, slotWorths, stillThere, type SlotCandidate,
} from "../../../../lib/helpers/draftNight/slotWorth";

/** A pick value curve that falls 6% a pick from 6,000. */
const priceAt = (place: number): number => 6000 * Math.pow(0.94, place - 1);

/** A class of `n` players the market has in order; `board` gives the user's place for a market place (default: the same). */
function klass(n: number, board: (marketPlace: number) => number | null = (m) => m): SlotCandidate[] {
  return Array.from({ length: n }, (_, i) => {
    const marketPlace = i + 1;
    const boardPlace = board(marketPlace);
    return {
      key: `p${marketPlace}`, name: `Player ${marketPlace}`, position: "WR", marketPlace, marketWorth: priceAt(marketPlace),
      boardPlace, worth: boardPlace == null ? priceAt(marketPlace) : priceAt(boardPlace),
    };
  });
}

describe("will he still be there", () => {
  it("is certain for the pick on the clock, and falls with every pick ahead", () => {
    expect(stillThere(1, 0)).toBe(1);
    const chances = [1, 2, 4, 8, 16].map((ahead) => stillThere(6, ahead));
    for (let i = 1; i < chances.length; i++) expect(chances[i]).toBeLessThan(chances[i - 1]);
  });

  it("rises with his place among those left and with how far he has slid", () => {
    expect(stillThere(8, 4)).toBeGreaterThan(stillThere(3, 4));
    expect(stillThere(1, 6, 10)).toBeGreaterThan(stillThere(1, 6, 0));
  });

  it("reads close to the 2026 drafts it was measured on", () => {
    // The market's 3rd player left, three picks ahead, was there 58% of the time over every draft moment, the ones
    // where he had already slid included; one who hasn't slid reads a little under that. The 10th, eight ahead: 74%.
    expect(stillThere(3, 3)).toBeGreaterThan(0.35);
    expect(stillThere(3, 3)).toBeLessThan(0.6);
    expect(stillThere(10, 8)).toBeGreaterThan(0.6);
    expect(stillThere(10, 8)).toBeLessThan(0.8);
  });
});

describe("what a pick is worth to the user", () => {
  it("is the market's price exactly when the board is the market's order", () => {
    const reads = slotWorths({ candidates: klass(48), made: 0, total: 36, mine: new Set([5, 17]) });
    expect(reads.size).toBe(36);
    for (const r of reads.values()) {
      expect(r.raw).toBeCloseTo(0, 10);
      expect(r.share).toBe(0);
    }
  });

  it("reads a pick over its price when a player the user has far above the market should be there", () => {
    // The market's 14th player is 3rd on the user's board; everyone the market has 3rd to 13th moves down one.
    const board = (m: number) => (m === 14 ? 3 : m >= 3 && m < 14 ? m + 1 : m);
    const reads = slotWorths({ candidates: klass(48, board), made: 0, total: 36, mine: new Set([8]) });
    const eighth = reads.get(8)!;
    expect(eighth.mine).toBe(true);
    expect(eighth.ahead).toBe(7);
    expect(eighth.share).toBeGreaterThan(0.1);
    expect(eighth.targets[0]).toMatchObject({ key: "p14", boardPlace: 3, marketPlace: 14 });
    expect(eighth.targets[0].there).toBeGreaterThan(0.7);
    // At the first pick nobody is gone: the user takes the same player the market does.
    expect(reads.get(1)!.share).toBe(0);
    // Long after his market place he is gone either way.
    expect(Math.abs(reads.get(30)!.raw)).toBeLessThan(0.05);
  });

  it("never reads a pick more than the cap over its price", () => {
    // The market's 40th player is first on the user's board.
    const board = (m: number) => (m === 40 ? 1 : m < 40 ? m + 1 : m);
    const reads = slotWorths({ candidates: klass(60, board), made: 0, total: 36, mine: new Set() });
    expect(reads.get(20)!.raw).toBeGreaterThan(DRAFT_NIGHT_MODEL.cap);
    expect(reads.get(20)!.share).toBe(DRAFT_NIGHT_MODEL.cap);
  });

  it("reads a pick under its price when the player the room let fall is one the user's board has low", () => {
    // Seven picks in, the market's 2nd player is still there; he is 30th on the user's board (the players between
    // move up one). The market's manager takes him at the 8th pick; the user takes the 8th player on their board.
    const board = (m: number) => (m === 2 ? 30 : m >= 3 && m <= 30 ? m - 1 : m);
    const left = klass(60, board).filter((c) => c.marketPlace === 2 || c.marketPlace > 8);
    const reads = slotWorths({ candidates: left, made: 7, total: 36, mine: new Set([8]) });
    const eighth = reads.get(8)!;
    expect(eighth.ahead).toBe(0);
    expect(eighth.raw).toBeLessThan(-0.25);
    expect(eighth.share).toBe(-DRAFT_NIGHT_MODEL.floor);
    expect(eighth.targets[0].key).toBe("p9");
  });

  it("doesn't count a target twice: the user's earlier pick takes him", () => {
    const board = (m: number) => (m === 14 ? 3 : m >= 3 && m < 14 ? m + 1 : m);
    const one = slotWorths({ candidates: klass(48, board), made: 0, total: 36, mine: new Set([10]) });
    const two = slotWorths({ candidates: klass(48, board), made: 0, total: 36, mine: new Set([8, 10]) });
    expect(two.get(10)!.raw).toBeLessThan(one.get(10)!.raw);
    expect(two.get(10)!.targets.find((t) => t.key === "p14")?.take ?? 0).toBeLessThan(one.get(10)!.targets.find((t) => t.key === "p14")!.take);
  });

  it("counts a player who isn't on the board at the market's read of him", () => {
    // The user hasn't ranked the market's top five: the first pick is still worth its price.
    const board = (m: number) => (m <= 5 ? null : m);
    const reads = slotWorths({ candidates: klass(48, board), made: 0, total: 24, mine: new Set() });
    for (const r of reads.values()) expect(r.raw).toBeCloseTo(0, 10);
  });

  it("reads the picks left once a draft is under way, players already taken left out", () => {
    const board = (m: number) => (m === 14 ? 3 : m >= 3 && m < 14 ? m + 1 : m);
    const left = klass(48, board).filter((c) => c.marketPlace > 6);
    const reads = slotWorths({ candidates: left, made: 6, total: 36, mine: new Set([9]) });
    expect([...reads.keys()][0]).toBe(7);
    expect(reads.get(9)!.ahead).toBe(2);
    expect(reads.get(9)!.targets[0].key).toBe("p14");
    expect(reads.get(9)!.share).toBeGreaterThan(0.1);
  });
});

describe("the read on screen", () => {
  it("is nothing under the smallest read, and held between the floor and the cap", () => {
    expect(slotShare(0.03)).toBe(0);
    expect(slotShare(-0.04)).toBe(0);
    expect(slotShare(0.2)).toBeCloseTo(0.2);
    expect(slotShare(2)).toBe(DRAFT_NIGHT_MODEL.cap);
    expect(slotShare(-2)).toBe(-DRAFT_NIGHT_MODEL.floor);
    expect(slotShare(NaN)).toBe(0);
  });
});
