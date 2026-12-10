import { describe, it, expect } from "vitest";
import { tradeResult, type ResultPick } from "@/lib/helpers/owners/tradeResults";
import { pickValueToday } from "@/lib/helpers/owners/ownerBookInput";
import { applyPickValueOverrides, extendPickRounds } from "@/lib/helpers/picks";

// 2026-12-09, the user: "an old trade it said i lost by 100% that was for a 5th round pick
// only". FantasyCalc prices rounds 1 to 4, so the 5th read as 0 and the side that got it had
// nothing. The 5th is the curve carried on now (picks.ts), so the trade is graded on a value.

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 9);
const fc: Record<string, number> = {
  "2027-1-early": 5132, "2027-1-mid": 3380, "2027-1-late": 2656, "2027-1": 2902,
  "2027-2-early": 2178, "2027-2-mid": 1846, "2027-2-late": 1547, "2027-2": 1711,
  "2027-3-early": 1318, "2027-3-mid": 1140, "2027-3-late": 1027, "2027-3": 1098,
  "2027-4-early": 934, "2027-4-mid": 856, "2027-4-late": 792, "2027-4": 838,
  "2028-1": 2325, "2028-2": 1478, "2028-3": 1029, "2028-4": 826,
};
// Roster 1 gave a 700-value player for roster 2's 5th alone.
const trade = (pick: Partial<ResultPick>) => ({
  leagueId: "L", at: NOW - 200 * DAY, rosters: [1, 2], adds: { vet: 2 },
  picks: [{ season: "2027", round: 5, roster_id: 2, owner_id: 1, previous_owner_id: 2, ...pick }],
});
const graded = (values: Record<string, number>, pick: Partial<ResultPick> = {}) =>
  tradeResult(trade(pick), { now: NOW, playerValue: () => 700, pickValue: (p) => pickValueToday(values, p, 12) })!.sides.get(1)!;

describe("a trade for a 5th-round pick alone", () => {
  it("read as lost by 100% while the 5th had no value", () => {
    const side = graded(fc);
    expect(side.got).toBe(0);
    expect(side.edge).toBe(-1);
    expect(side.grade).toBe("F");
  });

  it("is graded on the 5th's value on the curve", () => {
    const values = applyPickValueOverrides(fc, {});
    expect(values).toEqual(extendPickRounds(fc));
    const side = graded(values);
    expect(side.got).toBe(values["2027-5"]);
    expect(side.got).toBeGreaterThan(500);
    expect(side.edge).toBeGreaterThan(-0.1);
    expect(side.grade).not.toBe("F");
  });

  it("a 5th already used reads as the next class's 5th at its place in the round", () => {
    const values = applyPickValueOverrides(fc, {});
    const side = graded(values, { season: "2026", slot: "5.03" });
    expect(side.got).toBe(values["2027-5.03"]);
    expect(side.got).toBeGreaterThan(values["2027-5.12"]);
  });
});
