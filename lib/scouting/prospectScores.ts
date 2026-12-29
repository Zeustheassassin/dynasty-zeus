// ============================================================
// Every prospect's scores, the one place they're computed. The Big Board and a
// prospect's Overview page both read these (through useProspectScores), so the
// two always show the same AE Score, Dynasty, Dynasty+ and AE columns.
// ============================================================
// Pure: no React. The pieces mirror the Big Board's memo chain so the hook
// can keep the same memo granularity:
//   games → tierGames → resolveGameContexts → gameCovariates
//   → computeAEScores (AE columns, composite, opponent / context info)
//   → liveScoresFrom → scoreViewsFrom (live or as of draft) → dynastyScores.
// ============================================================

import type { AESample, ProspectWithStats, QBPlay, RBPlay, ScoreComponent, ScoutingGame, TEPlay } from "../types";
import {
  computeRBAboveExpectedSamples,
  computeQBAboveExpectedSamples,
  computeTERouteAboveExpectedSamples,
  computeTEBlockAboveExpectedSamples,
  countOnlyTERoutes,
  computeQBThrowSliceAAE,
  computeRBRunSliceSRAE,
  aeValues,
  type AESlice,
} from "./aboveExpected";
import { buildAEComposite, MIN_POOL, type AEComposite, type CompositePos, type PositionComposite } from "./aeComposite";
import { scoreDynasty, type DynastyBreakdown, type DynastyWeights, type LandingInputs } from "./dynastyScore";
import { classConsensusAt, consensusRankOf, consensusStatus } from "./consensusBoard";
import { rookieSeasonAge, parseHeightInches } from "./prospectAge";
import type { OpponentTier } from "./opponentTier";
import { applyOpponentStrength, type OpponentAdjusted } from "./opponentAdjust";
import { activeLock, classDraftedBy } from "./scoreLock";
import { countOnlyRoutesOf } from "./routeVariants";
import { alignmentPenalty } from "./alignmentPenalty";
import { qbTraitAdjustment } from "./qbTraits";
import { chartedSeasonRows, middleAdjustment, type MiddleUsage } from "./middleUsage";
import type { RushingBonus } from "./qbRushing";
import type { RoleFit } from "./roleFit";
import { buildWRGameSplits, buildWRTierSplits, type ProspectGameRouteCellsRow } from "./aggregateMerge";
import { sampleGames } from "./sampleGames";
import type { ContextCovariates, GameContext } from "./gameContext";
import { contextAdjust, type HeadlineKey, type MetricContext } from "./contextGrading";
import { buildComponents, type GradingData } from "./aeComponents";
import { tagStatReps } from "./tagStats";
import { NFL_RUN_MIX } from "./runMix";

export const COMPOSITE_POS: CompositePos[] = ["QB", "RB", "WR", "TE"];
export const isCompositePos = (pos: string): pos is CompositePos => (COMPOSITE_POS as string[]).includes(pos);

// The composite's headline metric keys → the context policy's (contextGrading.ts).
export const COMPOSITE_HEADLINE: Record<string, HeadlineKey | undefined> = {
  aae: "qb_aae", srae: "rb_srae", sae: "wr_sae", csae: "wr_csae", te_saer: "te_saer", te_saeb: "te_saeb",
};

/** One column per Above-Expected metric: the six headlines plus the QB / RB breakdown slices. */
export type AEKey =
  | "aae" | "srae" | "sae" | "csae" | "te_saer" | "te_saeb"
  | "aae_out" | "aae_in" | "aae_deep" | "aae_mid" | "aae_short"
  | "srae_out" | "srae_in" | "srae_zone" | "srae_mg";
/** Per AE column, each prospect's value (null = under that metric's sample floor). */
export type AEMaps = Record<AEKey, Map<string, number | null>>;

export type CompositeInputs = Parameters<typeof buildAEComposite>[0];

/** The plays, games and per-game data every score is built from (all from ScoutingHub). */
export interface ProspectScoresInput {
  prospects: ProspectWithStats[];
  games: ScoutingGame[];
  rbPlays: RBPlay[];
  qbPlays: QBPlay[];
  tePlays: TEPlay[];
  /** Per-game WR route cells (migration 058); null when the view didn't load. */
  gameRouteCells: ProspectGameRouteCellsRow[] | null;
  gradingData: GradingData;
}

