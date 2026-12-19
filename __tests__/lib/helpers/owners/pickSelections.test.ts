// What a traded pick became (2026-12-19): a pick whose rookie draft is over is graded as the player taken with it.

import { describe, it, expect } from "vitest";
import { buildOwnerBook, type OwnerBookInput, type OwnerLeagueInput, type OwnerTrade, type OwnerTradePick } from "../../../../lib/helpers/owners/ownerBook";
import { draftsToRead, isSelectionList, pickPlayerLookup, trimSelections, type DraftSelection } from "../../../../lib/helpers/owners/pickSelections";
import { overviewLeagues } from "../../../../lib/helpers/owners/ownerBookInput";
import { tradeResult } from "../../../../lib/helpers/owners/tradeResults";
import type { LeagueOverviewEntry, SleeperDraft, SleeperLeague, SleeperRoster } from "../../../../lib/types";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 1, 12);

const draft = (over: Partial<SleeperDraft>): SleeperDraft => ({
  draft_id: "d26", league_id: "L1", season: "2026", status: "complete", settings: { rounds: 4 },
  slot_to_roster_id: { "1": 3, "2": 1, "3": 2 }, draft_order: null, ...over,
} as unknown as SleeperDraft);
const entry = (leagueId: string, drafts: SleeperDraft[]): LeagueOverviewEntry => ({
  league: { league_id: leagueId, name: leagueId, season: "2026" } as unknown as SleeperLeague,
  rosters: [1, 2, 3].map((roster_id) => ({ roster_id, owner_id: `o${roster_id}`, players: [] }) as unknown as SleeperRoster),
  picks: [], userMap: {}, drafts,
});
const pick = (season: string, round: number, rosterId: number, to: number, from: number): OwnerTradePick => ({
  season, round, roster_id: rosterId, owner_id: to, previous_owner_id: from,
});
const tradeOf = (leagueId: string, daysAgo: number, rosters: number[], adds: Record<string, number>, picks: OwnerTradePick[]): OwnerTrade => ({
  leagueId, at: NOW - daysAgo * DAY, rosters, adds, drops: {}, picks, creator: null,
});

// Round 2: the board's third column (roster 2's own pick) took "bell".
const selections = new Map<string, DraftSelection[]>([["d26", [[1, 1, "stud"], [2, 3, "bell"], [2, 1, "bust"]]]]);

describe("draftsToRead", () => {
  const trades = [tradeOf("L1", 200, [1, 2], { hubbard: 2 }, [pick("2026", 2, 2, 1, 2)])];

  it("is the league's finished rookie draft of a season a traded pick names", () => {
    const got = draftsToRead({ L1: entry("L1", [draft({})]), L2: entry("L2", [draft({ draft_id: "other", league_id: "L2" })]) }, trades);
    expect(got.map((d) => [d.leagueId, d.season, d.draftId])).toEqual([["L1", "2026", "d26"]]);
    expect([...got[0].slotRoster]).toEqual([[1, 3], [2, 1], [3, 2]]);
  });

  it("leaves out a startup, a draft still going, and a season no traded pick names", () => {
    const drafts = [
      draft({ draft_id: "startup", settings: { rounds: 28 } as SleeperDraft["settings"] }),
      draft({ draft_id: "live", season: "2027", status: "drafting" }),
      draft({ draft_id: "d25", season: "2025" }),
    ];
    expect(draftsToRead({ L1: entry("L1", drafts) }, [tradeOf("L1", 200, [1, 2], {}, [pick("2026", 2, 2, 1, 2), pick("2027", 1, 1, 2, 1)])])).toEqual([]);
  });

  it("leaves a season with two rookie-sized drafts alone: which one a pick belongs to can't be told", () => {
    expect(draftsToRead({ L1: entry("L1", [draft({}), draft({ draft_id: "second" })]) }, trades)).toEqual([]);
  });

  it("leaves out a draft whose order can't be read", () => {
    expect(draftsToRead({ L1: entry("L1", [draft({ slot_to_roster_id: {} as SleeperDraft["slot_to_roster_id"] })]) }, trades)).toEqual([]);
  });
});

describe("trimSelections and what is kept on the device", () => {
  it("keeps the round, the board column and the player of each selection that names one", () => {
    expect(trimSelections([
      { round: 1, draft_slot: 4, player_id: "a" }, { round: 2, draft_slot: 1, player_id: "" }, { round: 0, draft_slot: 1, player_id: "b" },
    ])).toEqual([[1, 4, "a"]]);
    expect(trimSelections(null)).toEqual([]);
  });
  it("reads a stored list back only when every row is [round, column, player]", () => {
    expect(isSelectionList([[1, 4, "a"], [2, 1, "b"]])).toBe(true);
    expect(isSelectionList([])).toBe(true);
    expect(isSelectionList([[1, 4]])).toBe(false);
    expect(isSelectionList([[1, "4", "a"]])).toBe(false);
    expect(isSelectionList({})).toBe(false);
  });
});

