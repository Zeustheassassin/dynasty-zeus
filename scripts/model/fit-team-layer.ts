// ============================================================
// Offline: fit and grade the team layer (stage 4 of the 2026-11-29
// prediction-model plan), then write the shipped model.
// ============================================================
//   npx jiti scripts/model/fit-team-layer.ts [firstTest=2022] [lastTest=2025]
//
// For each test season S (rolling folds, history.ts): every target's rating
// weights (halfLife × carry × prior, GRID) and ridge λ (LAMBDAS) are chosen
// by fitting on 2018…S−2 and scoring on S−1, then refit on 2018…S−1 and
// used on S. Graded on S against:
//   last-4      the team's average over its last 4 games (the naive bar)
//   alone       the model without Vegas
//   + Vegas     the model with the line's implied team total, margin, total
//   Vegas       the implied team total by itself (points only)
// The user's call (11/29): Vegas goes in only if it truly makes the model
// better; this prints the comparison for checkpoint 1.
//
// Writes lib/projections/models/teamLayer.json (the model fit on every
// season, weights chosen on the last one: what the live projections use; it
// holds coefficients only, from free nflverse data) and
// .model-data/backtest/team-layer-<first>-<last>.json + .md.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { fitDesign, makeDesign, predictLinear, type Design, type LinearModel } from "../../lib/projections/linearModel";
import { pointAccuracy, type PointAccuracy } from "../../lib/projections/reportCard";
import {
  lastGamesTeamMean, leagueMeans, ratingsBeforeGames, TEAM_TARGETS, teamFeatureNames, teamFeatures, teamGames, vegasView,
  type RatingParams, type TeamGame, type TeamLayerModel, type TeamTargetModel, type TeamVariant,
} from "../../lib/projections/teamLayer";
import { BACKTEST_DIR, HISTORY_FROM, loadGames, loadTeamGames, rollingFolds, writeJson } from "./history";

const [firstTest = 2022, lastTest = 2025] = process.argv.slice(2).filter((a) => /^\d{4}$/.test(a)).map(Number);
const MODEL_FILE = path.resolve(__dirname, "../../lib/projections/models/teamLayer.json");

const GRID: RatingParams[] = [];
for (const halfLife of [4, 8, 16]) for (const carry of [0.5, 1]) for (const prior of [2, 6]) GRID.push({ halfLife, carry, prior });
const LAMBDAS = [1, 30, 300, 1000, 3000];
const VARIANTS: TeamVariant[] = ["alone", "vegas"];

interface Prepared {
  played: TeamGame[];
  /** [target index] → each played team-game's Vegas start for "+ Vegas" (0 when the target has none). */
  start: number[][];
  /** [grid index][variant] → each played team-game's features (null = none). */
  X: Record<TeamVariant, (number[] | null)[]>[];
  /** [target index] → each played team-game's outcome. */
  y: number[][];
}

function prepare(seasons: number[]): Prepared & { tgs: TeamGame[] } {
  const games = seasons.flatMap(loadGames);
  const rows = seasons.flatMap(loadTeamGames);
  const tgs = teamGames(games, rows);
  const means = leagueMeans(rows);
  const played = tgs.filter((g) => g.row && g.oppRow);
  const X = GRID.map((p) => {
    const ratings = ratingsBeforeGames(tgs, means, p);
    return { alone: played.map((g) => teamFeatures(g, ratings, "alone")), vegas: played.map((g) => teamFeatures(g, ratings, "vegas")) };
  });
  const y = TEAM_TARGETS.map((t) => played.map((g) => t.get(g.row!)));
  const start = TEAM_TARGETS.map((t) => played.map((g) => {
    const v = vegasView(g);
    return t.vegasOffset && v ? t.vegasOffset(v) : 0;
  }));
  return { tgs, played, X, y, start };
}

interface Choice { grid: number; lambda: number }

function designFor(P: Prepared, seasons: ReadonlySet<number>, grid: number, variant: TeamVariant): { design: Design; idx: number[] } {
  const idx = P.played.map((_, i) => i).filter((i) => seasons.has(P.played[i].season) && P.X[grid][variant][i]);
  return { design: makeDesign(teamFeatureNames(variant), idx.map((i) => P.X[grid][variant][i]!)), idx };
}

/** The value a variant fits: the outcome, or for "+ Vegas" with a Vegas start, the outcome minus the start. */
const fitTarget = (P: Prepared, ti: number, i: number, variant: TeamVariant) => P.y[ti][i] - (variant === "vegas" ? P.start[ti][i] : 0);
const startOf = (P: Prepared, ti: number, i: number, variant: TeamVariant) => (variant === "vegas" ? P.start[ti][i] : 0);

