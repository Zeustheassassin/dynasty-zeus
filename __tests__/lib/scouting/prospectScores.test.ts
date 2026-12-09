import { describe, it, expect } from "vitest";
import type { AEScoreLock, ProspectWithStats, RBPlay, ScoutingGame } from "../../../lib/types";
import {
  scoreViewsFrom, dynastyScores, gamesByTierFrom, defenseFacedFrom, scorePieces, computeAEScores, liveScoresFrom, type ScoreView,
} from "../../../lib/scouting/prospectScores";
import type { AEComposite } from "../../../lib/scouting/aeComposite";
import { computeRBAboveExpectedSamples } from "../../../lib/scouting/aboveExpected";
import { EMPTY_GRADING_DATA } from "../../../lib/scouting/aeComponents";
import { gameCovariates } from "../../../lib/scouting/gameContext";
import { NFL_RUN_MIX } from "../../../lib/scouting/runMix";
import { buildPositionComposite, TE_FIELD_TIME_PAIR, WR_FIELD_TIME_PAIR } from "../../../lib/scouting/aeComposite";
import { DEFAULT_DYNASTY_WEIGHTS } from "../../../lib/scouting/dynastyScore";
import type { GameContext } from "../../../lib/scouting/gameContext";
import type { OpponentTier } from "../../../lib/scouting/opponentTier";
import type { RoleFit } from "../../../lib/scouting/roleFit";

const prospect = (id: string, position: string, extra: Partial<ProspectWithStats> = {}) =>
  ({
    id, name: id, position, school: "State", draft_class_year: 2027,
    height: "", weight: null, birthday: null, draft_round: null, ae_score_lock: null,
    ...extra,
  }) as ProspectWithStats;

const live = (score: number): ScoreView => ({ score, components: [] });
const lock = (score: number): AEScoreLock => ({ score, components: [], locked_at: "2026-05-02T00:00:00.000Z" });
const game = (id: string, prospect_id: string) => ({ id, prospect_id }) as ScoutingGame;

describe("scoreViewsFrom", () => {
  const now = new Date("2026-10-06T12:00:00Z");
  const drafted = prospect("d", "WR", { draft_class_year: 2026, ae_score_lock: lock(1.1) });
  const upcoming = prospect("u", "WR", { ae_score_lock: lock(0.4) });
  const snapshotOnly = prospect("s", "QB", { draft_class_year: 2026, ae_score_lock: lock(-0.3) });
  const scores = new Map([["d", live(1.4)], ["u", live(0.9)]]);
  const all = [drafted, upcoming, snapshotOnly];

  it("shows live scores, quoting a drafted class's draft-day snapshot", () => {
    const m = scoreViewsFrom(all, scores, "live", now);
    expect(m.get("d")).toMatchObject({ score: 1.4, atDraft: { score: 1.1 } });
    expect(m.get("d")!.lockedAt).toBeUndefined();
    // Not drafted yet: a stray snapshot is ignored.
    expect(m.get("u")).toEqual(live(0.9));
  });

  it("swaps in the snapshot as of the draft, and falls back to it with no live score", () => {
    const m = scoreViewsFrom(all, scores, "draft", now);
    expect(m.get("d")).toMatchObject({ score: 1.1, lockedAt: "2026-05-02T00:00:00.000Z" });
    expect(m.get("u")).toEqual(live(0.9));
    expect(scoreViewsFrom(all, scores, "live", now).get("s")).toMatchObject({ score: -0.3 });
  });
});

