import { describe, it, expect } from "vitest";
import type { ProspectWithStats, QBPlay, RBPlay, TEPlay } from "@/lib/types";
import { percentileRanks, playsByProspect, qbOverview, rbOverview, teOverview, type OverviewPage } from "@/lib/scouting/overviewStats";
import { buildSharedQBReports, buildSharedRBReports, buildSharedTEReports } from "@/lib/scouting/sharedPlayerPositions";
import { parseSharedPlayerReport, sharedPlayerKey, SHARED_ROUTES, type SharedPlayerReport } from "@/lib/scouting/sharedPlayer";

// The shared player pages of QBs, RBs and TEs (/player/{token}): each position with its own numbers (the user,
// 2026-12-07: "Obviouslly im not lookins at the same stats for every other position"), every rate with the count
// behind it, and the prospect report's own percentiles.

const prospect = (id: string, position: string, extra: Partial<ProspectWithStats> = {}): ProspectWithStats => ({
  id, name: `${position} ${id}`, position, school: "State", draft_class_year: 2027, height: "6'2\"", weight: 215, jersey_number: "7", ...extra,
} as unknown as ProspectWithStats);
const games = (ids: readonly string[], per = 1) =>
  ids.flatMap((id) => Array.from({ length: per }, (_, g) => ({ id: `${id}-g${g}`, prospect_id: id, count_in_sample: true })));
const times = <T,>(n: number, of: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => of(i));

// ── QB ───────────────────────────────────────────────────────

const qb = (game_id: string, over: Partial<QBPlay> = {}): QBPlay => ({
  game_id, play_type: "pass", timing: "first_option", accuracy: "on_target", depth_zone: "short_left", route_type: "curl",
  coverage: "man", platform: "on_platform", pressure: "clean", ...over,
} as QBPlay);

