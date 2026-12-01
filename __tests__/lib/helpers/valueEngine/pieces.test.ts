// Tests for the value engine's parts (Finder rework stage 21): the package formula, lineup points with availability,
// seasons left as a starter, the per-league pick curve and the market's price for a pick at a slot.

import { describe, it, expect } from "vitest";
import { marketRead, packageValue, pieceToReach } from "@/lib/helpers/valueEngine/packageValue";
import { expectedLineup, fullLineup, type Seat } from "@/lib/helpers/valueEngine/lineupPoints";
import { seasonsLeft, startChance, startChances } from "@/lib/helpers/valueEngine/seasonsLeft";
import { classProspects, leagueSlotCurve, nonIncreasing } from "@/lib/helpers/valueEngine/slotCurve";
import { pickMarketAt } from "@/lib/helpers/valueEngine/appEngine";
import { VALUE_ENGINE_MODEL, type ValueEngineModel } from "@/lib/helpers/valueEngine/model";
import { DEFAULT_SCORING } from "@/lib/helpers/scoring";
import type { RookieModel } from "@/lib/projections/rookieModel";
import rookiesJson from "@/lib/projections/models/rookies.json";

const ROOKIES = rookiesJson as unknown as RookieModel;

describe("packageValue", () => {
  it("is the plain sum at k = 1 and the single piece for one piece at any k", () => {
    expect(packageValue([3000, 2000, 1000], 1)).toBeCloseTo(6000, 6);
    expect(packageValue([4200], 1.45)).toBeCloseTo(4200, 6);
    expect(packageValue([], 1.45)).toBe(0);
  });
  it("counts the best piece in full and each smaller one for less", () => {
    const two = packageValue([3000, 3000], 1.45);
    expect(two).toBeGreaterThan(3000);
    expect(two).toBeLessThan(6000);
    // A small balancer barely moves a big piece: sub-700 pieces are close to noise.
    expect(packageValue([6000, 600], 1.45) - 6000).toBeLessThan(200);
    expect(packageValue([6000, -50, 0], 1.45)).toBeCloseTo(6000, 6);
  });
  it("needs more than the summed value from the side with more pieces", () => {
    // 1 for 2: two 3,000 pieces are worth one piece of about 4,840 at k = 1.45, not 6,000.
    expect(packageValue([3000, 3000], 1.45)).toBeCloseTo(3000 * Math.pow(2, 1 / 1.45), 3);
  });
});

describe("marketRead", () => {
  it("reads the edge as a share of the bigger package, from the side's own view", () => {
    const r = marketRead([5000], [3000, 3000], 1.45);
    expect(r.sumGets).toBe(6000);
    expect(r.gets).toBeCloseTo(3000 * Math.pow(2, 1 / 1.45), 3);
    expect(r.edge).toBeLessThan(0); // gives the better package although it gets more summed value
    expect(r.behind).toBe("gets");
    const flipped = marketRead([3000, 3000], [5000], 1.45);
    expect(flipped.edge).toBeCloseTo(-r.edge, 9);
    expect(flipped.behind).toBe("gives");
  });
  it("says what one more piece must be worth to even it up", () => {
    const r = marketRead([5000], [3000, 3000], 1.45);
    expect(packageValue([3000, 3000, r.evenUp], 1.45)).toBeCloseTo(5000, -1);
    expect(pieceToReach([4000], 3000, 1.45)).toBe(0);
    expect(marketRead([4000], [4000], 1.45).behind).toBeNull();
  });
});

/** Every way the players can be in or out, the best lineup taken each time. */
function bruteForce(slots: readonly string[], seats: readonly Seat[]): number {
  let total = 0;
  for (let mask = 0; mask < 1 << seats.length; mask++) {
    let prob = 1;
    const playing: Seat[] = [];
    seats.forEach((s, i) => { if (mask & (1 << i)) { prob *= s.p; playing.push(s); } else prob *= 1 - s.p; });
    if (prob > 0) total += prob * fullLineup(slots, playing);
  }
  return total;
}

