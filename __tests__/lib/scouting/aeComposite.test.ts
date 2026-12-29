import { describe, it, expect } from "vitest";
import {
  trustAt,
  matchedCeiling,
  WR_CORE_FULL_TRUST,
  WR_ALL_FULL_TRUST,
  QB_FULL_TRUST,
  RB_FULL_TRUST,
  RB_SPREAD_HOLD,
  POSITION_BASELINE,
  estimateSpread,
  buildPositionComposite,
  buildAEComposite,
  MIN_POOL,
  TE_SPREAD_FLOOR,
  TE_FIELD_TIME_PAIR,
  RB_FIELD_TIME_PAIR,
  WR_FIELD_TIME_PAIR,
  FIELD_TIME_MODIFIERS,
  type CompositeMetric,
} from "@/lib/scouting/aeComposite";
import { routeEquivalent, blockingEffect, RB_PASS_DOWNS, WR_RUN_DOWNS } from "@/lib/scouting/fieldTime";
import { componentWeight } from "@/lib/scouting/aeComponents";
import type { AESample } from "@/lib/types";

const s = (ae: number, variance = 4, n = 100): AESample => ({ ae, n, variance });
const pool = (aes: number[], variance = 4) =>
  new Map<string, AESample | null>(aes.map((ae, i) => [`p${i}`, s(ae, variance)]));
const metric = (samples: Map<string, AESample | null>, weight = 1, key = "aae", label = "AAE"): CompositeMetric =>
  ({ key, label, weight, samples });

// Ten AEs, mean 0, sum of squares 132: sample variance 132 / 9.
const SPREAD = [-6, -4, -3, -2, -1, 1, 2, 3, 4, 6];
const SPREAD_VAR = 132 / 9;

describe("estimateSpread (Paule–Mandel)", () => {
  it("with equal noise, takes the noise out of the observed variance", () => {
    const est = estimateSpread([...pool(SPREAD).values()] as AESample[]);
    expect(est.tau2).toBeCloseTo(SPREAD_VAR - 4, 6);
    expect(est.mean).toBeCloseTo(0, 9);
  });

  it("is 0 when the pool spreads no more than its noise alone would", () => {
    // SD of 10 pts of noise each, values within ±6: nothing left over for talent.
    const est = estimateSpread([...pool(SPREAD, 100).values()] as AESample[]);
    expect(est.tau2).toBe(0);
  });

  it("centres on the pool, not on 0", () => {
    const est = estimateSpread([...pool(SPREAD.map((x) => x + 5)).values()] as AESample[]);
    expect(est.mean).toBeCloseTo(5, 6);
    expect(est.tau2).toBeCloseTo(SPREAD_VAR - 4, 6);
  });

  it("leans on the precise samples for the mean", () => {
    // One very precise +10 against nine noisy 0s: the mean sits well above the
    // simple average (+1).
    const xs = [s(10, 1), ...Array.from({ length: 9 }, () => s(0, 400))];
    expect(estimateSpread(xs).mean).toBeGreaterThan(5);
  });
});

