import { describe, it, expect } from "vitest";
import type { ProspectWithStats, QBPlay, RBPlay, ScoutingGame, TEPlay } from "../../../lib/types";
import {
  ordinal, overviewPagesFor, percentileRanks, pffSource, qbOverview, rbOverview, teOverview, wrOverview,
  PERCENTILE_MIN_POOL, RB_SPLIT_MIN_CARRIES, type OverviewPage, type OverviewStat,
} from "../../../lib/scouting/overviewStats";

const stat = (page: OverviewPage, key: string): OverviewStat | undefined =>
  [...page.main, ...page.columns].flatMap((s) => s.stats).find((s) => s.key === key);
const section = (page: OverviewPage, key: string) => [...page.main, ...page.columns].find((s) => s.key === key);

const cvg = (count: number, open: number) => ({ count, open, catches: 0 });
const wr = (id: string, extra: Partial<ProspectWithStats> = {}) =>
  ({
    id, name: id, position: "WR", draft_class_year: 2027,
    total_games: 9, total_snaps: 486, total_routes: 352,
    targets: 80, catches: 60, drops: 4, contested: 10, contested_catches: 6,
    has_charted_open_data: true,
    coverage_stats: { man: cvg(110, 67), press: cvg(36, 17), zone: cvg(196, 137), double: cvg(10, 4) },
    lined_up: null,
    ...extra,
  }) as ProspectWithStats;

const PFF = {
  pff_g: 9, pff_routes: 348, pff_tgt: 84, pff_rec: 61, pff_drops: 3, pff_catchable: 64,
  pff_recyds: 943, pff_yprr: 2.71, pff_radot: 12.8, pff_ctgt: 16, pff_crec: 9,
  pff_wide_pct: 61, pff_slot_pct: 39, pff_align_n: 400,
};

describe("percentileRanks", () => {
  const pageWith = (v: number | null, n = 100, dir: 1 | -1 = 1): OverviewPage => ({
    meta: [], columns: [],
    main: [{ key: "s", title: "S", size: "lg", stats: [{ key: "x", label: "X", value: v, fmt: "pct0", tone: "chart", dir, n, minN: 20, tooltip: "" }] }],
  });

  it("ranks each prospect against the rest, best 99 and worst 1", () => {
    const pages = new Map<string, OverviewPage>(Array.from({ length: 10 }, (_, i) => [`p${i + 1}`, pageWith(i + 1)] as const));
    const r = percentileRanks(pages).get("x")!;
    expect(r.get("p10")).toBe(99);
    expect(r.get("p1")).toBe(1);
    expect(r.get("p5")).toBe(44); // better than 4 of the other 9
  });

  it("flips for lower-is-better and splits ties", () => {
    const pages = new Map<string, OverviewPage>(Array.from({ length: 10 }, (_, i) => [`p${i}`, pageWith(i < 2 ? 0 : i, 100, -1)] as const));
    const r = percentileRanks(pages).get("x")!;
    expect(r.get("p9")).toBe(1); // highest value is worst
    // p0 and p1 tie for best: each beats the other 8 and splits the tie.
    expect(r.get("p0")).toBe(Math.round((8 + 0.5) / 9 * 100));
  });

  // User 10/16: Jadan Baugh, 0 fumbles on 196 touches, read 71st — the raw rate tied him with
  // every clean back, down to 0 of 30. The real RB pool that day (fumbles / touches, 25+ touches).
  describe("rare-event shares rank on a sample-adjusted rate", () => {
    const RB_FUMBLES: [string, number, number][] = [
      ["baugh", 0, 196], ["fletcher", 0, 108], ["martin", 0, 97], ["raymond", 0, 94], ["hawkins", 0, 87],
      ["wisner", 0, 86], ["johnson", 0, 82], ["allen", 0, 79], ["black", 0, 76], ["randall", 0, 74],
      ["singleton", 0, 73], ["love", 0, 63], ["taylor", 0, 61], ["washingtonM", 0, 55], ["frazier", 0, 50],
      ["durham", 0, 47], ["jones", 0, 46], ["knight", 0, 34], ["miller", 0, 33], ["payne", 0, 30], ["cobb", 0, 30],
      ["haynes", 1, 110], ["price", 1, 77], ["smothers", 1, 73], ["hardy", 1, 69], ["coleman", 1, 64],
      ["hughes", 1, 63], ["washingtonB", 1, 61], ["cook", 1, 53], ["henry", 1, 50], ["brownI", 1, 33],
      ["lacy", 2, 135], ["jordan", 2, 41], ["claiborne", 3, 91], ["brownR", 3, 67],
    ];
    const fumblePage = (fum: number, touches: number): OverviewPage => ({
      meta: [], columns: [],
      main: [{ key: "s", title: "S", size: "lg", stats: [{
        key: "fum", label: "Fumbles", value: (fum / touches) * 100, fmt: "pct1", tone: "pff",
        dir: -1, n: touches, minN: 25, tooltip: "", rare: { chances: touches },
      }] }],
    });
    const ranks = () => percentileRanks(new Map(RB_FUMBLES.map(([id, f, t]) => [id, fumblePage(f, t)] as const))).get("fum")!;

    it("puts the biggest clean sample first", () => {
      expect(ranks().get("baugh")).toBe(99);
    });

    it("orders clean backs by sample, every one above every back who fumbled", () => {
      const r = ranks();
      expect(r.get("baugh")!).toBeGreaterThan(r.get("fletcher")!);
      expect(r.get("fletcher")!).toBeGreaterThan(r.get("cobb")!);
      expect(r.get("payne")).toBe(r.get("cobb")); // same 0 of 30 still ties
      const worstClean = Math.min(...RB_FUMBLES.filter(([, f]) => f === 0).map(([id]) => r.get(id)!));
      const bestFumbler = Math.max(...RB_FUMBLES.filter(([, f]) => f > 0).map(([id]) => r.get(id)!));
      expect(worstClean).toBeGreaterThan(bestFumbler);
    });

    it("weighs the sample behind a fumble: 1 of 110 beats 1 of 33", () => {
      const r = ranks();
      expect(r.get("haynes")!).toBeGreaterThan(r.get("brownI")!);
    });

    it("leaves a higher-is-better share on its raw rate", () => {
      const pages = new Map<string, OverviewPage>(Array.from({ length: 10 }, (_, i) => [`p${i}`, pageWith(i < 2 ? 50 : i, i === 0 ? 300 : 30)] as const));
      const r = percentileRanks(pages).get("x")!;
      expect(r.get("p0")).toBe(r.get("p1")); // same rate, different samples: still a tie
    });
  });

  it("leaves out thin samples, and ranks nothing until the pool is big enough", () => {
    const pages = new Map<string, OverviewPage>(Array.from({ length: PERCENTILE_MIN_POOL }, (_, i) => [`p${i}`, pageWith(i, i === 0 ? 5 : 100)] as const));
    expect(percentileRanks(pages).has("x")).toBe(false); // one is under minN → 9 qualify
    pages.set("extra", pageWith(50));
    expect(percentileRanks(pages).get("x")!.has("p0")).toBe(false);
  });
});

