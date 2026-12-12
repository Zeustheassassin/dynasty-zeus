// Tests for the player comps fingerprint (player comps C1) and its "how good" side (C3).

import { describe, it, expect } from "vitest";
import {
  COMP_GROUPS, COMP_MIN_COVERAGE, COMP_MIN_GAMES, COMP_MIN_POOL, COMP_MIN_RESULTS_COVERAGE, COMP_MODEL, COMP_POSITIONS, COMP_QUALITY, buildCompPool, closestComps, compDistance,
  compMeans, compGameTallies, compMixes, compPlayers, compProfile, compTier, emptyQuality, emptyTally, matchFromDistance, mixDistance, prospectComps,
  qbGameTallies, qualityDistance, qualityMeans, qualityMeasures, qualityModel, qualityProfile, rbGameTallies, sumQuality, sumTallies, teGameTallies,
  wrGameTallies, type CompPlayer, type CompPositionModel, type CompQualityModel, type CompTally, type QualityTally,
} from "@/lib/scouting/playerComps";
import type { QBPlay, RBPlay, TEPlay } from "@/lib/types";

const rb = (over: Partial<RBPlay>): RBPlay => ({
  id: "p", user_id: "u", game_id: "g1", formation: "gun", run_type: "inside_zone", success: true, loaded_box: false, unblocked_defender: false,
  broken_tackle: false, explosive_play: false, run_stuff: false, play_notes: null, aligned_as_wr: false, targeted: false, route_type: null, was_open: null,
  created_at: "2026-10-01T00:00:00Z", ...over,
});
const qb = (over: Partial<QBPlay>): QBPlay => ({
  id: "p", user_id: "u", game_id: "g1", snap_position: "shotgun", play_type: "pass", timing: "first_option", accuracy: "on_target", completion: "caught",
  int_type: null, target_pos: "wr", depth_zone: "short_left", route_type: "curl", coverage: "zone", platform: "on_platform", platform_side: null,
  pressure: "clean", pressure_handling: null, touch: "correct", play_notes: null, created_at: "2026-10-01T00:00:00Z", ...over,
});
const te = (over: Partial<TEPlay>): TEPlay => ({
  id: "p", user_id: "u", game_id: "g1", location: "left", positioning: "inline", play_type: "route_run", block_type: null, block_success: null,
  coverage: "zone", route_type: "curl", was_open: true, targeted: false, caught: null, dropped: null, contested_target: null, contested_catch: null,
  broken_tackle: false, play_notes: null, created_at: "2026-10-01T00:00:00Z", ...over,
});
const cat = (position: "QB" | "RB" | "WR" | "TE", t: CompTally, mixKey: string, catKey: string): number => {
  const spec = compMixes(position).find((m) => m.key === mixKey)!;
  return t[mixKey][spec.cats.findIndex(([k]) => k === catKey)];
};

