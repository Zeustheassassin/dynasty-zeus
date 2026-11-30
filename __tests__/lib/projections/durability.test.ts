import { describe, it, expect } from "vitest";
import { DURABILITY, playerDurabilityTag } from "@/lib/projections/durability";
import { AVAILABILITY_MODEL } from "@/lib/projections/availabilityModel";
import { weeklyMissRate } from "@/lib/projections/availability";

// Stage 13: each player's durability tag (games missed hurt over the two seasons before), built offline per season.

describe("playerDurabilityTag", () => {
  const file = { season: 2026, from: [2024, 2025], builtAt: "", tags: { a: "d", b: "s", c: "o" } as Record<string, "d" | "s" | "o"> };

  it("reads the tag for the file's season only", () => {
    expect(playerDurabilityTag("a", 2026, file)).toBe("durable");
    expect(playerDurabilityTag("b", "2026", file)).toBe("some");
    expect(playerDurabilityTag("c", 2026, file)).toBe("often");
    expect(playerDurabilityTag("x", 2026, file)).toBeNull();
    // Another season: the tags are the two seasons before the file's, so they don't apply.
    expect(playerDurabilityTag("c", 2027, file)).toBeNull();
    expect(playerDurabilityTag("c", null, file)).toBeNull();
  });

  it("ships a file built from the two seasons before it, every tag a known code", () => {
    expect(DURABILITY.from).toEqual([DURABILITY.season - 2, DURABILITY.season - 1]);
    const codes = new Set(Object.values(DURABILITY.tags));
    for (const c of codes) expect(["d", "s", "o"]).toContain(c);
    expect(Object.keys(DURABILITY.tags).length).toBeGreaterThan(300);
  });

  it("moves the weekly miss rate by the fitted lift", () => {
    const plain = weeklyMissRate(AVAILABILITY_MODEL, "WR", 1, 26);
    expect(weeklyMissRate(AVAILABILITY_MODEL, "WR", 1, 26, "often")).toBeCloseTo(plain * AVAILABILITY_MODEL.durability.lift.often, 6);
    expect(weeklyMissRate(AVAILABILITY_MODEL, "WR", 1, 26, "durable")).toBeLessThan(plain);
  });
});