describe("ordinal", () => {
  it("writes English ordinals", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 99].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "99th"]);
  });
});

describe("pffSource", () => {
  it("names the games PFF covers", () => {
    expect(pffSource({ games: 9, charted: 9 })).toBe("PFF, over the 9 charted games");
    expect(pffSource({ games: 7, charted: 9 })).toContain("7 of his 9 charted games");
  });
});

describe("wrOverview", () => {
  it("folds press into man and takes the open rates from the charting", () => {
    const page = wrOverview(wr("a"), PFF, { games: 9, charted: 9 });
    expect(stat(page, "cv_man")).toMatchObject({ value: (84 / 146) * 100, detail: "84 / 146", note: "(incl. press)" });
    expect(stat(page, "cv_press")).toMatchObject({ detail: "17 / 36" });
  });

  it("takes target data from PFF, matching PFF's own numbers", () => {
    const page = wrOverview(wr("a"), PFF, { games: 9, charted: 9 });
    expect(stat(page, "tprr")).toMatchObject({ value: (84 / 348) * 100, detail: "84 / 348", tone: "pff" });
    expect(stat(page, "drop")).toMatchObject({ dir: -1, detail: "3 / 64 catchable" });
    expect(stat(page, "yprr")).toMatchObject({ value: 2.71, detail: "943 yds / 348" });
    expect(stat(page, "cc")).toMatchObject({ detail: "9 / 16", tone: "pff" });
  });

  it("falls back to the charted counts without PFF, and drops what only PFF has", () => {
    const page = wrOverview(wr("a"), {}, null);
    expect(stat(page, "tprr")).toMatchObject({ value: (80 / 352) * 100, tone: "chart" });
    expect(stat(page, "tprr")!.tooltip).toContain("no PFF stats");
    expect(stat(page, "yprr")).toBeUndefined();
    expect(stat(page, "cc")).toMatchObject({ detail: "6 / 10", tone: "chart" });
  });

  it("reads alignment from the in-app charting, else PFF's wide / slot split", () => {
    const lined_up = { snaps: 486, slot_on: 4, slot_off: 186, left_on: 120, left_off: 65, right_on: 90, right_off: 12, backfield: 9 };
    const inApp = wrOverview(wr("a", { lined_up }), PFF, null);
    expect(stat(inApp, "al_left")).toMatchObject({ detail: "185 / 486" });
    expect(stat(inApp, "dp_on")).toMatchObject({ detail: "214 / 486" });
    expect(stat(inApp, "dp_off")).toMatchObject({ detail: "272 / 486" });

    const imported = wrOverview(wr("a"), PFF, null);
    expect(stat(imported, "al_wide")).toMatchObject({ value: 61, tone: "pff" });
    expect(section(imported, "depth")).toBeUndefined();
  });

  it("shows no open rates without open data charted", () => {
    expect(stat(wrOverview(wr("a", { has_charted_open_data: false }), PFF, null), "cv_zone")!.value).toBeNull();
  });
});

