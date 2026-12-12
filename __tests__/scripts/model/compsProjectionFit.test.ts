import { describe, it, expect } from "vitest";
import { seeded } from "@/scripts/model/compsFit";
import {
  heldOutProjection, identifyProjection, leaveOneOutProjection, measureProjection, projectionModelFrom, projectionRead, roleFitsOver,
  type HalfDeal, type Values,
} from "@/scripts/model/compsProjectionFit";

// Player comps C4: the half test on a prospect's role buckets. Made-up receivers whose X match is their own (it
// repeats between halves of their games) and whose Z match is the luck of the games.

const N = 20;
const ids = Array.from({ length: N }, (_, i) => `p${String(i).padStart(2, "0")}`);
const own = (i: number) => 0.2 + (0.6 * i) / (N - 1);

function deals(count: number, seed = 7): HalfDeal[] {
  const rand = seeded(seed);
  const noise = (size: number) => (rand() - 0.5) * 2 * size;
  return Array.from({ length: count }, () => {
    const a = new Map<string, Values>(), b = new Map<string, Values>();
    ids.forEach((id, i) => {
      a.set(id, { "role.x": own(i) + noise(0.05), "role.z": 0.5 + noise(0.2), "skill.press": own(i) + noise(0.08) });
      b.set(id, { "role.x": own(i) + noise(0.05), "role.z": 0.5 + noise(0.2), "skill.press": own(i) + noise(0.08) });
    });
    // One prospect has buckets on one half only in this deal: he is left out of it.
    b.delete(ids[0]);
    return { a, b };
  });
}
const full = new Map<string, Values>(ids.map((id, i) => [id, { "role.x": own(i), "role.z": 0.5 + 0.01 * (i % 3), "skill.press": own(i) }]));

describe("the half test on role buckets", () => {
  const d = deals(40);
  const measured = measureProjection("WR", d);
  const by = new Map(measured.measures.map((m) => [m.key, m]));

  it("reads what is the player and not what is the luck of the games", () => {
    expect(measured.pool).toBe(N - 1);
    const x = by.get("role.x")!, z = by.get("role.z")!;
    expect(x.players).toBe(N - 1);
    expect(x.halfReliability).toBeGreaterThan(0.9);
    expect(x.reliability).toBeGreaterThan(x.halfReliability);
    expect(Math.abs(z.halfReliability)).toBeLessThan(0.1);
    expect(projectionRead(x, measured.pool)).toBe(true);
    expect(projectionRead(z, measured.pool)).toBe(false);
    // A reading nobody has is not measured at all.
    expect(by.get("role.slot")!.players).toBe(0);
    expect(projectionRead(by.get("role.slot")!, measured.pool)).toBe(false);
  });

  it("is not read on too few of the pool, however reliable", () => {
    expect(projectionRead({ ...by.get("role.x")!, players: 5 }, measured.pool)).toBe(false);
  });

  it("weights each group once, a reading as far as it repeats", () => {
    const model = projectionModelFrom("WR", full, measured);
    expect(model.fitted).toBe(true);
    expect(model.measures["role.x"].weight).toBeCloseTo(0.5, 10);
    expect(model.measures["skill.press"].weight).toBeCloseTo(0.5, 10);
    expect(model.measures["role.z"].weight).toBe(0);
    expect(model.measures["role.x"].scale).toBeGreaterThan(0);
    expect(model.typical).toBeGreaterThan(0);
    expect(model.measures["role.x"].reliability).toBe(by.get("role.x")!.reliability);
  });

  it("is not fitted under ten prospects", () => {
    const few = new Map([...full].slice(0, 9));
    expect(projectionModelFrom("WR", few, measured).fitted).toBe(false);
  });

  it("finds a prospect's own other half far more often than a guess, also on numbers measured without him", () => {
    const model = projectionModelFrom("WR", full, measured);
    const found = identifyProjection("WR", d, () => model);
    expect(found.n).toBe(40 * (N - 1));
    expect(found.chance).toBeCloseTo(1 / (N - 1), 10);
    expect(found.first).toBeGreaterThan(5 * found.chance);
    expect(found.top3).toBeGreaterThan(found.first);
    expect(found.ownMatch).toBeGreaterThan(80);
    const held = heldOutProjection("WR", full, d, 5);
    expect(held.first).toBeGreaterThan(5 * held.chance);
    // Read on luck alone, no better than a guess.
    const luck = { ...model, measures: { ...model.measures, "role.x": { ...model.measures["role.x"], weight: 0 }, "skill.press": { ...model.measures["skill.press"], weight: 0 }, "role.z": { weight: 1, scale: 0.01, reliability: 0 } } };
    expect(identifyProjection("WR", d, () => luck).first).toBeLessThan(3 * found.chance);
  });

  it("gives each reading's standard error, and the same deals the same answer", () => {
    const se = leaveOneOutProjection("WR", d.slice(0, 10), ids);
    expect(se.get("role.x")!).toBeGreaterThanOrEqual(0);
    expect(se.get("role.x")!).toBeLessThan(0.05);
    expect(se.get("role.z")!).toBeGreaterThan(se.get("role.x")!);
    expect(measureProjection("WR", deals(40)).measures).toEqual(measured.measures);
  });
});

describe("the role buckets offline", () => {
  it("has none with nothing charted", () => {
    const none = { prospects: [], games: [], routeStats: [], pffGames: [], pffSeasons: [], rbPlays: [], qbPlays: [], tePlays: [], routeCells: [], alignment: [], routeTagCells: [] };
    expect(roleFitsOver(none, { model: null } as never).size).toBe(0);
  });
});
