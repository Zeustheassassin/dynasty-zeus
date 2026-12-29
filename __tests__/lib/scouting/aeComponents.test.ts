import { describe, it, expect } from "vitest";
import { bandAdder, countStat, formatRate, type CountStatDef, type GameCount } from "@/lib/scouting/countComponents";
import { PFF_COMPONENTS, PFF_COMPONENT_WEIGHTS, pffGameCounts } from "@/lib/scouting/pffComponents";
import { CHARTED_COMPONENTS, CHARTED_COMPONENT_WEIGHTS, RB_BLOCKING, RB_STUFF, RB_STUFF_BANDS, chartedGameCounts, rbEvenedBlocks, rbPassBlock } from "@/lib/scouting/chartedComponents";
import { rbEvenedStuffs } from "@/lib/scouting/aboveExpected";
import { RB_FULL_TRUST } from "@/lib/scouting/aeComposite";
import { TAG_COMPONENTS, TAG_COMPONENT_WEIGHTS, TAG_STAT_FLOOR, tagStatReps, tagStatValues, tagGameCounts } from "@/lib/scouting/tagStats";
import { buildComponents, componentWeight, COMPONENT_SPREAD_FLOOR } from "@/lib/scouting/aeComponents";
import { SEASON_DECAY } from "@/lib/scouting/seasonWeight";
import type { PffGameRow } from "@/lib/pff/stats";
import type { QBPlay, RBPlay, ScoutingGame, TEPlay } from "@/lib/types";
import type { OpponentTier } from "@/lib/scouting/opponentTier";

const def = (over: Partial<CountStatDef> = {}): CountStatDef => ({
  key: "k", label: "K%", source: "pff", pos: "WR", dir: 1, scale: 100, unit: "tries", floor: 10, suffix: "%", description: "", ...over,
});
const game = (id: string, prospect_id: string, season_year = 2025, extra: Partial<ScoutingGame> = {}): ScoutingGame =>
  ({ id, prospect_id, season_year, created_at: "2026-06-01T00:00:00Z", pff_game_id: 100, pff_match_status: "auto", ...extra }) as ScoutingGame;

describe("countStat", () => {
  it("rates from summed counts, season-weighted, under the floor null", () => {
    const games = [game("a1", "A", 2025), game("a2", "A", 2024), game("b1", "B")];
    const counts: GameCount[] = [
      { prospectId: "A", gameId: "a1", num: 5, den: 10 },
      { prospectId: "A", gameId: "a2", num: 1, den: 10 },
      { prospectId: "B", gameId: "b1", num: 2, den: 5 },
    ];
    const r = countStat(def(), counts, games);
    const w = SEASON_DECAY;
    expect((r.samples.get("A") as { rate: number }).rate).toBeCloseTo(100 * (5 + w * 1) / (10 + w * 10), 9);
    expect(r.samples.get("B")).toBeNull(); // 5 tries < floor 10
    expect(r.poolRate).toBeCloseTo(100 * 8 / 25, 9);
  });

  it("measures noise from how each player's games scatter around his own rate", () => {
    // Every game exactly at the player's rate → no dispersion.
    const flat = countStat(def({ floor: 1 }), [
      { prospectId: "A", gameId: "a1", num: 3, den: 10 }, { prospectId: "A", gameId: "a2", num: 6, den: 20 },
    ], [game("a1", "A"), game("a2", "A")]);
    expect(flat.dispersion).toBeCloseTo(0, 12);
    const noisy = countStat(def({ floor: 1 }), [
      { prospectId: "A", gameId: "a1", num: 9, den: 10 }, { prospectId: "A", gameId: "a2", num: 1, den: 10 },
    ], [game("a1", "A"), game("a2", "A")]);
    expect(noisy.dispersion!).toBeGreaterThan(0.5);
    // v = φ / D for one season, in display units (×100²).
    expect(noisy.samples.get("A")!.variance).toBeCloseTo((noisy.dispersion! / 20) * 1e4, 6);
  });

  it("orients a lower-is-better stat so higher is better, keeping the rate as shown", () => {
    const r = countStat(def({ dir: -1, floor: 1 }), [{ prospectId: "A", gameId: "a1", num: 1, den: 10 }, { prospectId: "A", gameId: "a2", num: 1, den: 10 }], [game("a1", "A"), game("a2", "A")]);
    const s = r.samples.get("A")!;
    expect(s.rate).toBeCloseTo(10, 9);
    expect(s.ae).toBeCloseTo(-10, 9);
  });

  it("takes the within-player lift vs weaker opponents back out", () => {
    // Six prospects, each 50% vs P4 and 80% vs G5.
    const games: ScoutingGame[] = [];
    const counts: GameCount[] = [];
    const tiers = new Map<string, OpponentTier>();
    for (let k = 0; k < 6; k++) {
      for (const [g, tier, num] of [[`p${k}`, "P4", 50], [`p${k}b`, "P4", 50], [`g${k}`, "G5", 80]] as const) {
        games.push(game(g, `X${k}`)); counts.push({ prospectId: `X${k}`, gameId: g, num, den: 100 }); tiers.set(g, tier);
      }
    }
    const r = countStat(def({ floor: 1 }), counts, games, tiers);
    expect(r.measured).toBe(true);
    expect(r.effects.G5).toBeGreaterThan(0.1);
    const s = r.samples.get("X0")!;
    expect(s.rawAe).toBeCloseTo(60, 9);
    expect(s.ae).toBeLessThan(60);
  });

  it("formats rates by their unit", () => {
    expect(formatRate(def(), 6.12)).toBe("6.1%");
    expect(formatRate(def({ scale: 1, suffix: " yds/route" }), 2.456)).toBe("2.46 yds/route");
  });
});