describe("expectedLineup", () => {
  const SF = ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "SUPER_FLEX"];
  const roster: Seat[] = [
    { pos: "QB", line: 22, p: 0.9 }, { pos: "QB", line: 18, p: 0.8 }, { pos: "QB", line: 14, p: 0.95 },
    { pos: "RB", line: 17, p: 0.7 }, { pos: "RB", line: 12, p: 0.9 }, { pos: "RB", line: 8, p: 1 },
    { pos: "WR", line: 16, p: 0.85 }, { pos: "WR", line: 13, p: 0.6 }, { pos: "WR", line: 9, p: 0.9 }, { pos: "WR", line: 7, p: 1 },
    { pos: "TE", line: 11, p: 0.75 }, { pos: "TE", line: 5, p: 1 },
  ];
  it("is exact: every in / out pattern weighed by its chance", () => {
    expect(expectedLineup(SF, roster)).toBeCloseTo(bruteForce(SF, roster), 8);
  });
  it("is exact for flexes that overlap without nesting", () => {
    const slots = ["QB", "RB", "WR", "REC_FLEX", "WRRB_FLEX", "TE"];
    expect(expectedLineup(slots, roster)).toBeCloseTo(bruteForce(slots, roster), 8);
  });
  it("is the plain best lineup when everyone plays", () => {
    const sure = roster.map((s) => ({ ...s, p: 1 }));
    expect(expectedLineup(SF, sure)).toBeCloseTo(fullLineup(SF, sure), 8);
  });
  it("gives a bench player the weeks a starter is out", () => {
    const slots = ["QB", "SUPER_FLEX"];
    const two: Seat[] = [{ pos: "QB", line: 20, p: 0.9 }, { pos: "QB", line: 18, p: 0.9 }];
    const three: Seat[] = [...two, { pos: "QB", line: 15, p: 1 }];
    // The third quarterback plays whenever either of the two is out: 1 − 0.81 of the time.
    expect(expectedLineup(slots, three) - expectedLineup(slots, two)).toBeCloseTo(15 * (1 - 0.81), 8);
  });
  it("skips positions the model has no line for and empty inputs", () => {
    expect(expectedLineup(["QB", "K"], [{ pos: "K", line: 9, p: 1 }])).toBe(0);
    expect(expectedLineup([], roster)).toBe(0);
    expect(expectedLineup(SF, [])).toBe(0);
  });
});

describe("seasons left as a starter", () => {
  const m = VALUE_ENGINE_MODEL;
  it("ships a table for every position with chances between 0 and 1", () => {
    for (const pos of ["QB", "RB", "WR", "TE"] as const) {
      const t = m.startable[pos];
      expect(t.chance).toHaveLength(3);
      expect(t.chance[0]).toHaveLength(t.ageTo - t.ageFrom + 1);
      for (const tier of t.chance) for (const age of tier) for (const c of age) { expect(c).toBeGreaterThanOrEqual(0); expect(c).toBeLessThanOrEqual(1); }
    }
  });
  it("gives a better tier and a younger player more seasons", () => {
    expect(seasonsLeft(m, "RB", 2, 24)).toBeGreaterThan(seasonsLeft(m, "RB", 1, 24));
    expect(seasonsLeft(m, "RB", 1, 24)).toBeGreaterThan(seasonsLeft(m, "RB", 0, 24));
    expect(seasonsLeft(m, "RB", 2, 24)).toBeGreaterThan(seasonsLeft(m, "RB", 2, 29));
    expect(seasonsLeft(m, "WR", 2, 23)).toBeGreaterThan(seasonsLeft(m, "WR", 2, 30));
    // A running back ages out sooner than a quarterback.
    expect(seasonsLeft(m, "QB", 2, 30)).toBeGreaterThan(seasonsLeft(m, "RB", 2, 30));
  });
  it("reads today as what he is, clamps ages past the table, and tails off past the fit's reach", () => {
    expect(startChance(m, "WR", 2, 25, 0)).toBe(1);
    expect(startChance(m, "WR", 0, 25, 0)).toBe(0);
    expect(startChances(m, "RB", 1, 50)).toEqual(startChances(m, "RB", 1, m.startable.RB.ageTo));
    const reach = startChances(m, "QB", 2, 26).length;
    expect(startChance(m, "QB", 2, 26, reach + 2)).toBeLessThanOrEqual(startChance(m, "QB", 2, 26, reach));
    expect(startChance(m, "QB", 2, null, 1)).toBeGreaterThan(0);
  });
});