describe("buildPositionComposite", () => {
  it(`leaves a position out until ${MIN_POOL} prospects clear the floor`, () => {
    const nine = pool(SPREAD.slice(0, 9));
    nine.set("under", null);
    const waiting = buildPositionComposite("TE", [metric(nine)]);
    expect(waiting.ready).toBe(false);
    expect(waiting.scores.size).toBe(0);
    expect(waiting.metrics[0]).toMatchObject({ qualified: 9, ready: false, tau: null, mean: null });

    const ready = buildPositionComposite("TE", [metric(pool(SPREAD))]);
    expect(ready.ready).toBe(true);
    expect(ready.scores.size).toBe(MIN_POOL);
  });

  it("scores τ·(ae − μ) / (τ² + v): shrunk, then put in true-talent SDs", () => {
    const pc = buildPositionComposite("QB", [metric(pool(SPREAD))]);
    const tau2 = SPREAD_VAR - 4;
    const top = pc.scores.get("p9")!; // ae +6
    expect(top.score).toBeCloseTo((Math.sqrt(tau2) * 6) / (tau2 + 4), 6);
    expect(top.components[0].reliability).toBeCloseTo(tau2 / (tau2 + 4), 6);
    expect(pc.metrics[0].tau).toBeCloseTo(Math.sqrt(tau2), 6);
    // Symmetric pool, so the bottom mirrors the top.
    expect(pc.scores.get("p0")!.score).toBeCloseTo(-top.score, 6);
  });

  it("ranks a big AE on a thin sample below a smaller one on a big sample", () => {
    const samples = pool(SPREAD);
    samples.set("thin", s(14, 60, 30));    // +14 on 30 throws
    samples.set("solid", s(6, 2, 150));    // +6 on 150
    const pc = buildPositionComposite("QB", [metric(samples)]);
    expect(pc.scores.get("solid")!.score).toBeGreaterThan(pc.scores.get("thin")!.score);
  });

  it("leaves a secondary metric out until it's ready itself", () => {
    const route = pool(SPREAD);
    const block = pool(SPREAD.slice(0, 9).map((x) => -x)); // 9: not ready
    const pc = buildPositionComposite("TE", [
      metric(route, 0.8, "te_saer", "TE-SAER"),
      metric(block, 0.2, "te_saeb", "TE-SAEB"),
    ]);
    expect(pc.metrics.map((m) => m.ready)).toEqual([true, false]);
    const only = buildPositionComposite("TE", [metric(route, 0.8, "te_saer", "TE-SAER")]);
    // Weights renormalize over the ready metrics, so the score is the route z alone.
    expect(pc.scores.get("p9")!.score).toBeCloseTo(only.scores.get("p9")!.score, 9);
    expect(pc.scores.get("p9")!.components.map((c) => c.key)).toEqual(["te_saer"]);
  });

  it("blends ready metrics by weight, a missing sample counting as average", () => {
    const route = pool(SPREAD);
    const block = pool(SPREAD.map((x) => -x));
    block.set("p9", null); // no blocking sample: average, 0
    block.set("blocker", s(0)); // keeps blocking at 10 qualified, so it's ready
    const pc = buildPositionComposite("TE", [
      metric(route, 0.8, "te_saer", "TE-SAER"),
      metric(block, 0.2, "te_saeb", "TE-SAEB"),
    ]);
    expect(pc.metrics.map((m) => m.ready)).toEqual([true, true]);
    const p0 = pc.scores.get("p0")!;
    const [r, b] = p0.components;
    expect(p0.score).toBeCloseTo(0.8 * r.z + 0.2 * b.z, 9);
    const p9 = pc.scores.get("p9")!;
    expect(p9.components.map((c) => c.key)).toEqual(["te_saer"]);
    expect(p9.score).toBeCloseTo(0.8 * p9.components[0].z, 9);
  });

  it("gives no score without the primary metric, whatever the secondary says", () => {
    const route = pool(SPREAD);
    route.set("blocker", null);
    const block = pool(SPREAD);
    block.set("blocker", s(20));
    const pc = buildPositionComposite("TE", [
      metric(route, 0.8, "te_saer", "TE-SAER"),
      metric(block, 0.2, "te_saeb", "TE-SAEB"),
    ]);
    expect(pc.scores.has("blocker")).toBe(false);
  });

  it("stays out when the pool shows no real spread", () => {
    const pc = buildPositionComposite("QB", [metric(pool(SPREAD, 100))]);
    expect(pc.ready).toBe(false);
    expect(pc.metrics[0].qualified).toBe(MIN_POOL);
  });

  it("measures τ on spreadSamples (before the season units) and the mean on the scored values", () => {
    // The season-unit credit pulled the pool together (×0.8 about the mean) and moved it up 1.
    const before = pool(SPREAD);
    const after = pool(SPREAD.map((x) => x * 0.8 + 1));
    const plain = buildPositionComposite("QB", [metric(after)]);
    const held = buildPositionComposite("QB", [{ ...metric(after), spreadSamples: before }]);
    const tauBefore = Math.sqrt(estimateSpread([...before.values()] as AESample[]).tau2);
    expect(plain.metrics[0].tau!).toBeLessThan(tauBefore); // the shrunken yardstick the user saw stretch the top backs
    expect(held.metrics[0].tau).toBeCloseTo(tauBefore, 9);
    expect(held.metrics[0].heldSpread).toBe(true);
    expect(held.metrics[0].floored).toBeUndefined();
    expect(plain.metrics[0].heldSpread).toBeUndefined();
    expect(held.metrics[0].mean).toBeCloseTo(1, 9); // the scored values' own mean, not the old pool's 0
    // So the top player sits less far out than on the shrunken yardstick.
    expect(held.scores.get("p9")!.score).toBeLessThan(plain.scores.get("p9")!.score);
    expect(held.scores.get("p9")!.score).toBeGreaterThan(0);
  });

  it("ignores spreadSamples that don't cover the same players", () => {
    const after = pool(SPREAD);
    const short = pool(SPREAD.slice(0, 5).map((x) => x * 3));
    const pc = buildPositionComposite("QB", [{ ...metric(after), spreadSamples: short }]);
    expect(pc.metrics[0].heldSpread).toBeUndefined();
    expect(pc.metrics[0].tau).toBeCloseTo(buildPositionComposite("QB", [metric(after)]).metrics[0].tau!, 9);
  });
});

