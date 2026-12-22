import { describe, it, expect } from "vitest";
import type { AESample, ProspectWithStats } from "../../../lib/types";
import type { CompositeInputs } from "../../../lib/scouting/prospectScores";
import { SAMPLE_FULL, sampleSizes, sampleText, sampleTier } from "../../../lib/scouting/sampleSize";

const prospect = (id: string, position: string) => ({ id, name: id, position }) as ProspectWithStats;
const smp = (n: number): AESample => ({ ae: 0, n, variance: 4 });
const samples = (entries: Record<string, number | null>) =>
  new Map(Object.entries(entries).map(([id, n]) => [id, n == null ? null : smp(n)]));
const inputs = (over: Partial<CompositeInputs> = {}): CompositeInputs => ({
  qb: new Map(), rb: new Map(), wr: new Map(), wrCore: new Map(), teRoute: new Map(), teBlock: new Map(), ...over,
});

describe("sampleTier", () => {
  it("splits at the user's lines: full, 50%, 25%", () => {
    expect(sampleTier(180, 180)).toBe("full");
    expect(sampleTier(240, 180)).toBe("full");
    expect(sampleTier(179, 180)).toBe("half");
    expect(sampleTier(90, 180)).toBe("half");
    expect(sampleTier(89, 180)).toBe("quarter");
    expect(sampleTier(45, 180)).toBe("quarter");
    expect(sampleTier(44, 180)).toBe("low");
    expect(sampleTier(0, 180)).toBe("low");
  });

  it("takes an odd full sample's half and quarter as they fall, 70 and 35 routes of 140", () => {
    expect(sampleTier(70, 140)).toBe("half");
    expect(sampleTier(69, 140)).toBe("quarter");
    expect(sampleTier(35, 140)).toBe("quarter");
    expect(sampleTier(34, 140)).toBe("low");
  });
});

describe("sampleSizes", () => {
  // RB 125 → 100 runs (the user, 2026-11-19: college backfields are split).
  // WR 160 → 155 routes (the user, 2026-12-22).
  it("uses the user's full samples: QB 180 throws, RB 100 runs, WR 155 routes, TE 140 routes", () => {
    expect(Object.fromEntries(Object.entries(SAMPLE_FULL).map(([pos, f]) => [pos, f.full])))
      .toEqual({ QB: 180, RB: 100, WR: 155, TE: 140 });
  });

  it("reads each position's headline plays against its full sample", () => {
    const m = sampleSizes(
      [prospect("q", "QB"), prospect("r", "RB"), prospect("w", "WR"), prospect("t", "TE")],
      inputs({
        qb: samples({ q: 180 }), rb: samples({ r: 70 }), wr: samples({ w: 62 }), teRoute: samples({ t: 20 }),
        // Not counted: WR core routes and TE blocks.
        wrCore: samples({ w: 500 }), teBlock: samples({ t: 500 }),
      }),
    );
    expect(m.get("q")).toMatchObject({ key: "aae", n: 180, share: 1, tier: "full" });
    expect(m.get("r")).toMatchObject({ key: "srae", n: 70, share: 0.7, tier: "half" });
    expect(m.get("w")).toMatchObject({ key: "sae", n: 62, share: 0.4, tier: "quarter" });
    expect(m.get("t")).toMatchObject({ key: "te_saer", n: 20, tier: "low" });
  });

  it("adds a WR / TE's count-only routes (Love of the Game) to his count, not under the score's floor", () => {
    // Willie Rodriguez, 2026-12-16: 137 rated routes and 4 Love of the Game is 141 routes, a full TE sample.
    const m = sampleSizes(
      [prospect("t", "TE"), prospect("w", "WR"), prospect("u", "TE")],
      inputs({ teRoute: samples({ t: 137, u: null }), wr: samples({ w: 154 }) }),
      new Map([["t", 4], ["w", 10], ["u", 3]]),
    );
    expect(m.get("t")).toMatchObject({ n: 141, share: 1, tier: "full" });
    expect(m.get("w")).toMatchObject({ n: 164, share: 1, tier: "full" });
    expect(m.get("u")).toMatchObject({ n: null, tier: "low" });
  });

  it("caps the share at full", () => {
    expect(sampleSizes([prospect("q", "QB")], inputs({ qb: samples({ q: 400 }) })).get("q")!.share).toBe(1);
  });

  it("counts a sample under its floor as nothing, and skips positions without a sample", () => {
    const m = sampleSizes([prospect("q", "QB"), prospect("k", "K")], inputs({ qb: samples({ q: null }) }));
    expect(m.get("q")).toMatchObject({ n: null, share: 0, tier: "low" });
    expect(m.has("k")).toBe(false);
  });
});

describe("sampleText", () => {
  it("gives the count against full, the count once full, or the floor", () => {
    const qb = SAMPLE_FULL.QB;
    expect(sampleText({ ...qb, n: 150 })).toBe("150 of 180 throws");
    expect(sampleText({ ...qb, n: 240 })).toBe("240 throws (full at 180)");
    expect(sampleText({ ...qb, n: null })).toBe("under the AAE sample floor (full at 180 throws)");
    expect(sampleText({ ...SAMPLE_FULL.RB, n: 60 })).toBe("60 of 100 runs");
  });
});