describe("the per-league pick curve", () => {
  const model: Pick<ValueEngineModel, "classes" | "draftOrderFactor"> = VALUE_ENGINE_MODEL;
  const standard = { QB: 9, RB: 6.3, WR: 6.3, TE: 6.3 };
  it("never rises with the pick, and carries a hit chance", () => {
    const curve = leagueSlotCurve({ model, rookies: ROOKIES, scoring: DEFAULT_SCORING, replacementPerWeek: standard });
    expect(curve.length).toBeGreaterThan(40);
    for (let k = 1; k < curve.length; k++) {
      for (let y = 0; y < 3; y++) expect(curve[k].par[y]).toBeLessThanOrEqual(curve[k - 1].par[y] + 1e-9);
      expect(curve[k].hit).toBeLessThanOrEqual(curve[k - 1].hit + 1e-9);
    }
    expect(curve[0].par[0]).toBeGreaterThan(2);
    expect(curve[0].hit).toBeGreaterThan(0.5);
    expect(curve[47].par[0]).toBeLessThan(0.2);
  });
  it("is worth more where a replacement starter is worse (a deeper league) and with the draft-order factor off", () => {
    const shallow = leagueSlotCurve({ model, rookies: ROOKIES, scoring: DEFAULT_SCORING, replacementPerWeek: standard });
    const deep = leagueSlotCurve({ model, rookies: ROOKIES, scoring: DEFAULT_SCORING, replacementPerWeek: { QB: 7, RB: 4.5, WR: 4.5, TE: 4.5 } });
    expect(deep[5].par[0]).toBeGreaterThan(shallow[5].par[0]);
    const plain = leagueSlotCurve({ model, rookies: ROOKIES, scoring: DEFAULT_SCORING, replacementPerWeek: standard, draftOrder: false });
    expect(plain[0].par[2]).toBeGreaterThanOrEqual(shallow[0].par[2]);
  });
  it("moves with the league's scoring: a tight-end premium lifts the tight ends in a class", () => {
    const picks = model.classes[Object.keys(model.classes)[0]];
    const tePremium = { ...DEFAULT_SCORING, bonus_rec_te: 1 };
    const sumTe = (scoring: Record<string, number>) => classProspects(picks, ROOKIES, scoring, standard).filter((p) => p.pos === "TE").reduce((s, p) => s + p.total, 0);
    expect(sumTe(tePremium)).toBeGreaterThan(sumTe(DEFAULT_SCORING));
  });
  it("pools violators into a non-increasing run", () => {
    expect(nonIncreasing([5, 3, 4, 1])).toEqual([5, 3.5, 3.5, 1]);
  });
});

describe("pickMarketAt", () => {
  const values = { "2027-1.01": 6000, "2027-1": 3500, "2027-1-early": 4500, "2027-1-mid": 3500, "2027-1-late": 2600, "2028-1": 3000 };
  it("takes the slot price, then the third of the league's round, then the round moved by the third", () => {
    expect(pickMarketAt(values, { season: 2027, round: 1 }, 1, 12)).toBe(6000);
    expect(pickMarketAt(values, { season: 2027, round: 1 }, 3, 12)).toBe(4500);
    expect(pickMarketAt(values, { season: 2027, round: 1 }, 7, 12)).toBe(3500);
    expect(pickMarketAt(values, { season: 2027, round: 1 }, 12, 12)).toBe(2600);
    expect(pickMarketAt(values, { season: 2028, round: 1 }, 2, 12)).toBe(3600);
    expect(pickMarketAt(values, { season: 2028, round: 1 }, 11, 12)).toBe(2400);
    // A ten-team league's thirds: slot 4 is early there, slot 5 isn't.
    expect(pickMarketAt(values, { season: 2027, round: 1 }, 4, 10)).toBe(4500);
    expect(pickMarketAt(values, { season: 2027, round: 1 }, 5, 10)).toBe(3500);
  });
  it("reads the round's own price with no place", () => {
    expect(pickMarketAt(values, { season: 2028, round: 1 }, null, 12)).toBe(3000);
    expect(pickMarketAt(values, { season: 2030, round: 2 }, 5, 12)).toBe(0);
  });
});
