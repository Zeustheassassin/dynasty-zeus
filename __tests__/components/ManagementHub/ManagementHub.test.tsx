// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, within, waitFor, cleanup } from "@testing-library/react";

// The Management screen (site revamp R11): My money and Commissioner, on made-up leagues.

vi.mock("@/lib/supabaseclient", () => ({ supabase: {} }));
const standings = vi.hoisted(() => ({ byLeague: {} as Record<string, unknown> }));
vi.mock("@/hooks/useSeasonStandings", () => ({
  useSeasonStandings: (ids: readonly string[]) => Object.fromEntries(ids.map((id) => [id, standings.byLeague[id] ?? null])),
}));

import ManagementHub from "@/components/ManagementHub";
import { publishLeagueChainIndex } from "@/hooks/useLeagueChain";
import { buildLeagueChainIndex } from "@/lib/leagueChain";
import type { PaymentsStatus } from "@/hooks/useManagementState";
import type { PaidBook } from "@/lib/helpers/money/dues";
import type { LeagueMgmtData, LeagueOverviewEntry, SleeperLeague, SleeperRoster, SleeperUser } from "@/lib/types";

// The screen tracks this calendar year and the three after it.
const Y = new Date().getFullYear();
const league = (league_id: string, name: string, display_order: number) =>
  ({ league_id, name, season: String(Y), display_order, total_rosters: 3, status: "in_season", previous_league_id: null }) as unknown as SleeperLeague;
const roster = (roster_id: number, owner_id: string) => ({ roster_id, owner_id, co_owners: null }) as unknown as SleeperRoster;
const RUN = league("L1", "Run By Me", 0);
const MEMBER = league("L2", "Just A Member", 1);
const leagues = [RUN, MEMBER];
const overview = {
  L1: {
    league: RUN, rosters: [roster(1, "me"), roster(2, "o2"), roster(3, "o3")], picks: [], userMap: { me: "Me", o2: "Sam", o3: "Alex" },
    // Sam's own 2nd three seasons out now sits on Alex's roster.
    tradedPicks: [{ season: String(Y + 3), round: 2, roster_id: 2, owner_id: 3, previous_owner_id: 2 }],
  },
  L2: { league: MEMBER, rosters: [roster(1, "x1"), roster(2, "me")], picks: [], userMap: { me: "Me", x1: "Pat" }, tradedPicks: [] },
} as unknown as Record<string, LeagueOverviewEntry>;
const row = (over: Record<string, unknown> = {}) => ({ commissioner: false, year_in_advance: false, picks_traded: true, offseason_budget: false, amount: "25", commitment_status: "", ...over });
const mgmt = { L1: row({ commissioner: true, year_in_advance: true }), L2: row() } as unknown as LeagueMgmtData;
const paid = (): PaidBook => ({
  L1: { me: { [Y]: true, [Y + 1]: true }, o2: { [Y]: true, [Y + 1]: true }, o3: { [Y]: true } },
  L2: { me: {} },
});

const api = {
  saveLeagueSettings: vi.fn(async () => true), setPaid: vi.fn(async () => true), savePayoutRules: vi.fn(async () => true),
  saveWinnings: vi.fn(async () => true), savePayoutMark: vi.fn(async () => true), saveLeagueBylaws: vi.fn(), saveLeagueSafeLink: vi.fn(async () => true),
};
const setTab = vi.fn();
const setOpen = vi.fn();

function show(over: Partial<Parameters<typeof ManagementHub>[0]> = {}) {
  return render(
    <ManagementHub
      mgmtHubTab="MY_MONEY" setMgmtHubTab={setTab} openLeagueId={null} setOpenLeagueId={setOpen}
      user={{ user_id: "me" } as SleeperUser} leagues={leagues} leagueOverviewData={overview} leagueOverviewLoaded
      leagueMgmtData={mgmt} paidBook={paid()} paymentsStatus={"ready" as PaymentsStatus} payoutRules={{}} seasonMoney={{}}
      leagueBylaws={{}} leagueSafeLinks={{}} {...api} {...over}
    />,
  );
}

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockClear());
  setTab.mockClear();
  setOpen.mockClear();
  standings.byLeague = {};
  publishLeagueChainIndex(buildLeagueChainIndex(leagues, {
    L1: { leagueId: "L1", chainId: "L1", season: String(Y), previousLeagueId: null },
    L2: { leagueId: "L2", chainId: "L2", season: String(Y), previousLeagueId: null },
  }, true));
});

