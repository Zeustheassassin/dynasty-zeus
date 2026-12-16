import { describe, it, expect } from "vitest";
import { buildGradingReport, chanceId, chanceJobs, type GradingInputs } from "@/lib/scouting/gradingChecks";
import { EMPTY_GRADING_DATA } from "@/lib/scouting/aeComponents";
import { CORRECTION_KEYS, DIFFICULTY_TAGS, clearsFolds } from "@/lib/scouting/tagCorrection";
import type { Prospect, QBPlay, RBPlay, ScoutingGame, TEPlay } from "@/lib/types";

const game = (id: string, prospect_id: string, created_at = "2026-06-01T00:00:00Z"): ScoutingGame =>
  ({ id, prospect_id, season_year: 2025, created_at, opponent: "Ohio State" }) as ScoutingGame;
const rb = (game_id: string, success: boolean, tags: Partial<RBPlay> = {}): RBPlay =>
  ({ game_id, run_type: "inside_zone", formation: "gun", success, loaded_box: false, unblocked_defender: false, broken_tackle: false, explosive_play: false, ...tags }) as RBPlay;
const qb = (game_id: string, accuracy: "on_target" | "high"): QBPlay =>
  ({ game_id, play_type: "pass", accuracy, completion: "caught", depth_zone: "short_center", timing: "first_option" }) as QBPlay;

describe("buildGradingReport", () => {
  const prospects = [{ id: "r1", position: "RB" }, { id: "r2", position: "RB" }, { id: "q1", position: "QB" }] as Prospect[];
  const games = [game("ga", "r1", "2026-04-01T00:00:00Z"), game("gb", "r2"), game("gq", "q1")];
  const rbPlays = [
    ...Array.from({ length: 30 }, (_, i) => rb("ga", i % 2 === 0)),
    ...Array.from({ length: 30 }, (_, i) => rb("gb", i % 3 === 0, { red_zone: i < 5, third_fourth_down: false, short_yardage: false, garbage_time: false, hit_behind_line: false })),
  ];
  const qbPlays = Array.from({ length: 30 }, (_, i) => qb("gq", i % 4 ? "on_target" : "high"));
  const report = buildGradingReport({ prospects, games, qbPlays, rbPlays, tePlays: [], gameRouteCells: null, gradingData: EMPTY_GRADING_DATA });

  it("checks every play model (WR needs its route cells)", () => {
    expect(report.models.map((m) => m.key)).toEqual(CORRECTION_KEYS.filter((k) => k !== "wr_sae"));
  });

  it("lists every difficulty tag with its tagged and on counts, all off and not yet testable", () => {
    const rbCheck = report.models.find((m) => m.key === "rb_srae")!;
    expect(rbCheck.readiness.map((r) => r.column)).toEqual(DIFFICULTY_TAGS.rb_srae.map((s) => s.column));
    const rz = rbCheck.readiness.find((r) => r.column === "red_zone")!;
    expect(rz).toMatchObject({ taggedPlays: 30, onPlays: { on: 5 }, prospects: 1, testable: false, enabled: false });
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

  it("reports every AE Score component by position", () => {
    expect(report.components.QB.map((c) => c.result.def.key)).toContain("pff_btt");
    expect(report.components.RB.map((c) => c.result.def.key)).toEqual(expect.arrayContaining(["ch_rb_pb", "pff_rb_mtf"]));
    expect(report.components.WR.map((c) => c.result.def.key)).toContain("tag_wr_press");
  });
});

describe("chanceJobs (the chance check behind Due now)", () => {
  // Eight RBs, 90 tagged runs each. Red-zone runs succeed far less often; 3rd/4th down changes nothing.
  const ids = Array.from({ length: 8 }, (_, k) => `r${k}`);
  const prospects = ids.map((id) => ({ id, position: "RB" })) as Prospect[];
  const games = ids.map((id) => game(`g-${id}`, id));
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const rbPlays = ids.flatMap((id) => Array.from({ length: 90 }, (_, i) => {
    const red_zone = i % 3 === 0;
    return rb(`g-${id}`, rand() < (red_zone ? 0.2 : 0.6), { red_zone, third_fourth_down: i % 4 === 0, short_yardage: false, garbage_time: false, hit_behind_line: false });
  }));
  const inputs: GradingInputs = { prospects, games, qbPlays: [], rbPlays, tePlays: [], gameRouteCells: null, gradingData: EMPTY_GRADING_DATA };
  const report = buildGradingReport(inputs);
  const rbCheck = report.models.find((m) => m.key === "rb_srae")!;
  const jobs = chanceJobs(inputs, report);

  it("makes one job per tag that's off and better held out in most folds, and none for the rest", () => {
    const rz = rbCheck.tests.find((t) => t.column === "red_zone")!;
    expect(clearsFolds(rz)).toBe(true);
    const expected = rbCheck.readiness
      .filter((r) => !r.enabled && rbCheck.tests.some((t) => t.column === r.column && clearsFolds(t)))
      .map((r) => chanceId("tag", "rb_srae", r.column));
    expect(jobs.map((j) => j.id)).toEqual(expected);
    expect(expected).toContain("tag|rb_srae:red_zone");
    // 3rd/4th down is on for RBs: never a job, whatever its test says.
    expect(jobs.find((j) => j.column === "third_fourth_down")).toBeUndefined();
  });

  it("a job's run clears the bar for a tag that really changes difficulty", () => {
    const run = jobs.find((j) => j.id === "tag|rb_srae:red_zone")!.start()!;
    while (!run.step());
    expect(run.result()).toMatchObject({ shuffles: 200, atLeast: 0, passes: true });
  });

  it("a job's signature follows the data: the same plays give the same one, more plays a new one", () => {
    const sig = (plays: RBPlay[]) => {
      const inp = { ...inputs, rbPlays: plays };
      return chanceJobs(inp, buildGradingReport(inp)).find((j) => j.id === "tag|rb_srae:red_zone")?.signature;
    };
    const mine = jobs.find((j) => j.id === "tag|rb_srae:red_zone")!.signature;
    expect(sig([...rbPlays])).toBe(mine);
    expect(sig([...rbPlays, rb("g-r0", false, { red_zone: true, third_fourth_down: false, short_yardage: false, garbage_time: false, hit_behind_line: false })])).not.toBe(mine);
  });
});