describe("qbOverview", () => {
  const throwPlay = (accuracy: QBPlay["accuracy"], extra: Partial<QBPlay> = {}) =>
    ({ play_type: "pass", timing: "first_option", accuracy, depth_zone: "short_left", coverage: "man", pressure: "clean", platform: "on_platform", ...extra }) as QBPlay;
  const plays = [
    throwPlay("on_target"),
    throwPlay("high", { depth_zone: "deep_center", coverage: "zone", pressure: "mid" }),
    throwPlay("on_target", { depth_zone: "mid_right", platform: "on_the_run" }),
    throwPlay("tipped_ball"),
    throwPlay(null),
    throwPlay("on_target", { timing: "scramble" }),
    { play_type: "run", run_success: true } as QBPlay,
    { play_type: "run", run_success: false } as QBPlay,
  ];

  it("grades thrown balls with accuracy charted, tipped left out", () => {
    const page = qbOverview(plays, {}, null, 2);
    expect(stat(page, "ot_all")).toMatchObject({ detail: "2 / 3" });
    expect(stat(page, "ot_deep")).toMatchObject({ detail: "0 / 1" });
    expect(stat(page, "ot_pressured")).toMatchObject({ detail: "0 / 1" });
    expect(stat(page, "pl_run")).toMatchObject({ detail: "on target · 1 / 1" });
    expect(stat(page, "run_succ")).toMatchObject({ detail: "1 / 2 tagged runs" });
    expect(page.meta).toEqual(["2 games", "8 plays", "3 graded throws"]);
  });

  it("adds the PFF passing numbers only when there are some", () => {
    expect(section(qbOverview(plays, {}, null, 2), "passing")).toBeUndefined();
    const page = qbOverview(plays, { pff_g: 2, pff_twp: 2, pff_all_db: 80, pff_sk: 3, pff_prf: 20 }, null, 2);
    expect(stat(page, "twp")).toMatchObject({ dir: -1, detail: "2 / 80 dropbacks" });
    expect(stat(page, "p2s")).toMatchObject({ detail: "3 / 20 pressures" });
  });

  it("shows style and pocket: charted reads and RPO always, PFF's full seasons once stored (2026-11-10)", () => {
    const withRpo = [...plays, throwPlay("on_target", { play_type: "rpo", timing: "second_option" }), throwPlay("on_target", { timing: "checkdown", play_action: true })];
    const charted = qbOverview(withRpo, {}, null, 2);
    // Throws from a read: 5 first option (tipped and ungraded ones included), 1 second option, 1 checkdown; the scramble has no read.
    expect(stat(charted, "reads")).toMatchObject({ dir: 1, detail: "2 / 7 throws from a read" });
    expect(stat(charted, "rpo")).toMatchObject({ dir: 0, detail: "1 / 8" });
    expect(stat(charted, "pa")).toMatchObject({ detail: "1 / 1" });
    expect(stat(charted, "fs_mid10")).toBeUndefined();
    const zone = (attempts: number, aimed = attempts, accuracy = 70) => ({ attempts, share: 0, aimed, accuracy });
    const zones = Object.fromEntries(["left", "center", "right"].flatMap((s) => ["behind_los", "short", "medium", "deep"].map((b) => [`${s}_${b}`, zone(10)])));
    const full = {
      seasons: [2024, 2025], teams: "A 2024 · B 2025", attempts: 120, dropbacks: 150, ttt: 2.61, adot: 8.4,
      sacks: 9, pressures: 45, scrambles: 6, behindLos: 25, deep: 25, middle: null,
      middleRaw: { middle: 20, pastLos: 90 }, zones, pocket: null,
    };
    const page = qbOverview(withRpo, {}, null, 2, full);
    expect(stat(page, "fs_mid10")).toMatchObject({ dir: 1, detail: "20 / 90 past the line" });
    expect(stat(page, "fs_mid10")!.value).toBeCloseTo((100 * 20) / 90, 9);
    expect(stat(page, "fs_ttt")).toMatchObject({ value: 2.61, dir: 0 });
    expect(stat(page, "fs_behind")).toMatchObject({ detail: "30 / 120" });
    expect(stat(page, "fs_sack")).toMatchObject({ dir: -1, detail: "9 / 150 dropbacks" });
    expect(stat(page, "fs_p2s")).toMatchObject({ detail: "9 / 45 pressures" });
    expect(section(page, "style")!.title).toContain("2024–2025");
    expect(section(page, "style3")).toBeUndefined();
    // Time in the pocket (migration 093), once imported.
    const pocket = {
      seasons: [2025], dropbacks: 300, held: 150, heldPct: 50, sacks: 12, heldSacks: 9, timeToSack: 3.6,
      scrambles: 10, timeToScramble: 5.2, quickAccuracy: 82, heldAccuracy: 61, quickAimed: 140, heldAimed: 90,
    };
    const withPocket = qbOverview(withRpo, {}, null, 2, { ...full, pocket });
    expect(stat(withPocket, "tp_held")).toMatchObject({ dir: 0, detail: "150 / 300 dropbacks", value: 50 });
    expect(stat(withPocket, "tp_sack_t")).toMatchObject({ value: 3.6, detail: "average over 12 sacks" });
    expect(stat(withPocket, "tp_held_sk")).toMatchObject({ dir: -1, detail: "9 / 150 held dropbacks" });
    expect(stat(withPocket, "tp_acc_h")).toMatchObject({ value: 61, detail: "90 aimed" });
  });
});

