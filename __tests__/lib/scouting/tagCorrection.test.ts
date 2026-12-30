import { describe, it, expect } from "vitest";
import {
  makeDesign, fitDifficultyModel, fitFromPlays, expectedFor, logitFromModel,
  aboveExpectedSampleForPlays, type FittedDifficulty,
} from "@/lib/scouting/difficultyModel";
import {
  fitTagCorrection, correctionFor, enabledSpecs, tagBucket, tagReadiness, heldOutTagTest,
  eraResiduals, eraDrift, withGarbageWeight, DIFFICULTY_TAGS, ENABLED_TAG_CORRECTIONS,
  TEST_MIN_ON_PLAYS, TEST_MIN_PROSPECTS, ERA_CHECK_MIN_TAGGED,
  ENABLED_SUB_ROUTES, SUB_ROUTE_TEST_MIN_REPS, subRouteSpecs, subRouteOf, subRouteLabel, subRouteReadiness, heldOutSubRouteTests,
  OWN_LEVEL_FAMILIES, NEVER_WON_SUB_ROUTES,
  CHANCE_P_MAX, chanceContext, clearsFolds, tagChanceRun, subRouteChanceRun, type ChanceRun,
  FILLED_SITUATION_CORRECTIONS, CORRECTION_KEYS, joinCorrections, situationFilled,
} from "@/lib/scouting/tagCorrection";

// A tiny play: a situation bucket, the outcome, an optional tag set and owner.
interface P { game_id: string; pid: string; box: "a" | "b"; y: number; red_zone?: boolean | null; third_fourth_down?: boolean | null; short_yardage?: boolean | null; garbage_time?: boolean | null; double_coverage?: boolean | null }
const DESIGN = makeDesign<P>([[["a", "b"], (p) => p.box]]);
const outcome = (p: P) => p.y;
const isTagged = (p: P) => p.red_zone != null;

// Deterministic pseudo-random numbers.
function rng(seed: number) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

// League: box a succeeds 60%, b 40%. Tagged plays: red zone takes 30 pts off.
function league(opts: { taggedProspects?: number; untaggedProspects?: number; rzEffect?: number; seed?: number; perProspect?: number } = {}): P[] {
  const { taggedProspects = 8, untaggedProspects = 8, rzEffect = -0.3, seed = 7, perProspect = 80 } = opts;
  const r = rng(seed);
  const out: P[] = [];
  for (let k = 0; k < untaggedProspects + taggedProspects; k++) {
    const tagged = k >= untaggedProspects;
    for (let i = 0; i < perProspect; i++) {
      const box = i % 2 ? "a" : "b";
      const rz = tagged && i % 3 === 0;
      const p = (box === "a" ? 0.6 : 0.4) + (rz ? rzEffect : 0);
      out.push({
        game_id: `g${k}-${i % 4}`, pid: `p${k}`, box, y: r() < p ? 1 : 0,
        ...(tagged ? { red_zone: rz, third_fourth_down: false, short_yardage: false, garbage_time: false, double_coverage: rz } : {}),
      });
    }
  }
  return out;
}
const fitted = (plays: readonly P[]) => fitFromPlays([...plays], DESIGN, outcome, 3);
const withModel = (f: FittedDifficulty<P>) => ({ ...f, model: f.model! });
const rzSpecs = DIFFICULTY_TAGS.te_saer.filter((s) => s.column === "red_zone");

describe("fitDifficultyModel with an offset", () => {
  it("learns nothing when the offset already is the truth", () => {
    const cols = DESIGN.cols({ box: "a" } as P);
    const rows = Array.from({ length: 200 }, (_, i) => ({ cols, y: i % 5 === 0 ? 1 : 0, offset: Math.log(0.2 / 0.8) }));
    const b = fitDifficultyModel(rows, DESIGN.size, 3)!;
    expect(Math.abs(b[0])).toBeLessThan(1e-4);
  });

  it("leaves a plain fit exactly as before (no offsets)", () => {
    const plays = league();
    const a = fitDifficultyModel(plays.map((p) => ({ cols: DESIGN.cols(p), y: p.y })), DESIGN.size, 3)!;
    const b = fitDifficultyModel(plays.map((p) => ({ cols: DESIGN.cols(p), y: p.y, offset: 0 })), DESIGN.size, 3)!;
    expect([...a]).toEqual([...b]);
  });
});

