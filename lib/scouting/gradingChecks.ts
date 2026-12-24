// The Grading checks (Analysis → Grading): where every Stage 4 piece that
// waits on data stands. Pure. Run it whenever; it's meant to be read after a
// few weeks of tagged charting.
//
//   - Tag corrections (tagCorrection.ts): per model, each difficulty tag's
//     tagged and "on" plays, whether it's switched on, and — once there's
//     enough to test — the held-out result on top of what's already on
//     (switch a tag on in ENABLED_TAG_CORRECTIONS only when it clears the
//     bar: better held out, in most folds, and past the chance check).
//   - Sub-routes (WR SAE / cSAE and TE-SAER): every sub-route charted, its
//     win rate against the rest of its route family's split routes, how far
//     it is from a test and from the ~100-route mark, and its held-out test
//     (switched on in ENABLED_SUB_ROUTES when it clears the same bar, or at
//     500 routes).
//   - The chance check (chanceJobs): the slow part of that bar, one job per
//     tag or sub-route that's off and better held out in most folds. The page
//     runs them a shuffle at a time and Due now lists only what clears.
//   - Era scale: the mean residual of imported, in-app and tagged plays under
//     each model, and whether the tagged era has drifted from the in-app one
//     (the fix is RECENTER_TAGGED).
//   - AE Score components (aeComponents.ts): weight, pool, spread, trust and
//     opponent effect of each per-player component.
import type { Prospect, QBPlay, RBPlay, ScoutingGame, TEPlay } from "../types";
import {
  QB_MODEL_SPEC, RB_MODEL_SPEC, TE_ROUTE_MODEL_SPEC, TE_BLOCK_MODEL_SPEC, fitSpec,
  type AEModelSpec,
} from "./aboveExpected";
import { expectedFor, fitFromPlays, type FittedDifficulty } from "./difficultyModel";
import {
  CHANCE_SHUFFLES, CORRECTION_LABEL, RECENTER_TAGGED,
  chanceContext, clearsFolds, eraDrift, eraResiduals, heldOutSubRouteTests, heldOutTagTest,
  situationFilled, subRouteChanceRun, subRouteReadiness, tagChanceRun, tagReadiness,
  type ChanceContext, type ChanceRun, type CorrectionKey, type CorrectionInputs, type EraDrift, type EraResiduals,
  type SubRouteReadiness, type TagReadiness, type TagTestResult,
} from "./tagCorrection";
import { isTaggedPlay, playEra, gameSource } from "./playEra";
import {
  buildWRModel, fitWRGradingModel, wrGradingCells,
  type ProspectGameRouteCellsRow, type WRGradingCell,
} from "./aggregateMerge";
import { buildAEComposite, type CompositePos, type MetricSpread } from "./aeComposite";
import { buildComponents, type GradingData } from "./aeComponents";
import { tagStatReps } from "./tagStats";
import { learnOpponents, tierGames } from "./opponentTier";
import { gameCovariates, resolveGameContexts } from "./gameContext";
import { routeAlignmentMix } from "./alignmentMix";
import { chartedSeasonRows } from "./middleUsage";
import type { CountStatResult } from "./countComponents";

export interface ModelCheck {
  key: CorrectionKey;
  label: string;
  readiness: TagReadiness[];
  /** Held-out results for the testable tags (empty until any is). */
  tests: TagTestResult[];
  /** Route models only (WR SAE, TE-SAER): every sub-route charted, and the
   *  testable ones' held-out results (`column` = the sub-route's id). */
  subRoutes: SubRouteReadiness[];
  subRouteTests: TagTestResult[];
  eras: EraResiduals;
  drift: EraDrift;
  recentered: boolean;
}

export interface ComponentCheck {
  result: CountStatResult;
  spread: MetricSpread | undefined;
  /** Median trust τ² / (τ² + v) over the qualified prospects (null = not ready). */
  medianTrust: number | null;
}

export interface GradingReport {
  models: ModelCheck[];
  components: Record<CompositePos, ComponentCheck[]>;
}

