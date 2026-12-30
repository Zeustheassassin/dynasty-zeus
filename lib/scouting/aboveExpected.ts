// Per-prospect "Above Expected" metric calculators for RB / QB / TE (WR SAE
// lives in aggregateMerge.ts, fed from server-side cell counts).
//
// Each function returns a Map<prospect_id, number | null> where the number
// is the metric in percentage points (e.g. +5.2 means 5.2 pp better than
// the league would be expected to do on the same plays). Returns null for
// prospects under the minimum sample or with no league to compare against.
//
// All of them share one shape: actual rate − the mean per-play expected rate
// from the league difficulty model (difficultyModel.ts), which judges each
// play against plays like it, every situation tag's effect stacked. They
// differ only in the outcome, the situation dimensions, and the ridge strength.
//
// A prospect's plays are season-weighted (seasonWeight.ts): older tape counts
// a little less than his newest. The per-game functions (`*ForPlays`) take a
// single game, so they're unweighted.
//
// Plays charted with the per-play tags (playEra.ts) can carry a tag
// correction on top of each model (tagCorrection.ts): a tagged play is judged
// by today's model plus what its tags add; an untagged play by today's model
// alone, exactly as before. Every correction is switched off until its tags
// pass a held-out test, so for now every play is judged as before.

import type {
  AESample,
  Prospect,
  ScoutingGame,
  RBPlay,
  QBPlay,
  TEPlay,
  RBFormation,
  RBRunType,
  QBDepthZone,
  QBTiming,
  QBPressure,
  QBPressureHandling,
  RouteType,
  TEPositioning,
  TECoverage,
} from "../types";
import { ROUTE_TYPES } from "../../components/scouting/shared/chartingConstants";
import { isCountOnlyRoute } from "./routeVariants";
import type { OpponentTier } from "./opponentTier";
import {
  makeDesign,
  fitDifficultyModel,
  fitFromPlays,
  expectedFor as expectedForRow,
  aboveExpectedForPlays,
  aboveExpectedSampleForPlays,
  emptyResidualSums,
  addResidual,
  residualVariancePts,
  type DifficultyCorrection,
  type DifficultyDesign,
  type DifficultyDim,
  type ModelRow,
  type FittedDifficulty,
} from "./difficultyModel";
import { playWeights, type PlayWeight } from "./seasonWeight";
import { addGameResidual, type ByGame } from "./contextEffects";
import { isTaggedPlay, type TagPosition } from "./playEra";
import { correctionFor, withGarbageWeight, type CorrectionKey } from "./tagCorrection";
import { runMixWeight, type RunMix } from "./runMix";
import { routeCoverageOffset } from "./routeCoveragePattern";
import { sampleGameToProspect } from "./sampleGames";
import { shortYardageSituation } from "./rbCarry";

// A model fit on `plays` (its training set, already filtered), with the tag
// correction for `key` on top when one is switched on.
function fitWithCorrection<T extends object>(
  key: CorrectionKey,
  pos: TagPosition,
  plays: T[],
  design: DifficultyDesign<T>,
  outcome: (row: T) => number,
  lambda: number,
): FittedDifficulty<T> {
  const fitted = fitFromPlays(plays, design, outcome, lambda);
  const correction = correctionFor(key, fitted, { rows: plays, outcome, tagged: (pl) => isTaggedPlay(pl, pos) });
  return correction ? { ...fitted, correction } : fitted;
}

// A prospect's play weight: season (seasonWeight.ts) × garbage time (tagCorrection.ts).
const sampleWeights = (key: CorrectionKey, games: Parameters<typeof playWeights>[0]): PlayWeight =>
  withGarbageWeight(key, playWeights(games));

const RB_RUN_TYPES: RBRunType[] = ["outside_zone", "inside_zone", "outside_man_gap", "inside_man_gap"];
const RB_FORMATIONS: RBFormation[] = ["gun", "pistol", "under_center"];

const QB_DEPTH_ZONES: QBDepthZone[] = [
  "deep_left", "deep_center", "deep_right",
  "mid_left",  "mid_center",  "mid_right",
  "short_left","short_center","short_right",
];
// Throw-result timings only — scramble/sack/throw_away leave accuracy null and
// are already filtered out of AAE.
const QB_TIMING_BUCKETS: QBTiming[] = ["first_option", "second_option", "checkdown", "extended_play"];
const QB_PRESSURE_BUCKETS: QBPressure[] = ["clean", "mid", "backside", "front_side"];
// Platform dimension is split on its side: an on-the-run throw is bucketed by
// whether it was strong-side or cross-body (cross-body throws are meaningfully
// harder). platform_side is only charted on `on_the_run` plays, so on-platform /
// off-platform keep a single bucket each. `on_the_run` (no side charted) is the
// fallback bucket for older plays.
type QBPlatformKey =
  | "on_platform" | "off_platform"
  | "on_the_run" | "on_the_run_strong" | "on_the_run_cross";
const QB_PLATFORM_KEYS: QBPlatformKey[] = [
  "on_platform", "off_platform", "on_the_run", "on_the_run_strong", "on_the_run_cross",
];
function platformKey(pl: QBPlay): QBPlatformKey | null {
  if (!pl.platform) return null;
  if (pl.platform !== "on_the_run") return pl.platform; // on_platform | off_platform
  if (pl.platform_side === "strong_side") return "on_the_run_strong";
  if (pl.platform_side === "cross_body")  return "on_the_run_cross";
  return "on_the_run";
}

const TE_POSITIONINGS: TEPositioning[] = ["wide", "slot", "inline", "full_back", "running_back", "wing_back"];
// Coverage buckets for TE routes. Press is its own bucket (a harder look than
// off man), not folded into man: the difficulty model has no need for the
// mutually-exclusive merge the old weighted average relied on.
const TE_COVERAGES: TECoverage[] = ["man", "press", "zone", "double"];

export const MIN_SAMPLE = 15;
// QB AAE samples 7 dimensions so each dimension's expected estimate is noisier
// than the 2-dimension RB/TE versions — raise the minimum to compensate.
const QB_MIN_SAMPLE = 25;
// Empirical-Bayes shrinkage strength for league bucket baselines. A bucket's
// rate is pulled toward the global mean throw value by SHRINK_K pseudo-throws:
//   shrunk = (sum_value + SHRINK_K * globalMean) / (n + SHRINK_K)
// Thin buckets (a depth zone seen only a handful of times) collapse toward the
// league average instead of swinging the metric on noise; fat buckets are
// barely moved. Tune up as samples stay small, down as the dataset grows.
const SHRINK_K = 10;

// The by-slice breakdowns (QB throws by location, RB runs by run type) need
// this many plays in the slice itself, on top of the prospect clearing the
// headline floor. Measured 2026-09: the median charted QB has 12 deep throws
// (some have 3) and the median back 17 outside runs; a 3-play slice swings
// ±30 pts on one rep and would top any sort. 10 keeps most prospects' slices
// visible and blanks the ones that are only noise.
const SLICE_MIN_SAMPLE = 10;

// One slice's above-expected value (pts; null = under a floor) and how many of
// the prospect's plays fell in it.
export interface AESlice { ae: number | null; n: number }

// The headline calculators come in pairs: `compute*AboveExpectedSamples` keeps
// each prospect's play count and sampling variance (the composite needs them),
// and `compute*AboveExpected` is just its values. Callers that need both should
// take the samples and map them through aeValues, so the league model is fit once.
// The RB / TE sample functions also take an optional game → opponent tier map,
// which sums each prospect's residuals by tier (AESample.byTier) for the AE
// Score's opponent adjustment. The values are the same either way. QB takes
// none: the user expects no cross-level effect on accuracy.
/** Extra splits a caller can ask the sample functions for. byGame: each
 *  prospect's residuals by charted game (AESample.byGame), for the
 *  game-context effects (contextEffects.ts). Values are the same either way. */
export interface SampleOptions { byGame?: boolean }