describe("the tag correction", () => {
  const plays = league();
  const base = withModel(fitted(plays));
  const corr = fitTagCorrection(base, { rows: plays, outcome, tagged: isTagged }, rzSpecs)!;

  it("learns a hard tag as a negative effect", () => {
    expect(corr.model[1]).toBeLessThan(-0.5);
  });

  it("keeps the tagged plays' expected total where today's model puts it (anchored level)", () => {
    const tagged = plays.filter(isTagged);
    const before = tagged.reduce((s, p) => s + expectedFor(base, p), 0);
    const after = tagged.reduce((s, p) => s + expectedFor({ ...base, correction: corr }, p), 0);
    expect(after).toBeCloseTo(before, 6);
  });

  it("never touches an untagged play, and makes a tagged red-zone rep easier to fail", () => {
    const withCorr = { ...base, correction: corr };
    const old: P = { game_id: "x", pid: "x", box: "a", y: 0 };
    expect(expectedFor(withCorr, old)).toBe(expectedFor(base, old));
    const rz: P = { ...old, red_zone: true, third_fourth_down: false, short_yardage: false, garbage_time: false };
    expect(expectedFor(withCorr, rz)).toBeLessThan(expectedFor(base, rz) - 0.1);
  });

  it("leaves an untagged prospect's AE sample bit-for-bit as it was", () => {
    const withCorr = { ...base, correction: corr };
    const mine = plays.filter((p) => p.pid === "p0");
    expect(aboveExpectedSampleForPlays(mine, withCorr, outcome)).toEqual(aboveExpectedSampleForPlays(mine, base, outcome));
    // A tagged prospect whose reps were all in the red zone: judged against
    // red-zone difficulty, he's well above where today's model put him.
    const rzOnly = plays.filter((p) => p.pid === "p12" && p.red_zone);
    expect(aboveExpectedSampleForPlays(rzOnly, withCorr, outcome)!.ae).toBeGreaterThan(aboveExpectedSampleForPlays(rzOnly, base, outcome)!.ae + 10);
  });

  it("is off unless a tag is switched on", () => {
    // What's on: the tags that cleared the bar (2026-10-21; WR red zone 2026-12-03), plus every TE block tag and
    // Double coverage by the user's call.
    expect(ENABLED_TAG_CORRECTIONS).toEqual({
      qb_aae: ["play_action"],
      rb_srae: ["hit_behind_line", "short_yardage", "third_fourth_down"],
      wr_sae: ["double_coverage", "red_zone"],
      te_saer: ["double_coverage"],
      te_saeb: ["blocked_defender", "red_zone", "third_fourth_down", "short_yardage"],
    });
    // These tiny plays carry no hit behind the line, so for RB they read as filled carries (below): both lists empty.
    expect(correctionFor("rb_srae", base, { rows: plays, outcome, tagged: isTagged }, { enabled: [], filled: [] })).toBeNull();
    expect(correctionFor("te_saer", base, { rows: plays, outcome, tagged: isTagged }, { enabled: ["red_zone"] })).not.toBeNull();
    expect(enabledSpecs("te_saeb", ["blocked_defender"]).map((s) => s.column)).toEqual(["blocked_defender"]);
    expect(enabledSpecs("te_saeb").map((s) => s.column)).toEqual(["blocked_defender", "red_zone", "third_fourth_down", "short_yardage"]);
  });

  it("splits a TE block on 3rd/4th down by pass or run block", () => {
    const spec = DIFFICULTY_TAGS.te_saeb.find((s) => s.column === "third_fourth_down")!;
    expect(spec.buckets).toEqual(["pass_block", "run_block"]);
    expect(tagBucket(spec, { third_fourth_down: true, play_type: "pass_block" })).toBe("pass_block");
    expect(tagBucket(spec, { third_fourth_down: true, play_type: "run_block" })).toBe("run_block");
    // 1st/2nd down is the reference, and an untagged block has no bucket.
    expect(tagBucket(spec, { third_fourth_down: false, play_type: "pass_block" })).toBeNull();
    expect(tagBucket(spec, { third_fourth_down: null, play_type: "run_block" })).toBeNull();
    // Every other model keeps the plain on / off 3rd/4th-down tag.
    expect(DIFFICULTY_TAGS.rb_srae.find((s) => s.column === "third_fourth_down")!.buckets).toEqual(["on"]);
  });

  it("anchors on the base model's full logit, a design offset included", () => {
    // No columns: each box's rate rides in on the offset alone.
    const off = makeDesign<P>([], (p) => (p.box === "a" ? Math.log(0.6 / 0.4) : Math.log(0.4 / 0.6)));
    const b = withModel(fitFromPlays([...plays], off, outcome, 3));
    const logit = (p: number) => Math.log(p / (1 - p));
    // The offset is in every expected: the two boxes sit exactly its gap apart.
    expect(logit(expectedFor(b, { box: "a" } as P)) - logit(expectedFor(b, { box: "b" } as P))).toBeCloseTo(2 * Math.log(1.5), 9);
    const c = correctionFor("te_saer", b, { rows: plays, outcome, tagged: isTagged }, { enabled: ["red_zone"] })!;
    const tagged = plays.filter(isTagged);
    const sum = (f: FittedDifficulty<P> & { model: Float64Array }) => tagged.reduce((s, p) => s + expectedFor(f, p), 0);
    expect(sum({ ...b, correction: c })).toBeCloseTo(sum(b), 6);
  });

  it("re-centers the tagged era on the older plays when asked", () => {
    // Tagged plays charted 10 pts better than the model expects, tags aside.
    const drifted = plays.map((p) => (isTagged(p) && !p.red_zone && p.y === 0 && p.game_id.endsWith("-0") ? { ...p, y: 1 } : p));
    const b = withModel(fitted(drifted));
    const c = correctionFor("te_saer", b, { rows: drifted, outcome, tagged: isTagged }, { enabled: [], recenter: true })!;
    const mean = (xs: P[], f: FittedDifficulty<P> & { model: Float64Array }) => xs.reduce((s, p) => s + p.y - expectedFor(f, p), 0) / xs.length;
    const older = mean(drifted.filter((p) => !isTagged(p)), b);
    expect(mean(drifted.filter(isTagged), { ...b, correction: c })).toBeCloseTo(older, 6);
  });
});

describe("readiness and the held-out test", () => {
  it("says what's missing before a tag can be tested", () => {
    const thin = league({ taggedProspects: 2, perProspect: 20 });
    const r = tagReadiness("te_saer", { rows: thin, outcome, tagged: isTagged }, (p) => p.pid).find((x) => x.column === "red_zone")!;
    expect(r.testable).toBe(false);
    expect(r.short).toContain(`2/${TEST_MIN_PROSPECTS} prospects`);
    expect(r.short).toContain(`/${TEST_MIN_ON_PLAYS}`);
    expect(heldOutTagTest("te_saer", { rows: thin, outcome, tagged: isTagged }, (p) => p.pid, fitted)).toEqual([]);
  });

  it("passes a tag that really changes difficulty, and only reports testable tags", () => {
    const plays = league({ taggedProspects: 10, perProspect: 120 });
    const res = heldOutTagTest("te_saer", { rows: plays, outcome, tagged: isTagged }, (p) => p.pid, fitted);
    const rz = res.find((t) => t.column === "red_zone")!;
    expect(rz.improves).toBe(true);
    expect(rz.withLoss).toBeLessThan(rz.baseLoss);
    expect(rz.effects.on).toBeLessThan(0);
    // 3rd/4th down is never on in this league: not testable, so not reported.
    expect(res.find((t) => t.column === "third_fourth_down")).toBeUndefined();
  });

  it("doesn't pass a tag that does nothing", () => {
    const plays = league({ taggedProspects: 10, perProspect: 120, rzEffect: 0, seed: 11 });
    const rz = heldOutTagTest("te_saer", { rows: plays, outcome, tagged: isTagged }, (p) => p.pid, fitted).find((t) => t.column === "red_zone")!;
    expect(rz.withLoss).toBeGreaterThanOrEqual(rz.baseLoss - 5e-4);
  });
});