describe("computeAEScores", () => {
  it("scores RBs at the NFL run mix, while the SRAE column keeps every run as charted", () => {
    const run = (game_id: string, run_type: string, success: boolean) =>
      ({ game_id, run_type, formation: "gun", success, loaded_box: false, unblocked_defender: false }) as unknown as RBPlay;
    const rbs = Array.from({ length: 12 }, (_, i) => prospect(`rb${i}`, "RB"));
    const games = rbs.map((p) => game(`g_${p.id}`, p.id));
    // Each back: 20 inside gap and 10 inside zone, success rates spread by back.
    const rbPlays = rbs.flatMap((p, i) => [
      ...Array.from({ length: 20 }, (_, k) => run(`g_${p.id}`, "inside_man_gap", k < 6 + i)),
      ...Array.from({ length: 10 }, (_, k) => run(`g_${p.id}`, "inside_zone", k < 9 - (i % 5))),
    ]);
    const s = computeAEScores(
      { prospects: rbs, games, rbPlays, qbPlays: [], tePlays: [], gameRouteCells: null, gradingData: EMPTY_GRADING_DATA },
      new Map(), gameCovariates(games, new Map(), new Map()),
    );
    const plain = computeRBAboveExpectedSamples(rbs, games, rbPlays);
    const mixed = computeRBAboveExpectedSamples(rbs, games, rbPlays, undefined, { runMix: NFL_RUN_MIX });
    for (const p of rbs) {
      expect(s.aeMaps.srae.get(p.id)).toBe(plain.get(p.id)!.ae);
      expect(s.compositeInputs.rb.get(p.id)!.ae).toBeCloseTo(mixed.get(p.id)!.ae, 9);
    }
    // And the mix really moves them, so the checks above aren't the same number twice.
    expect(Math.abs(mixed.get("rb0")!.ae - plain.get("rb0")!.ae)).toBeGreaterThan(1);
  });
});

const BEFORE_2027_DRAFT = new Date(Date.UTC(2026, 10, 15, 12));

