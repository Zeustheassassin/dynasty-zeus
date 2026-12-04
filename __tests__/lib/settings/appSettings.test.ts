import { describe, it, expect } from "vitest";
import {
  DEFAULT_SETTINGS, TODO_KIND_CHOICES, isDefaultSettings, normalizeSettings, withoutKindsOff,
} from "@/lib/settings/appSettings";
import { TODO_SECTION_OF, type ActionKind } from "@/lib/helpers/actionQueue";
import { phoneBarFor } from "@/lib/siteNav";

// Site revamp R17: the Settings page's choices, read back from storage.

describe("normalizeSettings", () => {
  it("gives the defaults for nothing or junk", () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings("x")).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings([])).toEqual(DEFAULT_SETTINGS);
    expect(isDefaultSettings(normalizeSettings({}))).toBe(true);
  });

  it("keeps known To-Do kinds once each and drops the rest", () => {
    const s = normalizeSettings({ todoKindsOff: ["pickup", "pickup", "nonsense", 3, "myDues"] });
    expect(s.todoKindsOff).toEqual(["pickup", "myDues"]);
  });

  it("keeps the tanking points only from 0 to 20", () => {
    expect(normalizeSettings({ tankSwapMinGain: 5 }).tankSwapMinGain).toBe(5);
    expect(normalizeSettings({ tankSwapMinGain: "2" }).tankSwapMinGain).toBe(2);
    expect(normalizeSettings({ tankSwapMinGain: -1 }).tankSwapMinGain).toBe(DEFAULT_SETTINGS.tankSwapMinGain);
    expect(normalizeSettings({ tankSwapMinGain: 99 }).tankSwapMinGain).toBe(DEFAULT_SETTINGS.tankSwapMinGain);
  });

  it("keeps known phone slots, never the same screen twice", () => {
    expect(normalizeSettings({ phoneSlots: ["players", "season"] }).phoneSlots).toEqual(["players", "season"]);
    expect(normalizeSettings({ phoneSlots: ["home", "bogus"] }).phoneSlots).toEqual(["trade", "season"]);
    expect(normalizeSettings({ phoneSlots: ["season", "season"] }).phoneSlots).toEqual(["season", "trade"]);
    expect(normalizeSettings({ phoneSlots: ["players", "players"] }).phoneSlots).toEqual(["players", "season"]);
  });

  it("keeps Upkeep marks with a real date", () => {
    const s = normalizeSettings({ upkeepDone: { "renewals:2027": "2027-02-16T12:00:00.000Z", bad: "not a date", n: 4 } });
    expect(s.upkeepDone).toEqual({ "renewals:2027": "2027-02-16T12:00:00.000Z" });
    expect(isDefaultSettings(s)).toBe(false);
  });
});

describe("the To-Do kind list", () => {
  it("offers every kind the To-Do list has, once", () => {
    const kinds = TODO_KIND_CHOICES.map((c) => c.kind);
    expect(new Set(kinds).size).toBe(kinds.length);
    expect([...kinds].sort()).toEqual((Object.keys(TODO_SECTION_OF) as ActionKind[]).sort());
  });

  it("drops the kinds switched off, and hands the same list back when none are", () => {
    const items = [{ kind: "lineup" as ActionKind, k: 1 }, { kind: "pickup" as ActionKind, k: 2 }, { kind: "myDues" as ActionKind, k: 3 }];
    expect(withoutKindsOff(items, [])).toBe(items);
    expect(withoutKindsOff(items, ["sellWindow"])).toBe(items);
    expect(withoutKindsOff(items, ["pickup", "myDues"]).map((i) => i.k)).toEqual([1]);
  });
});

describe("phoneBarFor with the Settings slots", () => {
  it("follows the season by default", () => {
    expect(phoneBarFor("season")).toEqual(["home", "trade", "gameday", "leagues"]);
    expect(phoneBarFor("offseason", ["trade", "season"])).toEqual(["home", "trade", "scouting", "leagues"]);
  });

  it("pins a chosen screen, and never shows one twice", () => {
    expect(phoneBarFor("season", ["players", "season"])).toEqual(["home", "players", "gameday", "leagues"]);
    expect(phoneBarFor("offseason", ["season", "draft"])).toEqual(["home", "scouting", "draft", "leagues"]);
    // Gameday pinned, and in season "this season's screen" is Gameday too: the second gives way to Trade.
    expect(phoneBarFor("season", ["gameday", "season"])).toEqual(["home", "gameday", "trade", "leagues"]);
  });
});