describe("a tag is tested on top of what's already on (2026-12-03)", () => {
  // In this league every tagged red-zone route is also doubled, so the two tags
  // carry one signal. (TE routes: the model that still asks every situation tag
  // but garbage time since 2026-12-16; RB red zone is no longer charted.)
  const plays = league({ taggedProspects: 10, perProspect: 120 });
  const inp = { rows: plays, outcome, tagged: isTagged };
  const rz = (enabled: readonly string[]) =>
    heldOutTagTest("te_saer", inp, (p) => p.pid, fitted, enabled).find((t) => t.column === "red_zone")!;

  it("alone it passes; with the tag that already holds its signal on, it adds next to nothing", () => {
    const alone = rz([]);
    expect(alone.improves).toBe(true);
    const onTop = rz(["double_coverage"]);
    expect(Math.abs(onTop.baseLoss - onTop.withLoss)).toBeLessThan((alone.baseLoss - alone.withLoss) / 10);
    // Its base is the model with the other tag on, already better than today's alone.
    expect(onTop.baseLoss).toBeLessThan(alone.baseLoss);
  });

  it("a tag that's on is tested against the others without it", () => {
    const hbl = heldOutTagTest("te_saer", inp, (p) => p.pid, fitted, ["double_coverage"]).find((t) => t.column === "double_coverage")!;
    expect(hbl.baseLoss).toBeCloseTo(rz([]).baseLoss, 12);
    expect(hbl.improves).toBe(true);
  });
});

describe("the chance check", () => {
  const finish = (run: ChanceRun) => { let steps = 0; while (!run.step()) steps++; return { ...run.result(), steps }; };
  const ctxOf = (plays: P[]) => chanceContext({ rows: plays, outcome, tagged: isTagged }, (p) => p.pid, fitted);

  it("passes a tag that really changes difficulty: no shuffle of it does as well", () => {
    const res = finish(tagChanceRun(ctxOf(league({ taggedProspects: 10, perProspect: 120 })), "te_saer", "red_zone", { enabled: [], shuffles: 40 })!);
    expect(res).toMatchObject({ shuffles: 40, atLeast: 0, stoppedEarly: false, passes: true });
    expect(res.p).toBeCloseTo(1 / 41, 12);
    expect(res.p).toBeLessThanOrEqual(CHANCE_P_MAX);
  });

  it("fails a tag that does nothing, and stops as soon as p can't come in under the line", () => {
    // Seeds where the do-nothing tag still lowers the held-out loss in most folds: what the old test called a pass.
    const lucky = [11, 12, 13, 14, 15, 16, 17, 18, 19, 20].map((seed) => {
      const plays = league({ taggedProspects: 10, perProspect: 120, rzEffect: 0, seed });
      const t = heldOutTagTest("te_saer", { rows: plays, outcome, tagged: isTagged }, (p) => p.pid, fitted, []).find((x) => x.column === "red_zone")!;
      return { plays, t };
    }).filter((x) => clearsFolds(x.t));
    expect(lucky.length).toBeGreaterThan(0);
    for (const { plays } of lucky) {
      const res = finish(tagChanceRun(ctxOf(plays), "te_saer", "red_zone", { enabled: [] })!);
      expect(res.passes).toBe(false);
      expect(res.stoppedEarly).toBe(true);
      expect(res.shuffles).toBeLessThan(200);
      expect(res.p).toBeGreaterThan(CHANCE_P_MAX);
    }
  });

  it("with no held-out gain there's nothing to shuffle: it's over on the first step", () => {
    // Red zone on top of the tag that already holds its signal.
    const plays = league({ taggedProspects: 10, perProspect: 120, rzEffect: 0, seed: 11 });
    const t = heldOutTagTest("te_saer", { rows: plays, outcome, tagged: isTagged }, (p) => p.pid, fitted, []).find((x) => x.column === "red_zone")!;
    if (clearsFolds(t)) return; // covered above
    const res = finish(tagChanceRun(ctxOf(plays), "te_saer", "red_zone", { enabled: [] })!);
    expect(res).toMatchObject({ shuffles: 0, steps: 0, passes: false, stoppedEarly: true });
  });

  it("is seeded: the same data gives the same answer", () => {
    const plays = league({ taggedProspects: 10, perProspect: 120, rzEffect: -0.05, seed: 5 });
    const once = finish(tagChanceRun(ctxOf(plays), "te_saer", "red_zone", { enabled: [], shuffles: 30 })!);
    const again = finish(tagChanceRun(ctxOf(plays), "te_saer", "red_zone", { enabled: [], shuffles: 30 })!);
    expect(again).toEqual(once);
  });

  it("reads the same from rows that stand for several plays, split into one row per play", () => {
    // The league as cells of (prospect, box, red zone): n plays, k successes.
    interface Cell extends P { n: number; k: number }
    const plays = league({ taggedProspects: 10, perProspect: 120 });
    const cells = new Map<string, Cell>();
    for (const p of plays) {
      const key = `${p.pid}|${p.box}|${p.red_zone}`;
      const c = cells.get(key) ?? { ...p, n: 0, k: 0 };
      c.n++; c.k += p.y;
      cells.set(key, c);
    }
    const rows = [...cells.values()];
    const cellOutcome = (c: Cell) => c.k / c.n;
    const cellFit = (train: readonly Cell[]) => fitFromPlays(train.flatMap((c) => Array.from({ length: c.n }, (_, i) => ({ ...c, y: i < c.k ? 1 : 0 }))), DESIGN as never, (c: Cell) => c.y, 3) as FittedDifficulty<Cell>;
    const ctx = chanceContext<Cell>(
      { rows, outcome: cellOutcome, tagged: isTagged, countOf: (c) => c.n }, (c) => c.pid, cellFit,
      (c) => Array.from({ length: c.n }, (_, i) => ({ ...c, n: 1, k: i < c.k ? 1 : 0 })),
    );
    expect(ctx.get().units.length).toBe(plays.filter(isTagged).length);
    const res = finish(tagChanceRun(ctx, "te_saer", "red_zone", { enabled: [], shuffles: 40 })!);
    expect(res).toMatchObject({ passes: true, atLeast: 0 });
  });

  it("an unknown tag has no run", () => {
    expect(tagChanceRun(ctxOf(league()), "te_saer", "no_such_tag")).toBeNull();
  });
});