describe("rbOverview run splits (2026-12-30)", () => {
  const run = (run_type: RBPlay["run_type"], success: boolean, yards: number | null) =>
    ({ run_type, success, yards, formation: "gun", explosive_play: false, broken_tackle: false, run_stuff: false, loaded_box: false }) as RBPlay;
  const plays = [
    run("inside_zone", true, 6), run("inside_zone", false, 1), run("outside_zone", true, 20),
    run("inside_man_gap", true, 4), run("outside_man_gap", false, -2),
    run("outside_man_gap", true, null), // no line: in the success rate, not in the yards
    { run_type: "pass_block", success: true } as RBPlay,
  ];

  it("pairs the four run types into scheme and direction, with a success rate each", () => {
    const page = rbOverview(plays, {}, null, 1);
    expect(section(page, "splits")!.stats.map((s) => s.label)).toEqual(["Zone", "Man / gap", "Inside", "Outside"]);
    expect(stat(page, "ss_zone")).toMatchObject({ detail: "2 / 3", minN: RB_SPLIT_MIN_CARRIES, dir: 1 });
    expect(stat(page, "ss_gap")).toMatchObject({ detail: "2 / 3" });
    expect(stat(page, "ss_in")).toMatchObject({ detail: "2 / 3" });
    expect(stat(page, "ss_out")).toMatchObject({ detail: "2 / 3" });
  });

  it("gives each split its yards per carry over the carries that have their yards", () => {
    const page = rbOverview(plays, {}, null, 1);
    expect(stat(page, "yc_zone")).toMatchObject({ value: 9, n: 3, detail: "27 yds / 3", unit: " Y/C", minN: RB_SPLIT_MIN_CARRIES, dir: 1 });
    expect(stat(page, "yc_gap")).toMatchObject({ value: 1, n: 2, detail: "2 yds / 2" });
    expect(stat(page, "yc_in")).toMatchObject({ value: 11 / 3, n: 3 });
    expect(stat(page, "yc_out")).toMatchObject({ value: 9, n: 2, detail: "18 yds / 2" });
  });

  it("ranks a split from 15 carries, his number", () => {
    expect(RB_SPLIT_MIN_CARRIES).toBe(15);
    const zone = (n: number, yards: number) => Array.from({ length: n }, () => run("inside_zone", true, yards));
    const pages = new Map<string, OverviewPage>();
    for (let i = 0; i < PERCENTILE_MIN_POOL; i++) pages.set(`rb${i}`, rbOverview(zone(15, i), {}, null, 1));
    pages.set("thin", rbOverview(zone(14, 50), {}, null, 1));
    const ranks = percentileRanks(pages).get("yc_zone")!;
    expect(ranks.get(`rb${PERCENTILE_MIN_POOL - 1}`)).toBe(99);
    expect(ranks.get("rb0")).toBe(1);
    expect(ranks.has("thin")).toBe(false);
  });

  it("leaves the yards row off until a carry has its yards, and has no loaded-box split", () => {
    const page = rbOverview(plays.map((pl) => ({ ...pl, yards: null })), {}, null, 1);
    expect(section(page, "splits_ypc")).toBeUndefined();
    expect(section(page, "splits")).toBeDefined();
    const keys = [...rbOverview(plays, {}, null, 1).main].flatMap((s) => s.stats.map((x) => x.key));
    expect(keys.filter((k) => k.startsWith("yc_") || k.startsWith("ss_"))).toEqual(["ss_zone", "ss_gap", "ss_in", "ss_out", "yc_zone", "yc_gap", "yc_in", "yc_out"]);
  });
});