describe("tallies", () => {
  it("counts a back's snaps by role, his carries by concept and style, his routes by bucket", () => {
    const t = rbGameTallies([
      rb({ run_type: "inside_zone", explosive_play: true, loaded_box: true }),
      rb({ run_type: "outside_man_gap", broken_tackle: true, formation: "pistol" }),
      rb({ run_type: "route", route_type: "flats", targeted: true, aligned_as_wr: true }),
      rb({ run_type: "pass_block" }),
      rb({ run_type: "decoy", game_id: "g2" }),
    ]);
    const g1 = t.get("g1")!;
    expect(cat("RB", g1, "role", "carry")).toBe(2);
    expect(cat("RB", g1, "role", "route")).toBe(1);
    expect(cat("RB", g1, "role", "pass_block")).toBe(1);
    expect(cat("RB", g1, "concept", "inside_zone")).toBe(1);
    expect(cat("RB", g1, "concept", "outside_man_gap")).toBe(1);
    expect(cat("RB", g1, "explosive", "yes")).toBe(1);
    expect(cat("RB", g1, "explosive", "no")).toBe(1);
    expect(cat("RB", g1, "box", "yes")).toBe(1);
    expect(cat("RB", g1, "formation", "pistol")).toBe(1);
    expect(cat("RB", g1, "route", "flats")).toBe(1);
    expect(cat("RB", g1, "wide", "yes")).toBe(1);
    expect(cat("RB", g1, "target", "yes")).toBe(1);
    expect(cat("RB", t.get("g2")!, "role", "decoy")).toBe(1);
  });

  it("reads a QB's play action on tagged pass plays only", () => {
    const t = qbGameTallies([
      // Charted before the tags: migration 067 turned play action on for the RPO and left the pass blank.
      qb({ play_type: "rpo", play_action: true }),
      qb({ play_type: "pass", play_action: null }),
      // Tagged plays.
      qb({ play_type: "pass", play_action: true, red_zone: false, tight_window: true }),
      qb({ play_type: "pass", play_action: false, red_zone: false, tight_window: false }),
      qb({ play_type: "rpo", play_action: true, red_zone: false }),
    ]).get("g1")!;
    expect(cat("QB", t, "action", "yes")).toBe(1);
    expect(cat("QB", t, "action", "no")).toBe(1);
    expect(cat("QB", t, "window", "yes")).toBe(1);
    expect(cat("QB", t, "play", "rpo")).toBe(2);
    expect(cat("QB", t, "play", "pass")).toBe(3);
  });

  it("splits a throw's zone into depth and side, and leaves a designed run out of the dropback mixes", () => {
    const t = qbGameTallies([
      qb({ depth_zone: "deep_center", pressure: "front_side", pressure_handling: "bail_backside", target_pos: "te" }),
      qb({ play_type: "run", timing: null, depth_zone: null, target_pos: null, route_type: null, pressure: null, platform: null }),
    ]).get("g1")!;
    expect(cat("QB", t, "depth", "deep")).toBe(1);
    expect(cat("QB", t, "side", "center")).toBe(1);
    expect(cat("QB", t, "pressure", "yes")).toBe(1);
    expect(cat("QB", t, "handling", "bail")).toBe(1);
    expect(cat("QB", t, "target", "te")).toBe(1);
    expect(cat("QB", t, "play", "run")).toBe(1);
    expect(t.timing.reduce((a, b) => a + b, 0)).toBe(1);
  });

  it("counts a tight end's snaps by role and spot, his routes and his blocks", () => {
    const t = teGameTallies([
      te({ positioning: "wing_back", route_type: "nine", coverage: "man", targeted: true }),
      te({ play_type: "run_block", positioning: "full_back", block_type: "movement", blocked_defender: "lb", coverage: null, route_type: null }),
    ]).get("g1")!;
    expect(cat("TE", t, "role", "route")).toBe(1);
    expect(cat("TE", t, "role", "run_block")).toBe(1);
    expect(cat("TE", t, "spot", "wing")).toBe(1);
    expect(cat("TE", t, "spot", "backfield")).toBe(1);
    expect(cat("TE", t, "depth", "deep")).toBe(1);
    expect(cat("TE", t, "coverage", "man")).toBe(1);
    expect(cat("TE", t, "target", "yes")).toBe(1);
    expect(cat("TE", t, "block", "movement")).toBe(1);
    expect(cat("TE", t, "blocked", "lb")).toBe(1);
  });

  it("builds a receiver's game from the three per-game views", () => {
    const t = wrGameTallies({
      alignment: [{ prospect_id: "a", game_id: "g1", snaps: 50, slot_on: 5, slot_off: 15, left_on: 10, left_off: 4, right_on: 12, right_off: 3, backfield: 1 }],
      routeCells: [{ prospect_id: "a", game_id: "g1", cells: { "nine|press|left|on": [6, 2], "slant|zone|slot|off": [4, 3], "other||slot|off": [2, 1], "curl|double|left|on": [1, 0] } }],
      routeCounts: [{ prospect_id: "a", game_id: "g1", routes: 13, targets: 5, catches: 3, drops: 0 }],
    }).get("g1")!;
    expect(cat("WR", t, "spot", "outside_on")).toBe(22);
    expect(cat("WR", t, "spot", "outside_off")).toBe(7);
    expect(cat("WR", t, "spot", "slot")).toBe(20);
    expect(cat("WR", t, "spot", "backfield")).toBe(1);
    expect(cat("WR", t, "tree", "nine")).toBe(6);
    expect(cat("WR", t, "tree", "other")).toBe(2);
    expect(cat("WR", t, "depth", "deep")).toBe(6);
    expect(cat("WR", t, "depth", "quick")).toBe(4);
    // "Other" has no depth; uncharted and double coverage aren't in the coverage mix.
    expect(t.depth.reduce((a, b) => a + b, 0)).toBe(11);
    expect(t.coverage.reduce((a, b) => a + b, 0)).toBe(10);
    expect(cat("WR", t, "target", "yes")).toBe(5);
    expect(cat("WR", t, "target", "no")).toBe(8);
  });
});

