// Tests for the rebuilt Direction (Finder rework stage 20): title shares from strength, the real / chasing line, the
// seven labels, lanes, year weights, slim odds, the tank read's override, the user's own lane and the old-Finder bucket.

import { describe, it, expect } from "vitest";
import {
  applyLaneOverride, CHASING_WEIGHTS, classifyLeague, contendStatus, directionShort, directionText, isSlim, LANE_WEIGHTS,
  legacyBucket, projectedTitleShares, titleBar, YEAR_WEIGHTS, type DirectionTeamInput, type TeamDirection,
} from "@/lib/helpers/direction/teamDirection";

const BETAS: [number, number, number] = [12.69, 6.72, 5.52];

/** A 12-team league. Next season teams 1, 2, 4, 5 are far ahead; the season after only 1 and 4. */
const TITLE = [30, 20, 16, 11, 4, 5, 3, 3, 3, 2, 2, 1];
const PLAYOFF = [99, 97, 95, 90, 80, 70, 10, 30, 20, 8, 4, 2];
const league = (patch: (t: DirectionTeamInput, i: number) => Partial<DirectionTeamInput> = () => ({})): DirectionTeamInput[] =>
  TITLE.map((title, i) => {
    const id = i + 1;
    const base: DirectionTeamInput = {
      rosterId: id,
      players: [100, [1, 2, 4, 5].includes(id) ? 130 : 95, [1, 4].includes(id) ? 130 : 95],
      picks: [0, 0, 0],
      odds: { playoff: PLAYOFF[i], title },
      oldShare: 0.2, fading: [],
      marketValue: 60_000 - id * 1000,
    };
    return { ...base, ...patch(base, i) };
  });
const run = (teams: DirectionTeamInput[], week = 10) => classifyLeague({ season: 2026, week, teams, betas: BETAS });
const team = (m: Map<number, TeamDirection>, id: number) => m.get(id)!;

describe("projectedTitleShares", () => {
  it("adds to 100 and gives a stronger lineup the bigger share", () => {
    const shares = projectedTitleShares([110, 100, 90], 12.69);
    expect(shares.reduce((s, v) => s + v, 0)).toBeCloseTo(100, 6);
    expect(shares[0]).toBeGreaterThan(shares[1]);
    expect(shares[1]).toBeGreaterThan(shares[2]);
  });
  it("a flatter scale spreads the same strengths more evenly", () => {
    expect(projectedTitleShares([110, 100, 90], 5)[0]).toBeLessThan(projectedTitleShares([110, 100, 90], 12.69)[0]);
  });
  it("gives even shares when nobody has a line", () => {
    expect(projectedTitleShares([0, 0, 0, 0], 12)).toEqual([25, 25, 25, 25]);
  });
});

describe("contendStatus", () => {
  it("the bar is 1.2 even shares: 10% of 12 teams", () => {
    expect(titleBar(12)).toBeCloseTo(10, 6);
    expect(titleBar(10)).toBeCloseTo(12, 6);
  });
  it("18% next to a 24% favorite is a real shot; 18% behind 64% is chasing (the user's D2 / D3)", () => {
    expect(contendStatus(18, 24, 12)).toBe("real");
    expect(contendStatus(18, 64, 12)).toBe("chasing");
  });
  it("under the bar is no shot, however close the favorite", () => {
    expect(contendStatus(9, 12, 12)).toBe("none");
  });
});

describe("isSlim", () => {
  it("under 5% in any week, under 15% from week 9, never outside the season", () => {
    expect(isSlim(4, 3)).toBe(true);
    expect(isSlim(12, 8)).toBe(false);
    expect(isSlim(12, 9)).toBe(true);
    expect(isSlim(15, 12)).toBe(false);
    expect(isSlim(2, 0)).toBe(false);
    expect(isSlim(null, 10)).toBe(false);
  });
});