describe("buildSharedQBReports", () => {
  it("counts graded throws only, by route, depth, side and situation", () => {
    const plays = [
      ...times(6, (i) => qb("q-g0", { accuracy: i < 4 ? "on_target" : "high" })),                                   // curl, short left, man, clean: 4 of 6
      ...times(5, (i) => qb("q-g0", { route_type: "nine", depth_zone: "deep_right", coverage: "zone", pressure: "mid", platform: "off_platform", accuracy: i < 2 ? "on_target" : "low" })),
      qb("q-g1", { route_type: null, depth_zone: null, coverage: null, pressure: null, platform: "on_the_run" }),  // no route: Other
      // Not graded throws: a throwaway, a sack, a scramble, a run, a tipped ball, no accuracy.
      qb("q-g1", { timing: "throw_away" }), qb("q-g1", { timing: "sack" }), qb("q-g1", { timing: "scramble" }),
      qb("q-g1", { play_type: "run" }), qb("q-g1", { accuracy: "tipped_ball" }), qb("q-g1", { accuracy: null }),
    ];
    const r = buildSharedQBReports({ prospects: [prospect("q", "QB")], plays, games: games(["q"], 2) }).get("q")!;
    expect(r).toMatchObject({ pos: "QB", name: "QB q", school: "State", classYear: 2027, jersey: "7", games: 2, throws: 12, onTarget: 7, noDepth: 1, pctile: null });
    const route = (k: string) => r.routeRows.find((x) => x.route === k)!;
    expect(r.routeRows.map((x) => x.route)).toEqual([...SHARED_ROUTES]);
    expect(route("curl")).toMatchObject({ n: 6, open: 4, cov: { man: { n: 6, open: 4 }, zone: { n: 0 }, clean: { n: 6, open: 4 }, pressured: { n: 0 } } });
    expect(route("nine")).toMatchObject({ n: 5, open: 2, cov: { man: { n: 0 }, zone: { n: 5, open: 2 }, clean: { n: 0 }, pressured: { n: 5, open: 2 } } });
    expect(route("other")).toMatchObject({ n: 1, open: 1 });
    // The routes add up to his throws.
    expect(r.routeRows.reduce((t, x) => t + x.n, 0)).toBe(r.throws);
    expect(r.depthRows.map((d) => [d.depth, d.n, d.open])).toEqual([["short", 6, 4], ["mid", 0, 0], ["deep", 5, 2]]);
    expect(r.field.find((f) => f.zone === "short_left")).toMatchObject({ n: 6, open: 4 });
    expect(r.field.find((f) => f.zone === "deep_right")).toMatchObject({ n: 5, open: 2 });
    expect(r.field).toHaveLength(9);
    expect(r.situations.map((s) => [s.key, s.n, s.open])).toEqual([
      ["man", 6, 4], ["zone", 5, 2], ["clean", 6, 4], ["pressured", 5, 2], ["on", 6, 4], ["off", 5, 2], ["run", 1, 1],
    ]);
  });

  it("leaves out a game set aside, and a QB with nothing graded", () => {
    const plays = [...times(4, () => qb("a-g0")), ...times(3, () => qb("a-g1", { accuracy: "low" })), qb("b-g0", { timing: "sack" })];
    const g = games(["a", "b"], 2).map((x) => (x.id === "a-g1" ? { ...x, count_in_sample: false } : x));
    const out = buildSharedQBReports({ prospects: [prospect("a", "QB"), prospect("b", "QB"), prospect("w", "WR")], plays, games: g });
    expect([...out.keys()]).toEqual(["a"]);
    expect(out.get("a")).toMatchObject({ throws: 4, onTarget: 4, games: 1 });
  });

  it("colours a box by thirds once he and five QBs have enough throws in it", () => {
    // Six QBs with 6 curls against man: 6, 5, 4, 3, 2, 1 on target. A seventh with 4 throws stays grey.
    const ids = ["q0", "q1", "q2", "q3", "q4", "q5", "thin"];
    const plays = [
      ...ids.slice(0, 6).flatMap((id, i) => times(6, (k) => qb(`${id}-g0`, { accuracy: k < 6 - i ? "on_target" : "behind" }))),
      ...times(4, () => qb("thin-g0")),
    ];
    const out = buildSharedQBReports({ prospects: ids.map((id) => prospect(id, "QB")), plays, games: games(ids) });
    const tier = (id: string) => out.get(id)!.routeRows.find((x) => x.route === "curl")!.tier;
    expect(ids.map(tier)).toEqual(["top", "top", "mid", "mid", "bot", "bot", "none"]);
    expect(out.get("q0")!.routeRows.find((x) => x.route === "curl")!.cov.man.tier).toBe("top");
    expect(out.get("q0")!.field.find((f) => f.zone === "short_left")!.tier).toBe("top");
    expect(out.get("q0")!.depthRows.find((d) => d.depth === "short")!.tier).toBe("top");
    // Nobody threw a nine: no colour.
    expect(out.get("q0")!.routeRows.find((x) => x.route === "nine")!.tier).toBe("none");
  });
});

// ── RB ───────────────────────────────────────────────────────

const rb = (game_id: string, over: Partial<RBPlay> = {}): RBPlay => ({
  game_id, formation: "gun", run_type: "inside_zone", success: true, loaded_box: false, run_stuff: false, targeted: false,
  route_type: null, was_open: null, ...over,
} as RBPlay);