export interface AEScores {
  aeMaps: AEMaps;
  composite: AEComposite;
  compositeInputs: CompositeInputs;
  /** Each WR / TE's count-only routes (Love of the Game) in his sample games. No score reads them; his sample count
   *  (sampleSize.ts, the Big Board dot) adds them to the headline sample's graded routes. */
  countOnlyRoutes: Map<string, number>;
  opponent: OpponentAdjusted["effects"];
  contextInfo: Record<HeadlineKey, MetricContext>;
}

/**
 * The AE columns and the cross-position AE Score. Each league model is fit once:
 * the headline samples feed both. The AE Score (and the Dynasty scores built on
 * it) take the samples after the opponent-strength adjustment (opponentAdjust.ts)
 * and the context effects whose held-out tests passed (contextGrading.ts); the
 * AE columns keep the unadjusted values, by the user's call.
 */
export function computeAEScores(
  input: ProspectScoresInput,
  tiers: ReadonlyMap<string, OpponentTier>,
  contextCov: ContextCovariates,
): AEScores {
  const { prospects, games, rbPlays, qbPlays, tePlays, gameRouteCells, gradingData } = input;
  const sae = new Map<string, number | null>();
  const csae = new Map<string, number | null>();
  const wr = new Map<string, AESample | null>();
  const wrCore = new Map<string, AESample | null>();
  for (const p of prospects) {
    if (p.position !== "WR") continue;
    sae.set(p.id, p.adj_success_above_exp);
    csae.set(p.id, p.core_sae);
    wr.set(p.id, p.sae_sample);
    wrCore.set(p.id, p.core_sae_sample);
  }
  const qb = computeQBAboveExpectedSamples(prospects, games, qbPlays, { byGame: true });
  const rb = computeRBAboveExpectedSamples(prospects, games, rbPlays, tiers, { byGame: true });
  // The RB AE Score counts each back's runs in the NFL's run mix (runMix.ts);
  // the SRAE column keeps every run as charted.
  const rbNfl = computeRBAboveExpectedSamples(prospects, games, rbPlays, tiers, { byGame: true, runMix: NFL_RUN_MIX });
  const teRoute = computeTERouteAboveExpectedSamples(prospects, games, tePlays, tiers, { byGame: true });
  const teBlock = computeTEBlockAboveExpectedSamples(prospects, games, tePlays, tiers, { byGame: true });
  // WR's tier splits come from the per-game cells; without them WR (and so
  // RB and TE, which borrow WR's effect) stays unadjusted.
  const splits = gameRouteCells ? buildWRTierSplits(gameRouteCells, (id) => tiers.get(id), games, gradingData.routeTagCells) : null;
  const withSplits = (m: Map<string, AESample | null>, by: Map<string, NonNullable<AESample["byTier"]>> | undefined) =>
    by ? new Map([...m].map(([id, smp]) => [id, smp ? { ...smp, byTier: by.get(id) ?? {} } : smp])) : m;
  // And by game, for the context effects.
  const gameSplits = gameRouteCells ? buildWRGameSplits(gameRouteCells, games, gradingData.routeTagCells) : null;
  const withGames = (m: Map<string, AESample | null>, by: Map<string, NonNullable<AESample["byGame"]>> | undefined) =>
    by ? new Map([...m].map(([id, smp]) => [id, smp ? { ...smp, byGame: by.get(id) ?? {} } : smp])) : m;
  const wrRaw = withGames(withSplits(wr, splits?.all), gameSplits?.all);
  const wrCoreRaw = withGames(withSplits(wrCore, splits?.core), gameSplits?.core);
  const opp = applyOpponentStrength({ rb: rbNfl, wr: wrRaw, wrCore: wrCoreRaw, teRoute, teBlock });
  // Opponent defense SP+ / weather where their tests passed; everything else
  // keeps today's tier adjustment untouched.
  const qbC = contextAdjust("qb_aae", "QB", qb, qb, contextCov);
  const rbC = contextAdjust("rb_srae", "RB", rbNfl, opp.rb, contextCov);
  const wrC = contextAdjust("wr_sae", "WR", wrRaw, opp.wr, contextCov);
  const wrCoreC = contextAdjust("wr_csae", "WR", wrCoreRaw, opp.wrCore, contextCov);
  const teRouteC = contextAdjust("te_saer", "TE", teRoute, opp.teRoute, contextCov);
  const teBlockC = contextAdjust("te_saeb", "TE", teBlock, opp.teBlock, contextCov);
  // Breakdown slices come back as one record per prospect; split each slice
  // out into its own column map.
  const sliceCol = <K extends string>(m: Map<string, Record<K, AESlice>>, k: K) =>
    new Map([...m].map(([id, s]) => [id, s[k].ae]));
  const qbSlices = computeQBThrowSliceAAE(prospects, games, qbPlays);
  const rbSlices = computeRBRunSliceSRAE(prospects, games, rbPlays);
  const compositeInputs: CompositeInputs = {
    qb: qbC.samples, rb: rbC.samples, wr: wrC.samples, wrCore: wrCoreC.samples, teRoute: teRouteC.samples, teBlock: teBlockC.samples,
    // Each metric's spread is measured before its season units (contextAdjust).
    spreadFrom: Object.fromEntries(
      ([["qb", qbC], ["rb", rbC], ["wr", wrC], ["wrCore", wrCoreC], ["teRoute", teRouteC], ["teBlock", teBlockC]] as const)
        .filter(([, c]) => c.spreadSamples).map(([k, c]) => [k, c.spreadSamples!]),
    ),
    // The per-player components: the user's charting no AE reads yet, PFF's
    // results where the user doesn't chart, and the tag-only stats.
    extra: buildComponents({
      prospects, games, tierByGame: tiers, qbPlays, rbPlays,
      pffGameRows: gradingData.pffGameRows,
      wrRouteCounts: gradingData.routeCounts,
      tagReps: tagStatReps({ games, qbPlays, rbPlays, tePlays, wrTagRows: gradingData.routeTagCells }),
      context: contextCov,
      // QB TWP% over his full charted seasons, depth-adjusted (seasonTwp.ts).
      pffSeasonRows: gradingData.pffSeasonDepth ? chartedSeasonRows(gradingData.pffSeasonDepth, games) : undefined,
    }).extra,
  };
  return {
    aeMaps: {
      aae: aeValues(qb),
      srae: aeValues(rb),
      sae,
      csae,
      te_saer: aeValues(teRoute),
      te_saeb: aeValues(teBlock),
      aae_out: sliceCol(qbSlices, "outside"),
      aae_in: sliceCol(qbSlices, "inside"),
      aae_deep: sliceCol(qbSlices, "deep"),
      aae_mid: sliceCol(qbSlices, "intermediate"),
      aae_short: sliceCol(qbSlices, "short"),
      srae_out: sliceCol(rbSlices, "outside"),
      srae_in: sliceCol(rbSlices, "inside"),
      srae_zone: sliceCol(rbSlices, "zone"),
      srae_mg: sliceCol(rbSlices, "man_gap"),
    },
    composite: buildAEComposite(compositeInputs),
    compositeInputs,
    countOnlyRoutes: new Map([
      ...prospects.filter((p) => p.position === "WR").map((p) => [p.id, countOnlyRoutesOf(p)] as const),
      ...countOnlyTERoutes(games, tePlays),
    ]),
    opponent: opp.effects,
    contextInfo: {
      qb_aae: qbC.info, rb_srae: rbC.info, wr_sae: wrC.info, wr_csae: wrCoreC.info, te_saer: teRouteC.info, te_saeb: teBlockC.info,
    },
  };
}

