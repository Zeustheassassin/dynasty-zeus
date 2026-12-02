import { describe, expect, it } from "vitest";
import {
  assetTiming, KNOTS, NO_TIMING, partOfMonth, phaseIndex, pickClassIn, pickGroupOf, pickTiming, pickWindowCalendar,
  playerGroupOf, playerTiming, PRICE_TIMING, stepOf, tierIndex, timingValue, usualPace, yearDay, YEAR_DAYS,
  type PickGroup, type PriceTimingModel,
} from "../../../../lib/helpers/priceTiming/priceTiming";

const DAY = 86_400_000;
const on = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d);
const flat = (): number[] => new Array(24).fill(0);
const groups = (fill: () => number[]): Record<PickGroup, number[]> => ({ r1top: fill(), r1: fill(), r2: fill(), r3: fill() });

/** A model with nothing in it but what a test puts there. */
function model(over: Partial<PriceTimingModel> = {}): PriceTimingModel {
  return {
    fitted: "2026-12-01", note: "test", seasons: [2026], horizon: 60, shrink: 0.5,
    window: { rise: 0.1, fall: 0.08, lookMin: 30, lookMax: 75 }, draftDay: 135,
    picks: { this: groups(flat), next: groups(flat), later: groups(flat) },
    noData: [],
    players: {
      tiers: [500, 1000, 1800, 3000], phases: [0, 59, 120, 181, 243],
      phaseNames: ["January and February", "March and April", "May and June", "July and August", "September and early October"],
      lastStart: 274, youngAge: 23, oldAge: { QB: 31, RB: 27, WR: 28, TE: 29 },
      drift: [0, 0, 0, 0].map(() => ({ mean: 0, se: 0.01, n: 50, kept: false })),
      cells: [],
    },
    ...over,
  };
}

describe("the calendar", () => {
  it("has 24 half-month steps that cover the year", () => {
    expect(KNOTS).toHaveLength(24);
    expect(KNOTS[0]).toBe(0);
    expect(KNOTS[1]).toBe(15);
    let total = 0;
    for (let k = 0; k < 24; k++) total += stepOf(KNOTS[k]).length;
    expect(total).toBe(YEAR_DAYS);
    expect(stepOf(0)).toEqual({ index: 0, length: 15 });
    expect(stepOf(364)).toEqual({ index: 23, length: 16 });
  });

  it("reads the day of the year in UTC, and December 31 of a leap year as the last day", () => {
    expect(yearDay(on(2026, 1, 1))).toEqual({ year: 2026, day: 0 });
    expect(yearDay(on(2026, 12, 1))).toEqual({ year: 2026, day: 334 });
    expect(yearDay(on(2028, 12, 31))).toEqual({ year: 2028, day: 364 });
  });

  it("names a part of a month", () => {
    expect(partOfMonth(on(2026, 3, 4))).toBe("early March");
    expect(partOfMonth(on(2026, 10, 15))).toBe("mid-October");
    expect(partOfMonth(on(2026, 5, 28))).toBe("late May");
  });
});

