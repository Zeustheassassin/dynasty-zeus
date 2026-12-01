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

const MODELS = path.resolve(__dirname, "../../../lib/projections/models");
const FILES: ModelFiles = {
  team: JSON.parse(fs.readFileSync(path.join(MODELS, "teamLayer.json"), "utf8")) as TeamLayerModel,
  player: JSON.parse(fs.readFileSync(path.join(MODELS, "playerLayer.json"), "utf8")) as PlayerLayerModel,
  availability: AVAILABILITY_MODEL,
  ranges: RANGES_MODEL,
  seasonSim: JSON.parse(fs.readFileSync(path.join(MODELS, "seasonSim.json"), "utf8")) as SeasonSimModel,
  nextSeason: JSON.parse(fs.readFileSync(path.join(MODELS, "nextSeason.json"), "utf8")) as NextSeasonModel,
};

describe("modelRules", () => {
  const sections = modelRules(FILES);

  it("has a section for each layer, in the order a projection is built", () => {
    expect(sections.map((s) => s.key)).toEqual(["suits", "team", "player", "defense", "ranges", "calls", "ros", "next"]);
    // Without the stage-14 files the two sections are left out.
    expect(modelRules({ ...FILES, seasonSim: undefined, nextSeason: undefined }).map((s) => s.key)).toEqual(["suits", "team", "player", "defense", "ranges", "calls"]);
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

  it("lists each rate's window and the target-share regression", () => {
    const player = sections.find((s) => s.key === "player")!;
    expect(player.tables!.find((t) => t.title === "Each rate's window")!.rows).toHaveLength(Object.keys(FILES.player.params).length);
    expect(player.tables!.find((t) => t.title?.startsWith("Target-share regression"))!.rows).toHaveLength(FILES.player.shareFit!.tgt!.features.length);
  });
});
