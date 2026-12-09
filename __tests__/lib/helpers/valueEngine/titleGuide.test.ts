// Tests for the title-odds guide (2026-12-08): playoff odds moved by the regular-season weeks left, the bracket chance
// by the fantasy-playoff weeks, the league adding up again.

import { describe, it, expect } from "vitest";
import { kappaAt, playoffOddsAfter, seedingAt, titleOddsAfter, TITLE_GUIDE_MODEL, type TitleGuideModel, type TitleGuideTeam } from "@/lib/helpers/valueEngine/titleGuide";

const MODEL: TitleGuideModel = { builtAt: "test", kappa: { one: 6, power: 0.5 }, bracket: { a: 5, b: 2, floor: 0.02 } };
/** Six teams: two in with a bye's worth of odds, two in, one on the line, one out. */
const LEAGUE: TitleGuideTeam[] = [
  { id: 1, title: 40, playoff: 100, regular: 0, bracket: 0 },
  { id: 2, title: 25, playoff: 100, regular: 0, bracket: 0 },
  { id: 3, title: 15, playoff: 100, regular: 0, bracket: 0 },
  { id: 4, title: 12, playoff: 90, regular: 0, bracket: 0 },
  { id: 5, title: 8, playoff: 50, regular: 0, bracket: 0 },
  { id: 6, title: 0, playoff: 0, regular: 0, bracket: 0 },
];
const moved = (id: number, regular: number, bracket = regular): TitleGuideTeam[] => LEAGUE.map((t) => (t.id === id ? { ...t, regular, bracket } : t));
const total = (odds: Map<number, number>) => [...odds.values()].reduce((s, v) => s + v, 0);

describe("playoffOddsAfter", () => {
  it("moves a team on the line and leaves a team that is in or out where it is", () => {
    expect(playoffOddsAfter(50, 0.5)).toBeGreaterThan(55);
    expect(playoffOddsAfter(50, -0.5)).toBeLessThan(45);
    expect(playoffOddsAfter(100, 2)).toBe(100);
    expect(playoffOddsAfter(0, 2)).toBe(0);
    expect(playoffOddsAfter(30, 0)).toBe(30);
  });
});

describe("kappaAt", () => {
  it("grows with the regular-season weeks left and is nothing once they are played", () => {
    expect(kappaAt(0, MODEL)).toBe(0);
    expect(kappaAt(1, MODEL)).toBeCloseTo(6, 9);
    expect(kappaAt(9, MODEL)).toBeCloseTo(18, 9);
    expect(kappaAt(14, MODEL)).toBeGreaterThan(kappaAt(4, MODEL));
  });
});