describe("the component lists", () => {
  it("keep PFF to what the user doesn't chart (no skill counted twice)", () => {
    const pff = PFF_COMPONENTS.map((d) => d.key);
    for (const doubled of ["pff_qb_p2s", "pff_rb_15p", "pff_rb_pr", "pff_wr_drop", "pff_te_pr"]) expect(pff).not.toContain(doubled);
    expect(CHARTED_COMPONENTS.map((d) => d.key)).toEqual(expect.arrayContaining(["ch_qb_p2s", "ch_rb_pb", "ch_wr_drop"]));
  });

  it("score WR / TE contested catches and missed tackles after the catch from PFF, not the old charting (2026-11-10)", () => {
    expect(CHARTED_COMPONENTS.map((d) => d.key)).not.toContain("ch_wr_cc");
    expect(TAG_COMPONENTS.map((d) => d.key)).not.toContain("tag_wr_btac");
    expect(PFF_COMPONENTS.map((d) => d.key)).toEqual(expect.arrayContaining(["pff_wr_cc", "pff_wr_mtf", "pff_te_cc", "pff_te_mtf"]));
    // The tag's and the charted CC%'s weights moved over; TE got the same.
    expect(TAG_COMPONENT_WEIGHTS.tag_wr_btac).toBeUndefined();
    expect(CHARTED_COMPONENT_WEIGHTS.ch_wr_cc).toBeUndefined();
    expect(componentWeight("pff_wr_cc")).toBe(0.1);
    expect(componentWeight("pff_te_mtf")).toBe(0.05);
  });

  it("score RB broken tackles and explosive runs from PFF, not the old charted buttons (2026-10-07)", () => {
    const charted = CHARTED_COMPONENTS.map((d) => d.key);
    expect(charted).not.toContain("ch_rb_btk");
    expect(charted).not.toContain("ch_rb_expl");
    expect(PFF_COMPONENTS.map((d) => d.key)).toEqual(expect.arrayContaining(["pff_rb_mtf", "pff_rb_10p", "pff_rb_15of10", "pff_qb_fum", "pff_rb_fum", "pff_wr_fum", "pff_te_fum"]));
    expect(TAG_COMPONENTS.map((d) => d.key)).not.toContain("tag_rb_cfb");
  });

  it("carry the user's approved weights (2026-10-05, RB swap and fumbles 2026-10-07)", () => {
    expect(PFF_COMPONENT_WEIGHTS).toEqual({
      pff_btt: 0.4, pff_twp: 0.4, pff_qb_ypc: 0.3, pff_qb_fum: 0.05,
      pff_rb_yco: 0.3, pff_rb_mtf: 0.3, pff_rb_10p: 0.2, pff_rb_15of10: 0.05, pff_rb_yprr: 0.2, pff_rb_fum: 0.2,
      pff_wr_yprr: 0.5, pff_wr_yac: 0.2, pff_wr_cc: 0.1, pff_wr_mtf: 0.05, pff_wr_fum: 0, pff_wr_rbg: 0,
      pff_te_yprr: 0.5, pff_te_cc: 0.1, pff_te_mtf: 0.05, pff_te_fum: 0,
    });
    // RB blocking counts through field time, not as a weighted share (2026-11-18).
    expect(CHARTED_COMPONENT_WEIGHTS.ch_rb_pb).toBe(0);
    // RB run stuffs count by the user's table, as drawn (2026-12-29).
    expect(CHARTED_COMPONENT_WEIGHTS.ch_rb_stuff).toBe(1);
    // QB reads and throw difficulty (the user's picks, 2026-11-10).
    expect(CHARTED_COMPONENT_WEIGHTS).toMatchObject({ ch_qb_p2s: 0.2, ch_qb_reads: 0.2, ch_qb_diff: 0.2 });
    expect(CHARTED_COMPONENTS.filter((d) => d.pos === "QB").map((d) => d.key)).toEqual(["ch_qb_p2s", "ch_qb_reads", "ch_qb_diff"]);
    expect(TAG_COMPONENT_WEIGHTS.tag_wr_press).toBe(0.15);
    // QB-fault sacks are shown, not scored: the charted sacks already score sacks.
    expect(TAG_COMPONENTS.map((d) => d.key)).not.toContain("tag_qb_qbsack");
    expect(componentWeight("pff_btt", { pff_btt: 0 })).toBe(0);
    expect(COMPONENT_SPREAD_FLOOR).toBe(0.5);
  });
});