export interface GradingInputs {
  prospects: readonly Pick<Prospect, "id" | "position">[];
  games: readonly ScoutingGame[];
  qbPlays: QBPlay[];
  rbPlays: RBPlay[];
  tePlays: TEPlay[];
  /** prospect_game_route_cells (058); null when it didn't load. */
  gameRouteCells: readonly ProspectGameRouteCellsRow[] | null;
  gradingData: GradingData;
}

/** A model's training rows (plays or WR cells) and how its tests read them. */
interface ModelSetup<T extends object> {
  key: CorrectionKey;
  rows: readonly T[];
  inp: CorrectionInputs<T>;
  /** Today's model without a fold's prospects, for a held-out test. */
  buildBase: (rows: readonly T[]) => FittedDifficulty<T>;
  prospectOf: (row: T) => string | undefined;
  gameOf: (row: T) => string;
  eraOf: (row: T) => ReturnType<typeof playEra>;
  /** A row standing for several plays, as one row per play (the chance check shuffles play by play). */
  unitsOf?: (row: T) => readonly T[];
}

// One model's checks, with the model as the metric uses it (any correction on).
function modelCheck<T extends object>(setup: ModelSetup<T>, fitted: FittedDifficulty<T>): ModelCheck {
  const { key, rows, inp, buildBase, prospectOf, eraOf } = setup;
  const count = inp.countOf ?? (() => 1);
  const model = fitted.model;
  // Each row's summed residual (pts) and squared residual under the model as
  // the metric uses it (with any correction on).
  const e = (row: T) => (model ? expectedFor({ ...fitted, model }, row) : 0);
  const resid = (row: T) => 100 * count(row) * (inp.outcome(row) - e(row));
  const sq = (row: T) => {
    const p = e(row), y = inp.outcome(row), n = count(row);
    // A cell of n plays with k = y·n successes: k(1−p)² + (n−k)p²; a single play: (y − p)².
    return 1e4 * (n === 1 ? (y - p) ** 2 : y * n * (1 - p) ** 2 + (n - y * n) * p * p);
  };
  const eras = model ? eraResiduals(rows, eraOf, resid, count, sq) : {};
  const routeModel = key === "wr_sae" || key === "te_saer";
  const subRoutes = routeModel ? subRouteReadiness(key, inp, prospectOf) : [];
  return {
    key,
    label: CORRECTION_LABEL[key],
    readiness: tagReadiness(key, inp, prospectOf),
    tests: heldOutTagTest(key, inp, prospectOf, buildBase),
    subRoutes,
    subRouteTests: routeModel ? heldOutSubRouteTests(key, inp, prospectOf, buildBase, subRoutes) : [],
    eras,
    drift: eraDrift(eras),
    recentered: RECENTER_TAGGED[key],
  };
}

function playSetup<T extends { game_id: string }>(
  spec: AEModelSpec<T>,
  plays: T[],
  gamesById: ReadonlyMap<string, ScoutingGame>,
): ModelSetup<T> {
  const rows = spec.select(plays);
  return {
    key: spec.key,
    rows,
    // A carry whose down and distance were filled in later (tagCorrection.ts situationFilled) isn't one of the
    // model's tagged plays: it stays out of the tag tests and keeps its game's era, as before the fill.
    inp: { rows, outcome: spec.outcome, tagged: (pl: T) => isTaggedPlay(pl, spec.pos) && !situationFilled(spec.key, pl) },
    buildBase: (train) => fitFromPlays([...train], spec.design, spec.outcome, spec.lambda),
    prospectOf: (pl) => gamesById.get(pl.game_id)?.prospect_id,
    gameOf: (pl) => pl.game_id,
    eraOf: (pl) => (isTaggedPlay(pl, spec.pos) && situationFilled(spec.key, pl)
      ? gameSource(gamesById.get(pl.game_id))
      : playEra(pl, gamesById.get(pl.game_id), spec.pos)),
  };
}

