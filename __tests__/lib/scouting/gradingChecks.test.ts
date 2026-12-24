import { describe, it, expect } from "vitest";
import { buildGradingReport, chanceId, chanceJobs, type GradingInputs } from "@/lib/scouting/gradingChecks";
import { EMPTY_GRADING_DATA } from "@/lib/scouting/aeComponents";
import { CORRECTION_KEYS, DIFFICULTY_TAGS, clearsFolds } from "@/lib/scouting/tagCorrection";
import type { Prospect, QBPlay, RBPlay, ScoutingGame, TEPlay } from "@/lib/types";

const game = (id: string, prospect_id: string, created_at = "2026-06-01T00:00:00Z"): ScoutingGame =>
  ({ id, prospect_id, season_year: 2025, created_at, opponent: "Ohio State" }) as ScoutingGame;
const rb = (game_id: string, success: boolean, tags: Partial<RBPlay> = {}): RBPlay =>
  ({ game_id, run_type: "inside_zone", formation: "gun", success, loaded_box: false, unblocked_defender: false, broken_tackle: false, explosive_play: false, ...tags }) as RBPlay;
const qb = (game_id: string, accuracy: "on_target" | "high", tags: Partial<QBPlay> = {}): QBPlay =>
  ({ game_id, play_type: "pass", accuracy, completion: "caught", depth_zone: "short_center", timing: "first_option", ...tags }) as QBPlay;

describe("buildGradingReport", () => {
  const prospects = [{ id: "r1", position: "RB" }, { id: "r2", position: "RB" }, { id: "q1", position: "QB" }] as Prospect[];
  const games = [game("ga", "r1", "2026-04-01T00:00:00Z"), game("gb", "r2"), game("gq", "q1")];
  const rbPlays = [
    ...Array.from({ length: 30 }, (_, i) => rb("ga", i % 2 === 0)),
    ...Array.from({ length: 30 }, (_, i) => rb("gb", i % 3 === 0, { third_fourth_down: false, short_yardage: i < 5, hit_behind_line: false })),
  ];
  const qbPlays = Array.from({ length: 30 }, (_, i) => qb("gq", i % 4 ? "on_target" : "high"));
  const report = buildGradingReport({ prospects, games, qbPlays, rbPlays, tePlays: [], gameRouteCells: null, gradingData: EMPTY_GRADING_DATA });

  it("checks every play model (WR needs its route cells)", () => {
    expect(report.models.map((m) => m.key)).toEqual(CORRECTION_KEYS.filter((k) => k !== "wr_sae"));
  });

  it("lists every difficulty tag with its tagged and on counts, all off and not yet testable", () => {
    const rbCheck = report.models.find((m) => m.key === "rb_srae")!;
    expect(rbCheck.readiness.map((r) => r.column)).toEqual(DIFFICULTY_TAGS.rb_srae.map((s) => s.column));
    const sy = rbCheck.readiness.find((r) => r.column === "short_yardage")!;
    expect(sy).toMatchObject({ taggedPlays: 30, onPlays: { on: 5 }, prospects: 1, testable: false, enabled: true });
    // Red zone and garbage time aren't charted for RBs since 2026-12-16: not checked.
    expect(rbCheck.readiness.find((r) => r.column === "red_zone")).toBeUndefined();
    expect(rbCheck.tests).toEqual([]);
  });

  it("checks sub-routes on the route models only", () => {
    // RB and QB have no sub-route checks; TE-SAER has them, empty without TE routes.
    for (const m of report.models) {
      if (m.key !== "te_saer") expect(m.subRoutes).toEqual([]);
      expect(m.subRouteTests).toEqual([]);
    }
    const te = buildGradingReport({
      prospects: [{ id: "t1", position: "TE" }] as Prospect[], games: [game("gt", "t1")], qbPlays: [], rbPlays: [],
      tePlays: Array.from({ length: 8 }, (_, i) => ({
        game_id: "gt", play_type: "route_run", route_type: "nine", route_variant: i < 3 ? "love_of_the_game" : "seam",
        coverage: "zone", positioning: "inline", was_open: i >= 3, targeted: false,
        red_zone: false, third_fourth_down: false, short_yardage: false, garbage_time: false,
      })) as unknown as TEPlay[],
      gameRouteCells: null, gradingData: EMPTY_GRADING_DATA,
    }).models.find((m) => m.key === "te_saer")!;
    // Love of the Game counts toward the route count only (2026-12-16): it never reaches the grading's routes.
    expect(te.subRoutes.map((r) => [r.id, r.reps, r.wins, r.restReps, r.enabled, r.testable])).toEqual([
      ["nine:seam", 5, 5, 0, false, false],
    ]);
  });

  it("splits each model's residuals by era (imported / in-app / tagged)", () => {
    const rbCheck = report.models.find((m) => m.key === "rb_srae")!;
    expect(rbCheck.eras.imported!.n).toBe(30);
    expect(rbCheck.eras.tagged!.n).toBe(30);
    expect(rbCheck.eras.in_app).toBeUndefined();
    expect(rbCheck.drift.enough).toBe(false);
  });

  it("a carry whose down and distance were filled in later keeps its game's era and stays out of the tag tests (2026-12-24)", () => {
    // r1's April game with short yardage and 3rd/4th down filled in: hit behind the line was never asked.
    const filled = rbPlays.map((p) => (p.game_id === "ga" ? { ...p, third_fourth_down: false, short_yardage: true, hit_behind_line: null } : p));
    const rbCheck = buildGradingReport({ prospects, games, qbPlays, rbPlays: filled, tePlays: [], gameRouteCells: null, gradingData: EMPTY_GRADING_DATA })
      .models.find((m) => m.key === "rb_srae")!;
    expect(rbCheck.eras.imported!.n).toBe(30);
    expect(rbCheck.eras.tagged!.n).toBe(30);
    expect(rbCheck.readiness.find((r) => r.column === "short_yardage")).toMatchObject({ taggedPlays: 30, onPlays: { on: 5 }, prospects: 1 });
  });

  it("reports every AE Score component by position", () => {
    expect(report.components.QB.map((c) => c.result.def.key)).toContain("pff_btt");
    expect(report.components.RB.map((c) => c.result.def.key)).toEqual(expect.arrayContaining(["ch_rb_pb", "pff_rb_mtf"]));
    expect(report.components.WR.map((c) => c.result.def.key)).toContain("tag_wr_press");
  });
});