const pffRow = (game_id: string, prospect_id: string, over: Partial<PffGameRow>): PffGameRow =>
  ({ game_id, prospect_id, pff_game_id: 100, season: 2025, week: 1, ...over }) as PffGameRow;

describe("per-game counts", () => {
  it("PFF: only games still linked to the PFF game the row is for", () => {
    const yprr = PFF_COMPONENTS.find((d) => d.key === "pff_wr_yprr")!;
    const games = [game("g1", "W"), game("g2", "W", 2025, { pff_game_id: 999 }), game("g3", "W", 2025, { pff_match_status: "review" })];
    const rows = ["g1", "g2", "g3"].map((g) => pffRow(g, "W", { rec_yards: 50, routes: 25 }));
    const c = pffGameCounts(yprr, games, rows, () => "WR");
    expect(c).toEqual([{ prospectId: "W", gameId: "g1", num: 50, den: 25 }]);
    expect(pffGameCounts(yprr, games, rows, () => "RB")).toEqual([]);
  });

  it("PFF: RB 15+ of 10+ runs, and fumbles per touch (dropbacks + designed runs + catches)", () => {
    const games = [game("g1", "R")];
    const count = (key: string, over: Partial<PffGameRow>) =>
      pffGameCounts(PFF_COMPONENTS.find((d) => d.key === key)!, games, [pffRow("g1", "R", over)], () => key.split("_")[1].toUpperCase());
    expect(count("pff_rb_15of10", { rush_10plus: 4, rush_15plus: 3 })).toEqual([{ prospectId: "R", gameId: "g1", num: 3, den: 4 }]);
    expect(count("pff_rb_15of10", { rush_10plus: 0, rush_15plus: 0 })).toEqual([]);
    expect(count("pff_rb_fum", { fumbles: 1, rush_att: 18, receptions: 2 })).toEqual([{ prospectId: "R", gameId: "g1", num: 1, den: 20 }]);
    // A QB's scrambles are in both his dropbacks and his rush attempts: counted once.
    expect(count("pff_qb_fum", { fumbles: 2, all_dropbacks: 40, rush_att: 8, scrambles: 3 })).toEqual([{ prospectId: "R", gameId: "g1", num: 2, den: 45 }]);
    expect(count("pff_wr_fum", { fumbles: 0, receptions: 6 })).toEqual([{ prospectId: "R", gameId: "g1", num: 0, den: 6 }]);
  });

  it("PFF: WR run-block grade, each game's grade weighted by its run-block snaps", () => {
    const def = PFF_COMPONENTS.find((d) => d.key === "pff_wr_rbg")!;
    const games = [game("g1", "W"), game("g2", "W"), game("g3", "W")];
    const rows = [
      pffRow("g1", "W", { grade_run_block: 58.5, run_block_snaps: 20 }),
      pffRow("g2", "W", { grade_run_block: 70, run_block_snaps: 0 }), // no run blocks: no evidence
      pffRow("g3", "W", { grade_run_block: null, run_block_snaps: 12 }),
    ];
    expect(pffGameCounts(def, games, rows, () => "WR")).toEqual([{ prospectId: "W", gameId: "g1", num: 58.5 * 20, den: 20 }]);
    expect(def).toMatchObject({ pos: "WR", dir: 1, scale: 1, decimals: 1, floor: 40 });
    expect(formatRate(def, 61.234)).toBe("61.2");
  });

  it("PFF: WR / TE contested catches per contested target and missed tackles per catch", () => {
    const games = [game("g1", "R")];
    const count = (key: string, over: Partial<PffGameRow>) =>
      pffGameCounts(PFF_COMPONENTS.find((d) => d.key === key)!, games, [pffRow("g1", "R", over)], () => key.split("_")[1].toUpperCase());
    expect(count("pff_wr_cc", { contested_targets: 3, contested_receptions: 2 })).toEqual([{ prospectId: "R", gameId: "g1", num: 2, den: 3 }]);
    expect(count("pff_wr_cc", { contested_targets: 0, contested_receptions: 0 })).toEqual([]);
    expect(count("pff_te_cc", { contested_targets: 2, contested_receptions: 1 })).toEqual([{ prospectId: "R", gameId: "g1", num: 1, den: 2 }]);
    expect(count("pff_wr_mtf", { rec_mtf: 1, receptions: 5 })).toEqual([{ prospectId: "R", gameId: "g1", num: 1, den: 5 }]);
    expect(count("pff_te_mtf", { rec_mtf: 0, receptions: 0 })).toEqual([]);
  });

  it("charted: QB sacks per pressured dropback, RB pass blocks won, WR drops per catchable target", () => {
    const games = [game("q", "Q"), game("r", "R")];
    const qb = (over: Partial<QBPlay>) => ({ game_id: "q", play_type: "pass", pressure: "front_side", timing: "first_option", ...over }) as QBPlay;
    let n = 0;
    const rb = (over: Partial<RBPlay>) => ({ id: `rb${n++}`, game_id: "r", run_type: "pass_block", success: true, ...over }) as RBPlay;
    const inp = {
      games,
      qbPlays: [qb({ timing: "sack" }), qb({}), qb({ pressure: "clean", timing: "sack" }), qb({ play_type: "run" })],
      rbPlays: [rb({}), rb({ success: false }), rb({ success: null }), rb({ run_type: "inside_zone" })],
      wrRouteCounts: [{ prospect_id: "W", game_id: "w", routes: 30, targets: 8, catches: 6, drops: 1 }],
    };
    expect(chartedGameCounts("ch_qb_p2s", inp)).toEqual([{ prospectId: "Q", gameId: "q", num: 1, den: 2 }]);
    // With pass blocks only, the evened count is the count as charted.
    expect(chartedGameCounts("ch_rb_pb", inp)).toEqual([{ prospectId: "R", gameId: "r", num: 1, den: 2, raw: 1 }]);
    expect(chartedGameCounts("ch_wr_drop", inp)).toEqual([{ prospectId: "W", gameId: "w", num: 1, den: 7 }]);
  });

  it("charted: QB reads count only throws from a read (2026-11-10)", () => {
    const qb = (timing: QBPlay["timing"], over: Partial<QBPlay> = {}) => ({ game_id: "q", play_type: "pass", timing, ...over }) as QBPlay;
    const inp = {
      games: [game("q", "Q")], rbPlays: [], wrRouteCounts: [],
      qbPlays: [
        qb("first_option"), qb("first_option", { play_type: "rpo" }), qb("second_option"), qb("checkdown"),
        // Off script or no read: not counted.
        qb("extended_play"), qb("scramble"), qb("sack"), qb("throw_away"), qb(null), qb("second_option", { play_type: "run" }),
      ],
    };
    expect(chartedGameCounts("ch_qb_reads", inp)).toEqual([{ prospectId: "Q", gameId: "q", num: 2, den: 4 }]);
  });

  it("charted: QB throw difficulty sums each graded throw's difficulty per game", () => {
    const qb = (id: string, game_id: string) => ({ id, game_id, play_type: "pass" }) as QBPlay;
    const inp = {
      games: [game("q1", "Q"), game("q2", "Q")], rbPlays: [], wrRouteCounts: [],
      qbPlays: [qb("a", "q1"), qb("b", "q1"), qb("c", "q2"), qb("ungraded", "q2")],
      qbDifficulty: new Map([["a", 0.05], ["b", -0.01], ["c", 0.02]]),
    };
    const c = chartedGameCounts("ch_qb_diff", inp);
    expect(c).toHaveLength(2);
    expect(c[0]).toMatchObject({ prospectId: "Q", gameId: "q1", den: 2 });
    expect(c[0].num).toBeCloseTo(0.04, 12);
    expect(c[1]).toEqual({ prospectId: "Q", gameId: "q2", num: 0.02, den: 1 });
  });
});

