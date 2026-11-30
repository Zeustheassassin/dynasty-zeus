// Tests for a finished week's finals and graded rows (prediction model stage 6): the model's saves as
// snapshot sources, the last save before each player's kickoff, the graded rows, and when to rebuild.

import { describe, it, expect } from "vitest";
import { computeLeagueFpts, DEFAULT_SCORING } from "@/lib/helpers/scoring";
import { buildReportCard } from "@/lib/projections/reportCard";
import type { SnapshotMeta, SnapshotRow } from "@/lib/projections/snapshotFinals";
import {
  finalTableRows, GRADE_VERSION, GRADED_SOURCES, gradeRows, gradeStale, modelSnapshots, newestSave, toGradeRows, weekFinals,
  type ActualLine, type ModelRowLite, type ModelRunMeta,
} from "@/lib/projections/weekFinals";

const SUN_1PM = Date.parse("2026-12-06T18:00:00Z");
const SUN_4PM = Date.parse("2026-12-06T21:25:00Z");
const kickoff = new Map([["KC", SUN_1PM], ["LV", SUN_1PM], ["DEN", SUN_4PM], ["LAC", SUN_4PM]]);
const kickoffFor = (team: string | null) => (team ? kickoff.get(team) ?? null : null);

const runs: ModelRunMeta[] = [
  { id: "r-sun", kind: "routine", label: "routine:2026-12-06", taken_at: "2026-12-06T12:50:00Z" },
  { id: "r-1pm", kind: "pre_kickoff", label: "pre_kickoff:2026-12-06T18:00:00.000Z", taken_at: "2026-12-06T17:50:00Z" },
  { id: "r-4pm", kind: "pre_kickoff", label: "pre_kickoff:2026-12-06T21:25:00.000Z", taken_at: "2026-12-06T20:50:00Z" },
  { id: "r-retro", kind: "retro", label: "retro", taken_at: "2026-12-09T13:50:00Z" },
];
const row = (run_id: string, sleeper_id: string, team: string, stats: Record<string, number>, alone: Record<string, number> | null = null): ModelRowLite => ({
  run_id, sleeper_id, name: `P${sleeper_id}`, position: "WR", team, fpts: computeLeagueFpts(stats, DEFAULT_SCORING, "WR"), stats, stats_alone: alone,
});
const modelRows: ModelRowLite[] = [
  row("r-sun", "1", "KC", { rec: 5, rec_yd: 60 }), row("r-sun", "2", "DEN", { rec: 4, rec_yd: 50 }), row("r-sun", "3", "KC", { rec: 3, rec_yd: 30 }),
  // 1 pm save: 1 updated, 3 ruled out (missing); DEN listed too (not kicked off yet).
  row("r-1pm", "1", "KC", { rec: 6, rec_yd: 70 }, { rec: 6, rec_yd: 65 }), row("r-1pm", "2", "DEN", { rec: 4, rec_yd: 55 }),
  // 4 pm save: only DEN (KC kicked off).
  row("r-4pm", "2", "DEN", { rec: 5, rec_yd: 58 }),
  row("r-retro", "1", "KC", { rec: 7, rec_yd: 80 }), row("r-retro", "2", "DEN", { rec: 4, rec_yd: 40 }),
];

const outsideMetas: SnapshotMeta[] = [
  { id: "s-sun", kind: "routine", label: "routine:2026-12-06", taken_at: "2026-12-06T12:40:00Z", sources: { sleeper: 3 } },
  { id: "s-espn", kind: "backfill", label: "backfill:espn", taken_at: "2026-12-08T12:40:00Z", sources: { espn: 1 } },
];
const outsideRows: SnapshotRow[] = [
  { snapshot_id: "s-sun", source: "sleeper", sleeper_id: "1", name: "P1", position: "WR", team: "KC", fpts: null, stats: { rec: 5, rec_yd: 55 } },
  { snapshot_id: "s-sun", source: "sleeper", sleeper_id: "2", name: "P2", position: "WR", team: "DEN", fpts: null, stats: { rec: 4, rec_yd: 48 } },
  { snapshot_id: "s-sun", source: "sleeper", sleeper_id: "4", name: "P4", position: "WR", team: "LV", fpts: null, stats: { rec: 1, rec_yd: 9 } },
  { snapshot_id: "s-espn", source: "espn", sleeper_id: "1", name: "P1", position: "WR", team: "KC", fpts: 12, stats: { rec: 5, rec_yd: 62 } },
];