describe("buildAEComposite", () => {
  it("scores every ready position on one scale and holds TE back until it has the numbers", () => {
    const tag = (prefix: string, m: Map<string, AESample | null>) =>
      new Map([...m].map(([id, v]) => [`${prefix}${id}`, v]));
    const comp = buildAEComposite({
      qb: tag("qb", pool(SPREAD)),
      rb: tag("rb", pool(SPREAD.map((x) => x * 2))),
      wr: tag("wr", pool(SPREAD)),
      wrCore: tag("wr", pool(SPREAD.map((x) => x * 0.8))),
      teRoute: tag("te", pool([3, -1, 2])),
      teBlock: tag("te", pool([1, 0, -2])),
    });
    expect(comp.positions.TE.ready).toBe(false);
    expect(comp.positions.TE.metrics[0].qualified).toBe(3);
    expect(comp.scores.size).toBe(30);
    // RB's AEs are twice as spread out, and so is its τ: the same place in the
    // pool earns about the same score.
    const ratio = comp.scores.get("rbp9")!.score / comp.scores.get("qbp9")!.score;
    expect(Math.abs(ratio - 1)).toBeLessThan(0.15);
    // TE: routes carry the weight in full, blocking adds through field time.
    expect(comp.positions.TE.metrics.map((m) => m.weight)).toEqual([1, 0]);
    // WR leads with cSAE (70%), SAE behind it (30%).
    expect(comp.positions.WR.metrics.map((m) => [m.key, m.weight])).toEqual([["csae", 0.7], ["sae", 0.3]]);
    const wr = comp.scores.get("wrp9")!;
    expect(wr.score).toBeCloseTo(0.7 * wr.components[0].z + 0.3 * wr.components[1].z, 9);
  });

  it("scores a WR only with enough core routes, whatever the SAE", () => {
    const empty = new Map<string, AESample | null>();
    const wrCore = pool(SPREAD);
    wrCore.set("goScreenGuy", null); // under 15 core routes
    const wr = pool(SPREAD);
    wr.set("goScreenGuy", s(12));
    const comp = buildAEComposite({ qb: empty, rb: empty, wr, wrCore, teRoute: empty, teBlock: empty });
    expect(comp.scores.has("goScreenGuy")).toBe(false);
    expect(comp.scores.has("p0")).toBe(true);
  });
});

describe("TE: switched on at the spread floor, blocking through field time", () => {
  // Eleven TEs whose values spread no more than their noise: Paule–Mandel τ 0.
  const NOISY = [-5, -3, -2, -1, 0, 0, 1, 1, 2, 3, 4];
  const te = (aes: number[], variance = 64) => new Map<string, AESample | null>(aes.map((ae, i) => [`te${i}`, s(ae, variance, 40)]));
  const empty = new Map<string, AESample | null>();
  const board = (teRoute: Map<string, AESample | null>, teBlock: Map<string, AESample | null>) =>
    buildAEComposite({ qb: empty, rb: empty, wr: empty, wrCore: empty, teRoute, teBlock });

  it("scores TEs on half the observed spread when the pool shows none of its own", () => {
    const route = te(NOISY);
    expect(estimateSpread([...route.values()] as AESample[]).tau2).toBe(0);
    const pc = board(route, te([...NOISY].reverse())).positions.TE;
    expect(pc.ready).toBe(true);
    const sd = Math.sqrt(NOISY.reduce((a, x) => a + x * x, 0) / 10 - (NOISY.reduce((a, x) => a + x, 0) ** 2) / 110);
    expect(pc.metrics[0]).toMatchObject({ key: "te_saer", floored: true });
    expect(pc.metrics[0].tau).toBeCloseTo(0.5 * sd, 9);
    expect(TE_SPREAD_FLOOR).toBe(0.5);
  });

  it("drops the floor flag once Paule–Mandel reads a wider spread", () => {
    const pc = board(te(SPREAD.map((x) => x * 3), 4), te(SPREAD, 4)).positions.TE;
    expect(pc.metrics[0].floored).toBeUndefined();
  });

  it("adds blocking as the field-time effect on top of the route z", () => {
    const pc = board(te(NOISY), te([...NOISY].reverse())).positions.TE;
    const tauB = pc.metrics[1].tau!;
    for (const sc of pc.scores.values()) {
      const [r, b] = sc.components;
      expect([r.key, b.key]).toEqual(["te_saer", "te_saeb"]);
      expect(b.weight).toBe(0);
      expect(b.contribution).toBeCloseTo(routeEquivalent(r.z, b.z, tauB) - r.z, 12);
      expect(b.via).toMatch(/^\d+% of snaps × \d\.\d\d per snap$/);
      expect(sc.score).toBeCloseTo(routeEquivalent(r.z, b.z, tauB), 12);
    }
  });

  it("scores a TE without a blocking sample on routes alone", () => {
    const block = te([...NOISY].reverse());
    block.set("te0", null);
    block.set("extra", s(0, 64, 40)); // keeps blocking at 11 qualified
    const sc = board(te(NOISY), block).positions.TE.scores.get("te0")!;
    expect(sc.components.map((c) => c.key)).toEqual(["te_saer"]);
    expect(sc.score).toBeCloseTo(sc.components[0].z, 12);
  });

  it("is the pair rule buildAEComposite uses", () => {
    expect(TE_FIELD_TIME_PAIR).toMatchObject({ counts: "averaged", primary: "te_saer", modifier: "te_saeb" });
    expect(TE_FIELD_TIME_PAIR.combine(0.5, -1.2, 4)).toBe(routeEquivalent(0.5, -1.2, 4));
  });
});

