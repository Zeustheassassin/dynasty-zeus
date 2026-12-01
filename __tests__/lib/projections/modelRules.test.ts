// Tests for the projection model's rules popout (prediction model stage 11): every section builds from the shipped
// model files, and every input the shipped models read has words (a new feature without a label shows up here).

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { availabilityFeatureLabel, modelRules, nextFeatureLabel, shareFeatureLabel, teamFeatureLabel, type ModelFiles } from "@/lib/projections/modelRules";
import { GAMES_FEATURES, NEXT_COMPONENTS, NEXT_FEATURES, type NextSeasonModel } from "@/lib/projections/nextSeason";
import type { SeasonSimModel } from "@/lib/projections/outlook";
import type { PlayerLayerModel } from "@/lib/projections/playerLayer";
import type { TeamLayerModel } from "@/lib/projections/teamLayer";
import { AVAILABILITY_MODEL } from "@/lib/projections/availabilityModel";
import { RANGES_MODEL } from "@/lib/projections/rangesModel";
import type { RookieModel } from "@/lib/projections/rookieModel";
import { ROOKIE_BANDS, type RookieWeeklyModel } from "@/lib/projections/rookieWeekly";
import type { ModelValueModel } from "@/lib/projections/modelValue";

const MODELS = path.resolve(__dirname, "../../../lib/projections/models");
const FILES: ModelFiles = {
  team: JSON.parse(fs.readFileSync(path.join(MODELS, "teamLayer.json"), "utf8")) as TeamLayerModel,
  player: JSON.parse(fs.readFileSync(path.join(MODELS, "playerLayer.json"), "utf8")) as PlayerLayerModel,
  availability: AVAILABILITY_MODEL,
  ranges: RANGES_MODEL,
  seasonSim: JSON.parse(fs.readFileSync(path.join(MODELS, "seasonSim.json"), "utf8")) as SeasonSimModel,
  nextSeason: JSON.parse(fs.readFileSync(path.join(MODELS, "nextSeason.json"), "utf8")) as NextSeasonModel,
  rookies: JSON.parse(fs.readFileSync(path.join(MODELS, "rookies.json"), "utf8")) as RookieModel,
  rookieWeekly: JSON.parse(fs.readFileSync(path.join(MODELS, "rookieWeekly.json"), "utf8")) as RookieWeeklyModel,
  modelValue: JSON.parse(fs.readFileSync(path.join(MODELS, "modelValue.json"), "utf8")) as ModelValueModel,
};

describe("modelRules: stage 17", () => {
  it("has the model value section last, with the later-season table by age", () => {
    const s = modelRules(FILES);
    const v = s[s.length - 1];
    expect(v.key).toBe("value");
    expect(v.tables![0].rows.length).toBeGreaterThan(3);
    expect(v.facts!.some(([k]) => k === "Model jump (breakout)")).toBe(true);
  });
});