export function aeValues(samples: Map<string, AESample | null>): Map<string, number | null> {
  return new Map([...samples].map(([id, s]) => [id, s?.ae ?? null]));
}

// #3-modified — graded "throw value" replacing the old binary on-target flag.
// An on_target throw is a perfect 1.0 (caught or dropped — placement is the
// QB's, the catch is the receiver's). Every OFF-target grade scores the same,
// regardless of severity: high / low / in_front / behind all = MISS_BASE. The
// metric is on-target vs not, not a ranking of miss types. A small CATCH_BONUS
// layers on so a functional, caught miss edges an identical dropped one ("not as
// bad as his accuracy looks") without letting catchable inaccuracy out-score a
// pinpoint passer.
//
//   on_target            → 1.00
//   any miss, caught     → MISS_BASE + CATCH_BONUS  (0.30)
//   any miss, not caught → MISS_BASE                (0.20)
//
// AAE is accuracy only, so an interception is graded like any other throw:
// an on-target pick is 1.0, like a drop, and an off-target one MISS_BASE. The
// turnover itself (the decision) is PFF's TWP% in the AE Score
// (pffComponents.ts), which counts each skill once. (2026-10-05 to 10-06 every
// pick scored MISS_BASE; the user reverted it once AAE was clear to be
// accuracy only. The WR Fault call on a tipped pick, int_receiver_fault, is a
// record only and no grade reads it.)
//
// All values are tunable. Both the QB's actual value and every league baseline
// are computed on this scale. tipped_ball / null accuracy never reach here
// (filtered out by isQBGradedThrow).
const MISS_BASE = 0.2;
const CATCH_BONUS = 0.1;
function throwValue(pl: QBPlay): number {
  if (pl.accuracy === "on_target") return 1;
  if (pl.accuracy == null) return 0;  // not reached — filtered upstream
  return pl.completion === "caught" ? MISS_BASE + CATCH_BONUS : MISS_BASE;
}

function buildPlaysByProspect<T extends { game_id: string }>(
  plays: T[],
  gameToProspect: Map<string, string>,
): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const pl of plays) {
    const pid = gameToProspect.get(pl.game_id);
    if (!pid) continue;
    if (!m.has(pid)) m.set(pid, []);
    m.get(pid)!.push(pl);
  }
  return m;
}

// Per player: each prospect's plays come from the games in his sample only
// (sampleGames.ts: an imported game he has set aside is left out). The league
// models below fit on every play passed in, set-aside games included.
function buildGameToProspect(games: readonly ScoutingGame[]): Map<string, string> {
  return sampleGameToProspect(games);
}

// ── RB SRAE ──────────────────────────────────────────────────────────────
// Success Rate Above Expected: the RB's success rate on known runs minus the
// difficulty model's expected success for those same runs. Situation
// dimensions:
//   formation, box (loaded / not).
// A stuffed run into a loaded box costs less than one into a light box; making
// something of it earns more.
//
// Unblocked defender was a third dimension until 2026-12-24, and the strongest
// (18 of the 125 carries marked won). The user took the mark out as a whole:
// "I dont use it enough and honestly i probably miss 70% of them anyway so im
// probably unfairly crediting some players by using it on them and then
// forgetting on other players". A mark that's set on some backs' free-defender
// runs and not on others' excuses the first group's stuffs only, so no run is
// read by it any more, old or new. The column and what he charted stay
// (rb_plays.unblocked_defender); nothing reads them.
// What it cost and moved, measured that day on 4,371 known runs: the mark was
// on 125 of them (5.5% of the carries charted in April, 0.5% in December; 23
// of the 61 backs with an SRAE had none). Held out by prospect the model
// predicts a little worse without it (log loss per run .67423 → .68509): it
// did carry signal where it was set. 12 backs moved a point or more, 3.1 at
// most (James Peoples, 2 of 19 runs marked; Demond Claiborne −2.9, 8 of 77);
// the largest rank change was 6 of 61. On carries charted with the tags, Hit
// behind the line now holds most of that signal (tagCorrection.ts).
//
// Run type (inside/outside zone, man/gap) is deliberately NOT a dimension:
// measured 2026-09 on 1,756 known runs, adding it made predictions for held-out
// RBs worse, not better — which run schemes a back sees tracks his team more
// than the difficulty of the rep.
//
// Ridge strength 3, chosen by 5-fold held-out-RB validation over 1–30: the
// error is flat from 1 to 3 and rises above that; 3 keeps a little more
// protection for the thin bucket (under center: ~100 runs when it was chosen;
// unblocked defender was still a dimension then, see above).
const RB_RIDGE_LAMBDA = 3;

export const isKnownRun = (pl: RBPlay) =>
  RB_RUN_TYPES.includes(pl.run_type as RBRunType) && pl.success !== null;
const rbSuccess = (pl: RBPlay) => (pl.success ? 1 : 0);
const RB_DIMS: DifficultyDim<RBPlay>[] = [
  [RB_FORMATIONS,           (pl) => pl.formation],
  [["loaded", "unloaded"],  (pl) => (pl.loaded_box ? "loaded" : "unloaded")],
];
const RB_DESIGN = makeDesign(RB_DIMS);

// The fitted league model. Built once from the full league play set and shared
// across every prospect (and, for the per-game badge, every game).
export type RBBaselines = FittedDifficulty<RBPlay>;

export function buildRBBaselines(rbPlays: RBPlay[]): RBBaselines {
  return fitWithCorrection("rb_srae", "RB", rbPlays.filter(isKnownRun), RB_DESIGN, rbSuccess, RB_RIDGE_LAMBDA);
}

// Actual-vs-expected for an arbitrary RB play subset (a prospect's whole
// sample, or just one game's). No minimum-sample gate — callers that need
// the reliability floor (season/career) apply MIN_SAMPLE themselves; the
// per-game badge intentionally has none (small samples are expected there).
export function computeRBAboveExpectedForPlays(
  plays: RBPlay[],
  baselines: RBBaselines,
): number | null {
  return aboveExpectedForPlays(plays.filter(isKnownRun), baselines, rbSuccess);
}

/** runMix: count each back's runs in this mix of run types (runMix.ts), for
 *  the AE Score's NFL run mix. The SRAE column leaves it unset. */
export interface RBSampleOptions extends SampleOptions { runMix?: RunMix }

export function computeRBAboveExpectedSamples(
  prospects: Prospect[],
  games: ScoutingGame[],
  rbPlays: RBPlay[],
  tierByGame?: ReadonlyMap<string, OpponentTier>,
  opts: RBSampleOptions = {},
): Map<string, AESample | null> {
  const out = new Map<string, AESample | null>();
  const gameToProspect = buildGameToProspect(games);
  const playsByProspect = buildPlaysByProspect(rbPlays, gameToProspect);
  const gameOf = opts.byGame ? (pl: RBPlay) => pl.game_id : undefined;
  const baselines = buildRBBaselines(rbPlays);
  const weightOf = sampleWeights("rb_srae", games);
  const tierOf = tierByGame && ((pl: RBPlay) => tierByGame.get(pl.game_id));

  for (const p of prospects) {
    if (p.position !== "RB") continue;
    const runs = (playsByProspect.get(p.id) ?? []).filter(isKnownRun);
    if (runs.length < MIN_SAMPLE) { out.set(p.id, null); continue; }
    const mixOf = opts.runMix ? runMixWeight(runs, opts.runMix) : null;
    const w = mixOf ? (pl: RBPlay) => weightOf(pl) * mixOf(pl) : weightOf;
    out.set(p.id, aboveExpectedSampleForPlays(runs, baselines, rbSuccess, { tierOf, weightOf: w, gameOf }));
  }

  return out;
}

export function computeRBAboveExpected(
  prospects: Prospect[],
  games: ScoutingGame[],
  rbPlays: RBPlay[],
): Map<string, number | null> {
  return aeValues(computeRBAboveExpectedSamples(prospects, games, rbPlays));
}