describe("chanceJobs (the chance check behind Due now)", () => {
  // Eight QBs, 90 tagged throws each (tagged since 2026-12-16 by Better option missed: a QB board asks no
  // situation tag). Tight-window throws are on target far less often; play action changes nothing.
  const ids = Array.from({ length: 8 }, (_, k) => `q${k}`);
  const prospects = ids.map((id) => ({ id, position: "QB" })) as Prospect[];
  const games = ids.map((id) => game(`g-${id}`, id));
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const qbPlays = ids.flatMap((id) => Array.from({ length: 90 }, (_, i) => {
    const tight_window = i % 3 === 0;
    return qb(`g-${id}`, rand() < (tight_window ? 0.2 : 0.6) ? "on_target" : "high", { tight_window, play_action: i % 4 === 0, better_option_missed: false });
  }));
  const inputs: GradingInputs = { prospects, games, qbPlays, rbPlays: [], tePlays: [], gameRouteCells: null, gradingData: EMPTY_GRADING_DATA };
  const report = buildGradingReport(inputs);
  const qbCheck = report.models.find((m) => m.key === "qb_aae")!;
  const jobs = chanceJobs(inputs, report);

  it("makes one job per tag that's off and better held out in most folds, and none for the rest", () => {
    const tw = qbCheck.tests.find((t) => t.column === "tight_window")!;
    expect(clearsFolds(tw)).toBe(true);
    const expected = qbCheck.readiness
      .filter((r) => !r.enabled && qbCheck.tests.some((t) => t.column === r.column && clearsFolds(t)))
      .map((r) => chanceId("tag", "qb_aae", r.column));
    expect(jobs.map((j) => j.id)).toEqual(expected);
    expect(expected).toContain("tag|qb_aae:tight_window");
    // Play action is on for QBs: never a job, whatever its test says.
    expect(jobs.find((j) => j.column === "play_action")).toBeUndefined();
    // No situation tag is checked for QBs since 2026-12-16.
    expect(qbCheck.readiness.map((r) => r.column)).toEqual(["play_action", "tight_window"]);
  });

  it("a job's run clears the bar for a tag that really changes difficulty", () => {
    const run = jobs.find((j) => j.id === "tag|qb_aae:tight_window")!.start()!;
    while (!run.step());
    expect(run.result()).toMatchObject({ shuffles: 200, atLeast: 0, passes: true });
  });

  it("a job's signature follows the data: the same plays give the same one, more plays a new one", () => {
    const sig = (plays: QBPlay[]) => {
      const inp = { ...inputs, qbPlays: plays };
      return chanceJobs(inp, buildGradingReport(inp)).find((j) => j.id === "tag|qb_aae:tight_window")?.signature;
    };
    const mine = jobs.find((j) => j.id === "tag|qb_aae:tight_window")!.signature;
    expect(sig([...qbPlays])).toBe(mine);
    expect(sig([...qbPlays, qb("g-q0", "high", { tight_window: true, play_action: false, better_option_missed: false })])).not.toBe(mine);
  });
});