// The AE Score a screen shows: live, or in the "As of draft" view a drafted
// class's saved snapshot. Each part carries the position spread it was scored
// against.
export interface ScoreView {
  score: number;
  components: (ScoreComponent & { tau: number })[];
  /** A WR's alignment penalty, already in `score`. */
  alignment?: { label: string; value: number };
  /** A QB's middle-of-the-field adjustment (middleUsage.ts), already in `score`. */
  middle?: { label: string; value: number };
  /** A QB's trait grades (qbTraits.ts), already in `score`. Every live QB score has one, 0 with nothing graded. */
  traits?: { label: string; value: number; graded: number };
  /** The position's baseline shift (aeComposite POSITION_BASELINE), already in `score`. */
  baseline?: number;
  /** Set when the value shown IS the draft-day snapshot. */
  lockedAt?: string;
  /** In the live view, the draft-day snapshot for reference. */
  atDraft?: { score: number; lockedAt: string };
}

/** What each headline AE metric counts, for the score explanations. */
export const SAMPLE_UNIT: Record<string, string> = {
  aae: "throws", srae: "runs", sae: "routes", csae: "core routes", te_saer: "routes", te_saeb: "blocks",
};

/** One line of an AE Score, piece by piece. */
export interface ScorePiece {
  key: string;
  label: string;
  /** His number as shown ("+6.1 on 210 core routes", or a component's own text). */
  value: string;
  /** Share of his number taken as real (null for the fixed shifts). */
  trust: number | null;
  /** The weight it counts at ("0.7", or "0.5 × 82% = 0.41" for a per-player piece). */
  weight: string | null;
  /** How much it adds to the AE Score. The pieces sum to the score. */
  add: number;
}

