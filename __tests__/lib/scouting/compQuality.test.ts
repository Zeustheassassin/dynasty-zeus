// Tests for each charted game's "how good" tally (player comps C3).

import { describe, it, expect } from "vitest";
import { qualityGameTallies, type QualitySources } from "@/lib/scouting/compQuality";
import { computeQBAboveExpectedSamples, computeRBAboveExpectedSamples } from "@/lib/scouting/aboveExpected";
import { qualityMeasures, type QualityTally } from "@/lib/scouting/playerComps";
import type { Prospect, QBPlay, RBPlay, ScoutingGame, TEPlay } from "@/lib/types";

let next = 0;
const id = () => `p${next++}`;
const rb = (over: Partial<RBPlay>): RBPlay => ({
  id: id(), user_id: "u", game_id: "g1", formation: "gun", run_type: "inside_zone", success: true, loaded_box: false, unblocked_defender: false,
  broken_tackle: false, explosive_play: false, run_stuff: false, play_notes: null, aligned_as_wr: false, targeted: false, route_type: null, was_open: null,
  created_at: "2026-10-01T00:00:00Z", ...over,
});
const qb = (over: Partial<QBPlay>): QBPlay => ({
  id: id(), user_id: "u", game_id: "g1", snap_position: "shotgun", play_type: "pass", timing: "first_option", accuracy: "on_target", completion: "caught",
  int_type: null, target_pos: "wr", depth_zone: "short_left", route_type: "curl", coverage: "zone", platform: "on_platform", platform_side: null,
  pressure: "clean", pressure_handling: null, touch: "correct", play_notes: null, created_at: "2026-10-01T00:00:00Z", ...over,
});
const te = (over: Partial<TEPlay>): TEPlay => ({
  id: id(), user_id: "u", game_id: "g1", location: "left", positioning: "inline", play_type: "route_run", block_type: null, block_success: null,
  coverage: "zone", route_type: "curl", was_open: true, targeted: false, caught: null, dropped: null, contested_target: null, contested_catch: null,
  broken_tackle: false, play_notes: null, created_at: "2026-10-01T00:00:00Z", ...over,
});
const games = (...ids: string[]): ScoutingGame[] =>
  ids.map((gid) => ({ id: gid, prospect_id: gid.split("-")[0], season_year: 2026, created_at: "2026-10-01T00:00:00Z" }) as ScoutingGame);
const source = (over: Partial<QualitySources>): QualitySources => ({
  rbPlays: [], qbPlays: [], tePlays: [], alignment: [], routeCells: [], routeCounts: [], games: [], routeTagCells: [], ...over,
});
const sum = (tallies: Map<string, QualityTally>, key: string): [number, number] => {
  let n = 0, x = 0;
  for (const t of tallies.values()) { n += t[key][0]; x += t[key][1]; }
  return [n, x];
};