describe("full-trust ceilings", () => {
  it("counts a sample in full at the ceiling, and tapers below it", () => {
    expect(trustAt(232, 232, 160)).toBe(1);
    expect(trustAt(400, 232, 160)).toBe(1);
    const f = (n: number) => n / (n + 160);
    expect(trustAt(116, 232, 160)).toBeCloseTo(f(116) / f(232), 12);
    // Early routes buy more trust than late ones.
    expect(trustAt(116, 232, 160) - trustAt(58, 232, 160)).toBeGreaterThan(trustAt(232, 232, 160) - trustAt(174, 232, 160));
  });

  it("scores a sample at the ceiling at face value", () => {
    const samples = pool(SPREAD); // n = 100 each
    const pc = buildPositionComposite("WR", [{ key: "csae", label: "cSAE", weight: 1, samples, fullTrustAt: 100 }]);
    const top = pc.scores.get("p9")!.components[0];
    expect(top.reliability).toBe(1);
    expect(top.z).toBeCloseTo((6 - pc.metrics[0].mean!) / pc.metrics[0].tau!, 12);
  });

  const tag = (prefix: string, m: Map<string, AESample | null>) => new Map([...m].map(([id, v]) => [`${prefix}${id}`, v]));
  const fullBoard = () => buildAEComposite({
    qb: tag("qb", pool(SPREAD, 9)),
    rb: tag("rb", pool(SPREAD.map((x) => x * 2), 16)),
    wr: tag("wr", pool(SPREAD)),
    wrCore: tag("wr", pool(SPREAD)),
    teRoute: tag("te", pool(SPREAD)), teBlock: new Map(),
  });

  it("gives QB and RB their own ceilings: 232 throws, 160 runs", () => {
    const comp = fullBoard();
    expect(comp.positions.WR.metrics.map((m) => m.fullTrustAt)).toEqual([WR_CORE_FULL_TRUST, WR_ALL_FULL_TRUST]);
    expect(comp.positions.QB.metrics[0].fullTrustAt).toBe(QB_FULL_TRUST);
    expect(comp.positions.RB.metrics[0].fullTrustAt).toBe(RB_FULL_TRUST);
    expect([QB_FULL_TRUST, RB_FULL_TRUST]).toEqual([232, 160]);
  });

  it("matches TE's ceiling to WR's, so TE gets the same lift", () => {
    const comp = fullBoard();
    const lift = (m: { fullTrustAt?: number; halfPoint?: number }) => (m.fullTrustAt! + m.halfPoint!) / m.fullTrustAt!;
    const wr = comp.positions.WR.metrics;
    const te = comp.positions.TE.metrics[0];
    expect(te.fullTrustAt).toBeGreaterThan(0);
    expect(lift(te)).toBeCloseTo(0.7 * lift(wr[0]) + 0.3 * lift(wr[1]), 1);
    // Nothing to match without a ceiling.
    expect(matchedCeiling(buildPositionComposite("WR", [metric(pool(SPREAD))]))).toBeUndefined();
  });
});

describe("position baseline", () => {
  it("sets every RB 0.1 lower, recorded on the score, and leaves the other positions alone", () => {
    expect(POSITION_BASELINE).toEqual({ RB: -0.1 });
    const rb = pool(SPREAD, 16);
    const comp = buildAEComposite({ qb: pool(SPREAD, 9), rb, wr: new Map(), wrCore: new Map(), teRoute: new Map(), teBlock: new Map() });
    const plain = buildPositionComposite("RB", [{ key: "srae", label: "SRAE", weight: 1, samples: rb, fullTrustAt: RB_FULL_TRUST }]);
    for (const [id, sc] of plain.scores) {
      const shifted = comp.positions.RB.scores.get(id)!;
      expect(shifted.score).toBeCloseTo(sc.score - 0.1, 12);
      expect(shifted.baseline).toBe(-0.1);
      expect(shifted.components).toEqual(sc.components); // the parts are untouched
      expect(sc.baseline).toBeUndefined();
    }
    for (const sc of comp.positions.QB.scores.values()) expect(sc.baseline).toBeUndefined();
  });
});

