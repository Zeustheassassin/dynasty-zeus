import { describe, it, expect } from "vitest";
import { moneyActions, type MoneyActionsInput } from "@/lib/helpers/money/moneyTodo";
import { leagueMoneyViews, owedTotals, winningsSeasons, type MoneySettings } from "@/lib/helpers/money/view";
import { SELF_OWNER, type PaidBook } from "@/lib/helpers/money/dues";
import type { LeagueMgmtData, LeagueOverviewEntry, SleeperLeague, SleeperRoster, SleeperTradedPick } from "@/lib/types";

// Money and commissioner chores on the To-Do list, and the Management screen's read of each league (site revamp R11).

const WINDOW = [2026, 2027, 2028, 2029];
const league = (league_id: string, name: string, display_order: number) => ({ league_id, name, season: "2026", display_order, total_rosters: 3 }) as unknown as SleeperLeague;
const roster = (roster_id: number, owner_id: string) => ({ roster_id, owner_id, co_owners: null }) as unknown as SleeperRoster;
const pick = (season: number, round: number, roster_id: number, owner_id: number): SleeperTradedPick =>
  ({ season: String(season), round, roster_id, owner_id, previous_owner_id: roster_id });
const row = (over: Partial<MoneySettings> = {}) => ({ commissioner: false, year_in_advance: false, picks_traded: true, offseason_budget: false, amount: "25", commitment_status: "", ...over });

const L1 = league("L1", "Run By Me", 0);
const L2 = league("L2", "Just A Member", 1);
const overview = {
  L1: { league: L1, rosters: [roster(1, "me"), roster(2, "o2"), roster(3, "o3")], picks: [], userMap: { me: "Me", o2: "Sam", o3: "Alex" }, tradedPicks: [pick(2029, 2, 2, 3)] },
  L2: { league: L2, rosters: [roster(1, "x1"), roster(2, "me")], picks: [], userMap: { me: "Me", x1: "Pat" }, tradedPicks: [pick(2028, 1, 2, 1)] },
} as unknown as Record<string, LeagueOverviewEntry>;
const mgmt = { L1: row({ commissioner: true, year_in_advance: true }), L2: row() } as unknown as LeagueMgmtData;
const paid: PaidBook = {
  L1: { [SELF_OWNER]: { 2026: true, 2027: true }, o2: { 2026: true, 2027: true }, o3: { 2026: true } },
  L2: { [SELF_OWNER]: { 2026: true } },
};
const input: MoneyActionsInput = { leagues: [L1, L2], leagueOverviewData: overview, mgmt, paid, window: WINDOW, myUserId: "me" };