describe("classifyLeague", () => {
  const d = run(league());

  it("labels by how long the window lasts", () => {
    expect(team(d, 1).label).toBe("Dynasty");      // a shot now, next season and the one after
    expect(team(d, 2).label).toBe("Contender");    // now and next season
    expect(team(d, 3).label).toBe("Last Run");     // only now
  });
  it("an old core can't be a Dynasty", () => {
    const old = run(league((t) => (t.rosterId === 1 ? { oldShare: 0.6 } : {})));
    expect(team(old, 1).label).toBe("Contender");
    expect(team(old, 1).oldCore).toBe(true);
  });
  it("over the bar but under half the favorite is chasing: retool, on the chasing weights", () => {
    const t = team(d, 4);
    expect(t.chasing).toBe(true);
    expect(t.lane).toBe("retool");
    expect(t.weights).toEqual(CHASING_WEIGHTS);
    expect(directionText(t)).toBe("Dynasty · chasing");
    expect(t.why.join(" ")).toMatch(/under half/);
  });
  it("no shot now but one next season is Rising: build for next season", () => {
    const t = team(d, 5);
    expect(t.label).toBe("Rising");
    expect(t.lane).toBe("build");
    expect(t.targetYear).toBe(2027);
    expect(t.weights).toEqual(YEAR_WEIGHTS.Rising);
    expect(directionShort(t)).toBe("Build for 2027");
  });
  it("in the mix with no shot now or next season is Fringe: sell, and points now are worth nothing", () => {
    const t = team(d, 6);
    expect(t.label).toBe("Fringe");
    expect(t.lane).toBe("sell");
    expect(t.tank).toBe(true);
    expect(t.targetOpen).toBe(true);
    expect(directionShort(t)).toBe("Sell for 2028+");
  });
  it("out of the mix: Rebuilding with assets, Stuck without", () => {
    expect(team(d, 7).label).toBe("Rebuilding");
    expect(team(d, 7).slim).toBe(true);
    expect(team(d, 12).label).toBe("Stuck");
  });
  it("real contenders push on their label's weights", () => {
    expect(team(d, 1).lane).toBe("push");
    expect(team(d, 1).weights).toEqual(YEAR_WEIGHTS.Dynasty);
    expect(team(d, 3).weights).toEqual(YEAR_WEIGHTS["Last Run"]);
    expect(team(d, 1).tank).toBe(false);
  });
  it("slim playoff odds end this season, whatever the title number says", () => {
    const slim = run(league((t) => (t.rosterId === 3 ? { odds: { playoff: 10, title: 16 } } : {})));
    expect(team(slim, 3).slim).toBe(true);
    expect(["Fringe", "Rebuilding", "Stuck"]).toContain(team(slim, 3).label);
    // The same odds before week 9 aren't slim yet.
    expect(team(run(league((t) => (t.rosterId === 3 ? { odds: { playoff: 10, title: 16 } } : {})), 6), 3).label).toBe("Last Run");
  });
  it("how the owner is likely to trade follows playoff odds, not the lane", () => {
    expect(team(d, 6).likely).toBe("buyer");   // Fringe, 70% for the playoffs: most such owners keep buying
    expect(team(d, 8).likely).toBe("either");
    expect(team(d, 10).likely).toBe("seller");
  });
  it("two tanking tells make a seller of anyone without a real shot", () => {
    const tells = ["RB room emptied", "took 3 more picks than it gave"];
    const t = run(league((x) => (x.rosterId === 5 || x.rosterId === 1 ? { tells } : {})));
    expect(team(t, 5).tanking).toBe(true);
    expect(team(t, 5).lane).toBe("sell");
    expect(team(t, 5).likely).toBe("seller");
    expect(team(t, 5).weights).toEqual(LANE_WEIGHTS.sell);
    expect(team(t, 1).tanking).toBe(false);
    expect(team(t, 1).lane).toBe("push");
  });
  it("picks count in a season's strength", () => {
    const withPicks = run(league((t) => (t.rosterId === 9 ? { picks: [0, 60, 60] } : {})));
    expect(team(withPicks, 9).years[1].rank).toBe(1);
    expect(team(withPicks, 9).label).toBe("Rising");
    expect(team(withPicks, 9).why.join(" ")).toMatch(/points a week expected from picks/);
  });
  it("without the Simulator's odds for every team, this season is read from lineup strength", () => {
    const noSim = run(league((t, i) => ({ odds: i === 0 ? null : t.odds, players: [i === 0 ? 130 : 100, t.players[1], t.players[2]] })));
    const t = team(noSim, 1);
    expect(t.years[0].titleSource).toBe("projected");
    expect(t.playoffOdds).toBeNull();
    expect(t.years[0].rank).toBe(1);
    expect(t.why[0]).toMatch(/No saved simulation/);
  });
  it("says why", () => {
    expect(team(d, 1).why[0]).toMatch(/league's favorite/);
    expect(team(d, 6).why[0]).toMatch(/no real title shot/);
    expect(team(d, 7).why[0]).toMatch(/all but over/);
  });
  it("an empty league is an empty answer", () => {
    expect(classifyLeague({ season: 2026, week: 1, teams: [], betas: BETAS }).size).toBe(0);
  });
});

describe("applyLaneOverride", () => {
  const d = run(league());
  it("the user's lane replaces the app's, with its weights, and remembers the app's read", () => {
    const mine = applyLaneOverride(team(d, 6), "push", "2026-12-31T00:00:00.000Z");
    expect(mine.lane).toBe("push");
    expect(mine.tank).toBe(false);
    expect(mine.weights).toEqual(LANE_WEIGHTS.push);
    expect(mine.targetYear).toBe(2026);
    expect(mine.override).toEqual({ autoLane: "sell", until: "2026-12-31T00:00:00.000Z" });
    expect(mine.label).toBe("Fringe");
    expect(directionShort(mine)).toBe("Push (your call)");
  });
  it("picking the lane the app already chose changes nothing", () => {
    expect(applyLaneOverride(team(d, 6), "sell", null)).toBe(team(d, 6));
  });
  it("a second pick keeps the app's original lane", () => {
    const twice = applyLaneOverride(applyLaneOverride(team(d, 1), "sell", null), "build", null);
    expect(twice.override?.autoLane).toBe("push");
    expect(twice.targetYear).toBe(2027);
  });
});

describe("legacyBucket", () => {
  it("maps each lane to the old bucket the old Finder's gates read", () => {
    expect(legacyBucket({ label: "Dynasty", lane: "push" })).toBe("Elite");
    expect(legacyBucket({ label: "Contender", lane: "push" })).toBe("True Contender");
    expect(legacyBucket({ label: "Last Run", lane: "push" })).toBe("Window Closing");
    expect(legacyBucket({ label: "Contender", lane: "retool" })).toBe("Fading Contender");
    expect(legacyBucket({ label: "Rising", lane: "build" })).toBe("Rebuilder");
    expect(legacyBucket({ label: "Fringe", lane: "sell" })).toBe("Stranded");
    expect(legacyBucket({ label: "Rebuilding", lane: "sell" })).toBe("Rebuilder");
    expect(legacyBucket({ label: "Stuck", lane: "sell" })).toBe("Hopeless");
  });
  it("a hand-picked lane wins over the label", () => {
    expect(legacyBucket({ label: "Fringe", lane: "push" })).toBe("True Contender");
    expect(legacyBucket({ label: "Dynasty", lane: "sell" })).toBe("Stranded");
  });
});
