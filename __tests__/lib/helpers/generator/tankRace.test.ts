// The race for the first pick, as the cards and the Calculator's read say it (tradeGain.ts tankRaceText), as the
// gain counts it (sideGain), and as an offer is labelled by it (tradeBoard.ts purposeOf). The user, 2026-12-04: "when i am tanking the computer truely trys to drop as many
// points as possible but in reality all i need to be is 1 point less than 11th place to get the 1.01 pick".

import { describe, it, expect } from "vitest";
import { purposeOf } from "@/lib/helpers/generator/tradeBoard";
import { sideGain, tankRaceText, timeProfile, SELLER_WEIGHTS, type GainContext, type GainRead } from "@/lib/helpers/generator/tradeGain";
import type { SideRead, TankRace } from "@/lib/helpers/valueEngine/engine";

const race = (over: Partial<TankRace>): TankRace => ({ weeks: 2, cushion: 42, teams: 6, place: 1, over: null, under: 100, now: 0, ...over });

describe("tankRaceText", () => {
  it("says nothing with no race read", () => {
    expect(tankRaceText(null, true)).toBeNull();
    expect(tankRaceText(undefined, false)).toBeNull();
  });

  it("says the order is set once the regular season is over", () => {
    expect(tankRaceText(race({ weeks: 0, cushion: 0, place: 3, over: 120 }), true)).toMatch(/regular season is over/);
  });

  it("tells a team that is safely last that fewer points add nothing, and how much room it has", () => {
    expect(tankRaceText(race({ under: 97.4 }), true))
      .toBe("You already project last in Max PF by 97 points with 2 regular-season weeks to play: fewer points add nothing, and you could add 55 and stay safely there.");
    expect(tankRaceText(race({ under: 97.4, weeks: 1, cushion: 30 }), false))
      .toBe("This team already projects last in Max PF by 97 points with 1 regular-season week to play: fewer points add nothing, and it could add 67 and stay safely there.");
    expect(tankRaceText(race({ under: 97.4, now: 2.1 }), true)).toMatch(/This adds more than the 55 you could add and stay safely there\.$/);
  });

  it("tells a team that is last, but not safely, how far it has to go", () => {
    expect(tankRaceText(race({ under: 12 }), false))
      .toBe("This team projects last in Max PF by only 12 points with 2 regular-season weeks to play: fewer points count until it is 42 under the next team (30 to go), and for nothing past that.");
  });

  it("tells a team with others under it where it stands, and that points count only near another team", () => {
    expect(tankRaceText(race({ place: 3, over: 131, under: 58 }), true))
      .toBe("You project 3rd-lowest of 6 in Max PF with 2 regular-season weeks to play: 131 points over the next team down and 58 under the next one up. This season's points count only within 42 points of a team, either way: past that they can't change the draft order.");
    expect(tankRaceText(race({ place: 6, over: 1259, under: null }), false))
      .toBe("This team projects 6th-lowest of 6 in Max PF with 2 regular-season weeks to play: 1,259 points over the next team down. This season's points count only within 42 points of a team, either way: past that they can't change the draft order.");
  });
});

describe("sideGain for a team this season's points count against", () => {
  const ctx: GainContext = { scale: 1, pointValue: 100, laterOf: () => 0, worthOf: () => 0, spareOf: () => 0 };
  const side = (now: number, r: TankRace | null): SideRead => ({
    rosterId: 1, direction: null, gives: [], gets: [],
    market: { gives: 0, gets: 0 } as SideRead["market"],
    lineup: { years: [now, 0, 0], ros: now, playoffs: null, regular: null }, before: { years: [0, 0, 0], ros: 0, playoffs: null, regular: null },
    now, race: r, weighted: 0, title: null, model: { gives: 0, gets: 0, edge: 0, covered: true }, rosterDelta: 0, flags: [], senseless: null,
  });
  const tank = timeProfile(SELLER_WEIGHTS, true), seller = timeProfile(SELLER_WEIGHTS, false);

  it("counts every point against it when the race can't be read", () => {
    const shed = sideGain(side(-10, null), tank, ctx).seasons[0];
    expect(shed).toBeGreaterThan(0);
    expect(sideGain(side(10, null), tank, ctx).seasons[0]).toBeCloseTo(-shed, 9);
  });

  it("counts only the part that still moves the draft slot when it can", () => {
    const full = sideGain(side(-10, null), tank, ctx).seasons[0];
    // Safely last, or too far over the next team down: ten fewer points a week are worth nothing.
    expect(sideGain(side(-10, race({ under: 200, now: 0 })), tank, ctx).seasons[0]).toBeCloseTo(0, 9);
    expect(sideGain(side(-10, race({ place: 4, over: 600, now: 0 })), tank, ctx).seasons[0]).toBeCloseTo(0, 9);
    // Three of the ten still count.
    expect(sideGain(side(-10, race({ under: 30, now: -3 })), tank, ctx).seasons[0]).toBeCloseTo(0.3 * full, 9);
    // More points than the team has room for: the part past the room counts against it.
    expect(sideGain(side(10, race({ under: 60, now: 4 })), tank, ctx).seasons[0]).toBeCloseTo(-0.4 * full, 9);
  });

  it("leaves a team that isn't tanking alone: the race is not read for it", () => {
    const plain = sideGain(side(-10, null), seller, ctx).seasons[0];
    expect(plain).toBeLessThan(0);
    expect(sideGain(side(-10, race({ under: 200, now: 0 })), seller, ctx).seasons[0]).toBeCloseTo(plain, 9);
  });
});

describe("what an offer is for, for a team this season's points count against", () => {
  const gain = (seasons: [number, number, number], rest: Partial<GainRead> = {}): GainRead => ({
    total: 0, seasons, lineup: 0, later: 0, resale: 0, fit: 0, dropCost: 0, stance: 0, timing: 0, cornerstone: 0, slot: 0, dues: 0, window: 0, ...rest,
  });

  it("is fewer points now only when fewer points are worth something", () => {
    expect(purposeOf(gain([400, -100, -200]), true)).toBe("tank");
    // Safely last, or too far from the next team down: this season reads 0, and the offer is for something else.
    expect(purposeOf(gain([0, -269, 800], { later: -1292, resale: -80 }), true)).toBe("value");
    expect(purposeOf(gain([0, 300, 100]), true)).toBe("next");
    // More points that cost it ground are never the purpose either.
    expect(purposeOf(gain([-50, -300, -400], { later: -100, resale: -200 }), true)).toBe("value");
  });

  it("leaves every other team's label as it was", () => {
    expect(purposeOf(gain([400, 100, 0]), false)).toBe("now");
    expect(purposeOf(gain([0, -10, -20], { resale: -5 }), false)).toBe("now");
  });
});