// ── RB run stuffs ────────────────────────────────────────────────────────
// For the AE Score's ch_rb_stuff (chartedComponents.ts): each known run as
// stuffed (1) or not (0), evened for where it was run. A stuff is likelier
// into a loaded box (17.0% against 12.7% on 2026-12-29, 4,567 known runs) and
// on short yardage (17.3% against 13.1%), so a back who gets more of those
// carries would be read as a worse runner for it. Each run's value is its
// result minus how often runs like it are stuffed, plus the league's rate, so
// a back's mean reads as a stuff rate: what his would be on the league's mix.
// Keyed by play id; over every known run the mean is the league's stuff rate.
//
// Hit behind the line is deliberately NOT a dimension, though 91% of stuffed
// runs carry it: by the user's own rule a run for 0 or a loss is marked both
// ("at the line and behind the line are the same thing for me"), so it is the
// stuff itself, not the run's situation, and evening for it would even the
// stuff away. Run type and formation are left out as in SRAE's reasoning
// (which runs a back gets tracks his team). Short yardage is charted on the
// tagged and the filled carries only: a run without it is pulled neither way.
// It is the SITUATION that is evened for (3 or fewer to go, rbCarry.ts), not
// the tag: since 2026-12-30 the tag is off on a short-yardage run that gained
// 4 or more, and a run is never stuffed for 4, so evening by the tag would
// read every back's short-yardage stuff rate off his worst runs there.
const RB_STUFF_DIMS: DifficultyDim<RBPlay>[] = [
  [["loaded", "unloaded"], (pl) => (pl.loaded_box ? "loaded" : "unloaded")],
  [["short", "not_short"], (pl) => { const short = shortYardageSituation(pl); return short == null ? null : short ? "short" : "not_short"; }],
];
const RB_STUFF_DESIGN = makeDesign(RB_STUFF_DIMS);
const rbStuffed = (pl: RBPlay) => (pl.run_stuff ? 1 : 0);

export function rbEvenedStuffs(leaguePlays: readonly RBPlay[]): Map<string, number> {
  const out = new Map<string, number>();
  const runs = leaguePlays.filter(isKnownRun);
  const fitted = fitFromPlays(runs, RB_STUFF_DESIGN, rbStuffed, RB_RIDGE_LAMBDA);
  if (!fitted.model) return out;
  const model = { ...fitted, model: fitted.model };
  const expected = runs.map((pl) => expectedForRow(model, pl));
  // Centred on the expecteds' own mean, so the evened values average the league's rate exactly.
  const mean = expected.reduce((s, e) => s + e, 0) / runs.length;
  runs.forEach((pl, i) => out.set(pl.id, rbStuffed(pl) - expected[i] + mean));
  return out;
}

// ── RB SRAE by run type ──────────────────────────────────────────────────
// SRAE over one slice of a back's runs: outside vs inside, zone vs man/gap.
// Each slice pairs two of the four run types.
//
// Judged by a SECOND model: the SRAE model plus run type. The headline leaves
// run type out (see RB_RIDGE_LAMBDA), but a slice has to be compared with the
// league on the same kind of run. Measured 2026-09 on 1,775 known runs, the
// headline model left outside runs +3.1 pts above expected league-wide and
// inside runs −1.7, so every back would have read "better outside, worse
// inside" from the run type alone. With run type in, all four slices net to
// within 0.1 pt of 0 league-wide. Zone vs man/gap barely moved (±0.2).
//
// The flip side: the slices are measured against a different baseline than
// the headline, so a back's Outside and Inside don't average back to his SRAE.
export type RBRunSliceKey = "outside" | "inside" | "zone" | "man_gap";
const RB_RUN_SLICES: readonly { key: RBRunSliceKey; runTypes: readonly RBRunType[] }[] = [
  { key: "outside", runTypes: ["outside_zone", "outside_man_gap"] },
  { key: "inside",  runTypes: ["inside_zone", "inside_man_gap"] },
  { key: "zone",    runTypes: ["outside_zone", "inside_zone"] },
  { key: "man_gap", runTypes: ["outside_man_gap", "inside_man_gap"] },
];
const RB_SLICE_DESIGN = makeDesign<RBPlay>([...RB_DIMS, [RB_RUN_TYPES, (pl) => pl.run_type]]);

// The run-type model behind the SRAE breakdown columns and the role buckets'
// zone / gap slices, with its own tag correction.
const buildRBSliceModel = (rbPlays: RBPlay[]) =>
  fitWithCorrection("rb_srae", "RB", rbPlays.filter(isKnownRun), RB_SLICE_DESIGN, rbSuccess, RB_RIDGE_LAMBDA);

// Every RB gets an entry; a slice's `ae` is null under the 15-run headline
// floor or the slice's own SLICE_MIN_SAMPLE.
export function computeRBRunSliceSRAE(
  prospects: Prospect[],
  games: ScoutingGame[],
  rbPlays: RBPlay[],
): Map<string, Record<RBRunSliceKey, AESlice>> {
  const out = new Map<string, Record<RBRunSliceKey, AESlice>>();
  const playsByProspect = buildPlaysByProspect(rbPlays, buildGameToProspect(games));
  const fitted = buildRBSliceModel(rbPlays);
  const weightOf = sampleWeights("rb_srae", games);

  for (const p of prospects) {
    if (p.position !== "RB") continue;
    const runs = (playsByProspect.get(p.id) ?? []).filter(isKnownRun);
    const slices = {} as Record<RBRunSliceKey, AESlice>;
    for (const s of RB_RUN_SLICES) {
      const sub = runs.filter((pl) => s.runTypes.includes(pl.run_type));
      slices[s.key] = {
        n: sub.length,
        ae: runs.length < MIN_SAMPLE || sub.length < SLICE_MIN_SAMPLE ? null : aboveExpectedForPlays(sub, fitted, rbSuccess, weightOf),
      };
    }
    out.set(p.id, slices);
  }

  return out;
}

// ── QB AAE ───────────────────────────────────────────────────────────────
// "Accuracy Above Expected" — the QB's actual mean throw value minus the mean
// expected throw value of the same throws. Each throw's expected comes from a
// league difficulty model over seven situational dimensions:
//   depth zone, coverage, timing, pressure, platform (incl. on-the-run side),
//   pressure handling, route type.
//
// Throw value is the graded score from throwValue() — on-target vs not, plus a
// small bonus if a miss was caught (an interception is graded on its accuracy
// like any throw) — so the metric leans on QB placement, not receiver
// bail-outs.
//
// The difficulty model (difficultyModel.ts) is a ridge-regularized fractional
// logistic regression of throw value on one-hot buckets of all seven
// dimensions, fit once on every league throw. Each bucket learns how much it adds to or
// takes from a throw's odds, and those effects STACK: a deep nine thrown cross-
// body on the run under pressure is expected to be harder than any one of those
// tags alone, so a miss there costs much less than the same miss from a clean
// pocket, and a hit earns much more. A throw is judged against throws like it.
// Fitting every dimension jointly also lets correlated tags (nine ↔ deep,
// pressure ↔ handling ↔ platform) share credit instead of double-counting. The
// unpenalized intercept makes the league's expected sum equal its actual sum,
// so league-wide AAE is 0 by construction.
//
// This replaced a discrimination-weighted AVERAGE of single-dimension bucket
// rates, which could not stack difficulty and washed out rare-but-hard buckets
// (cross-body, bail-backside): measured 2026-09 on 1,717 league throws, a
// pressured cross-body miss cost within ~2 pts of a clean-pocket one, and on
// held-out QBs the hardest fifth of throws was expected ~8 pts too high.
// Interaction terms (e.g. cross-body hurting more on deep throws than short)
// are deliberately left out until the data can support them.
//
// The per-dimension breakdown rows still use SHRINK_K-shrunk single-dimension
// bucket rates: each row asks "how does he do vs the league within this one
// dimension", which a marginal answers directly.
//
// A dimension that is NULL on a play adds no effect for that play (older plays
// charted before Pressure / Platform / Handling existed aren't pulled either
// way).
//
// Excluded from both numerator and denominator:
//   - Run plays (no throw)
//   - Plays with accuracy == null (sack / scramble / throw_away)
//   - Tipped balls (the intended trajectory is unknowable after a deflection)
export const isQBGradedThrow = (pl: QBPlay) =>
  // Include RPO throws — they're real pass attempts with accuracy ratings.
  pl.play_type !== "run" && pl.accuracy != null && pl.accuracy !== "tipped_ball";

