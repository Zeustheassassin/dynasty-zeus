// ============================================================
// Offline: fit the player layer (stage 5 of the 2026-11-29 prediction-model
// plan), project each test season the way it would have been projected,
// and write the shipped model.
// ============================================================
//   npx jiti scripts/model/fit-player-layer.ts [firstTest=2022] [lastTest=2025] [--no-ship]
//        [--share=pff|nflverse|none] [--lambda=1] [--carry-split] [--core-too] [--no-defense]
//        [--no-td-scale] [--rec-scale]
// (--no-ship: the test seasons only, the shipped model left as it is;
//  --share: the share regression's inputs (none = the core split: power,
//  tier weights, snap refill); --carry-split: designed runs by the
//  regression too (targets only by default); --core-too: also write each
//  test season with the core split, graded by backtest.ts as "M + V, core
//  split"; --no-defense: no defense layer, and no "M + V, no defense"
//  variant)
//
// For each test season S (rolling folds, history.ts):
//   1. priors and league constants from 2018…S−1
//   2. each share / rate's weights (halfLife, carry, moved, roleChange, k,
//      and a share's power) by coordinate descent on 2019…S−1, scored
//      teacher-forced: the share's error with the team's real total, the
//      rate's with his real touches (squared error: the model aims at the
//      average, the headline number). PFF's rates (route share, targets per
//      route, RB run-play snaps, slot / inline) the same way, from
//      .model-data/pff
//   3. the snap refill (teammates out: their snaps water-filled over the
//      players at their position who suit up, targets / carries growing
//      with the refilled snaps by a fitted power, refit with the share's
//      power and the position × tier weights: the core split)
//   4. the share regression: the target split as a conditional logit over
//      who suits up (lib conditionalLogit.ts), its features per position
//      (log target share estimate, route share, targets per route, snaps,
//      the snap and route refill, slot / inline, position × tier), fit by
//      maximum likelihood on the real counts (teacher-forced); designed runs
//      keep the core split (--carry-split to test the regression there);
//      then the TD mixes per position on top, and each position's scale on
//      its rushing-TD mix (stage 10b: set so the position's projected TDs
//      add up to its real ones on the training rows, the latest season
//      counting most; RBs stay at 1, only the ratios matter. --rec-scale
//      fits the receiving mixes' scales too, --no-td-scale none)
//   4b. the defense layer (stage 7, lib defenseLayer.ts): every training
//      offense team-game as its defense's game (real vs expected per stat),
//      each stat's weights tuned at the team level (defenseFit.ts), then a
//      scale on each family's β refit at the player level, teacher-forced
//      the way the assembly uses it (yards renormalized to the team's,
//      designed runs through the core split); the target regression gets
//      def_tgt per position, and is fit without it too: the "+ Vegas, no
//      defense" variant every test season is graded against
//   5. the team layer as S would have had it (fit on 2018…S−1,
//      teamLayerFit.ts), alone and + Vegas, with the stage-8 context
//      (weather, the starting QB's profile, the play-caller; --groups as in
//      fit-team-layer.ts) and without it (the "+ Vegas, no stage 8"
//      variant), then every player who suited up in S projected from his
//      earlier games only
// Writes .model-data/backtest/player-layer-<S>.json (the stat lines, by
// Sleeper id, each variant: backtest.ts grades them against RotoWire) and
// player-layer-<first>-<last>.md (each link's error next to the prior alone
// and a flat average; the split's error and calibration by projected
// targets, regression vs core), then lib/projections/models/playerLayer.json:
// the model fit on every season (weights, group averages, coefficients,
// league constants; no player rows).
// ============================================================

import fs from "node:fs";
import path from "node:path";
import type { PlayerGameRow } from "../../lib/nflverse/ingest";
import { fitConditionalLogit, softmaxShares, scoreOf, type LogitData } from "../../lib/projections/conditionalLogit";
import {
  defenseContext, defenseGamesFor, defenseIndex, DEFENSE_STATS, groupMix, manEdgeOf, mixLogTilt, opponentLookup, playerDefenseEffect, tiltsBefore,
  type DefenseGame, type DefenseModel, type DefenseStatParams,
} from "../../lib/projections/defenseLayer";
import { pffRoleIndex, type PffCoverageScheme, type PffRoleIndex } from "../../lib/projections/pffRoles";
import {
  buildObservations, gameOrder, leagueConstants, missingFromLastGames, MODEL_POSITIONS, playedTeamGames, PRIOR_SEASON_HALF_LIFE, priorFor, projectPlayers, ratePriors,
  RATES, REC_TD_PARTS, RATE_INDEX, refillFactors, RUSH_TD_PARTS, shapedShares, shareFeatures, shrink, teamGameKey, teamHistoryIndex, windowBefore,
  windowSums,
  type ModelPosition, type PlayerGameObs, type PlayerLayerModel, type RateParams, type ShareContext, type ShareFit, type ShareKey, type TdMix,
  type TeamVolume, type WindowGame,
} from "../../lib/projections/playerLayer";
import { projectTeamGames, type TeamProjection } from "../../lib/projections/teamLayer";
import {
  BACKTEST_DIR, HISTORY_FROM, loadDepthCharts, loadGames, loadPffRoleRows, loadPlayerGames, loadTeamGames, pffIdIndex, playerLayerFile, rollingFolds,
  writeJson, type PlayerLayerSeasonFile,
} from "./history";
import { tuneDefenseStat } from "./defenseFit";
import { buildTeamLayerModel, prepare as prepareTeam } from "./teamLayerFit";
import { offlineContext } from "./contextData";
import { CONTEXT_GROUPS, type ContextGroup } from "../../lib/projections/teamContext";

const args = process.argv.slice(2);
const [firstTest = 2022, lastTest = 2025] = args.filter((a) => /^\d{4}$/.test(a)).map(Number);
const NO_SHIP = args.includes("--no-ship");
/** --no-short: every short game counted as it was (the fit before 2026-12-04), to hold the new weights against. */
const NO_SHORT = args.includes("--no-short");
const CORE_TOO = args.includes("--core-too");
type ShareMode = "pff" | "nflverse" | "none";
const SHARE_MODE = (args.find((a) => a.startsWith("--share="))?.slice("--share=".length) ?? "pff") as ShareMode;
if (!["pff", "nflverse", "none"].includes(SHARE_MODE)) throw new Error(`--share must be pff, nflverse or none (got ${SHARE_MODE})`);
const LAMBDA = Number(args.find((a) => a.startsWith("--lambda="))?.slice("--lambda=".length) ?? 1);
/** The splits the regression owns. Designed runs stay on the core split unless --carry-split: on 2025 (fit on
 *  2018–2024) the carry regression gained 0.2% in-sample and lost on the held-out season (RMSE 1.746 vs 1.735). */
const SPLIT_KEYS: readonly ShareKey[] = args.includes("--carry-split") ? ["tgt", "carry"] : ["tgt"];
/** Stage 10b: which TD mixes get a fitted scale per position. Rushing by default (the QB's share ran ~15% short);
 *  receiving stays unscaled until the February refit judges it (--rec-scale to test it). */