// ── Sub-routes ───────────────────────────────────────────────────────────
// Routes in two families. Unsplit routes (charted before sub-routes) carry no
// variant and aren't tagged; split ones are tagged. Nines: Love of the Game
// is a clear-out, never won (the user's rule), a real nine 60%; curls 80%.
interface R { game_id: string; pid: string; route_type: "nine" | "curl"; route_variant?: string | null; y: number; red_zone?: boolean | null }
const RDESIGN = makeDesign<R>([[["nine", "curl"], (r) => r.route_type]]);
const rOutcome = (r: R) => r.y;
const rTagged = (r: R) => r.red_zone != null;
function routes({ prospects = 12, perProspect = 60, lotgRate = 0, seed = 3 } = {}): R[] {
  const r = rng(seed);
  const out: R[] = [];
  for (let k = 0; k < prospects; k++) {
    const split = k >= prospects / 2;
    for (let i = 0; i < perProspect; i++) {
      const route_type = i % 3 === 0 ? "curl" : "nine";
      const lotg = route_type === "nine" && i % 5 === 1;
      const p = route_type === "curl" ? 0.8 : lotg ? lotgRate : 0.6;
      out.push({
        game_id: `g${k}`, pid: `p${k}`, route_type, y: r() < p ? 1 : 0,
        ...(split ? { red_zone: i % 7 === 0, route_variant: route_type === "nine" ? (lotg ? "love_of_the_game" : "nine") : "short" } : {}),
      });
    }
  }
  return out;
}
const rFitted = (rows: readonly R[]) => fitFromPlays([...rows], RDESIGN, rOutcome, 3);
const LOTG = "nine:love_of_the_game" as const;