afterEach(cleanup);

describe("My money", () => {
  it("says what is owed and lists every league in Sleeper order with its seasons", () => {
    show();
    // The league the user is only a member of has this season unpaid: $25 owed in one league.
    const owe = screen.getByText("You owe").parentElement!;
    expect(within(owe).getByText("$25")).toBeTruthy();
    expect(within(owe).getByText("1 season in 1 league")).toBeTruthy();
    const names = screen.getAllByRole("button", { expanded: false }).map((b) => b.textContent ?? "").filter((t) => /Run By Me|Just A Member/.test(t));
    expect(names[0]).toContain("Run By Me");
    expect(names[1]).toContain("Just A Member");
    expect(screen.getByRole("button", { name: `Your ${Y} dues in Just A Member: owed` })).toBeTruthy();
    expect(screen.getByRole("button", { name: `Your ${Y + 1} dues in Run By Me: paid` })).toBeTruthy();
    // Not due and not paid: neither word.
    expect(screen.getByRole("button", { name: `Your ${Y + 2} dues in Run By Me: not paid` })).toBeTruthy();
  });

  // 12/19: a league archived in Sleeper is one he has left. Nothing is owed there, and what he paid still counts.
  it("lists a league archived in Sleeper last, owes nothing in it, and keeps its paid dues in the season totals", () => {
    const GONE = league("L3", "Archived One", 2);
    publishLeagueChainIndex(buildLeagueChainIndex([...leagues, GONE], {
      L1: { leagueId: "L1", chainId: "L1", season: String(Y), previousLeagueId: null },
      L2: { leagueId: "L2", chainId: "L2", season: String(Y), previousLeagueId: null },
      L3: { leagueId: "L3", chainId: "L3", season: String(Y), previousLeagueId: null },
    }, true));
    show({
      archivedLeagues: [GONE],
      leagueMgmtData: { ...mgmt, L3: row({ amount: "40" }) } as unknown as LeagueMgmtData,
      paidBook: { ...paid(), L3: { me: { [Y]: true } } },
    });
    // Still only the member league's season is owed: the archived league's next season is not.
    const owe = screen.getByText("You owe").parentElement!;
    expect(within(owe).getByText("$25")).toBeTruthy();
    expect(within(owe).getByText("1 season in 1 league")).toBeTruthy();
    // This year's dues paid: $25 in the league he runs and the $40 he paid in the archived one.
    const duesPaid = screen.getByText(`${Y} dues paid`).parentElement!;
    expect(within(duesPaid).getByText("$65")).toBeTruthy();
    expect(within(duesPaid).getByText("2 leagues on record")).toBeTruthy();
    // Paid and out of it: $0 won, not a league whose winnings are "not entered".
    expect(within(screen.getByText(`${Y} winnings`).parentElement!).getByText("1 league not entered")).toBeTruthy();

    expect(screen.getByText("Archived in Sleeper · 1 league")).toBeTruthy();
    const names = screen.getAllByRole("button", { expanded: false }).map((b) => b.textContent ?? "").filter((t) => /Run By Me|Just A Member|Archived One/.test(t));
    expect(names.map((t) => t.match(/Run By Me|Just A Member|Archived One/)![0])).toEqual(["Run By Me", "Just A Member", "Archived One"]);
    expect(screen.getByRole("button", { name: `Your ${Y} dues in Archived One: paid` })).toBeTruthy();
    expect(screen.getByRole("button", { name: `Your ${Y + 1} dues in Archived One: not paid` })).toBeTruthy();
    // The count of leagues is the ones he is in.
    expect(screen.getByRole("button", { name: "All leagues (2)" })).toBeTruthy();
    // Filtered to what is owed, the archived leagues aren't listed.
    fireEvent.click(screen.getByRole("button", { name: "Something owed (1)" }));
    expect(screen.queryByText("Archived in Sleeper · 1 league")).toBeNull();
  });

  it("marks a season paid under the account's own key", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: `Your ${Y} dues in Just A Member: owed` }));
    expect(api.setPaid).toHaveBeenCalledWith("L2", ["me"], Y, true);
    fireEvent.click(screen.getByRole("button", { name: `Your ${Y + 1} dues in Run By Me: paid` }));
    expect(api.setPaid).toHaveBeenLastCalledWith("L1", ["me"], Y + 1, false);
  });

  it("opens a league from its row, and filters to what is owed", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: /Just A Member/, expanded: false }));
    expect(setOpen).toHaveBeenCalledWith("L2");
    fireEvent.click(screen.getByRole("button", { name: "Something owed (1)" }));
    expect(screen.queryByRole("button", { name: /Run By Me/, expanded: false })).toBeNull();
    expect(screen.getByRole("button", { name: /Just A Member/, expanded: false })).toBeTruthy();
  });

  it("shows an opened league's rules, why each season is due, winnings and payout rules, and saves edits", async () => {
    show({ openLeagueId: "L1", seasonMoney: { L1: { [Y]: { winnings: 60, payouts: {} } } } });
    expect(screen.getByText("the season in play", { exact: false })).toBeTruthy();
    expect(screen.getByText("paid a year ahead here", { exact: false })).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Collects a year ahead/));
    expect(api.saveLeagueSettings).toHaveBeenCalledWith("L1", { year_in_advance: false });
    const dues = screen.getByLabelText("Dues a season in Run By Me");
    fireEvent.change(dues, { target: { value: "30" } });
    fireEvent.blur(dues);
    expect(api.saveLeagueSettings).toHaveBeenLastCalledWith("L1", { amount: "30" });
    // Winnings typed for the season, and its net: $60 won less $25 dues paid.
    const won = screen.getByLabelText(`What you won in Run By Me in ${Y}`) as HTMLInputElement;
    expect(won.value).toBe("60");
    expect(screen.getAllByText("+$35").length).toBeGreaterThan(0);
    fireEvent.change(won, { target: { value: "" } });
    fireEvent.blur(won);
    await waitFor(() => expect(api.saveWinnings).toHaveBeenCalledWith("L1", Y, null));
    fireEvent.click(screen.getByRole("button", { name: "+ Add a payout" }));
    expect(api.savePayoutRules).toHaveBeenCalledWith("L1", { rules: [expect.objectContaining({ kind: "place", place: 1, amount: 0 })], notes: "" });
  });

  it("totals dues, winnings and net by season", () => {
    show({ seasonMoney: { L1: { [Y]: { winnings: 60, payouts: {} } } } });
    const table = screen.getByRole("region", { name: "Money by season" });
    const thisYear = within(table).getByRole("row", { name: new RegExp(`^${Y}\\b`) });
    expect(within(thisYear).getByText("$25")).toBeTruthy();   // dues paid
    expect(within(thisYear).getByText("$60")).toBeTruthy();   // winnings
    expect(within(thisYear).getByText("+$35")).toBeTruthy();  // net
    // Next season is paid ahead and has nothing won yet.
    expect(within(within(table).getByRole("row", { name: new RegExp(`^${Y + 1}\\b`) })).getByText("−$25")).toBeTruthy();
  });

  it("is read-only, and says so, when the payments couldn't be loaded", () => {
    show({ paymentsStatus: "failed" });
    expect(screen.getByText(/Your payments couldn.t be loaded/)).toBeTruthy();
    const chip = screen.getByRole("button", { name: `Your ${Y} dues in Just A Member: owed` }) as HTMLButtonElement;
    expect(chip.disabled).toBe(true);
    fireEvent.click(chip);
    expect(api.setPaid).not.toHaveBeenCalled();
  });
});

