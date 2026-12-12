// Tests for the half-against-half test behind the player comps fingerprint (player comps C1) and its "how good" side (C3).

import { describe, it, expect } from "vitest";
import { compMixes, emptyQuality, emptyTally, qualityModel, type CompTally, type QualityTally } from "@/lib/scouting/playerComps";
import {
  MIN_MEASURED_SHARE, MIN_RELIABILITY, bothDistance, dealHalves, defaultModel, heldOut, identify, isRead, leaveOneOut, leaveOneOutQuality, measureMixes,
  measureQuality, modelFromMeasures, qualityModelFromMeasures, seeded, type FitPlayer,
} from "@/scripts/model/compsFit";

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

describe("isRead", () => {
  it("takes the reliability floor and enough of the pool measured", () => {
    expect(MIN_MEASURED_SHARE).toBe(0.5);
    expect(isRead({ reliability: 0.6, players: 10 }, 20)).toBe(true);
    // Reads reliable on 5 of 20 prospects: not a measurement.
    expect(isRead({ reliability: 0.6, players: 5 }, 20)).toBe(false);
    expect(isRead({ reliability: MIN_RELIABILITY - 0.01, players: 20 }, 20)).toBe(false);
    expect(isRead(undefined, 20)).toBe(false);
  });

  it("leaves a mix out of the weights when too few prospects have the plays for it", () => {
    // Every receiver's alignment is his own; only the first four have routes charted, and their route depth is their own too.
    const players = receivers(16, 6, 3).map((p, i) => ({
      ...p,
      games: p.games.map((g) => (i < 4 ? { ...g, depth: i % 2 ? [20, 8, 2] : [2, 8, 20] } : g)),
    }));
    const measures = measureMixes("WR", players, 30);
    const depth = measures.find((m) => m.key === "depth")!;
    expect(depth.players).toBe(4);
    expect(depth.reliability).toBeGreaterThan(MIN_RELIABILITY);
    const model = modelFromMeasures("WR", players, measures);
    expect(model.mixes.depth.weight).toBe(0);
    expect(model.mixes.spot.weight).toBeCloseTo(1, 10);
  });
});

/**
 * Backs with their results: each back's run success above expected is his own (the same every game, spread across
 * the pool) plus game noise, his pass blocks are a coin every back shares, and his inside runs are half his runs.
 * `fewWithMissedReads` of them have tagged carries, with a missed-read rate of their own.
 */
function backs(count: number, games: number, seed: number, fewWithMissedReads = 3): FitPlayer[] {
  const rand = seeded(seed);
  const wins = (n: number, p: number) => { let k = 0; for (let i = 0; i < n; i++) if (rand() < p) k++; return k; };
  return Array.from({ length: count }, (_, i) => {
    const skill = -0.2 + (0.4 * i) / (count - 1);
    return {
      id: `rb${i}`,
      games: Array.from({ length: games }, (): CompTally => ({ ...emptyTally("RB"), role: [20 + (i % 5) * 5, 30 - (i % 5) * 5, 0, 0, 0] })),
      quality: Array.from({ length: games }, (): QualityTally => {
        const runs = 30, hits = wins(runs, 0.5 + skill), inside = wins(15, 0.5 + skill);
        return {
          ...emptyQuality("RB"),
          srae: [runs, hits - runs * 0.5],
          srae_in: [15, inside - 7.5],
          pass_block: [12, wins(12, 0.8)],
          ...(i < fewWithMissedReads ? { missed_read: [30, i === 0 ? 12 : 1] as [number, number] } : {}),
        };
      }),
    };
  });
}