interface Acc { v: number; n: number }  // v = summed throw value, n = plays
type Bucketed<K extends string> = Partial<Record<K, Acc>>;

// ── Difficulty model ──
// Ridge strength in pseudo-throws: each bucket's effect is pulled toward 0
// (league average) as if backed by QB_RIDGE_LAMBDA throws of no information. It
// plays the role SHRINK_K plays for the marginal rows — a bucket seen a handful
// of times (comeback, corner, cross-body) can't swing the model. Chosen 2026-09
// by 5-fold held-out-QB validation over 1–100: error is flat across 10–30, and
// 10 is the most even between the hardest and easiest fifths of throws (each
// ~2 pts off). Below ~5 it overfits hard throws; above ~30 it flattens back
// toward average. Re-validate as the dataset grows.
const QB_RIDGE_LAMBDA = 10;

// Backpedal joined 2026-10-22: with few charted, the ridge holds it near 0.
const QB_HANDLING_BUCKETS: QBPressureHandling[] = ["step_up", "bail_front_side", "bail_backside", "backpedal"];
// One one-hot column per bucket of every dimension (see difficultyModel.ts).
const QB_DESIGN = makeDesign<QBPlay>([
  [QB_DEPTH_ZONES,      (pl) => pl.depth_zone],
  [["man", "zone"],     (pl) => pl.coverage],
  [QB_TIMING_BUCKETS,   (pl) => pl.timing],
  [QB_PRESSURE_BUCKETS, (pl) => pl.pressure],
  [QB_PLATFORM_KEYS,    platformKey],
  [QB_HANDLING_BUCKETS, (pl) => pl.pressure_handling],
  [ROUTE_TYPES,         (pl) => pl.route_type],
]);

interface QBBaselines {
  depth:    Bucketed<QBDepthZone>;
  cvg:      Record<"man" | "zone", Acc>;
  timing:   Bucketed<QBTiming>;
  pressure: Bucketed<QBPressure>;
  platform: Bucketed<QBPlatformKey>;
  route:    Bucketed<RouteType>;
  global:   Acc;  // all graded throws — the shrinkage target
  rows:     ModelRow[];  // one per graded throw — the difficulty model's training set
  throws:   QBPlay[];    // the same throws, for the tag correction
}

export function buildQBBaselines(leaguePlays: readonly QBPlay[]): QBBaselines {
  const b: QBBaselines = {
    depth: {}, cvg: { man: { v: 0, n: 0 }, zone: { v: 0, n: 0 } },
    timing: {}, pressure: {}, platform: {}, route: {},
    global: { v: 0, n: 0 }, rows: [], throws: [],
  };
  const add = (acc: Acc | undefined, v: number): Acc => {
    const a = acc ?? { v: 0, n: 0 };
    a.v += v; a.n++;
    return a;
  };
  for (const pl of leaguePlays) {
    if (!isQBGradedThrow(pl)) continue;
    const v = throwValue(pl);
    b.global.v += v; b.global.n++;
    if (pl.depth_zone)        b.depth[pl.depth_zone]   = add(b.depth[pl.depth_zone], v);
    if (pl.coverage === "man" || pl.coverage === "zone") b.cvg[pl.coverage] = add(b.cvg[pl.coverage], v);
    if (pl.timing)            b.timing[pl.timing]      = add(b.timing[pl.timing], v);
    if (pl.pressure)          b.pressure[pl.pressure]  = add(b.pressure[pl.pressure], v);
    const pk = platformKey(pl);
    if (pk)                   b.platform[pk]           = add(b.platform[pk], v);
    if (pl.route_type)        b.route[pl.route_type]   = add(b.route[pl.route_type], v);
    b.rows.push({ cols: QB_DESIGN.cols(pl), y: v });
    b.throws.push(pl);
  }
  return b;
}

// Resolved baselines: each dimension's raw counts collapsed into shrunk bucket
// rates (for the per-dimension rows) plus the fitted difficulty model (for the
// overall total). Built once per league scan and shared by every prospect's
// breakdown.
export interface ResolvedBaselines {
  depth:    Map<QBDepthZone, number>;
  cvg:      Map<"man" | "zone", number>;
  timing:   Map<QBTiming, number>;
  pressure: Map<QBPressure, number>;
  platform: Map<QBPlatformKey, number>;
  route:    Map<RouteType, number>;
  model:    Float64Array | null;  // fitDifficultyModel coefficients; null = no league throws
  correction?: DifficultyCorrection<QBPlay> | null;  // tagCorrection.ts; absent = tagged throws judged as before
}

// Collapse one dimension's raw buckets into shrunk rates.
function resolveDim<K extends string>(raw: { [k: string]: Acc | undefined }, mean: number): Map<K, number> {
  const rates = new Map<K, number>();
  for (const k of Object.keys(raw)) {
    const acc = raw[k];
    if (!acc || acc.n <= 0) continue;
    rates.set(k as K, (acc.v + SHRINK_K * mean) / (acc.n + SHRINK_K));
  }
  return rates;
}

export function resolveBaselines(b: QBBaselines): ResolvedBaselines {
  const mean = b.global.n > 0 ? b.global.v / b.global.n : 0;
  const model = fitDifficultyModel(b.rows, QB_DESIGN.size, QB_RIDGE_LAMBDA);
  const correction = correctionFor("qb_aae", { design: QB_DESIGN, model }, {
    rows: b.throws, outcome: throwValue, tagged: (pl) => isTaggedPlay(pl, "QB"),
  });
  return {
    depth:    resolveDim<QBDepthZone>(b.depth, mean),
    cvg:      resolveDim<"man" | "zone">(b.cvg, mean),
    timing:   resolveDim<QBTiming>(b.timing, mean),
    pressure: resolveDim<QBPressure>(b.pressure, mean),
    platform: resolveDim<QBPlatformKey>(b.platform, mean),
    route:    resolveDim<RouteType>(b.route, mean),
    model,
    ...(correction ? { correction } : {}),
  };
}

// Per-play expected throw value from the difficulty model: the league's odds
// for a throw carrying exactly this play's situation tags, every filled
// dimension's effect stacked (plus, on a tagged throw, the tag correction).
// Null only when there is no model (no league throws).
function expectedForPlay(pl: QBPlay, R: ResolvedBaselines): number | null {
  return R.model ? expectedForRow({ design: QB_DESIGN, model: R.model, correction: R.correction }, pl) : null;
}

// Weighted expected throw value for one dimension AND the QB's actual throw
// value over the same subset of plays (those where the dimension is filled and
// the league has a matching bucket). Comparing actual to expected on the same
// subset keeps the per-dim rows honest — pressure_handling, say, is only logged
// on pressured throws, so comparing all-throw value against a pressured-only
// baseline biases the row positive league-wide. Bucket shares and the actual
// value are season-weighted (weightOf; default 1).
function expectedFor<K extends string>(
  ratedPasses: QBPlay[],
  bucketFn: (pl: QBPlay) => K | null | undefined,
  rates: Map<K, number>,
  buckets: readonly K[],
  weightOf?: PlayWeight,
): { expected: number | null; actual: number | null; n: number } {
  if (!ratedPasses.length) return { expected: null, actual: null, n: 0 };
  const wOf = (pl: QBPlay) => (weightOf ? weightOf(pl) : 1);
  let total = 0;
  for (const pl of ratedPasses) total += wOf(pl);
  let exp = 0;
  let weight = 0;
  let filled = 0;
  let filledW = 0;
  let filledVal = 0;
  for (const b of buckets) {
    const inBucket = ratedPasses.filter((pl) => bucketFn(pl) === b);
    const n = inBucket.length;
    const r = rates.get(b);
    if (n > 0 && r != null) {
      let bucketW = 0;
      for (const pl of inBucket) {
        const w = wOf(pl);
        bucketW += w;
        filledVal += w * throwValue(pl);
      }
      const share = bucketW / total;
      exp += share * r;
      weight += share;
      filled += n;
      filledW += bucketW;
    }
  }
  return {
    expected: weight > 0 ? exp / weight : null,
    actual: filled > 0 ? filledVal / filledW : null,
    n: filled,
  };
}

