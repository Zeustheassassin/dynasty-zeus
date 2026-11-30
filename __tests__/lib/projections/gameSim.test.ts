import { describe, expect, it } from "vitest";
import { computeLeagueFpts, DEFAULT_SCORING } from "../../../lib/helpers/scoring";
import {
  bonusExpectations, dudLine, FACTORS, gamesOf, hashSeed, makeRng, normalCdf, poissonQuantile, quantileSorted, scoreDraws, simulateGame, spikeLine, summarizeRange, weekRanges, weekRowKey,
  type PlayerDraws, type RangesModel, type SimGameInput, type SimStat, type WeekSimRow,
} from "../../../lib/projections/gameSim";
import { RANGES_MODEL } from "../../../lib/projections/rangesModel";
import {
  cholesky, countAttenuation, exitFromCurve, fitKappa, fitQbCarryShape, fitRanges, fitTdPower, fitYardShape, jacobiEigen, jointCorrelation, lgamma, nearestCorrelation,
  type FitGame, type FitTeamGame,
} from "../../../scripts/model/rangesFit";

const QB = { pass_att: 34, pass_cmp: 22.4, pass_inc: 11.6, pass_yd: 245, pass_td: 1.7, pass_int: 0.7, pass_sack: 2.2, pass_fd: 11.8, rush_att: 4, rush_yd: 18, rush_td: 0.15, fum_lost: 0.2, pass_2pt: 0.1 };
const WR1 = { rec_tgt: 9.5, rec: 6.2, rec_yd: 82, rec_td: 0.55, rec_fd: 3.9, rec_2pt: 0.03 };
const WR2 = { rec_tgt: 6.5, rec: 4.1, rec_yd: 52, rec_td: 0.32, rec_fd: 2.5 };
const TE1 = { rec_tgt: 5.5, rec: 3.9, rec_yd: 40, rec_td: 0.3, rec_fd: 2.1 };
const RB1 = { rush_att: 16, rush_yd: 68, rush_td: 0.55, rush_fd: 3.6, rec_tgt: 3.6, rec: 2.8, rec_yd: 20, rec_td: 0.1, fum_lost: 0.08 };
const RB2 = { rush_att: 6, rush_yd: 25, rush_td: 0.15, rec_tgt: 2, rec: 1.5, rec_yd: 11, rec_td: 0.05 };
const WR3 = { rec_tgt: 4.5, rec: 2.8, rec_yd: 35, rec_td: 0.2 };

const offense = (team: string) => ({
  team,
  players: [
    { id: `${team}-qb`, pos: "QB" as const, stats: QB }, { id: `${team}-wr1`, pos: "WR" as const, stats: WR1 }, { id: `${team}-wr2`, pos: "WR" as const, stats: WR2 },
    { id: `${team}-wr3`, pos: "WR" as const, stats: WR3 }, { id: `${team}-te1`, pos: "TE" as const, stats: TE1 }, { id: `${team}-rb1`, pos: "RB" as const, stats: RB1 },
    { id: `${team}-rb2`, pos: "RB" as const, stats: RB2 },
  ],
});
const GAME: SimGameInput = { gameId: "2026_13_AAA_BBB", teams: [offense("AAA"), offense("BBB")] };
const MODEL = RANGES_MODEL;
const of = (draws: PlayerDraws[], id: string) => draws.find((d) => d.id === id)!;
const avg = (xs: ArrayLike<number>) => { let s = 0; for (let i = 0; i < xs.length; i++) s += xs[i]; return s / xs.length; };
function corr(a: ArrayLike<number>, b: ArrayLike<number>) {
  const ma = avg(a), mb = avg(b);
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) { ab += (a[i] - ma) * (b[i] - mb); aa += (a[i] - ma) ** 2; bb += (b[i] - mb) ** 2; }
  return ab / Math.sqrt(aa * bb);
}

describe("the random numbers", () => {
  it("are the same for the same seed and have the right averages", () => {
    const a = makeRng(7), b = makeRng(7);
    expect([a.uniform(), a.normal(), a.gamma(2.5), a.poisson(4), a.binomial(10, 0.3)]).toEqual([b.uniform(), b.normal(), b.gamma(2.5), b.poisson(4), b.binomial(10, 0.3)]);
    const r = makeRng(1);
    const n = 40000;
    const mean = (f: () => number) => { let s = 0; for (let i = 0; i < n; i++) s += f(); return s / n; };
    expect(mean(() => r.gamma(0.4))).toBeCloseTo(0.4, 1);
    expect(mean(() => r.gamma(6))).toBeCloseTo(6, 1);
    expect(mean(() => r.poisson(3.2))).toBeCloseTo(3.2, 1);
    expect(mean(() => r.binomial(12, 0.65))).toBeCloseTo(7.8, 1);
    expect(mean(() => r.binomial(40, 0.2))).toBeCloseTo(8, 1);
    expect(hashSeed("a")).not.toBe(hashSeed("b"));
  });

  it("normalCdf and poissonQuantile", () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 3);
    expect(poissonQuantile(1.5, 0.1)).toBe(0);
    expect(poissonQuantile(1.5, Math.exp(-1.5) + 0.01)).toBe(1);
    expect(poissonQuantile(0, 0.9)).toBe(0);
  });
});