/** Every target's weights and λ for one variant: fit on `train` minus its last season, scored on that season. */
function choose(P: Prepared, train: number[], variant: TeamVariant): Choice[] {
  const fitSeasons = new Set(train.slice(0, -1));
  const val = train[train.length - 1];
  const best: { mae: number; choice: Choice }[] = TEAM_TARGETS.map(() => ({ mae: Infinity, choice: { grid: 0, lambda: LAMBDAS[0] } }));
  for (let grid = 0; grid < GRID.length; grid++) {
    const { design, idx } = designFor(P, fitSeasons, grid, variant);
    const valIdx = P.played.map((_, i) => i).filter((i) => P.played[i].season === val && P.X[grid][variant][i]);
    TEAM_TARGETS.forEach((_, ti) => {
      for (const lambda of LAMBDAS) {
        const m = fitDesign(design, idx.map((i) => fitTarget(P, ti, i, variant)), lambda);
        const mae = valIdx.reduce((s, i) => s + Math.abs(startOf(P, ti, i, variant) + predictLinear(m, P.X[grid][variant][i]!) - P.y[ti][i]), 0) / valIdx.length;
        if (mae < best[ti].mae) best[ti] = { mae, choice: { grid, lambda } };
      }
    });
  }
  return best.map((b) => b.choice);
}

/** Every target's model for one variant on `train`, with the chosen weights. */
function fitAll(P: Prepared, train: number[], variant: TeamVariant, choices: Choice[]): LinearModel[] {
  const seasons = new Set(train);
  const designs = new Map<number, { design: Design; idx: number[] }>();
  return TEAM_TARGETS.map((_, ti) => {
    const { grid, lambda } = choices[ti];
    let d = designs.get(grid);
    if (!d) designs.set(grid, (d = designFor(P, seasons, grid, variant)));
    return fitDesign(d.design, d.idx.map((i) => fitTarget(P, ti, i, variant)), lambda);
  });
}

interface Graded { season: number; actual: number; last4: number; alone: number; vegas: number; implied: number }

const fmt = (x: number | null, d = 2) => (x == null || !Number.isFinite(x) ? "–" : x.toFixed(d));
const accLine = (label: string, a: PointAccuracy) =>
  `  ${label.padEnd(14)}${fmt(a.mae).padStart(8)}${fmt(a.rmse).padStart(8)}${fmt(a.bias).padStart(8)}${fmt(a.r).padStart(7)}${fmt(a.slope).padStart(7)}`;
const paramLabel = (c: Choice) => { const p = GRID[c.grid]; return `half-life ${p.halfLife} g, carry ${p.carry}, prior ${p.prior} g, λ ${c.lambda}`; };