describe("sub-routes", () => {
  it("are switched on by the user: TE's flat split (2026-11-10), ten more for WR (2026-11-18); Love of the Game out and TE Curl Short + Intermediate in (2026-12-16)", () => {
    // Love of the Game was the first one on (2026-11-10); since 2026-12-16 it counts toward the route count only and
    // never reaches the grading (routeVariants.ts COUNT_ONLY_SUB_ROUTES).
    expect(ENABLED_SUB_ROUTES).toEqual({
      qb_aae: [], rb_srae: [], te_saeb: [],
      wr_sae: [
        "nine:nine", "nine:back_shoulder_fade", "nine:seam", "curl:short", "curl:intermediate",
        "slant:true_slant", "slant:drag", "flat:quick_out", "flat:true_flat", "other:zig",
      ],
      te_saer: ["flat:true_flat", "flat:quick_out", "curl:short", "curl:intermediate"],
    });
    // TE Curl Short (Smoke) and Intermediate, the user's call 2026-12-16: a bucket each, Deep pooled as rest.
    const teCurl = enabledSpecs("te_saer").find((s) => s.column === "sub_route:curl")!;
    expect(teCurl.buckets).toEqual(["short", "intermediate", "rest"]);
    expect(teCurl.bucketOf!({ route_type: "curl", route_variant: "intermediate" })).toBe("intermediate");
    expect(teCurl.bucketOf!({ route_type: "curl", route_variant: "deep" })).toBe("rest");
    expect(teCurl.bucketOf!({ route_type: "curl", route_variant: null })).toBeNull();
    // One spec per family, in the order the families first appear.
    expect(enabledSpecs("wr_sae").map((s) => s.column)).toEqual(["double_coverage", "red_zone", "sub_route:nine", "sub_route:curl", "sub_route:slant", "sub_route:flat", "sub_route:other"]);
    const nine = enabledSpecs("wr_sae").find((s) => s.column === "sub_route:nine")!;
    expect(nine.buckets).toEqual(["nine", "back_shoulder_fade", "seam", "rest"]);
    expect(enabledSpecs("wr_sae", undefined, []).map((s) => s.column)).toEqual(["double_coverage", "red_zone"]);
    expect(subRouteLabel(LOTG)).toBe("Nine: Love of the game");
    expect(subRouteOf({ route_type: "nine", route_variant: "seam" })).toBe("nine:seam");
    expect(subRouteOf({ route_type: "nine", route_variant: null })).toBeNull();
  });

  it("give each family one spec: its switched-on sub-routes, and the rest of its split routes pooled", () => {
    const specs = subRouteSpecs([LOTG, "curl:short", "nine:seam"]);
    expect(specs.map((s) => [s.column, s.family, s.buckets])).toEqual([
      ["sub_route:nine", "nine", ["love_of_the_game", "seam", "rest"]],
      ["sub_route:curl", "curl", ["short", "rest"]],
    ]);
    const nine = specs[0];
    expect(tagBucket(nine, { route_type: "nine", route_variant: "love_of_the_game" })).toBe("love_of_the_game");
    expect(tagBucket(nine, { route_type: "nine", route_variant: "sluggo" })).toBe("rest");
    // Unsplit, or another family: no bucket, so not touched.
    expect(tagBucket(nine, { route_type: "nine", route_variant: null })).toBeNull();
    expect(tagBucket(nine, { route_type: "curl", route_variant: "love_of_the_game" })).toBeNull();
  });

  const rows = routes();
  const base = { ...rFitted(rows), model: rFitted(rows).model! };
  const specs = [...DIFFICULTY_TAGS.te_saer.filter((s) => s.column === "red_zone"), ...subRouteSpecs([LOTG])];
  const corr = fitTagCorrection(base, { rows, outcome: rOutcome, tagged: rTagged }, specs)!;
  const on = { ...base, correction: corr };
  const sum = (xs: R[], f: FittedDifficulty<R> & { model: Float64Array }) => xs.reduce((s, x) => s + expectedFor(f, x), 0);
  const tagged = rows.filter(rTagged);
  const splitNines = tagged.filter((x) => x.route_type === "nine");

  it("judge Love of the Game against its own rate and raise the family's other split nines to match", () => {
    const lotg = splitNines.find((x) => x.route_variant === "love_of_the_game" && !x.red_zone)!;
    const nine = splitNines.find((x) => x.route_variant === "nine" && !x.red_zone)!;
    expect(expectedFor(on, lotg)).toBeLessThan(expectedFor(base, lotg) - 0.2);
    expect(expectedFor(on, nine)).toBeGreaterThan(expectedFor(base, nine) + 0.03);
  });

  it("keep the family's split routes, and every tagged route, at today's expected total", () => {
    // The same correction with the family's columns zeroed: the red-zone tag and level alone.
    const noFamily = { ...on, correction: { ...corr, model: Float64Array.from(corr.model).map((v, j) => (j >= 2 ? 0 : v)) } };
    expect(sum(splitNines, on)).toBeCloseTo(sum(splitNines, noFamily), 6);
    expect(sum(tagged, on)).toBeCloseTo(sum(tagged, base), 6);
    // Split curls aren't in the family: only the red-zone tag and level move them.
    const curls = tagged.filter((x) => x.route_type === "curl");
    expect(sum(curls, on)).toBeCloseTo(sum(curls, noFamily), 9);
  });

  it("never touch an unsplit route", () => {
    const old = rows.find((x) => !rTagged(x) && x.route_type === "nine")!;
    expect(expectedFor(on, old)).toBe(expectedFor(base, old));
  });

  it("move nothing when the family has no split routes", () => {
    const unsplit = rows.filter((x) => !rTagged(x));
    const c = fitTagCorrection(base, { rows: [...unsplit, ...tagged.filter((x) => x.route_type === "curl")], outcome: rOutcome, tagged: rTagged }, subRouteSpecs([LOTG]))!;
    const curl = tagged.find((x) => x.route_type === "curl")!;
    expect(expectedFor({ ...base, correction: c }, curl)).toBeCloseTo(expectedFor(base, curl), 9);
  });

  it("report every sub-route charted, its rest of family, and what's missing before a test", () => {
    const thin = routes({ prospects: 4, perProspect: 30 });
    const ready = subRouteReadiness("wr_sae", { rows: thin, outcome: rOutcome, tagged: rTagged }, (x) => x.pid);
    const lotg = ready.find((r) => r.id === LOTG)!;
    const splitLotg = thin.filter((x) => rTagged(x) && x.route_variant === "love_of_the_game");
    expect(lotg.reps).toBe(splitLotg.length);
    expect(lotg.wins).toBe(splitLotg.filter((x) => x.y === 1).length);
    expect(lotg.restReps).toBe(thin.filter((x) => rTagged(x) && x.route_variant === "nine").length);
    expect(lotg.enabled).toBe(false); // count-only since 2026-12-16: never switched on
    expect(lotg.testable).toBe(false);
    expect(lotg.short).toContain(`/${SUB_ROUTE_TEST_MIN_REPS} routes`);
    expect(ready.find((r) => r.id === "curl:short")!.short).toContain("other split routes to compare");
  });

  it("pass a sub-route that really plays differently, held out by prospect, and not one that doesn't", () => {
    // Love of the Game alone in its family (the live list also has Nine on,
    // which would leave it nothing to test against).
    const big = routes({ prospects: 20, perProspect: 90 });
    const t = heldOutSubRouteTests("wr_sae", { rows: big, outcome: rOutcome, tagged: rTagged }, (x) => x.pid, rFitted, undefined, [LOTG]).find((x) => x.column === LOTG)!;
    expect(t.improves).toBe(true);
    expect(t.foldsBetter).toBeGreaterThanOrEqual(4);
    expect(t.effects.love_of_the_game).toBeLessThan(t.effects.rest);
    const same = routes({ prospects: 20, perProspect: 90, lotgRate: 0.6, seed: 9 });
    const u = heldOutSubRouteTests("wr_sae", { rows: same, outcome: rOutcome, tagged: rTagged }, (x) => x.pid, rFitted, undefined, [LOTG]).find((x) => x.column === LOTG)!;
    expect(u.withLoss).toBeGreaterThanOrEqual(u.baseLoss - 5e-4);
  });

  it("test a sub-route on top of what's already on in its family, so it can't re-find a switched-on one", () => {
    const big = routes({ prospects: 20, perProspect: 90 });
    const inp = { rows: big, outcome: rOutcome, tagged: rTagged };
    const nineOf = (enabled: readonly `${string}:${string}`[]) =>
      heldOutSubRouteTests("wr_sae", inp, (x) => x.pid, rFitted, undefined, enabled).find((x) => x.column === "nine:nine")!;
    // Alone, "Nine" vs the rest of the nines just finds Love of the Game in the rest.
    const alone = nineOf([]);
    expect(alone.improves).toBe(true);
    // On top of Love of the Game it adds nothing: the real nines are the whole rest.
    const onTop = nineOf([LOTG]);
    expect(Math.abs(onTop.baseLoss - onTop.withLoss)).toBeLessThan((alone.baseLoss - alone.withLoss) / 10);
    expect(onTop.effects).toHaveProperty("love_of_the_game");
  });
});

describe("the chance check for a sub-route", () => {
  const finish = (run: ChanceRun) => { while (!run.step()); return run.result(); };
  const ctxOf = (rows: R[]) => chanceContext({ rows, outcome: rOutcome, tagged: rTagged }, (x) => x.pid, rFitted);

  it("passes one that really plays differently", () => {
    const res = finish(subRouteChanceRun(ctxOf(routes({ prospects: 20, perProspect: 90 })), "wr_sae", LOTG, { enabled: [], shuffles: 40 }));
    expect(res).toMatchObject({ shuffles: 40, atLeast: 0, passes: true });
  });

  it("doesn't pass one that plays like the rest of its family", () => {
    const res = finish(subRouteChanceRun(ctxOf(routes({ prospects: 20, perProspect: 90, lotgRate: 0.6 })), "wr_sae", LOTG, { enabled: [], shuffles: 40 }));
    expect(res.passes).toBe(false);
  });

  it("shuffles only among the family's routes that aren't another switched-on sub-route", () => {
    // Nine on top of Love of the Game: the real nines are the whole pool, so every shuffle is the real labelling.
    const res = finish(subRouteChanceRun(ctxOf(routes({ prospects: 20, perProspect: 90 })), "wr_sae", "nine:nine", { enabled: [LOTG], shuffles: 40 }));
    expect(res.passes).toBe(false);
  });
});