// ── Per-player components (tape-grading expansion, Stage 4) ───────────────
describe("per-player components", () => {
  const core = pool(SPREAD);
  // A component only some prospects have (PFF results, tag-only stats).
  const partial = (ids: string[], ae: (i: number) => number, variance = 4) =>
    new Map<string, AESample | null>(ids.map((id, i) => [id, s(ae(i), variance)]));
  const extraIds = ["p0", "p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9"];
  const extra = (samples: Map<string, AESample | null>, weight = 0.5): CompositeMetric =>
    ({ key: "x", label: "X", weight, samples, perPlayer: true });

  it("leaves every prospect without the component exactly where he was", () => {
    const plain = buildPositionComposite("QB", [metric(core)]);
    // The component covers only the first ten pool ids... and two outsiders
    // who aren't scored anyway. p0–p4 have it; p5–p9 don't.
    const comp = partial(extraIds.slice(0, 5).concat(["q0", "q1", "q2", "q3", "q4"]), (i) => (i % 2 ? 6 : -6));
    const withX = buildPositionComposite("QB", [metric(core), extra(comp)]);
    expect(withX.metrics[1].ready).toBe(true);
    for (const id of extraIds.slice(5)) expect(withX.scores.get(id)!.score).toBe(plain.scores.get(id)!.score);
    for (const id of extraIds.slice(0, 5)) expect(withX.scores.get(id)!.score).not.toBe(plain.scores.get(id)!.score);
  });

  it("is ignored entirely at weight 0 (not yet approved)", () => {
    const plain = buildPositionComposite("QB", [metric(core)]);
    const withX = buildPositionComposite("QB", [metric(core), extra(partial(extraIds, (i) => SPREAD[i] * 3), 0)]);
    for (const id of extraIds) expect(withX.scores.get(id)!.score).toBe(plain.scores.get(id)!.score);
    expect(withX.scores.get("p0")!.components.some((c) => c.perPlayer)).toBe(false);
  });

  it("counts at weight × trust, and renormalizes per player", () => {
    const comp = partial(extraIds, (i) => SPREAD[i]);
    const withX = buildPositionComposite("QB", [metric(core), extra(comp, 0.5)]);
    const sc = withX.scores.get("p9")!;
    const c = sc.components.find((x) => x.perPlayer)!;
    expect(c.effectiveWeight).toBeCloseTo(0.5 * c.reliability, 12);
    const aae = sc.components.find((x) => !x.perPlayer)!;
    expect(sc.score).toBeCloseTo((aae.z + 0.5 * c.z) / (1 + c.effectiveWeight!), 12);
  });

  it("leaves a player where he was when the component agrees with his AE", () => {
    // The same numbers on both: his shrunk AE and the component's raw z match
    // only at full trust, so use a near-noiseless component.
    const comp = partial(extraIds, (i) => SPREAD[i], 1e-9);
    const plain = buildPositionComposite("QB", [{ ...metric(pool(SPREAD, 1e-9)), }]);
    const withX = buildPositionComposite("QB", [metric(pool(SPREAD, 1e-9)), { ...extra(comp, 1), minVariance: 1e-12 }]);
    // The core clamps its variance at 1 pt², so compare on the core's own z.
    for (const id of extraIds) {
      const z = plain.scores.get(id)!.components[0].z;
      const c = withX.scores.get(id)!.components.find((x) => x.perPlayer)!;
      expect(c.reliability).toBeGreaterThan(0.999);
      expect(withX.scores.get(id)!.score).toBeCloseTo((z + c.z) / (1 + c.effectiveWeight!), 12);
    }
  });

  it("trusts a thin sample less, so one game barely moves him", () => {
    const comp = new Map<string, AESample | null>(extraIds.map((id, i) => [id, s(SPREAD[i], i === 9 ? 400 : 4)]));
    const withX = buildPositionComposite("QB", [metric(core), extra(comp, 1)]);
    const thin = withX.scores.get("p9")!.components.find((x) => x.perPlayer)!;
    const solid = withX.scores.get("p0")!.components.find((x) => x.perPlayer)!;
    expect(thin.effectiveWeight!).toBeLessThan(solid.effectiveWeight! / 5);
  });

  it("with a spread floor, counts a component whose pool shows no spread beyond noise", () => {
    const noisy = partial(extraIds, (i) => SPREAD[i], 100);
    expect(buildPositionComposite("QB", [metric(core), extra(noisy)]).metrics[1].ready).toBe(false);
    const floored = buildPositionComposite("QB", [metric(core), { ...extra(noisy), spreadFloor: 0.5 }]);
    expect(floored.metrics[1].ready).toBe(true);
    const sd = Math.sqrt(SPREAD_VAR);
    expect(floored.metrics[1].tau).toBeCloseTo(0.5 * sd, 9);
  });

  it("reads small-unit components by their own variance, not the AE-points guard", () => {
    // Yards per route: values ~0.1 apart, variances ~0.01.
    const ypr = partial(extraIds, (i) => 2 + SPREAD[i] / 20, 0.01);
    expect(buildPositionComposite("QB", [metric(core), extra(ypr)]).metrics[1].ready).toBe(false);
    const own = buildPositionComposite("QB", [metric(core), { ...extra(ypr), minVariance: 1e-12 }]);
    expect(own.metrics[1].ready).toBe(true);
    expect(own.metrics[1].tau!).toBeGreaterThan(0.1);
  });

  it("buildAEComposite appends each position's extras after the user's own metrics", () => {
    const qb = pool(SPREAD);
    const comp = buildAEComposite({ qb, rb: new Map(), wr: new Map(), wrCore: new Map(), teRoute: new Map(), teBlock: new Map(), extra: { QB: [extra(partial(extraIds, (i) => SPREAD[i]))] } });
    expect(comp.positions.QB.metrics.map((m) => m.key)).toEqual(["aae", "x"]);
    expect(comp.positions.QB.metrics[1].perPlayer).toBe(true);
  });
});