// Per-dimension AAE row: actual throw value minus the dimension's expected,
// in percentage points. `n` is how many of the QB's rated passes had this
// dimension filled (a sample-size signal for the UI).
export interface QBAAEDimRow {
  key: "depth" | "coverage" | "timing" | "pressure" | "platform" | "route";
  label: string;
  aae: number | null;
  n: number;
}

export interface QBAAEBreakdown {
  ratedPasses: number;        // total graded throws (denominator of actual on-target%)
  actualOnTgtPct: number | null;  // literal on-target% — display only, not the AAE basis
  total: number | null;       // overall AAE — actual throw value minus mean per-play expected
  dims: QBAAEDimRow[];
}

function breakdownFor(ratedPasses: QBPlay[], R: ResolvedBaselines, weightOf?: PlayWeight): QBAAEBreakdown {
  const denom = ratedPasses.length;
  if (!denom) {
    return { ratedPasses: 0, actualOnTgtPct: null, total: null, dims: [] };
  }
  // Literal on-target% kept for display only — the AAE math below runs on graded
  // throw value, not this binary rate. A raw stat, so not season-weighted.
  const onTgt = ratedPasses.filter((pl) => pl.accuracy === "on_target").length / denom;

  const rows: QBAAEDimRow[] = [
    { key: "depth",    label: "Depth Zone",        ...toAaeRow(expectedFor(ratedPasses, (pl) => pl.depth_zone,        R.depth,    QB_DEPTH_ZONES, weightOf)) },
    { key: "coverage", label: "Coverage",          ...toAaeRow(expectedFor(ratedPasses, (pl) => pl.coverage === "man" || pl.coverage === "zone" ? pl.coverage : null, R.cvg, ["man", "zone"] as const, weightOf)) },
    { key: "timing",   label: "Timing",            ...toAaeRow(expectedFor(ratedPasses, (pl) => pl.timing,            R.timing,   QB_TIMING_BUCKETS, weightOf)) },
    { key: "pressure", label: "Pressure",          ...toAaeRow(expectedFor(ratedPasses, (pl) => pl.pressure,          R.pressure, QB_PRESSURE_BUCKETS, weightOf)) },
    { key: "platform", label: "Platform",          ...toAaeRow(expectedFor(ratedPasses, platformKey,                  R.platform, QB_PLATFORM_KEYS, weightOf)) },
    // Pressure Handling has no standalone AAE row by design — it still feeds the
    // overall AAE total through the difficulty model (expectedForPlay).
    { key: "route",    label: "Route Type",        ...toAaeRow(expectedFor(ratedPasses, (pl) => pl.route_type,        R.route,    ROUTE_TYPES, weightOf)) },
  ];

  return {
    ratedPasses: denom,
    actualOnTgtPct: parseFloat((onTgt * 100).toFixed(2)),
    // Intentionally NOT the mean of the per-dim AAEs above — those are
    // one-dimension views, and averaging them double-counts correlated dims
    // (e.g. a broken-pocket throw would be judged four times across the
    // pressure cluster).
    total: modelAAE(ratedPasses, R, weightOf),
    dims: rows,
  };
}

// AAE over a set of graded throws: each throw's actual value vs the difficulty
// model's expected for that throw's full situation mix (see expectedForPlay),
// each throw season-weighted (weightOf; default 1). The overall total and
// every throw-location slice go through here.
function modelAAE(ratedPasses: QBPlay[], R: ResolvedBaselines, weightOf?: PlayWeight): number | null {
  let sumExpected = 0;
  let sumActual = 0;
  let sumW = 0;
  for (const pl of ratedPasses) {
    const exp = expectedForPlay(pl, R);
    if (exp == null) continue;
    const w = weightOf ? weightOf(pl) : 1;
    sumExpected += w * exp;
    sumActual += w * throwValue(pl);
    sumW += w;
  }
  return sumW > 0
    ? parseFloat((((sumActual - sumExpected) / sumW) * 100).toFixed(2))
    : null;
}

// modelAAE plus the sample behind it (see AESample). Same sums in the same
// order, so `ae` is exactly modelAAE's value.
function modelAAESample(ratedPasses: QBPlay[], R: ResolvedBaselines, weightOf?: PlayWeight, byGame?: boolean): AESample | null {
  if (!R.model) return null;
  const s = emptyResidualSums();
  const games: ByGame = {};
  for (const pl of ratedPasses) {
    const y = throwValue(pl), e = expectedForPlay(pl, R)!, w = weightOf ? weightOf(pl) : 1;
    addResidual(s, y, e, w);
    if (byGame) addGameResidual(games, pl.game_id, 1, y - e, w);
  }
  const variance = residualVariancePts(s);
  if (variance == null) return null;
  const out: AESample = { ae: parseFloat((((s.actual - s.expected) / s.w) * 100).toFixed(2)), n: s.n, w: s.w, variance };
  if (byGame) out.byGame = games;
  return out;
}

// Overall AAE for an arbitrary QB play subset (a prospect's whole sample, or
// just one game's) against already-resolved league baselines. No minimum-
// sample gate — see computeRBAboveExpectedForPlays for why.
export function computeQBAAEForPlays(plays: QBPlay[], baselines: ResolvedBaselines): number | null {
  return modelAAE(plays.filter(isQBGradedThrow), baselines);
}

// Throw difficulty, for the AE Score's ch_qb_diff (chartedComponents.ts): how
// much harder each graded throw was than the league's average graded throw,
// by the same expected AAE judges it against (the difficulty model plus the
// tag correction). Positive = harder. Keyed by play id; over every graded
// throw the mean is exactly 0. The user's call (2026-11-10): AAE stays
// accuracy only, and this sits beside it in the AE Score at 0.2, because a
// QB's harder-throw games came in ~0.46 pts below expected per point of
// difficulty (within his own games, 26 QBs, 76 games). The model is fair
// throw by throw; it misses something shared across a hard game.
export function qbThrowDifficulty(leaguePlays: readonly QBPlay[]): Map<string, number> {
  const out = new Map<string, number>();
  const R = resolveBaselines(buildQBBaselines(leaguePlays));
  if (!R.model) return out;
  const exp: [string, number][] = [];
  let sum = 0;
  for (const pl of leaguePlays) {
    if (!isQBGradedThrow(pl)) continue;
    const e = expectedForPlay(pl, R)!;
    exp.push([pl.id, e]);
    sum += e;
  }
  const mean = sum / exp.length;
  for (const [id, e] of exp) out.set(id, mean - e);
  return out;
}

function toAaeRow(dim: { expected: number | null; actual: number | null; n: number }): { aae: number | null; n: number } {
  return {
    aae: dim.expected != null && dim.actual != null
      ? parseFloat(((dim.actual - dim.expected) * 100).toFixed(2))
      : null,
    n: dim.n,
  };
}

export function computeQBAboveExpectedSamples(
  prospects: Prospect[],
  games: ScoutingGame[],
  qbPlays: QBPlay[],
  opts: SampleOptions = {},
): Map<string, AESample | null> {
  const out = new Map<string, AESample | null>();
  const gameToProspect = buildGameToProspect(games);
  const playsByProspect = buildPlaysByProspect(qbPlays, gameToProspect);
  const R = resolveBaselines(buildQBBaselines(qbPlays));
  const weightOf = sampleWeights("qb_aae", games);

  for (const p of prospects) {
    if (p.position !== "QB") continue;
    const ratedPasses = (playsByProspect.get(p.id) ?? []).filter(isQBGradedThrow);
    out.set(p.id, ratedPasses.length < QB_MIN_SAMPLE ? null : modelAAESample(ratedPasses, R, weightOf, opts.byGame));
  }

  return out;
}

