// Tests for the half-against-half test behind the player comps fingerprint (player comps C1).

import { describe, it, expect } from "vitest";
import { compMixes, emptyTally, type CompTally } from "@/lib/scouting/playerComps";
import { MIN_RELIABILITY, dealHalves, defaultModel, heldOut, identify, leaveOneOut, measureMixes, modelFromMeasures, seeded, type FitPlayer } from "@/scripts/model/compsFit";

/** `n` plays dealt into categories at the given shares. */
function draw(shares: readonly number[], n: number, rand: () => number): number[] {
  const out = shares.map(() => 0);
  for (let k = 0; k < n; k++) {
    let u = rand(), i = 0;
    while (i < shares.length - 1 && u >= shares[i]) { u -= shares[i]; i++; }
    out[i]++;
  }
  return out;
}

/**
 * Receivers whose alignment is their own (each has his own slot share, the
 * same every game) and whose coverage is the opponent's (one pool-wide mix,
 * redrawn every game).
 */
function receivers(count: number, games: number, seed: number): FitPlayer[] {
  const rand = seeded(seed);
  return Array.from({ length: count }, (_, i) => {
    const slot = 0.05 + (0.9 * i) / (count - 1);
    return {
      id: `wr${i}`,
      games: Array.from({ length: games }, (): CompTally => {
        const man = 0.2 + 0.4 * rand();
        return {
          ...emptyTally("WR"),
          spot: draw([(1 - slot) * 0.7, (1 - slot) * 0.3, slot, 0], 50, rand),
          coverage: draw([man, 0.9 - man, 0.1], 30, rand),
        };
      }),
    };
  });
}

describe("dealHalves", () => {
  it("deals every game to one half or the other, the same way for the same seed", () => {
    const players = receivers(4, 5, 1);
    const halves = dealHalves("WR", players, seeded(9));
    halves.forEach((h, i) => {
      const all = players[i].games.reduce((s, g) => s + g.spot.reduce((a, b) => a + b, 0), 0);
      const a = h.a.spot.reduce((x, y) => x + y, 0), b = h.b.spot.reduce((x, y) => x + y, 0);
      expect(a + b).toBe(all);
      // Five games of 50 snaps: two in one half, three in the other.
      expect([a, b].sort((x, y) => x - y)).toEqual([100, 150]);
    });
    expect(dealHalves("WR", players, seeded(9))).toEqual(halves);
  });
});

describe("measureMixes and the model", () => {
  const players = receivers(16, 6, 3);
  const measures = measureMixes("WR", players, 60);
  const by = new Map(measures.map((m) => [m.key, m]));

  it("finds the mix that is the player reliable and the one that is the game plan not", () => {
    const spot = by.get("spot")!, coverage = by.get("coverage")!;
    expect(spot.halfReliability).toBeGreaterThan(0.9);
    expect(spot.reliability).toBeGreaterThan(0.95);
    expect(spot.prior).toBeLessThan(15);
    expect(coverage.reliability).toBeLessThan(MIN_RELIABILITY);
    expect(coverage.prior).toBeGreaterThan(300);
    // Slot share in one half tracks the other half across players; man share doesn't.
    expect(spot.cats.find((c) => c.key === "slot")!.r).toBeGreaterThan(0.95);
    expect(Math.abs(coverage.cats.find((c) => c.key === "man")!.r ?? 0)).toBeLessThan(0.3);
  });

  it("weights by reliability, reads nothing under the floor, and scales to the pool", () => {
    const model = modelFromMeasures("WR", players, measures);
    expect(model.fitted).toBe(true);
    expect(model.mixes.spot.weight).toBeCloseTo(1, 10);
    expect(model.mixes.coverage.weight).toBe(0);
    // No routes were charted for these players: nothing to read, no weight.
    expect(model.mixes.tree.weight).toBe(0);
    expect(model.mixes.spot.scale).toBeGreaterThan(0);
    expect(model.typical).toBeGreaterThan(0);
  });

  it("picks a prospect's own other half out of the pool far more often than chance", () => {
    const model = modelFromMeasures("WR", players, measures);
    const found = identify("WR", players, () => model, 40);
    expect(found.chance).toBeCloseTo(1 / 16, 10);
    // Sixteen receivers 6 points of slot share apart, read on half their games: neighbours overlap, so "first" is
    // well short of always, and still seven times a guess.
    expect(found.first).toBeGreaterThan(0.35);
    expect(found.top3).toBeGreaterThan(0.85);
    expect(found.meanRank).toBeLessThan(2.5);
    expect(found.ownMatch).toBeGreaterThan(80);
    // Measured on other prospects only, it still does.
    const held = heldOut("WR", players, 4, 30);
    expect(held.first).toBeGreaterThan(0.35);
    // Coverage alone (the opponent's) is no better than a guess.
    const noise = { ...model, mixes: { ...model.mixes, spot: { ...model.mixes.spot, weight: 0 }, coverage: { weight: 1, prior: 40, scale: 0.01 } } };
    expect(identify("WR", players, () => noise, 40).first).toBeLessThan(0.2);
  });

  it("says how sure each reliability is, from leaving one prospect out at a time", () => {
    const se = leaveOneOut("WR", players, 20);
    // Alignment is pinned down; a mix that is all game plan is not (its reliability could be a few tenths either way).
    expect(se.get("spot")!).toBeLessThan(0.02);
    expect(se.get("coverage")!).toBeGreaterThan(se.get("spot")!);
  });

  it("gives the same report for the same seed", () => {
    expect(measureMixes("WR", players, 10, 5)).toEqual(measureMixes("WR", players, 10, 5));
  });
});

describe("defaultModel", () => {
  it("counts every group once at an even weight for a position too thin to measure", () => {
    const model = defaultModel("WR", receivers(4, 4, 2));
    expect(model.fitted).toBe(false);
    const weights = compMixes("WR").map((m) => model.mixes[m.key].weight);
    expect(weights.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
    // Three groups: alignment (one mix) a third, the three route mixes a ninth each.
    expect(model.mixes.spot.weight).toBeCloseTo(1 / 3, 10);
    expect(model.mixes.tree.weight).toBeCloseTo(1 / 9, 10);
  });
});