const sgn = (v: number, dp: number) => `${v >= 0 ? "+" : ""}${v.toFixed(dp)}`;

/**
 * An AE Score, piece by piece: each metric adds weight × z ÷ D, where D is
 * the summed weight of the position's ready AE metrics plus his per-player
 * components at weight × trust (buildPositionComposite). An additive piece
 * (fumbles) adds weight × z outright, a banded one (RB run stuffs) what its
 * table gives. Blocking through field time: TE's adds
 * its contribution ÷ D (it stands in the average), RB's and WR's add theirs
 * outright (on top, like an additive piece). Then the WR alignment penalty and
 * the position baseline. The adds sum to the score.
 */
export function scorePieces(view: ScoreView, pc: PositionComposite): ScorePiece[] {
  const base = pc.metrics.filter((m) => m.ready && !m.perPlayer).reduce((s, m) => s + m.weight, 0);
  const extra = view.components.reduce((s, c) => s + (c.perPlayer && !c.additive ? c.effectiveWeight ?? 0 : 0), 0);
  const d = base + extra;
  const pieces: ScorePiece[] = view.components.map((c) => {
    const unit = SAMPLE_UNIT[c.key];
    const value = c.perPlayer
      ? c.text ?? sgn(c.ae, 2)
      : c.rawAe != null
        ? `${sgn(c.ae, 1)} on ${c.n} ${unit ?? "plays"} (${sgn(c.ae - c.rawAe, 1)} for opponents and game context)`
        : `${sgn(c.ae, 1)} on ${c.n} ${unit ?? "plays"}`;
    const weight = c.banded
      ? `your table: ${c.via ?? ""}, added on top`
      : c.contribution != null
      ? `field time: ${c.via ?? "snaps"}${c.additive ? ", added on top" : ""}`
      : c.additive
        ? `${c.weight}, added on top`
        : c.perPlayer
          ? `${c.weight} × ${Math.round(c.reliability * 100)}% = ${(c.effectiveWeight ?? 0).toFixed(2)}`
          : `${c.weight}`;
    const add = c.additive ? c.contribution ?? c.weight * c.z : d > 0 ? (c.contribution ?? c.weight * c.z) / d : 0;
    return { key: c.key, label: c.label, value, trust: c.reliability, weight, add };
  });
  if (view.alignment) pieces.push({ key: "alignment", label: "One-side alignment", value: view.alignment.label, trust: null, weight: null, add: view.alignment.value });
  if (view.middle) pieces.push({ key: "middle", label: "Middle of the field (10+ yds)", value: view.middle.label, trust: null, weight: null, add: view.middle.value });
  if (view.traits) pieces.push({ key: "traits", label: "Trait grades", value: view.traits.label, trust: null, weight: null, add: view.traits.value });
  if (view.baseline) pieces.push({ key: "baseline", label: "Position baseline", value: `every ${pc.pos} sits ${Math.abs(view.baseline).toFixed(1)} ${view.baseline < 0 ? "lower" : "higher"}`, trust: null, weight: null, add: view.baseline });
  return pieces;
}