describe("tag stats", () => {
  const g = [game("t1", "T")];
  const te = (over: Partial<TEPlay>) => ({ game_id: "t1", ...over }) as TEPlay;

  it("count only tagged plays the tag applied to, with their own n, and show nothing under the floor", () => {
    const plays = [
      ...Array.from({ length: 12 }, (_, i) => te({ press_release: i < 9 ? "won" : "lost" })),
      te({ press_release: null }), te({}),
    ];
    const v = tagStatValues(tagStatReps({ games: g, qbPlays: [], rbPlays: [], tePlays: plays, wrTagRows: [] })).get("T")!;
    expect(v.tag_te_press).toEqual({ rate: 75, n: 12 });
    const few = tagStatValues(tagStatReps({ games: g, qbPlays: [], rbPlays: [], tePlays: plays.slice(0, TAG_STAT_FLOOR - 1), wrTagRows: [] })).get("T")!;
    expect(few.tag_te_press.rate).toBeNull();
    expect(few.tag_te_press.n).toBe(TAG_STAT_FLOOR - 1);
  });

  it("read the WR stats from the tagged route cells (migration 064)", () => {
    const wrTagRows = [{ prospect_id: "W", game_id: "w1", cells: { "slant|press|left|on|0|0|0|0|won|-": [8, 5], "slant|press|left|on|0|0|0|0|lost|-": [4, 1], "curl|zone|slot|off|0|0|0|0|-|1": [3, 3], "curl|zone|slot|off|0|0|0|0|-|0": [9, 9] } as Record<string, [number, number]> }];
    const reps = tagStatReps({ games: [], qbPlays: [], rbPlays: [], tePlays: [], wrTagRows });
    const v = tagStatValues(reps).get("W")!;
    expect(v.tag_wr_press).toEqual({ rate: (8 / 12) * 100, n: 12 });
    // Broken tackle after catch was dropped 2026-11-10: old tags read nowhere.
    expect(v.tag_wr_btac).toBeUndefined();
    expect(tagGameCounts("tag_wr_press", reps)).toEqual([{ prospectId: "W", gameId: "w1", num: 8, den: 12 }]);
  });

  it("are empty for a prospect charted before the tags (no tagged plays)", () => {
    const old = [te({ press_release: undefined }), te({})];
    expect(tagStatValues(tagStatReps({ games: g, qbPlays: [], rbPlays: [], tePlays: old, wrTagRows: [] })).get("T")).toBeUndefined();
  });
});

