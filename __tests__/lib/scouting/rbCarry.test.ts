import { describe, expect, it } from "vitest";
import {
  RB_RUN_SPLITS, RB_SPLIT_MIN_CARRIES, SHORT_YARDAGE_TO_GO, SUCCESS_YARDS, rbRunSplitTotals, shortYardageSituation, shortYardageTag, yardsPerCarry,
} from "@/lib/scouting/rbCarry";

describe("the Short yardage tag (the user, 2026-12-30)", () => {
  it("keeps the two bars he gave: 4 yards is a success, 3 or fewer to go is short yardage", () => {
    expect(SUCCESS_YARDS).toBe(4);
    expect(SHORT_YARDAGE_TO_GO).toBe(3);
  });

  it("stays on a failed run and on a conversion under 4 yards", () => {
    expect(shortYardageTag(2, -2)).toBe(true);
    expect(shortYardageTag(2, 0)).toBe(true);
    expect(shortYardageTag(2, 3)).toBe(true); // his example: a 3-yard gain on 3rd & 2
    expect(shortYardageTag(3, 1)).toBe(true);
  });

  it("comes off a run that beat his normal bar: it counts as a normal successful run", () => {
    expect(shortYardageTag(2, 5)).toBe(false); // his example: a 5-yard gain on 3rd & 2
    expect(shortYardageTag(2, 4)).toBe(false);
    expect(shortYardageTag(1, 30)).toBe(false);
  });

  it("is never on with more than 3 to go", () => {
    expect(shortYardageTag(4, 2)).toBe(false);
    expect(shortYardageTag(10, 0)).toBe(false);
  });
});

describe("the short-yardage situation", () => {
  it("is read off the saved yards to go, whatever the run gained", () => {
    expect(shortYardageSituation({ short_yardage: false, distance: 2, yards: 30 })).toBe(true);
    expect(shortYardageSituation({ short_yardage: false, distance: 3 })).toBe(true);
    expect(shortYardageSituation({ short_yardage: false, distance: 4 })).toBe(false);
    expect(shortYardageSituation({ short_yardage: null, distance: 1 })).toBe(true);
  });

  it("is the tag's own answer on a carry with no line", () => {
    expect(shortYardageSituation({ short_yardage: true })).toBe(true);
    expect(shortYardageSituation({ short_yardage: false })).toBe(false);
    expect(shortYardageSituation({ short_yardage: true, distance: null })).toBe(true);
  });

  it("a tagged carry is always one, even where the line disagrees (he set the tag himself)", () => {
    expect(shortYardageSituation({ short_yardage: true, distance: 7 })).toBe(true);
  });

  it("is not known on a carry charted before the tags with no line", () => {
    expect(shortYardageSituation({})).toBeNull();
    expect(shortYardageSituation({ short_yardage: null, distance: null })).toBeNull();
  });
});

describe("the run splits (the user, 2026-12-30)", () => {
  const run = (run_type: string, success: boolean, yards: number | null = null) => ({ run_type, success, yards });

  it("are zone, man / gap, inside and outside, ranked from 15 carries, with no loaded-box split", () => {
    expect(RB_RUN_SPLITS.map((s) => s.key)).toEqual(["zone", "gap", "in", "out"]);
    expect(RB_SPLIT_MIN_CARRIES).toBe(15);
  });

  it("put a carry in one scheme and one direction, and leave blocks and routes out", () => {
    const totals = rbRunSplitTotals([
      run("inside_zone", true, 6), run("inside_zone", false, 1), run("outside_zone", true, 30),
      run("inside_man_gap", true, 4), run("outside_man_gap", false, -3),
      run("pass_block", true), run("route", true, 12), { run_type: null, success: true, yards: 9 },
    ]);
    const by = Object.fromEntries(totals.map((t) => [t.key, t]));
    expect(by.zone).toMatchObject({ carries: 3, won: 2, yardCarries: 3, yards: 37 });
    expect(by.gap).toMatchObject({ carries: 2, won: 1, yardCarries: 2, yards: 1 });
    expect(by.in).toMatchObject({ carries: 3, won: 2, yardCarries: 3, yards: 11 });
    expect(by.out).toMatchObject({ carries: 2, won: 1, yardCarries: 2, yards: 27 });
    // Scheme and direction each hold every carry once.
    expect(by.zone.carries + by.gap.carries).toBe(5);
    expect(by.in.carries + by.out.carries).toBe(5);
  });

  it("read yards per carry over the carries that have their yards only", () => {
    const [zone] = rbRunSplitTotals([run("inside_zone", true, 8), run("inside_zone", true, 0), run("outside_zone", false)]);
    expect(zone).toMatchObject({ carries: 3, won: 2, yardCarries: 2, yards: 8 });
    expect(yardsPerCarry(zone)).toBe(4);
    expect(yardsPerCarry({ yardCarries: 0, yards: 0 })).toBeNull();
    expect(yardsPerCarry({ yardCarries: 4, yards: -6 })).toBe(-1.5);
  });
});
