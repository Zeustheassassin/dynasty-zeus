import { describe, expect, it } from "vitest";
import { calcSendSource, calcTradeSignature } from "../../../../lib/helpers/generator/suggestedOffer";

describe("suggestedOffer", () => {
  it("reads a trade the same whatever order its pieces are in", () => {
    expect(calcTradeSignature(4, ["2029-1-3", "9509"], ["8150", "11604"])).toBe(calcTradeSignature(4, ["9509", "2029-1-3"], ["11604", "8150"]));
  });

  it("a Finder offer sent as it was suggested is the Finder's", () => {
    const suggested = calcTradeSignature(4, ["2029-1-3"], ["8150", "11604"]);
    expect(calcSendSource(suggested, calcTradeSignature(4, ["2029-1-3"], ["11604", "8150"]))).toBe("FINDER");
  });

  it("changed in the Calculator (a piece added, dropped or swapped, or another owner) it is the user's own", () => {
    const suggested = calcTradeSignature(4, ["2029-1-3"], ["8150", "11604"]);
    expect(calcSendSource(suggested, calcTradeSignature(4, ["2028-1-3"], ["8150", "11604"]))).toBe("CALCULATOR");
    expect(calcSendSource(suggested, calcTradeSignature(4, ["2029-1-3"], ["8150"]))).toBe("CALCULATOR");
    expect(calcSendSource(suggested, calcTradeSignature(5, ["2029-1-3"], ["8150", "11604"]))).toBe("CALCULATOR");
  });

  it("nothing suggested: the Calculator's", () => {
    expect(calcSendSource(null, calcTradeSignature(4, ["a"], ["b"]))).toBe("CALCULATOR");
    expect(calcSendSource("", "")).toBe("CALCULATOR");
  });
});