export function computeQBAboveExpected(
  prospects: Prospect[],
  games: ScoutingGame[],
  qbPlays: QBPlay[],
): Map<string, number | null> {
  return aeValues(computeQBAboveExpectedSamples(prospects, games, qbPlays));
}

// Per-dimension AAE for a single prospect, given that prospect's plays and the
// full league play set used to build baselines. Surfaces in the prospect
// Overview panel; the aggregate `computeQBAboveExpected` calls the same guts
// internally so the total line matches the table. `games` (the prospect's)
// supplies the seasons for the season weighting; without it every throw
// counts in full.
export function computeQBAAEBreakdown(
  prospectPlays: QBPlay[],
  leaguePlays: QBPlay[],
  games: readonly ScoutingGame[] = [],
): QBAAEBreakdown {
  const R = resolveBaselines(buildQBBaselines(leaguePlays));
  const ratedPasses = prospectPlays.filter(isQBGradedThrow);
  return breakdownFor(ratedPasses, R, sampleWeights("qb_aae", games));
}

// ── QB AAE by throw location ─────────────────────────────────────────────
// AAE over one slice of a QB's graded throws, by where the ball went: outside
// (left or right third of the field) vs inside (middle third), and deep (20+
// yds) / intermediate (10–20) / short (under 10), all read off the 3×3 depth
// zone. Each throw is still judged by the full difficulty model, so a slice
// reads "his accuracy on these throws vs the league's on throws like them".
// Depth zone is itself a model dimension, so every slice nets to about 0
// league-wide: measured 2026-09 on 1,746 graded throws, within ±0.4 pts, and
// intermediate at −1.1 from ridge shrinkage.
//
// Unlike the RB slices these split the headline exactly: outside + inside (and
// deep + intermediate + short) cover every throw with a depth zone, so their
// mean, weighted by each slice's season-weighted throws, is his AAE on those
// throws.
//
// This replaced the per-dimension rows (Depth / Coverage / Timing / Pressure /
// Platform / Route) on the Analysis table in 2026-09. Those rows still feed
// the prospect Overview panel via computeQBAAEBreakdown.
export type QBThrowSliceKey = "outside" | "inside" | "deep" | "intermediate" | "short";
const QB_THROW_SLICES: readonly { key: QBThrowSliceKey; zones: readonly QBDepthZone[] }[] = [
  { key: "outside",      zones: ["deep_left", "deep_right", "mid_left", "mid_right", "short_left", "short_right"] },
  { key: "inside",       zones: ["deep_center", "mid_center", "short_center"] },
  { key: "deep",         zones: ["deep_left", "deep_center", "deep_right"] },
  { key: "intermediate", zones: ["mid_left", "mid_center", "mid_right"] },
  { key: "short",        zones: ["short_left", "short_center", "short_right"] },
];

// Every QB gets an entry; a slice's `ae` is null under the 25-throw headline
// floor or the slice's own SLICE_MIN_SAMPLE.
export function computeQBThrowSliceAAE(
  prospects: Prospect[],
  games: ScoutingGame[],
  qbPlays: QBPlay[],
): Map<string, Record<QBThrowSliceKey, AESlice>> {
  const out = new Map<string, Record<QBThrowSliceKey, AESlice>>();
  const playsByProspect = buildPlaysByProspect(qbPlays, buildGameToProspect(games));
  const R = resolveBaselines(buildQBBaselines(qbPlays));
  const weightOf = sampleWeights("qb_aae", games);

  for (const p of prospects) {
    if (p.position !== "QB") continue;
    const ratedPasses = (playsByProspect.get(p.id) ?? []).filter(isQBGradedThrow);
    const slices = {} as Record<QBThrowSliceKey, AESlice>;
    for (const s of QB_THROW_SLICES) {
      const sub = ratedPasses.filter((pl) => pl.depth_zone != null && s.zones.includes(pl.depth_zone));
      slices[s.key] = {
        n: sub.length,
        ae: ratedPasses.length < QB_MIN_SAMPLE || sub.length < SLICE_MIN_SAMPLE ? null : modelAAE(sub, R, weightOf),
      };
    }
    out.set(p.id, slices);
  }

  return out;
}

// ── TE (shared) ──────────────────────────────────────────────────────────
// Ridge strength for both TE models. Borrowed from QB (10) when only a few TEs
// were charted; validated leave-one-TE-out on 2026-10-19 (7 TEs) and again on
// 2026-10-21 (11 TEs, 378 rated routes, 450 rated blocks): best of 1–300 for
// TE-SAER, level with 30 for TE-SAEB.
const TE_RIDGE_LAMBDA = 10;

// ── TE TE-SAER (route running) ───────────────────────────────────────────
// Open Rate Above Expected: the TE's open rate on rated routes minus the
// difficulty model's expected open rate for those same routes. Situation
// dimensions, fit on TE routes only:
//   route type, coverage (press its own bucket),
// plus how that route plays against that coverage (a nine against press vs
// against zone), borrowed as a fixed shape from WR's routes
// (routeCoveragePattern.ts) because TEs are too few to learn it. TE's own
// levels all come from TE data.
// Positioning (inline / slot / wide / wing / backfield) was dropped 2026-10-21:
// held out by TE it added nothing (route + coverage alone predicted a hair
// better), and coverage, which added nothing on 2026-10-19, now earns its
// place. Location (left / right) is left out — a side of the field, not a
// difficulty.
// A count-only sub-route (Love of the Game, routeVariants.ts COUNT_ONLY_SUB_ROUTES) is a route on his count, never graded.
export const isRatedTERoute = (pl: TEPlay) => pl.play_type === "route_run" && pl.was_open !== null && !isCountOnlyRoute(pl);
/** A route on his sample count (the Big Board dot, Fully Charted, Chart Next; prospect_sample_counts te_rated_routes):
 *  every rated route, count-only ones included (the user, 2026-12-16: they count toward the route count, and the
 *  sample is a route count). The TE-SAER score itself reads isRatedTERoute. */
export const isTESampleRoute = (pl: TEPlay) => pl.play_type === "route_run" && pl.was_open !== null;

/** Each TE's count-only routes in his sample games: what his sample adds to the TE-SAER sample's rated routes. */
export function countOnlyTERoutes(games: readonly ScoutingGame[], tePlays: readonly TEPlay[]): Map<string, number> {
  const gameToProspect = buildGameToProspect(games);
  const out = new Map<string, number>();
  for (const pl of tePlays) {
    if (!isTESampleRoute(pl) || !isCountOnlyRoute(pl)) continue;
    const pid = gameToProspect.get(pl.game_id);
    if (pid) out.set(pid, (out.get(pid) ?? 0) + 1);
  }
  return out;
}
const teOpen = (pl: TEPlay) => (pl.was_open ? 1 : 0);

// How much each route counts toward a TE's own route score, by coverage (the
// user's call, 2026-12-04): beating man is a good tool, but the best NFL TEs
// make their living finding the soft spots in zone, so a zone route counts in
// full and a man / press / double route at 0.7. A route with no coverage
// charted counts in full. Like the season weight this only weights the TE's
// own sample: the difficulty model is still fit on every route equally, so a
// curl against zone is expected to be open exactly as often as before. With
// every route the same coverage the score is unchanged.
export const TE_ZONE_ROUTE_WEIGHT = 1;
export const TE_MAN_ROUTE_WEIGHT = 0.7;
export const teRouteCoverageWeight = (pl: Pick<TEPlay, "coverage">): number =>
  pl.coverage == null || pl.coverage === "zone" ? TE_ZONE_ROUTE_WEIGHT : TE_MAN_ROUTE_WEIGHT;