// Older nines hid clear-outs: 2 of every 5 were charted as plain nines.
// Split out, Love of the Game is 1 of 5, so the split nines win more as a
// family than the older nine level says (the user, 2026-11-18).
function hiddenClearOuts(seed = 5): R[] {
  const r = rng(seed);
  const out: R[] = [];
  for (let k = 0; k < 16; k++) {
    const split = k >= 8;
    for (let i = 0; i < 90; i++) {
      const route_type = i % 3 === 0 ? "curl" : "nine";
      const clearOut = route_type === "nine" && (split ? i % 5 === 1 : i % 5 === 1 || i % 5 === 2);
      const p = route_type === "curl" ? 0.8 : clearOut ? 0 : 0.6;
      out.push({
        game_id: `g${k}`, pid: `p${k}`, route_type, y: r() < p ? 1 : 0,
        ...(split ? { red_zone: false, route_variant: route_type === "nine" ? (clearOut ? "love_of_the_game" : "nine") : "short" } : {}),
      });
    }
  }
  return out;
}

describe("a sub-route family at its own level (WR nines, 2026-11-18)", () => {
  const rows = hiddenClearOuts();
  const base = { ...rFitted(rows), model: rFitted(rows).model! };
  const inp = { rows, outcome: rOutcome, tagged: rTagged };
  const anchored = { ...base, correction: fitTagCorrection(base, inp, subRouteSpecs([LOTG]))! };
  const own = { ...base, correction: fitTagCorrection(base, inp, subRouteSpecs([LOTG], ["nine"]))! };
  const sum = (xs: R[], f: FittedDifficulty<R> & { model: Float64Array }) => xs.reduce((t, x) => t + expectedFor(f, x), 0);
  const tagged = rows.filter(rTagged);
  const splitNines = tagged.filter((x) => x.route_type === "nine");
  const won = splitNines.reduce((t, x) => t + x.y, 0);

  it("is WR's nine family only", () => {
    expect(OWN_LEVEL_FAMILIES).toEqual({ qb_aae: [], rb_srae: [], te_saeb: [], te_saer: [], wr_sae: ["nine"] });
    expect(enabledSpecs("wr_sae").filter((x) => x.ownLevel).map((x) => x.family)).toEqual(["nine"]);
    expect(enabledSpecs("te_saer").some((x) => x.ownLevel)).toBe(false);
    expect(subRouteSpecs([LOTG]).some((x) => x.ownLevel)).toBe(false);
  });

  it("judges the split nines at what they actually won, where the family anchor holds them to the older level", () => {
    expect(sum(splitNines, own)).toBeCloseTo(won, 6);
    // Anchored, they sit at today's model: well under what they won.
    expect(sum(splitNines, anchored)).toBeCloseTo(sum(splitNines, base), 6);
    // (Today's nine level is half older routes here, so the gap is about half the clear-out difference.)
    expect(won - sum(splitNines, anchored)).toBeGreaterThan(0.03 * splitNines.length);
  });

  it("keeps the credit split inside the family", () => {
    const lotg = splitNines.find((x) => x.route_variant === "love_of_the_game")!;
    const nine = splitNines.find((x) => x.route_variant === "nine")!;
    expect(expectedFor(own, lotg)).toBeLessThan(expectedFor(own, nine) - 0.3);
  });

  it("leaves the split nines out of the level, so the other tagged routes stay at today's total", () => {
    const curls = tagged.filter((x) => x.route_type === "curl");
    expect(sum(curls, own)).toBeCloseTo(sum(curls, base), 6);
  });

  it("never touches an older route", () => {
    for (const old of rows.filter((x) => !rTagged(x)).slice(0, 30)) expect(expectedFor(own, old)).toBe(expectedFor(base, old));
  });

  it("judges the other split nines at what they won, with Love of the Game at 0%", () => {
    const real = splitNines.filter((x) => x.route_variant !== "love_of_the_game");
    expect(sum(real, own)).toBeCloseTo(real.reduce((t, x) => t + x.y, 0), 6);
  });
});

describe("a sub-route nobody tries to win (Love of the Game, 2026-11-18)", () => {
  const rows = routes({ prospects: 16, perProspect: 90 });
  const base = { ...rFitted(rows), model: rFitted(rows).model! };
  const inp = { rows, outcome: rOutcome, tagged: rTagged };
  const on = { ...base, correction: fitTagCorrection(base, inp, subRouteSpecs([LOTG]))! };
  const tagged = rows.filter(rTagged);
  const splitNines = tagged.filter((x) => x.route_type === "nine");
  const lotgs = splitNines.filter((x) => x.route_variant === "love_of_the_game");
  const sum = (xs: R[], f: FittedDifficulty<R> & { model: Float64Array }) => xs.reduce((t, x) => t + expectedFor(f, x), 0);

  it("is Love of the Game, on every board's spec", () => {
    expect(NEVER_WON_SUB_ROUTES).toEqual([LOTG]);
    expect(subRouteSpecs([LOTG, "nine:seam"])[0].neverWon).toEqual(["love_of_the_game"]);
    expect(subRouteSpecs(["nine:seam"])[0].neverWon).toBeUndefined();
    // Since 2026-12-16 it isn't on any board's spec: it counts toward the route count only (COUNT_ONLY_SUB_ROUTES).
    expect(enabledSpecs("wr_sae").find((x) => x.family === "nine")!.neverWon).toBeUndefined();
    expect(enabledSpecs("te_saer").find((x) => x.family === "nine")).toBeUndefined();
  });

  it("expects 0%, with no ridge holding it up, red zone or not", () => {
    expect(lotgs.length).toBeGreaterThan(20);
    for (const x of lotgs) expect(expectedFor(on, x)).toBeLessThan(1e-12);
  });

  it("hands its share of an anchored family's total to the family's other split routes", () => {
    // The family's columns start at 1 here (no tag before it): zero them all.
    const noFamily = { ...on, correction: { ...on.correction, model: Float64Array.from(on.correction.model).map((v, j) => (j >= 1 ? 0 : v)) } };
    expect(sum(splitNines, on)).toBeCloseTo(sum(splitNines, noFamily), 6);
    const real = splitNines.filter((x) => x.route_variant !== "love_of_the_game");
    expect(sum(real, on)).toBeGreaterThan(sum(real, noFamily) + 0.1 * real.length);
  });

  it("stays out of the fit: the red-zone effect is the same with or without the clear-outs", () => {
    const rz = DIFFICULTY_TAGS.te_saer.filter((x) => x.column === "red_zone");
    const withThem = fitTagCorrection(base, inp, [...rz, ...subRouteSpecs([LOTG])])!;
    const without = fitTagCorrection(base, { ...inp, rows: rows.filter((x) => x.route_variant !== "love_of_the_game") }, [...rz, ...subRouteSpecs([LOTG])])!;
    expect(withThem.model[1]).toBeCloseTo(without.model[1], 9);
  });

});

