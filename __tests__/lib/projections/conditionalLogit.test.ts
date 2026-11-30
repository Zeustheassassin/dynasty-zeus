import { describe, it, expect } from "vitest";
import { fitConditionalLogit, scoreOf, softmaxShares, type LogitData } from "@/lib/projections/conditionalLogit";

describe("softmaxShares", () => {
  it("splits by e^score, unchanged by a constant on everyone", () => {
    const a = softmaxShares([0, Math.log(3)]);
    expect(a[0]).toBeCloseTo(0.25, 12);
    expect(a[1]).toBeCloseTo(0.75, 12);
    const b = softmaxShares([1000, 1000 + Math.log(3)]); // no overflow
    expect(b[1]).toBeCloseTo(0.75, 12);
    expect(softmaxShares([])).toEqual([]);
  });
});

describe("fitConditionalLogit", () => {
  it("recovers the power on a share estimate and a group's multiplier from counts", () => {
    // Truth: share ∝ estimate^1.5 × (2 if a starter). Expected counts, 100 per team-game.
    const X: number[][] = [], y: number[] = [], groups: number[][] = [];
    const truth = [1.5, Math.log(2)];
    for (let g = 0; g < 40; g++) {
      const est = [0.1 + (g % 5) * 0.05, 0.3, 0.05 + (g % 3) * 0.1, 0.2];
      const starter = [1, 0, g % 2, 0];
      const rows = est.map((e, i) => [Math.log(e), starter[i]]);
      const shares = softmaxShares(rows.map((x) => scoreOf(truth, x)));
      const members: number[] = [];
      rows.forEach((x, i) => { members.push(X.length); X.push(x); y.push(100 * shares[i]); });
      groups.push(members);
    }
    const data: LogitData = { X, y, groups };
    const fit = fitConditionalLogit(data, { lambda: 0 });
    expect(fit.coef[0]).toBeCloseTo(1.5, 6);
    expect(fit.coef[1]).toBeCloseTo(Math.log(2), 6);
    // A ridge pulls toward the prior.
    const ridged = fitConditionalLogit(data, { lambda: 1e6, prior: [1, 0] });
    expect(Math.abs(ridged.coef[0] - 1)).toBeLessThan(Math.abs(fit.coef[0] - 1));
  });

  it("ignores team-games with no counts", () => {
    const fit = fitConditionalLogit({ X: [[1], [0], [1], [0]], y: [3, 1, 0, 0], groups: [[0, 1], [2, 3]] }, { lambda: 0 });
    expect(fit.coef[0]).toBeCloseTo(Math.log(3), 6);
  });
});
