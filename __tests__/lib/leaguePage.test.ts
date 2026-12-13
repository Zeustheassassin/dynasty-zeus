import { describe, it, expect } from "vitest";
import {
  cleanOpen, defaultLeagueOpen, effectiveLeagueOpen, legacyLeagueTab, parseOpen, serializeOpen, toggleOpen,
} from "@/lib/leaguePage";

// Stage R5 of the site revamp: what is open on the one-league page and how it rides in the address.
describe("lib/leaguePage", () => {
  it("maps every old one-league tab, and the Trade screen's Owners, onto the page", () => {
    expect(legacyLeagueTab("STANDINGS")).toEqual({ tab: "LEAGUE", open: ["outlook"] });
    expect(legacyLeagueTab("simulator")).toEqual({ tab: "LEAGUE", open: ["outlook", "sim"] });
    expect(legacyLeagueTab("opp-rosters")).toEqual({ tab: "LEAGUE", open: ["rosters"] });
    expect(legacyLeagueTab("STARTERS")?.open).toEqual(["rosters", "starters"]);
    expect(legacyLeagueTab("ACTIVITY")?.open).toEqual(["activity"]);
    expect(legacyLeagueTab("owners")?.open).toEqual(["owners"]);
    expect(legacyLeagueTab("OVERVIEW")).toBeNull();
    expect(legacyLeagueTab("LEAGUE")).toBeNull();
  });

  it("keeps known parts once each, in page order", () => {
    expect(cleanOpen(["format", "owner-12", "owners", "outlook", "owner-3-roster", "owner-3", "nope", "owners"]))
      .toEqual(["outlook", "owners", "owner-3", "owner-3-roster", "owner-12", "format"]);
  });

  it("writes and reads the address form; null means the defaults, an empty set is written as none", () => {
    expect(serializeOpen(null)).toBeNull();
    expect(serializeOpen([])).toBe("none");
    expect(serializeOpen(["owners", "outlook"])).toBe("outlook.owners");
    expect(parseOpen(null)).toBeNull();
    expect(parseOpen("none")).toEqual([]);
    expect(parseOpen("outlook.owners.owner-5")).toEqual(["outlook", "owners", "owner-5"]);
    expect(parseOpen("outlook,owners")).toEqual(["outlook", "owners"]);
  });

  it("opens on Outlook in season (Weeks 1 to 17) and on Owners otherwise", () => {
    expect(defaultLeagueOpen({ season_type: "regular", week: 13 })).toEqual(["outlook"]);
    expect(defaultLeagueOpen({ season_type: "regular", week: 18 })).toEqual(["owners"]);
    expect(defaultLeagueOpen({ season_type: "off", week: 0 })).toEqual(["owners"]);
    expect(defaultLeagueOpen(null)).toEqual(["owners"]);
    expect([...effectiveLeagueOpen(["format"], { season_type: "regular", week: 3 })]).toEqual(["format"]);
  });

  it("opens a part with its section, and closing a section folds what is inside it", () => {
    expect(toggleOpen(new Set(), "starters")).toEqual(["rosters", "starters"]);
    expect(toggleOpen(new Set(), "owner-7-roster")).toEqual(["owners", "owner-7", "owner-7-roster"]);
    expect(toggleOpen(new Set(["outlook", "sim"]), "outlook")).toEqual([]);
    expect(toggleOpen(new Set(), "years")).toEqual(["outlook", "years"]);
    expect(toggleOpen(new Set(["outlook", "years", "sim", "format"]), "outlook")).toEqual(["format"]);
    expect(parseOpen("sim.years.outlook")).toEqual(["outlook", "years", "sim"]);
    expect(toggleOpen(new Set(["owners", "owner-7", "owner-7-roster", "owner-17"]), "owner-7")).toEqual(["owners", "owner-17"]);
    expect(toggleOpen(new Set(["owners", "owner-7", "owner-17", "format"]), "owners")).toEqual(["format"]);
    expect(toggleOpen(new Set(["rosters", "crunch", "scoring"]), "crunch")).toEqual(["rosters", "scoring"]);
    expect(toggleOpen(new Set(["activity"]), "activity", true)).toEqual(["activity"]);
    // The age picture (W8) is a part of Rosters.
    expect(toggleOpen(new Set(), "ages")).toEqual(["rosters", "ages"]);
    expect(toggleOpen(new Set(["rosters", "starters", "ages", "format"]), "rosters")).toEqual(["format"]);
    expect(parseOpen("free-agents.ages.starters.rosters")).toEqual(["rosters", "starters", "ages", "free-agents"]);
  });
});
