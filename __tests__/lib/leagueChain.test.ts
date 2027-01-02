import { describe, it, expect } from "vitest";
import {
  buildLeagueChainIndex, chainLeagueIds, currentLeagueId, isAwaitingRenewal, leaguesLeftBehind, liveLeagueSeasons, loadLiveLeagues,
  mergeSeasonLeagues, previousLeagueIdOf, rehomeLeagueRows, renewedLeagues,
  type LeagueChainFacts,
} from "@/lib/leagueChain";
import { pickSeasonWindow } from "@/lib/helpers/picks";
import { YEARS } from "@/lib/helpers/season";
import type { SleeperDraft } from "@/lib/types";

// The league chain (site revamp R4): Sleeper gives a renewed league a new league_id every season;
// everything saved per league is read through the chain so it follows the league.

const lg = (league_id: string, previous_league_id: string | null, season = "2027") => ({ league_id, previous_league_id, season });
const fact = (leagueId: string, chainId: string, season: string, previousLeagueId: string | null) => ({ leagueId, chainId, season, previousLeagueId });

describe("previousLeagueIdOf", () => {
  it("reads Sleeper's 0 / empty / missing as no season before", () => {
    expect(previousLeagueIdOf("0")).toBeNull();
    expect(previousLeagueIdOf("")).toBeNull();
    expect(previousLeagueIdOf(null)).toBeNull();
    expect(previousLeagueIdOf(undefined)).toBeNull();
    expect(previousLeagueIdOf("not-an-id")).toBeNull();
    expect(previousLeagueIdOf("1048371234567890123")).toBe("1048371234567890123");
  });
});

describe("liveLeagueSeasons", () => {
  it("is this season alone from September to December (as before the chain)", () => {
    expect(liveLeagueSeasons(new Date(2026, 11, 2))).toEqual({ season: "2026", previous: null });
    expect(liveLeagueSeasons(new Date(2027, 8, 1))).toEqual({ season: "2027", previous: null });
  });

  it("is the calendar year's season plus last season's from January to August", () => {
    expect(liveLeagueSeasons(new Date(2027, 0, 1))).toEqual({ season: "2027", previous: "2026" });
    expect(liveLeagueSeasons(new Date(2027, 1, 15))).toEqual({ season: "2027", previous: "2026" });
    expect(liveLeagueSeasons(new Date(2027, 2, 1))).toEqual({ season: "2027", previous: "2026" });
    expect(liveLeagueSeasons(new Date(2027, 7, 31))).toEqual({ season: "2027", previous: "2026" });
  });
});

describe("mergeSeasonLeagues", () => {
  it("replaces a renewed league with its new season and keeps the ones not renewed yet", () => {
    const newer = [lg("102", "101"), lg("301", null)];
    const older = [lg("101", "100", "2026"), lg("201", null, "2026")];
    expect(mergeSeasonLeagues(newer, older).map((l) => l.league_id)).toEqual(["102", "301", "201"]);
  });

  it("is last season's list untouched before any league renews", () => {
    const older = [lg("101", null, "2026"), lg("201", null, "2026")];
    expect(mergeSeasonLeagues([], older)).toEqual(older);
  });

  it("lists a league once", () => {
    expect(mergeSeasonLeagues([lg("102", "101"), lg("102", "101")], [lg("102", "101")]).map((l) => l.league_id)).toEqual(["102"]);
  });
});

describe("mergeSeasonLeagues: the order while two seasons are listed", () => {
  const o = (league_id: string, previous_league_id: string | null, display_order: number, season = "2027") => ({ league_id, previous_league_id, season, display_order });

  it("keeps last season's order: a renewed league takes its old place, a new league goes last", () => {
    const older = [o("101", null, 0, "2026"), o("201", null, 1, "2026"), o("401", null, 2, "2026")];
    // Sleeper numbers the new season's list on its own: the renewed 401 comes first there.
    const newer = [o("402", "401", 0), o("301", null, 1)];
    const merged = mergeSeasonLeagues(newer, older);
    const sorted = [...merged].sort((a, b) => a.display_order - b.display_order).map((l) => l.league_id);
    expect(sorted).toEqual(["101", "201", "402", "301"]);
    expect(newer[0].display_order).toBe(0); // the lists handed in are not changed
  });

  it("leaves the new season's own order alone once every league is of the new season", () => {
    const older = [o("101", null, 5, "2026")];
    const newer = [o("102", "101", 0), o("301", null, 1)];
    expect(mergeSeasonLeagues(newer, older)).toEqual(newer);
  });
});

