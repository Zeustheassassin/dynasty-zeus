import { describe, it, expect } from "vitest";
import {
  normalizeLeagueSafeUrl,
  getMissingLeagueSafeYears,
} from "@/lib/helpers/leagueSafe";

// LeagueSafe links per league per season (10/24). A renewed league's links are read through the
// league chain (__tests__/lib/leagueChain.test.ts); nothing is copied forward (site revamp R4).

const YEARS = [2026, 2027, 2028, 2029];

describe("normalizeLeagueSafeUrl", () => {
  it("keeps an https link", () => {
    expect(normalizeLeagueSafeUrl("https://www.leaguesafe.com/league/12345")).toBe("https://www.leaguesafe.com/league/12345");
  });

  it("trims and adds https:// to a bare link", () => {
    expect(normalizeLeagueSafeUrl("  www.leaguesafe.com/league/12345 ")).toBe("https://www.leaguesafe.com/league/12345");
  });

  it("returns empty for a blank field, which clears the season", () => {
    expect(normalizeLeagueSafeUrl("   ")).toBe("");
  });

  it("rejects anything that isn't a web address", () => {
    expect(normalizeLeagueSafeUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeLeagueSafeUrl("not a link")).toBeNull();
    expect(normalizeLeagueSafeUrl("ftp://leaguesafe.com/x")).toBeNull();
  });
});

describe("getMissingLeagueSafeYears", () => {
  it("lists every season with no link, cleared ones included", () => {
    expect(getMissingLeagueSafeYears({ 2026: "https://a.com/26", 2028: "" }, YEARS)).toEqual([2027, 2028, 2029]);
  });

  it("is every season for a league with no links", () => {
    expect(getMissingLeagueSafeYears(undefined, YEARS)).toEqual(YEARS);
  });
});