describe("how good: the half test on one number per prospect", () => {
  const players = backs(16, 6, 7);
  const measures = measureQuality("RB", players, 60);
  const by = new Map(measures.map((m) => [m.key, m]));

  it("deals a game's results with the game", () => {
    const halves = dealHalves("RB", players, seeded(9));
    halves.forEach((h, i) => {
      const runs = players[i].quality!.reduce((s, g) => s + g.srae[0], 0);
      expect(h.qa.srae[0] + h.qb.srae[0]).toBe(runs);
      // Six games of 30 runs and 50 snaps: three in each half, the same three for both tallies.
      expect(h.qa.srae[0]).toBe(90);
      expect(h.a.role.reduce((x, y) => x + y, 0)).toBe(150);
    });
  });

  it("finds the result that is the player reliable and the one that is a coin not", () => {
    const runs = by.get("srae")!, blocks = by.get("pass_block")!;
    expect(runs.players).toBe(16);
    expect(runs.halfReliability).toBeGreaterThan(0.8);
    expect(runs.reliability).toBeGreaterThan(0.9);
    expect(runs.r!).toBeGreaterThan(0.8);
    expect(runs.prior).toBeLessThan(40);
    expect(runs.halfPlays).toBeCloseTo(90, 6);
    expect(runs.fullPlays).toBe(180);
    expect(runs.sd).toBeGreaterThan(0.08);
    expect(blocks.reliability).toBeLessThan(MIN_RELIABILITY);
    // Sixteen backs' coin flips can line up a little between halves by luck; nothing like the runs do.
    expect(Math.abs(blocks.r ?? 0)).toBeLessThan(0.5);
    expect(by.get("srae_in")!.slice).toBe(true);
    // Nobody has targets: nothing measured, nothing read.
    expect(by.get("drop")!.players).toBe(0);
    expect(by.get("drop")!.reliability).toBe(0);
  });

  it("counts what repeats, shows a slice that repeats with it, and reads nothing measured on too few", () => {
    const { model: q, weight } = qualityModelFromMeasures("RB", players, measures);
    expect(q.measures.srae.weight).toBeCloseTo(1, 10);
    expect(q.measures.srae.shown).toBe(true);
    expect(q.measures.srae.reliability).toBe(by.get("srae")!.reliability);
    expect(weight).toBeCloseTo(by.get("srae")!.reliability, 10);
    expect(q.measures.pass_block).toMatchObject({ weight: 0, shown: false });
    // A slice is shown, never weighted.
    expect(q.measures.srae_in).toMatchObject({ weight: 0, shown: true });
    // Missed reads repeat for the three backs who have them, and three of sixteen is not a measurement.
    const missed = by.get("missed_read")!;
    expect(missed.players).toBe(3);
    expect(missed.reliability).toBeGreaterThan(MIN_RELIABILITY);
    expect(q.measures.missed_read).toMatchObject({ weight: 0, shown: false });
    expect(q.measures.srae.scale).toBeGreaterThan(0);
    expect(q.typical).toBeGreaterThan(0);
  });

  it("shows no slice of a measure that isn't counted, and has no results side when nothing repeats", () => {
    // Every back the same true level: the runs are a coin too.
    const flat = backs(16, 6, 11).map((p) => ({
      ...p, quality: p.quality!.map((g, k) => ({ ...g, srae: [30, ((k * 7 + 3) % 5) - 2] as [number, number], srae_in: [15, ((k * 3) % 3) - 1] as [number, number] })),
    }));
    const model = modelFromMeasures("RB", flat, measureMixes("RB", flat, 20), measureQuality("RB", flat, 20));
    expect(Object.values(model.quality!.measures).every((m) => m.weight === 0 && !m.shown)).toBe(true);
    expect(qualityModel(model)).toBeNull();
    expect(model.resultsShare).toBe(0);
  });

  it("attaches the results to the model, with their say against the fingerprint's", () => {
    const model = modelFromMeasures("RB", players, measureMixes("RB", players, 30), measures);
    expect(qualityModel(model)).not.toBeNull();
    // One fingerprint group (snap role) and one results group, each near fully reliable: about half each.
    expect(model.resultsShare!).toBeGreaterThan(0.4);
    expect(model.resultsShare!).toBeLessThan(0.6);
    expect(model.typicalBoth!).toBeGreaterThan(0);
    // Without the results measured, the model has no results side.
    expect(modelFromMeasures("RB", players, measureMixes("RB", players, 30)).quality).toBeUndefined();
  });

  it("finds a prospect's own other half on results alone, and reads use and results as one distance", () => {
    const model = modelFromMeasures("RB", players, measureMixes("RB", players, 30), measures);
    const results = identify("RB", players, () => model, 30, 2, "results");
    expect(results.chance).toBeCloseTo(1 / 16, 10);
    expect(results.first).toBeGreaterThan(3 * results.chance);
    const both = identify("RB", players, () => model, 30, 2, "both");
    expect(both.first).toBeGreaterThan(results.first);
    expect(heldOut("RB", players, 4, 20, 3, "results").first).toBeGreaterThan(2 / 16);
    // Each side over its own usual pair: a usual pair in both is 1, the same in both 0, and no results to compare counts as usual.
    const q = qualityModel(model)!;
    expect(bothDistance(model, model.typical, q.typical)).toBeCloseTo(1, 10);
    expect(bothDistance(model, 0, 0)).toBe(0);
    expect(bothDistance(model, 0, null)).toBeCloseTo(Math.sqrt(model.resultsShare!), 10);
  });

  it("says how sure each result's reliability is, and gives the same report for the same seed", () => {
    const se = leaveOneOutQuality("RB", players, 15);
    expect(se.get("srae")!).toBeLessThan(0.1);
    expect(se.get("pass_block")!).toBeGreaterThan(se.get("srae")!);
    expect(measureQuality("RB", players, 10, 5)).toEqual(measureQuality("RB", players, 10, 5));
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
