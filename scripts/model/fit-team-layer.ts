// ============================================================
// Offline: fit and grade the team layer (stage 4 of the 2026-11-29
// prediction-model plan), then write the shipped model.
// ============================================================
//   npx jiti scripts/model/fit-team-layer.ts [firstTest=2022] [lastTest=2025]
//        [--groups=weather,qb,caller|none] [--no-ablate] [--no-ship]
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
// Stage 8: each context group (teamContext.ts: weather, the starting QB's
// profile, the play-caller) graded on its own and all together against the
// stage-4 features ("none"), overall and on the games it's about (windy,
// cold, wet; a QB change; a caller ≤ 4 games into the job). --groups picks
// what ships (default all three); --no-ablate grades only none vs shipped.
//
// Writes lib/projections/models/teamLayer.json (the model fit on every
// season, weights chosen on the last one: what the live projections use; it
// holds coefficients only, from free nflverse data),
// lib/projections/models/contextHistory.json (each QB's and play-caller's
// per-season sums: the seasons the live tables no longer hold) and
// .model-data/backtest/team-layer-<first>-<last>.json + .md.
// ============================================================

import fs from "node:fs";
import path from "node:path";
import { predictLinear } from "../../lib/projections/linearModel";
import { pointAccuracy, type PointAccuracy } from "../../lib/projections/reportCard";
import { lastGamesTeamMean, TEAM_TARGETS, vegasView, type TeamVariant } from "../../lib/projections/teamLayer";
import { buildContextHistory, CONTEXT_GROUPS, type ContextGroup, type TeamGameContext } from "../../lib/projections/teamContext";
import { callerResolver } from "../../lib/projections/playCallers";
import { contextGames } from "../../lib/projections/contextRun";
import { offlineContext } from "./contextData";
import { BACKTEST_DIR, HISTORY_FROM, loadGames, loadPlayerGames, loadTeamGames, rollingFolds, writeJson } from "./history";
import { buildTeamLayerModel, chooseBoth, fitAll, GRID, LAMBDAS, prepare, VARIANTS, type Choice, type Prepared } from "./teamLayerFit";

const args = process.argv.slice(2);
const [firstTest = 2022, lastTest = 2025] = args.filter((a) => /^\d{4}$/.test(a)).map(Number);
const NO_SHIP = args.includes("--no-ship");
const ABLATE = !args.includes("--no-ablate");
const groupsArg = args.find((a) => a.startsWith("--groups="))?.slice("--groups=".length) ?? CONTEXT_GROUPS.join(",");
const SHIP_GROUPS = (groupsArg === "none" ? [] : groupsArg.split(",").filter(Boolean)) as ContextGroup[];
for (const g of SHIP_GROUPS) if (!CONTEXT_GROUPS.includes(g)) throw new Error(`unknown group ${g} (want ${CONTEXT_GROUPS.join(", ")} or none)`);
const MODEL_FILE = path.resolve(__dirname, "../../lib/projections/models/teamLayer.json");
const HISTORY_FILE = path.resolve(__dirname, "../../lib/projections/models/contextHistory.json");

interface Graded { season: number; actual: number; last4: number; alone: number; vegas: number; implied: number; tags: string[] }
interface FeatureSet { label: string; groups: ContextGroup[]; P: Prepared }

const fmt = (x: number | null, d = 2) => (x == null || !Number.isFinite(x) ? "–" : x.toFixed(d));
const accLine = (label: string, a: PointAccuracy) =>
  `  ${label.padEnd(24)}${fmt(a.mae).padStart(8)}${fmt(a.rmse).padStart(8)}${fmt(a.bias).padStart(8)}${fmt(a.r).padStart(7)}${fmt(a.slope).padStart(7)}`;
const paramLabel = (c: Choice) => { const p = GRID[c.grid]; return `half-life ${p.halfLife} g, carry ${p.carry}, prior ${p.prior} g, λ ${c.lambda}`; };
const sameGroups = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** The situations each context group is about, for one team-game. */
function tagsOf(c: TeamGameContext | undefined, qbChange: boolean): string[] {
  const t: string[] = [];
  const w = c?.weather;
  if (w && w.wind_mph >= 15) t.push("wind 15+");
  if (w && w.temp_f <= 32) t.push("freezing");
  if (w && (w.precip_in >= 0.05 || w.snow_in >= 0.1)) t.push("rain / snow");
  if (qbChange) t.push("QB change");
  if (c?.qb && c.qb.exp < Math.log1p(5)) t.push("QB < 500 dropbacks");
  if (c && c.callerNew >= 0.5) t.push("caller ≤ 4 games in");
  return t;
}
const TAGS = ["wind 15+", "freezing", "rain / snow", "QB change", "QB < 500 dropbacks", "caller ≤ 4 games in"];

/** Context feature name prefixes per group (the report's coefficient lines). */
const GROUP_PREFIX: Record<ContextGroup, string[]> = { weather: ["wx_"], qb: ["qb_", "opp_qb_"], caller: ["caller_", "hc_new"] };