describe("dynastyScores", () => {
  // Stage 4 of the 2026-11-27 positional value plan (the user's H-1 call).
  it("reads a prospect his class's last consensus upload left off as undrafted (NC), not one who joined since", () => {
    const at = "2026-11-27T20:22:00Z";
    const ps = [
      prospect("on", "WR", { consensus_rank: 40, consensus_class: 2027, consensus_at: at }),
      prospect("off", "WR", { consensus_rank: null, consensus_class: 2027, consensus_at: at }),
      prospect("old", "WR", { consensus_rank: null, consensus_class: 2027, consensus_at: "2026-11-05T00:00:00Z" }),
      prospect("new", "WR"),
      prospect("x28", "WR", { draft_class_year: 2028 }), // his class has no upload
    ];
    const views = new Map(ps.map((p) => [p.id, live(1)]));
    const m = dynastyScores(ps, views, new Map(), DEFAULT_DYNASTY_WEIGHTS);
    expect(m.get("on")!.projected).toEqual({ rank: 40, from: 30, to: 50 });
    expect(m.get("off")!.projectedUndrafted).toBe(true);
    // Tape +1 against the undrafted −2 at 2×: half the 3.0 gap comes off (the Gap slider's default).
    expect(m.get("off")!.plus).toBeCloseTo(1 - 2 - 0.5 * 3, 12);
    for (const id of ["old", "new", "x28"]) expect([id, m.get(id)!.plus]).toEqual([id, null]);
    // Scored alone, he needs the board's uploads passed in to tell "left off" from "checked by an older upload".
    const alone = dynastyScores([ps[2]], views, new Map(), DEFAULT_DYNASTY_WEIGHTS, { consensusAt: new Map([[2027, at]]) });
    expect(alone.get("old")!.plus).toBeNull();
  });

  it("scores only prospects with an AE Score at a scored position", () => {
    const ps = [prospect("a", "WR", { draft_round: 1 }), prospect("b", "RB"), prospect("k", "K")];
    const views = new Map([["a", live(1)], ["k", live(2)]]);
    const m = dynastyScores(ps, views, new Map(), DEFAULT_DYNASTY_WEIGHTS);
    expect([...m.keys()]).toEqual(["a"]);
    // No age known: Dynasty = the AE Score; Plus adds the 1st round at the default 2× weight, less half the 1.0 gap between the two.
    expect(m.get("a")!.dynasty).toBeCloseTo(1);
    expect(m.get("a")!.plus).toBeCloseTo(3 - 0.5);
  });

  it("reads an RB's 40 off his row (numeric can arrive as a string; no source = the combine's)", () => {
    const ps = [
      prospect("slow", "RB", { weight: 214, forty_time: "4.75" as unknown as number, forty_source: null }),
      prospect("pd", "RB", { weight: 214, forty_time: 4.62, forty_source: "pro_day", forty_weight: 210 }),
      prospect("none", "RB", { weight: 214 }),
    ];
    const views = new Map(ps.map((p) => [p.id, live(1)]));
    const m = dynastyScores(ps, views, new Map(), DEFAULT_DYNASTY_WEIGHTS, { now: BEFORE_2027_DRAFT });
    // Same AE Score and frame; only the 40 differs.
    const none = m.get("none")!.dynasty;
    expect(m.get("none")!.speed).toBeNull();
    expect(m.get("slow")!.speed!.label).toContain("4.75 at the combine");
    expect(m.get("slow")!.dynasty - none).toBeCloseTo(-0.7, 9); // Speed Score 84.1: all of it
    expect(m.get("pd")!.speed!.label).toContain("at his pro day (+0.05 hand-timed = 4.67) weighing 210");
    expect(m.get("pd")!.dynasty).toBeLessThan(none);
  });

  it("switches the speed floor off per class once that class is drafted (May 1 of its draft year)", () => {
    const slow = { weight: 214, forty_time: 4.75 };
    const ps = [
      prospect("slow26", "RB", { ...slow, draft_class_year: 2026 }),
      prospect("none26", "RB", { weight: 214, draft_class_year: 2026 }),
      prospect("slow27", "RB", { ...slow, draft_class_year: 2027 }),
      prospect("none27", "RB", { weight: 214, draft_class_year: 2027 }),
    ];
    const views = new Map(ps.map((p) => [p.id, live(1)]));
    const at = (now: Date) => dynastyScores(ps, views, new Map(), DEFAULT_DYNASTY_WEIGHTS, { now });
    const gap = (m: ReturnType<typeof at>, cls: number) => m.get(`slow${cls - 2000}`)!.dynasty - m.get(`none${cls - 2000}`)!.dynasty;
    // November 2026: the 2026 class is drafted (off), 2027 isn't (on).
    const nov = at(BEFORE_2027_DRAFT);
    expect(gap(nov, 2026)).toBeCloseTo(0, 12);
    expect(nov.get("slow26")!.speed!.value).toBe(0);
    expect(gap(nov, 2027)).toBeCloseTo(-0.7, 9);
    // April 30, 2027 still counts it; May 1 turns 2027's off too.
    expect(gap(at(new Date(Date.UTC(2027, 3, 30, 12))), 2027)).toBeCloseTo(-0.7, 9);
    expect(gap(at(new Date(Date.UTC(2027, 4, 1))), 2027)).toBeCloseTo(0, 12);
  });

  // 2026-11-19, the user on Dwight Phillips Jr. (5'10" 185, Inside tag): "I would
  // personally RED FLAG this prospect"; −0.5, "after the draft reduce it to −0.25".
  it("reads an RB's Inside tag off his role fit and his weigh-in off his row for the light-inside flag", () => {
    const inside = { key: "inside" as const, label: "Inside", why: "inside +20.1 pts on 22 runs vs outside −3.6 pts on 47 runs (SRAE)" };
    const fitWith = (tag: typeof inside | null) => ({ tags: tag ? [tag] : undefined }) as unknown as RoleFit;
    const ps = [
      prospect("light", "RB", { height: `5'10"`, weight: 185 }),
      prospect("weighed", "RB", { height: `5'10"`, weight: 185, forty_weight: 198 }),
      prospect("untagged", "RB", { height: `5'10"`, weight: 185 }),
      prospect("light26", "RB", { height: `5'10"`, weight: 185, draft_class_year: 2026 }),
    ];
    const views = new Map(ps.map((p) => [p.id, live(1)]));
    const roleFits = new Map<string, RoleFit | null>([
      ["light", fitWith(inside)], ["weighed", fitWith(inside)], ["untagged", fitWith(null)], ["light26", fitWith(inside)],
    ]);
    const m = dynastyScores(ps, views, new Map(), DEFAULT_DYNASTY_WEIGHTS, { roleFits, now: BEFORE_2027_DRAFT });
    const base = m.get("untagged")!.dynasty;
    expect(m.get("untagged")!.lightInside).toBeNull();
    expect(m.get("light")!.dynasty - base).toBeCloseTo(-0.5, 12);
    expect(m.get("light")!.lightInside!.label).toContain("2.64 lb per inch");
    // A 198 weigh-in clears it (2.83 lb per inch).
    expect(m.get("weighed")!.lightInside).toBeNull();
    expect(m.get("weighed")!.dynasty).toBeCloseTo(base, 12);
    // The 2026 class is drafted: halved, not off.
    expect(m.get("light26")!.lightInside!.value).toBeCloseTo(-0.25, 12);
    // Without role fits there's no tag, so no flag.
    expect(dynastyScores(ps, views, new Map(), DEFAULT_DYNASTY_WEIGHTS, { now: BEFORE_2027_DRAFT }).get("light")!.lightInside).toBeNull();
  });
});

