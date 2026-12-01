// ============================================================
// What a package of players and picks is worth on the market (stage 21 of the
// 2026-11-30 Trade Finder rework plan). Pure.
// ============================================================
// Stage 19 measured it: in completed trades the side giving more pieces pays
// more in summed value (1 for 2: the pair sums to 1.30× the single piece), and
// plain summed value does not predict a yes. A package is worth
// (Σ vᵏ)^(1/k): the best piece counts in full and each smaller one for less.
// k is the value at which completed trades come out even (valueEngine.json
// `packageK`, scripts/model/fit-value-engine.ts). k = 1 is the plain sum.
//
// There are no walls here. The old Finder's balance gate (600 / 85%) and its
// 8% fair cap could build only a quarter of the trades that really happen;
// the engine reports how far apart the two sides are and leaves the decision
// to the acceptance fit (stage 23) and the generator (stage 24).
// ============================================================

/** (Σ vᵏ)^(1/k). Values at or under 0 count as nothing. */
export function packageValue(values: readonly number[], k: number): number {
  let total = 0, best = 0, sum = 0, count = 0;
  for (const v of values) {
    if (!(v > 0)) continue;
    total += Math.pow(v, k);
    sum += v;
    count++;
    if (v > best) best = v;
  }
  if (count === 0) return 0;
  if (count === 1) return best;
  // Never under the best piece, never over the plain sum.
  return Math.min(sum, Math.max(best, Math.pow(total, 1 / k)));
}

export interface MarketRead {
  /** The package each side hands over, best-piece weighted. */
  gives: number;
  gets: number;
  /** The same, added up plainly. */
  sumGives: number;
  sumGets: number;
  /** (gets − gives) ÷ the bigger of the two: + = this side comes out ahead on the market. */
  edge: number;
  /** A single piece of this market value, added to the side that is behind, would make the packages even (0 when they
   *  are within a rounding of each other). */
  evenUp: number;
  /** Which side is behind: it would need the piece above. */
  behind: "gives" | "gets" | null;
}

/** What one more piece has to be worth for a package to reach `target`. */
export function pieceToReach(values: readonly number[], target: number, k: number): number {
  let total = 0;
  for (const v of values) if (v > 0) total += Math.pow(v, k);
  const need = Math.pow(Math.max(0, target), k) - total;
  return need > 0 ? Math.pow(need, 1 / k) : 0;
}

/** The trade from one side: what it gives and what it gets, at market value. */
export function marketRead(givesValues: readonly number[], getsValues: readonly number[], k: number): MarketRead {
  const gives = packageValue(givesValues, k), gets = packageValue(getsValues, k);
  const sumGives = givesValues.reduce((s, v) => s + Math.max(0, v), 0), sumGets = getsValues.reduce((s, v) => s + Math.max(0, v), 0);
  const big = Math.max(gives, gets);
  const edge = big > 0 ? (gets - gives) / big : 0;
  const behind: MarketRead["behind"] = Math.abs(gets - gives) < 1 ? null : gets < gives ? "gets" : "gives";
  const evenUp = behind === "gets" ? pieceToReach(getsValues, gives, k) : behind === "gives" ? pieceToReach(givesValues, gets, k) : 0;
  return { gives, gets, sumGives, sumGets, edge, evenUp: Math.round(evenUp), behind };
}