async function main() {
  const t0 = Date.now();
  const seasons: number[] = [];
  for (let s = HISTORY_FROM; s <= lastTest; s++) seasons.push(s);
  const P = prepare(seasons);
  console.log(`${P.played.length} team-games ${HISTORY_FROM}–${lastTest}, ${GRID.length} rating settings · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const last4 = TEAM_TARGETS.map((t) => lastGamesTeamMean(P.tgs, t));

  const graded: Graded[][] = TEAM_TARGETS.map(() => []);
  const foldChoices: Record<number, Record<TeamVariant, Choice[]>> = {};
  for (const fold of rollingFolds(firstTest, lastTest)) {
    const choices = { alone: choose(P, fold.train, "alone"), vegas: choose(P, fold.train, "vegas") };
    foldChoices[fold.test] = choices;
    const models = { alone: fitAll(P, fold.train, "alone", choices.alone), vegas: fitAll(P, fold.train, "vegas", choices.vegas) };
    P.played.forEach((g, i) => {
      if (g.season !== fold.test) return;
      TEAM_TARGETS.forEach((_, ti) => {
        const xa = P.X[choices.alone[ti].grid].alone[i];
        const xv = P.X[choices.vegas[ti].grid].vegas[i];
        const l4 = last4[ti].get(`${g.gameId}|${g.team}`);
        if (!xa || !xv || l4 == null) return;
        graded[ti].push({
          season: g.season, actual: P.y[ti][i], last4: l4,
          alone: predictLinear(models.alone[ti], xa), vegas: P.start[ti][i] + predictLinear(models.vegas[ti], xv),
          implied: vegasView(g)?.teamTotal ?? NaN,
        });
      });
    });
    console.log(`fold ${fold.test} done · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }

  // The shipped model: every season, weights chosen on the last.
  const finalChoices = { alone: choose(P, seasons, "alone"), vegas: choose(P, seasons, "vegas") };
  const finalModels = { alone: fitAll(P, seasons, "alone", finalChoices.alone), vegas: fitAll(P, seasons, "vegas", finalChoices.vegas) };
  const shipped: TeamLayerModel = { builtAt: new Date().toISOString(), trainedOn: seasons, targets: {} };
  TEAM_TARGETS.forEach((t, ti) => {
    const tm: TeamTargetModel = {
      params: { alone: GRID[finalChoices.alone[ti].grid], vegas: GRID[finalChoices.vegas[ti].grid] },
      models: { alone: finalModels.alone[ti], vegas: finalModels.vegas[ti] },
      vegasOffset: !!t.vegasOffset,
    };
    shipped.targets[t.key] = tm;
  });

  // ── Report ──
  const out: string[] = [];
  out.push(`Team layer backtest ${firstTest}–${lastTest} (each season predicted by a fit on the seasons before it)`);
  out.push(`MAE / RMSE / bias / r / slope per team-game; "+ Vegas" adds the line's implied team total, margin and game total.`);
  TEAM_TARGETS.forEach((t, ti) => {
    const g = graded[ti];
    const acc = (f: (x: Graded) => number, rows = g) => pointAccuracy(rows.map((x) => ({ p: f(x), a: x.actual })));
    out.push("");
    out.push(`${t.label} · ${g.length} team-games · real average ${fmt(g.reduce((s, x) => s + x.actual, 0) / g.length, 1)}`);
    out.push(`  ${"".padEnd(14)}${"MAE".padStart(8)}${"RMSE".padStart(8)}${"bias".padStart(8)}${"r".padStart(7)}${"slope".padStart(7)}`);
    out.push(accLine("last-4", acc((x) => x.last4)));
    out.push(accLine("model alone", acc((x) => x.alone)));
    out.push(accLine(t.vegasOffset ? "Vegas + model" : "model + Vegas", acc((x) => x.vegas)));
    if (t.key === "points") out.push(accLine("Vegas alone", acc((x) => x.implied)));
    const bySeason = [...new Set(g.map((x) => x.season))].map((s) => {
      const rows = g.filter((x) => x.season === s);
      return `${s} ${fmt(acc((x) => x.alone, rows).mae)} / ${fmt(acc((x) => x.vegas, rows).mae)}${t.key === "points" ? ` / ${fmt(acc((x) => x.implied, rows).mae)}` : ""}`;
    });
    out.push(`  by season (alone / + Vegas${t.key === "points" ? " / Vegas" : ""}): ${bySeason.join(" · ")}`);
    out.push(`  shipped weights: alone ${paramLabel(finalChoices.alone[ti])}; + Vegas ${paramLabel(finalChoices.vegas[ti])}`);
  });
  out.push("");
  out.push("Biggest effects in the shipped model (one standard deviation of the feature → change in the target):");
  for (const key of ["dropbacks", "designed_rushes", "points"]) {
    for (const variant of VARIANTS) {
      const m = shipped.targets[key].models[variant];
      const top = m.features.map((f, j) => ({ f, b: m.beta[j] })).sort((a, b) => Math.abs(b.b) - Math.abs(a.b)).slice(0, 8);
      out.push(`  ${key} (${variant}): ` + top.map((x) => `${x.f} ${x.b >= 0 ? "+" : ""}${x.b.toFixed(2)}`).join(", "));
    }
  }
  const text = out.join("\n");
  console.log("\n" + text);

  fs.mkdirSync(path.dirname(MODEL_FILE), { recursive: true });
  fs.writeFileSync(MODEL_FILE, JSON.stringify(shipped, (_k, v) => (typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v), 0) + "\n");
  const base = path.join(BACKTEST_DIR, `team-layer-${firstTest}-${lastTest}`);
  writeJson(`${base}.json`, { builtAt: shipped.builtAt, grid: GRID, lambdas: LAMBDAS, foldChoices, graded });
  fs.writeFileSync(`${base}.md`, "```\n" + text + "\n```\n");
  console.log(`\nSaved ${path.relative(process.cwd(), MODEL_FILE)} (${(fs.statSync(MODEL_FILE).size / 1024).toFixed(0)} KB), ${base}.json and .md · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
