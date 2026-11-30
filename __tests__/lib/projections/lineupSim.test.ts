import { describe, expect, it } from "vitest";
import { addInto, bestWinLineup, drawsRange, playedRange, remainingDraws, WeekDraws, winChance, type SimLine } from "../../../lib/projections/lineupSim";
import { RANGES_MODEL } from "../../../lib/projections/rangesModel";
import { computeLeagueFpts, DEFAULT_SCORING, projectionScoringKey } from "../../../lib/helpers/scoring";

const QB = { pass_att: 34, pass_cmp: 22.4, pass_inc: 11.6, pass_yd: 245, pass_td: 1.7, pass_int: 0.7, rush_att: 4, rush_yd: 18, rush_td: 0.15 };
const WR1 = { rec_tgt: 9.5, rec: 6.2, rec_yd: 82, rec_td: 0.55 };
const WR2 = { rec_tgt: 6.5, rec: 4.1, rec_yd: 52, rec_td: 0.32 };
const RB1 = { rush_att: 16, rush_yd: 68, rush_td: 0.55, rec_tgt: 3.6, rec: 2.8, rec_yd: 20, rec_td: 0.1 };
const offense = (team: string, gameId: string): SimLine[] => [
  { sleeperId: `${team}-qb`, gsis: `${team}q`, gameId, team, pos: "QB", stats: QB, chance: 1 },
  { sleeperId: `${team}-wr1`, gsis: `${team}w1`, gameId, team, pos: "WR", stats: WR1, chance: 1 },
  { sleeperId: `${team}-wr2`, gsis: `${team}w2`, gameId, team, pos: "WR", stats: WR2, chance: 0.6 },
  { sleeperId: `${team}-rb1`, gsis: `${team}r1`, gameId, team, pos: "RB", stats: RB1, chance: 1 },
  { sleeperId: null, gsis: `${team}x`, gameId, team, pos: "RB", stats: { rush_att: 5, rush_yd: 20 }, chance: 1 },
];
const LINES = [...offense("AAA", "G1"), ...offense("BBB", "G1"), ...offense("CCC", "G2"), ...offense("DDD", "G2")];
const KEY = projectionScoringKey(DEFAULT_SCORING);
const avg = (xs: ArrayLike<number>) => { let s = 0; for (let i = 0; i < xs.length; i++) s += xs[i]; return s / xs.length; };
function corr(a: ArrayLike<number>, b: ArrayLike<number>) {
  const ma = avg(a), mb = avg(b);
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) { ab += (a[i] - ma) * (b[i] - mb); aa += (a[i] - ma) ** 2; bb += (b[i] - mb) ** 2; }
  return ab / Math.sqrt(aa * bb);
}

describe("the week's simulated games (WeekDraws)", () => {
  const draws = new WeekDraws(RANGES_MODEL, LINES, 2000);

  it("scores a player's simulated games with the league's rules, averaging his expected points", () => {
    const wr1 = draws.points("AAA-wr1", DEFAULT_SCORING, KEY)!;
    expect(wr1.pts).toHaveLength(2000);
    expect(avg(wr1.pts)).toBeCloseTo(computeLeagueFpts(WR1, DEFAULT_SCORING, "WR"), 0);
    // A 60% player plays in about 60% of the games and scores 0 in the rest.
    const wr2 = draws.points("AAA-wr2", DEFAULT_SCORING, KEY)!;
    expect(avg(wr2.played)).toBeGreaterThan(0.5);
    expect(avg(wr2.played)).toBeLessThan(0.7);
    expect(draws.points("nobody", DEFAULT_SCORING, KEY)).toBeNull();
    expect(draws.has("AAA-qb")).toBe(true);
    // The same object again (cached per scoring), another scoring scored apart.
    expect(draws.points("AAA-wr1", DEFAULT_SCORING, KEY)).toBe(wr1);
    const half = { ...DEFAULT_SCORING, rec: 0.5 };
    expect(avg(draws.points("AAA-wr1", half, projectionScoringKey(half))!.pts)).toBeLessThan(avg(wr1.pts));
  });

  it("keeps a QB and his WR moving together, and two games apart", () => {
    const qb = draws.points("AAA-qb", DEFAULT_SCORING, KEY)!.pts, wr = draws.points("AAA-wr1", DEFAULT_SCORING, KEY)!.pts;
    expect(corr(qb, wr)).toBeGreaterThan(0.2);
    expect(Math.abs(corr(qb, draws.points("CCC-wr1", DEFAULT_SCORING, KEY)!.pts))).toBeLessThan(0.08);
  });

  it("gives his range given he plays and a total's range", () => {
    const wr2 = draws.points("AAA-wr2", DEFAULT_SCORING, KEY)!;
    const r = playedRange(wr2)!;
    expect(r.p20).toBeLessThan(r.p50);
    expect(r.p50).toBeLessThan(r.p80);
    expect(r.mean).toBeGreaterThan(avg(wr2.pts)); // given he plays: no zeros from sitting
    const total = addInto(new Float32Array(2000), wr2.pts);
    const t = drawsRange(total, 10);
    expect(t.mean).toBeCloseTo(10 + avg(wr2.pts), 0);
  });
});