describe("buildSharedRBReports", () => {
  it("counts carries by concept, formation, box and down, and what he did without the ball", () => {
    const plays = [
      ...times(6, (i) => rb("r-g0", { success: i < 4, red_zone: i === 0, third_fourth_down: false, short_yardage: i < 2 })),     // inside zone, gun, light: 4 of 6
      ...times(4, (i) => rb("r-g0", { run_type: "outside_man_gap", formation: "under_center", loaded_box: true, success: i < 1, run_stuff: i === 3 })),
      ...times(3, (i) => rb("r-g1", { run_type: "route", route_type: "flats", was_open: i < 2, targeted: i < 1, success: null })),
      rb("r-g1", { run_type: "route", route_type: null, was_open: true, targeted: true, success: null }),                          // no bucket: with the other routes
      ...times(2, (i) => rb("r-g1", { run_type: "pass_block", success: i < 1 })),
      rb("r-g1", { run_type: "run_block" }), rb("r-g1", { run_type: "decoy" }),
    ];
    const r = buildSharedRBReports({ prospects: [prospect("r", "RB")], plays, games: games(["r"], 2) }).get("r")!;
    expect(r).toMatchObject({ pos: "RB", games: 2, snaps: 18, carries: 10, success: 5, tagged: 6, pctile: null });
    const concept = (k: string) => r.conceptRows.find((x) => x.concept === k)!;
    expect(concept("inside_zone")).toMatchObject({ n: 6, open: 4, cov: { gun: { n: 6, open: 4 }, uc: { n: 0 }, loaded: { n: 0 }, light: { n: 6, open: 4 } } });
    expect(concept("outside_man_gap")).toMatchObject({ n: 4, open: 1, cov: { gun: { n: 0 }, uc: { n: 4, open: 1 }, loaded: { n: 4, open: 1 }, light: { n: 0 } } });
    expect(r.conceptRows.reduce((t, x) => t + x.n, 0)).toBe(r.carries);
    expect(r.situations.map((s) => [s.key, s.n, s.open])).toEqual([
      ["gun", 6, 4], ["pistol", 0, 0], ["uc", 4, 1], ["loaded", 4, 1], ["light", 6, 4], ["rz", 1, 1], ["third", 0, 0], ["short", 2, 2],
    ]);
    expect(r.extras.map((x) => [x.key, x.n, x.open])).toEqual([["stuffed", 10, 1], ["open", 4, 3], ["targeted", 4, 2], ["passBlock", 2, 1]]);
    expect(r.routeKinds).toEqual([
      { kind: "flats", n: 3, open: 2, targeted: 1 }, { kind: "mid_curl", n: 0, open: 0, targeted: 0 }, { kind: "big_boy_route", n: 1, open: 1, targeted: 1 },
    ]);
  });

  it("has no page for a back with no carry", () => {
    const plays = [rb("a-g0", { run_type: "route", was_open: true }), rb("b-g0")];
    const out = buildSharedRBReports({ prospects: [prospect("a", "RB"), prospect("b", "RB")], plays, games: games(["a", "b"]) });
    expect([...out.keys()]).toEqual(["b"]);
  });

  it("colours a concept by its success rate, and the mix by how much of his carries it is", () => {
    // Six backs with 6 inside-zone carries, 6 down to 1 a success, and 0, 2, 4 ... outside-zone carries beside them.
    const ids = ["r0", "r1", "r2", "r3", "r4", "r5"];
    const plays = ids.flatMap((id, i) => [
      ...times(6, (k) => rb(`${id}-g0`, { success: k < 6 - i })),
      ...times(i * 2, () => rb(`${id}-g0`, { run_type: "outside_zone" })),
    ]);
    const out = buildSharedRBReports({ prospects: ids.map((id) => prospect(id, "RB")), plays, games: games(ids) });
    const iz = (id: string) => out.get(id)!.conceptRows.find((x) => x.concept === "inside_zone")!;
    expect(ids.map((id) => iz(id).tier)).toEqual(["top", "top", "mid", "mid", "bot", "bot"]);
    // r0 runs nothing else, so inside zone is all of his carries; r5 runs it least.
    expect(iz("r0").shareTier).toBe("top");
    expect(iz("r5").shareTier).toBe("bot");
  });

  it("gives his run splits: success and yards per carry, each ranked as the report ranks it", () => {
    // Twelve backs with 16 zone carries: i of them a success, each for i yards. Man / gap: 4 carries, under the bar.
    const ids = times(12, (i) => `s${i}`);
    const plays = ids.flatMap((id, i) => [
      ...times(16, (k) => rb(`${id}-g0`, { run_type: k % 2 ? "inside_zone" : "outside_zone", success: k < i, yards: 11 - i })),
      ...times(4, () => rb(`${id}-g0`, { run_type: "inside_man_gap", yards: 5 })),
    ]);
    const prospects = ids.map((id) => prospect(id, "RB"));
    const gs = games(ids);
    const out = buildSharedRBReports({ prospects, plays, games: gs });
    const split = (id: string, key: string) => out.get(id)!.splits.find((x) => x.key === key)!;
    expect(out.get("s3")!.splits.map((x) => x.key)).toEqual(["zone", "gap", "in", "out"]);
    expect(split("s3", "zone")).toMatchObject({ n: 16, open: 3, yardCarries: 16, yards: 128 });
    // Inside: 8 of the zone carries (1 a success, 8 yards each) and the 4 man / gap carries (all a success, 5 yards each).
    expect(split("s3", "in")).toMatchObject({ n: 12, open: 5, yardCarries: 12, yards: 84 });
    // Success rises with i while yards fall: the two percentiles run opposite ways.
    expect(split("s11", "zone")).toMatchObject({ pctile: 99, ypcPctile: 1 });
    expect(split("s0", "zone")).toMatchObject({ pctile: 1, ypcPctile: 99 });
    // Under 15 carries: counted, not ranked.
    expect(split("s3", "gap")).toMatchObject({ n: 4, open: 4, yardCarries: 4, yards: 20, pctile: null, ypcPctile: null });

    const by = playsByProspect(plays, gs);
    const ranks = percentileRanks(new Map<string, OverviewPage>(ids.map((id) => [id, rbOverview(by.get(id) ?? [], {}, null, 1)])));
    for (const id of ids) {
      expect(split(id, "zone").pctile).toBe(ranks.get("ss_zone")!.get(id));
      expect(split(id, "zone").ypcPctile).toBe(ranks.get("yc_zone")!.get(id));
    }
  });

  it("leaves yards per carry empty for a back whose carries have no line", () => {
    const plays = times(5, () => rb("n-g0"));
    const r = buildSharedRBReports({ prospects: [prospect("n", "RB")], plays, games: games(["n"]) }).get("n")!;
    expect(r.splits.find((x) => x.key === "zone")).toEqual({ key: "zone", n: 5, open: 5, pctile: null, yardCarries: 0, yards: 0, ypcPctile: null });
  });
});

