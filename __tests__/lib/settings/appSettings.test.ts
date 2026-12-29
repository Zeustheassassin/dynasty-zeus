import { describe, it, expect } from "vitest";
import {
  DEFAULT_SETTINGS, MAX_STARTUP_CALLS, TODO_KIND_CHOICES, isDefaultSettings, normalizeSettings, normalizeTodoTanking, withProjectionSource, withStartupCall, withStartupRoomBoard,
  losersBracketCounts, normalizeDynastyWeights, withDynastyWeights, withArchivedLeagues, withLosersBracketLeague, withLosersBracketRenewed,
  withTodoTanking,
  withPastedInvites,
  withoutKindsOff,
} from "@/lib/settings/appSettings";
import { TODO_SECTION_OF, type ActionKind } from "@/lib/helpers/actionQueue";
import { phoneBarFor } from "@/lib/siteNav";
import { DEFAULT_DYNASTY_WEIGHTS } from "@/lib/scouting/dynastyScore";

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

  // 2026-12-09: the Consensus | Model pick is the account's (the user: "If its set to Model in one location i want
  // it to be model in all locations").
  it("keeps the Consensus | Model pick and when it changed; anything else is the switch rule's", () => {
    const s = normalizeSettings({ projectionSource: "model", projectionSourceAt: "2026-12-09T18:00:00.000Z" });
    expect(s.projectionSource).toBe("model");
    expect(s.projectionSourceAt).toBe("2026-12-09T18:00:00.000Z");
    expect(isDefaultSettings(s)).toBe(false);
    expect(normalizeSettings({ projectionSource: "consensus" }).projectionSource).toBe("consensus");
    expect(normalizeSettings({ projectionSource: "blend", projectionSourceAt: "soon" })).toEqual(DEFAULT_SETTINGS);
    // A row saved before the pick was the account's has neither key.
    expect(normalizeSettings({ tankSwapMinGain: 5 }).projectionSource).toBeNull();
  });

  it("stamps a changed pick, and leaves the settings alone when it is the one already held", () => {
    const at = Date.parse("2026-12-09T18:00:00.000Z");
    const model = withProjectionSource(DEFAULT_SETTINGS, "model", at);
    expect(model).toMatchObject({ projectionSource: "model", projectionSourceAt: "2026-12-09T18:00:00.000Z" });
    expect(withProjectionSource(model, "model", at + 5_000)).toBe(model);
    // Back to the switch rule's is a change too: the saved odds are due a run on it.
    const rule = withProjectionSource(model, null, at + 60_000);
    expect(rule.projectionSource).toBeNull();
    expect(rule.projectionSourceAt).toBe("2026-12-09T18:01:00.000Z");
    expect(isDefaultSettings(rule)).toBe(false);
  });
});

// Startup draft plan S2 (2026-12-10): the user's call on what a startup took, by draft id.
describe("startup calls", () => {
  it("keeps a known call for a draft id and drops the rest", () => {
    const s = normalizeSettings({ startupCalls: { "1332557012793315328": "kickers", "42": "rookies", "7": "ownPicks", "8": "auction", "x9": "kickers" } });
    // "ownPicks" was a third kind for a day (S2, 12/10) until the user: "It will be one of the 2".
    expect(s.startupCalls).toEqual({ "1332557012793315328": "kickers", "42": "rookies" });
    expect(isDefaultSettings(s)).toBe(false);
    expect(normalizeSettings({ startupCalls: ["kickers"] }).startupCalls).toEqual({});
    // A row saved before S2 has no key.
    expect(normalizeSettings({ tankSwapMinGain: 5 }).startupCalls).toEqual({});
  });

  it("keeps at most MAX_STARTUP_CALLS", () => {
    const many = Object.fromEntries(Array.from({ length: MAX_STARTUP_CALLS + 20 }, (_, i) => [String(i + 1), "kickers"]));
    expect(Object.keys(normalizeSettings({ startupCalls: many }).startupCalls)).toHaveLength(MAX_STARTUP_CALLS);
  });

  it("sets and clears one call, and hands the same settings back when nothing changes", () => {
    const set = withStartupCall(DEFAULT_SETTINGS, "55", "rookies");
    expect(set.startupCalls).toEqual({ "55": "rookies" });
    expect(DEFAULT_SETTINGS.startupCalls).toEqual({});
    expect(withStartupCall(set, "55", "rookies")).toBe(set);
    expect(withStartupCall(DEFAULT_SETTINGS, "55", null)).toBe(DEFAULT_SETTINGS);
    const cleared = withStartupCall(set, "55", null);
    expect(cleared.startupCalls).toEqual({});
    expect(isDefaultSettings(cleared)).toBe(true);
  });
});

