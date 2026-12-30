import { describe, expect, it } from "vitest";
import { SHORT_YARDAGE_TO_GO, SUCCESS_YARDS, shortYardageSituation, shortYardageTag } from "@/lib/scouting/rbCarry";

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