// ── TE ───────────────────────────────────────────────────────

const te = (game_id: string, over: Partial<TEPlay> = {}): TEPlay => ({
  game_id, positioning: "inline", play_type: "route_run", block_type: null, block_success: null, coverage: "man", route_type: "curl",
  was_open: true, ...over,
} as TEPlay);

describe("buildSharedTEReports", () => {
  it("counts routes like a WR's page, and his blocks by play, kind and defender", () => {
    const plays = [
      ...times(5, (i) => te("t-g0", { was_open: i < 3 })),                                                              // curl, man: 3 of 5
      ...times(4, (i) => te("t-g0", { route_type: "nine", coverage: "press", positioning: "slot", was_open: i < 1 })),  // press counts under man too
      ...times(3, (i) => te("t-g0", { route_type: "out", coverage: "zone", double_coverage: i < 2, was_open: i < 2 })), // a tagged double keeps its coverage
      te("t-g1", { route_type: null, coverage: null, positioning: "wide" }),                                             // no route, no coverage
      ...times(4, (i) => te("t-g1", { play_type: "run_block", block_type: "inline", block_success: i < 3, blocked_defender: i < 2 ? "dl" : null, coverage: null, route_type: null, was_open: null })),
      ...times(2, (i) => te("t-g1", { play_type: "pass_block", block_type: "movement", block_success: i < 1, blocked_defender: "lb", positioning: "wing_back", coverage: null, route_type: null, was_open: null })),
      te("t-g1", { play_type: "decoy", coverage: null, route_type: null, was_open: null }),
    ];
    const r = buildSharedTEReports({ prospects: [prospect("t", "TE")], plays, games: games(["t"], 2) }).get("t")!;
    expect(r).toMatchObject({ pos: "TE", games: 2, snaps: 20, routes: 13, open: 7, unmarked: 1, blocksTagged: 4, pctile: null });
    expect(r.coverage.map((c) => [c.key, c.n, c.open])).toEqual([["man", 9, 4], ["zone", 3, 2], ["press", 4, 1], ["double", 2, 2]]);
    const route = (k: string) => r.routeRows.find((x) => x.route === k)!;
    expect(route("nine")).toMatchObject({ n: 4, open: 1, cov: { man: { n: 4, open: 1 }, press: { n: 4, open: 1 }, zone: { n: 0 } } });
    expect(route("out")).toMatchObject({ n: 3, open: 2, cov: { zone: { n: 3, open: 2 }, double: { n: 2, open: 2 } } });
    expect(route("other")).toMatchObject({ n: 1, open: 1 });
    expect(r.routeRows.reduce((t, x) => t + x.n, 0)).toBe(r.routes);
    expect(r.blocks.map((b) => [b.key, b.n, b.open])).toEqual([
      ["all", 6, 4], ["run", 4, 3], ["pass", 2, 1], ["inline", 4, 3], ["move", 2, 1], ["dl", 2, 2], ["lb", 2, 1], ["db", 0, 0],
    ]);
    const spot = (k: string) => r.spots.find((s) => s.spot === k)!;
    expect(spot("inline")).toMatchObject({ n: 13, routes: { n: 8, open: 5 }, run: { n: 4, open: 3 }, pass: { n: 0 } });
    expect(spot("slot")).toMatchObject({ n: 4, routes: { n: 4, open: 1 } });
    expect(spot("wide")).toMatchObject({ n: 1, routes: { n: 1, open: 1 } });
    expect(spot("wing")).toMatchObject({ n: 2, pass: { n: 2, open: 1 } });
    expect(r.spots.reduce((t, s) => t + s.n, 0)).toBe(r.snaps);
  });

  it("has no page for a TE with no route charted", () => {
    const plays = [te("a-g0", { play_type: "run_block", block_success: true }), te("b-g0")];
    const out = buildSharedTEReports({ prospects: [prospect("a", "TE"), prospect("b", "TE")], plays, games: games(["a", "b"]) });
    expect([...out.keys()]).toEqual(["b"]);
  });
});