// 2026-12-12: the board a startup's room is read on (the user: "can we make a toggle that turns it off").
describe("the startup room's board", () => {
  it("is Sleeper's ADP until he switches it off, and anything else read from storage is the default", () => {
    expect(DEFAULT_SETTINGS.startupRoomBoard).toBe("adp");
    expect(normalizeSettings({}).startupRoomBoard).toBe("adp");
    expect(normalizeSettings({ startupRoomBoard: "market" }).startupRoomBoard).toBe("market");
    expect(normalizeSettings({ startupRoomBoard: "ktc" }).startupRoomBoard).toBe("adp");
    expect(normalizeSettings(null).startupRoomBoard).toBe("adp");
  });

  it("sets it, hands the same settings back when nothing changes, and counts as a choice worth saving", () => {
    const off = withStartupRoomBoard(DEFAULT_SETTINGS, "market");
    expect(off.startupRoomBoard).toBe("market");
    expect(DEFAULT_SETTINGS.startupRoomBoard).toBe("adp");
    expect(withStartupRoomBoard(off, "market")).toBe(off);
    expect(isDefaultSettings(off)).toBe(false);
    expect(isDefaultSettings(withStartupRoomBoard(off, "adp"))).toBe(true);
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

describe("the remembered tanking leagues (stage W9: the Sunday lineup-holes push reads them)", () => {
  const AT = Date.parse("2026-12-13T15:00:00Z");

  it("keeps a set and its time, sorted and once each, and drops anything malformed", () => {
    expect(normalizeTodoTanking({ leagues: ["22", "11", "22", "x", 5], at: "2026-12-13T15:00:00.000Z" }))
      .toEqual({ leagues: ["11", "22"], at: "2026-12-13T15:00:00.000Z" });
    expect(normalizeTodoTanking({ leagues: ["11"], at: "soon" })).toBeNull();
    expect(normalizeTodoTanking({ leagues: "11", at: "2026-12-13T15:00:00.000Z" })).toBeNull();
    expect(normalizeTodoTanking(null)).toBeNull();
    expect(normalizeSettings({ todoTanking: { leagues: ["7"], at: "2026-12-13T15:00:00.000Z" } }).todoTanking?.leagues).toEqual(["7"]);
    expect(normalizeSettings({}).todoTanking).toBeNull();
  });

  it("changes only when the set changes, so an unchanged read is never saved again", () => {
    const first = withTodoTanking(DEFAULT_SETTINGS, ["22", "11"], AT);
    expect(first.todoTanking).toEqual({ leagues: ["11", "22"], at: new Date(AT).toISOString() });
    expect(withTodoTanking(first, ["11", "22"], AT + 60_000)).toBe(first);
    // An empty set is a read too (no league tanking), kept apart from "never read".
    const none = withTodoTanking(first, [], AT + 60_000);
    expect(none.todoTanking).toEqual({ leagues: [], at: new Date(AT + 60_000).toISOString() });
    expect(withTodoTanking(none, [], AT + 120_000)).toBe(none);
  });

  it("is a read, not a choice: it doesn't make a device's copy worth saving", () => {
    expect(isDefaultSettings(withTodoTanking(DEFAULT_SETTINGS, ["11"], AT))).toBe(true);
  });
});

// The user, 12/18: the losers bracket counts in a few leagues only ("the winner of the losers bracket gets an extra
// pick so i probably need to tell you what leagues that happens in").
describe("losersBracketLeagues", () => {
  const league = (league_id: string, previous_league_id: string | null = null) => ({ league_id, previous_league_id });

  it("is none by default, reads back checked, and counts as a choice", () => {
    expect(DEFAULT_SETTINGS.losersBracketLeagues).toEqual([]);
    expect(normalizeSettings({ losersBracketLeagues: ["22", "11", "22", "x", 5] }).losersBracketLeagues).toEqual(["11", "22"]);
    expect(normalizeSettings({ losersBracketLeagues: "11" }).losersBracketLeagues).toEqual([]);
    expect(isDefaultSettings(withLosersBracketLeague(DEFAULT_SETTINGS, league("11"), true))).toBe(false);
  });

  it("switches one league on and off, the same object back when nothing changes", () => {
    const on = withLosersBracketLeague(DEFAULT_SETTINGS, league("11"), true);
    expect(on.losersBracketLeagues).toEqual(["11"]);
    expect(losersBracketCounts(on, league("11"))).toBe(true);
    expect(losersBracketCounts(on, league("12"))).toBe(false);
    expect(withLosersBracketLeague(on, league("11"), true)).toBe(on);
    expect(withLosersBracketLeague(on, league("11"), false).losersBracketLeagues).toEqual([]);
    expect(withLosersBracketLeague(DEFAULT_SETTINGS, league("11"), false)).toBe(DEFAULT_SETTINGS);
  });

  it("follows a league to its new season's id", () => {
    const on = withLosersBracketLeague(DEFAULT_SETTINGS, league("11"), true);
    const renewed = league("99", "11");
    // Read as on straight away, by last season's id.
    expect(losersBracketCounts(on, renewed)).toBe(true);
    // The entry moves on to the new id; switching it off takes last season's id with it.
    expect(withLosersBracketRenewed(on, [renewed, league("12")]).losersBracketLeagues).toEqual(["99"]);
    expect(withLosersBracketRenewed(on, [league("11"), league("12")])).toBe(on);
    expect(withLosersBracketLeague(on, renewed, false).losersBracketLeagues).toEqual([]);
  });
});

// The user, 12/19: a league archived in Sleeper is one he has left. The app reads the marks and keeps the list on the
// account, where the server's league reads find it.
describe("archivedLeagues", () => {
  it("is none by default and reads back checked: Sleeper ids only, once each, sorted", () => {
    expect(DEFAULT_SETTINGS.archivedLeagues).toEqual([]);
    expect(normalizeSettings(null).archivedLeagues).toEqual([]);
    expect(normalizeSettings({ archivedLeagues: ["22", "11", "22", "x", 5] }).archivedLeagues).toEqual(["11", "22"]);
    expect(normalizeSettings({ archivedLeagues: "11" }).archivedLeagues).toEqual([]);
  });

  it("changes only when the list changes, so an unchanged read is never saved again", () => {
    const first = withArchivedLeagues(DEFAULT_SETTINGS, ["22", "11"]);
    expect(first.archivedLeagues).toEqual(["11", "22"]);
    expect(withArchivedLeagues(first, new Set(["11", "22"]))).toBe(first);
    expect(withArchivedLeagues(first, ["11"]).archivedLeagues).toEqual(["11"]);
    expect(withArchivedLeagues(DEFAULT_SETTINGS, [])).toBe(DEFAULT_SETTINGS);
  });

  it("is a read, not a choice: it doesn't make a device's copy worth saving, and leaves the other lists alone", () => {
    const s = withArchivedLeagues(DEFAULT_SETTINGS, ["11"]);
    expect(isDefaultSettings(s)).toBe(true);
    expect(s.losersBracketLeagues).toEqual([]);
  });
});

// The user, 12/18: the Big Board's Dynasty weights are the account's, the same on every device.
describe("pastedInvites", () => {
  const invite = { cycle: 2027, name: "Kaleb Webb", position: "WR", school: "Maryland", game: "hula" as const };
  it("defaults to none, and a stored list is checked", () => {
    expect(DEFAULT_SETTINGS.pastedInvites).toEqual([]);
    expect(normalizeSettings(null).pastedInvites).toEqual([]);
    expect(normalizeSettings({ pastedInvites: [invite, { ...invite, game: "rose" }, invite] }).pastedInvites).toEqual([invite]);
    expect(normalizeSettings({ pastedInvites: "x" }).pastedInvites).toEqual([]);
  });
  it("a change is a new object, the same list is the same object, and it counts as a choice worth saving", () => {
    const first = withPastedInvites(DEFAULT_SETTINGS, [invite]);
    expect(first.pastedInvites).toEqual([invite]);
    expect(withPastedInvites(first, [{ ...invite }])).toBe(first);
    expect(isDefaultSettings(first)).toBe(false);
    expect(withPastedInvites(first, []).pastedInvites).toEqual([]);
  });
});

describe("dynastyWeights", () => {
  it("is none by default, and counts as a choice once set", () => {
    expect(DEFAULT_SETTINGS.dynastyWeights).toBeNull();
    expect(normalizeSettings({}).dynastyWeights).toBeNull();
    expect(isDefaultSettings(withDynastyWeights(DEFAULT_SETTINGS, DEFAULT_DYNASTY_WEIGHTS))).toBe(false);
  });

  it("reads back every slider, each within its own range, a missing or odd one at its default", () => {
    expect(normalizeDynastyWeights("x")).toBeNull();
    expect(normalizeDynastyWeights({ draft: 1, lightInside: 1.5, gap: 9, age: -2, size: "big", extra: 4 })).toEqual({
      ...DEFAULT_DYNASTY_WEIGHTS, draft: 1, lightInside: 1.5, gap: 1, age: 0,
    });
    expect(normalizeSettings({ dynastyWeights: { draft: 1 } }).dynastyWeights).toEqual({ ...DEFAULT_DYNASTY_WEIGHTS, draft: 1 });
  });

  it("gives the same object back when the weights are the ones held", () => {
    const set = withDynastyWeights(DEFAULT_SETTINGS, { ...DEFAULT_DYNASTY_WEIGHTS, draft: 1 });
    expect(withDynastyWeights(set, { ...DEFAULT_DYNASTY_WEIGHTS, draft: 1 })).toBe(set);
    expect(withDynastyWeights(set, DEFAULT_DYNASTY_WEIGHTS)).not.toBe(set);
  });
});