describe("carries whose down and distance were filled in later (2026-12-24)", () => {
  // Three groups of RBs: charted before the tags; charted with every tag (hit behind the line costs 30 pts,
  // short yardage adds 15); and old carries with 3rd/4th down and short yardage filled in from the play-by-play,
  // where hit behind the line was never asked (NULL) though a third of them were in fact hit.
  interface C { game_id: string; pid: string; box: "a" | "b"; y: number; third_fourth_down?: boolean | null; short_yardage?: boolean | null; hit_behind_line?: boolean | null }
  const D = makeDesign<C>([[["a", "b"], (p) => p.box]]);
  const won = (p: C) => p.y;
  const tagged = (p: C) => p.third_fourth_down != null || p.short_yardage != null;
  const carries = (fillTags: boolean): C[] => {
    const r = rng(11), out: C[] = [];
    for (let k = 0; k < 24; k++) {
      const group = k < 8 ? "old" : k < 16 ? "full" : "filled";
      for (let i = 0; i < 90; i++) {
        const box = i % 2 ? "a" : "b", hit = i % 3 === 0, sy = i % 5 === 0;
        const p = (box === "a" ? 0.6 : 0.4) + (group !== "old" && hit ? -0.3 : 0) + (group !== "old" && sy ? 0.15 : 0);
        out.push({
          game_id: `g${k}`, pid: `p${k}`, box, y: r() < p ? 1 : 0,
          ...(group === "full" ? { third_fourth_down: false, short_yardage: sy, hit_behind_line: hit } : {}),
          ...(group === "filled" && fillTags ? { third_fourth_down: false, short_yardage: sy, hit_behind_line: null } : {}),
        });
      }
    }
    return out;
  };
  const fitRB = (plays: C[], opts?: Parameters<typeof correctionFor>[3]) => {
    const base = fitFromPlays(plays, D, won, 3);
    return { ...base, model: base.model!, correction: correctionFor("rb_srae", base, { rows: plays, outcome: won, tagged }, opts) };
  };
  const before = carries(false), after = carries(true);
  const isFilled = (p: C) => tagged(p) && situationFilled("rb_srae", p);
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

  it("is RB's, short yardage only: 3rd/4th down added nothing on top of it on the filled carries", () => {
    expect(FILLED_SITUATION_CORRECTIONS.rb_srae).toEqual(["short_yardage"]);
    for (const k of CORRECTION_KEYS) if (k !== "rb_srae") expect(FILLED_SITUATION_CORRECTIONS[k]).toEqual([]);
  });

  it("a tagged carry with hit behind the line blank is a filled one, for RB only", () => {
    expect(situationFilled("rb_srae", { short_yardage: true, hit_behind_line: null })).toBe(true);
    expect(situationFilled("rb_srae", { short_yardage: true, hit_behind_line: false })).toBe(false);
    expect(situationFilled("te_saeb", { short_yardage: true })).toBe(false);
  });

  it("leaves every other carry's expected bit for bit where it was before the fill", () => {
    const a = fitRB(before), b = fitRB(after);
    before.forEach((p, i) => { if (!isFilled(after[i])) expect(expectedFor(b, after[i])).toBe(expectedFor(a, p)); });
    // And with nothing filled, the joined correction is the model's own.
    const own = fitTagCorrection(a, { rows: before, outcome: won, tagged }, enabledSpecs("rb_srae"))!;
    expect([...a.correction!.model]).toEqual([...own.model]);
  });

  it("never reads a blank hit behind the line as not hit", () => {
    // Read as "not hit", the filled carries (a third of them hit) would drag down what a not-hit carry is expected to do.
    const naive = fitTagCorrection(fitRB(after), { rows: after, outcome: won, tagged }, enabledSpecs("rb_srae"))!;
    const split = fitRB(after).correction!;
    const cleanFull = after.find((p) => p.hit_behind_line === false && p.short_yardage === false && p.box === "a")!;
    const base = fitRB(after);
    const z = (c: typeof naive) => logitFromModel(c.model, c.design.cols(cleanFull), 0);
    expect(z(split)).toBeGreaterThan(z(naive) + 0.1);
    expect(expectedFor(base, cleanFull)).toBeCloseTo(expectedFor(fitRB(before), cleanFull), 12);
  });

  it("judges the filled carries among themselves: same expected total, short yardage easier", () => {
    const base = fitFromPlays(after, D, won, 3), f = fitRB(after);
    const filled = after.filter(isFilled);
    const today = filled.map((p) => expectedFor({ ...base, model: base.model! }, p));
    const now = filled.map((p) => expectedFor(f, p));
    expect(mean(now)).toBeCloseTo(mean(today), 9);
    const sy = (on: boolean) => mean(filled.filter((p) => p.short_yardage === on && p.box === "a").map((p) => expectedFor(f, p)));
    expect(sy(true)).toBeGreaterThan(sy(false) + 0.05);
  });

  it("with no tag switched on for them, a filled carry is judged by today's model alone", () => {
    const base = fitFromPlays(after, D, won, 3), off = fitRB(after, { filled: [] });
    for (const p of after.filter(isFilled)) expect(expectedFor(off, p)).toBe(expectedFor({ ...base, model: base.model! }, p));
  });

  it("joins two corrections without mixing their levels or effects", () => {
    const a = fitRB(after, { filled: [] }).correction!;
    expect(joinCorrections(a, null)).toBe(a);
    expect(joinCorrections(null, a)).toBe(a);
    expect(joinCorrections<C>(null, null)).toBeNull();
    const joined = fitRB(after).correction!;
    const full = after.find((p) => p.hit_behind_line === true)!, filled = after.find(isFilled)!, old = after.find((p) => !tagged(p))!;
    expect(logitFromModel(joined.model, joined.design.cols(full), 0.3)).toBe(logitFromModel(a.model, a.design.cols(full), 0.3));
    expect(joined.applies(full) && joined.applies(filled)).toBe(true);
    expect(joined.applies(old)).toBe(false);
  });
});