describe("pickTiming", () => {
  it("a pick's class follows the calendar year", () => {
    expect(pickClassIn(2027, 2026)).toBe("next");
    expect(pickClassIn(2027, 2027)).toBe("this");
    expect(pickClassIn(2029, 2026)).toBe("later");
    expect(pickClassIn(2026, 2027)).toBeNull();
  });

  it("only this year's first-round picks are split into the top third and the rest", () => {
    expect(pickGroupOf({ season: 2026, round: 1, slot: 3, teams: 12 }, "this")).toBe("r1top");
    expect(pickGroupOf({ season: 2026, round: 1, slot: 5, teams: 12 }, "this")).toBe("r1");
    expect(pickGroupOf({ season: 2026, round: 1 }, "this")).toBe("r1");
    expect(pickGroupOf({ season: 2027, round: 1, slot: 1, teams: 12 }, "next")).toBe("r1");
    expect(pickGroupOf({ season: 2027, round: 2 }, "next")).toBe("r2");
    expect(pickGroupOf({ season: 2027, round: 4 }, "next")).toBe("r3");
  });

  it("adds up the next 60 days of the path and counts them at the shrink", () => {
    const m = model();
    // +2% of log growth in each half-month step of next year's first-round picks.
    m.picks.next.r1 = new Array(24).fill(0.02);
    const read = pickTiming({ season: 2027, round: 1 }, on(2026, 3, 1), m);
    // March 1 → April 29: three and a bit steps of 15–16 days.
    const expected = Math.exp(0.02 * (15 / 15 + 16 / 16 + 15 / 15 + 14 / 15)) - 1;
    expect(read.raw).toBeCloseTo(expected, 6);
    expect(read.change).toBeCloseTo(0.5 * expected, 6);
  });

  it("doesn't read a move under the floor unless a window is open", () => {
    const m = model({ minMove: 0.04 });
    m.picks.next.r1 = new Array(24).fill(0.005);
    const small = pickTiming({ season: 2027, round: 1 }, on(2026, 3, 1), m);
    expect(small.raw).toBeGreaterThan(0.015);
    expect(small.change).toBe(0);
    m.picks.next.r1 = new Array(24).fill(0.012);
    const bigger = pickTiming({ season: 2027, round: 1 }, on(2026, 3, 1), m);
    expect(bigger.raw).toBeGreaterThan(0.04);
    expect(bigger.change).toBeCloseTo(0.5 * bigger.raw, 9);
    // A band's drift under the floor isn't read either.
    m.players.drift[1] = { mean: -0.034, se: 0.008, n: 170, kept: true };
    expect(playerTiming({ pos: "RB", age: 25, yearsExp: 3, value: 1400 }, on(2026, 4, 1), m)).toBe(NO_TIMING);
  });

  it("calls a buy window where the price rose 10% inside the look-ahead, and names the season and the day", () => {
    const m = model();
    m.picks.next.r1 = flat();
    // August 16 → October 1: +4% a step for three steps.
    for (const k of [15, 16, 17]) m.picks.next.r1[k] = 0.04;
    const read = pickTiming({ season: 2027, round: 1 }, on(2026, 8, 16), m);
    expect(read.window).toBe("buy");
    expect(read.peak!.change).toBeCloseTo(Math.exp(0.12) - 1, 3);
    expect(read.text).toMatch(/^In 2026, next year's first-round picks rose 13% against the market from here by /);
    // A month earlier the rise is still more than 30 days out but inside 75: the window is already open.
    expect(pickTiming({ season: 2027, round: 1 }, on(2026, 7, 16), m).window).toBe("buy");
    // In October it is over.
    expect(pickTiming({ season: 2027, round: 1 }, on(2026, 10, 5), m).window).toBeNull();
  });

  it("calls a sell window where the price fell 8%", () => {
    const m = model();
    for (const k of [8, 9, 10]) m.picks.next.r1[k] = -0.035;
    const read = pickTiming({ season: 2027, round: 1 }, on(2026, 5, 1), m);
    expect(read.window).toBe("sell");
    expect(read.text).toContain("fell 10%");
    expect(read.change).toBeLessThan(0);
  });

  it("crossing January 1, next year's pick is read on this year's path", () => {
    const m = model();
    m.picks.next.r1 = new Array(24).fill(0);
    m.picks.this.r1 = new Array(24).fill(0);
    m.picks.this.r1[0] = 0.03; // January 1–16 of the pick's own year
    const read = pickTiming({ season: 2027, round: 1 }, on(2026, 12, 1), m);
    expect(read.raw).toBeCloseTo(Math.exp(0.03) - 1, 6);
  });

  it("stops at the draft: a pick about to be used is read up to its draft, and has no read after it", () => {
    const m = model();
    m.picks.this.r2 = new Array(24).fill(0.03);
    const read = pickTiming({ season: 2026, round: 2 }, on(2026, 5, 1), m);
    // May 1 to May 16 is one step.
    expect(read.raw).toBeCloseTo(Math.exp(0.03) - 1, 6);
    expect(pickTiming({ season: 2026, round: 2 }, on(2026, 5, 16), m)).toBe(NO_TIMING);
    expect(pickTiming({ season: 2025, round: 1 }, on(2026, 3, 1), m)).toBe(NO_TIMING);
  });
});

describe("pickTiming over several seasons (stage 27b)", () => {
  type Season = NonNullable<PriceTimingModel["pickSeasons"]>[string];
  const empty = (): Array<number | null> => new Array(24).fill(0);
  const season = (nextR1: (k: number) => number | null, thisR1: (k: number) => number | null = () => 0): Season => {
    const of = (fn: (k: number) => number | null) => ({ r1top: empty().map((_, k) => fn(k)), r1: empty().map((_, k) => fn(k)), r2: empty(), r3: empty() });
    return { this: of(thisR1), next: of(nextR1), later: of(() => 0) };
  };
  /** The average path of next year's firsts from the seasons given, as the fit ships it. */
  const withSeasons = (seasons: Record<string, Season>, over: Partial<PriceTimingModel> = {}): PriceTimingModel => {
    const m = model({ seasons: Object.keys(seasons).map(Number), pickSeasons: seasons, window: { rise: 0.1, fall: 0.08, lookMin: 30, lookMax: 75, agree: 2 / 3, minSeasons: 2 }, ...over });
    for (const cls of ["this", "next"] as const) for (let k = 0; k < 24; k++) {
      const xs = Object.values(seasons).map((y) => y[cls].r1[k]).filter((x): x is number => x != null);
      m.picks[cls].r1[k] = xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
      m.picks[cls].r1top[k] = m.picks[cls].r1[k];
    }
    return m;
  };
  const late = (size: number) => (k: number) => (k >= 15 && k <= 17 ? size : 0);

  it("opens a window when the seasons agree, and says in how many the price went that way", () => {
    const m = withSeasons({ "2024": season(late(0.04)), "2025": season(late(0.05)), "2026": season(late(0.03)) });
    const read = pickTiming({ season: 2027, round: 1 }, on(2026, 8, 16), m);
    expect(read.window).toBe("buy");
    expect(read.seasons).toEqual({ same: 3, of: 3, from: 2024, to: 2026 });
    expect(read.text).toMatch(/^In 3 of 3 seasons \(2024–2026\), next year's first-round picks rose against the market from here, 13% on average by /);
    expect(read.change).toBeCloseTo(m.shrink * read.raw, 9);
  });

  it("opens none when the average is one season's doing", () => {
    // The same average rise (+4% a step), but one season rose 36% a step and two fell.
    const m = withSeasons({ "2024": season(late(-0.12)), "2025": season(late(-0.12)), "2026": season(late(0.36)) });
    const read = pickTiming({ season: 2027, round: 1 }, on(2026, 8, 16), m);
    expect(read.raw).toBeGreaterThan(0.1);
    expect(read.window).toBeNull();
    expect(read.text).toBeNull();
    // The average move still counts at the weight: the weight is what one season's doing has been worth.
    expect(read.change).toBeCloseTo(m.shrink * read.raw, 9);
    // Two of three is enough.
    const two = withSeasons({ "2024": season(late(0.06)), "2025": season(late(0.08)), "2026": season(late(-0.02)) });
    const twoRead = pickTiming({ season: 2027, round: 1 }, on(2026, 8, 16), two);
    expect(twoRead.window).toBe("buy");
    expect(twoRead.seasons).toMatchObject({ same: 2, of: 3 });
  });

  it("needs two seasons that cover the stretch", () => {
    // 2025 has no prices for one of the steps: it drops out, and one season can't open a window.
    const gap = (k: number) => (k === 16 ? null : late(0.05)(k));
    const m = withSeasons({ "2025": season(gap), "2026": season(late(0.05)) });
    expect(pickTiming({ season: 2027, round: 1 }, on(2026, 8, 16), m).window).toBeNull();
    // With one season wanted it opens, and the line names the one season.
    const lone = withSeasons({ "2025": season(gap), "2026": season(late(0.05)) }, { window: { rise: 0.1, fall: 0.08, lookMin: 30, lookMax: 75, agree: 2 / 3, minSeasons: 1 } });
    const read = pickTiming({ season: 2027, round: 1 }, on(2026, 8, 16), lone);
    expect(read.window).toBe("buy");
    expect(read.seasons).toBeUndefined();
    expect(read.text).toMatch(/^In 2026, next year's first-round picks rose \d+% against the market from here by /);
  });

  it("past January 1 a season reads the next season's own steps", () => {
    // Nothing in the fall; January's first two steps of this year's class: +9% a step in the seasons that followed
    // 2024 and 2025 (the average path has all three seasons in it: +6% a step). The window that starts in 2026 has
    // no 2027 on file and drops out of the count.
    const jan = (size: number) => (k: number) => (k <= 1 ? size : 0);
    const m = withSeasons({ "2024": season(() => 0), "2025": season(() => 0, jan(0.09)), "2026": season(() => 0, jan(0.09)) });
    const read = pickTiming({ season: 2027, round: 1 }, on(2026, 12, 1), m);
    expect(read.window).toBe("buy");
    expect(read.seasons).toEqual({ same: 2, of: 2, from: 2024, to: 2025 });
  });
});

describe("playerTiming", () => {
  const cell = { tier: 3, group: "young" as const, phase: 3, mean: -0.107, se: 0.018, n: 16, kept: true };

  it("sorts a player into a price band, a part of the year and a group", () => {
    const m = model();
    expect(tierIndex(499, m)).toBe(-1);
    expect(tierIndex(1000, m)).toBe(1);
    expect(tierIndex(9000, m)).toBe(3);
    expect(phaseIndex(0, m)).toBe(0);
    expect(phaseIndex(200, m)).toBe(3);
    expect(phaseIndex(275, m)).toBe(-1);
    expect(playerGroupOf({ pos: "WR", age: 22, yearsExp: 2 }, 200, m)).toBe("young");
    expect(playerGroupOf({ pos: "RB", age: 27, yearsExp: 5 }, 200, m)).toBe("old");
    expect(playerGroupOf({ pos: "QB", age: 27, yearsExp: 5 }, 200, m)).toBe("prime");
    expect(playerGroupOf({ pos: "WR", age: null, yearsExp: 3 }, 200, m)).toBe("prime");
    // A years_exp of 0 before the rookie drafts is last year's rookie: read by age.
    expect(playerGroupOf({ pos: "WR", age: 22, yearsExp: 0 }, 100, m)).toBe("young");
    expect(playerGroupOf({ pos: "WR", age: 22, yearsExp: 0 }, 140, m)).toBe("rookie");
  });

  it("reads a kept cell at the shrink, with a window and the season named", () => {
    const m = model();
    m.players.cells = [cell];
    const read = playerTiming({ pos: "WR", age: 22, yearsExp: 2, value: 5200 }, on(2026, 7, 20), m);
    expect(read.raw).toBeCloseTo(-0.107, 6);
    expect(read.change).toBeCloseTo(-0.0535, 6);
    expect(read.window).toBe("sell");
    expect(read.text).toBe("In 2026, young players priced 3,000 and up lost 11% against the market over two months from July and August");
  });

  it("a cell with several seasons behind it says in how many it went that way, and counts at the players' own weight", () => {
    const m = model({ seasons: [2020, 2021, 2022, 2023, 2024, 2025, 2026] });
    m.players.shrink = 0.3;
    m.players.cells = [{ ...cell, years: [2020, 2021, 2022, 2023, 2024, 2025], agree: 5 }];
    const read = playerTiming({ pos: "WR", age: 22, yearsExp: 2, value: 5200 }, on(2026, 7, 20), m);
    expect(read.change).toBeCloseTo(0.3 * -0.107, 6);
    expect(read.seasons).toEqual({ same: 5, of: 6, from: 2020, to: 2025 });
    expect(read.text).toBe("In 5 of 6 seasons (2020–2025), young players priced 3,000 and up lost against the market over two months from July and August, 11% on average");
    // A band's drift counts at the players' weight too.
    m.players.cells = [];
    m.players.drift[3] = { mean: -0.05, se: 0.01, n: 80, kept: true };
    expect(playerTiming({ pos: "WR", age: 22, yearsExp: 2, value: 5200 }, on(2026, 7, 20), m).change).toBeCloseTo(0.3 * -0.05, 6);
  });

  it("a cell that didn't pass the bar is not read", () => {
    const m = model();
    m.players.cells = [{ ...cell, kept: false }];
    expect(playerTiming({ pos: "WR", age: 22, yearsExp: 2, value: 5200 }, on(2026, 7, 20), m)).toBe(NO_TIMING);
  });

  it("with no cell, a kept band's drift is the read: a number, never a window or a line", () => {
    const m = model();
    m.players.drift[1] = { mean: -0.034, se: 0.008, n: 170, kept: true };
    const read = playerTiming({ pos: "RB", age: 25, yearsExp: 3, value: 1400 }, on(2026, 4, 1), m);
    expect(read.change).toBeCloseTo(-0.017, 6);
    expect(read.window).toBeNull();
    expect(read.text).toBeNull();
  });

  it("has no read under the first price band, or past the last day a window could be measured from", () => {
    const m = model();
    m.players.cells = [cell];
    m.players.drift[3] = { mean: -0.05, se: 0.01, n: 80, kept: true };
    expect(playerTiming({ pos: "WR", age: 22, value: 300 }, on(2026, 7, 20), m)).toBe(NO_TIMING);
    expect(playerTiming({ pos: "WR", age: 22, value: 5200 }, on(2026, 11, 20), m)).toBe(NO_TIMING);
  });
});

describe("a side's timing as value", () => {
  it("adds up price × expected move over the pieces", () => {
    const m = model();
    m.picks.next.r1 = new Array(24).fill(0.02);
    m.players.cells = [{ tier: 3, group: "young", phase: 1, mean: -0.1, se: 0.01, n: 20, kept: true }];
    const at = on(2026, 3, 1);
    const pick = { kind: "pick" as const, season: 2027, round: 1, market: 3000, slot: null };
    const player = { kind: "player" as const, pos: "WR", age: 22, market: 4000, yearsExp: 2 };
    const pickMove = assetTiming(pick, at, 12, m).change;
    expect(timingValue([pick, player], at, 12, m)).toBeCloseTo(3000 * pickMove + 4000 * -0.05, 6);
    expect(timingValue([], at, 12, m)).toBe(0);
  });
});

describe("the pick-price calendar", () => {
  it("lists each stretch a window is open, soonest first, and marks the ones open today", () => {
    const m = model();
    for (const k of [15, 16, 17]) { m.picks.next.r1[k] = 0.04; m.picks.next.r1top[k] = 0.04; }
    const runs = pickWindowCalendar(on(2026, 8, 20), 120, m);
    const run = runs.find((r) => r.label === "2027 1sts");
    expect(run).toBeDefined();
    expect(run!.window).toBe("buy");
    expect(run!.open).toBe(true);
    expect(run!.to).toBeGreaterThan(run!.from);
    // The top third isn't listed apart where its windows are the same.
    expect(runs.some((r) => r.label.includes("top-third"))).toBe(false);
    // From January the same window sits in the future.
    const early = pickWindowCalendar(on(2026, 1, 10), 365, m).find((r) => r.label === "2027 1sts");
    expect(early!.open).toBe(false);
    expect(early!.from).toBeGreaterThan(on(2026, 6, 1));
  });

  it("is empty when nothing moves", () => {
    expect(pickWindowCalendar(on(2026, 3, 1), 365, model())).toEqual([]);
  });
});

describe("the shipped model", () => {
  const m = PRICE_TIMING;

  it("is whole: 24 steps for every kind of pick, cells that fit the bands and the parts of the year", () => {
    for (const cls of ["this", "next", "later"] as const) for (const g of ["r1top", "r1", "r2", "r3"] as const) {
      expect(m.picks[cls][g]).toHaveLength(24);
      for (const s of m.picks[cls][g]) expect(Math.abs(s)).toBeLessThan(0.2);
    }
    expect(m.players.drift).toHaveLength(m.players.tiers.length);
    expect(m.players.phaseNames).toHaveLength(m.players.phases.length);
    for (const c of m.players.cells) {
      expect(c.tier).toBeLessThan(m.players.tiers.length);
      expect(c.phase).toBeLessThan(m.players.phases.length);
      if (c.kept) { expect(c.n).toBeGreaterThanOrEqual(12); expect(Math.abs(c.mean)).toBeGreaterThanOrEqual(2.5 * c.se); }
      if (c.kept && c.years) { expect(c.years.length).toBeGreaterThanOrEqual(4); expect(c.agree).toBeGreaterThanOrEqual(c.years.length - 1); }
    }
    expect(m.shrink).toBeGreaterThanOrEqual(0);
    expect(m.shrink).toBeLessThanOrEqual(1);
    expect(m.players.shrink ?? m.shrink).toBeGreaterThanOrEqual(0);
    expect(m.players.shrink ?? m.shrink).toBeLessThanOrEqual(1);
  });

  it("the average path is the seasons' own paths averaged, step by step", () => {
    if (!m.pickSeasons) return;
    const years = Object.keys(m.pickSeasons);
    expect(years.length).toBeGreaterThan(1);
    for (const y of years) expect(m.seasons).toContain(Number(y));
    for (const cls of ["this", "next", "later"] as const) for (const g of ["r1top", "r1", "r2", "r3"] as const) for (let k = 0; k < 24; k++) {
      const xs = years.map((y) => m.pickSeasons![y][cls][g][k]).filter((x): x is number => x != null);
      const avg = xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
      expect(m.picks[cls][g][k]).toBeCloseTo(avg, 3);
    }
  });

  it("every window it opens went that way in two of every three seasons on file", () => {
    if (!m.pickSeasons) return;
    for (let d = 0; d < 365; d += 5) for (const [season, round] of [[2027, 1], [2027, 2], [2028, 1], [2028, 3], [2029, 2]] as const) {
      const read = pickTiming({ season, round, slot: 2, teams: 12 }, on(2027, 1, 1) + d * DAY, m);
      if (!read.window) continue;
      expect(read.seasons).toBeDefined();
      expect(read.seasons!.of).toBeGreaterThanOrEqual(m.window.minSeasons ?? 1);
      expect(read.seasons!.same / read.seasons!.of).toBeGreaterThanOrEqual((m.window.agree ?? 0) - 1e-9);
      expect(read.text).toMatch(/^In \d of \d seasons \(20\d\d–20\d\d\), /);
    }
  });

  it("this year's class has no path past its draft, and the steps with no prices read as no change", () => {
    const { index } = stepOf(m.draftDay);
    for (const g of ["r1top", "r1", "r2", "r3"] as const) for (let k = index; k < 24; k++) expect(m.picks.this[g][k]).toBe(0);
    for (const k of m.noData) for (const cls of ["next", "later"] as const) expect(m.picks[cls].r1[k]).toBe(0);
  });

  it("reads the 2026 season the way it went: future picks were a buy in late August, next year's firsts a sell at the rookie draft", () => {
    if (!m.seasons.includes(2026) || m.seasons.length > 1) return;
    expect(pickTiming({ season: 2027, round: 1 }, on(2026, 8, 20), m).window).toBe("buy");
    expect(pickTiming({ season: 2028, round: 1 }, on(2026, 8, 20), m).window).toBe("buy");
    expect(pickTiming({ season: 2027, round: 1 }, on(2026, 5, 1), m).window).toBe("sell");
    // Every read is counted at the shrink.
    const read = pickTiming({ season: 2027, round: 1 }, on(2026, 8, 20), m);
    expect(read.change).toBeCloseTo(m.shrink * read.raw, 9);
    expect(read.change).toBeGreaterThan(0.03);
  });

  it("gives the same read a day apart, give or take (no cliff between steps)", () => {
    for (let d = 0; d < 300; d += 7) {
      const a = pickTiming({ season: 2027, round: 1 }, on(2026, 1, 1) + d * DAY, m).raw;
      const b = pickTiming({ season: 2027, round: 1 }, on(2026, 1, 1) + (d + 1) * DAY, m).raw;
      expect(Math.abs(a - b)).toBeLessThan(0.02);
    }
  });
});

describe("a window has to beat the pick's own pace (stage 28)", () => {
  // Next year's 3rds rising about 60% a year, the same every half-month: no time is better than another to buy.
  const steady = Math.log(1.6) / 24;

  it("gives no window to a kind of pick that rises all year, and still counts the move", () => {
    const m = model();
    m.picks.next.r3 = new Array(24).fill(steady);
    expect(usualPace("next", "r3", m)).toBeCloseTo((24 * steady) / YEAR_DAYS, 9);
    for (const [mo, d] of [[1, 10], [3, 1], [8, 1], [11, 20]] as const) {
      const read = pickTiming({ season: 2027, round: 3 }, on(2026, mo, d), m);
      expect(read.window).toBeNull();
      expect(read.raw).toBeGreaterThan(0.04);
      expect(read.change).toBeCloseTo(m.shrink * read.raw, 9);
    }
    expect(pickWindowCalendar(on(2026, 1, 1), YEAR_DAYS, m).filter((r) => r.label.includes("3rds"))).toEqual([]);
  });

  it("keeps a seasonal rise on top of the pace, and says what a usual stretch brings", () => {
    const m = model();
    m.picks.next.r1 = new Array(24).fill(steady / 4).map((x, k) => (k >= 15 && k <= 17 ? x + 0.05 : x));
    m.picks.next.r1top = m.picks.next.r1.slice();
    const read = pickTiming({ season: 2027, round: 1 }, on(2026, 8, 1), m);
    expect(read.window).toBe("buy");
    expect(read.text).toMatch(/in a usual stretch that long\)$/);
    expect(pickTiming({ season: 2027, round: 1 }, on(2026, 1, 15), m).window).toBeNull();
  });
});