describe("leaguesLeftBehind", () => {
  const leagues = [lg("101", null, "2026"), lg("201", null, "2026"), lg("302", "301", "2027")];
  const status = (id: string) => ({ 101: "leaving", 201: "staying", 302: "leaving" } as Record<string, string>)[id];

  it("drops a league that hasn't renewed and is marked Leaving, from March to August", () => {
    expect(leaguesLeftBehind(leagues, status, new Date(2027, 2, 1)).map((l) => l.league_id)).toEqual(["101"]);
    expect(leaguesLeftBehind(leagues, status, new Date(2027, 7, 31)).map((l) => l.league_id)).toEqual(["101"]);
  });

  it("drops nothing in January and February, or once the new season has started", () => {
    expect(leaguesLeftBehind(leagues, status, new Date(2027, 1, 28))).toEqual([]);
    expect(leaguesLeftBehind(leagues, status, new Date(2027, 8, 1))).toEqual([]);
    expect(leaguesLeftBehind(leagues, status, new Date(2026, 11, 2))).toEqual([]);
  });

  it("never drops a league of the new season, whatever it is marked", () => {
    expect(leaguesLeftBehind([lg("302", "301", "2027")], () => "leaving", new Date(2027, 3, 1))).toEqual([]);
  });
});

describe("loadLiveLeagues", () => {
  it("reads one season from September on and two before", async () => {
    const asked: string[] = [];
    const fetchSeason = async (season: string) => { asked.push(season); return season === "2027" ? [lg("102", "101")] : [lg("101", null, "2026"), lg("201", null, "2026")]; };
    expect((await loadLiveLeagues(fetchSeason, new Date(2027, 1, 10))).map((l) => l.league_id)).toEqual(["102", "201"]);
    expect(asked.sort()).toEqual(["2026", "2027"]);
    asked.length = 0;
    expect((await loadLiveLeagues(fetchSeason, new Date(2027, 9, 10))).map((l) => l.league_id)).toEqual(["102"]);
    expect(asked).toEqual(["2027"]);
  });

  it("counts a season that failed on the server (null) as empty", async () => {
    const out = await loadLiveLeagues(async (season) => (season === "2027" ? null : [lg("101", null, "2026")]), new Date(2027, 1, 10));
    expect(out.map((l) => l.league_id)).toEqual(["101"]);
  });
});

describe("isAwaitingRenewal", () => {
  it("is a past season's league between January and August", () => {
    expect(isAwaitingRenewal({ season: "2026" }, new Date(2027, 2, 5))).toBe(true);
    expect(isAwaitingRenewal({ season: "2027" }, new Date(2027, 2, 5))).toBe(false);
    expect(isAwaitingRenewal({ season: "2026" }, new Date(2026, 11, 2))).toBe(false);
  });

  // New Year's Day 2027: week 17 of the 2026 season runs to Monday January 4, and every league read "Not renewed".
  it("is not yet one while the league's own last week is still to play", () => {
    const newYears = new Date(Date.UTC(2027, 0, 1, 18));
    expect(isAwaitingRenewal({ season: "2026" }, newYears)).toBe(false);
    expect(isAwaitingRenewal({ season: "2026" }, new Date(Date.UTC(2027, 0, 5, 4)))).toBe(false); // Monday night's game
    expect(isAwaitingRenewal({ season: "2026" }, new Date(Date.UTC(2027, 0, 5, 13)))).toBe(true); // Tuesday
    // A league whose title game was week 16 was over on December 29.
    const ended16 = { season: "2026", settings: { playoff_week_start: 15, playoff_teams: 4 } };
    expect(isAwaitingRenewal(ended16, newYears)).toBe(true);
    // One that plays through week 18 waits a week longer.
    const ends18 = { season: "2026", settings: { playoff_week_start: 16, playoff_teams: 6 } };
    expect(isAwaitingRenewal(ends18, new Date(Date.UTC(2027, 0, 8)))).toBe(false);
    expect(isAwaitingRenewal(ends18, new Date(Date.UTC(2027, 0, 12, 13)))).toBe(true);
  });
});