describe("Commissioner", () => {
  const open = (over: Partial<Parameters<typeof ManagementHub>[0]> = {}) => show({ mgmtHubTab: "COMMISSIONER", openLeagueId: "L1", ...over });

  it("lists only the leagues the user runs, with who owes and the traded pick behind a far season", () => {
    open();
    expect(screen.queryByText("Just A Member")).toBeNull();
    expect(screen.getByText("2 owners owe", { exact: false })).toBeTruthy();
    // The user's own words for it (M-1).
    expect(screen.getByText(`Sam traded their ${Y + 3} 2nd-round pick: owes ${Y + 3} dues.`)).toBeTruthy();
    expect(screen.getByText(`${Y + 1}: paid a year ahead here`, { exact: false })).toBeTruthy(); // Alex
  });

  it("marks one owner's season, and a whole season at once", async () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: `Alex, ${Y + 1}: owes` }));
    expect(api.setPaid).toHaveBeenCalledWith("L1", ["o3"], Y + 1, true);
    // The user's own row is the same fact as their dues on My money.
    fireEvent.click(screen.getByRole("button", { name: `Me (you), ${Y}: paid` }));
    expect(api.setPaid).toHaveBeenLastCalledWith("L1", ["me"], Y, false);
    const header = screen.getByRole("columnheader", { name: new RegExp(`^${Y + 1}`) });
    expect(within(header).getByText("2 of 3 paid")).toBeTruthy();
    fireEvent.click(within(header).getByRole("button", { name: "Mark all" }));
    await waitFor(() => expect(api.setPaid).toHaveBeenLastCalledWith("L1", ["me", "o2", "o3"], Y + 1, true));
  });

  it("asks before clearing a season for every owner", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    open();
    const header = screen.getByRole("columnheader", { name: new RegExp(`^${Y}\\b`) });
    fireEvent.click(within(header).getByRole("button", { name: "Clear all" }));
    await waitFor(() => expect(confirmSpy).toHaveBeenCalled());
    expect(api.setPaid).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it("works out who each payout goes to from the final standings, and marks one sent to that owner", () => {
    standings.byLeague.L1 = {
      leagueId: "L1", season: Y, teams: 3, ownerOf: { 1: "me", 2: "o2", 3: "o3" }, names: { me: "Me", o2: "Sam", o3: "Alex" },
      results: { complete: true, places: { 1: 2, 2: 1 }, mostPoints: 3, bestRecord: 2 },
    };
    const rules = [{ id: "a", kind: "place" as const, place: 1, amount: 50 }, { id: "b", kind: "points" as const, amount: 25 }];
    open({ payoutRules: { L1: { rules, notes: "" } } });
    const champion = screen.getByLabelText(`Who the ${Y} Champion payout goes to`) as HTMLSelectElement;
    expect(champion.value).toBe("o2");
    expect((screen.getByLabelText(`Who the ${Y} Most points payout goes to`) as HTMLSelectElement).value).toBe("o3");
    expect(screen.getByText("2 payouts still to send: $75.")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("checkbox", { name: "Mark sent" })[0]);
    expect(api.savePayoutMark).toHaveBeenCalledWith("L1", Y, "a", { to: "o2", sent: true });
    // The league settled it differently: the commissioner's pick is saved.
    fireEvent.change(champion, { target: { value: "o3" } });
    expect(api.savePayoutMark).toHaveBeenLastCalledWith("L1", Y, "a", { to: "o3", sent: false });
  });

  it("ignores standings Sleeper has for another season, and says so", () => {
    standings.byLeague.L1 = {
      leagueId: "L1", season: Y - 1, teams: 3, ownerOf: { 2: "o2" }, names: { o2: "Sam" },
      results: { complete: true, places: { 1: 2 }, mostPoints: 2, bestRecord: 2 },
    };
    open({ payoutRules: { L1: { rules: [{ id: "a", kind: "place" as const, place: 1, amount: 50 }], notes: "" } } });
    expect((screen.getByLabelText(`Who the ${Y} Champion payout goes to`) as HTMLSelectElement).value).toBe("");
    expect(screen.getByText(/standings couldn't be read from Sleeper/)).toBeTruthy();
  });

  it("points to My money when no league is marked as run", () => {
    show({ mgmtHubTab: "COMMISSIONER", leagueMgmtData: { L2: row() } as unknown as LeagueMgmtData });
    expect(screen.getByText(/No league is marked as one you run/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "My money" }));
    expect(setTab).toHaveBeenCalledWith("MY_MONEY");
  });
});