describe("simulateGame", () => {
  const draws = simulateGame(MODEL, GAME, { sims: 4000, seed: 1 });

  it("is deterministic, whatever other games run with it", () => {
    const again = simulateGame(MODEL, GAME, { sims: 4000, seed: 1 });
    expect(Array.from(of(again, "AAA-wr1").draws.rec_yd.slice(0, 20))).toEqual(Array.from(of(draws, "AAA-wr1").draws.rec_yd.slice(0, 20)));
    const other = simulateGame(MODEL, GAME, { sims: 4000, seed: 2 });
    expect(Array.from(of(other, "AAA-wr1").draws.rec_yd.slice(0, 20))).not.toEqual(Array.from(of(draws, "AAA-wr1").draws.rec_yd.slice(0, 20)));
  });

  it("averages each stat at the projected line", () => {
    for (const d of draws) {
      for (const k of Object.keys(d.draws) as SimStat[]) {
        const target = d.mean[k] ?? 0;
        if (target > 0) expect(avg(d.draws[k]) / target).toBeCloseTo(1, 2);
        else expect(avg(d.draws[k])).toBe(0);
      }
    }
  });

  it("scores a draw like computeLeagueFpts scores the line", () => {
    const scoring = { ...DEFAULT_SCORING, rec_fd: 0.5, rush_fd: 0.5, pass_inc: -0.25, pass_sack: -1, fum_lost: -2, pass_cmp: 0.1 };
    for (const d of draws) {
      const fpts = scoreDraws(d, scoring);
      expect(avg(fpts)).toBeCloseTo(computeLeagueFpts(d.mean, scoring, d.pos), 1);
    }
    // No touches, no points.
    const rb2 = of(draws, "AAA-rb2");
    const f = scoreDraws(rb2, DEFAULT_SCORING);
    for (let s = 0; s < 4000; s++) if (rb2.draws.rush_att[s] === 0 && rb2.draws.rec_tgt[s] === 0) expect(f[s]).toBe(0);
  });

  it("moves a QB with his receivers, and both pass games in a shootout", () => {
    const pts = (id: string) => scoreDraws(of(draws, id), DEFAULT_SCORING);
    expect(corr(pts("AAA-qb"), pts("AAA-wr1"))).toBeGreaterThan(0.2);
    expect(corr(pts("AAA-qb"), pts("BBB-qb"))).toBeGreaterThan(0.05);
    expect(corr(pts("AAA-rb1"), pts("AAA-rb2"))).toBeLessThan(0.05);
    // A QB's passing numbers are his receivers'.
    const qb = of(draws, "AAA-qb");
    const catchers = draws.filter((d) => d.team === "AAA" && d.pos !== "QB");
    expect(avg(qb.draws.pass_yd)).toBeCloseTo(245, 0);
    expect(corr(qb.draws.pass_yd, catchers.reduce((sum, d) => sum.map((x, i) => x + d.draws.rec_yd[i]), new Float32Array(4000)))).toBeGreaterThan(0.85);
  });

  it("gives a range around the projection and bonus chances", () => {
    const wr1 = of(draws, "AAA-wr1");
    const range = summarizeRange(scoreDraws(wr1, DEFAULT_SCORING), wr1.played)!;
    expect(range.p20).toBeLessThan(range.p50);
    expect(range.p50).toBeLessThan(range.mean);
    expect(range.mean).toBeLessThan(range.p80);
    expect(range.mean).toBeCloseTo(computeLeagueFpts(WR1, DEFAULT_SCORING, "WR"), 0);
    // Spike and dud are relative to his own projection (about 17.7 here): 1.5× it or more, under half of it.
    expect(range.spikeLine).toBeCloseTo(1.5 * range.mean, 0);
    expect(range.dudLine).toBeCloseTo(0.5 * range.mean, 0);
    expect(range.spike).toBeGreaterThan(0.05);
    expect(range.spike).toBeLessThan(0.3);
    expect(range.dud!).toBeGreaterThan(0.05);
    expect(range.dud!).toBeLessThan(0.35);
    // A small projection: a spike still takes 15 points, and a dud isn't rated.
    const rb2 = of(draws, "AAA-rb2");
    const low = summarizeRange(scoreDraws(rb2, DEFAULT_SCORING), rb2.played)!;
    expect(low.mean).toBeLessThan(8);
    expect(low.spikeLine).toBe(15);
    expect(low.spike).toBeLessThan(0.1);
    expect(low.dudLine).toBeNull();
    expect(low.dud).toBeNull();
    expect([spikeLine(2), spikeLine(10), spikeLine(20)]).toEqual([15, 15, 30]);
    expect([dudLine(2), dudLine(7.9), dudLine(8), dudLine(20)]).toEqual([null, null, 4, 10]);
    const bonus = bonusExpectations(wr1);
    expect(bonus.bonus_rec_yd_100).toBeGreaterThan(0.15);
    expect(bonus.bonus_rec_yd_100).toBeLessThan(0.5);
    expect(bonus.bonus_rec_yd_200 ?? 0).toBeLessThan(0.03);
    // A league that pays the bonus scores it in the draws that reach 100.
    const paid = scoreDraws(wr1, { ...DEFAULT_SCORING, bonus_rec_yd_100: 3 }), plain = scoreDraws(wr1, DEFAULT_SCORING);
    expect(avg(paid) - avg(plain)).toBeCloseTo(3 * bonus.bonus_rec_yd_100, 1);
    expect(quantileSorted([1, 2, 3, 4, 5], 0.5)).toBe(3);
  });

  it("draws who plays: a doubtful WR sits most games and his targets go to the rest; a QB and his backup never both play", () => {
    const team = offense("AAA");
    const players = team.players.map((p) => (p.id === "AAA-wr1" ? { ...p, pPlay: 0.3 } : p.id === "AAA-qb" ? { ...p, pPlay: 0.6 } : p));
    players.push({ id: "AAA-qb2", pos: "QB", stats: { ...QB, pass_yd: 215, pass_td: 1.3 }, pPlay: 0.4 } as (typeof players)[number]);
    const d = simulateGame(MODEL, { gameId: "g", teams: [{ team: "AAA", players }] }, { sims: 4000, seed: 3 });
    const wr1 = of(d, "AAA-wr1"), wr2 = of(d, "AAA-wr2"), qb = of(d, "AAA-qb"), qb2 = of(d, "AAA-qb2");
    expect(avg(wr1.played)).toBeCloseTo(0.3, 1);
    let both = 0, either = 0, withOut = 0, nOut = 0, withIn = 0, nIn = 0;
    for (let s = 0; s < 4000; s++) {
      if (qb.played[s] && qb2.played[s]) both++;
      if (qb.played[s] || qb2.played[s]) either++;
      if (wr1.played[s]) { withIn += wr2.draws.rec_tgt[s]; nIn++; } else { withOut += wr2.draws.rec_tgt[s]; nOut++; }
      if (!wr1.played[s]) expect(wr1.draws.rec_tgt[s]).toBe(0);
    }
    expect(both).toBe(0);
    expect(either).toBe(4000);
    expect(withOut / nOut).toBeGreaterThan((withIn / nIn) * 1.15);
    // His range is over the games he plays.
    const range = summarizeRange(scoreDraws(wr1, DEFAULT_SCORING), wr1.played)!;
    expect(range.mean).toBeGreaterThan(10);
  });

  it("weekRanges groups rows by game in a fixed order", () => {
    const rows: WeekSimRow[] = GAME.teams.flatMap((t) => t.players.map((p) => ({ ...p, gameId: GAME.gameId, team: t.team })));
    const a = weekRanges(MODEL, rows, DEFAULT_SCORING, { sims: 500 });
    const b = weekRanges(MODEL, [...rows].reverse(), DEFAULT_SCORING, { sims: 500 });
    expect(a.size).toBe(14);
    expect(b.get(weekRowKey(GAME.gameId, "AAA-wr1"))).toEqual(a.get(weekRowKey(GAME.gameId, "AAA-wr1")));
    expect(gamesOf(rows)[0].teams.map((t) => t.team)).toEqual(["AAA", "BBB"]);
  });
});