/**
 * Why a prospect at this position has no AE Score: under the sample floor, or
 * the position isn't in the score yet (too few charted, or no spread beyond
 * noise).
 */
export function aeScoreMissingReason(composite: AEComposite, pos: CompositePos): string {
  const pc = composite.positions[pos];
  const primary = pc.metrics[0];
  return pc.ready
    ? `Under the ${primary.label} sample floor`
    : primary.qualified >= MIN_POOL
      ? `${pos}s are out of the AE Score: their ${primary.label}s don't spread more than sample noise yet`
      : `${pos}s join the AE Score once ${MIN_POOL} clear the ${primary.label} sample floor (${primary.qualified} now)`;
}

/** Live scores, or a drafted class's scores as they stood at the draft (scoreLock.ts). */
export type ScoreViewMode = "live" | "draft";

/** Live AE Scores from a composite: its score plus a WR's alignment penalty, or a QB's middle of the field and trait grades. */
export function liveScoresFrom(
  prospects: readonly ProspectWithStats[], composite: AEComposite, middle?: ReadonlyMap<string, MiddleUsage>,
): Map<string, ScoreView> {
  const m = new Map<string, ScoreView>();
  for (const p of prospects) {
    const sc = composite.scores.get(p.id);
    if (!sc || !isCompositePos(p.position)) continue;
    const pc = composite.positions[p.position];
    const alignment = p.position === "WR" ? alignmentPenalty(p) : null;
    const mid = p.position === "QB" ? middleAdjustment(middle?.get(p.id)) : null;
    const traits = p.position === "QB" ? qbTraitAdjustment(p.qb_traits) : null;
    m.set(p.id, {
      score: sc.score + (alignment?.value ?? 0) + (mid?.value ?? 0) + (traits?.value ?? 0),
      components: sc.components.map((c) => ({ ...c, tau: pc.metrics.find((x) => x.key === c.key)?.tau ?? 0 })),
      ...(alignment ? { alignment } : {}),
      ...(mid ? { middle: mid } : {}),
      ...(traits ? { traits } : {}),
      ...(sc.baseline ? { baseline: sc.baseline } : {}),
    });
  }
  return m;
}

/**
 * AE Score per prospect. Live by default: more charting sharpens the models and
 * spreads, and that should reach every class. "As of draft" swaps in a drafted
 * class's draft-day snapshot (scoreLock.ts). Live keeps the snapshot alongside
 * for the tooltip. A prospect with a snapshot but no live score falls back to
 * the snapshot.
 */
export function scoreViewsFrom(
  prospects: readonly ProspectWithStats[], live: ReadonlyMap<string, ScoreView>, mode: ScoreViewMode, now: Date,
): Map<string, ScoreView> {
  const m = new Map<string, ScoreView>();
  for (const p of prospects) {
    const lock = activeLock(p, now);
    const snapshot: ScoreView | null = lock
      ? { score: lock.score, components: lock.components, alignment: lock.alignment, middle: lock.middle, traits: lock.traits, baseline: lock.baseline, lockedAt: lock.locked_at }
      : null;
    const sc = live.get(p.id);
    if (snapshot && (mode === "draft" || !sc)) { m.set(p.id, snapshot); continue; }
    if (!sc) continue;
    m.set(p.id, lock ? { ...sc, atDraft: { score: lock.score, lockedAt: lock.locked_at } } : sc);
  }
  return m;
}

