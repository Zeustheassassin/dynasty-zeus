// ============================================================
// Offline: the defense layer's weights (stage 7 of the 2026-11-29
// prediction-model plan), shared by fit-player-layer.ts and
// defense-signal.ts. lib/projections/defenseLayer.ts is the model.
// ============================================================
// Per stat, at the team-game level: each defense's tilt before a game from its
// earlier games, and the offense's real count vs the expected × cal × tilt^β.
// (halfLife, carry, k) by coordinate descent with β's best on a grid inside,
// squared error on the tuning seasons. β here is the team-level fit; the
// player-level β of the rates the assembly renormalizes (yards per target,
// yards per carry, designed-run shares) is refit in fit-player-layer.ts.
// ============================================================

import {
  DEFENSE_STATS, tiltOf, tiltSums, type DefenseGame, type DefenseStatParams,
} from "../../lib/projections/defenseLayer";

export const DEF_HALF_LIVES = [2, 4, 6, 8, 12, 16, 24, 40];
export const DEF_CARRIES = [0, 0.25, 0.5, 0.75, 1];
export const DEF_KS = [0, 1, 2, 4, 8, 16, 32, 64, 128];
export const DEF_BETAS = [-0.5, -0.25, 0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 2];

/** League real ÷ expected and real per game over the given games. */
export function calibration(games: readonly DefenseGame[], stat: number): { cal: number; mean: number } {
  let real = 0, expected = 0;
  for (const g of games) {
    real += g.real[stat];
    expected += g.expected[stat];
  }
  return { cal: expected > 0 ? real / expected : 1, mean: games.length ? real / games.length : 0 };
}

interface Row { real: number; expected: number; sumReal: number; sumExpected: number }

/** Each game's tilt sums under one (halfLife, carry). */
function rowsFor(games: readonly DefenseGame[], index: ReadonlyMap<string, readonly DefenseGame[]>, stat: number, p: { halfLife: number; carry: number }): Row[] {
  return games.map((g) => {
    const s = tiltSums(index.get(g.defense), g.season, g.order, stat, p);
    return { real: g.real[stat], expected: g.expected[stat], sumReal: s.real, sumExpected: s.expected };
  });
}

/** Squared error of real vs cal × expected × tilt^β. */
export function statSse(rows: readonly Row[], p: Pick<DefenseStatParams, "k" | "cal" | "mean" | "beta">): number {
  let sse = 0;
  for (const r of rows) {
    const t = tiltOf(r.sumReal, r.sumExpected, p);
    const e = r.real - p.cal * r.expected * (p.beta === 0 ? 1 : Math.pow(t, p.beta));
    sse += e * e;
  }
  return sse;
}

/** Best β (grid) and its error for fixed rows and k. */
function bestBeta(rows: readonly Row[], base: { k: number; cal: number; mean: number }): { beta: number; sse: number } {
  let best = { beta: 0, sse: statSse(rows, { ...base, beta: 0 }) };
  for (const beta of DEF_BETAS) {
    if (beta === 0) continue;
    const sse = statSse(rows, { ...base, beta });
    if (sse < best.sse - 1e-9) best = { beta, sse };
  }
  return best;
}

/**
 * One stat's weights on the tuning games (the tilts read every earlier game in `index`), by coordinate descent:
 * (halfLife, carry, k) with the best β inside. The league calibration comes from `calGames`.
 */
export function tuneDefenseStat(
  tune: readonly DefenseGame[], index: ReadonlyMap<string, readonly DefenseGame[]>, stat: number, calGames: readonly DefenseGame[]
): DefenseStatParams & { sse: number; baseSse: number } {
  const { cal, mean } = calibration(calGames, stat);
  let hc = { halfLife: 8, carry: 0.5 };
  let rows = rowsFor(tune, index, stat, hc);
  const evalK = (rs: Row[]) => {
    let best = { k: DEF_KS[0], beta: 0, sse: Infinity };
    for (const k of DEF_KS) {
      const b = bestBeta(rs, { k, cal, mean });
      if (b.sse < best.sse - 1e-9) best = { k, beta: b.beta, sse: b.sse };
    }
    return best;
  };
  let best = { ...hc, ...evalK(rows) };
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    for (const axis of ["halfLife", "carry"] as const) {
      for (const v of axis === "halfLife" ? DEF_HALF_LIVES : DEF_CARRIES) {
        if (v === best[axis]) continue;
        const trial = { halfLife: best.halfLife, carry: best.carry, [axis]: v };
        const rs = rowsFor(tune, index, stat, trial);
        const res = evalK(rs);
        if (res.sse < best.sse - 1e-9) {
          best = { ...trial, ...res };
          hc = trial;
          rows = rs;
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  const baseSse = statSse(rows, { k: best.k, cal, mean, beta: 0 });
  return { halfLife: best.halfLife, carry: best.carry, k: best.k, beta: best.beta, cal, mean, sse: best.sse, baseSse };
}

/** Held-out: error with the fitted tilt vs without (β = 0), per stat. */
export function heldOut(
  test: readonly DefenseGame[], index: ReadonlyMap<string, readonly DefenseGame[]>, stats: Record<string, DefenseStatParams>
): Record<string, { sse: number; baseSse: number; n: number }> {
  const out: Record<string, { sse: number; baseSse: number; n: number }> = {};
  DEFENSE_STATS.forEach((s, k) => {
    const p = stats[s.key];
    if (!p) return;
    const rows = rowsFor(test, index, k, p);
    out[s.key] = { sse: statSse(rows, p), baseSse: statSse(rows, { ...p, beta: 0 }), n: rows.length };
  });
  return out;
}