describe("modelRules", () => {
  const sections = modelRules(FILES);

  it("has a section for each layer, in the order a projection is built", () => {
    expect(sections.map((s) => s.key)).toEqual(["suits", "team", "player", "defense", "ranges", "calls", "ros", "next", "rookies", "value"]);
    // Without the stage-14, 16 and 17 files their sections are left out.
    expect(modelRules({ ...FILES, seasonSim: undefined, nextSeason: undefined, rookies: undefined, modelValue: undefined }).map((s) => s.key)).toEqual(["suits", "team", "player", "defense", "ranges", "calls"]);
    for (const s of sections) expect((s.facts?.length ?? 0) + (s.tables?.length ?? 0)).toBeGreaterThan(0);
  });

  it("shows every team-layer coefficient (+ Vegas and alone), one row per input", () => {
    const team = sections.find((s) => s.key === "team")!;
    const vegas = team.tables!.find((t) => t.title?.startsWith("Coefficients, + Vegas"))!;
    const features = new Set(Object.values(FILES.team.targets).flatMap((t) => t.models.vegas.features));
    expect(vegas.rows).toHaveLength(features.size);
    const points = FILES.team.targets.points.models.vegas;
    const col = vegas.head.indexOf("Points");
    const row = vegas.rows.find((r) => r[0] === teamFeatureLabel(points.features[0]))!;
    expect(row[col]).toBeCloseTo(points.beta[0], 3);
  });

  it("shows the rest-of-season scale and every next-season coefficient", () => {
    const ros = sections.find((s) => s.key === "ros")!;
    const scale = ros.tables!.find((t) => t.title?.startsWith("× a later week"))!;
    expect(scale.rows.find((r) => r[0] === "WR")!.slice(1)).toEqual(FILES.seasonSim!.scale!.WR);
    const next = sections.find((s) => s.key === "next")!;
    const wr = next.tables!.find((t) => t.title?.startsWith("WR:"))!;
    expect(wr.head).toEqual(["Input", ...NEXT_COMPONENTS.WR]);
    expect(wr.rows).toHaveLength(NEXT_FEATURES.length);
    const fit = FILES.nextSeason!.pos.WR.stats.rec_tgt;
    expect(wr.rows[0][1]).toBeCloseTo(fit.beta[fit.features.indexOf("cur")], 3);
    for (const f of [...NEXT_FEATURES, ...GAMES_FEATURES]) expect(nextFeatureLabel(f)).not.toBe(f);
  });

  it("has words for every input the shipped models read", () => {
    for (const t of Object.values(FILES.team.targets)) {
      for (const f of [...t.models.vegas.features, ...t.models.alone.features]) expect(teamFeatureLabel(f), f).not.toBe(f);
    }
    for (const f of FILES.player.shareFit?.tgt?.features ?? []) expect(shareFeatureLabel(f), f).not.toBe(f);
    for (const f of [...AVAILABILITY_MODEL.pre.features, ...(AVAILABILITY_MODEL.post?.features ?? [])]) expect(availabilityFeatureLabel(f), f).not.toBe(f);
  });

  it("shows the rookie curves, what the room adds, the range and the weekly factors (stage 16)", () => {
    const rookies = sections.find((s) => s.key === "rookies")!;
    for (const p of ["QB", "RB", "WR", "TE"]) {
      const curve = rookies.tables!.find((t) => t.title === `${p}: the curve in the average room (default scoring)`)!;
      expect(curve.rows).toHaveLength(12);
      expect(curve.rows[0][0]).toBe(1);
      expect(curve.rows[11][0]).toBe("undrafted");
      // A season = points a game × games, falling with the pick.
      expect(Number(curve.rows[0][3])).toBeGreaterThan(Number(curve.rows[7][3]));
    }
    expect(rookies.tables!.find((t) => t.title?.startsWith("RB:"))!.note).toMatch(/work that left his room.*the best veteran there/);
    expect(rookies.tables!.find((t) => t.title?.startsWith("TE:"))!.note).toContain("weight, past round 1 −");
    expect(rookies.tables!.find((t) => t.title?.startsWith("Range"))!.rows).toHaveLength(4);
    const weekly = rookies.tables!.find((t) => t.title?.startsWith("In season"))!;
    expect(weekly.rows).toHaveLength(ROOKIE_BANDS.length);
    expect(weekly.rows[0][0]).toBe("round 1");
    expect(weekly.rows[3][0]).toBe("undrafted");
    expect(String(weekly.rows[0][1])).toMatch(/^×1\.\d\d \(\d+\)$/);
    // Without the weekly factors the table is left out.
    expect(modelRules({ ...FILES, rookieWeekly: undefined }).find((s) => s.key === "rookies")!.tables!.some((t) => t.title?.startsWith("In season"))).toBe(false);
  });

  it("lists each rate's window and the target-share regression", () => {
    const player = sections.find((s) => s.key === "player")!;
    expect(player.tables!.find((t) => t.title === "Each rate's window")!.rows).toHaveLength(Object.keys(FILES.player.params).length);
    expect(player.tables!.find((t) => t.title?.startsWith("Target-share regression"))!.rows).toHaveLength(FILES.player.shareFit!.tgt!.features.length);
  });
});