// A TE route's full weight in his sample: season × garbage time × coverage.
const teRouteWeights = (games: Parameters<typeof playWeights>[0]): ((pl: TEPlay) => number) => {
  const base = sampleWeights("te_saer", games);
  return (pl) => base(pl) * teRouteCoverageWeight(pl);
};
const TE_ROUTE_DESIGN = makeDesign<TEPlay>([
  [ROUTE_TYPES,     (pl) => pl.route_type],
  [TE_COVERAGES,    (pl) => pl.coverage],
], (pl) => routeCoverageOffset(pl.route_type, pl.coverage));

export type TERouteBaselines = FittedDifficulty<TEPlay>;

export function buildTERouteBaselines(tePlays: TEPlay[]): TERouteBaselines {
  return fitWithCorrection("te_saer", "TE", tePlays.filter(isRatedTERoute), TE_ROUTE_DESIGN, teOpen, TE_RIDGE_LAMBDA);
}

// Actual-vs-expected open rate for an arbitrary TE route-run play subset, its
// routes weighted by coverage like the season score. No minimum-sample gate —
// see computeRBAboveExpectedForPlays for why.
export function computeTERouteAboveExpectedForPlays(
  plays: TEPlay[],
  baselines: TERouteBaselines,
): number | null {
  return aboveExpectedForPlays(plays.filter(isRatedTERoute), baselines, teOpen, teRouteCoverageWeight);
}

export function computeTERouteAboveExpectedSamples(
  prospects: Prospect[],
  games: ScoutingGame[],
  tePlays: TEPlay[],
  tierByGame?: ReadonlyMap<string, OpponentTier>,
  opts: SampleOptions = {},
): Map<string, AESample | null> {
  const out = new Map<string, AESample | null>();
  const gameToProspect = buildGameToProspect(games);
  const playsByProspect = buildPlaysByProspect(tePlays, gameToProspect);
  const baselines = buildTERouteBaselines(tePlays);
  const gameOf = opts.byGame ? (pl: TEPlay) => pl.game_id : undefined;
  const weightOf = teRouteWeights(games);
  const tierOf = tierByGame && ((pl: TEPlay) => tierByGame.get(pl.game_id));

  for (const p of prospects) {
    if (p.position !== "TE") continue;
    const routes = (playsByProspect.get(p.id) ?? []).filter(isRatedTERoute);
    out.set(p.id, routes.length < MIN_SAMPLE ? null : aboveExpectedSampleForPlays(routes, baselines, teOpen, { tierOf, weightOf, gameOf }));
  }

  return out;
}

export function computeTERouteAboveExpected(
  prospects: Prospect[],
  games: ScoutingGame[],
  tePlays: TEPlay[],
): Map<string, number | null> {
  return aeValues(computeTERouteAboveExpectedSamples(prospects, games, tePlays));
}

// ── TE TE-SAEB (blocking) ────────────────────────────────────────────────
// Block Success Above Expected: the TE's block success rate minus the
// difficulty model's expected success for those same blocks. Situation
// dimensions:
//   run vs pass block, movement vs inline block, positioning (a detached
//   block from the slot or wing is a different rep than one from inline).
// On a tagged block the tag correction (tagCorrection.ts) adds who he blocked
// (DL / LB / DB), red zone, short yardage and 3rd/4th down by pass or run
// block. The user's call (2026-10-21) is to take all of it into account; held
// out by TE, block type alone predicts best (about 1% better than all of this),
// and the full set is level with play + block + positioning alone.
// Both run and pass blocks are included; plays missing block_type or
// block_success are excluded from both the prospect's sample and the league
// model. 15-block minimum sample.
const TE_BLOCK_PLAY_TYPES = ["run_block", "pass_block"] as const;
const TE_BLOCK_TYPES = ["movement", "inline"] as const;

const isRatedTEBlock = (pl: TEPlay) =>
  (pl.play_type === "run_block" || pl.play_type === "pass_block") &&
  pl.block_success !== null &&
  pl.block_type !== null;
const teBlockWon = (pl: TEPlay) => (pl.block_success ? 1 : 0);
const TE_BLOCK_DESIGN = makeDesign<TEPlay>([
  [TE_BLOCK_PLAY_TYPES, (pl) => pl.play_type],
  [TE_BLOCK_TYPES,      (pl) => pl.block_type],
  [TE_POSITIONINGS,     (pl) => pl.positioning],
]);

export type TEBlockBaselines = FittedDifficulty<TEPlay>;

export function buildTEBlockBaselines(tePlays: TEPlay[]): TEBlockBaselines {
  return fitWithCorrection("te_saeb", "TE", tePlays.filter(isRatedTEBlock), TE_BLOCK_DESIGN, teBlockWon, TE_RIDGE_LAMBDA);
}

// Actual-vs-expected block success for an arbitrary TE block-play subset. No
// minimum-sample gate — see computeRBAboveExpectedForPlays for why.
export function computeTEBlockAboveExpectedForPlays(
  plays: TEPlay[],
  baselines: TEBlockBaselines,
): number | null {
  return aboveExpectedForPlays(plays.filter(isRatedTEBlock), baselines, teBlockWon);
}

export function computeTEBlockAboveExpectedSamples(
  prospects: Prospect[],
  games: ScoutingGame[],
  tePlays: TEPlay[],
  tierByGame?: ReadonlyMap<string, OpponentTier>,
  opts: SampleOptions = {},
): Map<string, AESample | null> {
  const out = new Map<string, AESample | null>();
  const gameToProspect = buildGameToProspect(games);
  const playsByProspect = buildPlaysByProspect(tePlays, gameToProspect);
  const baselines = buildTEBlockBaselines(tePlays);
  const gameOf = opts.byGame ? (pl: TEPlay) => pl.game_id : undefined;
  const weightOf = sampleWeights("te_saeb", games);
  const tierOf = tierByGame && ((pl: TEPlay) => tierByGame.get(pl.game_id));

  for (const p of prospects) {
    if (p.position !== "TE") continue;
    const blocks = (playsByProspect.get(p.id) ?? []).filter(isRatedTEBlock);
    out.set(p.id, blocks.length < MIN_SAMPLE ? null : aboveExpectedSampleForPlays(blocks, baselines, teBlockWon, { tierOf, weightOf, gameOf }));
  }

  return out;
}

export function computeTEBlockAboveExpected(
  prospects: Prospect[],
  games: ScoutingGame[],
  tePlays: TEPlay[],
): Map<string, number | null> {
  return aeValues(computeTEBlockAboveExpectedSamples(prospects, games, tePlays));
}

// ── Role-bucket slices (roleFitRB / roleFitTE / roleFitQB) ───────────────
// Above-expected over named slices of each prospect's reps, for the role
// buckets: the same models and season weighting as the headline metrics, but
// no floors, since the buckets discount small samples themselves. Every
// prospect at the position gets an entry; an empty slice is { ae: null, n: 0 }.

function sliceOf<T extends { game_id: string }>(
  plays: T[],
  pred: (pl: T) => boolean,
  fitted: FittedDifficulty<T>,
  outcome: (pl: T) => number,
  weightOf: (pl: T) => number,
): AESlice {
  const sub = plays.filter(pred);
  return { n: sub.length, ae: sub.length ? aboveExpectedForPlays(sub, fitted, outcome, weightOf) : null };
}

/** An RB slice of known runs. `byRunType` judges it with the run-type model,
 *  like the SRAE breakdown columns; otherwise the headline SRAE model. */
export interface RBRoleSlice { pred: (pl: RBPlay) => boolean; byRunType?: boolean }

