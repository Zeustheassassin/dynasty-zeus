// ============================================================
// Offline: the team layer's fit (stage 4 of the 2026-11-29 prediction-model
// plan), shared by fit-team-layer.ts (grades it, writes the shipped model)
// and fit-player-layer.ts (stage 5: needs the team layer each test season
// would have had, fit only on the seasons before it).
// ============================================================
// Every target's rating weights (GRID) and ridge λ (LAMBDAS) are chosen by
// fitting on the train seasons minus the last and scoring on the last, then
// refit on all the train seasons. Stage 8: `prepare` takes the context
// (contextData.ts offlineContext) and the groups to read from it; none = the
// stage-4 features.
// ============================================================

import { fitDesign, makeDesign, predictLinear, type Design, type LinearModel } from "../../lib/projections/linearModel";
import {
  leagueMeans, ratingsBeforeGames, TEAM_TARGETS, teamFeatureNames, teamFeatures, teamGames, vegasView,
  type RatingParams, type TeamContextInput, type TeamGame, type TeamLayerModel, type TeamTargetModel, type TeamVariant,
} from "../../lib/projections/teamLayer";
import type { ContextGroup, ContextParams } from "../../lib/projections/teamContext";
import type { OfflineContext } from "./contextData";
import { loadGames, loadTeamGames } from "./history";

export const GRID: RatingParams[] = [];
for (const halfLife of [4, 8, 16]) for (const carry of [0.5, 1]) for (const prior of [2, 6]) GRID.push({ halfLife, carry, prior });
export const LAMBDAS = [1, 30, 300, 1000, 3000];
export const VARIANTS: TeamVariant[] = ["alone", "vegas"];

export interface Prepared {
  tgs: TeamGame[];
  played: TeamGame[];
  /** [target index] → each played team-game's Vegas start for "+ Vegas" (0 when the target has none). */
  start: number[][];
  /** [grid index][variant] → each played team-game's features (null = none). */
  X: Record<TeamVariant, (number[] | null)[]>[];
  /** [target index] → each played team-game's outcome. */
  y: number[][];
  /** The context groups the features read ([] = the stage-4 features), and the context's parameters. */
  groups: ContextGroup[];
  contextParams: ContextParams | null;
}

/** `context` + `groups`: the stage-8 context features for those groups (none without a context). */
export function prepare(seasons: number[], context: OfflineContext | null = null, groups: readonly ContextGroup[] = context?.params.groups ?? []): Prepared {
  const games = seasons.flatMap(loadGames);
  const rows = seasons.flatMap(loadTeamGames);
  const tgs = teamGames(games, rows);
  const means = leagueMeans(rows);
  const played = tgs.filter((g) => g.row && g.oppRow);
  const ctx: TeamContextInput | null = context && groups.length ? { byGame: context.byGame, groups, qbPrior: context.params.qbPrior } : null;
  const X = GRID.map((p) => {
    const ratings = ratingsBeforeGames(tgs, means, p);
    return { alone: played.map((g) => teamFeatures(g, ratings, "alone", ctx)), vegas: played.map((g) => teamFeatures(g, ratings, "vegas", ctx)) };
  });
  const y = TEAM_TARGETS.map((t) => played.map((g) => t.get(g.row!)));
  const start = TEAM_TARGETS.map((t) => played.map((g) => {
    const v = vegasView(g);
    return t.vegasOffset && v ? t.vegasOffset(v) : 0;
  }));
  return { tgs, played, X, y, start, groups: ctx ? [...groups] : [], contextParams: ctx && context ? { ...context.params, groups: [...groups] } : null };
}

export interface Choice { grid: number; lambda: number }

function designFor(P: Prepared, seasons: ReadonlySet<number>, grid: number, variant: TeamVariant): { design: Design; idx: number[] } {
  const idx = P.played.map((_, i) => i).filter((i) => seasons.has(P.played[i].season) && P.X[grid][variant][i]);
  return { design: makeDesign(teamFeatureNames(variant, P.groups), idx.map((i) => P.X[grid][variant][i]!)), idx };
}

/** The value a variant fits: the outcome, or for "+ Vegas" with a Vegas start, the outcome minus the start. */
const fitTarget = (P: Prepared, ti: number, i: number, variant: TeamVariant) => P.y[ti][i] - (variant === "vegas" ? P.start[ti][i] : 0);
const startOf = (P: Prepared, ti: number, i: number, variant: TeamVariant) => (variant === "vegas" ? P.start[ti][i] : 0);

/** Every target's weights and λ for one variant: fit on `train` minus its last season, scored on that season. */
export function choose(P: Prepared, train: number[], variant: TeamVariant): Choice[] {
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
export function fitAll(P: Prepared, train: number[], variant: TeamVariant, choices: Choice[]): LinearModel[] {
  const seasons = new Set(train);
  const designs = new Map<number, { design: Design; idx: number[] }>();
  return TEAM_TARGETS.map((_, ti) => {
    const { grid, lambda } = choices[ti];
    let d = designs.get(grid);
    if (!d) designs.set(grid, (d = designFor(P, seasons, grid, variant)));
    return fitDesign(d.design, d.idx.map((i) => fitTarget(P, ti, i, variant)), lambda);
  });
}

/** Both variants' choices on `train`. */
export const chooseBoth = (P: Prepared, train: number[]): Record<TeamVariant, Choice[]> =>
  ({ alone: choose(P, train, "alone"), vegas: choose(P, train, "vegas") });

/** The team layer as it ships (lib/projections/teamLayer.ts TeamLayerModel), fit on `train`. */
export function buildTeamLayerModel(P: Prepared, train: number[], choices: Record<TeamVariant, Choice[]> = chooseBoth(P, train)): TeamLayerModel {
  const models = { alone: fitAll(P, train, "alone", choices.alone), vegas: fitAll(P, train, "vegas", choices.vegas) };
  const out: TeamLayerModel = { builtAt: new Date().toISOString(), trainedOn: [...train], targets: {}, ...(P.contextParams ? { context: P.contextParams } : {}) };
  TEAM_TARGETS.forEach((t, ti) => {
    const tm: TeamTargetModel = {
      params: { alone: GRID[choices.alone[ti].grid], vegas: GRID[choices.vegas[ti].grid] },
      models: { alone: models.alone[ti], vegas: models.vegas[ti] },
      vegasOffset: !!t.vegasOffset,
    };
    out.targets[t.key] = tm;
  });
  return out;
}