describe("modelSnapshots", () => {
  it("turns live runs into model + model_alone saves and the retro run into model_retro's after-the-week save", () => {
    const m = modelSnapshots(runs, modelRows);
    expect(m.metas.map((x) => [x.id, x.kind, x.label])).toEqual([
      ["r-sun", "routine", "routine:2026-12-06"], ["r-1pm", "pre_kickoff", "pre_kickoff:2026-12-06T18:00:00.000Z"],
      ["r-4pm", "pre_kickoff", "pre_kickoff:2026-12-06T21:25:00.000Z"], ["r-retro", "backfill", "backfill:model_retro"],
    ]);
    const alone = m.rows.find((r) => r.snapshot_id === "r-1pm" && r.sleeper_id === "1" && r.source === "model_alone")!;
    expect(alone.stats).toEqual({ rec: 6, rec_yd: 65 });
    expect(alone.fpts).toBeCloseTo(12.5);
    // No alone line (no Vegas that game): model_alone repeats the main line.
    expect(m.rows.find((r) => r.snapshot_id === "r-sun" && r.sleeper_id === "3" && r.source === "model_alone")!.stats).toEqual({ rec: 3, rec_yd: 30 });
    expect(m.rows.filter((r) => r.source === "model_retro")).toHaveLength(2);
  });
});

describe("weekFinals", () => {
  const finals = weekFinals({ metas: outsideMetas, rows: outsideRows }, { runs, rows: modelRows }, kickoffFor);

  it("takes each player's last save before his kickoff", () => {
    const model = finals.bySource.get("model")!;
    expect(model.get("1")!.row.stats).toEqual({ rec: 6, rec_yd: 70 }); // the 1 pm save
    expect(model.get("2")!.row.stats).toEqual({ rec: 5, rec_yd: 58 }); // the 4 pm save, after KC's kickoff
    expect(model.has("3")).toBe(false); // ruled out at the 1 pm save
    expect(finals.counts.model).toEqual({ live: 2, backfill: 0, dropped: 1 });
    expect(finals.bySource.get("model_retro")!.get("1")!.from).toBe("backfill");
    expect(finals.bySource.get("sleeper")!.get("1")!.from).toBe("live");
    expect(finals.bySource.get("espn")!.get("1")!.from).toBe("backfill");
  });

  it("writes table rows with where each final came from", () => {
    const table = finalTableRows(2026, 14, finals);
    expect(table.find((r) => r.source === "model_retro" && r.sleeper_id === "1")).toMatchObject({ final_from: "retro", season: 2026, week: 14 });
    expect(table.find((r) => r.source === "model" && r.sleeper_id === "2")).toMatchObject({ final_from: "live", taken_at: "2026-12-06T20:50:00Z" });
    expect(new Set(table.map((r) => r.source))).toEqual(new Set(["sleeper", "espn", "model", "model_alone", "model_calls", "model_retro"]));
  });

  it("grades who played and anyone projected, with the app consensus rebuilt", () => {
    const actuals: ActualLine[] = [
      { sleeper_id: "1", position: "WR", stats: { rec: 8, rec_yd: 110, rec_td: 1, off_snp: 60 } },
      { sleeper_id: "3", position: "WR", stats: { off_snp: 0 } }, // ruled out, didn't play
      { sleeper_id: "5", position: "WR", stats: { rec: 2, rec_yd: 20, off_snp: 30 } }, // nobody projected him
    ];
    const rows = gradeRows(finals, actuals, new Map([["5", 2026], ["1", 2022]]), 2026);
    const one = rows.find((r) => r.id === "1")!;
    expect(one).toMatchObject({ pos: "WR", played: true, rookie: false, a: 25 });
    expect(one.p.model).toBeCloseTo(13);
    expect(one.p.model_alone).toBeCloseTo(12.5);
    expect(one.p.model_retro).toBeCloseTo(15);
    expect(one.p.sleeper).toBeCloseTo(10.5);
    expect(one.p.espn).toBeCloseTo(11.2);
    expect(one.p.blend).toBeCloseTo((10.5 * 0.15 + 11.2 * 0.25) / 0.4, 1);
    expect(rows.find((r) => r.id === "5")).toMatchObject({ played: true, rookie: true, p: {} });
    // 3: dropped before his kickoff by the one source that had him, and didn't play → not graded.
    expect(rows.find((r) => r.id === "3")).toBeUndefined();
    // 4: RotoWire projected him, he didn't play → graded as a 0.
    expect(rows.find((r) => r.id === "4")).toMatchObject({ played: false, a: 0 });

    // Back into report-card rows: the card grades them.
    const card = buildReportCard(toGradeRows(2026, 14, rows), [GRADED_SOURCES.model, GRADED_SOURCES.sleeper]);
    const all = card.slices.find((s) => s.group == null && !s.position && !s.tier && !s.cohort)!;
    expect(all.n).toBe(2); // the players who played
    expect(all.grades.model.mae).toBeCloseTo((Math.abs(13 - 25) + Math.abs(0 - 4)) / 2, 1);
  });
});