describe("rbOverview", () => {
  const run = (run_type: RBPlay["run_type"], success: boolean, extra: Partial<RBPlay> = {}) =>
    ({ run_type, success, formation: "gun", explosive_play: false, broken_tackle: false, run_stuff: false, loaded_box: false, ...extra }) as RBPlay;
  const plays = [
    run("inside_zone", true), run("inside_zone", false, { run_stuff: true }), run("outside_man_gap", true, { explosive_play: true }),
    run("pass_block", true), run("pass_block", false),
    { run_type: "route", was_open: true, targeted: true } as RBPlay,
  ];

  it("counts only designed carries as runs", () => {
    const page = rbOverview(plays, {}, null, 1);
    expect(stat(page, "sr_iz")).toMatchObject({ detail: "1 / 2" });
    expect(stat(page, "sr_all")).toMatchObject({ detail: "2 / 3" });
    expect(stat(page, "stuffed")).toMatchObject({ dir: -1, detail: "1 / 3" });
    expect(stat(page, "pb_won")).toMatchObject({ detail: "1 / 2" });
    expect(stat(page, "rb_open")).toMatchObject({ detail: "1 / 1 routes" });
    expect(page.meta).toEqual(["1 game", "6 snaps", "3 carries"]);
  });

  it("marks the lower-is-better shares as rare-event ranks, and only those", () => {
    const page = rbOverview(plays, { pff_g: 1, pff_fum: 0, pff_touches: 40, pff_drops: 1, pff_catchable: 12, pff_car: 30, pff_10p: 3 }, null, 1);
    expect(stat(page, "fum")).toMatchObject({ dir: -1, rare: { chances: 40 }, detail: "0 / 40 touches" });
    expect(stat(page, "stuffed")).toMatchObject({ dir: -1, rare: { chances: 3 } });
    expect(stat(page, "sr_all")?.rare).toBeUndefined();
  });
});

describe("teOverview", () => {
  const route = (coverage: TEPlay["coverage"], was_open: boolean) => ({ play_type: "route_run", coverage, was_open, positioning: "slot" }) as TEPlay;
  const block = (play_type: TEPlay["play_type"], block_type: TEPlay["block_type"], block_success: boolean) =>
    ({ play_type, block_type, block_success, positioning: "inline" }) as TEPlay;

  it("folds press into man and splits block wins by kind", () => {
    const plays = [route("man", true), route("press", false), route("zone", true), block("run_block", "inline", true), block("pass_block", "movement", false)];
    const page = teOverview(plays, {}, null, 1);
    expect(stat(page, "te_man")).toMatchObject({ detail: "1 / 2" });
    expect(stat(page, "bk_run")).toMatchObject({ detail: "1 / 1" });
    expect(stat(page, "bk_move")).toMatchObject({ detail: "0 / 1" });
    expect(stat(page, "te_inline")).toMatchObject({ detail: "2 / 5" });
  });
});

describe("overviewPagesFor", () => {
  it("builds the page of everyone at the prospect's position, and nothing for an unknown id", () => {
    const prospects = [wr("a"), wr("b"), { ...wr("q"), position: "QB" } as ProspectWithStats];
    const base = { prospects, games: [] as ScoutingGame[], qbPlays: [], rbPlays: [], tePlays: [], pffVals: new Map(), pffGames: new Map() };
    expect([...overviewPagesFor({ ...base, prospectId: "a" }).keys()]).toEqual(["a", "b"]);
    expect(overviewPagesFor({ ...base, prospectId: "zzz" }).size).toBe(0);
  });
});