describe("qualityGameTallies", () => {
  it("gives every game every measure of the position, so halves add up", () => {
    const t = qualityGameTallies("RB", source({ rbPlays: [rb({})] })).get("g1")!;
    expect(Object.keys(t).sort()).toEqual(qualityMeasures("RB").map((m) => m.key).sort());
  });

  it("sums a back's runs against the SRAE model, by game, exactly as the SRAE column does", () => {
    // Two backs: a wins more in a loaded box than b does.
    const plays: RBPlay[] = [];
    for (const [back, rate] of [["a", 0.7], ["b", 0.3]] as const) {
      for (let g = 0; g < 2; g++) for (let k = 0; k < 20; k++) {
        plays.push(rb({ game_id: `${back}-g${g}`, loaded_box: k % 2 === 0, formation: k % 4 === 0 ? "pistol" : "gun", run_type: k % 3 === 0 ? "outside_zone" : "inside_zone", success: (k * 7 + g) % 10 < rate * 10 }));
      }
    }
    const tallies = qualityGameTallies("RB", source({ rbPlays: plays }));
    const [runs, resid] = sum(tallies, "srae");
    expect(runs).toBe(80);
    // The model's level is free, so the league's runs net to 0 above expected.
    expect(resid).toBeCloseTo(0, 3);
    const a = tallies.get("a-g0")!.srae[1] + tallies.get("a-g1")!.srae[1], b = tallies.get("b-g0")!.srae[1] + tallies.get("b-g1")!.srae[1];
    expect(a).toBeGreaterThan(0);
    expect(b).toBeLessThan(0);
    // The same residuals the column's per-game sums carry.
    const prospects = [{ id: "a", position: "RB" }, { id: "b", position: "RB" }] as Prospect[];
    const column = computeRBAboveExpectedSamples(prospects, games("a-g0", "a-g1", "b-g0", "b-g1"), plays, undefined, { byGame: true });
    for (const gid of ["a-g0", "a-g1", "b-g0", "b-g1"]) {
      const want = column.get(gid.split("-")[0])!.byGame![gid];
      expect(tallies.get(gid)!.srae[0]).toBe(want.n);
      expect(tallies.get(gid)!.srae[1]).toBeCloseTo(want.resid, 10);
    }
    // Inside and outside split the runs between them.
    expect(sum(tallies, "srae_in")[0] + sum(tallies, "srae_out")[0]).toBe(80);
    expect(sum(tallies, "srae_out")[0]).toBe(28);
    // Asked for the headline alone, the run-type model isn't fit and its slices stay empty; the headline is the same.
    const lean = qualityGameTallies("RB", source({ rbPlays: plays }), new Set(["srae"]));
    expect(sum(lean, "srae_in")[0]).toBe(0);
    expect(lean.get("a-g0")!.srae).toEqual(tallies.get("a-g0")!.srae);
  });

  it("counts a back's pass blocks, routes, targets and tagged carries by the AE Score's own rules", () => {
    const t = qualityGameTallies("RB", source({ rbPlays: [
      rb({ run_type: "pass_block", success: true }),
      rb({ run_type: "pass_block", success: false }),
      rb({ run_type: "pass_block", success: null }),
      rb({ run_type: "route", route_type: "flats", was_open: true, targeted: true, success: false }),
      rb({ run_type: "route", route_type: "flats", was_open: false, targeted: false, success: null }),
      // A tagged carry with a missed read, a tagged one without, and one charted before the tags.
      rb({ missed_read: true }),
      rb({ missed_read: false }),
      rb({}),
    ] })).get("g1")!;
    expect(t.pass_block).toEqual([2, 1]);
    expect(t.open).toEqual([2, 1]);
    expect(t.drop).toEqual([1, 1]);
    expect(t.missed_read).toEqual([2, 1]);
  });

  it("sums a QB's graded throws against the AAE model and splits them by depth", () => {
    const plays: QBPlay[] = [];
    for (const [passer, miss] of [["a", 5], ["b", 2]] as const) {
      for (let k = 0; k < 30; k++) {
        plays.push(qb({
          game_id: `${passer}-g0`, depth_zone: k % 3 === 0 ? "deep_left" : k % 3 === 1 ? "mid_center" : "short_right",
          accuracy: k % miss === 0 ? "high" : "on_target", completion: k % miss === 0 ? "incomplete" : "caught",
        }));
      }
    }
    // Not graded: a sack (and a pressured dropback that ended in one), a designed run.
    plays.push(qb({ game_id: "a-g0", timing: "sack", accuracy: null, completion: null, depth_zone: null, pressure: "front_side" }));
    plays.push(qb({ game_id: "a-g0", pressure: "mid" }));
    plays.push(qb({ game_id: "a-g0", play_type: "run", timing: null, accuracy: null, depth_zone: null, pressure: null, run_success: true }));
    plays.push(qb({ game_id: "a-g0", release_timing: "late", better_option_missed: false }));
    const tallies = qualityGameTallies("QB", source({ qbPlays: plays }));
    const [throws, resid] = sum(tallies, "aae");
    expect(throws).toBe(62);
    expect(resid).toBeCloseTo(0, 3);
    expect(tallies.get("a-g0")!.aae[1]).toBeGreaterThan(0);
    expect(tallies.get("b-g0")!.aae[1]).toBeLessThan(0);
    expect(sum(tallies, "aae_deep")[0] + sum(tallies, "aae_mid")[0] + sum(tallies, "aae_short")[0]).toBe(62);
    const a = tallies.get("a-g0")!;
    expect(a.sacked).toEqual([2, 1]);
    expect(a.run_success).toEqual([1, 1]);
    expect(a.late).toEqual([1, 1]);
    expect(a.better).toEqual([1, 0]);
    const prospects = [{ id: "a", position: "QB" }, { id: "b", position: "QB" }] as Prospect[];
    const column = computeQBAboveExpectedSamples(prospects, games("a-g0", "b-g0"), plays, { byGame: true });
    expect(a.aae[1]).toBeCloseTo(column.get("a")!.byGame!["a-g0"].resid, 10);
  });

  it("sums a tight end's routes and blocks against their models, and his press releases", () => {
    const plays: TEPlay[] = [];
    for (let k = 0; k < 20; k++) {
      plays.push(te({ game_id: k < 10 ? "a-g0" : "b-g0", was_open: k < 10 ? k % 4 !== 0 : k % 2 === 0, coverage: k % 2 ? "man" : "zone" }));
      plays.push(te({ game_id: k < 10 ? "a-g0" : "b-g0", play_type: "run_block", block_type: "inline", block_success: k < 10 ? k % 5 !== 0 : k % 2 === 0, coverage: null, route_type: null, was_open: null }));
    }
    plays.push(te({ game_id: "a-g0", coverage: "press", press_release: "won" }), te({ game_id: "a-g0", coverage: "press", press_release: "lost" }));
    const tallies = qualityGameTallies("TE", source({ tePlays: plays }));
    expect(sum(tallies, "saer")[0]).toBe(22);
    expect(sum(tallies, "saer")[1]).toBeCloseTo(0, 3);
    expect(sum(tallies, "saeb")[0]).toBe(20);
    expect(tallies.get("a-g0")!.saeb[1]).toBeGreaterThan(0);
    expect(tallies.get("a-g0")!.press_win).toEqual([2, 1]);
  });

  it("sums a receiver's routes against the WR model by coverage, his drops and his tagged press releases", () => {
    const src = source({
      games: games("a-g0", "b-g0"),
      routeCells: [
        { prospect_id: "a", game_id: "a-g0", cells: { "curl|man|left|on": [10, 8], "nine|press|left|on": [6, 3], "slant|zone|slot|off": [8, 7], "screen|zone|slot|off": [2, 2] } },
        { prospect_id: "b", game_id: "b-g0", cells: { "curl|man|left|on": [10, 4], "nine|press|left|on": [6, 1], "slant|zone|slot|off": [8, 4], "dig|double|left|on": [2, 0] } },
      ],
      routeCounts: [{ prospect_id: "a", game_id: "a-g0", routes: 26, targets: 9, catches: 6, drops: 1 }],
    });
    // With no tagged routes (so no tag correction on top), the league's routes net to 0 above expected.
    const plain = qualityGameTallies("WR", src);
    expect(plain.get("a-g0")!.sae[1] + plain.get("b-g0")!.sae[1]).toBeCloseTo(0, 3);
    const tallies = qualityGameTallies("WR", {
      ...src,
      routeTagCells: [{ prospect_id: "a", game_id: "a-g0", cells: { "nine|press|left|on|0|0|0|0|won|-|0|0|nine": [3, 2], "nine|press|left|on|0|0|0|0|lost|-|0|0|nine": [1, 0] } }],
    });
    const a = tallies.get("a-g0")!, b = tallies.get("b-g0")!;
    expect(a.sae[0]).toBe(26);
    expect(b.sae[0]).toBe(26);
    // a is open more than b on the same routes.
    expect(a.sae[1]).toBeGreaterThan(0);
    expect(b.sae[1]).toBeLessThan(0);
    // Core routes leave the nine and the screen out; coverage slices leave doubles out.
    expect(a.sae_core[0]).toBe(18);
    expect(a.sae_man[0]).toBe(10);
    expect(a.sae_zone[0]).toBe(10);
    expect(a.sae_press[0]).toBe(6);
    expect(b.sae_man[0] + b.sae_zone[0] + b.sae_press[0]).toBe(24);
    expect(a.drop).toEqual([7, 1]);
    expect(a.press_win).toEqual([4, 3]);
  });
});