describe("additive components (fumbles)", () => {
  const core = pool(SPREAD);
  const ids = SPREAD.map((_, i) => `p${i}`);
  // A pool whose precision-weighted mean is 0: the values mirror around it.
  const fum = (value: (i: number) => number, weight = 0.2): CompositeMetric =>
    ({ key: "fum", label: "Fum", weight, perPlayer: true, additive: true, samples: new Map(ids.map((id, i) => [id, s(value(i))])) });
  const plain = buildPositionComposite("RB", [metric(core)]);

  it("adds weight × z on top: an average rate changes nothing, whatever the rest of his score", () => {
    // p9 (the best AE) and p0 (the worst) both sit at the pool's mean on fumbles.
    const withF = buildPositionComposite("RB", [metric(core), fum((i) => (i === 0 || i === 9 ? 0 : SPREAD[i]))]);
    for (const id of ["p0", "p9"]) {
      const c = withF.scores.get(id)!.components.find((x) => x.additive)!;
      expect(c.z).toBeCloseTo(0, 9);
      expect(withF.scores.get(id)!.score).toBeCloseTo(plain.scores.get(id)!.score, 9);
    }
  });

  it("rewards a better-than-average rate and penalizes a worse one by the same rule, elite or not", () => {
    const withF = buildPositionComposite("RB", [metric(core), fum((i) => SPREAD[i])]);
    for (const id of ids) {
      const c = withF.scores.get(id)!.components.find((x) => x.additive)!;
      expect(c.effectiveWeight).toBeUndefined();
      expect(withF.scores.get(id)!.score).toBeCloseTo(plain.scores.get(id)!.score + 0.2 * c.z, 12);
    }
    // The best AE with a good rate gains (averaged in, it would be dragged toward his fumble z).
    expect(withF.scores.get("p9")!.score).toBeGreaterThan(plain.scores.get("p9")!.score);
    expect(withF.scores.get("p0")!.score).toBeLessThan(plain.scores.get("p0")!.score);
  });

  it("is ignored at weight 0 (a data point only)", () => {
    const withF = buildPositionComposite("RB", [metric(core), fum((i) => SPREAD[i], 0)]);
    for (const id of ids) expect(withF.scores.get(id)!.score).toBe(plain.scores.get(id)!.score);
  });
});

describe("an additive component with a table (RB run stuffs, 2026-12-29)", () => {
  const core = pool(SPREAD);
  const ids = SPREAD.map((_, i) => `p${i}`);
  // Oriented like a count component: higher is better, in points of rate.
  const table = (shrunk: number) => ({ add: shrunk > 5 ? 0.03 : shrunk < -5 ? -0.06 : 0, via: `read ${shrunk.toFixed(1)}` });
  const stuff = (value: (i: number) => number, over: Partial<CompositeMetric> = {}): CompositeMetric =>
    ({ key: "stuff", label: "Stuff%", weight: 1, perPlayer: true, additive: true, table, samples: new Map(ids.map((id, i) => [id, s(value(i))])), ...over });
  const plain = buildPositionComposite("RB", [metric(core)]);

  it("adds what the table gives for his sample-adjusted distance from the pool mean, not weight × z", () => {
    const withS = buildPositionComposite("RB", [metric(core), stuff((i) => 3 * SPREAD[i])]);
    const spread = withS.metrics[1];
    let plus = 0, minus = 0, none = 0;
    for (const id of ids) {
      const c = withS.scores.get(id)!.components.find((x) => x.key === "stuff")!;
      const shrunk = c.reliability * (c.ae - spread.mean!);
      expect(c).toMatchObject({ banded: true, additive: true, perPlayer: true, via: `read ${shrunk.toFixed(1)}` });
      expect(c.contribution).toBe(table(shrunk).add);
      expect(c.effectiveWeight).toBeUndefined();
      expect(withS.scores.get(id)!.score).toBeCloseTo(plain.scores.get(id)!.score + c.contribution!, 12);
      if (c.contribution! > 0) plus++; else if (c.contribution! < 0) minus++; else none++;
    }
    // Every band is reached: a back near the mean gets nothing.
    expect([plus, minus, none].every((k) => k > 0)).toBe(true);
  });

  it("multiplies the table by its weight, and is out of the score at weight 0", () => {
    const full = buildPositionComposite("RB", [metric(core), stuff((i) => 3 * SPREAD[i])]);
    const half = buildPositionComposite("RB", [metric(core), stuff((i) => 3 * SPREAD[i], { weight: 0.5 })]);
    const off = buildPositionComposite("RB", [metric(core), stuff((i) => 3 * SPREAD[i], { weight: 0 })]);
    for (const id of ids) {
      const add = (pc: typeof full) => pc.scores.get(id)!.score - plain.scores.get(id)!.score;
      expect(add(half)).toBeCloseTo(add(full) / 2, 12);
      expect(off.scores.get(id)!.score).toBe(plain.scores.get(id)!.score);
    }
  });

  it("reads a thin sample closer to the average, in full at the ceiling", () => {
    // Everyone 6 points worse or better than the mean; trust by runs.
    const samples = new Map(ids.map((id, i) => [id, { ...s(i % 2 ? 6 : -6), n: i < 2 ? 16 : 160 }]));
    const withS = buildPositionComposite("RB", [metric(core), stuff(() => 0, { samples, fullTrustAt: 160 })]);
    const c = (id: string) => withS.scores.get(id)!.components.find((x) => x.key === "stuff")!;
    expect(c("p2").reliability).toBe(1);
    expect(c("p0").reliability).toBeLessThan(0.6);
    // p0 and p2 charted the same rate; the thin one is read nearer the mean.
    expect(Math.abs(parseFloat(c("p0").via!.slice(5)))).toBeLessThan(Math.abs(parseFloat(c("p2").via!.slice(5))));
  });
});