function wrSetup(inp: GradingInputs, gamesById: ReadonlyMap<string, ScoutingGame>): ModelSetup<WRGradingCell> | null {
  if (!inp.gameRouteCells) return null;
  const cells = wrGradingCells(inp.gameRouteCells, inp.gradingData.routeTagCells, inp.games);
  return {
    key: "wr_sae",
    rows: cells,
    inp: { rows: cells, outcome: (c) => c.open / c.n, tagged: (c) => c.tagged === true, countOf: (c) => c.n },
    buildBase: (train) => fitWRGradingModel(train),
    prospectOf: (c) => c.prospect_id,
    gameOf: (c) => c.game_id,
    eraOf: (c) => (c.tagged ? "tagged" : gameSource(gamesById.get(c.game_id))),
    // A cell of n routes with k open: k open routes, then n − k not.
    unitsOf: (c) => (c.n > 1 ? Array.from({ length: c.n }, (_, i) => ({ ...c, n: 1, open: i < c.open ? 1 : 0 })) : [c]),
  };
}

// ── The chance check's jobs ──────────────────────────────────────────────

export type ChanceKind = "tag" | "sub_route";
/** A chance result's key: the kind, the model and the tag column or sub-route id. */
export const chanceId = (kind: ChanceKind, model: CorrectionKey, column: string) => `${kind}|${model}:${column}`;

export interface ChanceJob {
  id: string;
  kind: ChanceKind;
  model: CorrectionKey;
  /** The tag's column, or the sub-route's id. */
  column: string;
  label: string;
  /** Changes whenever the data or the test behind the job does: a saved result is good while it matches. */
  signature: string;
  /** Builds the run (the model's folds are fit on the first step, once per model). Null if it can't run. */
  start(): ChanceRun | null;
}

const signatureOf = (kind: ChanceKind, t: TagTestResult, plays: number, onPlays: number) =>
  [kind, CHANCE_SHUFFLES, Math.round(plays), Math.round(onPlays), t.baseLoss.toFixed(9), t.withLoss.toFixed(9), `${t.foldsBetter}/${t.foldsRun}`].join("|");

// One model's jobs. Its rows and folds are built when its first job starts.
function modelJobs<T extends object>(m: ModelCheck, setup: () => ModelSetup<T> | null): ChanceJob[] {
  let ctx: ChanceContext<T> | null | undefined;
  const context = () => {
    if (ctx === undefined) {
      const s = setup();
      ctx = s ? chanceContext(s.inp, s.prospectOf, s.buildBase, s.unitsOf) : null;
    }
    return ctx;
  };
  const jobs: ChanceJob[] = [];
  const tests = new Map(m.tests.map((t) => [t.column, t]));
  for (const r of m.readiness) {
    const t = tests.get(r.column);
    if (r.enabled || !t || !clearsFolds(t)) continue;
    const onPlays = Object.values(r.onPlays).reduce((a, b) => a + b, 0);
    jobs.push({
      id: chanceId("tag", m.key, r.column), kind: "tag", model: m.key, column: r.column, label: `${m.label}: ${r.label}`,
      signature: signatureOf("tag", t, r.taggedPlays, onPlays),
      start: () => { const c = context(); return c ? tagChanceRun(c, m.key, r.column) : null; },
    });
  }
  const subTests = new Map(m.subRouteTests.map((t) => [t.column, t]));
  for (const r of m.subRoutes) {
    const t = subTests.get(r.id);
    if (r.enabled || !t || !clearsFolds(t)) continue;
    jobs.push({
      id: chanceId("sub_route", m.key, r.id), kind: "sub_route", model: m.key, column: r.id, label: `${m.label}: ${r.label}`,
      signature: signatureOf("sub_route", t, r.reps + r.restReps, r.reps),
      start: () => { const c = context(); return c ? subRouteChanceRun(c, m.key, r.id) : null; },
    });
  }
  return jobs;
}

/**
 * One job per tag or sub-route that's off and better held out in most folds
 * (the report's tests): the only ones the chance check can still pass. The
 * rest of the bar is theirs already, or already lost.
 */