describe("buildComponents", () => {
  it("builds every component per position, counted or not, with its weight", () => {
    const b = buildComponents({
      prospects: [], games: [], pffGameRows: [], tierByGame: new Map(), qbPlays: [], rbPlays: [], wrRouteCounts: [],
      tagReps: tagStatReps({ games: [], qbPlays: [], rbPlays: [], tePlays: [], wrTagRows: [] }),
    });
    expect(b.results.length).toBe(CHARTED_COMPONENTS.length + PFF_COMPONENTS.length + TAG_COMPONENTS.length);
    const yprr = b.extra.WR.find((m) => m.key === "pff_wr_yprr")!;
    expect(yprr).toMatchObject({ label: "PFF YPRR", weight: 0.5, perPlayer: true, spreadFloor: COMPONENT_SPREAD_FLOOR });
    expect(b.extra.RB.find((m) => m.key === "pff_rb_mtf")).toMatchObject({ label: "PFF MTF/A", weight: 0.3 });
    expect(b.extra.RB.find((m) => m.key === "ch_rb_pb")!.label).toBe("Block%");
    // Run stuffs: added on top by the table, read in full at the run score's ceiling.
    const stuff = b.extra.RB.find((m) => m.key === "ch_rb_stuff")!;
    expect(stuff).toMatchObject({ label: "Stuff%", weight: 1, perPlayer: true, additive: true, fullTrustAt: RB_FULL_TRUST });
    // Samples are oriented (higher = better): 4.5 points worse than an average back's 14% is 4.5 over.
    expect(stuff.table!(-4.5, -14)).toEqual({ add: -0.09, via: "read as 18.5%, 4.5 over the average back's 14.0%" });
    expect(stuff.table!(6.4, -14).add).toBe(0.09);
    expect(b.extra.RB.find((m) => m.key === "pff_rb_fum")!.table).toBeUndefined();
    expect(b.extra.WR.find((m) => m.key === "tag_wr_press")!.label).toBe("Tag Press Win%");
  });
});