describe("the shipped ranges model", () => {
  it("has a correlation the Cholesky factor reproduces, and sane numbers", () => {
    const m: RangesModel = RANGES_MODEL;
    const n = FACTORS.length;
    expect(m.own.length).toBe(n);
    expect(m.chol.length).toBe(2 * n);
    const joint = jointCorrelation(m.own, m.cross);
    for (let i = 0; i < 2 * n; i++) for (let j = 0; j <= i; j++) {
      let s = 0;
      for (let k = 0; k <= j; k++) s += m.chol[i][k] * m.chol[j][k];
      expect(s).toBeCloseTo(joint[i][j], 2);
    }
    expect(m.kappa.tgt).toBeGreaterThan(10);
    expect(m.sigma.tgt).toBeGreaterThan(0.1);
    for (const pos of ["QB", "RB", "WR", "TE"] as const) expect(m.exit[pos] ?? 0).toBeLessThanOrEqual(0.16);
  });
});

describe("the fit", () => {
  it("matrix helpers", () => {
    const m = [[1, 0.5, 0.2], [0.5, 1, 0.3], [0.2, 0.3, 1]];
    const L = cholesky(m);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) expect(L[i].reduce((s, x, k) => s + x * L[j][k], 0)).toBeCloseTo(m[i][j], 10);
    const { values, vectors } = jacobiEigen(m);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) expect(values.reduce((s, val, k) => s + vectors[i][k] * val * vectors[j][k], 0)).toBeCloseTo(m[i][j], 8);
    // Not a correlation matrix (negative eigenvalue): fixed to one Cholesky accepts.
    const bad = [[1, 0.9, -0.9], [0.9, 1, 0.9], [-0.9, 0.9, 1]];
    expect(() => cholesky(bad)).toThrow();
    const fixed = nearestCorrelation(bad);
    expect(fixed[0][0]).toBeCloseTo(1, 10);
    expect(() => cholesky(fixed)).not.toThrow();
    expect(nearestCorrelation(m)).toEqual(m);
  });

  it("lgamma, countAttenuation and the exit curve", () => {
    expect(lgamma(5)).toBeCloseTo(Math.log(24), 8);
    expect(lgamma(0.5)).toBeCloseTo(Math.log(Math.sqrt(Math.PI)), 8);
    expect(countAttenuation(1.5)).toBeGreaterThan(0.8);
    expect(countAttenuation(1.5)).toBeLessThan(1);
    expect(countAttenuation(0.5)).toBeLessThan(countAttenuation(3));
    expect(exitFromCurve([0, 0.04, 0.08], [0.04, 0.03, 0.02])).toBe(0);
    expect(exitFromCurve([0, 0.04, 0.08], [0.08, 0.06, 0.04])).toBeCloseTo(0.06, 3);
    expect(exitFromCurve([0, 0.04, 0.08], [0.09, 0.08, 0.07])).toBe(0.08);
  });

  it("recovers what a simulated league was built with", () => {
    // Games drawn from the shipped model itself: the fit should land near its split concentration, yard shapes and TD power.
    const truth: RangesModel = { ...RANGES_MODEL, exit: {} };
    // One simulated game = one "real" game of the same matchup.
    const N = 600;
    const input: SimGameInput = { gameId: "truth", teams: [offense("AAA"), offense("BBB")] };
    const d = simulateGame(truth, input, { sims: N, seed: 9 });
    const games: FitGame[] = [];
    for (let g = 0; g < N; g++) {
      const season = 2024 + (g % 2), week = 1 + (g % 17);
      const teams: FitTeamGame[] = input.teams.map((t) => ({
        gameId: `g${g}`, season, week, team: t.team,
        players: t.players.map((p) => {
          const pd = d.find((x) => x.id === p.id)!;
          return { id: p.id, pos: p.pos, proj: p.stats, actual: Object.fromEntries((Object.keys(pd.draws) as SimStat[]).map((k) => [k, pd.draws[k][g]])) };
        }),
      }));
      games.push({ gameId: `g${g}`, season, week, teams });
    }
    const teams = games.flatMap((g) => g.teams);
    expect(fitKappa(teams, "rec_tgt") / truth.kappa.tgt).toBeGreaterThan(0.7);
    expect(fitKappa(teams, "rec_tgt") / truth.kappa.tgt).toBeLessThan(1.4);
    const shape = fitYardShape(teams, { n: "rec", yd: "rec_yd" }, 0);
    expect(shape.WR! / truth.yardShape.rec.WR!).toBeGreaterThan(0.75);
    expect(shape.WR! / truth.yardShape.rec.WR!).toBeLessThan(1.3);
    expect(Math.abs(fitTdPower(teams, { td: "rec_td", yd: "rec_yd", n: "rec" }) - truth.tdPower.rec)).toBeLessThan(0.4);
    expect(fitQbCarryShape(teams)).toBeGreaterThan(3);
    const fit = fitRanges(games, [2024, 2025], "now");
    expect(fit.sigma.tgt / truth.sigma.tgt).toBeGreaterThan(0.8);
    expect(fit.sigma.tgt / truth.sigma.tgt).toBeLessThan(1.25);
    // Targets vs. carries of the same offense: negative in the shipped model, and in the refit.
    expect(Math.sign(fit.own[0][1])).toBe(Math.sign(truth.own[0][1]));
    expect(fit.chol.length).toBe(14);
    expect(fit.trainedOn).toEqual([2024, 2025]);
  });
});