describe("gamesByTierFrom / defenseFacedFrom", () => {
  const games = [game("g1", "a"), game("g2", "a"), game("g3", "a"), game("g4", "b")];

  it("counts each prospect's charted games by opponent tier, skipping untiered ones", () => {
    const tiers = new Map<string, OpponentTier>([["g1", "P4"], ["g2", "G5"], ["g3", "P4"]]);
    const m = gamesByTierFrom(games, tiers);
    expect(m.get("a")).toEqual({ P4: 2, G5: 1, FCS: 0 });
    expect(m.has("b")).toBe(false);
  });

  it("averages the opponents' defensive SP+ over the games that have it", () => {
    const ctx = (oppDefSp: number | null) => ({ oppDefSp }) as GameContext;
    const contexts = new Map([["g1", ctx(20)], ["g2", ctx(30)], ["g3", ctx(null)], ["g4", ctx(18)]]);
    const m = defenseFacedFrom(games, contexts);
    expect(m.get("a")).toEqual({ avg: 25, games: 2 });
    expect(m.get("b")).toEqual({ avg: 18, games: 1 });
  });
});

describe("scorePieces", () => {
  // Twelve prospects on a primary metric, a secondary one (WR SAE-like, where a
  // missing sample counts 0 at full weight) and a per-player component.
  const ids = Array.from({ length: 12 }, (_, i) => `p${i}`);
  const sample = (ae: number, n = 120, variance = 4) => ({ ae, n, variance });
  const primary = { key: "csae", label: "cSAE", weight: 0.7, samples: new Map(ids.map((id, i) => [id, sample(i * 1.5 - 8)])) };
  const secondary = { key: "sae", label: "SAE", weight: 0.3, samples: new Map(ids.map((id, i) => [id, i === 0 ? null : sample(i - 5)])) };
  const extra = {
    key: "yprr", label: "YPRR", weight: 0.5, perPlayer: true as const, minVariance: 1e-6,
    samples: new Map(ids.slice(0, 11).map((id, i) => [id, sample(i * 0.2, 80, 0.01)])),
    describe: (_id: string, s: { ae: number }) => `${s.ae.toFixed(2)} yds`,
  };

  it("adds up to the AE Score, alignment and baseline included", () => {
    const pc = buildPositionComposite("WR", [primary, secondary, extra], -0.2);
    for (const id of ["p0", "p5", "p11"]) {
      const sc = pc.scores.get(id)!;
      const view: ScoreView = {
        score: sc.score - 0.18,
        components: sc.components.map((c) => ({ ...c, tau: 1 })),
        alignment: { label: "85% of snaps on the right side", value: -0.18 },
        baseline: sc.baseline,
      };
      const pieces = scorePieces(view, pc);
      expect(pieces.reduce((s, x) => s + x.add, 0)).toBeCloseTo(view.score, 10);
      expect(pieces.map((x) => x.key)).toContain("baseline");
      expect(pieces.at(-2)).toMatchObject({ key: "alignment", add: -0.18 });
      // p11 has no YPRR sample: no per-player piece, and his score is still the sum.
      expect(pieces.some((x) => x.key === "yprr")).toBe(id !== "p11");
    }
  });

  it("adds a QB's middle-of-the-field adjustment to his live score, only a QB's, and the pieces still sum", () => {
    const pc = buildPositionComposite("QB", [{ ...primary, key: "aae", label: "AAE", weight: 1 }]);
    const composite = { positions: { QB: pc, WR: pc }, scores: pc.scores } as unknown as AEComposite;
    const usage = (share: number) => ({ share, rawShare: share, middle: 30, attempts: 300, seasons: [2025] });
    const middle = new Map([["p0", usage(12)], ["p1", usage(22)], ["p2", usage(31)], ["p3", usage(12)]]);
    const m = liveScoresFrom([...ids.slice(0, 3).map((id) => prospect(id, "QB")), prospect("p3", "WR")], composite, middle);
    expect(m.get("p0")!.middle!.value).toBeCloseTo(-0.3, 12);
    expect(m.get("p0")!.score).toBeCloseTo(pc.scores.get("p0")!.score - 0.3, 12);
    expect(m.get("p1")!.middle).toBeUndefined();
    expect(m.get("p1")!.score).toBe(pc.scores.get("p1")!.score);
    expect(m.get("p2")!.score).toBeCloseTo(pc.scores.get("p2")!.score + 0.3, 12);
    expect(m.get("p3")!.middle).toBeUndefined();
    const pieces = scorePieces(m.get("p0")!, pc);
    expect(pieces.reduce((s, x) => s + x.add, 0)).toBeCloseTo(m.get("p0")!.score, 10);
    expect(pieces.at(-2)).toMatchObject({ key: "middle", add: -0.3 });
    // Without the PFF rows nothing changes.
    expect(liveScoresFrom([prospect("p0", "QB")], composite).get("p0")!.score).toBe(pc.scores.get("p0")!.score);
  });

  it("adds a QB's trait grades to his live score, only a QB's, 0 and said so with none graded", () => {
    const pc = buildPositionComposite("QB", [{ ...primary, key: "aae", label: "AAE", weight: 1 }]);
    const composite = { positions: { QB: pc, WR: pc }, scores: pc.scores } as unknown as AEComposite;
    const simmons = { toughness: 6, arm_elasticity: 6, creation_capacity: 5, pocket_management: 3, arm_strength: 6, decision_making: 5, processing: 5 };
    const m = liveScoresFrom([
      prospect("p0", "QB", { qb_traits: simmons }),
      prospect("p1", "QB", { qb_traits: { arm_strength: 2 } }),
      prospect("p2", "QB"),
      prospect("p3", "WR", { qb_traits: simmons }),
    ], composite);
    expect(m.get("p0")!.traits).toEqual({ label: "all 7 graded", value: 0.39, graded: 7 });
    expect(m.get("p0")!.score).toBeCloseTo(pc.scores.get("p0")!.score + 0.39, 12);
    expect(m.get("p1")!.score).toBeCloseTo(pc.scores.get("p1")!.score - 0.4, 12);
    expect(m.get("p2")!.traits).toEqual({ label: "none graded yet", value: 0, graded: 0 });
    expect(m.get("p2")!.score).toBe(pc.scores.get("p2")!.score);
    expect(m.get("p3")!.traits).toBeUndefined();
    const pieces = scorePieces(m.get("p0")!, pc);
    expect(pieces.reduce((s, x) => s + x.add, 0)).toBeCloseTo(m.get("p0")!.score, 10);
    expect(pieces.at(-1)).toMatchObject({ key: "traits", value: "all 7 graded", add: 0.39 });
  });

  it("describes each piece: AE sample, per-player weight after trust", () => {
    const pc = buildPositionComposite("WR", [primary, secondary, extra]);
    const sc = pc.scores.get("p5")!;
    const pieces = scorePieces({ score: sc.score, components: sc.components.map((c) => ({ ...c, tau: 1 })) }, pc);
    expect(pieces[0]).toMatchObject({ key: "csae", value: "-0.5 on 120 core routes", weight: "0.7" });
    const y = pieces.find((x) => x.key === "yprr")!;
    expect(y.value).toBe("1.00 yds");
    expect(y.weight).toMatch(/^0\.5 × \d+% = 0\.\d\d$/);
  });

  it("adds an additive piece (fumbles) outright, and the pieces still sum to the score", () => {
    const fum = {
      key: "fum", label: "Fum%", weight: 0.2, perPlayer: true as const, additive: true as const, minVariance: 1e-6,
      samples: new Map(ids.map((id, i) => [id, sample(-(i % 4) * 0.5, 70, 0.05)])),
    };
    const pc = buildPositionComposite("RB", [primary, secondary, extra, fum], -0.2);
    for (const id of ["p0", "p3", "p6"]) {
      const sc = pc.scores.get(id)!;
      const pieces = scorePieces({ score: sc.score, components: sc.components.map((c) => ({ ...c, tau: 1 })), baseline: sc.baseline }, pc);
      expect(pieces.reduce((s, x) => s + x.add, 0)).toBeCloseTo(sc.score, 10);
      const f = pieces.find((x) => x.key === "fum")!;
      const c = sc.components.find((x) => x.key === "fum")!;
      expect(f).toMatchObject({ weight: "0.2, added on top" });
      expect(f.add).toBeCloseTo(0.2 * c.z, 12);
    }
  });

  it("adds TE blocking as its field-time effect, and the pieces still sum to the score", () => {
    const route = { key: "te_saer", label: "TE-SAER", weight: 1, samples: primary.samples };
    const block = { key: "te_saeb", label: "TE-SAEB", weight: 0, samples: new Map(ids.map((id, i) => [id, sample(5 - i)])) };
    const pc = buildPositionComposite("TE", [route, block, extra], 0, TE_FIELD_TIME_PAIR);
    for (const id of ["p0", "p5", "p11"]) {
      const sc = pc.scores.get(id)!;
      const pieces = scorePieces({ score: sc.score, components: sc.components.map((c) => ({ ...c, tau: 1 })) }, pc);
      expect(pieces.reduce((s, x) => s + x.add, 0)).toBeCloseTo(sc.score, 10);
      const b = pieces.find((x) => x.key === "te_saeb")!;
      expect(b.weight).toMatch(/^field time: \d+% of snaps × \d\.\d\d per snap$/);
    }
  });

  it("adds RB / WR blocking's field-time effect outright, and the pieces still sum to the score", () => {
    const rbg = {
      key: "pff_wr_rbg", label: "PFF Run-block grade", weight: 0, perPlayer: true as const, minVariance: 1e-6,
      samples: new Map(ids.map((id, i) => [id, i === 2 ? null : sample(60 + (i % 5) * 3 - 6, 150, 9)])),
      describe: (_id: string, x: { ae: number }) => `${x.ae.toFixed(1)} on 150 run-block snaps`,
    };
    const pc = buildPositionComposite("WR", [primary, secondary, extra, rbg], 0, WR_FIELD_TIME_PAIR);
    for (const id of ["p0", "p5", "p11"]) {
      const sc = pc.scores.get(id)!;
      const pieces = scorePieces({ score: sc.score, components: sc.components.map((c) => ({ ...c, tau: 1 })) }, pc);
      expect(pieces.reduce((t, x) => t + x.add, 0)).toBeCloseTo(sc.score, 10);
      const b = pieces.find((x) => x.key === "pff_wr_rbg")!;
      const c = sc.components.find((x) => x.key === "pff_wr_rbg")!;
      expect(b.weight).toMatch(/^field time: \d+% of run-down snaps × \d\.\d\d per snap, added on top$/);
      expect(b.value).toBe(`${c.ae.toFixed(1)} on 150 run-block snaps`);
      expect(b.add).toBe(c.contribution);
    }
    // Weight 0 and out of the average: the other pieces' divisor is unchanged.
    const plain = buildPositionComposite("WR", [primary, secondary, extra]);
    expect(pc.scores.get("p5")!.score - plain.scores.get("p5")!.score).toBeCloseTo(pc.scores.get("p5")!.components.find((c) => c.key === "pff_wr_rbg")!.contribution!, 12);
  });
});