const TD_SCALE = { rush: !args.includes("--no-td-scale"), rec: args.includes("--rec-scale") && !args.includes("--no-td-scale") };
/** The defense layer (stage 7): on unless --no-defense. */
const DEFENSE = !args.includes("--no-defense");
/** Stage 8: the team layer's context groups (none = the stage-7 team layer). */
const groupsArg = args.find((a) => a.startsWith("--groups="))?.slice("--groups=".length) ?? CONTEXT_GROUPS.join(",");
const TEAM_GROUPS = (groupsArg === "none" ? [] : groupsArg.split(",").filter(Boolean)) as ContextGroup[];
/** Each defense-game's man / zone coverage snaps (PFF coverage_scheme), set once the history is loaded. */
let COVERAGE: ReadonlyMap<string, PffCoverageScheme> | undefined;
const MODEL_FILE = path.resolve(__dirname, "../../lib/projections/models/playerLayer.json");
/** The first season tuned on (2018 has no season before it in the files). */
const TUNE_FROM = HISTORY_FROM + 1;

const HALF_LIVES = [1.5, 3, 5, 8, 12, 20, 40];
const CARRIES = [0.1, 0.25, 0.5, 0.75, 1];
const MOVES = [0.25, 0.5, 0.75, 1];
const ROLES = [0.25, 0.5, 0.75, 1];
/** How much the missed part of a game he left hurt (or of a short first game back) counts: 1 = the game as it was. */
const SHORT_KEEPS = [1, 0.5, 0];
const KS = [0, 0.5, 1, 2, 4, 8, 16, 32, 64, 128, 256, 1024];
/** A share's estimates are raised to this before renormalizing. */
const POWERS = [0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.6, 1.8];
/** How much targets / carries grow with refilled snaps (0 = plain renormalization). */
const REFILLS = [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5];
/** A position × tier's weight on its target / carry estimates. */
const TIER_WEIGHTS = [0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2, 1.3, 1.4, 1.6, 1.8, 2];
const START: RateParams = { halfLife: 5, carry: 0.5, moved: 0.75, roleChange: 1, k: 4 };
const FLAT: RateParams = { halfLife: 1e9, carry: 1, moved: 1, roleChange: 1, k: 0 };
const ri = (key: string) => RATE_INDEX.get(key)!;

// ── Rows to tune on ──────────────────────────────────────────

interface TuneRow {
  o: PlayerGameObs;
  window: WindowGame[];
}

interface TuneSet {
  rows: TuneRow[];
  /** Row indexes per team-game. */
  groups: number[][];
  /** Per team-game: the players missing from the offense's last games (lib missingFromLastGames), with their windows. */
  missing: TuneRow[][];
}

function tuneSet(obs: Map<string, PlayerGameObs[]>, seasons: ReadonlySet<number>): TuneSet {
  const rows: TuneRow[] = [];
  const byGame = new Map<string, number[]>();
  for (const list of obs.values()) {
    for (const o of list) {
      if (!seasons.has(o.season)) continue;
      const key = teamGameKey(o.gameId, o.team);
      let g = byGame.get(key);
      if (!g) byGame.set(key, (g = []));
      g.push(rows.length);
      rows.push({ o, window: windowBefore(list, { season: o.season, order: o.order, team: o.team, tier: o.tier }) });
    }
  }
  const groups = [...byGame.values()];
  const index = teamHistoryIndex(obs);
  const missing = groups.map((g) => {
    const first = rows[g[0]].o;
    const game = { season: first.season, week: first.week, team: first.team, players: g.map((i) => ({ id: rows[i].o.gsis })) };
    const order = gameOrder(first.season, first.week);
    return missingFromLastGames(index, obs, game).map((m) => ({
      o: m, window: windowBefore(obs.get(m.gsis) ?? [], { season: first.season, order, team: first.team, tier: m.tier }),
    }));
  });
  return { rows, groups, missing };
}

type Priors = PlayerLayerModel["priors"];

/** Each row's estimate of one rate (null = not estimated for his position). */
function estimates(set: TuneSet, r: number, p: RateParams, priors: Priors): (number | null)[] {
  const rate = RATES[r];
  return set.rows.map((row) => {
    if (!rate.positions.includes(row.o.pos)) return null;
    return shrink(windowSums(row.window, r, p), priorFor(priors, rate, row.o.pos, row.o.tier), p.k);
  });
}

/** Every rate's estimate per row (0 where it isn't estimated), what the share regression reads. */
function rateMatrix(set: TuneSet, params: Record<string, RateParams>, priors: Priors): Float64Array[] {
  const out = set.rows.map(() => new Float64Array(RATES.length));
  RATES.forEach((rate, r) => {
    const p = params[rate.key];
    if (!p) return;
    estimates(set, r, p, priors).forEach((v, i) => { out[i][r] = v ?? 0; });
  });
  return out;
}

/** The estimates raised to `power` and normalized over each team-game (shares). */
function normalizedShares(set: TuneSet, est: readonly (number | null)[], power: number): number[] {
  const out = new Array<number>(est.length).fill(0);
  for (const g of set.groups) {
    const shares = shapedShares(g.map((i) => est[i]), power);
    g.forEach((i, j) => { out[i] = shares[j]; });
  }
  return out;
}

interface LinkError { sse: number; n: number; abs: number }

/** Teacher-forced error of shares (the team's real total × share vs his real count). */
function shareError(set: TuneSet, r: number, shares: ArrayLike<number>, eligible: (i: number) => boolean): LinkError {
  let sse = 0, abs = 0, n = 0;
  set.rows.forEach((row, i) => {
    if (!eligible(i)) return;
    const e = row.o.den[r] * shares[i] - row.o.num[r];
    sse += e * e;
    abs += Math.abs(e);
    n++;
  });
  return { sse, abs, n };
}

/** Teacher-forced error of one rate's estimates: shares × the team's real total vs his real count; rates × his real touches. */
function linkError(set: TuneSet, r: number, est: readonly (number | null)[], power = 1): LinkError {
  const rate = RATES[r];
  if (rate.kind === "share") return shareError(set, r, normalizedShares(set, est, power), (i) => est[i] != null);
  let sse = 0, abs = 0, n = 0;
  set.rows.forEach((row, i) => {
    if (est[i] == null) return;
    const den = row.o.den[r];
    if (den <= 0) return;
    const e = den * est[i]! - row.o.num[r];
    sse += e * e;
    abs += Math.abs(e);
    n++;
  });
  return { sse, abs, n };
}

/** A rate's weights plus, for a share, the power its estimates are raised to. */
interface Tuned { p: RateParams; power: number }

/** Best k for the other weights, and its error. */
function bestK(set: TuneSet, r: number, base: RateParams, power: number, priors: Priors): { k: number; sse: number } {
  const rate = RATES[r];
  const sums = set.rows.map((row) => (rate.positions.includes(row.o.pos) ? windowSums(row.window, r, base) : null));
  const priorOf = set.rows.map((row) => priorFor(priors, rate, row.o.pos, row.o.tier));
  let best = { k: KS[0], sse: Infinity };
  for (const k of KS) {
    const est = sums.map((s, i) => (s ? shrink(s, priorOf[i], k) : null));
    const { sse } = linkError(set, r, est, power);
    if (sse < best.sse) best = { k, sse };
  }
  return best;
}

