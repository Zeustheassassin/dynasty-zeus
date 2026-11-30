// ============================================================
// Offline: fit the player layer (stage 5 of the 2026-11-29 prediction-model
// plan), project each test season the way it would have been projected,
// and write the shipped model.
// ============================================================
//   npx jiti scripts/model/fit-player-layer.ts [firstTest=2022] [lastTest=2025] [--no-ship]
// (--no-ship: the test seasons only, the shipped model left as it is)
//
// For each test season S (rolling folds, history.ts):
//   1. priors and league constants from 2018…S−1
//   2. each share / rate's weights (halfLife, carry, moved, roleChange, k,
//      and a share's power) by coordinate descent on 2019…S−1, scored
//      teacher-forced: the share's error with the team's real total, the
//      rate's with his real touches (squared error: the model aims at the
//      average, the headline number)
//   3. the snap refill (teammates out: their snaps water-filled over the
//      players at their position who suit up, targets / carries growing
//      with the refilled snaps by a fitted power, refit with the share's
//      power), then the TD mixes per position, both teacher-forced
//   4. the team layer as S would have had it (fit on 2018…S−1,
//      teamLayerFit.ts), alone and + Vegas, then every player who suited up
//      in S projected from his earlier games only
// Writes .model-data/backtest/player-layer-<S>.json (the stat lines, by
// Sleeper id, both variants: backtest.ts grades them against RotoWire) and
// player-layer-<first>-<last>.md (each link's error next to the prior alone
// and a flat average), then lib/projections/models/playerLayer.json: the
// model fit on every season (weights, group averages, league constants;
// no player rows).
// ============================================================

import fs from "node:fs";
import path from "node:path";
import type { PlayerGameRow } from "../../lib/nflverse/ingest";
import {
  buildObservations, gameOrder, leagueConstants, missingFromLastGames, MODEL_POSITIONS, playedTeamGames, priorFor, projectPlayers, ratePriors,
  RATES, REC_TD_PARTS, RATE_INDEX, refillFactors, RUSH_TD_PARTS, shapedShares, shrink, teamGameKey, teamHistoryIndex, windowBefore, windowSums,
  type PlayerGameObs, type PlayerLayerModel, type RateParams, type TdMix, type TeamVolume, type WindowGame,
} from "../../lib/projections/playerLayer";
import { projectTeamGames, type TeamProjection } from "../../lib/projections/teamLayer";
import {
  BACKTEST_DIR, HISTORY_FROM, loadDepthCharts, loadGames, loadPlayerGames, loadTeamGames, playerLayerFile, rollingFolds, writeJson, type PlayerLayerSeasonFile,
} from "./history";
import { buildTeamLayerModel, prepare as prepareTeam } from "./teamLayerFit";

const [firstTest = 2022, lastTest = 2025] = process.argv.slice(2).filter((a) => /^\d{4}$/.test(a)).map(Number);
const NO_SHIP = process.argv.includes("--no-ship");
const MODEL_FILE = path.resolve(__dirname, "../../lib/projections/models/playerLayer.json");
/** The first season tuned on (2018 has no season before it in the files). */
const TUNE_FROM = HISTORY_FROM + 1;