describe("RB / WR blocking through field time, added on top (2026-11-18)", () => {
  const ids = SPREAD.map((_, i) => `p${i}`);
  const perPlayer = (key: string, weight: number, value: (i: number) => number, skip: number[] = []): CompositeMetric => ({
    key, label: key, weight, perPlayer: true,
    samples: new Map(ids.map((id, i) => [id, skip.includes(i) ? null : s(value(i))])),
  });
  const srae = { key: "srae", label: "SRAE", weight: 1, samples: pool(SPREAD) };
  const open = perPlayer("ch_rb_open", 0.1, (i) => SPREAD[(i + 3) % 10]);
  const yprr = perPlayer("pff_rb_yprr", 0.2, (i) => SPREAD[(i + 7) % 10]);
  // Pass blocks won, in win-rate points around the pool. p1 has none; an
  // unscored back keeps the pool at 10 qualified (MIN_POOL).
  const pb = perPlayer("ch_rb_pb", 0, (i) => 2 * SPREAD[(i + 5) % 10], [1]);
  pb.samples.set("other", s(0));
  const without = buildPositionComposite("RB", [srae, open, yprr], -0.2);
  const withPb = buildPositionComposite("RB", [srae, open, yprr, pb], -0.2, RB_FIELD_TIME_PAIR);

  it("adds his pass protection's effect on top, from his receiving and his pass-block z", () => {
    const tau = withPb.metrics.find((m) => m.key === "ch_rb_pb")!.tau!;
    for (const id of ids.filter((x) => x !== "p1")) {
      const sc = withPb.scores.get(id)!;
      const z = (k: string) => sc.components.find((c) => c.key === k)?.z ?? 0;
      const c = sc.components.find((x) => x.key === "ch_rb_pb")!;
      const zSkill = (0.1 * z("ch_rb_open") + 0.2 * z("pff_rb_yprr")) / 0.4; // no Drop% sample: average
      expect(c).toMatchObject({ weight: 0, perPlayer: true, additive: true });
      expect(c.effectiveWeight).toBeUndefined();
      expect(c.contribution).toBeCloseTo(blockingEffect(zSkill, c.z, tau, RB_PASS_DOWNS), 12);
      expect(c.via).toMatch(/^\d+% of passing-down snaps × \d\.\d\d per snap$/);
      expect(sc.score).toBeCloseTo(without.scores.get(id)!.score + c.contribution!, 12);
    }
  });

  it("leaves everything else in the score as it was: weight 0, out of the average", () => {
    for (const id of ids) {
      const a = without.scores.get(id)!.components, b = withPb.scores.get(id)!.components;
      for (const c of a) expect(b.find((x) => x.key === c.key)).toEqual(c);
    }
  });

  it("scores a back with no pass-block sample as an average blocker", () => {
    expect(withPb.scores.get("p1")!.components.map((c) => c.key)).not.toContain("ch_rb_pb");
    expect(withPb.scores.get("p1")!.score).toBe(without.scores.get("p1")!.score);
  });

  it("costs a poor pass blocker and credits a good one", () => {
    const add = (id: string) => withPb.scores.get(id)!.components.find((c) => c.key === "ch_rb_pb")!.contribution!;
    // p5 has the lowest pass-block rate (−12 pts raw), p4 the highest (+12).
    expect(add("p5")).toBeLessThan(0);
    expect(add("p4")).toBeGreaterThan(0);
  });

  it("reads a WR's routes at cSAE 70 / SAE 30 against his run-block grade", () => {
    const csae = { key: "csae", label: "cSAE", weight: 0.7, samples: pool(SPREAD) };
    const sae = { key: "sae", label: "SAE", weight: 0.3, samples: new Map(ids.map((id, i) => [id, s(SPREAD[(i + 2) % 10])])) };
    const rbg = perPlayer("pff_wr_rbg", 0, (i) => SPREAD[(i + 4) % 10]);
    const plain = buildPositionComposite("WR", [csae, sae]);
    const pc = buildPositionComposite("WR", [csae, sae, rbg], 0, WR_FIELD_TIME_PAIR);
    const tau = pc.metrics.find((m) => m.key === "pff_wr_rbg")!.tau!;
    for (const id of ids) {
      const sc = pc.scores.get(id)!;
      const z = (k: string) => sc.components.find((c) => c.key === k)!.z;
      const c = sc.components.find((x) => x.key === "pff_wr_rbg")!;
      expect(c.contribution).toBeCloseTo(blockingEffect(0.7 * z("csae") + 0.3 * z("sae"), c.z, tau, WR_RUN_DOWNS), 12);
      expect(c.via).toMatch(/of run-down snaps/);
      expect(sc.score).toBeCloseTo(plain.scores.get(id)!.score + c.contribution!, 12);
    }
  });

  it("reads each skill at the weights it counts at in the score", () => {
    if (RB_FIELD_TIME_PAIR.counts !== "added" || WR_FIELD_TIME_PAIR.counts !== "added") throw new Error("RB / WR blocking adds on top");
    for (const [key, w] of Object.entries(RB_FIELD_TIME_PAIR.skill)) expect(w).toBe(componentWeight(key));
    expect(WR_FIELD_TIME_PAIR.skill).toEqual({ csae: 0.7, sae: 0.3 });
    expect(componentWeight("ch_rb_pb")).toBe(0);
    expect(componentWeight("pff_wr_rbg")).toBe(0);
    expect([...FIELD_TIME_MODIFIERS].sort()).toEqual(["ch_rb_pb", "pff_wr_rbg", "te_saeb"]);
  });

  it("is wired into the board for RB and WR", () => {
    const tag = (prefix: string, m: Map<string, AESample | null>) => new Map([...m].map(([id, v]) => [`${prefix}${id}`, v]));
    const comp = buildAEComposite({
      qb: new Map(), rb: tag("rb", pool(SPREAD)), wr: tag("wr", pool(SPREAD)), wrCore: tag("wr", pool(SPREAD)), teRoute: new Map(), teBlock: new Map(),
      extra: {
        RB: [{ ...pb, samples: tag("rb", pb.samples) }],
        WR: [{ ...perPlayer("pff_wr_rbg", 0, (i) => SPREAD[(i + 4) % 10]), samples: tag("wr", perPlayer("pff_wr_rbg", 0, (i) => SPREAD[(i + 4) % 10]).samples) }],
      },
    });
    expect(comp.positions.RB.scores.get("rbp5")!.components.find((c) => c.key === "ch_rb_pb")!.contribution).toBeLessThan(0);
    expect(comp.positions.WR.scores.get("wrp0")!.components.find((c) => c.key === "pff_wr_rbg")!.contribution).toBeDefined();
  });
});