describe("moneyActions", () => {
  it("lists the user's own dues owed, with the traded pick behind a far season", () => {
    const mine = moneyActions(input).filter((i) => i.kind === "myDues");
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ key: "myDues:L2:2028", leagueId: "L2", screen: "MY_MONEY", title: "You owe 2028 dues" });
    expect(mine[0].detail).toContain("$25 a season");
    expect(mine[0].detail).toContain("2028: traded your 2028 1st");
  });

  it("counts a traded pick of any round in a league the user doesn't run, and only a 1st or 2nd in one they do", () => {
    const late = {
      ...overview,
      L1: { ...overview.L1, tradedPicks: [pick(2029, 4, 1, 3)] },
      L2: { ...overview.L2, tradedPicks: [pick(2029, 4, 2, 1)] },
    } as unknown as Record<string, LeagueOverviewEntry>;
    const mine = moneyActions({ ...input, leagueOverviewData: late }).filter((i) => i.kind === "myDues");
    expect(mine.map((i) => i.key)).toEqual(["myDues:L2:2029"]);
    expect(mine[0].detail).toContain("2029: traded your 2029 4th");
    const views = leagueMoneyViews({
      leagues: [L1, L2], settings: mgmt, defaults: row(), paid, winnings: {}, leagueOverviewData: late, window: WINDOW, myUserId: "me",
    });
    expect(views.find((v) => v.leagueId === "L1")!.owed.map((d) => d.season)).toEqual([]);
    expect(views.find((v) => v.leagueId === "L2")!.owed.map((d) => d.season)).toEqual([2029]);
  });

  it("names who owes in a league the user runs, and only there", () => {
    const comm = moneyActions(input).filter((i) => i.kind === "commDues");
    expect(comm).toHaveLength(1);
    expect(comm[0]).toMatchObject({ leagueId: "L1", screen: "COMMISSIONER", title: "2 owners owe dues", key: "commDues:L1:2027-2029:o2" });
    expect(comm[0].detail).toBe("Sam 2029 (traded their 2029 2nd) · Alex 2027");
  });

  it("says nothing once everything due is marked paid", () => {
    const allPaid: PaidBook = {
      L1: { [SELF_OWNER]: { 2026: true, 2027: true }, o2: { 2026: true, 2027: true, 2029: true }, o3: { 2026: true, 2027: true } },
      L2: { [SELF_OWNER]: { 2026: true, 2028: true } },
    };
    expect(moneyActions({ ...input, paid: allPaid })).toEqual([]);
  });

  it("doesn't nag in a league never filled in, a free league, or one whose rosters haven't loaded", () => {
    expect(moneyActions({ ...input, mgmt: {} as LeagueMgmtData })).toEqual([]);
    const free = { L1: row({ commissioner: true, year_in_advance: true, amount: "0" }), L2: row({ amount: "" }) } as unknown as LeagueMgmtData;
    expect(moneyActions({ ...input, mgmt: free })).toEqual([]);
    expect(moneyActions({ ...input, leagueOverviewData: {} })).toEqual([]);
  });

  it("flags owners who left a starter out last week, in a league the user runs", () => {
    const lineupWeeks = [
      { leagueId: "L1", season: "2026", week: 12, marks: [{ r: 1, o: "me", s: 9, d: 1, u: 1 }, { r: 2, o: "o2", s: 9, d: 2, u: 2 }, { r: 3, o: "o3", s: 9, d: 1, u: 0 }] },
      { leagueId: "L1", season: "2026", week: 11, marks: [{ r: 3, o: "o3", s: 9, d: 1, u: 1 }] },
      { leagueId: "L2", season: "2026", week: 12, marks: [{ r: 1, o: "x1", s: 9, d: 1, u: 1 }] },
    ];
    const items = moneyActions({ ...input, lineupWeeks, nflWeek: 13 }).filter((i) => i.kind === "commLineup");
    expect(items).toHaveLength(1); // the user's own team and a league they don't run are left out
    expect(items[0]).toMatchObject({ key: "commLineup:L1:2026:12", title: "Week 12: 1 owner left a starter out", screen: "COMMISSIONER" });
    expect(items[0].detail).toContain("Sam (2 slots)");
    // Nothing outside the season, and nothing for a week that hasn't been read yet.
    expect(moneyActions({ ...input, lineupWeeks, nflWeek: 0 }).filter((i) => i.kind === "commLineup")).toEqual([]);
    expect(moneyActions({ ...input, lineupWeeks, nflWeek: 14 }).filter((i) => i.kind === "commLineup")).toEqual([]);
  });

  it("carries no deadline and no players, so Done hides it and By league lists it", () => {
    for (const item of moneyActions(input)) {
      expect(item).toMatchObject({ deadline: null, expiresAt: null, playerIds: [], asOf: null });
      expect(item.leagueName).toBeTruthy();
    }
  });
});