const HALF_LIVES = [1.5, 3, 5, 8, 12, 20, 40];
const CARRIES = [0.1, 0.25, 0.5, 0.75, 1];
const MOVES = [0.25, 0.5, 0.75, 1];
const ROLES = [0.25, 0.5, 0.75, 1];
const KS = [0, 0.5, 1, 2, 4, 8, 16, 32, 64, 128, 256, 1024];
/** A share's estimates are raised to this before renormalizing. */
const POWERS = [0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.6, 1.8];
/** How much targets / carries grow with refilled snaps (0 = plain renormalization). */
const REFILLS = [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5];
/** A position × tier's weight on its target / carry estimates. */
const TIER_WEIGHTS = [0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2, 1.3, 1.4, 1.6, 1.8, 2];
const START: RateParams = { halfLife: 5, carry: 0.5, moved: 0.75, roleChange: 1, k: 4 };
const FLAT: RateParams = { halfLife: 1e9, carry: 1, moved: 1, roleChange: 1, k: 0 };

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
function estimates(set: TuneSet, ri: number, p: RateParams, priors: Priors): (number | null)[] {
  const rate = RATES[ri];
  return set.rows.map((row) => {
    if (!rate.positions.includes(row.o.pos)) return null;
    return shrink(windowSums(row.window, ri, p), priorFor(priors, rate, row.o.pos, row.o.tier), p.k);
  });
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

/** Teacher-forced error of one rate's estimates: shares × the team's real total vs his real count; rates × his real touches. */
function linkError(set: TuneSet, ri: number, est: readonly (number | null)[], power = 1): LinkError {
  const rate = RATES[ri];
  let sse = 0, abs = 0, n = 0;
  const shares = rate.kind === "share" ? normalizedShares(set, est, power) : null;
  set.rows.forEach((row, i) => {
    if (est[i] == null) return;
    const den = row.o.den[ri];
    if (rate.kind !== "share" && den <= 0) return;
    const pred = shares ? den * shares[i] : den * est[i]!;
    const e = pred - row.o.num[ri];
    sse += e * e;
    abs += Math.abs(e);
    n++;
  });
  return { sse, abs, n };
}

/** A rate's weights plus, for a share, the power its estimates are raised to. */
interface Tuned { p: RateParams; power: number }

/** Best k for the other weights, and its error. */
function bestK(set: TuneSet, ri: number, base: RateParams, power: number, priors: Priors): { k: number; sse: number } {
  const rate = RATES[ri];
  const sums = set.rows.map((row) => (rate.positions.includes(row.o.pos) ? windowSums(row.window, ri, base) : null));
  const priorOf = set.rows.map((row) => priorFor(priors, rate, row.o.pos, row.o.tier));
  let best = { k: KS[0], sse: Infinity };
  for (const k of KS) {
    const est = sums.map((s, i) => (s ? shrink(s, priorOf[i], k) : null));
    const { sse } = linkError(set, ri, est, power);
    if (sse < best.sse) best = { k, sse };
  }
  return best;
}

/** Coordinate descent over one rate's weights (and a share's power). */
function tuneRate(set: TuneSet, ri: number, priors: Priors): Tuned {
  const isShare = RATES[ri].kind === "share";
  let t: Tuned = { p: { ...START }, power: 1 };
  let best = bestK(set, ri, t.p, t.power, priors);
  t.p.k = best.k;
  const axes: { key: keyof RateParams | "power"; values: number[] }[] = [
    { key: "halfLife", values: HALF_LIVES }, { key: "carry", values: CARRIES }, { key: "moved", values: MOVES }, { key: "roleChange", values: ROLES },
    ...(isShare ? [{ key: "power" as const, values: POWERS }] : []),
  ];
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    for (const axis of axes) {
      for (const v of axis.values) {
        const current = axis.key === "power" ? t.power : t.p[axis.key];
        if (v === current) continue;
        const trial: Tuned = axis.key === "power" ? { p: t.p, power: v } : { p: { ...t.p, [axis.key]: v }, power: t.power };
        const r = bestK(set, ri, trial.p, trial.power, priors);
        if (r.sse < best.sse - 1e-9) {
          best = r;
          t = { p: { ...trial.p, k: r.k }, power: trial.power };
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

/** Per-position mixes of the part shares (renormalized over each team-game), by coordinate descent over positions. */
function tuneMix(
  set: TuneSet, parts: readonly string[], tdKey: string, tuned: Record<string, Tuned>, priors: Priors, scale: (key: string, row: number) => number
): TdMix["rec"] {
  const td = RATE_INDEX.get(tdKey)!;
  const shares = parts.map((k) => {
    const est = estimates(set, RATE_INDEX.get(k)!, tuned[k].p, priors).map((v, i) => (v == null ? null : v * scale(k, i)));
    return Float64Array.from(normalizedShares(set, est, tuned[k].power));
  });
  const positions = MODEL_POSITIONS.filter((pos) => RATES[td].positions.includes(pos));
  // Each row's position slot (-1 = not eligible), its team's real TDs and his own.
  const slot = Int8Array.from(set.rows.map((row) => positions.indexOf(row.o.pos)));
  const teamTd = Float64Array.from(set.rows.map((row) => row.o.den[td]));
  const ownTd = Float64Array.from(set.rows.map((row) => row.o.num[td]));
  const scratch = new Float64Array(Math.max(...set.groups.map((g) => g.length)));
  const P = parts.length;
  /** Same math as mixedShares (each position's weights, then renormalized over the team-game), without allocating. */
  const sseOf = (w: readonly (readonly number[])[]) => {
    let sse = 0;
    for (const g of set.groups) {
      let total = 0;
      for (let j = 0; j < g.length; j++) {
        const i = g[j];
        const k = slot[i];
        let v = 0;
        if (k >= 0) for (let m = 0; m < P; m++) v += w[k][m] * shares[m][i];
        scratch[j] = v;
        total += v;
      }
      for (let j = 0; j < g.length; j++) {
        const i = g[j];
        if (slot[i] < 0) continue;
        const e = teamTd[i] * (total > 0 ? scratch[j] / total : 0) - ownTd[i];
        sse += e * e;
      }
    }
    return sse;
  };
  const mix: number[][] = positions.map(() => [1, 0, 0, 0].slice(0, P));
  let best = sseOf(mix);
  const grid = simplex(P);
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    positions.forEach((_, k) => {
      for (const w of grid) {
        const trial = mix.map((x, k2) => (k2 === k ? w : x));
        const sse = sseOf(trial);
        if (sse < best - 1e-9) {
          best = sse;
          mix[k] = w;
          changed = true;
        }
      }
    });
    if (!changed) break;
  }
  return Object.fromEntries(positions.map((pos, k) => [pos, mix[k]])) as TdMix["rec"];
}

// ── Teammates out: the snap refill ───────────────────────────

/** Each row's refilled ÷ usual snaps (lib refillFactors), from the tuned snap share of who suits up and who's missing. */
function refillOf(set: TuneSet, snap: Tuned, priors: Priors): Float64Array {
  const ri = RATE_INDEX.get("snap")!;
  const rate = RATES[ri];
  const est = estimates(set, ri, snap.p, priors);
  const out = new Float64Array(set.rows.length).fill(1);
  set.groups.forEach((g, gi) => {
    const vacated: Partial<Record<string, number>> = {};
    for (const m of set.missing[gi]) {
      if (!rate.positions.includes(m.o.pos)) continue;
      vacated[m.o.pos] = (vacated[m.o.pos] ?? 0) + shrink(windowSums(m.window, ri, snap.p), priorFor(priors, rate, m.o.pos, m.o.tier), snap.p.k);
    }
    for (const pos of ["RB", "WR", "TE"] as const) {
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
 * (teacher-forced). The weights only matter relative to each other, so the most common group stays at 1.
 */
function tuneCalibration(set: TuneSet, key: string, tuned: Tuned, priors: Priors, factor: Float64Array): Calibration {
  const ri = RATE_INDEX.get(key)!;
  const est = estimates(set, ri, tuned.p, priors);
  const groupOf = set.rows.map((row) => `${row.o.pos}${row.o.tier}`);
  const counts = new Map<string, number>();
  est.forEach((_, i) => { if (est[i] != null) counts.set(groupOf[i], (counts.get(groupOf[i]) ?? 0) + 1); });
  const groups = [...counts.keys()].sort();
  const anchor = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  let c: Calibration = { refill: 0, power: tuned.power, weights: Object.fromEntries(groups.map((g) => [g, 1])) };
  const sseOf = (x: Calibration) => {
    const grown = est.map((v, i) => (v == null ? null : v * Math.pow(factor[i], x.refill) * (x.weights[groupOf[i]] ?? 1)));
    return linkError(set, ri, grown, x.power).sse;
  };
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

// ── One fit ──────────────────────────────────────────────────

function fitModel(obs: Map<string, PlayerGameObs[]>, rows: readonly PlayerGameRow[], train: number[], log: (s: string) => void): PlayerLayerModel {
  const trainSet = new Set(train);
  const priorObs: PlayerGameObs[] = [];
  for (const list of obs.values()) for (const o of list) if (trainSet.has(o.season)) priorObs.push(o);
  const priors = ratePriors(priorObs);
  const set = tuneSet(obs, new Set(train.filter((s) => s >= TUNE_FROM)));
  const tuned: Record<string, Tuned> = {};
  const t0 = Date.now();
  RATES.forEach((r, ri) => {
    tuned[r.key] = tuneRate(set, ri, priors);
  });
  const t1 = Date.now();
  const factor = refillOf(set, tuned.snap, priors);
  const tgtCal = tuneCalibration(set, "tgt", tuned.tgt, priors, factor);
  const carryCal = tuneCalibration(set, "carry", tuned.carry, priors, factor);
  tuned.tgt.power = tgtCal.power;
  tuned.carry.power = carryCal.power;
  const refill = { tgt: tgtCal.refill, carry: carryCal.refill };
  const tierWeight = { tgt: tgtCal.weights, carry: carryCal.weights };
  // What the assembly does to each part's estimate: the refill (every part), the tier weight (targets, carries).
  const scaleBy = (r: number) => (key: string, i: number) =>
    Math.pow(factor[i], r) * ((tierWeight as Record<string, Record<string, number>>)[key]?.[`${set.rows[i].o.pos}${set.rows[i].o.tier}`] ?? 1);
  const tdMix: TdMix = {
    rec: tuneMix(set, REC_TD_PARTS, "rec_td", tuned, priors, scaleBy(refill.tgt)),
    rush: tuneMix(set, RUSH_TD_PARTS, "rush_td", tuned, priors, scaleBy(refill.carry)),
  };
  const refilled = factor.reduce((n, f) => n + (f > 1.001 ? 1 : 0), 0);
  log(`  tuned ${RATES.length} rates on ${set.rows.length} player-games · ${((t1 - t0) / 1000).toFixed(1)} s; refill (${refilled} player-games refilled) + TD mixes ${((Date.now() - t1) / 1000).toFixed(1)} s`);
  const params: Record<string, RateParams> = {};
  const shape: Record<string, number> = {};
  for (const r of RATES) {
    params[r.key] = tuned[r.key].p;
    if (r.kind === "share") shape[r.key] = tuned[r.key].power;
  }
  return {
    builtAt: new Date().toISOString(), trainedOn: [...train], params, priors, shape, refill, tierWeight, tdMix,
    league: leagueConstants(rows.filter((g) => trainSet.has(g.season))),
  };
}

// ── Report helpers ───────────────────────────────────────────

const fmt = (x: number, d = 3) => (Number.isFinite(x) ? x.toFixed(d) : "–");
const paramText = (p: RateParams) => `half-life ${p.halfLife}, carry ${p.carry}, moved ${p.moved}, role ${p.roleChange}, k ${p.k}`;
const weightText = (m: PlayerLayerModel) => Object.entries(m.tierWeight ?? {})
  .map(([key, w]) => `${key} ${Object.entries(w).map(([g, v]) => `${g} ${v}`).join(" ")}`).join(" · ");
const mixText = (m: TdMix) => (["rec", "rush"] as const)
  .map((kind) => `${kind} ${Object.entries(m[kind]).map(([pos, w]) => `${pos} [${(w ?? []).join(", ")}]`).join(" ")}`).join(" · ");

/** Each link on the test season: RMSE of the fitted estimate, the prior alone, and a flat average of his games. */
function linkTable(obs: Map<string, PlayerGameObs[]>, season: number, model: PlayerLayerModel): string[] {
  const set = tuneSet(obs, new Set([season]));
  const out = [`  ${"link".padEnd(26)}${"fitted".padStart(9)}${"prior".padStart(9)}${"flat".padStart(9)}   (RMSE per player-game, teacher-forced)  weights`];
  RATES.forEach((r, ri) => {
    const power = model.shape[r.key] ?? 1;
    const rmse = (p: RateParams, pw: number) => { const e = linkError(set, ri, estimates(set, ri, p, model.priors), pw); return Math.sqrt(e.sse / Math.max(1, e.n)); };
    const priorOnly = { ...FLAT, k: 1e9 };
    out.push(`  ${r.label.padEnd(26)}${fmt(rmse(model.params[r.key], power)).padStart(9)}${fmt(rmse(priorOnly, 1)).padStart(9)}${fmt(rmse(FLAT, 1)).padStart(9)}   ${paramText(model.params[r.key])}${r.kind === "share" ? `, power ${power}` : ""}`);
  });
  return out;
}

const volumeOf = (p: TeamProjection | undefined): TeamVolume | null => {
  if (!p) return null;
  const v = p.values;
  if (v.dropbacks == null || v.designed_rushes == null) return null;
  return { dropbacks: v.dropbacks, designed_rushes: v.designed_rushes, pass_yd: v.pass_yd ?? 0, rush_yd: v.rush_yd ?? 0, pass_td: v.pass_td ?? 0, rush_td: v.rush_td ?? 0 };
};

async function main() {
  const t0 = Date.now();
  const seasons: number[] = [];
  for (let s = HISTORY_FROM; s <= lastTest; s++) seasons.push(s);
  const rows = seasons.flatMap(loadPlayerGames);
  const games = seasons.flatMap(loadGames);
  const charts = seasons.flatMap(loadDepthCharts);
  const teamRows = seasons.flatMap(loadTeamGames);
  const obs = buildObservations({ rows, charts, games });
  const sleeperOf = new Map<string, string>();
  for (const g of rows) if (g.sleeper_id) sleeperOf.set(g.gsis_id, g.sleeper_id);
  console.log(`${rows.length} player-games, ${obs.size} players ${HISTORY_FROM}–${lastTest} · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const teamP = prepareTeam(seasons);

  const report: string[] = [`Player layer ${firstTest}–${lastTest}: each link on its test season (fit on the seasons before it)`];
  for (const fold of rollingFolds(firstTest, lastTest)) {
    console.log(`fold ${fold.test}:`);
    const model = fitModel(obs, rows, fold.train, console.log);
    const teamModel = buildTeamLayerModel(teamP, fold.train);
    const inSeason = (g: { season: number }) => g.season === fold.test;
    const file: PlayerLayerSeasonFile = { builtAt: new Date().toISOString(), season: fold.test, trainedOn: fold.train, variants: { alone: {}, vegas: {} } };
    const toProject = playedTeamGames(obs, inSeason);
    for (const variant of ["alone", "vegas"] as const) {
      const team = new Map(projectTeamGames(teamModel, games, teamRows, inSeason, variant === "vegas").map((p) => [teamGameKey(p.gameId, p.team), p]));
      const lines = projectPlayers(model, obs, toProject, (gameId, t) => volumeOf(team.get(teamGameKey(gameId, t))));
      const byWeek = file.variants[variant];
      for (const l of lines) {
        const id = sleeperOf.get(l.id);
        if (!id) continue;
        (byWeek[String(l.week)] ??= {})[id] = l.stats;
      }
    }
    writeJson(playerLayerFile(fold.test), file);
    report.push("", `${fold.test} (fit on ${fold.train[0]}–${fold.train[fold.train.length - 1]}) · refill targets ${model.refill.tgt}, carries ${model.refill.carry} · TD mixes ${mixText(model.tdMix)} (${REC_TD_PARTS.join(" / ")}; ${RUSH_TD_PARTS.join(" / ")})`);
    report.push(`  tier weights: ${weightText(model)}`);
    writeJson(path.join(BACKTEST_DIR, `player-layer-model-${fold.test}.json`), model);
    report.push(...linkTable(obs, fold.test, model));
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
  const shipped = fitModel(obs, rows, seasons, console.log);
  report.push("", `Shipped (fit on ${seasons[0]}–${seasons[seasons.length - 1]}) · refill targets ${shipped.refill.tgt}, carries ${shipped.refill.carry} · TD mixes ${mixText(shipped.tdMix)}`);
  report.push(`  tier weights: ${weightText(shipped)}`);
  RATES.forEach((r) => report.push(`  ${r.label.padEnd(26)}${paramText(shipped.params[r.key])}${r.kind === "share" ? `, power ${shipped.shape[r.key]}` : ""}`));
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