export function chanceJobs(inp: GradingInputs, report: GradingReport): ChanceJob[] {
  const gamesById = new Map(inp.games.map((g) => [g.id, g]));
  return report.models.flatMap((m) => {
    switch (m.key) {
      case "qb_aae": return modelJobs(m, () => playSetup(QB_MODEL_SPEC, inp.qbPlays, gamesById));
      case "rb_srae": return modelJobs(m, () => playSetup(RB_MODEL_SPEC, inp.rbPlays, gamesById));
      case "wr_sae": return modelJobs(m, () => wrSetup(inp, gamesById));
      case "te_saer": return modelJobs(m, () => playSetup(TE_ROUTE_MODEL_SPEC, inp.tePlays, gamesById));
      case "te_saeb": return modelJobs(m, () => playSetup(TE_BLOCK_MODEL_SPEC, inp.tePlays, gamesById));
    }
  });
}

const median = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : null);

export function buildGradingReport(inp: GradingInputs): GradingReport {
  const gamesById = new Map(inp.games.map((g) => [g.id, g]));
  const playCheck = <T extends { game_id: string }>(spec: AEModelSpec<T>, plays: T[]) =>
    modelCheck(playSetup(spec, plays, gamesById), fitSpec(spec, plays));
  const wr = wrSetup(inp, gamesById);
  const models: ModelCheck[] = [
    playCheck(QB_MODEL_SPEC, inp.qbPlays),
    playCheck(RB_MODEL_SPEC, inp.rbPlays),
    ...(wr && inp.gameRouteCells ? [modelCheck(wr, buildWRModel([...inp.gameRouteCells], inp.games, inp.gradingData.routeTagCells))] : []),
    playCheck(TE_ROUTE_MODEL_SPEC, inp.tePlays),
    playCheck(TE_BLOCK_MODEL_SPEC, inp.tePlays),
  ];

  // Every component, and its spread as the composite would see it (the core
  // metrics are left out, so only the components' spreads are read).
  const tiers = tierGames(inp.games, learnOpponents(inp.games, inp.gradingData.context.rows)).byGame;
  const built = buildComponents({
    prospects: inp.prospects, games: inp.games, tierByGame: tiers,
    context: gameCovariates(inp.games, resolveGameContexts(inp.games, inp.gradingData.context), tiers, routeAlignmentMix({
      games: inp.games, gameRouteCells: inp.gameRouteCells, routeTagCells: inp.gradingData.routeTagCells, tePlays: inp.tePlays,
    })),
    qbPlays: inp.qbPlays, rbPlays: inp.rbPlays,
    pffGameRows: inp.gradingData.pffGameRows, wrRouteCounts: inp.gradingData.routeCounts,
    tagReps: tagStatReps({ games: inp.games, qbPlays: inp.qbPlays, rbPlays: inp.rbPlays, tePlays: inp.tePlays, wrTagRows: inp.gradingData.routeTagCells }),
    // Same full-season TWP% the AE Score reads (seasonTwp.ts).
    pffSeasonRows: inp.gradingData.pffSeasonDepth ? chartedSeasonRows(inp.gradingData.pffSeasonDepth, inp.games) : undefined,
  });
  const none = new Map();
  const composite = buildAEComposite({ qb: none, rb: none, wr: none, wrCore: none, teRoute: none, teBlock: none, extra: built.extra });
  const components = { QB: [], RB: [], WR: [], TE: [] } as Record<CompositePos, ComponentCheck[]>;
  for (const result of built.results) {
    const spread = composite.positions[result.def.pos].metrics.find((m) => m.key === result.def.key);
    const tau2 = spread?.tau != null ? spread.tau ** 2 : null;
    const trusts = tau2 != null
      ? [...result.samples.values()].filter((s) => s != null).map((s) => tau2 / (tau2 + Math.max(1e-12, s!.variance)))
      : [];
    components[result.def.pos].push({ result, spread, medianTrust: tau2 != null ? median(trusts) : null });
  }
  return { models, components };
}