describe("leagueMoneyViews", () => {
  const DEFAULTS = row({ amount: "" });
  const views = () => leagueMoneyViews({
    leagues: [L2, L1], settings: mgmt, defaults: DEFAULTS, paid,
    winnings: { L1: { 2026: { winnings: 60 }, 2025: { winnings: 0 } } },
    leagueOverviewData: overview, window: WINDOW, myUserId: "me",
  });

  it("lists leagues in Sleeper order with what the user owes and the net so far", () => {
    const [first, second] = views();
    expect(first.leagueId).toBe("L1");
    expect(first).toMatchObject({ runs: true, amount: 25, saved: true, season: 2026 });
    expect(first.due.map((d) => d.season)).toEqual([2026, 2027]);
    expect(first.owed).toEqual([]);
    // 2026 and 2027 paid at $25, $60 won in 2026, $0 in 2025 (not marked paid, so no dues counted).
    expect(first.lines).toEqual([
      { leagueId: "L1", season: 2027, dues: 25, winnings: null },
      { leagueId: "L1", season: 2026, dues: 25, winnings: 60 },
      { leagueId: "L1", season: 2025, dues: 0, winnings: 0 },
    ]);
    expect(first.net).toBe(10);
    expect(second.owed.map((d) => d.season)).toEqual([2028]);
    expect(owedTotals([first, second])).toEqual({ leagues: 1, seasons: 1, dollars: 25 });
  });

  // The user, 12/19: "if i archived it already i am out of contention and wont win any money and also wont pay in
  // any money". Dues already marked paid there were still spent, so they stay on record.
  it("a league archived in Sleeper owes nothing, keeps what was paid and won, and reads a paid season as $0 won", () => {
    const [view] = leagueMoneyViews({
      leagues: [L1], settings: mgmt, defaults: DEFAULTS, paid,
      winnings: { L1: { 2025: { winnings: 40 } } },
      // Its rosters aren't loaded once it is out of the league list.
      leagueOverviewData: {}, window: WINDOW, myUserId: "me", archived: true,
    });
    expect(view.archived).toBe(true);
    expect(view.due).toEqual([]);
    expect(view.owed).toEqual([]);
    expect(view.owners).toBeNull();
    expect(owedTotals([view])).toEqual({ leagues: 0, seasons: 0, dollars: 0 });
    // 2026 and 2027 were paid: counted, and won $0 rather than "not entered". 2025's typed winnings stand.
    expect(view.lines).toEqual([
      { leagueId: "L1", season: 2027, dues: 25, winnings: 0 },
      { leagueId: "L1", season: 2026, dues: 25, winnings: 0 },
      { leagueId: "L1", season: 2025, dues: 0, winnings: 40 },
    ]);
    expect(view.net).toBe(-10);
    // The same league while he is still in it: this season is due, and its winnings are still to be entered.
    const [active] = leagueMoneyViews({ leagues: [L1], settings: mgmt, defaults: DEFAULTS, paid, winnings: {}, leagueOverviewData: {}, window: WINDOW, myUserId: "me" });
    expect(active.archived).toBe(false);
    expect(active.due.map((d) => d.season)).toEqual([2026, 2027]);
    expect(active.lines[1]).toEqual({ leagueId: "L1", season: 2026, dues: 25, winnings: null });
  });

  it("an archived league's unpaid season is not owed and makes no line", () => {
    const [view] = leagueMoneyViews({ leagues: [L2], settings: mgmt, defaults: DEFAULTS, paid: {}, winnings: {}, leagueOverviewData: overview, window: WINDOW, myUserId: "me", archived: true });
    expect(view.owed).toEqual([]);
    expect(view.lines).toEqual([]);
    expect(view.owners?.every((o) => o.due.length === 0 && o.owed.length === 0)).toBe(true);
  });

  it("uses the defaults for a league never saved, where nothing reads as owed until its dues are entered", () => {
    const [view] = leagueMoneyViews({ leagues: [L2], settings: {}, defaults: DEFAULTS, paid: {}, winnings: {}, leagueOverviewData: {}, window: WINDOW, myUserId: "me" });
    expect(view).toMatchObject({ saved: false, amount: null, owners: null, runs: false });
    expect(view.settings.picks_traded).toBe(true);
    expect(view.owed).toEqual([]);
    expect(owedTotals([view])).toEqual({ leagues: 0, seasons: 0, dollars: 0 });
  });

  it("knows the season in play is due before the rosters have loaded", () => {
    const [view] = leagueMoneyViews({ leagues: [L2], settings: mgmt, defaults: DEFAULTS, paid: {}, winnings: {}, leagueOverviewData: {}, window: WINDOW, myUserId: "me" });
    expect(view.owners).toBeNull();
    expect(view.owed.map((d) => d.season)).toEqual([2026]); // the traded 2028 1st joins once the rosters are in
  });

  it("owes nothing in a free league", () => {
    const free = { L1: row({ commissioner: true, year_in_advance: true, amount: "0" }) } as unknown as LeagueMgmtData;
    const [view] = leagueMoneyViews({ leagues: [L1], settings: free, defaults: DEFAULTS, paid: {}, winnings: {}, leagueOverviewData: overview, window: WINDOW, myUserId: "me" });
    expect(view.due).toEqual([]);
    expect(view.owed).toEqual([]);
    expect(view.owners?.every((o) => o.owed.length === 0)).toBe(true);
  });
});

describe("winningsSeasons", () => {
  it("lists every season of the league the app knows, newest first", () => {
    expect(winningsSeasons(2026, 3, [])).toEqual([2026, 2025, 2024]);
    expect(winningsSeasons(2026, 1, [2023, 2027])).toEqual([2026, 2023]); // a later season has no winnings yet
    expect(winningsSeasons(2026, 12, [], 4)).toEqual([2026, 2025, 2024, 2023]);
  });
});