async function main() {
  const t0 = Date.now();
  const seasons: number[] = [];
  for (let s = HISTORY_FROM; s <= lastTest; s++) seasons.push(s);
  const games = seasons.flatMap(loadGames);
  const teamRows = seasons.flatMap(loadTeamGames);
  const playerRows = seasons.flatMap(loadPlayerGames);
  const context = offlineContext({ games, teamRows, playerRows, groups: [...CONTEXT_GROUPS] });
  const prior = Object.fromEntries(Object.entries(context.params.qbPrior).map(([k, v]) => [k, Math.round(v * 1000) / 1000]));
  console.log(`context: ${context.byGame.size} team-games, weather missing for ${context.weatherMissing} outdoor games · QB prior ${JSON.stringify(prior)} · ${((Date.now() - t0) / 1000).toFixed(1)} s`);

  const wanted: { label: string; groups: ContextGroup[] }[] = [{ label: "none", groups: [] }];
  if (ABLATE) for (const g of CONTEXT_GROUPS) wanted.push({ label: g, groups: [g] });
  if (!wanted.some((w) => sameGroups(w.groups, SHIP_GROUPS))) wanted.push({ label: SHIP_GROUPS.join(" + "), groups: SHIP_GROUPS });
  if (ABLATE && !wanted.some((w) => sameGroups(w.groups, [...CONTEXT_GROUPS]))) wanted.push({ label: "all", groups: [...CONTEXT_GROUPS] });
  const sets: FeatureSet[] = wanted.map((w) => ({ ...w, P: prepare(seasons, context, w.groups) }));
  const P0 = sets[0].P;
  console.log(`${P0.played.length} team-games ${HISTORY_FROM}–${lastTest}, ${GRID.length} rating settings, ${sets.length} feature sets · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const last4 = TEAM_TARGETS.map((t) => lastGamesTeamMean(P0.tgs, t));

  // A QB change: this game's starter isn't the one of the team's previous game.
  const qbChange = new Map<string, boolean>();
  const lastQb = new Map<string, string | null>();
  for (const g of P0.tgs) {
    const prev = lastQb.get(g.team);
    qbChange.set(`${g.gameId}|${g.team}`, !!(g.qb && prev && g.qb !== prev));
    if (g.row) lastQb.set(g.team, g.qb);
  }
  const tags = P0.played.map((g) => tagsOf(context.byGame.get(`${g.gameId}|${g.team}`), qbChange.get(`${g.gameId}|${g.team}`) ?? false));

  const graded: Graded[][][] = sets.map(() => TEAM_TARGETS.map(() => []));
  const foldChoices: Record<string, Record<number, Record<TeamVariant, Choice[]>>> = {};
  for (const fold of rollingFolds(firstTest, lastTest)) {
    sets.forEach((set, si) => {
      const { P } = set;
      const choices = chooseBoth(P, fold.train);
      (foldChoices[set.label] ??= {})[fold.test] = choices;
      const models = { alone: fitAll(P, fold.train, "alone", choices.alone), vegas: fitAll(P, fold.train, "vegas", choices.vegas) };
      P.played.forEach((g, i) => {
        if (g.season !== fold.test) return;
        TEAM_TARGETS.forEach((_, ti) => {
          const xa = P.X[choices.alone[ti].grid].alone[i];
          const xv = P.X[choices.vegas[ti].grid].vegas[i];
          const l4 = last4[ti].get(`${g.gameId}|${g.team}`);
          if (!xa || !xv || l4 == null) return;
          graded[si][ti].push({
            season: g.season, actual: P.y[ti][i], last4: l4,
            alone: predictLinear(models.alone[ti], xa), vegas: P.start[ti][i] + predictLinear(models.vegas[ti], xv),
            implied: vegasView(g)?.teamTotal ?? NaN, tags: tags[i],
          });
        });
      });
    });
    console.log(`fold ${fold.test} done · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }

  // The shipped model: every season, weights chosen on the last.
  const shipSet = sets.find((s) => sameGroups(s.groups, SHIP_GROUPS))!;
  const finalChoices = chooseBoth(shipSet.P, seasons);
  const shipped = buildTeamLayerModel(shipSet.P, seasons, finalChoices);

  // ── Report ──
  const out: string[] = [];
  out.push(`Team layer backtest ${firstTest}–${lastTest} (each season predicted by a fit on the seasons before it)`);
  out.push(`MAE / RMSE / bias / r / slope per team-game; "+ Vegas" adds the line's implied team total, margin and game total.`);
  out.push(`Context sets (stage 8): ${sets.map((s) => `${s.label} = [${s.groups.join(", ") || "stage-4 features"}]`).join(" · ")}; shipped: ${shipSet.label}`);
  TEAM_TARGETS.forEach((t, ti) => {
    const g0 = graded[0][ti];
    const acc = (rows: Graded[], f: (x: Graded) => number) => pointAccuracy(rows.map((x) => ({ p: f(x), a: x.actual })));
    out.push("");
    out.push(`${t.label} · ${g0.length} team-games · real average ${fmt(g0.reduce((s, x) => s + x.actual, 0) / g0.length, 1)}`);
    out.push(`  ${"".padEnd(24)}${"MAE".padStart(8)}${"RMSE".padStart(8)}${"bias".padStart(8)}${"r".padStart(7)}${"slope".padStart(7)}`);
    out.push(accLine("last-4", acc(g0, (x) => x.last4)));
    sets.forEach((set, si) => {
      out.push(accLine(`alone (${set.label})`, acc(graded[si][ti], (x) => x.alone)));
      out.push(accLine(`${t.vegasOffset ? "Vegas + model" : "+ Vegas"} (${set.label})`, acc(graded[si][ti], (x) => x.vegas)));
    });
    if (t.key === "points") out.push(accLine("Vegas alone", acc(g0, (x) => x.implied)));
    // The situations: MAE per set, alone / + Vegas (every set grades the same team-games in the same order).
    for (const tag of TAGS) {
      const idx = g0.map((x, i) => (x.tags.includes(tag) ? i : -1)).filter((i) => i >= 0);
      if (idx.length < 20) continue;
      const cell = (si: number, f: (x: Graded) => number) => fmt(acc(idx.map((i) => graded[si][ti][i]), f).mae);
      out.push(`  ${tag.padEnd(22)} n ${String(idx.length).padStart(4)} · ` + sets.map((s, si) => `${s.label} ${cell(si, (x) => x.alone)} / ${cell(si, (x) => x.vegas)}`).join(" · "));
    }
    const bySeason = [...new Set(g0.map((x) => x.season))].map((season) => {
      const cells = sets.map((_, si) => fmt(acc(graded[si][ti].filter((x) => x.season === season), (x) => x.vegas).mae));
      return `${season} ${cells.join(" / ")}`;
    });
    out.push(`  + Vegas by season (${sets.map((s) => s.label).join(" / ")}): ${bySeason.join(" · ")}`);
    out.push(`  shipped weights: alone ${paramLabel(finalChoices.alone[ti])}; + Vegas ${paramLabel(finalChoices.vegas[ti])}`);
  });
  out.push("");
  out.push("Biggest effects in the shipped model (one standard deviation of the feature → change in the target):");
  for (const key of ["dropbacks", "designed_rushes", "points", "pass_yd"]) {
    for (const variant of VARIANTS) {
      const m = shipped.targets[key].models[variant];
      const top = m.features.map((f, j) => ({ f, b: m.beta[j] })).sort((a, b) => Math.abs(b.b) - Math.abs(a.b)).slice(0, 8);
      out.push(`  ${key} (${variant}): ` + top.map((x) => `${x.f} ${x.b >= 0 ? "+" : ""}${x.b.toFixed(2)}`).join(", "));
    }
  }
  if (shipSet.groups.length) {
    const prefixes = shipSet.groups.flatMap((g) => GROUP_PREFIX[g]);
    out.push("Context coefficients in the shipped model (+ Vegas, per standard deviation):");
    for (const t of TEAM_TARGETS) {
      const m = shipped.targets[t.key].models.vegas;
      const ctx = m.features.map((f, j) => ({ f, b: m.beta[j] })).filter((x) => prefixes.some((n) => x.f.startsWith(n)));
      out.push(`  ${t.key}: ` + ctx.map((x) => `${x.f} ${x.b >= 0 ? "+" : ""}${x.b.toFixed(2)}`).join(", "));
    }
  }
  const text = out.join("\n");
  console.log("\n" + text);

  const base = path.join(BACKTEST_DIR, `team-layer-${firstTest}-${lastTest}`);
  writeJson(`${base}.json`, { builtAt: shipped.builtAt, grid: GRID, lambdas: LAMBDAS, sets: sets.map((s) => ({ label: s.label, groups: s.groups })), foldChoices, graded });
  fs.writeFileSync(`${base}.md`, "```\n" + text + "\n```\n");
  if (NO_SHIP) {
    console.log(`\nSaved ${base}.json and .md (shipped model untouched) · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    return;
  }
  const round6 = (_k: string, v: unknown) => (typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v);
  fs.mkdirSync(path.dirname(MODEL_FILE), { recursive: true });
  fs.writeFileSync(MODEL_FILE, JSON.stringify(shipped, round6, 0) + "\n");
  const history = buildContextHistory(playerRows, contextGames(games, teamRows), callerResolver(context.callerRows), seasons);
  fs.writeFileSync(HISTORY_FILE, JSON.stringify(history) + "\n");
  console.log(`\nSaved ${path.relative(process.cwd(), MODEL_FILE)} (${(fs.statSync(MODEL_FILE).size / 1024).toFixed(0)} KB), ${path.relative(process.cwd(), HISTORY_FILE)} (${(fs.statSync(HISTORY_FILE).size / 1024).toFixed(0)} KB), ${base}.json and .md · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