describe("win chance and points still to come", () => {
  it("counts the share of simulated games a total wins (ties half), with points already scored", () => {
    const a = Float32Array.from([10, 20, 30, 40]), b = Float32Array.from([15, 20, 25, 35]);
    expect(winChance(a, b)).toBeCloseTo((0 + 0.5 + 1 + 1) / 4, 6);
    expect(winChance(a, b, 0, 100)).toBe(0);
    expect(winChance(new Float32Array(0), new Float32Array(0), 5, 3)).toBe(1);
  });

  it("scales his draws to what's expected: a game ahead keeps its shape, one under way narrows by the square root of what's left", () => {
    const set = { pts: Float32Array.from([0, 10, 20, 30]), played: Uint8Array.from([0, 1, 1, 1]) };
    const ahead = remainingDraws(set, 30, 1, 4);
    expect(avg(ahead)).toBeCloseTo(30, 5);
    expect(ahead[0]).toBe(0);
    const live = remainingDraws(set, 8, 0.25, 4);
    expect(avg(live)).toBeCloseTo(8, 5);
    expect(Math.min(...live)).toBeGreaterThanOrEqual(0);
    // Narrower than the full game's spread scaled the same way.
    const spread = (xs: Float32Array) => Math.max(...xs) - Math.min(...xs);
    expect(spread(live) / avg(live)).toBeLessThan(spread(ahead) / avg(ahead));
    expect(Array.from(remainingDraws(null, 5, 0.5, 3))).toEqual([5, 5, 5]);
    expect(Array.from(remainingDraws(set, 0, 1, 4))).toEqual([0, 0, 0, 0]);
    expect(Array.from(remainingDraws(set, 5, 0, 4))).toEqual([0, 0, 0, 0]);
  });
});

describe("the lineup with the best chance to win", () => {
  // Three simulated games. Opponent scores 50 every time. Steady scores 45 every time; boom-or-bust averages 40 but
  // scores 60 in one game in three.
  const opp = Float32Array.from([50, 50, 50]);
  const d: Record<string, Float32Array> = {
    steady: Float32Array.from([45, 45, 45]),
    boom: Float32Array.from([60, 30, 30]),
    te: Float32Array.from([0, 0, 0]),
  };
  const drawsOf = (id: string) => d[id] ?? new Float32Array(3);

  it("takes the riskier player when the safer one can't win", () => {
    const r = bestWinLineup({
      slots: ["FLEX"], start: ["steady"], candidates: [{ id: "steady", position: "WR" }, { id: "boom", position: "RB" }],
      drawsOf, fixed: new Float32Array(3), opp,
    });
    expect(r.startWin).toBe(0);
    expect(r.ids).toEqual(["boom"]);
    expect(r.win).toBeCloseTo(1 / 3, 6);
  });

  it("keeps the lineup when nothing helps, and never puts a player in a slot he can't fill", () => {
    const favored = Float32Array.from([30, 30, 30]);
    const keep = bestWinLineup({
      slots: ["FLEX"], start: ["steady"], candidates: [{ id: "steady", position: "WR" }, { id: "boom", position: "RB" }],
      drawsOf, fixed: new Float32Array(3), opp: favored,
    });
    expect(keep.ids).toEqual(["steady"]);
    expect(keep.win).toBe(1);
    const wrOnly = bestWinLineup({
      slots: ["WR"], start: ["steady"], candidates: [{ id: "steady", position: "WR" }, { id: "boom", position: "RB" }],
      drawsOf, fixed: new Float32Array(3), opp,
    });
    expect(wrOnly.ids).toEqual(["steady"]);
  });
});
