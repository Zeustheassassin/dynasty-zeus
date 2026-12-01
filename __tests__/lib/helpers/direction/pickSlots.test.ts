// Tests for where future picks should land and what they add (Finder rework stage 20; the user's D6).

import { describe, it, expect } from "vitest";
import {
  curveAt, pickAdds, readOf, slotKey, slotsFromFinish, slotsFromSim, slotsFromStrength, type SlotRead,
} from "@/lib/helpers/direction/pickSlots";
import directionModel from "@/lib/helpers/direction/models/direction.json";

const CURVE = [{ par: [6, 8, 10] }, { par: [4, 5, 6] }, { par: [2, 3, 4] }, { par: [0, 0, 0] }] as { par: [number, number, number] }[];
const strengths = (list: number[]) => new Map(list.map((s, i) => [i + 1, s]));

describe("slotsFromStrength", () => {
  it("the weakest lineup picks first", () => {
    const slots = slotsFromStrength(strengths([150, 100, 125, 80]), 0.02);
    expect(Math.round(slots.get(4)!.slot)).toBe(1);
    expect(Math.round(slots.get(2)!.slot)).toBe(2);
    expect(Math.round(slots.get(1)!.slot)).toBe(4);
    expect(slots.get(4)!.source).toBe("projected");
  });
  it("more uncertainty widens the range and pulls the expected slot toward the middle", () => {
    const tight = slotsFromStrength(strengths([150, 140, 130, 120, 110, 100]), 0.02).get(6)!;
    const loose = slotsFromStrength(strengths([150, 140, 130, 120, 110, 100]), 0.3).get(6)!;
    expect(tight.hi - tight.lo).toBeLessThan(loose.hi - loose.lo);
    expect(loose.slot).toBeGreaterThan(tight.slot);
  });
  it("the same league reads the same slots every time", () => {
    const a = slotsFromStrength(strengths([150, 140, 130, 120]), 0.2, 7), b = slotsFromStrength(strengths([150, 140, 130, 120]), 0.2, 7);
    expect([...a]).toEqual([...b]);
  });
});

describe("slotsFromSim / slotsFromFinish", () => {
  it("reads the Simulator's slot odds (index = slot)", () => {
    const read = slotsFromSim(new Map([[1, [0, 0.6, 0.3, 0.1]]]), 3).get(1)!;
    expect(read.slot).toBeCloseTo(1.5, 6);
    expect(read.lo).toBe(1);
    expect(read.hi).toBe(2);
    expect(read.source).toBe("sim");
  });
  it("skips a team with no odds", () => {
    expect(slotsFromSim(new Map([[1, []]]), 3).size).toBe(0);
  });
  it("from a saved average finish: the worst finish picks first", () => {
    const slots = slotsFromFinish(new Map([[1, 2.1], [2, 9.4], [3, 5.5]]));
    expect(slots.get(2)!.slot).toBe(1);
    expect(slots.get(3)!.slot).toBe(2);
    expect(slots.get(1)!.slot).toBe(3);
    expect(slots.get(1)!.hi).toBe(3);
  });
});

describe("curveAt", () => {
  it("reads between picks and nothing past the curve's end", () => {
    expect(curveAt(CURVE, 1, 0)).toBe(6);
    expect(curveAt(CURVE, 1.5, 0)).toBe(5);
    expect(curveAt(CURVE, 2, 2)).toBe(6);
    expect(curveAt(CURVE, 5, 0)).toBe(0);
    expect(curveAt([], 1, 0)).toBe(0);
  });
});

describe("pickAdds", () => {
  const read: SlotRead = { slot: 1, lo: 1, hi: 1, source: "set" };
  it("a rookie plays his first season in his class's year and counts in the seasons after it", () => {
    // Class 2027 seen from 2026: nothing this season, his first season next, his second the season after.
    expect(pickAdds({ season: "2027", round: 1, roster_id: 1, owner_id: 1 }, read, 12, 2026, CURVE)).toEqual([0, 6, 8]);
    // Class 2026 not drafted yet (the offseason): all three of his seasons.
    expect(pickAdds({ season: 2026, round: 1, roster_id: 1, owner_id: 1 }, read, 12, 2026, CURVE)).toEqual([6, 8, 10]);
    // Class 2028: only his first season is inside the three.
    expect(pickAdds({ season: "2028", round: 1, roster_id: 1, owner_id: 1 }, read, 12, 2026, CURVE)).toEqual([0, 0, 6]);
  });
  it("a class past the three seasons, an unread slot and a round past the curve add nothing", () => {
    expect(pickAdds({ season: "2029", round: 1, roster_id: 1, owner_id: 1 }, read, 12, 2026, CURVE)).toEqual([0, 0, 0]);
    expect(pickAdds({ season: "2027", round: 1, roster_id: 1, owner_id: 1 }, null, 12, 2026, CURVE)).toEqual([0, 0, 0]);
    expect(pickAdds({ season: "2027", round: 2, roster_id: 1, owner_id: 1 }, read, 12, 2026, CURVE)).toEqual([0, 0, 0]);
  });
  it("averages over the slot's range: a quarter each end, the expected slot half", () => {
    const wide: SlotRead = { slot: 2, lo: 1, hi: 3, source: "projected" };
    expect(pickAdds({ season: "2027", round: 1, roster_id: 1, owner_id: 1 }, wide, 12, 2026, CURVE)[1]).toBeCloseTo(0.25 * 6 + 0.5 * 4 + 0.25 * 2, 6);
  });
});

describe("readOf", () => {
  const projected = new Map([[slotKey(2027, 3), { slot: 4.2, lo: 2, hi: 7, source: "projected" as const }]]);
  it("a set slot wins; otherwise the projection for the class and the roster the pick came from", () => {
    expect(readOf({ season: "2027", round: 1, roster_id: 3, owner_id: 9, slot: "1.06" }, projected)).toEqual({ slot: 6, lo: 6, hi: 6, source: "set" });
    expect(readOf({ season: "2027", round: 2, roster_id: 3, owner_id: 9 }, projected)?.slot).toBe(4.2);
    expect(readOf({ season: "2028", round: 1, roster_id: 3, owner_id: 9 }, projected)).toBeNull();
  });
});

describe("the fitted file", () => {
  it("has a title-share scale that flattens with distance, wider slots further out, and a curve that never rises", () => {
    const m = directionModel as unknown as { beta: { now: number; next: number[] }; tau: { ros: number; next: number[] }; slotCurve: { par: number[] }[] };
    expect(m.beta.now).toBeGreaterThan(m.beta.next[0]);
    expect(m.beta.next[0]).toBeGreaterThan(m.beta.next[1]);
    expect(m.beta.next[1]).toBeGreaterThan(m.beta.next[2]);
    expect(m.tau.ros).toBeLessThan(m.tau.next[0]);
    expect(m.tau.next[0]).toBeLessThan(m.tau.next[1]);
    expect(m.slotCurve.length).toBeGreaterThanOrEqual(48);
    for (let k = 1; k < m.slotCurve.length; k++) for (const y of [0, 1, 2]) expect(m.slotCurve[k].par[y]).toBeLessThanOrEqual(m.slotCurve[k - 1].par[y] + 1e-9);
    expect(m.slotCurve[0].par[0]).toBeGreaterThan(0);
  });
});