describe("pickPlayerLookup", () => {
  const drafts = draftsToRead({ L1: entry("L1", [draft({})]) }, [tradeOf("L1", 200, [1, 2], {}, [pick("2026", 2, 2, 1, 2)])]);
  const lookup = pickPlayerLookup(drafts, selections);

  it("finds the player by the pick's season, round and the roster it first belonged to", () => {
    expect(lookup(pick("2026", 2, 2, 1, 2), "L1")).toBe("bell");
    expect(lookup(pick("2026", 2, 3, 1, 3), "L1")).toBe("bust");
    expect(lookup(pick("2026", 1, 3, 1, 3), "L1")).toBe("stud");
  });

  it("is null for a pick still to be used, another league's pick, and a draft not read yet", () => {
    expect(lookup(pick("2027", 2, 2, 1, 2), "L1")).toBeNull();
    expect(lookup(pick("2026", 2, 2, 1, 2), "L2")).toBeNull();
    expect(lookup(pick("2026", 3, 2, 1, 2), "L1")).toBeNull();
    expect(pickPlayerLookup(drafts, new Map())(pick("2026", 2, 2, 1, 2), "L1")).toBeNull();
  });
});

describe("a trade graded on who the pick became", () => {
  const values: Record<string, number> = { hubbard: 3000, bell: 4500, vet: 2000, stud: 9000 };
  const playerValue = (id: string) => values[id] ?? 0;
  // Roster 1 gave Hubbard to roster 2 for roster 2's 2026 second.
  const hubbardForSecond = tradeOf("L1", 200, [1, 2], { hubbard: 2 }, [pick("2026", 2, 2, 1, 2)]);

  it("reads the player's value today in place of the pick's price", () => {
    const asPick = tradeResult(hubbardForSecond, { now: NOW, playerValue, pickValue: () => 1500 })!;
    expect(asPick.sides.get(1)).toMatchObject({ got: 1500, gave: 3000, grade: "F" });
    const asPlayer = tradeResult(hubbardForSecond, { now: NOW, playerValue, pickValue: () => 1500, pickPlayer: () => "bell" })!;
    expect(asPlayer.sides.get(1)).toMatchObject({ got: 4500, gave: 3000, grade: "A" });
    expect(asPlayer.sides.get(2)).toMatchObject({ got: 3000, gave: 4500, grade: "F" });
  });

  it("still prices a pick as a pick while nobody has been taken with it", () => {
    const r = tradeResult(hubbardForSecond, { now: NOW, playerValue, pickValue: () => 1500, pickPlayer: () => null })!;
    expect(r.sides.get(1)!.got).toBe(1500);
  });

  it("counts a player worth nothing today as nothing", () => {
    const r = tradeResult(hubbardForSecond, { now: NOW, playerValue, pickValue: () => 1500, pickPlayer: () => "nobody" })!;
    expect(r.sides.get(1)).toMatchObject({ got: 0, gave: 3000, grade: "F" });
  });

  it("through the book: a pick traded on before the draft is the same player in both trades, so it cancels over the record", () => {
    const leagues: OwnerLeagueInput[] = [{
      leagueId: "L1", name: "L1", startupEnd: 0, yearStart: NOW - 300 * DAY,
      rosters: [1, 2, 3].map((rosterId) => ({ rosterId, ownerId: `o${rosterId}`, players: [] })),
      names: { o1: "one", o2: "two", o3: "three" },
    }];
    const drafts = draftsToRead({ L1: entry("L1", [draft({})]) }, [hubbardForSecond]);
    // Roster 1 then sold the pick to roster 3 for a veteran; roster 3 took Bell with it.
    const flipped = tradeOf("L1", 180, [1, 3], { vet: 1 }, [pick("2026", 2, 2, 3, 1)]);
    const input: OwnerBookInput = {
      leagues, trades: [hubbardForSecond, flipped], now: NOW, players: {}, values, pickValue: () => 1500,
      pickPlayer: pickPlayerLookup(drafts, selections), detailLeagues: new Set(),
    };
    const one = buildOwnerBook(input).team("L1", 1)!.results;
    // Got Bell (4,500) for Hubbard, then gave Bell for the veteran: Hubbard out, the veteran in.
    expect([one.got, one.gave]).toEqual([4500 + 2000, 3000 + 4500]);
    expect(one.got - one.gave).toBe(2000 - 3000);
    expect(buildOwnerBook(input).team("L1", 3)!.results).toMatchObject({ graded: 1, got: 4500, gave: 2000 });
    // With no draft on hand the pick is priced as a pick, as before.
    expect(buildOwnerBook({ ...input, pickPlayer: undefined }).team("L1", 3)!.results).toMatchObject({ got: 1500, gave: 2000 });
  });
});

describe("the league year", () => {
  it("is read off the league's Sleeper id, and is 0 for an id that doesn't say", () => {
    const made = Date.UTC(2026, 2, 10);
    const id = String((BigInt(made - 1_454_362_509_300) << BigInt(22)) + BigInt(7));
    const [a, b] = overviewLeagues({
      a: { ...entry(id, []), league: { league_id: id, name: "A" } as unknown as SleeperLeague },
      b: entry("L1", []),
    });
    expect(a.yearStart).toBe(made);
    expect(b.yearStart).toBe(0);
  });
});