/** The optional inputs to dynastyScores. */
export interface DynastyExtras {
  /** Landing-spot inputs (landingSpot.ts) for drafted prospects from LANDING_FIRST_CLASS on. */
  landing?: ReadonlyMap<string, LandingInputs>;
  /** QBs' rushing bonuses (qbRushing.ts). */
  rushing?: ReadonlyMap<string, RushingBonus>;
  /** Role fits (roleFits.ts): an RB's Inside tag feeds the light-inside flag (lightInsideFlag.ts). */
  roleFits?: ReadonlyMap<string, RoleFit | null>;
  /** Decides which classes are drafted: the RB speed floor is off from then, the light-inside flag halved. Default now. */
  now?: Date;
  /**
   * Each class's last consensus upload (consensusBoard.ts classConsensusAt over
   * every prospect), to tell "checked, not on it" (projected undrafted, NC) from
   * "joined the class since" (blank). Default: read off `prospects`, so pass it
   * when scoring a subset.
   */
  consensusAt?: ReadonlyMap<number, string>;
}

/** Dynasty Score (+ Plus) for every prospect with an AE Score (dynastyScore.ts). */
export function dynastyScores(
  prospects: readonly ProspectWithStats[],
  scoreViews: ReadonlyMap<string, ScoreView>,
  hsClass: ReadonlyMap<string, number | null>,
  weights: DynastyWeights,
  { landing, rushing, roleFits, now = new Date(), consensusAt }: DynastyExtras = {},
): Map<string, DynastyBreakdown> {
  const m = new Map<string, DynastyBreakdown>();
  const classAt = consensusAt ?? classConsensusAt(prospects);
  for (const p of prospects) {
    const sc = scoreViews.get(p.id);
    if (!sc || !isCompositePos(p.position)) continue;
    m.set(p.id, scoreDynasty({
      pos: p.position,
      aeScore: sc.score,
      rookieAge: rookieSeasonAge(p.draft_class_year, p.birthday, hsClass.get(p.id)),
      heightIn: parseHeightInches(p.height),
      weightLb: p.weight,
      // numeric(3,2) can arrive as a string; a time with no source counts as the combine's.
      forty: p.forty_time != null
        ? { time: Number(p.forty_time), source: p.forty_source ?? "combine", weightLb: p.forty_weight ?? null }
        : null,
      classDrafted: classDraftedBy(p.draft_class_year, now),
      runSideTag: roleFits?.get(p.id)?.tags?.[0] ?? null,
      weighInLb: p.forty_weight ?? null,
      draftRound: p.draft_round,
      draftPick: p.draft_pick,
      // His consensus big board rank (migration 109): a projected pick until his round is set.
      consensusRank: consensusRankOf(p),
      // Checked by his class's last upload and not on it: projected undrafted (NC; the user, 2026-11-27).
      notOnConsensus: consensusStatus(p, classAt)?.kind === "off",
      landing: landing?.get(p.id) ?? null,
      rushing: rushing?.get(p.id) ?? null,
    }, weights));
  }
  return m;
}

/** Each prospect's charted games by opponent tier, for the AE Score tooltip: his sample games (sampleGames.ts). */
export function gamesByTierFrom(
  games: readonly ScoutingGame[], tiers: ReadonlyMap<string, OpponentTier>,
): Map<string, Record<OpponentTier, number>> {
  const m = new Map<string, Record<OpponentTier, number>>();
  for (const g of sampleGames(games)) {
    const t = tiers.get(g.id);
    if (!t) continue;
    const r = m.get(g.prospect_id) ?? { P4: 0, G5: 0, FCS: 0 };
    r[t]++;
    m.set(g.prospect_id, r);
  }
  return m;
}

/** Each prospect's charted opponents' average defensive SP+ (FBS opponents), for the tooltip: his sample games. */
export function defenseFacedFrom(
  games: readonly ScoutingGame[], contexts: ReadonlyMap<string, GameContext>,
): Map<string, { avg: number; games: number }> {
  const acc = new Map<string, { sum: number; games: number }>();
  for (const g of sampleGames(games)) {
    const sp = contexts.get(g.id)?.oppDefSp;
    if (sp == null) continue;
    const a = acc.get(g.prospect_id) ?? { sum: 0, games: 0 };
    a.sum += sp; a.games++;
    acc.set(g.prospect_id, a);
  }
  return new Map([...acc].map(([id, a]) => [id, { avg: a.sum / a.games, games: a.games }]));
}