describe("buildLeagueChainIndex", () => {
  it("gives a league with no season before it a chain of one, with no lookup", () => {
    const index = buildLeagueChainIndex([lg("101", null)], {}, true);
    expect(index.leagues.get("101")).toMatchObject({ chainId: "101", members: ["101"], complete: true });
    expect(currentLeagueId(index, "101")).toBe("101");
  });

  it("finds last season from the renewed league's own link, before any lookup answers", () => {
    const index = buildLeagueChainIndex([lg("102", "101")], {}, false);
    expect(index.leagues.get("102")).toMatchObject({ members: ["102", "101"], complete: false, chainId: null });
    expect(currentLeagueId(index, "101")).toBe("102");
    expect(chainLeagueIds(index, "102")).toEqual(["102", "101"]);
    expect(index.settled).toBe(false);
  });

  it("walks every saved season and takes the chain id from the first", () => {
    const facts: LeagueChainFacts = {
      102: fact("102", "100", "2026", "101"), 101: fact("101", "100", "2025", "100"), 100: fact("100", "100", "2024", null),
    };
    // 103 just renewed: this device has never met it, but last season's chain is saved.
    const index = buildLeagueChainIndex([lg("103", "102")], facts, true);
    expect(index.leagues.get("103")).toMatchObject({ chainId: "100", members: ["103", "102", "101", "100"], complete: true });
    expect(currentLeagueId(index, "100")).toBe("103");
    expect(index.rank.get("100")).toBe(0);
    expect(index.rank.get("103")).toBe(3);
    expect(renewedLeagues(index).map((e) => e.leagueId)).toEqual(["103"]);
  });

  it("keeps Sleeper's own link when the server took the chain to start here", () => {
    // Sleeper had lost 101 when 102 was first met, so 102 was saved as its chain's first season.
    const index = buildLeagueChainIndex([lg("102", "101")], { 102: fact("102", "102", "2027", null) }, true);
    expect(index.leagues.get("102")).toMatchObject({ chainId: "102", members: ["102", "101"], complete: true });
  });

  it("changes its key when a mapping changes or it settles", () => {
    const a = buildLeagueChainIndex([lg("102", "101")], {}, false);
    const b = buildLeagueChainIndex([lg("102", "101")], {}, true);
    const c = buildLeagueChainIndex([lg("102", "101")], { 101: fact("101", "101", "2026", null) }, true);
    expect(new Set([a.key, b.key, c.key]).size).toBe(3);
    expect(buildLeagueChainIndex([lg("102", "101")], {}, true).key).toBe(b.key);
  });

  it("stops on a loop in bad data", () => {
    const facts: LeagueChainFacts = { 101: fact("101", "101", "2026", "102") };
    expect(buildLeagueChainIndex([lg("102", "101")], facts, true).leagues.get("102")?.members).toEqual(["102", "101"]);
  });
});

describe("rehomeLeagueRows", () => {
  const facts: LeagueChainFacts = { 101: fact("101", "100", "2026", "100"), 100: fact("100", "100", "2025", null) };
  const index = buildLeagueChainIndex([lg("102", "101"), lg("201", null)], facts, true);

  it("puts rows saved under any season on the league as it is now and leaves other leagues alone", () => {
    const rows = [{ league_id: "101", v: 1 }, { league_id: "201", v: 2 }, { league_id: "999", v: 3 }, { league_id: "100", v: 4 }];
    expect(rehomeLeagueRows(rows, index)).toEqual([
      { league_id: "102", v: 1 }, { league_id: "201", v: 2 }, { league_id: "999", v: 3 }, { league_id: "102", v: 4 },
    ]);
    expect(rows[0].league_id).toBe("101"); // the saved rows are not changed
  });

  it("orders oldest season first when asked, so the newest row wins a map", () => {
    const rows = [{ league_id: "102", amount: "new" }, { league_id: "100", amount: "oldest" }, { league_id: "101", amount: "old" }];
    const map: Record<string, string> = {};
    rehomeLeagueRows(rows, index, { oldestFirst: true }).forEach((r) => { map[r.league_id] = r.amount; });
    expect(map).toEqual({ 102: "new" });
    // Only last season's row exists (nothing saved since the renewal): it shows.
    const carried: Record<string, string> = {};
    rehomeLeagueRows([{ league_id: "101", amount: "old" }], index, { oldestFirst: true }).forEach((r) => { carried[r.league_id] = r.amount; });
    expect(carried).toEqual({ 102: "old" });
  });

  it("re-keys another field", () => {
    expect(rehomeLeagueRows([{ leagueId: "101" }], index, { field: "leagueId" })).toEqual([{ leagueId: "102" }]);
  });

  it("passes everything through with no leagues loaded", () => {
    const rows = [{ league_id: "101" }];
    expect(rehomeLeagueRows(rows, buildLeagueChainIndex([], {}, true))).toEqual(rows);
  });
});

describe("pickSeasonWindow with the league's own season", () => {
  const first = Number(YEARS[0]);
  it("starts a renewed league's picks at its own season, not the season just drafted", () => {
    // Renewed in January or February: the league is a season ahead and its draft list has no record
    // of the draft just finished (that sits under last season's league id).
    const drafts = [{ season: String(first + 1), status: "pre_draft", settings: { rounds: 4 } }] as unknown as SleeperDraft[];
    expect(pickSeasonWindow(drafts, String(first + 1))).toEqual([String(first + 1), String(first + 2), String(first + 3)]);
    // The same league before the fix: phantom picks for the season just drafted.
    expect(pickSeasonWindow(drafts)[0]).toBe(String(first));
  });

  it("changes nothing for a league of the current season", () => {
    const drafts = [{ season: String(first), status: "complete", settings: { rounds: 4 } }] as unknown as SleeperDraft[];
    expect(pickSeasonWindow(drafts, String(first))).toEqual(pickSeasonWindow(drafts));
  });
});
