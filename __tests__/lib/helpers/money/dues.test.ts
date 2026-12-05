import { describe, it, expect } from "vitest";
import {
  PICK_DUES_ANY_ROUND, PICK_DUES_ROUNDS, SELF_OWNER, dueReasonText, dueSeasons, duesSummary, leagueOfChain, leagueOwnerDues, ownerKey, owedSeasons,
  paidBookFromRows, paidFields, pickDuesLines, pickDuesRounds, seasonWords, tradedOwnPicks,
} from "@/lib/helpers/money/dues";
import { buildLeagueChainIndex } from "@/lib/leagueChain";
import type { SleeperLeague, SleeperRoster, SleeperTradedPick } from "@/lib/types";

// League dues (site revamp R11): who has paid, and what each owner owes by the league's own rules.

const league = (league_id: string, previous_league_id: string | null, season: string) => ({ league_id, previous_league_id, season }) as unknown as SleeperLeague;
const WINDOW = [2026, 2027, 2028, 2029];
const pick = (season: number, round: number, roster_id: number, owner_id: number): SleeperTradedPick =>
  ({ season: String(season), round, roster_id, owner_id, previous_owner_id: roster_id });
const roster = (roster_id: number, owner_id: string, co_owners: string[] | null = null) => ({ roster_id, owner_id, co_owners }) as unknown as SleeperRoster;

describe("paidBookFromRows", () => {
  // 102 is the 2027 season of the league whose chain began as 100.
  const index = buildLeagueChainIndex([league("102", "101", "2027")], {
    102: { leagueId: "102", chainId: "100", season: "2027", previousLeagueId: "101" },
    101: { leagueId: "101", chainId: "100", season: "2026", previousLeagueId: "100" },
    100: { leagueId: "100", chainId: "100", season: "2025", previousLeagueId: null },
  }, true);

  it("reads a chain id as the league the user is in now, whatever season it is", () => {
    expect(leagueOfChain(index, "100")).toBe("102");
    const book = paidBookFromRows([
      { chain_id: "100", season: 2026, owner_id: "me", paid: true },
      { chain_id: "100", season: 2027, owner_id: "me", paid: false },
      { chain_id: "100", season: 2026, owner_id: "o1", paid: true },
    ], index);
    expect(book).toEqual({ 102: { me: { 2026: true, 2027: false }, o1: { 2026: true } } });
  });

  it("keeps a row of a league that isn't in the list under its own id", () => {
    expect(paidBookFromRows([{ chain_id: "777", season: 2026, owner_id: "me", paid: true }], index)).toEqual({ 777: { me: { 2026: true } } });
  });

  it("lets the row saved last win when one league, owner and season was saved under two ids", () => {
    const rows = [
      { chain_id: "101", season: 2026, owner_id: "me", paid: true, updated_at: "2026-10-01T00:00:00Z" },
      { chain_id: "100", season: 2026, owner_id: "me", paid: false, updated_at: "2026-12-03T00:00:00Z" },
    ];
    expect(paidBookFromRows(rows, index)[102].me[2026]).toBe(false);
    expect(paidBookFromRows([...rows].reverse(), index)[102].me[2026]).toBe(false);
  });

  it("drops a row with no season, owner or league", () => {
    expect(paidBookFromRows([
      { chain_id: "100", season: Number.NaN, owner_id: "me", paid: true },
      { chain_id: "", season: 2026, owner_id: "me", paid: true },
      { chain_id: "100", season: 2026, owner_id: "", paid: true },
    ], index)).toEqual({});
  });
});

describe("paidFields / ownerKey", () => {
  it("turns seasons into the paid_<year> keys the Trade Finder reads", () => {
    expect(paidFields({ 2026: true, 2027: false })).toEqual({ paid_2026: true, paid_2027: false });
    expect(paidFields(undefined)).toEqual({});
  });

  it("keeps the account's own dues under one key", () => {
    expect(ownerKey("555", "555")).toBe(SELF_OWNER);
    expect(ownerKey(SELF_OWNER, null)).toBe(SELF_OWNER);
    expect(ownerKey("777", "555")).toBe("777");
    expect(ownerKey("777", null)).toBe("777");
  });
});

