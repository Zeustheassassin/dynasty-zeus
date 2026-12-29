// The AE Score's per-player components, assembled (tape-grading expansion,
// Stage 4). Pure. The user's own charting that no AE reads yet
// (chartedComponents.ts), PFF's results over the charted games where the user
// doesn't chart (pffComponents.ts) and the tag-only stats (tagStats.ts), each
// run through countComponents.ts into
// a pool-relative, opponent-adjusted sample, become `perPlayer` metrics of
// their position (aeComposite.ts). Every one is built, counted or not, so the
// Grading checks can show where each stands; a weight of 0 (not yet approved
// by the user) keeps it out of the score.
import type { AESample, Prospect, ScoutingGame } from "../types";
import type { PffGameRow } from "../pff/stats";
import type { CompositeMetric, CompositePos } from "./aeComposite";
import { bandAdder, countStat, formatRate, type CountSample, type CountStatDef, type CountStatResult } from "./countComponents";
import { PFF_COMPONENTS, PFF_COMPONENT_WEIGHTS, pffGameCounts } from "./pffComponents";
import { CHARTED_COMPONENTS, CHARTED_COMPONENT_WEIGHTS, chartedGameCounts, type ProspectGameRouteCountsRow } from "./chartedComponents";
import type { QBPlay, RBPlay } from "../types";
import { TAG_COMPONENTS, TAG_COMPONENT_WEIGHTS, tagGameCounts, type tagStatReps } from "./tagStats";
import type { OpponentTier } from "./opponentTier";
import type { ProspectGameRouteTagCellsRow } from "./aggregateMerge";
import { EMPTY_CONTEXT_DATA, type ContextCovariates, type GameContextData } from "./gameContext";
import { contextWhat } from "./contextGrading";
import type { PffSeasonDepthRow } from "./middleUsage";
import { SEASON_PFF_KEYS, seasonTwpCounts } from "./seasonTwp";

/** What the screens need beyond plays and games to build the components and
 *  tag stats: ScoutingHub's PFF game rows, the two migration-064 views and the
 *  game context (migration 065). */
export interface GradingData {
  pffGameRows: readonly PffGameRow[];
  /** prospect_game_route_counts: a WR game's charted receiving counts. */
  routeCounts: readonly ProspectGameRouteCountsRow[];
  /** prospect_game_route_tag_cells: a WR game's tagged routes. */
  routeTagCells: readonly ProspectGameRouteTagCellsRow[];
  /** Each charted game's CFD game, weather, SP+ and supporting cast (gameContext.ts). */
  context: GameContextData;
  /** QBs' PFF full-season passing depth (migration 092; middleUsage.ts). Absent = none loaded. */
  pffSeasonDepth?: readonly PffSeasonDepthRow[];
}
export const EMPTY_GRADING_DATA: GradingData = { pffGameRows: [], routeCounts: [], routeTagCells: [], context: EMPTY_CONTEXT_DATA };

export interface ComponentInputs {
  prospects: readonly Pick<Prospect, "id" | "position">[];
  games: readonly ScoutingGame[];
  /** prospect_game_pff rows (ScoutingHub). */
  pffGameRows: readonly PffGameRow[];
  tierByGame: ReadonlyMap<string, OpponentTier>;
  /** tagStatReps(...) over the loaded plays and WR tag cells. */
  tagReps: ReturnType<typeof tagStatReps>;
  qbPlays: readonly QBPlay[];
  rbPlays: readonly RBPlay[];
  /** prospect_game_route_counts (migration 064); empty before it's applied. */
  wrRouteCounts: readonly ProspectGameRouteCountsRow[];
  /** Override the approved weights (the Grading checks' what-if). */
  weights?: Readonly<Record<string, number>>;
  /** Floor on each component's true spread, as a share of its observed spread (aeComposite.ts). */
  spreadFloor?: number;
  /** Each game's context covariates (gameContext.ts), for the stats whose SP+ / weather test passed. */
  context?: ContextCovariates;
  /** Keep every sample's per-game residuals (the Grading checks' context tests). */
  byGame?: boolean;
  /** PFF full seasons, charted seasons only (chartedSeasonRows). Given, the
   *  SEASON_PFF_KEYS components (QB TWP%) read them, depth-adjusted
   *  (seasonTwp.ts), instead of the charted games. */
  pffSeasonRows?: readonly PffSeasonDepthRow[];
}

// The floor on each component's true spread, as a share of its observed
// spread (the user's call, 2026-10-05: count the thin stats now rather than
// wait). At 4–5 charted games Paule–Mandel can't yet separate WR YPRR, RB YCO/A
// and YPRR, QB BTT% or WR contested catches from noise and puts their spread at
// 0. The floor assumes at least a quarter of the observed differences are real
// (0.5² = 25% of the variance), at or below a split-half test on WR YPRR for
// players with 4+ charted games. Each then counts at low trust (~8–25% today)
// that grows with more charting. Components whose measured spread is larger
// than the floor are unaffected.
export const COMPONENT_SPREAD_FLOOR = 0.5;