// ── The report's own percentiles ─────────────────────────────

describe("the page's percentiles are the prospect report's", () => {
  const ids = times(12, (i) => `p${i}`);
  /** `n` plays, the first `hit` of them a hit. */
  const split = <P,>(n: number, hit: number, of: (ok: boolean) => P): P[] => times(n, (k) => of(k < hit));
  const ranksOf = <P extends { game_id: string }>(plays: readonly P[], g: ReturnType<typeof games>, overview: (mine: readonly P[]) => OverviewPage) => {
    const by = playsByProspect(plays, g);
    return percentileRanks(new Map(ids.map((id) => [id, overview(by.get(id) ?? [])])));
  };

  it("QB: all throws, each coverage and each pocket", () => {
    const plays = ids.flatMap((id, i) => [
      ...split(30, 12 + i, (ok) => qb(`${id}-g0`, { accuracy: ok ? "on_target" : "high" })),
      ...split(24, 20 - i, (ok) => qb(`${id}-g0`, { coverage: "zone", pressure: "mid", accuracy: ok ? "on_target" : "low" })),
    ]);
    const g = games(ids);
    const out = buildSharedQBReports({ prospects: ids.map((id) => prospect(id, "QB")), plays, games: g });
    const ranks = ranksOf(plays, g, (mine) => qbOverview(mine, {}, null, 1));
    for (const id of ids) {
      const r = out.get(id)!;
      const sit = (k: string) => r.situations.find((s) => s.key === k)!.pctile;
      expect(r.pctile).toBe(ranks.get("ot_all")!.get(id));
      expect(sit("man")).toBe(ranks.get("ot_man")!.get(id));
      expect(sit("zone")).toBe(ranks.get("ot_zone")!.get(id));
      expect(sit("clean")).toBe(ranks.get("ot_clean")!.get(id));
      expect(sit("pressured")).toBe(ranks.get("ot_pressured")!.get(id));
    }
    expect(out.get("p11")!.situations.find((s) => s.key === "man")!.pctile).toBe(99);
    // No platform is ranked short of 10 QBs with 10 throws on it.
    expect(out.get("p0")!.situations.find((s) => s.key === "run")!.pctile).toBeNull();
  });

  it("RB: all carries, and stuffed runs, where fewer is better", () => {
    const plays = ids.flatMap((id, i) => split(30 + i, 10 + i, (ok) => rb(`${id}-g0`, { success: ok, run_stuff: !ok && i % 3 === 0 })));
    const g = games(ids);
    const out = buildSharedRBReports({ prospects: ids.map((id) => prospect(id, "RB")), plays, games: g });
    const ranks = ranksOf(plays, g, (mine) => rbOverview(mine, {}, null, 1));
    for (const id of ids) {
      const r = out.get(id)!;
      expect(r.pctile).toBe(ranks.get("sr_all")!.get(id));
      expect(r.extras.find((x) => x.key === "stuffed")!.pctile).toBe(ranks.get("stuffed")!.get(id));
    }
    // A back who is stuffed on every failed carry ranks under one who never is.
    const stuffed = (id: string) => out.get(id)!.extras.find((x) => x.key === "stuffed")!.pctile!;
    expect(stuffed("p1")).toBeGreaterThan(stuffed("p0"));
  });

  it("TE: each coverage, and each kind of block", () => {
    const plays = ids.flatMap((id, i) => [
      ...split(20, 8 + i, (ok) => te(`${id}-g0`, { was_open: ok })),
      ...split(16, 14 - i, (ok) => te(`${id}-g0`, { coverage: "zone", was_open: ok })),
      ...split(18, 6 + i, (ok) => te(`${id}-g0`, { play_type: "run_block", block_type: "inline", block_success: ok, coverage: null, route_type: null, was_open: null })),
    ]);
    const g = games(ids);
    const out = buildSharedTEReports({ prospects: ids.map((id) => prospect(id, "TE")), plays, games: g });
    const ranks = ranksOf(plays, g, (mine) => teOverview(mine, {}, null, 1));
    for (const id of ids) {
      const r = out.get(id)!;
      const cov = (k: string) => r.coverage.find((c) => c.key === k)!.pctile;
      const blk = (k: string) => r.blocks.find((b) => b.key === k)!.pctile;
      expect(cov("man")).toBe(ranks.get("te_man")!.get(id));
      expect(cov("zone")).toBe(ranks.get("te_zone")!.get(id));
      expect(blk("run")).toBe(ranks.get("bk_run")!.get(id));
      expect(blk("inline")).toBe(ranks.get("bk_inline")!.get(id));
      // 36 routes each: under the 50 an overall rank needs.
      expect(r.pctile).toBeNull();
      expect(blk("pass")).toBeNull();
    }
    expect(out.get("p11")!.coverage.find((c) => c.key === "man")!.pctile).toBe(99);
  });
});