describe("tradedOwnPicks", () => {
  it("finds each roster's own 1st or 2nd that sits on another roster, for seasons after the league's", () => {
    const traded = tradedOwnPicks([
      pick(2029, 2, 1, 4),   // roster 1's own 2029 2nd, now roster 4's
      pick(2028, 1, 1, 2),   // and their 2028 1st
      pick(2027, 3, 1, 2),   // a 3rd: no dues
      pick(2026, 1, 1, 2),   // this season's: the season is due anyway
      pick(2028, 1, 3, 3),   // traded away and got back
      pick(2028, 2, 5, 1),   // roster 1 holds roster 5's 2nd: roster 5 owes, not roster 1
    ], 2026);
    expect(traded.get(1)).toEqual([{ season: 2028, round: 1, to: 2 }, { season: 2029, round: 2, to: 4 }]);
    expect(traded.get(3)).toBeUndefined();
    expect(traded.get(5)).toEqual([{ season: 2028, round: 2, to: 1 }]);
  });

  it("is empty with no picks", () => {
    expect(tradedOwnPicks(undefined, 2026).size).toBe(0);
    expect(tradedOwnPicks(null, 2026).size).toBe(0);
  });

  it("reads every round in a league the user doesn't run (the user, 2026-12-04: even a 4th)", () => {
    expect(pickDuesRounds(true)).toBe(PICK_DUES_ROUNDS);
    expect(pickDuesRounds(false)).toBe(PICK_DUES_ANY_ROUND);
    // A league never saved reads as one the user doesn't run.
    expect(pickDuesRounds(undefined)).toBe(PICK_DUES_ANY_ROUND);
    const picks = [pick(2028, 4, 1, 2), pick(2029, 3, 1, 2), pick(2028, 4, 5, 1)];
    expect(tradedOwnPicks(picks, 2026, pickDuesRounds(true)).get(1)).toBeUndefined();
    expect(tradedOwnPicks(picks, 2026, pickDuesRounds(false)).get(1)).toEqual([{ season: 2028, round: 4, to: 2 }, { season: 2029, round: 3, to: 2 }]);
    // Still only an owner's own pick: roster 1 holding roster 5's 4th owes nothing for it.
    expect(tradedOwnPicks(picks, 2026, pickDuesRounds(false)).get(5)).toEqual([{ season: 2028, round: 4, to: 1 }]);
  });
});

describe("dueSeasons", () => {
  it("is the season in play, alone, in a league with neither rule", () => {
    expect(dueSeasons({ leagueSeason: 2026, rules: { yearInAdvance: false, pickRule: false }, traded: [{ season: 2028, round: 1, to: 2 }], window: WINDOW }))
      .toEqual([{ season: 2026, why: [{ kind: "season" }] }]);
  });

  it("adds the season after where the league collects a year ahead", () => {
    expect(dueSeasons({ leagueSeason: 2026, rules: { yearInAdvance: true, pickRule: false }, window: WINDOW }).map((d) => d.season)).toEqual([2026, 2027]);
  });

  it("adds the season of a traded 1st or 2nd where the league has that rule (the user's 2029 2nd)", () => {
    const due = dueSeasons({ leagueSeason: 2026, rules: { yearInAdvance: true, pickRule: true }, traded: [{ season: 2029, round: 2, to: 4 }], window: WINDOW });
    expect(due.map((d) => d.season)).toEqual([2026, 2027, 2029]);
    expect(due[2].why).toEqual([{ kind: "pick", round: 2, to: 4 }]);
  });

  it("gives one season both reasons when a pick of the year ahead was traded", () => {
    const due = dueSeasons({ leagueSeason: 2026, rules: { yearInAdvance: true, pickRule: true }, traded: [{ season: 2027, round: 1, to: 2 }], window: WINDOW });
    expect(due).toEqual([
      { season: 2026, why: [{ kind: "season" }] },
      { season: 2027, why: [{ kind: "ahead" }, { kind: "pick", round: 1, to: 2 }] },
    ]);
  });

  it("counts only the seasons tracked", () => {
    // A league not yet renewed in January 2027: its 2026 season is behind the window.
    const due = dueSeasons({ leagueSeason: 2026, rules: { yearInAdvance: true, pickRule: true }, traded: [{ season: 2031, round: 1, to: 2 }], window: [2027, 2028, 2029, 2030] });
    expect(due.map((d) => d.season)).toEqual([2027]);
  });
});

describe("owedSeasons / duesSummary", () => {
  const due = dueSeasons({ leagueSeason: 2026, rules: { yearInAdvance: true, pickRule: true }, traded: [{ season: 2029, round: 2, to: 4 }], window: WINDOW });

  it("owes what is due and not marked paid", () => {
    expect(owedSeasons(due, { 2026: true }).map((d) => d.season)).toEqual([2027, 2029]);
    expect(owedSeasons(due, undefined).map((d) => d.season)).toEqual([2026, 2027, 2029]);
    expect(owedSeasons(due, { 2026: true, 2027: true, 2029: true })).toEqual([]);
    // A row kept after a box was unticked is not paid.
    expect(owedSeasons(due, { 2026: false }).map((d) => d.season)).toEqual([2026, 2027, 2029]);
  });

  it("says what is owed, or how far the owner is paid", () => {
    expect(duesSummary({ due, owed: owedSeasons(due, { 2026: true }), paid: [2026] })).toEqual({ owes: true, text: "Owes 2027 and 2029" });
    const one = dueSeasons({ leagueSeason: 2026, rules: { yearInAdvance: false, pickRule: false }, window: WINDOW });
    expect(duesSummary({ due: one, owed: [], paid: [2026] })).toEqual({ owes: false, text: "Paid 2026" });
    expect(duesSummary({ due: one, owed: [], paid: [2026, 2027, 2029] })).toEqual({ owes: false, text: "Paid through 2027" });
    expect(duesSummary({ due: [], owed: [], paid: [] })).toEqual({ owes: false, text: "Nothing due" });
  });
});

