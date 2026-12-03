import { describe, it, expect } from "vitest";
import { buildRouteSearch, getSitePhase, menuFor, parseRoute, phoneBarFor, sectionOf, tabFromSlug } from "@/lib/siteNav";

describe("getSitePhase", () => {
  const off = { season_type: "off", week: 0 };
  it("is in season in Weeks 1–17 of the regular season", () => {
    expect(getSitePhase({ season_type: "regular", week: 1 }, 0)).toBe("season");
    expect(getSitePhase({ season_type: "regular", week: 17 }, 0)).toBe("season");
    expect(getSitePhase({ season_type: "regular", week: 18 }, 0, new Date(2027, 0, 5))).toBe("offseason");
  });
  it("is draft season with a rookie draft under way, whatever the date", () => {
    expect(getSitePhase(off, 1, new Date(2027, 1, 10))).toBe("draft");
  });
  it("is draft season from the NFL draft to the start of the season, offseason otherwise", () => {
    expect(getSitePhase(off, 0, new Date(2027, 3, 19))).toBe("offseason");
    expect(getSitePhase(off, 0, new Date(2027, 3, 20))).toBe("draft");
    expect(getSitePhase({ season_type: "pre", week: 0 }, 0, new Date(2027, 8, 3))).toBe("draft");
    expect(getSitePhase(off, 0, new Date(2027, 1, 1))).toBe("offseason");
    expect(getSitePhase(null, 0, new Date(2027, 1, 1))).toBe("offseason");
  });
});

describe("the menu", () => {
  it("leads with Gameday in season, Draft in draft season and Scouting otherwise", () => {
    expect(menuFor("season").main.slice(0, 4)).toEqual(["home", "leagues", "trade", "gameday"]);
    expect(menuFor("draft").main[3]).toBe("draft");
    expect(menuFor("offseason").main[3]).toBe("scouting");
    expect(menuFor("offseason").more).toEqual(["gameday"]);
    expect(phoneBarFor("season")).toEqual(["home", "trade", "gameday", "leagues"]);
    expect(phoneBarFor("draft")[2]).toBe("draft");
    expect(phoneBarFor("offseason")[2]).toBe("scouting");
  });
  it("puts every section in the menu or under More, once", () => {
    for (const phase of ["season", "draft", "offseason"] as const) {
      const { main, more } = menuFor(phase);
      expect([...main, ...more].sort()).toEqual(["draft", "gameday", "home", "leagues", "management", "players", "scouting", "trade"]);
    }
  });
  it("groups the screens into sections", () => {
    expect(sectionOf("TODO")).toBe("home");
    expect(sectionOf("DATA_HUB")).toBe("players");
    expect(sectionOf("ALERTS")).toBeNull();
    expect(sectionOf("USER_SCOUT")).toBeNull();
  });
});

describe("the address bar", () => {
  it("writes lower-case slugs and reads them back", () => {
    const search = buildRouteSearch("DATA_HUB", "MODEL_MARKET", "123");
    expect(search).toBe("?page=players&tab=model-market&league=123");
    expect(parseRoute(search)).toEqual({ hub: "DATA_HUB", tab: "model-market", league: "123", open: null, old: false });
  });
  it("opens Players → Projections from the retired Projections screen's address (R10)", () => {
    expect(parseRoute("?page=projections&league=42")).toEqual({ hub: "DATA_HUB", tab: "projections", league: "42", open: null, old: false });
    expect(parseRoute("?hub=PROJECTIONS")).toEqual({ hub: "DATA_HUB", tab: "projections", league: null, open: null, old: true });
  });
  it("reads the old ?hub= form", () => {
    expect(parseRoute("?hub=TRADE_HUB&tab=FINDER")).toEqual({ hub: "TRADE_HUB", tab: "FINDER", league: null, open: null, old: true });
  });
  it("drops what it doesn't know", () => {
    expect(parseRoute("?page=nowhere&league=abc").hub).toBeNull();
    expect(parseRoute("?page=home&league=abc").league).toBeNull();
    expect(tabFromSlug("market", ["CALCULATOR", "FINDER"] as const)).toBeNull();
    expect(tabFromSlug("Finder", ["CALCULATOR", "FINDER"] as const)).toBe("FINDER");
  });
});