describe("model + your calls and the saved ranges (stage 11)", () => {
  const range = { mean: 13, p20: 7, p50: 12, p80: 18, spikeLine: 19.5, spike: 0.18, dudLine: 6.5, dud: 0.2 };
  const withCalls: ModelRowLite[] = modelRows.map((r) => {
    if (r.run_id === "r-1pm" && r.sleeper_id === "1") {
      return { ...r, range, calls: { role: { gsis: "KC-WR9", name: "Teammate" }, fpts: 16, stats: { rec: 7, rec_yd: 90 } } };
    }
    if (r.run_id === "r-4pm" && r.sleeper_id === "2") return { ...r, calls: { play: "sits" as const, fpts: 0, stats: {} } };
    if (r.run_id === "r-retro") return { ...r, range: { ...range, dudLine: null, dud: null } };
    return r;
  });
  const finals = weekFinals({ metas: outsideMetas, rows: outsideRows }, { runs, rows: withCalls }, kickoffFor);

  it("adds model_calls: the line with the calls where one changed it, the model's own line everywhere else", () => {
    const m = modelSnapshots(runs, withCalls);
    expect(m.metas.find((x) => x.id === "r-sun")!.sources).toEqual({ model: 3, model_alone: 3, model_calls: 3 });
    const calls = finals.bySource.get("model_calls")!;
    expect(calls.get("1")!.row).toMatchObject({ stats: { rec: 7, rec_yd: 90 }, kinds: "r" });
    expect(calls.get("2")!.row).toMatchObject({ stats: {}, kinds: "s" });
    // The model's own final never moves.
    expect(finals.bySource.get("model")!.get("1")!.row.stats).toEqual({ rec: 6, rec_yd: 70 });
  });

  it("keeps each model source's saved range and the call kinds in the graded rows, and back into the report card", () => {
    const actuals: ActualLine[] = [
      { sleeper_id: "1", position: "WR", stats: { rec: 8, rec_yd: 110, rec_td: 1, off_snp: 60 } },
      { sleeper_id: "2", position: "WR", stats: { rec: 2, rec_yd: 20, off_snp: 30 } },
    ];
    const rows = gradeRows(finals, actuals, new Map(), 2026);
    const one = rows.find((r) => r.id === "1")!;
    expect(one.r).toEqual({ model: [7, 12, 18, 19.5, 0.18, 6.5, 0.2], model_retro: [7, 12, 18, 19.5, 0.18, null, null] });
    expect(one.k).toBe("r");
    expect(one.p.model_calls).toBeCloseTo(16);
    expect(rows.find((r) => r.id === "2")).toMatchObject({ k: "s", p: { model_calls: 0 } });
    const g = toGradeRows(2026, 14, rows).find((r) => r.playerId === "1")!;
    expect(g.proj.model).toMatchObject({ p20: 7, p50: 12, p80: 18, spikeLine: 19.5, spike: 0.18, dudLine: 6.5, dud: 0.2 });
    const card = buildReportCard(toGradeRows(2026, 14, rows), [GRADED_SOURCES.model, GRADED_SOURCES.model_calls]);
    const all = card.slices.find((s) => s.group == null && !s.position && !s.tier && !s.cohort)!;
    // Player 1 scored 25: over the boom line (18) and a spike (19.5+); not a dud.
    expect(all.grades.model.range).toEqual({ n: 1, below: 0, above: 1, belowMedian: 0 });
    expect(all.grades.model.spikeDud).toEqual({ spikes: { n: 1, said: 0.18, happened: 1 }, duds: { n: 1, said: 0.2, happened: 0 } });
    expect(all.grades.model_calls.range).toBeNull();
  });
});

describe("rebuild checks", () => {
  it("finds the newest save", () => {
    expect(newestSave(["2026-12-06T12:40:00Z", null, "2026-12-09T13:50:00Z", "bad"])).toBe("2026-12-09T13:50:00.000Z");
    expect(newestSave([])).toBeNull();
  });

  it("rebuilds a week never graded, after a stat correction, or after a newer save; never before real stats", () => {
    const grade = { finals_built_at: "2026-12-09T13:50:00.000Z", actuals_at: "2026-12-08T12:40:00Z", version: GRADE_VERSION };
    expect(gradeStale(undefined, null, null)).toBe(false);
    // Stage 11: a week graded with an older row layout (no version) is rebuilt once.
    expect(gradeStale({ ...grade, version: undefined }, "2026-12-08T12:40:00Z", "2026-12-09T13:50:00.000Z")).toBe(true);
    expect(gradeStale(undefined, "2026-12-08T12:40:00Z", null)).toBe(true);
    expect(gradeStale(grade, "2026-12-08T12:40:00Z", "2026-12-09T13:50:00.000Z")).toBe(false);
    expect(gradeStale(grade, "2026-12-09T12:40:00Z", "2026-12-09T13:50:00.000Z")).toBe(true);
    expect(gradeStale(grade, "2026-12-08T12:40:00Z", "2026-12-10T13:50:00.000Z")).toBe(true);
  });
});