describe("compPlayers", () => {
  it("keeps in-app games with plays, oldest first, for the position's prospects", () => {
    const plays = (gameId: string, n: number) => Array.from({ length: n }, () => rb({ game_id: gameId }));
    const tallies = rbGameTallies([...plays("old", 5), ...plays("new1", 3), ...plays("new2", 7), ...plays("other", 4)]);
    const players = compPlayers(
      "RB",
      [{ id: "a", position: "RB" }, { id: "b", position: "RB" }, { id: "w", position: "WR" }],
      [
        { id: "new2", prospect_id: "a", created_at: "2026-11-02T00:00:00Z" },
        { id: "new1", prospect_id: "a", created_at: "2026-10-02T00:00:00Z" },
        // The April import and a logged game with nothing charted don't count.
        { id: "old", prospect_id: "a", created_at: "2026-04-30T12:00:00Z" },
        { id: "empty", prospect_id: "a", created_at: "2026-11-05T00:00:00Z" },
        { id: "other", prospect_id: "w", created_at: "2026-11-05T00:00:00Z" },
      ],
      tallies,
    );
    expect(players.map((p) => p.id)).toEqual(["a", "b"]);
    expect(players[0].games.map((t) => cat("RB", t, "role", "carry"))).toEqual([3, 7]);
    expect(players[1].games).toEqual([]);
    expect(players[0].quality).toBeUndefined();
  });

  it("carries each kept game's results in the same order, empty where a game has none", () => {
    const plays = (gameId: string, n: number) => Array.from({ length: n }, () => rb({ game_id: gameId }));
    const tallies = rbGameTallies([...plays("new1", 3), ...plays("new2", 7), ...plays("old", 5)]);
    const results = new Map<string, QualityTally>([
      ["new2", { ...emptyQuality("RB"), srae: [7, 1.5] }],
      ["old", { ...emptyQuality("RB"), srae: [5, -2] }],
    ]);
    const [a] = compPlayers("RB", [{ id: "a", position: "RB" }], [
      { id: "new2", prospect_id: "a", created_at: "2026-11-02T00:00:00Z" },
      { id: "new1", prospect_id: "a", created_at: "2026-10-02T00:00:00Z" },
      { id: "old", prospect_id: "a", created_at: "2026-04-30T12:00:00Z" },
    ], tallies, results);
    expect(a.quality).toHaveLength(2);
    expect(a.quality![0].srae).toEqual([0, 0]);
    expect(a.quality![1].srae).toEqual([7, 1.5]);
    expect(sumQuality("RB", a.quality!).srae).toEqual([7, 1.5]);
  });
});