/** Coordinate descent over one rate's weights (and a share's power). */
function tuneRate(set: TuneSet, r: number, priors: Priors): Tuned {
  const isShare = RATES[r].kind === "share";
  let t: Tuned = { p: { ...START }, power: 1 };
  let best = bestK(set, r, t.p, t.power, priors);
  t.p.k = best.k;
  const axes: { key: keyof RateParams | "power"; values: number[] }[] = [
    { key: "halfLife", values: HALF_LIVES }, { key: "carry", values: CARRIES }, { key: "moved", values: MOVES }, { key: "roleChange", values: ROLES },
    // A game he left hurt and a short first game back (lib windowBefore): shares and levels only.
    ...(RATES[r].kind !== "touch" && !NO_SHORT ? [{ key: "hurt" as const, values: SHORT_KEEPS }, { key: "ramp" as const, values: SHORT_KEEPS }] : []),
    ...(isShare ? [{ key: "power" as const, values: POWERS }] : []),
  ];
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    for (const axis of axes) {
      for (const v of axis.values) {
        const current = axis.key === "power" ? t.power : t.p[axis.key];
        if (v === current) continue;
        const trial: Tuned = axis.key === "power" ? { p: t.p, power: v } : { p: { ...t.p, [axis.key]: v }, power: t.power };
        const res = bestK(set, r, trial.p, trial.power, priors);
        if (res.sse < best.sse - 1e-9) {
          best = res;
          t = { p: { ...trial.p, k: res.k }, power: trial.power };
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  return t;
}

// ── TD mixes ─────────────────────────────────────────────────

/** Weights on a 0.1 grid that add to 1. */
function simplex(parts: number, step = 0.1): number[][] {
  const n = Math.round(1 / step);
  const out: number[][] = [];
  const rec = (left: number, acc: number[]) => {
    if (acc.length === parts - 1) {
      out.push([...acc, left].map((x) => Math.round(x * step * 10) / 10));
      return;
    }
    for (let i = 0; i <= left; i++) rec(left - i, [...acc, i]);
  };
  rec(n, []);
  return out;
}

/** Per-position mixes of the part shares (renormalized over each team-game), by coordinate descent over positions.
 *  `split`: a part's shares as the assembly gives them (the regression's), instead of its scaled estimates.
 *  `anchor`: each position's scale on its mix too, set so its projected TDs add up to its real ones (the anchor's
 *  stays 1); null = no scales. */
interface TunedMix {
  mix: TdMix["rec"];
  scale: Partial<Record<ModelPosition, number>> | null;
  /** Each position's real and projected TDs on the tuning rows (teacher-forced). */
  real: Record<string, number>;
  projected: Record<string, number>;
}
function tuneMix(
  set: TuneSet, parts: readonly string[], tdKey: string, tuned: Record<string, Tuned>, priors: Priors, scale: (key: string, row: number) => number,
  split: Partial<Record<string, Float64Array>> = {}, anchor: ModelPosition | null = null
): TunedMix {
  const td = ri(tdKey);
  const shares = parts.map((k) => {
    if (split[k]) return split[k]!;
    const est = estimates(set, ri(k), tuned[k].p, priors).map((v, i) => (v == null ? null : v * scale(k, i)));
    return Float64Array.from(normalizedShares(set, est, tuned[k].power));
  });
  const positions = MODEL_POSITIONS.filter((pos) => RATES[td].positions.includes(pos));
  // Each row's position slot (-1 = not eligible), its team's real TDs and his own.
  const slot = Int8Array.from(set.rows.map((row) => positions.indexOf(row.o.pos)));
  const teamTd = Float64Array.from(set.rows.map((row) => row.o.den[td]));
  const ownTd = Float64Array.from(set.rows.map((row) => row.o.num[td]));
  const scratch = new Float64Array(Math.max(...set.groups.map((g) => g.length)));
  const P = parts.length;
  /** Same math as mixedShares (each position's weights × its scale, then renormalized over the team-game), without
   *  allocating. `sums`: each position's projected TDs added into it. */
  const sseOf = (w: readonly (readonly number[])[], s: readonly number[], sums?: Float64Array, weight?: Float64Array) => {
    let sse = 0;
    for (const g of set.groups) {
      let total = 0;
      for (let j = 0; j < g.length; j++) {
        const i = g[j];
        const k = slot[i];
        let v = 0;
        if (k >= 0) {
          for (let m = 0; m < P; m++) v += w[k][m] * shares[m][i];
          v *= s[k];
        }
        scratch[j] = v;
        total += v;
      }
      for (let j = 0; j < g.length; j++) {
        const i = g[j];
        if (slot[i] < 0) continue;
        const pred = teamTd[i] * (total > 0 ? scratch[j] / total : 0);
        if (sums) sums[slot[i]] += (weight ? weight[i] : 1) * pred;
        const e = pred - ownTd[i];
        sse += e * e;
      }
    }
    return sse;
  };
  const mix: number[][] = positions.map(() => [1, 0, 0, 0].slice(0, P));
  const scales = positions.map(() => 1);
  const real = positions.map((_, k) => ownTd.reduce((sum, y, i) => sum + (slot[i] === k ? y : 0), 0));
  const projected = new Float64Array(positions.length);
  const grid = simplex(P);
  /** The mixes by squared error, the scales as they are. */
  const tuneWeights = () => {
    let best = sseOf(mix, scales);
    for (let pass = 0; pass < 3; pass++) {
      let changed = false;
      positions.forEach((_, k) => {
        for (const w of grid) {
          const trial = mix.map((x, k2) => (k2 === k ? w : x));
          const sse = sseOf(trial, scales);
          if (sse < best - 1e-9) {
            best = sse;
            mix[k] = w;
            changed = true;
          }
        }
      });
      if (!changed) break;
    }
  };
  /**
   * The scales by each position's total: × real ÷ projected until every position's projected TDs match its real ones
   * (the team's TDs are split, so the totals always add up; a squared-error scale stops short of that, pulling a
   * position whose shares are noisy toward zero instead of toward its average: held out it left QBs 14% short).
   * The latest season counts most, the way the group averages do (ratePriors: QBs' share of rushing TDs has climbed
   * since 2022). The anchor ends at 1.
   */
  const latest = set.rows.reduce((m, row) => Math.max(m, row.o.season), -Infinity);
  const recency = Float64Array.from(set.rows.map((row) => Math.pow(0.5, (latest - row.o.season) / PRIOR_SEASON_HALF_LIFE)));
  const realRecent = positions.map((_, k) => ownTd.reduce((sum, y, i) => sum + (slot[i] === k ? recency[i] * y : 0), 0));
  const calibrate = () => {
    for (let it = 0; it < 50; it++) {
      projected.fill(0);
      sseOf(mix, scales, projected, recency);
      let off = 0;
      positions.forEach((_, k) => {
        if (!(projected[k] > 0) || !(realRecent[k] > 0)) return;
        const ratio = realRecent[k] / projected[k];
        scales[k] *= ratio;
        off = Math.max(off, Math.abs(ratio - 1));
      });
      if (off < 1e-4) break;
    }
    const base = scales[positions.indexOf(anchor!)] || 1;
    positions.forEach((_, k) => { scales[k] = Math.round((scales[k] / base) * 1000) / 1000; });
  };
  tuneWeights();
  if (anchor != null && positions.includes(anchor)) {
    for (let pass = 0; pass < 3; pass++) {
      calibrate();
      tuneWeights();
    }
    calibrate();
  }
  projected.fill(0);
  sseOf(mix, scales, projected);
  return {
    mix: Object.fromEntries(positions.map((pos, k) => [pos, mix[k]])) as TdMix["rec"],
    scale: anchor == null ? null : (Object.fromEntries(positions.map((pos, k) => [pos, scales[k]])) as Partial<Record<ModelPosition, number>>),
    real: Object.fromEntries(positions.map((pos, k) => [pos, real[k]])),
    projected: Object.fromEntries(positions.map((pos, k) => [pos, projected[k]])),
  };
}

// ── Teammates out: the snap (and route) refill ───────────────

/** Each row's refilled ÷ usual snaps or routes (lib refillFactors), from the estimates of who suits up and who's missing. */
function refillOf(set: TuneSet, key: "snap" | "route", p: RateParams | undefined, priors: Priors): Float64Array {
  const out = new Float64Array(set.rows.length).fill(1);
  if (!p) return out;
  const r = ri(key);
  const rate = RATES[r];
  const est = estimates(set, r, p, priors);
  set.groups.forEach((g, gi) => {
    const vacated: Partial<Record<string, number>> = {};
    for (const m of set.missing[gi]) {
      if (!rate.positions.includes(m.o.pos)) continue;
      vacated[m.o.pos] = (vacated[m.o.pos] ?? 0) + shrink(windowSums(m.window, r, p), priorFor(priors, rate, m.o.pos, m.o.tier), p.k);
    }
    for (const pos of ["RB", "WR", "TE"] as const) {
      if (!(vacated[pos]! > 0)) continue;
      const idx = g.filter((i) => set.rows[i].o.pos === pos);
      const f = refillFactors(idx.map((i) => est[i] ?? 0), vacated[pos] ?? 0);
      idx.forEach((i, j) => { out[i] = f[j]; });
    }
  });
  return out;
}

interface Calibration { refill: number; power: number; weights: Record<string, number> }

/**
 * One share's refill power, its own power and its position × tier weights, by coordinate descent
 * (teacher-forced): the core split. The weights only matter relative to each other, so the most common group stays at 1.
 */
function tuneCalibration(set: TuneSet, key: string, tuned: Tuned, priors: Priors, factor: Float64Array): Calibration {
  const r = ri(key);
  const est = estimates(set, r, tuned.p, priors);
  const groupOf = set.rows.map((row) => `${row.o.pos}${row.o.tier}`);
  const counts = new Map<string, number>();
  est.forEach((_, i) => { if (est[i] != null) counts.set(groupOf[i], (counts.get(groupOf[i]) ?? 0) + 1); });
  const groups = [...counts.keys()].sort();
  const anchor = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  let c: Calibration = { refill: 0, power: tuned.power, weights: Object.fromEntries(groups.map((g) => [g, 1])) };
  const sseOf = (x: Calibration) => linkError(set, r, coreEstimates(est, groupOf, factor, x), x.power).sse;
  let best = sseOf(c);
  const axes: { values: number[]; apply: (x: Calibration, v: number) => Calibration }[] = [
    { values: REFILLS, apply: (x, v) => ({ ...x, refill: v }) },
    { values: POWERS, apply: (x, v) => ({ ...x, power: v }) },
    ...groups.filter((g) => g !== anchor).map((g) => ({ values: TIER_WEIGHTS, apply: (x: Calibration, v: number) => ({ ...x, weights: { ...x.weights, [g]: v } }) })),
  ];
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    for (const axis of axes) {
      for (const v of axis.values) {
        const trial = axis.apply(c, v);
        const sse = sseOf(trial);
        if (sse < best - 1e-9) {
          best = sse;
          c = trial;
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  return c;
}

/** The core split's estimates before the power: estimate × refill^power × tier weight. */
const coreEstimates = (est: readonly (number | null)[], groupOf: readonly string[], factor: ArrayLike<number>, c: Pick<Calibration, "refill" | "weights">) =>
  est.map((v, i) => (v == null ? null : v * Math.pow(factor[i], c.refill) * (c.weights[groupOf[i]] ?? 1)));

// ── The share regression ─────────────────────────────────────

const TIERS = [0, 1, 2, 3] as const;
const CATCHERS: readonly ModelPosition[] = ["RB", "WR", "TE"];
const dummies = (positions: readonly ModelPosition[], anchor: string) =>
  positions.flatMap((pos) => TIERS.map((t) => `is_${pos}${t}`)).filter((n) => n !== `is_${anchor}`);

/** The regression's features for a split (position-prefixed: each position gets its own coefficient). */
function featureSet(key: ShareKey, mode: Exclude<ShareMode, "none">, withDefense = false): string[] {
  const pff = mode === "pff";
  if (key === "tgt") {
    const per = ["log_tgt", "log_snap", "log_snap_refill", ...(pff ? ["log_route", "log_tprr", "log_route_refill"] : []), ...(withDefense ? ["def_tgt", ...(pff ? ["man_edge"] : [])] : [])];
    return [...CATCHERS.flatMap((pos) => per.map((f) => `${pos}:${f}`)), ...(pff ? ["WR:slot", "TE:slot", "TE:inline"] : []), ...dummies(CATCHERS, "WR1")];
  }
  const per: Record<ModelPosition, string[]> = {
    QB: ["log_carry"],
    RB: ["log_carry", "log_snap", "log_snap_refill", ...(pff ? ["log_run_snap", "log_route"] : [])],
    WR: ["log_carry", "log_snap"],
    TE: ["log_carry"],
  };
  return [...MODEL_POSITIONS.flatMap((pos) => per[pos].map((f) => `${pos}:${f}`)), ...dummies(MODEL_POSITIONS, "RB1")];
}

interface SplitInputs {
  rates: Float64Array[];
  snapRefill: Float64Array;
  routeRefill: Float64Array;
  /** Each row's def_tgt and man_edge (0s without the defense layer). */
  defTgt: Float64Array;
  manEdge: Float64Array;
}

function splitInputs(set: TuneSet, params: Record<string, RateParams>, priors: Priors): SplitInputs {
  return {
    rates: rateMatrix(set, params, priors), snapRefill: refillOf(set, "snap", params.snap, priors), routeRefill: refillOf(set, "route", params.route, priors),
    defTgt: new Float64Array(set.rows.length), manEdge: new Float64Array(set.rows.length),
  };
}

const contextOf = (set: TuneSet, x: SplitInputs, i: number): ShareContext =>
  ({ pos: set.rows[i].o.pos, tier: set.rows[i].o.tier, rates: x.rates[i], snapRefill: x.snapRefill[i], routeRefill: x.routeRefill[i], defTgt: x.defTgt[i], manEdge: x.manEdge[i] });

const eligibleFor = (set: TuneSet, key: ShareKey) => {
  const rate = RATES[ri(key)];
  return (i: number) => rate.positions.includes(set.rows[i].o.pos);
};

function logitData(set: TuneSet, key: ShareKey, features: readonly string[], x: SplitInputs): LogitData {
  const eligible = eligibleFor(set, key);
  const r = ri(key);
  const rowOf = new Map<number, number>();
  const X: number[][] = [], y: number[] = [];
  const groups: number[][] = [];
  for (const g of set.groups) {
    const members: number[] = [];
    for (const i of g) {
      if (!eligible(i)) continue;
      rowOf.set(i, X.length);
      members.push(X.length);
      X.push(shareFeatures(features, contextOf(set, x, i)));
      y.push(set.rows[i].o.num[r]);
    }
    if (members.length) groups.push(members);
  }
  return { X, y, groups };
}

/** Each row's share from a fitted split (0 = not eligible). */
function regressionShares(set: TuneSet, key: ShareKey, fit: ShareFit, x: SplitInputs): Float64Array {
  const eligible = eligibleFor(set, key);
  const out = new Float64Array(set.rows.length);
  for (const g of set.groups) {
    const members = g.filter(eligible);
    const shares = softmaxShares(members.map((i) => scoreOf(fit.coef, shareFeatures(fit.features, contextOf(set, x, i)))));
    members.forEach((i, j) => { out[i] = shares[j]; });
  }
  return out;
}

/** Each row's share from the core split (the model's power, refill and tier weights). */
function coreShares(set: TuneSet, key: ShareKey, model: Pick<PlayerLayerModel, "refill" | "tierWeight" | "shape">, x: SplitInputs): Float64Array {
  const r = ri(key);
  const eligible = eligibleFor(set, key);
  const est = set.rows.map((_, i) => (eligible(i) ? x.rates[i][r] : null));
  const groupOf = set.rows.map((row) => `${row.o.pos}${row.o.tier}`);
  const c = { refill: model.refill[key], weights: model.tierWeight?.[key] ?? {} };
  return Float64Array.from(normalizedShares(set, coreEstimates(est, groupOf, x.snapRefill, c), model.shape[key] ?? 1));
}

// ── The defense layer ────────────────────────────────────────

type OpponentOf = (gameId: string, team: string) => string | null;
type DefIndex = ReadonlyMap<string, readonly DefenseGame[]>;

/** Each row's opposing defense's tilts before the game (shared by a team-game's rows; null = no opponent). */
function rowTilts(set: TuneSet, def: DefenseModel, index: DefIndex, opponentOf: OpponentOf): (Float64Array | null)[] {
  const out: (Float64Array | null)[] = new Array(set.rows.length).fill(null);
  for (const g of set.groups) {
    const o = set.rows[g[0]].o;
    const opp = opponentOf(o.gameId, o.team);
    if (!opp) continue;
    const t = tiltsBefore(def, index, opp, o.season, o.order).tilt;
    for (const i of g) out[i] = t;
  }
  return out;
}

/** Each row's def_tgt and man_edge (the target regression's defense features). */
function rowDefense(set: TuneSet, def: DefenseModel, tilts: readonly (Float64Array | null)[], x: Pick<SplitInputs, "rates">): Pick<SplitInputs, "defTgt" | "manEdge"> {
  const skip = (i: number) => set.rows[i].o.pos === "QB" || !tilts[i];
  return {
    defTgt: Float64Array.from(set.rows.map((row, i) => (skip(i) ? 0 : mixLogTilt(def, tilts[i]!, "tgt", groupMix(row.o.pos, x.rates[i][ri("slot")]), true)))),
    manEdge: Float64Array.from(set.rows.map((_, i) => (skip(i) ? 0 : manEdgeOf(def, tilts[i]!, x.rates[i])))),
  };
}

/** The β families refit at the player level: a scale on the team-level β of each one's stats. */
const DEF_FAMILIES = {
  ypt: ["ypt_wide", "ypt_slot", "ypt_te", "ypt_rb"],
  catch: ["catch_wide", "catch_slot", "catch_te", "catch_rb"],
  carry: ["carry_qb", "carry_rb"],
  ypc: ["ypc_qb", "ypc_rb"],
  scr: ["scr"], sack: ["sack"], cmp: ["cmp"], int: ["int"],
} as const;
type DefFamily = keyof typeof DEF_FAMILIES;
const DEF_FAMILY_RATE: Record<DefFamily, string> = { ypt: "ypt", catch: "catch", carry: "carry", ypc: "ypc", scr: "scr_db", sack: "sack_db", cmp: "cmp", int: "int" };
const DEF_SCALES = [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3];

const scaledDefense = (def: DefenseModel, family: DefFamily, scale: number): DefenseModel => ({
  ...def,
  stats: Object.fromEntries(Object.entries(def.stats).map(([k, p]) => [k, (DEF_FAMILIES[family] as readonly string[]).includes(k) ? { ...p, beta: p.beta * scale } : p])),
});

/**
 * Teacher-forced squared error of one family's rate after the defense (null = without it), the assembly's math: yards per
 * target / carry renormalized to the team-game's real yards over the real targets / carries; designed runs through the
 * core split over the real total; catches, completions, INTs × the real targets / attempts; scrambles and sacks out of
 * the real dropbacks with the QB's attempt / sack / scramble split.
 */
function familySse(
  set: TuneSet, family: DefFamily, def: DefenseModel | null, tilts: readonly (Float64Array | null)[], x: SplitInputs,
  core: Pick<PlayerLayerModel, "refill" | "tierWeight" | "shape">
): number {
  const key = DEF_FAMILY_RATE[family];
  const r = ri(key);
  const mult = new Float64Array(set.rows.length).fill(1);
  if (def) {
    set.rows.forEach((row, i) => {
      if (!tilts[i]) return;
      mult[i] = playerDefenseEffect(def, tilts[i]!, row.o.pos, Array.from(x.rates[i])).mult[key] ?? 1;
    });
  }
  const est = (i: number) => Math.max(0, x.rates[i][r]);
  let sse = 0;
  const add = (pred: number, real: number) => { const e = pred - real; sse += e * e; };
  if (family === "ypt" || family === "ypc") {
    for (const g of set.groups) {
      const members = g.filter((i) => set.rows[i].o.den[r] > 0 && (family === "ypc" || set.rows[i].o.pos !== "QB"));
      let Y = 0, W = 0;
      for (const i of members) {
        Y += set.rows[i].o.num[r];
        W += set.rows[i].o.den[r] * est(i) * mult[i];
      }
      for (const i of members) add(W > 0 ? (Y * set.rows[i].o.den[r] * est(i) * mult[i]) / W : 0, set.rows[i].o.num[r]);
    }
    return sse;
  }
  if (family === "carry") {
    const w = core.tierWeight?.carry ?? {};
    const power = core.shape.carry ?? 1;
    for (const g of set.groups) {
      const v = g.map((i) => {
        const o = set.rows[i].o;
        const e = est(i) * Math.pow(x.snapRefill[i], core.refill.carry) * (w[`${o.pos}${o.tier}`] ?? 1) * mult[i];
        return e > 0 ? Math.pow(e, power) : 0;
      });
      const total = v.reduce((a, b) => a + b, 0);
      g.forEach((i, j) => add(total > 0 ? (set.rows[i].o.den[r] * v[j]) / total : 0, set.rows[i].o.num[r]));
    }
    return sse;
  }
  set.rows.forEach((row, i) => {
    const den = row.o.den[r];
    if (!(den > 0) || (family !== "catch" && row.o.pos !== "QB")) return;
    if (family === "scr" || family === "sack") {
      const a = Math.max(0, x.rates[i][ri("att_db")]), s0 = Math.max(0, x.rates[i][ri("sack_db")]), c0 = Math.max(0, x.rates[i][ri("scr_db")]);
      const s = family === "sack" ? s0 * mult[i] : s0, c = family === "scr" ? c0 * mult[i] : c0;
      const sum = a + s + c;
      add(sum > 0 ? (den * (family === "scr" ? c : s)) / sum : 0, row.o.num[r]);
      return;
    }
    const v = est(i) * mult[i];
    add(den * (family === "int" ? v : Math.min(1, v)), row.o.num[r]);
  });
  return sse;
}

/** The defense layer on the training seasons: each stat's team-level weights, then each family's β scale at the player level. */
function fitDefense(
  set: TuneSet, obs: Map<string, PlayerGameObs[]>, trainSet: ReadonlySet<number>, opponentOf: OpponentOf,
  m: Pick<PlayerLayerModel, "params" | "priors" | "shape" | "refill" | "tierWeight">, x: SplitInputs, log: (s: string) => void
): { def: DefenseModel; index: DefIndex; tilts: (Float64Array | null)[] } {
  const t0 = Date.now();
  const dg = defenseGamesFor(m, obs, opponentOf, (o) => trainSet.has(o.season), COVERAGE);
  const index = defenseIndex(dg);
  const tune = dg.filter((g) => g.season >= TUNE_FROM);
  const stats: Record<string, DefenseStatParams> = {};
  DEFENSE_STATS.forEach((s, k) => {
    const { sse: _sse, baseSse: _base, ...p } = tuneDefenseStat(tune, index, k, dg);
    stats[s.key] = p;
  });
  let def: DefenseModel = { stats };
  const tilts = rowTilts(set, def, index, opponentOf);
  const scales: string[] = [];
  for (const family of Object.keys(DEF_FAMILIES) as DefFamily[]) {
    let best = { scale: 0, sse: familySse(set, family, null, tilts, x, m) };
    const without = best.sse;
    for (const scale of DEF_SCALES) {
      if (scale === 0) continue;
      const sse = familySse(set, family, scaledDefense(def, family, scale), tilts, x, m);
      if (sse < best.sse - 1e-9) best = { scale, sse };
    }
    def = scaledDefense(def, family, best.scale);
    scales.push(`${family} ×${best.scale} (${(100 * (1 - best.sse / without)).toFixed(2)}%)`);
  }
  log(`  defense: ${dg.length} team-games; β scales (in-sample gain) ${scales.join(", ")} · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  return { def, index, tilts };
}

// ── One fit ──────────────────────────────────────────────────

/** A fit: the model, and the same model without the defense layer (its target regression fit without def_tgt). */
interface Fitted { model: PlayerLayerModel; noDefense: PlayerLayerModel | null }

function fitModel(obs: Map<string, PlayerGameObs[]>, rows: readonly PlayerGameRow[], train: number[], opponentOf: OpponentOf, log: (s: string) => void): Fitted {
  const trainSet = new Set(train);
  const priorObs: PlayerGameObs[] = [];
  for (const list of obs.values()) for (const o of list) if (trainSet.has(o.season)) priorObs.push(o);
  const priors = ratePriors(priorObs);
  const set = tuneSet(obs, new Set(train.filter((s) => s >= TUNE_FROM)));
  const tuned: Record<string, Tuned> = {};
  const t0 = Date.now();
  RATES.forEach((r, i) => {
    tuned[r.key] = tuneRate(set, i, priors);
  });
  const t1 = Date.now();
  const factor = refillOf(set, "snap", tuned.snap.p, priors);
  const tgtCal = tuneCalibration(set, "tgt", tuned.tgt, priors, factor);
  const carryCal = tuneCalibration(set, "carry", tuned.carry, priors, factor);
  tuned.tgt.power = tgtCal.power;
  tuned.carry.power = carryCal.power;
  const refill = { tgt: tgtCal.refill, carry: carryCal.refill };
  const tierWeight = { tgt: tgtCal.weights, carry: carryCal.weights };
  const params: Record<string, RateParams> = {};
  const shape: Record<string, number> = {};
  for (const r of RATES) {
    params[r.key] = tuned[r.key].p;
    if (r.kind === "share") shape[r.key] = tuned[r.key].power;
  }

  // The defense layer (its tilts and β scales), read by the target regression as def_tgt.
  const t2 = Date.now();
  let x = splitInputs(set, params, priors);
  let defense: DefenseModel | undefined;
  if (DEFENSE) {
    const d = fitDefense(set, obs, trainSet, opponentOf, { params, priors, shape, refill, tierWeight }, x, log);
    defense = d.def;
    x = { ...x, ...rowDefense(set, defense, d.tilts, x) };
  }

  // The share regression on the same rows, then the TD mixes reading its splits.
  let shareFit: PlayerLayerModel["shareFit"];
  let noDefenseFit: PlayerLayerModel["shareFit"];
  const split: Partial<Record<string, Float64Array>> = {};
  if (SHARE_MODE !== "none") {
    shareFit = {};
    noDefenseFit = {};
    for (const key of SPLIT_KEYS) {
      const withDef = DEFENSE && key === "tgt";
      const features = featureSet(key, SHARE_MODE, withDef);
      const fit = fitConditionalLogit(logitData(set, key, features, x), { lambda: LAMBDA });
      shareFit[key] = { features, coef: fit.coef };
      split[key] = regressionShares(set, key, shareFit[key]!, x);
      const coreSse = shareError(set, ri(key), coreShares(set, key, { shape, refill, tierWeight }, x), eligibleFor(set, key)).sse;
      const fitSse = shareError(set, ri(key), split[key]!, eligibleFor(set, key)).sse;
      let noDefText = "";
      if (withDef) {
        const nf = featureSet(key, SHARE_MODE, false);
        const fit0 = fitConditionalLogit(logitData(set, key, nf, x), { lambda: LAMBDA });
        noDefenseFit[key] = { features: nf, coef: fit0.coef };
        noDefText = `, without the defense features ${shareError(set, ri(key), regressionShares(set, key, noDefenseFit[key]!, x), eligibleFor(set, key)).sse.toFixed(0)}`;
      } else {
        noDefenseFit[key] = shareFit[key];
      }
      log(`  ${key} split: regression SSE ${fitSse.toFixed(0)}${noDefText} vs core ${coreSse.toFixed(0)} in-sample (${fit.iterations} Newton steps)`);
    }
  }
  // What the assembly does to each part's estimate: the refill (every part), the tier weight (targets, carries).
  const scaleBy = (r: number) => (key: string, i: number) =>
    Math.pow(factor[i], r) * ((tierWeight as Record<string, Record<string, number>>)[key]?.[`${set.rows[i].o.pos}${set.rows[i].o.tier}`] ?? 1);
  const recMix = tuneMix(set, REC_TD_PARTS, "rec_td", tuned, priors, scaleBy(refill.tgt), split, TD_SCALE.rec ? "WR" : null);
  const rushMix = tuneMix(set, RUSH_TD_PARTS, "rush_td", tuned, priors, scaleBy(refill.carry), split, TD_SCALE.rush ? "RB" : null);
  const tdMix: TdMix = {
    rec: recMix.mix, rush: rushMix.mix,
    ...(recMix.scale || rushMix.scale ? { scale: { ...(recMix.scale ? { rec: recMix.scale } : {}), ...(rushMix.scale ? { rush: rushMix.scale } : {}) } } : {}),
  };
  const fitText = (m: TunedMix) => Object.keys(m.real).map((pos) => `${pos} ${m.projected[pos].toFixed(0)} / ${m.real[pos].toFixed(0)}`).join(", ");
  log(`  TD mixes, projected / real TDs in-sample (teacher-forced): rec ${fitText(recMix)} · rush ${fitText(rushMix)}`);
  const refilled = factor.reduce((n, f) => n + (f > 1.001 ? 1 : 0), 0);
  log(`  tuned ${RATES.length} rates on ${set.rows.length} player-games · ${((t1 - t0) / 1000).toFixed(1)} s; refill (${refilled} player-games refilled) ${((t2 - t1) / 1000).toFixed(1)} s; defense + split + TD mixes ${((Date.now() - t2) / 1000).toFixed(1)} s`);
  const model: PlayerLayerModel = {
    builtAt: new Date().toISOString(), trainedOn: [...train], params, priors, shape, refill, tierWeight, ...(shareFit ? { shareFit } : {}),
    ...(defense ? { defense } : {}), tdMix, league: leagueConstants(rows.filter((g) => trainSet.has(g.season))),
  };
  const noDefense: PlayerLayerModel | null = defense ? { ...model, defense: undefined, ...(noDefenseFit ? { shareFit: noDefenseFit } : {}) } : null;
  if (noDefense) delete noDefense.defense;
  return { model, noDefense };
}

// ── Report helpers ───────────────────────────────────────────

const fmt = (x: number, d = 3) => (Number.isFinite(x) ? x.toFixed(d) : "–");
const paramText = (p: RateParams) =>
  `half-life ${p.halfLife}, carry ${p.carry}, moved ${p.moved}, role ${p.roleChange}, k ${p.k}${p.hurt != null && p.hurt < 1 ? `, left hurt ${p.hurt}` : ""}${p.ramp != null && p.ramp < 1 ? `, short game back ${p.ramp}` : ""}`;
const weightText = (m: PlayerLayerModel) => Object.entries(m.tierWeight ?? {})
  .map(([key, w]) => `${key} ${Object.entries(w).map(([g, v]) => `${g} ${v}`).join(" ")}`).join(" · ");
const mixText = (m: TdMix) => (["rec", "rush"] as const)
  .map((kind) => `${kind} ${Object.entries(m[kind]).map(([pos, w]) => `${pos} [${(w ?? []).join(", ")}]${m.scale?.[kind] ? ` ×${m.scale[kind]![pos as ModelPosition] ?? 1}` : ""}`).join(" ")}`).join(" · ");
const coefText = (fit: ShareFit) => fit.features.map((f, k) => `${f} ${fit.coef[k].toFixed(2)}`).join(", ");

/** Projected-count buckets: Σ real ÷ Σ projected in each (1 = calibrated; < 1 = projected too many). */
const BUCKETS = [0, 1, 3, 5, 8, 12] as const;
function bucketText(set: TuneSet, r: number, shares: ArrayLike<number>, eligible: (i: number) => boolean): string {
  const acc = BUCKETS.map(() => ({ pred: 0, real: 0, n: 0 }));
  set.rows.forEach((row, i) => {
    if (!eligible(i)) return;
    const pred = row.o.den[r] * shares[i];
    let b = BUCKETS.length - 1;
    while (b > 0 && pred < BUCKETS[b]) b--;
    acc[b].pred += pred;
    acc[b].real += row.o.num[r];
    acc[b].n++;
  });
  return acc.map((a, b) => `${BUCKETS[b]}${b + 1 < BUCKETS.length ? `–${BUCKETS[b + 1]}` : "+"}: ${a.pred > 0 ? (a.real / a.pred).toFixed(3) : "–"} (${a.n})`).join("  ");
}

/** The defense layer's test-season inputs: every defense's games (the test season's earlier weeks included) and the schedule. */
interface DefenseEval { index: DefIndex; opponentOf: OpponentOf; noDefense: PlayerLayerModel | null }

/** Each link on the test season: RMSE of the fitted estimate, the prior alone, and a flat average of his games; then the splits
 *  and, with the defense layer, each family's teacher-forced error with vs without it. */
function linkTable(obs: Map<string, PlayerGameObs[]>, season: number, model: PlayerLayerModel, defEval?: DefenseEval): string[] {
  const set = tuneSet(obs, new Set([season]));
  const out = [`  ${"link".padEnd(26)}${"fitted".padStart(9)}${"prior".padStart(9)}${"flat".padStart(9)}   (RMSE per player-game, teacher-forced)  weights`];
  RATES.forEach((r, i) => {
    const power = model.shape[r.key] ?? 1;
    const rmse = (p: RateParams, pw: number) => { const e = linkError(set, i, estimates(set, i, p, model.priors), pw); return Math.sqrt(e.sse / Math.max(1, e.n)); };
    const priorOnly = { ...FLAT, k: 1e9 };
    out.push(`  ${r.label.padEnd(26)}${fmt(rmse(model.params[r.key], power)).padStart(9)}${fmt(rmse(priorOnly, 1)).padStart(9)}${fmt(rmse(FLAT, 1)).padStart(9)}   ${paramText(model.params[r.key])}${r.kind === "share" ? `, power ${power}` : ""}`);
  });
  let x = splitInputs(set, model.params, model.priors);
  const x0 = x;
  let tilts: (Float64Array | null)[] | null = null;
  if (model.defense && defEval) {
    tilts = rowTilts(set, model.defense, defEval.index, defEval.opponentOf);
    x = { ...x, ...rowDefense(set, model.defense, tilts, x) };
  }
  for (const key of ["tgt", "carry"] as const) {
    const r = ri(key), eligible = eligibleFor(set, key);
    const core = coreShares(set, key, model, x);
    const coreErr = shareError(set, r, core, eligible);
    out.push(`  ${key} split, core:        RMSE ${fmt(Math.sqrt(coreErr.sse / coreErr.n))} · real ÷ projected by projected count ${bucketText(set, r, core, eligible)}`);
    const fit = model.shareFit?.[key];
    if (fit) {
      const reg = regressionShares(set, key, fit, x);
      const regErr = shareError(set, r, reg, eligible);
      out.push(`  ${key} split, regression:  RMSE ${fmt(Math.sqrt(regErr.sse / regErr.n))} · real ÷ projected by projected count ${bucketText(set, r, reg, eligible)}`);
      const fit0 = defEval?.noDefense?.shareFit?.[key];
      if (fit0 && fit0 !== fit) {
        const e0 = shareError(set, r, regressionShares(set, key, fit0, x0), eligible);
        out.push(`  ${key} split, regression without the defense features: RMSE ${fmt(Math.sqrt(e0.sse / e0.n))} (defense ${(100 * (1 - regErr.sse / e0.sse)).toFixed(2)}% SSE)`);
      }
      out.push(`    ${coefText(fit)}`);
    }
  }
  if (model.defense && tilts) {
    out.push(`  defense, teacher-forced SSE with vs without (held out): ${(Object.keys(DEF_FAMILIES) as DefFamily[]).map((f) => {
      const without = familySse(set, f, null, tilts!, x, model), withDef = familySse(set, f, model.defense!, tilts!, x, model);
      return `${f} ${(100 * (1 - withDef / without)).toFixed(2)}%`;
    }).join(", ")}`);
    out.push(`  defense weights: ${defenseText(model.defense)}`);
  }
  return out;
}

const defenseText = (d: DefenseModel) => DEFENSE_STATS.map((s) => {
  const p = d.stats[s.key];
  return p ? `${s.key} h${p.halfLife}/c${p.carry}/k${p.k}/β${fmt(p.beta, 2)}` : `${s.key} –`;
}).join(" · ");

const volumeOf = (p: TeamProjection | undefined): TeamVolume | null => {
  if (!p) return null;
  const v = p.values;
  if (v.dropbacks == null || v.designed_rushes == null) return null;
  return { dropbacks: v.dropbacks, designed_rushes: v.designed_rushes, pass_yd: v.pass_yd ?? 0, rush_yd: v.rush_yd ?? 0, pass_td: v.pass_td ?? 0, rush_td: v.rush_td ?? 0 };
};

/** The model without the regression (the core split), for --core-too. */
const coreOnly = (m: PlayerLayerModel): PlayerLayerModel => {
  const { shareFit: _drop, defense: _def, ...rest } = m;
  return rest;
};

async function main() {
  const t0 = Date.now();
  const seasons: number[] = [];
  for (let s = HISTORY_FROM; s <= lastTest; s++) seasons.push(s);
  const rows = seasons.flatMap(loadPlayerGames);
  const games = seasons.flatMap(loadGames);
  const charts = seasons.flatMap(loadDepthCharts);
  const teamRows = seasons.flatMap(loadTeamGames);
  const byPff = pffIdIndex(seasons);
  const pff: PffRoleIndex = pffRoleIndex(seasons.flatMap((s) => loadPffRoleRows(s, byPff)));
  const obs = buildObservations({ rows, charts, games, pff });
  const opponentOf = opponentLookup(games);
  COVERAGE = pff.coverage;
  const sleeperOf = new Map<string, string>();
  for (const g of rows) if (g.sleeper_id) sleeperOf.set(g.gsis_id, g.sleeper_id);
  console.log(`${rows.length} player-games, ${obs.size} players ${HISTORY_FROM}–${lastTest}; PFF ${pff.teams.size} team-games, ${pff.players.size} player-games · split ${SHARE_MODE} (${SPLIT_KEYS.join(" + ")}), λ ${LAMBDA}${DEFENSE ? " · defense layer" : ""} · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const context = offlineContext({ games, teamRows, playerRows: rows, groups: TEAM_GROUPS });
  const teamP = prepareTeam(seasons, context, TEAM_GROUPS);
  const teamP0 = TEAM_GROUPS.length ? prepareTeam(seasons) : null;

  const report: string[] = [`Player layer ${firstTest}–${lastTest}: each link on its test season (fit on the seasons before it) · split ${SHARE_MODE} (${SPLIT_KEYS.join(" + ")}), λ ${LAMBDA}${DEFENSE ? " · defense layer" : ""}`];
  for (const fold of rollingFolds(firstTest, lastTest)) {
    console.log(`fold ${fold.test}:`);
    const { model, noDefense } = fitModel(obs, rows, fold.train, opponentOf, console.log);
    const teamModel = buildTeamLayerModel(teamP, fold.train);
    const teamModel0 = teamP0 ? buildTeamLayerModel(teamP0, fold.train) : null;
    // The defenses' games through the test season (its earlier weeks feed its later ones), with this fold's estimates.
    const defIndex = model.defense ? defenseIndex(defenseGamesFor(model, obs, opponentOf, (o) => o.season <= fold.test, pff.coverage)) : null;
    const hook = model.defense && defIndex ? defenseContext(model.defense, defIndex, opponentOf).hook : undefined;
    const inSeason = (g: { season: number }) => g.season === fold.test;
    const file: PlayerLayerSeasonFile = { builtAt: new Date().toISOString(), season: fold.test, trainedOn: fold.train, variants: { alone: {}, vegas: {} } };
    const toProject = playedTeamGames(obs, inSeason);
    const runs: { variant: keyof PlayerLayerSeasonFile["variants"]; vegas: boolean; m: PlayerLayerModel; hook?: typeof hook; noContext?: boolean }[] = [
      { variant: "alone", vegas: false, m: model, hook }, { variant: "vegas", vegas: true, m: model, hook },
      ...(noDefense ? [{ variant: "vegas_nodef" as const, vegas: true, m: noDefense }] : []),
      ...(CORE_TOO && model.shareFit ? [{ variant: "vegas_core" as const, vegas: true, m: coreOnly(noDefense ?? model) }] : []),
      ...(teamModel0 ? [{ variant: "vegas_no8" as const, vegas: true, m: model, hook, noContext: true }] : []),
    ];
    const teamBy = new Map<string, Map<string, TeamProjection>>();
    for (const vegas of [false, true]) {
      teamBy.set(String(vegas), new Map(projectTeamGames(teamModel, games, teamRows, inSeason, vegas, context.byGame).map((p) => [teamGameKey(p.gameId, p.team), p])));
    }
    if (teamModel0) teamBy.set("no8", new Map(projectTeamGames(teamModel0, games, teamRows, inSeason, true).map((p) => [teamGameKey(p.gameId, p.team), p])));
    for (const run of runs) {
      const team = teamBy.get(run.noContext ? "no8" : String(run.vegas))!;
      const lines = projectPlayers(run.m, obs, toProject, (gameId, t) => volumeOf(team.get(teamGameKey(gameId, t))), undefined, run.hook);
      const byWeek = (file.variants[run.variant] ??= {});
      for (const l of lines) {
        const id = sleeperOf.get(l.id);
        if (!id) continue;
        (byWeek[String(l.week)] ??= {})[id] = l.stats;
      }
    }
    writeJson(playerLayerFile(fold.test), file);
    report.push("", `${fold.test} (fit on ${fold.train[0]}–${fold.train[fold.train.length - 1]}) · refill targets ${model.refill.tgt}, carries ${model.refill.carry} · TD mixes ${mixText(model.tdMix)} (${REC_TD_PARTS.join(" / ")}; ${RUSH_TD_PARTS.join(" / ")})`);
    report.push(`  tier weights (core split): ${weightText(model)}`);
    writeJson(path.join(BACKTEST_DIR, `player-layer-model-${fold.test}.json`), model);
    report.push(...linkTable(obs, fold.test, model, defIndex ? { index: defIndex, opponentOf, noDefense } : undefined));
    console.log(`  projected ${toProject.length} team-games · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }

  if (NO_SHIP) {
    const text = report.join("\n");
    console.log("\n" + text);
    fs.writeFileSync(path.join(BACKTEST_DIR, `player-layer-${firstTest}-${lastTest}.md`), "```\n" + text + "\n```\n");
    console.log(`\nSaved the season files (shipped model untouched) · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    return;
  }
  console.log("shipped model (every season):");
  const { model: shipped } = fitModel(obs, rows, seasons, opponentOf, console.log);
  report.push("", `Shipped (fit on ${seasons[0]}–${seasons[seasons.length - 1]}) · refill targets ${shipped.refill.tgt}, carries ${shipped.refill.carry} · TD mixes ${mixText(shipped.tdMix)}`);
  report.push(`  tier weights (core split): ${weightText(shipped)}`);
  RATES.forEach((r) => report.push(`  ${r.label.padEnd(26)}${paramText(shipped.params[r.key])}${r.kind === "share" ? `, power ${shipped.shape[r.key]}` : ""}`));
  for (const key of ["tgt", "carry"] as const) if (shipped.shareFit?.[key]) report.push(`  ${key} split: ${coefText(shipped.shareFit[key]!)}`);
  if (shipped.defense) report.push(`  defense: ${defenseText(shipped.defense)}`);
  report.push(`  league: ${Object.entries(shipped.league).map(([k, v]) => `${k} ${fmt(v)}`).join(", ")}`);

  const text = report.join("\n");
  console.log("\n" + text);
  fs.mkdirSync(path.dirname(MODEL_FILE), { recursive: true });
  fs.writeFileSync(MODEL_FILE, JSON.stringify(shipped, (_k, v) => (typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v), 0) + "\n");
  fs.writeFileSync(path.join(BACKTEST_DIR, `player-layer-${firstTest}-${lastTest}.md`), "```\n" + text + "\n```\n");
  console.log(`\nSaved ${path.relative(process.cwd(), MODEL_FILE)} (${(fs.statSync(MODEL_FILE).size / 1024).toFixed(0)} KB) and the season files · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