// ── The saved report ─────────────────────────────────────────

describe("a saved QB, RB or TE page", () => {
  const built = (): SharedPlayerReport[] => [
    buildSharedQBReports({ prospects: [prospect("q", "QB")], plays: times(8, (i) => qb("q-g0", { accuracy: i < 5 ? "on_target" : "high" })), games: games(["q"]) }).get("q")!,
    buildSharedRBReports({ prospects: [prospect("r", "RB")], plays: times(8, (i) => rb("r-g0", { success: i < 5 })), games: games(["r"]) }).get("r")!,
    buildSharedTEReports({ prospects: [prospect("t", "TE")], plays: times(8, (i) => te("t-g0", { was_open: i < 5 })), games: games(["t"]) }).get("t")!,
  ];

  it("comes back from the database as it went in", () => {
    for (const r of built()) {
      const back = parseSharedPlayerReport(JSON.parse(JSON.stringify(r)));
      expect(back).toEqual(r);
      expect(sharedPlayerKey(back!)).toBe(sharedPlayerKey(r));
    }
  });

  it("reads differently once a count changes, and the same whatever order its keys were saved in", () => {
    const [q] = built();
    if (q.pos !== "QB") throw new Error("expected the QB's page");
    expect(sharedPlayerKey({ ...q, onTarget: q.onTarget - 1 })).not.toBe(sharedPlayerKey(q));
    const shuffled = Object.fromEntries(Object.entries(q).reverse()) as SharedPlayerReport;
    expect(sharedPlayerKey(shuffled)).toBe(sharedPlayerKey(q));
  });

  it("isn't a page without its rows, and a bad field can't break it", () => {
    expect(parseSharedPlayerReport({ name: "A", pos: "QB" })).toBeNull();
    expect(parseSharedPlayerReport({ name: "A", pos: "RB", situations: [] })).toBeNull();
    expect(parseSharedPlayerReport({ name: "A", pos: "TE", routeRows: [] })).toBeNull();
    const q = parseSharedPlayerReport({
      name: "A", pos: "QB", throws: 10, onTarget: 40, pctile: 300,
      routeRows: [{ route: "curl", n: 4, open: 9, tier: "purple", cov: { man: { n: 2, open: 1, tier: "top" } } }, "x"],
      situations: [{ key: "man", n: 3, open: 2, pctile: 0 }, { key: "blitz", n: 1 }],
    })!;
    if (q.pos !== "QB") throw new Error("expected a QB's page");
    expect(q).toMatchObject({ throws: 10, onTarget: 10, pctile: 99, noDepth: 0, games: 0 });
    expect(q.routeRows).toHaveLength(SHARED_ROUTES.length);
    expect(q.routeRows.find((x) => x.route === "curl")).toMatchObject({ n: 4, open: 4, tier: "none", cov: { man: { n: 2, open: 1, tier: "top" }, pressured: { n: 0, open: 0, tier: "none" } } });
    expect(q.situations.map((s) => s.key)).toEqual(["man", "zone", "clean", "pressured", "on", "off", "run"]);
    expect(q.situations[0].pctile).toBe(1);
    expect(q.depthRows.map((d) => d.depth)).toEqual(["short", "mid", "deep"]);
    expect(q.field).toHaveLength(9);

    const r = parseSharedPlayerReport({ name: "B", pos: "RB", carries: 5, success: 9, conceptRows: [{ concept: "inside_zone", n: 5, open: 3 }, { concept: "wildcat" }], situations: [] })!;
    if (r.pos !== "RB") throw new Error("expected an RB's page");
    expect(r).toMatchObject({ carries: 5, success: 5, snaps: 0, tagged: 0 });
    expect(r.conceptRows.map((c) => c.concept)).toEqual(["inside_zone", "outside_zone", "inside_man_gap", "outside_man_gap"]);
    expect(r.extras.map((x) => x.key)).toEqual(["stuffed", "open", "targeted", "passBlock"]);
    expect(r.routeKinds.map((k) => k.kind)).toEqual(["flats", "mid_curl", "big_boy_route"]);
    // A page saved before the run splits: every split reads empty (the card is left off).
    expect(r.splits).toEqual(["zone", "gap", "in", "out"].map((key) => ({ key, n: 0, open: 0, pctile: null, yardCarries: 0, yards: 0, ypcPctile: null })));
    const withSplits = parseSharedPlayerReport({
      name: "B", pos: "RB", carries: 30, success: 12, conceptRows: [], situations: [],
      splits: [
        { key: "zone", n: 20, open: 44, pctile: 150, yardCarries: 25, yards: -7.4, ypcPctile: 0 },
        { key: "in", n: 10, open: 4, yardCarries: 0, yards: 40, ypcPctile: 80 }, { key: "loaded", n: 9 }, "x",
      ],
    })!;
    if (withSplits.pos !== "RB") throw new Error("expected an RB's page");
    expect(withSplits.splits).toEqual([
      { key: "zone", n: 20, open: 20, pctile: 99, yardCarries: 20, yards: -7, ypcPctile: 1 },
      { key: "gap", n: 0, open: 0, pctile: null, yardCarries: 0, yards: 0, ypcPctile: null },
      // No carry with yards: no yards and no rank, whatever was saved.
      { key: "in", n: 10, open: 4, pctile: null, yardCarries: 0, yards: 0, ypcPctile: null },
      { key: "out", n: 0, open: 0, pctile: null, yardCarries: 0, yards: 0, ypcPctile: null },
    ]);

    const t = parseSharedPlayerReport({ name: "C", pos: "TE", routes: 5, open: 3, routeRows: [], coverage: [] })!;
    if (t.pos !== "TE") throw new Error("expected a TE's page");
    expect(t.blocks.map((b) => b.key)).toEqual(["all", "run", "pass", "inline", "move", "dl", "lb", "db"]);
    expect(t.spots.map((s) => s.spot)).toEqual(["inline", "slot", "wide", "wing"]);
  });
});