describe("titleOddsAfter", () => {
  it("changes nothing when no lineup changes, whatever the league adds up to", () => {
    const after = titleOddsAfter(LEAGUE, 5, MODEL);
    for (const t of LEAGUE) expect(after.get(t.id)).toBeCloseTo(t.title, 9);
    const short = LEAGUE.map((t) => ({ ...t, title: t.title * 0.97 }));
    expect(total(titleOddsAfter(short, 5, MODEL))).toBeCloseTo(97, 9);
  });

  it("keeps the league adding up, and takes what one team gains from the others in proportion", () => {
    const after = titleOddsAfter(moved(3, 0.05), 5, MODEL);
    expect(total(after)).toBeCloseTo(100, 9);
    expect(after.get(3)!).toBeGreaterThan(15);
    expect(after.get(1)!).toBeLessThan(40);
    expect(after.get(1)! / after.get(2)!).toBeCloseTo(40 / 25, 9);
  });

  it("without seeding, a team already in gains nothing from the regular-season weeks, only from the playoff weeks", () => {
    expect(titleOddsAfter(moved(2, 0.08, 0), 5, MODEL).get(2)).toBeCloseTo(25, 9);
    expect(titleOddsAfter(moved(2, 0, 0.08), 5, MODEL).get(2)!).toBeGreaterThan(25);
  });

  it("with seeding fitted, a team already in gains from the regular-season weeks too, and nothing once they are played", () => {
    const seeded: TitleGuideModel = { ...MODEL, seed: 1 };
    const none = titleOddsAfter(moved(1, 0.05, 0), 9, MODEL).get(1)!;
    const some = titleOddsAfter(moved(1, 0.05, 0), 9, seeded).get(1)!;
    expect(none).toBeCloseTo(40, 9);
    expect(some).toBeGreaterThan(40);
    expect(titleOddsAfter(moved(1, 0.05, 0), 4, seeded).get(1)!).toBeLessThan(some);
    expect(titleOddsAfter(moved(1, 0.05, 0), 0, seeded).get(1)!).toBeCloseTo(40, 9);
  });

  it("seeding is nothing in the last regular-season week: the seeds are all but set (the refit, 2026-12-09)", () => {
    const seeded: TitleGuideModel = { ...MODEL, seed: 1 };
    expect(seedingAt(1, seeded)).toBe(0);
    expect(seedingAt(0, seeded)).toBe(0);
    expect(seedingAt(2, seeded)).toBeCloseTo(1, 9);
    expect(seedingAt(10, seeded)).toBeCloseTo(3, 9);
    expect(seedingAt(10, MODEL)).toBe(0);
    // A team already in, one week left: this week's game moves nothing, the playoff weeks still do.
    expect(titleOddsAfter(moved(1, 0.05, 0), 1, seeded).get(1)!).toBeCloseTo(40, 9);
    expect(titleOddsAfter(moved(1, 0, 0.05), 1, seeded).get(1)!).toBeGreaterThan(40);
    expect(titleOddsAfter(moved(1, 0.05, 0), 2, seeded).get(1)!).toBeGreaterThan(40);
  });
  it("a team on the line gains more the more regular-season weeks are left", () => {
    const late = titleOddsAfter(moved(5, 0.05), 1, MODEL).get(5)!;
    const early = titleOddsAfter(moved(5, 0.05), 10, MODEL).get(5)!;
    const over = titleOddsAfter(moved(5, 0.05), 0, MODEL).get(5)!;
    expect(early).toBeGreaterThan(late);
    expect(late).toBeGreaterThan(over);
    expect(over).toBeGreaterThan(8);
  });

  it("the favorite moves less, as a share of its odds, than a team with more to win", () => {
    const favorite = titleOddsAfter(moved(1, 0, 0.05), 0, MODEL).get(1)! / 40;
    const longShot = titleOddsAfter(moved(3, 0, 0.05), 0, MODEL).get(3)! / 15;
    expect(longShot).toBeGreaterThan(favorite);
    expect(favorite).toBeGreaterThan(1);
  });

  it("a team with no title odds stays at none, and losing points costs odds", () => {
    expect(titleOddsAfter(moved(6, 0.2), 5, MODEL).get(6)).toBe(0);
    expect(titleOddsAfter(moved(1, -0.05), 5, MODEL).get(1)!).toBeLessThan(40);
  });

  it("reads playoff odds under the title odds (a rounded reading) as the title odds", () => {
    const odd = LEAGUE.map((t) => (t.id === 5 ? { ...t, playoff: 6, bracket: 0.05, regular: 0.05 } : t));
    const after = titleOddsAfter(odd, 3, MODEL).get(5)!;
    expect(Number.isFinite(after)).toBe(true);
    expect(after).toBeGreaterThan(8);
  });

  it("the bracket chance is never read under the floor", () => {
    const tiny = LEAGUE.map((t) => (t.id === 4 ? { ...t, title: 0.1, bracket: 0.05 } : t));
    const beta = MODEL.bracket.a + MODEL.bracket.b * Math.log(1 / MODEL.bracket.floor);
    const raw = 0.1 * Math.exp(beta * 0.05);
    const after = titleOddsAfter(tiny, 0, MODEL).get(4)!;
    // Made to add up again: a little under the raw move.
    expect(after).toBeLessThanOrEqual(raw);
    expect(after).toBeGreaterThan(0.1);
  });
});

describe("the shipped numbers", () => {
  it("are a real curve: playoff odds move more with more weeks left, and the bracket beta leans on the bracket chance", () => {
    const m = TITLE_GUIDE_MODEL;
    expect(m.kappa.one).toBeGreaterThan(0);
    expect(m.kappa.power).toBeGreaterThan(0);
    expect(m.bracket.a).toBeGreaterThan(0);
    expect(m.bracket.b).toBeGreaterThanOrEqual(0);
    expect(m.bracket.floor).toBeGreaterThan(0);
    // A locked-in favorite with a bye gains less from 5% more lineup than the old one curve gave (beta 12.69).
    const after = titleOddsAfter(moved(1, 0.05), 1, m).get(1)!;
    const oldRaw = 40 * Math.exp(12.69 * 0.05);
    const old = (100 * oldRaw) / (100 - 40 + oldRaw);
    expect(after).toBeGreaterThan(40);
    expect(after).toBeLessThan(old);
  });
});