describe("RB blocking: pass and run blocks as one, each kind against its own average (2026-12-29)", () => {
  let n = 0;
  const block = (game_id: string, run_type: "pass_block" | "run_block", success: boolean | null): RBPlay => ({ id: `b${n++}`, game_id, run_type, success }) as RBPlay;
  const many = (game_id: string, run_type: "pass_block" | "run_block", won: number, lost: number) =>
    [...Array.from({ length: won }, () => block(game_id, run_type, true)), ...Array.from({ length: lost }, () => block(game_id, run_type, false))];
  // The league: pass blocks won 8 of 10, run blocks 5 of 10, all blocks 13 of 20.
  // A wins every kind at the league's rate but only run blocks; B the same on pass blocks only.
  const plays = [...many("a", "run_block", 5, 5), ...many("b", "pass_block", 8, 2), block("b", "pass_block", null), ({ id: "run", game_id: "a", run_type: "inside_zone", success: true }) as RBPlay];
  const games = [game("a", "A"), game("b", "B")];

  it("reads a block as won or lost against its own kind, on the league's mix of the two", () => {
    const v = rbEvenedBlocks(plays);
    expect(v.size).toBe(20); // no result, no block; a carry isn't one
    expect(v.get(plays[0].id)).toBeCloseTo(1 - 0.5 + 0.65, 12); // a run block won
    expect(v.get(plays[10].id)).toBeCloseTo(1 - 0.8 + 0.65, 12); // a pass block won
  });

  it("so a back asked to run block isn't read as a worse blocker than one who only pass blocks", () => {
    const counts = chartedGameCounts(RB_BLOCKING.key, { games, qbPlays: [], rbPlays: plays, wrRouteCounts: [] });
    const a = counts.find((c) => c.prospectId === "A")!, b = counts.find((c) => c.prospectId === "B")!;
    expect(a.den).toBe(10);
    expect(a.num / a.den).toBeCloseTo(0.65, 12);
    expect(b.num / b.den).toBeCloseTo(0.65, 12);
    // The count as charted rides along for the tooltip.
    expect([a.raw, b.raw]).toEqual([5, 8]);
    const r = countStat(RB_BLOCKING, counts, games);
    expect(r.samples.get("A")).toBeNull(); // 10 blocks < the floor of 15
    expect(RB_BLOCKING.floor).toBe(15);
  });

  it("leaves the player comps' pass protection on pass blocks alone", () => {
    expect(rbPassBlock(block("a", "pass_block", false))).toEqual({ n: 1, hits: 0 });
    expect(rbPassBlock(block("a", "run_block", true))).toBeNull();
    expect(rbPassBlock(block("a", "pass_block", null))).toBeNull();
  });
});

