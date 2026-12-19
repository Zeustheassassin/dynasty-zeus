import { describe, it, expect } from "vitest";
import { archivedAfterRead, archivedMark, sameIds, withoutArchived } from "@/lib/leagueArchive";

// The user, 12/19: "Sleeper doesnt let you leave a league after scoring has begun so the only way you 'leave the
// league' is by archiving it ... Is there anyway that this app can pick up that tag". Sleeper keeps the mark on each
// league's member list (metadata.archived "on" | "off"); an archived league is out of the app's league list.

const member = (user_id: string, archived?: string): { user_id: string; metadata: Record<string, string> } =>
  ({ user_id, metadata: archived == null ? { team_name: "T" } : { archived, team_name: "T" } });
const league = (league_id: string, previous_league_id: string | null = null) => ({ league_id, previous_league_id });

describe("archivedMark", () => {
  it("reads the member's own mark off the league's user list", () => {
    const users = [member("1", "off"), member("2", "on"), member("3")];
    expect(archivedMark(users, "2")).toBe(true);
    expect(archivedMark(users, "1")).toBe(false);
    // No mark at all is a league that isn't archived.
    expect(archivedMark(users, "3")).toBe(false);
    expect(archivedMark([{ user_id: "4" }], "4")).toBe(false);
  });

  it("doesn't say when the list couldn't be read or the member isn't on it", () => {
    expect(archivedMark(null, "2")).toBeNull();
    expect(archivedMark(undefined, "2")).toBeNull();
    // sleeperApi.getLeagueUsers answers an empty list for a failed read.
    expect(archivedMark([], "2")).toBeNull();
    expect(archivedMark([member("1", "on")], "2")).toBeNull();
  });
});

describe("archivedAfterRead", () => {
  const listed = [league("30"), league("10"), league("20")];

  it("is each listed league by its mark, sorted", () => {
    const marks = new Map<string, boolean | null>([["30", true], ["10", true], ["20", false]]);
    expect(archivedAfterRead(listed, marks, [])).toEqual(["10", "30"]);
  });

  it("a league brought back in Sleeper comes back, whatever was held", () => {
    const marks = new Map<string, boolean | null>([["10", false], ["20", false], ["30", false]]);
    expect(archivedAfterRead(listed, marks, ["10", "30"])).toEqual([]);
  });

  it("a league whose mark couldn't be read keeps what was held for it", () => {
    const marks = new Map<string, boolean | null>([["10", null], ["20", null], ["30", true]]);
    expect(archivedAfterRead(listed, marks, ["10"])).toEqual(["10", "30"]);
    // Before any read (no marks at all) the held list stands.
    expect(archivedAfterRead(listed, new Map(), ["20"])).toEqual(["20"]);
  });

  it("a held league that is no longer listed drops out", () => {
    expect(archivedAfterRead(listed, new Map(), ["10", "99"])).toEqual(["10"]);
  });

  it("an unread renewed league keeps what was held for the season it renewed from, until its own mark is read", () => {
    const renewed = [league("77", "10"), league("20")];
    expect(archivedAfterRead(renewed, new Map(), ["10"])).toEqual(["77"]);
    expect(archivedAfterRead(renewed, new Map([["77", false]]), ["10"])).toEqual([]);
  });
});

describe("withoutArchived", () => {
  const leagues = [league("10"), league("20"), league("30")];

  it("drops the archived leagues and keeps the order", () => {
    expect(withoutArchived(leagues, new Set(["20"])).map((l) => l.league_id)).toEqual(["10", "30"]);
    expect(withoutArchived(leagues, ["10", "30"]).map((l) => l.league_id)).toEqual(["20"]);
  });

  it("hands the same list back when none of it is archived", () => {
    expect(withoutArchived(leagues, new Set())).toBe(leagues);
    expect(withoutArchived(leagues, null)).toBe(leagues);
    expect(withoutArchived(leagues, undefined)).toBe(leagues);
    expect(withoutArchived(leagues, new Set(["99"]))).toBe(leagues);
  });
});

describe("sameIds", () => {
  it("compares two sorted lists", () => {
    expect(sameIds(["1", "2"], ["1", "2"])).toBe(true);
    expect(sameIds(["1", "2"], ["1"])).toBe(false);
    expect(sameIds(["1", "2"], ["1", "3"])).toBe(false);
    expect(sameIds([], [])).toBe(true);
  });
});