describe("leagueOwnerDues", () => {
  const rosters = [roster(2, "o2"), roster(1, "me"), roster(3, "o3"), roster(4, "")];
  const input = {
    leagueSeason: 2026, rosters,
    tradedPicks: [pick(2029, 2, 2, 3), pick(2028, 1, 1, 3)],
    names: { me: "Me", o2: "Sam", o3: "Alex" },
    rules: { yearInAdvance: true, pickRule: true },
    paid: { [SELF_OWNER]: { 2026: true, 2027: true }, o2: { 2026: true, 2027: true }, o3: { 2026: true } },
    window: WINDOW, myUserId: "me",
  };

  it("lists every owned team in roster order with what it owes", () => {
    const owners = leagueOwnerDues(input);
    expect(owners.map((o) => o.rosterId)).toEqual([1, 2, 3]); // the team with no owner is left out
    const [mine, sam, alex] = owners;
    expect(mine).toMatchObject({ key: SELF_OWNER, mine: true, name: "Me", paid: [2026, 2027] });
    expect(mine.owed.map((d) => d.season)).toEqual([2028]); // the user's own traded 2028 1st
    expect(sam.owed.map((d) => d.season)).toEqual([2029]);
    expect(alex.owed.map((d) => d.season)).toEqual([2027]); // a year ahead, not paid
  });

  it("reads the account's own dues under one key when it is a co-owner", () => {
    const owners = leagueOwnerDues({ ...input, rosters: [roster(1, "partner", ["me"])], names: { partner: "Partner" } });
    expect(owners[0]).toMatchObject({ key: SELF_OWNER, mine: true });
  });

  it("writes a traded pick's dues the way the user asked to read them", () => {
    const [mine, sam, alex] = leagueOwnerDues(input);
    expect(pickDuesLines(sam)).toEqual(["Sam traded their 2029 2nd-round pick: owes 2029 dues"]);
    expect(pickDuesLines(mine)).toEqual(["You traded your 2028 1st-round pick: you owe 2028 dues"]);
    expect(pickDuesLines(alex)).toEqual([]); // owes a year ahead, no pick behind it
  });

  it("owes a traded 4th's season only where the rule reads every round", () => {
    const late = { ...input, tradedPicks: [pick(2029, 4, 1, 3)] };
    expect(leagueOwnerDues(late)[0].owed.map((d) => d.season)).toEqual([]);
    const [mine] = leagueOwnerDues({ ...late, rules: { ...late.rules, pickRounds: pickDuesRounds(false) } });
    expect(mine.owed.map((d) => d.season)).toEqual([2029]);
    expect(pickDuesLines(mine)).toEqual(["You traded your 2029 4th-round pick: you owe 2029 dues"]);
  });

  it("drops the pick line once the season is marked paid", () => {
    const owners = leagueOwnerDues({ ...input, paid: { ...input.paid, o2: { 2026: true, 2027: true, 2029: true } } });
    expect(pickDuesLines(owners[1])).toEqual([]);
    expect(owners[1].owed).toEqual([]);
  });
});

describe("how it reads", () => {
  it("joins seasons", () => {
    expect(seasonWords([2027])).toBe("2027");
    expect(seasonWords([2027, 2028])).toBe("2027 and 2028");
    expect(seasonWords([2027, 2028, 2029])).toBe("2027, 2028 and 2029");
  });

  it("says why a season is due", () => {
    expect(dueReasonText({ season: 2026, why: [{ kind: "season" }] })).toBe("the season in play");
    expect(dueReasonText({ season: 2027, why: [{ kind: "ahead" }, { kind: "pick", round: 1, to: 2 }] }, "your")).toBe("paid a year ahead here, traded your 2027 1st");
    expect(dueReasonText({ season: 2029, why: [{ kind: "pick", round: 1, to: 2 }, { kind: "pick", round: 2, to: 3 }] })).toBe("traded their 2029 1st and 2nd");
  });
});