export interface ComponentBuild {
  /** Per position, every component as a perPlayer composite metric. */
  extra: Record<CompositePos, CompositeMetric[]>;
  /** Every component's pool, dispersion and opponent effect. */
  results: CountStatResult[];
}

/** The weight a component counts at: the override, else the approved weight. */
export function componentWeight(key: string, weights?: Readonly<Record<string, number>>): number {
  return weights?.[key] ?? CHARTED_COMPONENT_WEIGHTS[key] ?? PFF_COMPONENT_WEIGHTS[key] ?? TAG_COMPONENT_WEIGHTS[key] ?? 0;
}

/** A banded stat's table (CountStatDef.bands) as the composite reads it: the adder for his sample-adjusted rate. */
function tableOf(def: CountStatDef & { bands: NonNullable<CountStatDef["bands"]> }) {
  return (shrunk: number, mean: number) => {
    // Samples are oriented (higher = better); the table is in the rate as shown.
    const over = def.dir * shrunk, average = def.dir * mean;
    const via = `read as ${formatRate(def, average + over)}, ${Math.abs(over).toFixed(1)} ${over >= 0 ? "over" : "under"} the average back's ${formatRate(def, average)}`;
    return { add: bandAdder(def.bands, over), via };
  };
}

function describe(def: CountStatDef, res: CountStatResult) {
  return (_id: string, s: AESample): string => {
    const { rate, rawRate } = s as CountSample;
    // An evened stat shows the rate as charted first, then the one that is scored.
    const parts = rawRate != null && def.evened
      ? [`${formatRate(def, rawRate)} on ${s.n} ${def.unit}, ${formatRate(def, rate)} evened for ${def.evened}`]
      : [`${formatRate(def, rate)} on ${s.n} ${def.unit}`];
    if (res.poolRate != null) parts.push(`(pool ${formatRate(def, res.poolRate)})`);
    if (s.rawAe != null) {
      const shift = def.dir * (s.ae - s.rawAe);
      const what = contextWhat(res.context);
      parts.push(`(${shift >= 0 ? "+" : "−"}${formatRate(def, Math.abs(shift))} for ${what})`);
    }
    return parts.join(" ");
  };
}

export function buildComponents(inp: ComponentInputs): ComponentBuild {
  const posOf = new Map(inp.prospects.map((p) => [p.id, p.position]));
  const extra: Record<CompositePos, CompositeMetric[]> = { QB: [], RB: [], WR: [], TE: [] };
  const results: CountStatResult[] = [];
  const add = (def: CountStatDef, res: CountStatResult) => {
    results.push(res);
    extra[def.pos].push({
      key: def.key,
      label: def.source === "pff" ? `PFF ${def.label}` : def.source === "tag" ? `Tag ${def.label}` : def.label,
      weight: componentWeight(def.key, inp.weights),
      samples: res.samples,
      ...(res.spreadSamples ? { spreadSamples: res.spreadSamples } : {}),
      perPlayer: true,
      ...(def.additive ? { additive: true as const } : {}),
      ...(def.bands ? { table: tableOf({ ...def, bands: def.bands }) } : {}),
      ...(def.fullTrustAt != null ? { fullTrustAt: def.fullTrustAt } : {}),
      describe: describe(def, res),
      spreadFloor: inp.spreadFloor ?? COMPONENT_SPREAD_FLOOR,
      // Count components carry their own units (yards per route, %), so the
      // AE-points variance guard doesn't apply; the pooled dispersion keeps
      // their variances honest.
      minVariance: 1e-12,
    });
  };
  for (const def of CHARTED_COMPONENTS) {
    add(def, countStat(def, chartedGameCounts(def.key, { games: inp.games, qbPlays: inp.qbPlays, rbPlays: inp.rbPlays, wrRouteCounts: inp.wrRouteCounts }), inp.games, inp.tierByGame, { context: inp.context, byGame: inp.byGame }));
  }
  const seasonTwp = inp.pffSeasonRows ? seasonTwpCounts(inp.pffSeasonRows, (id) => posOf.get(id) === "QB") : null;
  for (const def of PFF_COMPONENTS) {
    if (seasonTwp && SEASON_PFF_KEYS.has(def.key)) {
      // Whole seasons: no per-game opponent tier or context to take out.
      add(def, countStat(def, seasonTwp.counts, seasonTwp.games));
      continue;
    }
    add(def, countStat(def, pffGameCounts(def, inp.games, inp.pffGameRows, (id) => posOf.get(id)), inp.games, inp.tierByGame, { context: inp.context, byGame: inp.byGame }));
  }
  for (const def of TAG_COMPONENTS) {
    add(def, countStat(def, tagGameCounts(def.key, inp.tagReps), inp.games, inp.tierByGame, { context: inp.context, byGame: inp.byGame }));
  }
  return { extra, results };
}