export function computeRBRoleSlices<K extends string>(
  prospects: Prospect[],
  games: ScoutingGame[],
  rbPlays: RBPlay[],
  slices: Record<K, RBRoleSlice>,
): Map<string, Record<K, AESlice>> {
  const out = new Map<string, Record<K, AESlice>>();
  const playsByProspect = buildPlaysByProspect(rbPlays, buildGameToProspect(games));
  const headline = buildRBBaselines(rbPlays);
  const byRunType = buildRBSliceModel(rbPlays);
  const weightOf = sampleWeights("rb_srae", games);
  const keys = Object.keys(slices) as K[];
  for (const p of prospects) {
    if (p.position !== "RB") continue;
    const runs = (playsByProspect.get(p.id) ?? []).filter(isKnownRun);
    const rec = {} as Record<K, AESlice>;
    for (const k of keys) rec[k] = sliceOf(runs, slices[k].pred, slices[k].byRunType ? byRunType : headline, rbSuccess, weightOf);
    out.set(p.id, rec);
  }
  return out;
}

/** QB slices of graded throws, each judged by the full AAE model. */
export function computeQBRoleSlices<K extends string>(
  prospects: Prospect[],
  games: ScoutingGame[],
  qbPlays: QBPlay[],
  slices: Record<K, (pl: QBPlay) => boolean>,
): Map<string, Record<K, AESlice>> {
  const out = new Map<string, Record<K, AESlice>>();
  const playsByProspect = buildPlaysByProspect(qbPlays, buildGameToProspect(games));
  const R = resolveBaselines(buildQBBaselines(qbPlays));
  const weightOf = sampleWeights("qb_aae", games);
  const keys = Object.keys(slices) as K[];
  for (const p of prospects) {
    if (p.position !== "QB") continue;
    const graded = (playsByProspect.get(p.id) ?? []).filter(isQBGradedThrow);
    const rec = {} as Record<K, AESlice>;
    for (const k of keys) {
      const sub = graded.filter(slices[k]);
      rec[k] = { n: sub.length, ae: sub.length ? modelAAE(sub, R, weightOf) : null };
    }
    out.set(p.id, rec);
  }
  return out;
}

/** TE slices: of rated routes (TE-SAER model) and of rated blocks (TE-SAEB model). */
export function computeTERoleSlices<R extends string, B extends string>(
  prospects: Prospect[],
  games: ScoutingGame[],
  tePlays: TEPlay[],
  routeSlices: Record<R, (pl: TEPlay) => boolean>,
  blockSlices: Record<B, (pl: TEPlay) => boolean>,
): Map<string, { route: Record<R, AESlice>; block: Record<B, AESlice> }> {
  const out = new Map<string, { route: Record<R, AESlice>; block: Record<B, AESlice> }>();
  const playsByProspect = buildPlaysByProspect(tePlays, buildGameToProspect(games));
  const routeModel = buildTERouteBaselines(tePlays);
  const blockModel = buildTEBlockBaselines(tePlays);
  const routeWeight = teRouteWeights(games);
  const blockWeight = sampleWeights("te_saeb", games);
  for (const p of prospects) {
    if (p.position !== "TE") continue;
    const plays = playsByProspect.get(p.id) ?? [];
    const routes = plays.filter(isRatedTERoute);
    const blocks = plays.filter(isRatedTEBlock);
    const route = {} as Record<R, AESlice>;
    const block = {} as Record<B, AESlice>;
    for (const k of Object.keys(routeSlices) as R[]) route[k] = sliceOf(routes, routeSlices[k], routeModel, teOpen, routeWeight);
    for (const k of Object.keys(blockSlices) as B[]) block[k] = sliceOf(blocks, blockSlices[k], blockModel, teBlockWon, blockWeight);
    out.set(p.id, { route, block });
  }
  return out;
}

// ── Per-play residuals (player comps C3: compQuality.ts) ─────────────────
// Each play's outcome minus the expected its metric judges it against (today's
// model plus any tag correction), by play id. The player comps' "how good"
// side sums them by game, so two halves of a prospect's games can be set side
// by side. Unweighted: no season weight, and a TE route counts in full
// whatever its coverage. Empty with no league model.
function playResiduals<T extends { id: string }>(plays: T[], fitted: FittedDifficulty<T>, outcome: (pl: T) => number): Map<string, number> {
  const out = new Map<string, number>();
  if (!fitted.model) return out;
  const withModel = { ...fitted, model: fitted.model };
  for (const pl of plays) out.set(pl.id, outcome(pl) - expectedForRow(withModel, pl));
  return out;
}

/** Every known run's success minus expected: under the SRAE model, or with `byRunType` the run-type model the
 *  Outside / Inside columns use (the headline model leaves outside runs above expected league-wide). */
export function rbRunResiduals(rbPlays: RBPlay[], byRunType = false): Map<string, number> {
  return playResiduals(rbPlays.filter(isKnownRun), byRunType ? buildRBSliceModel(rbPlays) : buildRBBaselines(rbPlays), rbSuccess);
}

/** Every graded throw's value minus expected under the AAE model. */
export function qbThrowResiduals(leaguePlays: readonly QBPlay[]): Map<string, number> {
  const out = new Map<string, number>();
  const R = resolveBaselines(buildQBBaselines(leaguePlays));
  if (!R.model) return out;
  for (const pl of leaguePlays) if (isQBGradedThrow(pl)) out.set(pl.id, throwValue(pl) - expectedForPlay(pl, R)!);
  return out;
}

/** Every rated TE route's open (1 / 0) minus expected under the TE-SAER model. */
export function teRouteResiduals(tePlays: TEPlay[]): Map<string, number> {
  return playResiduals(tePlays.filter(isRatedTERoute), buildTERouteBaselines(tePlays), teOpen);
}

/** Every rated TE block's win (1 / 0) minus expected under the TE-SAEB model. */
export function teBlockResiduals(tePlays: TEPlay[]): Map<string, number> {
  return playResiduals(tePlays.filter(isRatedTEBlock), buildTEBlockBaselines(tePlays), teBlockWon);
}

// ── Model specs (the Grading checks: tag readiness, held-out tag tests,
//    garbage time, era scale) ─────────────────────────────────────────────
// Each QB / RB / TE model as data: which plays it's fit on, its design,
// outcome and ridge. fitFromPlays(select(plays), design, outcome, lambda) is
// exactly the model the metric uses before any tag correction. WR's lives in
// aggregateMerge.ts (it's fit from route cells).
export interface AEModelSpec<T extends { game_id: string }> {
  key: CorrectionKey;
  pos: TagPosition;
  select: (plays: T[]) => T[];
  design: DifficultyDesign<T>;
  outcome: (row: T) => number;
  lambda: number;
}

export const QB_MODEL_SPEC: AEModelSpec<QBPlay> = {
  key: "qb_aae", pos: "QB", select: (plays) => plays.filter(isQBGradedThrow), design: QB_DESIGN, outcome: throwValue, lambda: QB_RIDGE_LAMBDA,
};
export const RB_MODEL_SPEC: AEModelSpec<RBPlay> = {
  key: "rb_srae", pos: "RB", select: (plays) => plays.filter(isKnownRun), design: RB_DESIGN, outcome: rbSuccess, lambda: RB_RIDGE_LAMBDA,
};
export const TE_ROUTE_MODEL_SPEC: AEModelSpec<TEPlay> = {
  key: "te_saer", pos: "TE", select: (plays) => plays.filter(isRatedTERoute), design: TE_ROUTE_DESIGN, outcome: teOpen, lambda: TE_RIDGE_LAMBDA,
};
export const TE_BLOCK_MODEL_SPEC: AEModelSpec<TEPlay> = {
  key: "te_saeb", pos: "TE", select: (plays) => plays.filter(isRatedTEBlock), design: TE_BLOCK_DESIGN, outcome: teBlockWon, lambda: TE_RIDGE_LAMBDA,
};

/** The spec's model as the metric uses it: today's fit plus its tag correction. */
export function fitSpec<T extends { game_id: string }>(spec: AEModelSpec<T>, plays: T[]): FittedDifficulty<T> {
  return fitWithCorrection(spec.key, spec.pos, spec.select(plays), spec.design, spec.outcome, spec.lambda);
}