describe("spread hold (the RB yardstick is never read below RB_SPREAD_HOLD)", () => {
  // SPREAD at variance 4: Paule–Mandel reads τ² = 132/9 − 4, τ ≈ 3.27.
  const measured = Math.sqrt(SPREAD_VAR - 4);

  it("holds a measured spread up to the hold and scores against it", () => {
    const free = buildPositionComposite("RB", [metric(pool(SPREAD), 1, "srae", "SRAE")]);
    const held = buildPositionComposite("RB", [{ ...metric(pool(SPREAD), 1, "srae", "SRAE"), spreadHold: 6 }]);
    expect(free.metrics[0].tau).toBeCloseTo(measured, 6);
    expect(free.metrics[0].held).toBeUndefined();
    expect(held.metrics[0]).toMatchObject({ ready: true, held: true });
    expect(held.metrics[0].tau).toBeCloseTo(6, 9);
    expect(held.metrics[0].floored).toBeUndefined();
    // p9 is +6 with noise variance 4: trust 36 / 40, z = trust × 6 / 6.
    expect(held.scores.get("p9")!.score).toBeCloseTo(36 / 40, 6);
    // Everyone far from average is closer to it than at the measured spread.
    for (const id of ["p0", "p9"]) expect(Math.abs(held.scores.get(id)!.score)).toBeLessThan(Math.abs(free.scores.get(id)!.score));
  });

  it("steps aside once Paule–Mandel reads a wider spread", () => {
    const wide = pool(SPREAD.map((x) => x * 3));
    const pc = buildPositionComposite("RB", [{ ...metric(wide, 1, "srae", "SRAE"), spreadHold: 6 }]);
    expect(pc.metrics[0].held).toBeUndefined();
    expect(pc.metrics[0].tau).toBeCloseTo(Math.sqrt(9 * SPREAD_VAR - 4), 6);
  });

  it("does not switch on a pool with no spread beyond its noise", () => {
    const noisy = pool(SPREAD, 400);
    expect(estimateSpread([...noisy.values()] as AESample[]).tau2).toBe(0);
    const pc = buildPositionComposite("RB", [{ ...metric(noisy, 1, "srae", "SRAE"), spreadHold: 6 }]);
    expect(pc.ready).toBe(false);
    expect(pc.metrics[0].held).toBeUndefined();
  });

  it("is on for RB's SRAE in the board's composite, and for no other position", () => {
    const empty = new Map<string, AESample | null>();
    const c = buildAEComposite({ qb: pool(SPREAD), rb: pool(SPREAD), wr: empty, wrCore: empty, teRoute: empty, teBlock: empty });
    expect(RB_SPREAD_HOLD).toBe(6);
    expect(c.positions.RB.metrics[0]).toMatchObject({ key: "srae", held: true });
    expect(c.positions.RB.metrics[0].tau).toBeCloseTo(RB_SPREAD_HOLD, 9);
    expect(c.positions.QB.metrics[0].held).toBeUndefined();
    expect(c.positions.QB.metrics[0].tau).toBeCloseTo(measured, 6);
  });
});