describe("profiles and distance", () => {
  const model = (weights: Record<string, number>, prior = 0): CompPositionModel => ({
    fitted: true, typical: 1,
    mixes: Object.fromEntries(compMixes("WR").map((m) => [m.key, { weight: weights[m.key] ?? 0, prior, scale: 0.1 }])),
  });
  const wr = (spot: number[], tree?: number[]): CompTally => ({ ...emptyTally("WR"), spot, ...(tree ? { tree } : {}) });

  it("pulls a share toward the pool by the prior, all the way with no plays", () => {
    const means = { ...compMeans("WR", []), spot: [0.5, 0.2, 0.3, 0] };
    const m = model({ spot: 1 }, 100);
    const p = compProfile("WR", "a", 4, wr([0, 0, 100, 0]), means, m);
    expect(p.raw.spot).toEqual([0, 0, 1, 0]);
    expect(p.share.spot[2]).toBeCloseTo((100 + 100 * 0.3) / 200, 10);
    expect(p.share.spot.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
    const none = compProfile("WR", "b", 4, emptyTally("WR"), means, m);
    expect(none.raw.spot).toBeNull();
    expect(none.share.spot).toEqual(means.spot);
  });

  it("measures two mixes: 0 the same, 1 with nothing shared, the same either way round", () => {
    expect(mixDistance([0.5, 0.5], [0.5, 0.5])).toBeCloseTo(0, 10);
    expect(mixDistance([1, 0], [0, 1])).toBe(1);
    expect(mixDistance([0.7, 0.2, 0.1], [0.2, 0.3, 0.5])).toBeCloseTo(mixDistance([0.2, 0.3, 0.5], [0.7, 0.2, 0.1]), 12);
    expect(mixDistance([0.7, 0.3], [0.6, 0.4])).toBeLessThan(mixDistance([0.7, 0.3], [0.3, 0.7]));
  });

  it("leaves out a mix either prospect lacks the plays for, and gives no distance under the coverage floor", () => {
    const means = compMeans("WR", []);
    const m = model({ spot: 0.5, tree: 0.5 });
    const a = compProfile("WR", "a", 4, wr([60, 0, 0, 0], [50, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), means, m);
    const b = compProfile("WR", "b", 4, wr([0, 0, 60, 0], [5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), means, m);
    // b has 5 routes (under the mix's minimum): alignment alone is half the weight, which is the floor.
    const d = compDistance("WR", m, a, b)!;
    expect(COMP_MIN_COVERAGE).toBe(0.5);
    expect(d.coverage).toBeCloseTo(0.5, 10);
    expect(Object.keys(d.byMix)).toEqual(["spot"]);
    expect(d.distance).toBeCloseTo(Math.sqrt(1 / 0.1), 10);
    const m2 = model({ spot: 0.4, tree: 0.6 });
    expect(compDistance("WR", m2, a, b)).toBeNull();
  });

  it("reads the match as 100 for the same fingerprint, 50 for a usual pair, falling with distance", () => {
    expect(matchFromDistance(0, 0.9)).toBe(100);
    expect(matchFromDistance(0.9, 0.9)).toBeCloseTo(50, 10);
    expect(matchFromDistance(1.8, 0.9)).toBeCloseTo(6.25, 10);
    expect(matchFromDistance(0.3, 0.9)).toBeGreaterThan(matchFromDistance(0.6, 0.9));
    expect(compTier(93)).toBe("Elite");
    expect(compTier(90)).toBe("Elite");
    expect(compTier(84)).toBe("Strong");
    expect(compTier(70)).toBe("Moderate");
    expect(compTier(40)).toBe("Loose");
  });
});

describe("the pool and a prospect's comps", () => {
  const model: CompPositionModel = {
    fitted: true, typical: 1,
    mixes: Object.fromEntries(compMixes("WR").map((m) => [m.key, { weight: m.key === "spot" ? 0.7 : m.key === "depth" ? 0.3 : 0, prior: 5, scale: 0.05 }])),
  };
  /** A receiver with `games` games of 40 snaps and 30 routes at the given slot and deep shares. */
  const receiver = (id: string, slot: number, deep: number, games = COMP_MIN_GAMES): CompPlayer => ({
    id,
    games: Array.from({ length: games }, () => ({
      ...emptyTally("WR"),
      spot: [Math.round(40 * (1 - slot)), 0, Math.round(40 * slot), 0],
      depth: [Math.round(30 * (1 - deep) * 0.5), Math.round(30 * (1 - deep) * 0.5), Math.round(30 * deep)],
    })),
  });
  const outside = Array.from({ length: 9 }, (_, i) => receiver(`out${i}`, 0.05 + 0.02 * i, 0.4));
  const slotA = receiver("slotA", 0.85, 0.15), slotB = receiver("slotB", 0.8, 0.2);

  it("names the prospect used most like him first, with what the two share", () => {
    const pool = buildCompPool("WR", [...outside, slotA, slotB], model);
    expect(pool.ready).toBe(true);
    const comps = closestComps(pool, "slotA", 3);
    expect(comps).toHaveLength(3);
    expect(comps[0].id).toBe("slotB");
    expect(comps[0].match).toBeGreaterThan(comps[1].match);
    expect(comps[0].tier).toBe(compTier(comps[0].match));
    expect(comps[0].coverage).toBeCloseTo(1, 10);
    expect(comps[0].groups.map((g) => g.key).sort()).toEqual(["alignment", "routes"]);
    const slot = comps[0].shared.find((s) => s.mix === "spot" && s.cat === "slot")!;
    expect(slot.his).toBeCloseTo(0.85, 2);
    expect(slot.theirs).toBeCloseTo(0.8, 2);
    expect(slot.z).toBeGreaterThan(1);
    // The other way round he is slotB's closest too.
    expect(closestComps(pool, "slotB", 1)[0].id).toBe("slotA");
  });

  it("shows nothing while the position has too few prospects, or for a prospect under the game minimum", () => {
    const few = buildCompPool("WR", [...outside.slice(0, COMP_MIN_POOL - 2), slotA], model);
    expect(few.ready).toBe(false);
    expect(closestComps(few, "slotA")).toEqual([]);
    const pool = buildCompPool("WR", [...outside, slotA, receiver("short", 0.8, 0.2, COMP_MIN_GAMES - 1)], model);
    expect(pool.profiles.map((p) => p.id)).not.toContain("short");
    expect(closestComps(pool, "short")).toEqual([]);
    expect(closestComps(pool, "slotA").map((c) => c.id)).not.toContain("short");
  });

  it("adds a prospect's games up", () => {
    const t = sumTallies("WR", slotA.games);
    expect(t.spot).toEqual([24, 0, 136, 0]);
  });

  it("says on his page which state he is in: too few in the pool, not fitted, short of games, comps", () => {
    const short = receiver("short", 0.8, 0.2, COMP_MIN_GAMES - 1);
    const small = prospectComps("WR", [...outside.slice(0, COMP_MIN_POOL - 2), slotA, short], "short", model);
    expect(small).toEqual({ kind: "pool_small", games: COMP_MIN_GAMES - 1, pool: COMP_MIN_POOL - 1 });

    const players = [...outside, slotA, slotB, short];
    expect(prospectComps("WR", players, "slotA", { ...model, fitted: false })).toEqual({ kind: "not_fitted", games: COMP_MIN_GAMES, pool: 11 });
    expect(prospectComps("WR", players, "short", model)).toEqual({ kind: "needs_games", games: COMP_MIN_GAMES - 1, pool: 11 });
    // Not on file at the position at all: no games.
    expect(prospectComps("WR", players, "nobody", model)).toMatchObject({ kind: "needs_games", games: 0 });

    const got = prospectComps("WR", players, "slotA", model, 2);
    expect(got.kind).toBe("comps");
    if (got.kind !== "comps") return;
    expect(got.comps.map((c) => c.id)[0]).toBe("slotB");
    expect(got.comps).toHaveLength(2);
    expect(got.comps.map((c) => c.id)).not.toContain("short");
  });

  it("says none when nobody shares enough plays with him", () => {
    // He has his games but no snaps on record (only routes counted): alignment (70% of the weight) can't be compared.
    const routesOnly = { id: "routesOnly", games: Array.from({ length: COMP_MIN_GAMES }, () => ({ ...emptyTally("WR"), depth: [10, 10, 10] })) };
    expect(prospectComps("WR", [...outside, slotA, routesOnly], "routesOnly", model)).toEqual({ kind: "none", games: COMP_MIN_GAMES, pool: 11 });
  });
});

describe("how good (C3)", () => {
  const side = (over: Partial<Record<string, Partial<CompQualityModel["measures"][string]>>> = {}): CompQualityModel => ({
    typical: 1,
    measures: Object.fromEntries(qualityMeasures("RB").map((m) => [m.key, { weight: 0, prior: 0, scale: 0.01, shown: false, reliability: 0.5, ...over[m.key] }])),
  });
  const model = (q: CompQualityModel | null): CompPositionModel => ({
    fitted: true, typical: 1, quality: q,
    mixes: Object.fromEntries(compMixes("RB").map((m) => [m.key, { weight: m.key === "role" ? 1 : 0, prior: 5, scale: 0.05 }])),
  });
  /** A back with `games` games of 50 snaps at the given carry share, 25 runs at `above` over expected and 10 pass blocks at `blocks` won. */
  const back = (id: string, carry: number, above: number, blocks: number | null, games = COMP_MIN_GAMES): CompPlayer => ({
    id,
    games: Array.from({ length: games }, () => ({ ...emptyTally("RB"), role: [Math.round(50 * carry), 50 - Math.round(50 * carry), 0, 0, 0] })),
    quality: Array.from({ length: games }, () => ({ ...emptyQuality("RB"), srae: [25, 25 * above], ...(blocks != null ? { pass_block: [10, 10 * blocks] } : {}) }) as QualityTally),
  });

  it("pulls a number toward the pool's by the prior, all the way with no reps", () => {
    const q = side({ srae: { weight: 1, prior: 100, shown: true } });
    const tally: QualityTally = { ...emptyQuality("RB"), srae: [100, 10] };
    const p = qualityProfile("RB", tally, { ...qualityMeans("RB", []), srae: 0.02 }, q);
    expect(p.raw.srae).toBeCloseTo(0.1, 10);
    expect(p.value.srae).toBeCloseTo((10 + 100 * 0.02) / 200, 10);
    expect(p.n.srae).toBe(100);
    expect(p.raw.pass_block).toBeNull();
    // The pool's number is the mean of the prospects' own, over those with the measure's minimum reps.
    const means = qualityMeans("RB", [tally, { ...emptyQuality("RB"), srae: [50, -5] }, { ...emptyQuality("RB"), srae: [5, 5] }]);
    expect(means.srae).toBeCloseTo(0, 10);
    expect(means.pass_block).toBe(0);
  });

  it("measures two prospects on the counted measures both have the reps for", () => {
    const q = side({ srae: { weight: 0.5, shown: true, scale: 0.01 }, pass_block: { weight: 0.5, shown: true, scale: 0.04 } });
    const means = qualityMeans("RB", []);
    const prof = (srae: [number, number], pb: [number, number]) => qualityProfile("RB", { ...emptyQuality("RB"), srae, pass_block: pb }, means, q);
    const a = prof([100, 10], [40, 36]), b = prof([100, 0], [40, 28]);
    const d = qualityDistance("RB", q, a, b)!;
    expect(d.byMix.srae).toBeCloseTo(0.1 ** 2 / 0.01, 10);
    expect(d.byMix.pass_block).toBeCloseTo(0.2 ** 2 / 0.04, 10);
    expect(d.distance).toBeCloseTo(1, 10);
    expect(d.coverage).toBe(1);
    expect(qualityDistance("RB", q, a, a)!.distance).toBe(0);
    // Under the pass-block minimum: compared on the runs alone, down to a third of the weight.
    const thin = prof([100, 0], [5, 5]);
    expect(COMP_MIN_RESULTS_COVERAGE).toBeCloseTo(1 / 3, 10);
    expect(Object.keys(qualityDistance("RB", q, a, thin)!.byMix)).toEqual(["srae"]);
    expect(qualityDistance("RB", side({ srae: { weight: 0.4, shown: true }, pass_block: { weight: 0.6, shown: true } }), a, thin)!.coverage).toBeCloseTo(0.4, 10);
    expect(qualityDistance("RB", side({ srae: { weight: 0.3, shown: true }, pass_block: { weight: 0.7, shown: true } }), a, thin)).toBeNull();
  });

  it("has no results side until a measure is counted", () => {
    expect(qualityModel(model(null))).toBeNull();
    expect(qualityModel(model(side()))).toBeNull();
    expect(qualityModel(model(side({ srae: { weight: 1, shown: true } })))).not.toBeNull();
  });

  const q = side({ srae: { weight: 0.5, prior: 0, shown: true, scale: 0.005 }, pass_block: { weight: 0.5, prior: 0, shown: true, scale: 0.02 }, srae_in: { shown: true } });
  const others = Array.from({ length: 9 }, (_, i) => back(`rb${i}`, 0.3 + 0.02 * i, -0.04 + 0.01 * i, 0.7 + 0.02 * i));
  const me = back("me", 0.8, 0.1, 0.9), twin = back("twin", 0.76, 0.1, 0.9), lesser = back("lesser", 0.78, -0.1, 0.6), noBlocks = back("noBlocks", 0.74, 0.1, null);

  it("puts each comp's results beside the match without moving it or the order", () => {
    const players = [...others, me, twin, lesser, noBlocks];
    const withResults = closestComps(buildCompPool("RB", players, model(q)), "me", 3);
    const useOnly = closestComps(buildCompPool("RB", players, model(null)), "me", 3);
    expect(withResults.map((c) => c.id)).toEqual(useOnly.map((c) => c.id));
    expect(withResults.map((c) => c.match)).toEqual(useOnly.map((c) => c.match));
    expect(useOnly.every((c) => c.results === null)).toBe(true);
    // The three used like him, by carry share: lesser (0.78), twin (0.76), noBlocks (0.74).
    expect(withResults.map((c) => c.id)).toEqual(["lesser", "twin", "noBlocks"]);
    const [low, same, thin] = withResults.map((c) => c.results!);
    expect(same.match).toBeCloseTo(100, 6);
    expect(same.tier).toBe("Elite");
    expect(low.match!).toBeLessThan(10);
    expect(low.tier).toBe("Loose");
    // His number first, as charted, with the reps behind each.
    const runs = low.rows.find((r) => r.key === "srae")!;
    expect(runs).toMatchObject({ label: "Run success", kind: "above", slice: false, hisReps: 100, theirReps: 100 });
    expect(runs.his).toBeCloseTo(0.1, 10);
    expect(runs.theirs).toBeCloseTo(-0.1, 10);
    // Shown measures only, in the position's order; a slice neither has the reps for isn't a row.
    expect(low.rows.map((r) => r.key)).toEqual(["srae", "pass_block"]);
    // The comp with no pass blocks: compared on the runs (half the weight), his blocks shown as missing.
    expect(thin.match).toBeCloseTo(100, 6);
    expect(thin.coverage).toBeCloseTo(0.5, 10);
    expect(same.coverage).toBe(1);
    expect(thin.rows.find((r) => r.key === "pass_block")).toMatchObject({ theirs: null, theirReps: 0 });
    expect(thin.rows.find((r) => r.key === "pass_block")!.his).toBeCloseTo(0.9, 10);
  });

  it("says on his page whether the position has a results side", () => {
    const players = [...others, me, twin];
    expect(prospectComps("RB", players, "me", model(q))).toMatchObject({ kind: "comps", results: true });
    expect(prospectComps("RB", players, "me", model(side()))).toMatchObject({ kind: "comps", results: false });
    // The players came without their results: nothing to show.
    const bare = players.map(({ id, games }) => ({ id, games }));
    const got = prospectComps("RB", bare, "me", model(q));
    expect(got).toMatchObject({ kind: "comps", results: false });
    if (got.kind === "comps") expect(got.comps[0].results).toBeNull();
  });
});

describe("compGameTallies", () => {
  it("reads each position from its own source, and a WR with no route cells on his alignment and targets", () => {
    const src = {
      rbPlays: [rb({ game_id: "r1" })], qbPlays: [qb({ game_id: "q1" })], tePlays: [te({ game_id: "t1" })],
      alignment: [{ prospect_id: "a", game_id: "w1", snaps: 10, slot_on: 2, slot_off: 3, left_on: 1, left_off: 1, right_on: 1, right_off: 1, backfield: 1 }],
      routeCells: null,
      routeCounts: [{ prospect_id: "a", game_id: "w1", routes: 6, targets: 2, catches: 1, drops: 0 }],
    };
    expect([...compGameTallies("RB", src).keys()]).toEqual(["r1"]);
    expect([...compGameTallies("QB", src).keys()]).toEqual(["q1"]);
    expect([...compGameTallies("TE", src).keys()]).toEqual(["t1"]);
    const w = compGameTallies("WR", src).get("w1")!;
    expect(cat("WR", w, "spot", "slot")).toBe(5);
    expect(cat("WR", w, "target", "yes")).toBe(2);
    expect(w.tree.reduce((a, b) => a + b, 0)).toBe(0);
  });
});

describe("the fitted numbers (models/playerComps.json)", () => {
  it("has every mix of every position, with weights that add to 1 and nothing negative", () => {
    for (const position of COMP_POSITIONS) {
      const model = COMP_MODEL[position];
      expect(Object.keys(model.mixes).sort()).toEqual(compMixes(position).map((m) => m.key).sort());
      expect(model.typical).toBeGreaterThan(0);
      let sum = 0;
      for (const m of Object.values(model.mixes)) {
        expect(m.weight).toBeGreaterThanOrEqual(0);
        expect(m.prior).toBeGreaterThanOrEqual(0);
        if (m.weight > 0) expect(m.scale).toBeGreaterThan(0);
        sum += m.weight;
      }
      expect(sum).toBeCloseTo(1, 2);
    }
  });

  it("has every how-good measure of a fitted position, counted ones adding to 1, a slice never counted", () => {
    for (const position of COMP_POSITIONS) {
      const model = COMP_MODEL[position];
      if (!model.fitted) { expect(qualityModel(model)).toBeNull(); continue; }
      const q = model.quality!;
      expect(Object.keys(q.measures).sort()).toEqual(qualityMeasures(position).map((m) => m.key).sort());
      let sum = 0;
      for (const spec of qualityMeasures(position)) {
        const m = q.measures[spec.key];
        expect(m.weight).toBeGreaterThanOrEqual(0);
        expect(m.prior).toBeGreaterThanOrEqual(0);
        if (spec.sliceOf) expect(m.weight).toBe(0);
        if (m.weight > 0) { expect(m.shown).toBe(true); expect(m.scale).toBeGreaterThan(0); }
        // Shown = it repeats: at least the floor (0.3) of a gap is the player.
        if (m.shown) expect(m.reliability).toBeGreaterThanOrEqual(0.3);
        expect(m.reliability).toBeLessThanOrEqual(1);
        if (m.shown && spec.sliceOf) expect(q.measures[spec.sliceOf].weight).toBeGreaterThan(0);
        sum += m.weight;
      }
      if (qualityModel(model)) { expect(sum).toBeCloseTo(1, 2); expect(q.typical).toBeGreaterThan(0); } else expect(sum).toBe(0);
    }
  });

  it("gives every how-good measure a key of its own, and a slice a measure of its group to be a slice of", () => {
    for (const position of COMP_POSITIONS) {
      const keys = qualityMeasures(position).map((m) => m.key);
      expect(new Set(keys).size).toBe(keys.length);
      for (const g of COMP_QUALITY[position]) for (const m of g.measures) {
        if (m.sliceOf) expect(g.measures.some((x) => x.key === m.sliceOf && !x.sliceOf)).toBe(true);
      }
    }
  });

  it("gives every mix one group and a key of its own within the position", () => {
    for (const position of COMP_POSITIONS) {
      const keys = COMP_GROUPS[position].flatMap((g) => g.mixes.map((m) => m.key));
      expect(new Set(keys).size).toBe(keys.length);
      for (const m of compMixes(position)) expect(m.cats.length).toBeGreaterThanOrEqual(2);
    }
  });
});