describe("RB run stuffs: the user's table (2026-12-29)", () => {
  it("is his numbers as drawn: nothing within 2 points of the average, the penalty twice as steep as the plus", () => {
    const at = (over: number) => bandAdder(RB_STUFF_BANDS, over);
    // His screenshot, with the average at 13.8%.
    expect([-9, -7, -5, -3].map(at)).toEqual([0.15, 0.09, 0.06, 0.03]); // under 5.8, 5.8–7.8, 7.8–9.8, 9.8–11.8
    expect([-2, -1, 0, 1, 2].map(at)).toEqual([0, 0, 0, 0, 0]); // 11.8 through 15.8
    expect([2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 20].map(at)).toEqual([-0.03, -0.06, -0.09, -0.12, -0.15, -0.2, -0.2]); // 15.8–16.8 … 20.8 and above
    // A point over costs what two points under earn.
    expect(at(3.5)).toBe(-at(-5));
  });

  it("counts by the table, read in full where the run score is", () => {
    expect(RB_STUFF).toMatchObject({ dir: -1, additive: true, bands: RB_STUFF_BANDS, fullTrustAt: RB_FULL_TRUST, floor: 15 });
  });

  it("evens a stuff for the box and short yardage, and leaves hit behind the line out", () => {
    let n = 0;
    const run = (over: Partial<RBPlay>): RBPlay => ({ id: `r${n++}`, game_id: "g", run_type: "inside_zone", formation: "gun", success: false, loaded_box: false, run_stuff: false, short_yardage: false, ...over }) as RBPlay;
    const rep = (count: number, over: Partial<RBPlay>) => Array.from({ length: count }, () => run(over));
    // Light box: 20 of 200 stuffed. Loaded box: 30 of 100. The league: 50 of 300.
    const plays = [
      ...rep(20, { run_stuff: true }), ...rep(180, {}),
      ...rep(30, { run_stuff: true, loaded_box: true, hit_behind_line: true }), ...rep(70, { loaded_box: true, hit_behind_line: false }),
      run({ run_type: "pass_block" }), run({ success: null }),
    ];
    const v = rbEvenedStuffs(plays);
    expect(v.size).toBe(300); // known runs only
    const mean = [...v.values()].reduce((a, b) => a + b, 0) / v.size;
    expect(mean).toBeCloseTo(50 / 300, 12); // the league's rate
    const stuffedLight = v.get(plays[0].id)!, stuffedLoaded = v.get(plays[200].id)!;
    // The same stuff costs less into a loaded box, where a stuff is likelier.
    expect(stuffedLoaded).toBeLessThan(stuffedLight);
    expect(stuffedLoaded).toBeGreaterThan(0.5);
    // A back whose runs are all into a loaded box, stuffed at that box's rate, reads near the league's rate, not 30%.
    const loaded = plays.slice(200, 300).map((pl) => v.get(pl.id)!);
    expect(loaded.reduce((a, b) => a + b, 0) / loaded.length).toBeLessThan(0.2);
    // Per game: the evened sum, with the stuffs as charted beside it.
    const counts = chartedGameCounts(RB_STUFF.key, { games: [game("g", "R")], qbPlays: [], rbPlays: plays, wrRouteCounts: [] });
    expect(counts).toHaveLength(1);
    expect(counts[0]).toMatchObject({ prospectId: "R", den: 300, raw: 50 });
    expect(counts[0].num).toBeCloseTo(50, 9);
  });

  it("shows the rate as charted beside the evened one", () => {
    const games = [game("a1", "A"), game("a2", "A")];
    const r = countStat({ ...RB_STUFF, floor: 1 }, [
      { prospectId: "A", gameId: "a1", num: 2.2, den: 10, raw: 3 }, { prospectId: "A", gameId: "a2", num: 1.8, den: 10, raw: 1 },
    ], games);
    expect(r.samples.get("A")).toMatchObject({ rate: 20, rawRate: 20, ae: -20 });
    // A stat that isn't evened carries none.
    const plain = countStat(def({ floor: 1 }), [{ prospectId: "A", gameId: "a1", num: 3, den: 10 }, { prospectId: "A", gameId: "a2", num: 3, den: 10 }], games);
    expect((plain.samples.get("A") as { rawRate?: number }).rawRate).toBeUndefined();
  });
});