describe("RB short yardage: learned from the situation, judged by the tag (2026-12-30)", () => {
  // Backs charted with every tag. One carry in four is run with 2 to go: 40% of those gain 6 (a success that
  // beat his 4-yard bar, so the tag is off), 35% convert for 2 (tag on), 25% are stopped (tag on). Every other
  // carry is 1st & 10 and wins half the time.
  interface C { game_id: string; pid: string; box: "a"; y: number; third_fourth_down: boolean; short_yardage: boolean; hit_behind_line: boolean; distance: number; yards: number }
  const D = makeDesign<C>([[["a"], (p) => p.box]]);
  const won = (p: C) => p.y;
  const tagged = () => true;
  const r = rng(23), carries: C[] = [];
  for (let k = 0; k < 16; k++) {
    for (let i = 0; i < 120; i++) {
      const short = i % 4 === 0, roll = r();
      const yards = short ? (roll < 0.4 ? 6 : roll < 0.75 ? 2 : 0) : roll < 0.5 ? 5 : 1;
      carries.push({
        game_id: `g${k}`, pid: `p${k}`, box: "a", y: short ? (yards > 0 ? 1 : 0) : yards >= 4 ? 1 : 0,
        third_fourth_down: false, hit_behind_line: false, distance: short ? 2 : 10, yards, short_yardage: short && yards < 4,
      });
    }
  }
  const base = fitFromPlays(carries, D, won, 3);
  const fit = { ...base, model: base.model!, correction: correctionFor("rb_srae", base, { rows: carries, outcome: won, tagged }) };
  const normal = carries.find((p) => p.distance === 10)!;
  const conversion = carries.find((p) => p.distance === 2 && p.yards === 2)!;
  const stopped = carries.find((p) => p.distance === 2 && p.yards === 0)!;
  const broke = carries.find((p) => p.distance === 2 && p.yards === 6)!;
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

  it("a conversion under 4 yards and a stop are still judged against the short-yardage rate", () => {
    expect(expectedFor(fit, conversion)).toBeGreaterThan(expectedFor(fit, normal) + 0.1);
    expect(expectedFor(fit, stopped)).toBe(expectedFor(fit, conversion));
  });

  it("a short-yardage run that gained 4+ is judged exactly as any other run", () => {
    expect(broke.short_yardage).toBe(false);
    expect(expectedFor(fit, broke)).toBe(expectedFor(fit, normal));
  });

  it("fit on the tag itself, short yardage would read as no easier: the 2-yard conversion would get full credit", () => {
    const naiveSpecs = enabledSpecs("rb_srae").map(({ learnBucketOf: _learn, ...spec }) => spec);
    const naive = { ...fit, correction: fitTagCorrection({ ...base, model: base.model! }, { rows: carries, outcome: won, tagged }, naiveSpecs) };
    expect(expectedFor(naive, conversion)).toBeLessThan(expectedFor(naive, normal) + 0.05);
  });

  it("keeps the tagged carries' expected total where today's model puts it", () => {
    const today = sum(carries.map((p) => expectedFor({ ...base, model: base.model! }, p)));
    expect(sum(carries.map((p) => expectedFor(fit, p)))).toBeCloseTo(today, 6);
  });

  it("is RB's alone: the TE specs learn from the tag they are judged with", () => {
    expect(DIFFICULTY_TAGS.rb_srae.find((sp) => sp.column === "short_yardage")!.learnBucketOf).toBeTypeOf("function");
    for (const k of ["te_saer", "te_saeb"] as const) expect(DIFFICULTY_TAGS[k].find((sp) => sp.column === "short_yardage")!.learnBucketOf).toBeUndefined();
  });
});

describe("garbage time", () => {
  it("counts in full unless the weight says otherwise", () => {
    const w = (p: P) => (p.pid === "x" ? 0.5 : 1);
    expect(withGarbageWeight("rb_srae", w)).toBe(w);
    const half = withGarbageWeight("rb_srae", w, 0.5);
    expect(half({ game_id: "", pid: "y", box: "a", y: 1, garbage_time: true })).toBe(0.5);
    expect(half({ game_id: "", pid: "y", box: "a", y: 1, garbage_time: false })).toBe(1);
  });
});

describe("era scale check", () => {
  it("reports each era's mean residual and flags a drift beyond 2 SE", () => {
    const rows = [
      ...Array.from({ length: 400 }, (_, i) => ({ era: "in_app" as const, r: i % 2 ? 1 : -1 })),
      ...Array.from({ length: 400 }, (_, i) => ({ era: "tagged" as const, r: (i % 2 ? 1 : -1) + 0.5 })),
    ];
    const e = eraResiduals(rows, (x) => x.era, (x) => x.r);
    expect(e.in_app!.mean).toBeCloseTo(0, 9);
    expect(e.tagged!.mean).toBeCloseTo(0.5, 9);
    const d = eraDrift(e);
    expect(d.drift).toBeCloseTo(0.5, 9);
    expect(d.flagged).toBe(true);
  });

  it(`waits for ${ERA_CHECK_MIN_TAGGED} tagged plays`, () => {
    const rows = [...Array.from({ length: 400 }, () => ({ era: "in_app" as const, r: 0 })), ...Array.from({ length: 50 }, () => ({ era: "tagged" as const, r: 5 }))];
    const d = eraDrift(eraResiduals(rows, (x) => x.era, (x) => x.r));
    expect(d.enough).toBe(false);
    expect(d.flagged).toBe(false);
  });

  it("uses a cell's own squared residuals for its SE", () => {
    const e = eraResiduals([{ n: 10, s: 2, sq: 10 }], () => "tagged", (c) => c.s, (c) => c.n, (c) => c.sq);
    expect(e.tagged!.mean).toBeCloseTo(0.2, 9);
  });
});

describe("logitFromModel", () => {
  it("adds the offset", () => {
    const m = Float64Array.from([0.5, 1, -1]);
    expect(logitFromModel(m, [1], 2)).toBeCloseTo(3.5, 12);
  });
});
