import { describe, it, expect } from "vitest";
import {
  QB_TRAIT_KEYS, QB_TRAIT_VALUES, missingQBTraits, qbTraitAdjustment, readQBTraits, traitValue, type QBTraitGrades,
} from "../../../lib/scouting/qbTraits";

// The user's sheet, 2026-12-09: grades in the order Toughness, Arm Elasticity, Creation Capacity, Pocket
// Management, Arm Strength, Decision Making, Processing (null = blank), and the total the sheet shows.
const SHEET: [string, (number | null)[], number][] = [
  ["Austin Simmons", [6, 6, 5, 3, 6, 5, 5], 0.39],
  ["Drew Mestemaker", [6, 6, 5, 4, 5, 5, 5], 0.34],
  ["Darian Mensah", [6, 5, 4, 5, 3, 5, 6], 0.05],
  ["Arch Manning", [6, 6, 6, 6, 5, 4, 4], 0.4],
  ["Josh Hoover", [5, 5, 3, 5, 2, 4, 5], -0.32],
  ["Brendan Sorsby", [6, 6, 6, 2, 6, 4, 3], 0.25],
  ["Trinidad Chambliss", [6, 5, 6, 4, 4, 5, 5], 0.27],
  ["Rocco Becht", [null, null, null, null, 2, null, null], -0.4],
  ["Dante Moore", [5, 6, 4, 4, 5, 4, 5], 0.22],
  ["LaNorris Sellers", [6, 6, 6, 3, 6, 3, 3], 0.25],
  ["CJ Carr", [6, 6, 4, 4, 4, 5, 6], 0.23],
  ["Jayden Maiava", [6, 5, 4, 4, 4, 3, 5], 0.05],
  ["John Mateer", [6, 6, 6, 2, 5, 3, 1], 0],
  ["Sam Leavitt", [6, 6, 5, 2, 5, 3, 2], -0.01],
  ["Gunner Stockton", [null, null, null, null, 3, null, null], -0.2],
];

const grades = (row: (number | null)[]): QBTraitGrades =>
  Object.fromEntries(QB_TRAIT_KEYS.flatMap((k, i) => (row[i] == null ? [] : [[k, row[i]]])));

describe("QB trait grades", () => {
  it.each(SHEET)("%s totals what the sheet says", (_name, row, total) => {
    expect(qbTraitAdjustment(grades(row)).value).toBeCloseTo(total, 10);
  });

  it("holds Above Avg at 0 on every trait, and each scale climbs", () => {
    for (const k of QB_TRAIT_KEYS) {
      expect(QB_TRAIT_VALUES[k]).toHaveLength(7);
      expect(traitValue(k, 4)).toBe(0);
      for (let g = 2; g <= 7; g++) expect(traitValue(k, g)).toBeGreaterThan(traitValue(k, g - 1));
    }
  });

  it("counts a blank trait as 0 and names it missing", () => {
    const becht = grades(SHEET[7][1]);
    expect(qbTraitAdjustment(becht)).toEqual({ label: "1 of 7 graded", value: -0.4, graded: 1 });
    expect(missingQBTraits(becht)).toEqual(QB_TRAIT_KEYS.filter((k) => k !== "arm_strength"));
    expect(qbTraitAdjustment(null)).toEqual({ label: "none graded yet", value: 0, graded: 0 });
    expect(qbTraitAdjustment(grades(SHEET[0][1])).label).toBe("all 7 graded");
    expect(missingQBTraits(grades(SHEET[0][1]))).toEqual([]);
  });

  it("reads only known traits with a whole grade 1–7", () => {
    expect(readQBTraits({ arm_strength: 6, processing: 0, toughness: 8, decision_making: 2.5, pocket_management: "5", speed: 5 }))
      .toEqual({ arm_strength: 6 });
    expect(readQBTraits([5])).toEqual({});
    expect(readQBTraits("x")).toEqual({});
    expect(traitValue("arm_strength", 9)).toBe(0);
  });
});

describe("the draft-day snapshot", () => {
  it("keeps a QB's trait grades with the score", async () => {
    const { makeLock } = await import("../../../lib/scouting/scoreLock");
    const traits = { label: "all 7 graded", value: 0.39, graded: 7 };
    expect(makeLock({ score: 1, components: [], traits }, new Date("2028-05-02T00:00:00Z")).traits).toEqual(traits);
    expect(makeLock({ score: 1, components: [] }, new Date()).traits).toBeUndefined();
  });
});
