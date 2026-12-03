// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, within, cleanup } from "@testing-library/react";

// Management → League check (site revamp R12): the box, a league checked from Sleeper, and the stay-or-leave rows,
// on made-up leagues. The Sleeper reads and the owner book's database read are stood in for.

vi.mock("@/lib/supabaseclient", () => ({ supabase: {} }));
const reads = vi.hoisted(() => ({
  check: null as unknown,
  recheck: vi.fn(),
  member: null as unknown,
  asked: [] as Array<string | null>,
  names: [] as Array<string | null>,
  book: null as unknown,
  previous: {} as Record<string, unknown>,
}));
vi.mock("@/hooks/useLeagueCheck", () => ({
  useLeagueCheckFacts: (id: string | null) => { reads.asked.push(id); return { state: id ? reads.check : null, recheck: reads.recheck }; },
  useMemberLeagues: (name: string | null) => { reads.names.push(name); return name ? reads.member : null; },
  usePreviousOwners: () => reads.previous,
}));
vi.mock("@/hooks/useOwnerBook", async (actual) => ({
  ...(await actual<typeof import("@/hooks/useOwnerBook")>()),
  useOwnerBook: () => ({ book: reads.book, ready: true, error: null }),
}));

import LeagueCheck from "@/components/ManagementHub/LeagueCheck";
import ManagementHub from "@/components/ManagementHub";
import { buildOwnerBook, type OwnerTrade } from "@/lib/helpers/owners/ownerBook";
import type { LeagueCheckFacts } from "@/lib/helpers/leagueCheck";
import type { PaymentsStatus } from "@/hooks/useManagementState";
import type { LeagueMgmtData, LeagueOverviewEntry, SleeperLeague, SleeperRoster, SleeperUser } from "@/lib/types";

const DAY = 86_400_000;
const NOW = Date.now();
const Y = new Date().getFullYear();
const OUTSIDE = "1100000000000000000";

const own = (league_id: string, name: string) => ({ league_id, name, season: String(Y), total_rosters: 4, previous_league_id: null, avatar: null }) as unknown as SleeperLeague;
const roster = (roster_id: number, owner_id: string | null) => ({ roster_id, owner_id, co_owners: null }) as unknown as SleeperRoster;
const leagues = [own("L1", "Busy League"), own("L2", "Dead League")];
const rosters = [roster(1, "me"), roster(2, "a"), roster(3, "b"), roster(4, "c")];
const overview = Object.fromEntries(leagues.map((l) => [l.league_id, { league: l, rosters, picks: [], userMap: { me: "Me", a: "Ann", b: "Bo", c: "Cy" } }])) as unknown as Record<string, LeagueOverviewEntry>;
const mgmt = { L1: { commissioner: true, commitment_status: "staying" }, L2: { commissioner: false, commitment_status: "" } } as unknown as LeagueMgmtData;

const trade = (leagueId: string, daysAgo: number, rs: number[]): OwnerTrade => ({ leagueId, at: NOW - daysAgo * DAY, rosters: rs, adds: {}, drops: {}, picks: [], creator: null });
const book = () => buildOwnerBook({
  leagues: leagues.map((l) => ({ leagueId: l.league_id, name: l.name, startupEnd: 0, names: { me: "Me", a: "Ann", b: "Bo", c: "Cy" }, rosters: rosters.map((r) => ({ rosterId: r.roster_id, ownerId: r.owner_id, players: [] })) })),
  trades: Array.from({ length: 80 }, (_, i) => trade("L1", 2 + i * 3.6, [1 + (i % 4), 1 + ((i + 1) % 4)])),
  now: NOW, players: {}, values: {}, myOwnerId: "me", recordFrom: NOW - 300 * DAY,
});

function facts(over: Partial<LeagueCheckFacts> = {}): LeagueCheckFacts {
  const rs = Array.from({ length: 12 }, (_, i) => ({ rosterId: i + 1, ownerId: i === 11 ? null : i === 0 ? "a" : `x${i}`, coOwners: [] as string[] }));
  return {
    league: {
      league_id: OUTSIDE, name: "Outside League", season: String(Y), avatar: null, total_rosters: 12, previous_league_id: "1000000000000000000",
      roster_positions: ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "SUPER_FLEX", ...Array(14).fill("BN")],
      settings: { taxi_slots: 4, best_ball: 0, type: 2 }, scoring_settings: { rec: 1, bonus_rec_te: 0.5 },
    } as unknown as SleeperLeague,
    seasons: [{ leagueId: OUTSIDE, season: String(Y) }, { leagueId: "1000000000000000000", season: String(Y - 1) }],
    olderSeasons: false,
    rosters: rs,
    users: rs.filter((r) => r.ownerId).map((r, i) => ({ userId: r.ownerId!, name: r.ownerId === "a" ? "Ann" : `Stranger ${i}`, avatar: null, commissioner: i === 1 })),
    previousOwners: Object.fromEntries(rs.map((r) => [String(r.rosterId), r.rosterId === 2 ? "someone-else" : r.ownerId])),
    startupEnd: 0, recordFrom: NOW - 600 * DAY,
    trades: [trade(OUTSIDE, 30, [1, 2]), trade(OUTSIDE, 200, [3, 4])], adds: [], lineupWeeks: [], lineupSeason: String(Y), missing: [], readAt: NOW,
    ...over,
  };
}

const setOpen = vi.fn();
const setCommitment = vi.fn();
function show(over: Partial<Parameters<typeof LeagueCheck>[0]> = {}) {
  return render(
    <LeagueCheck
      leagues={leagues} leagueOverviewData={overview} leagueOverviewLoaded leagueMgmtData={mgmt}
      paidBook={{ L1: { me: { [Y]: true, [Y + 1]: true } } }} myUserId="me" tradeAttempts={[]}
      openLeagueId={null} setOpenLeagueId={setOpen} setCommitment={setCommitment} {...over}
    />,
  );
}
const type = (text: string) => {
  fireEvent.change(screen.getByRole("textbox", { name: /League id/ }), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Check" }));
};

beforeEach(() => {
  setOpen.mockClear(); setCommitment.mockClear(); reads.recheck.mockClear();
  reads.check = null; reads.member = null; reads.asked = []; reads.names = []; reads.previous = { L1: null, L2: null };
  reads.book = book();
});
afterEach(cleanup);

describe("the box", () => {
  it("opens the check for a league id or a Sleeper link", () => {
    show();
    type(OUTSIDE);
    expect(setOpen).toHaveBeenLastCalledWith(OUTSIDE);
    type(`https://sleeper.com/leagues/${OUTSIDE}/matchup`);
    expect(setOpen).toHaveBeenCalledTimes(2);
  });

  it("says why when what was typed can't be used", () => {
    show();
    type("two words");
    expect(screen.getByText("That isn't a league id, a Sleeper league link or a username.")).toBeTruthy();
    expect(setOpen).not.toHaveBeenCalled();
  });

  it("lists a member's dynasty leagues to pick from, marking the user's own", () => {
    reads.member = { status: "ready", name: "Ann", leagues: [own(OUTSIDE, "Outside League"), leagues[0]], others: 2 };
    show();
    type("@ann_plays");
    expect(reads.names.at(-1)).toBe("ann_plays");
    expect(screen.getByText(/Ann's dynasty leagues\. Pick one to check\. 2 more aren't dynasty\./)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Busy League.*yours/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Outside League/ }));
    expect(setOpen).toHaveBeenLastCalledWith(OUTSIDE);
  });

  it("says when Sleeper has no such member", () => {
    reads.member = { status: "failed", why: 'Sleeper has no member called "nobody".' };
    show();
    type("nobody");
    expect(screen.getByRole("alert").textContent).toContain("no member called");
  });
});

describe("a league checked from Sleeper", () => {
  it("says it is reading while the league is on its way", () => {
    reads.check = { status: "loading" };
    show({ openLeagueId: OUTSIDE });
    expect(reads.asked.at(-1)).toBe(OUTSIDE);
    expect(screen.getByRole("status").textContent).toContain("About 15 seconds");
  });

  it("shows the grade, what stands out, every owner and the ones the user knows", () => {
    reads.check = { status: "ready", facts: facts() };
    show({ openLeagueId: OUTSIDE });
    const panel = screen.getByRole("region", { name: "League check: Outside League" });
    expect(within(panel).getByText(`${Y} · 12 teams · Superflex · 8 starters · 1 PPR · TE premium +0.5 · taxi 4`)).toBeTruthy();
    expect(within(panel).getByText("Commissioner: Stranger 1")).toBeTruthy();
    // Two trades in 600 days: an inactive league, said in words with the rate.
    expect(within(panel).getByText(/Inactive: grade F, 0\.\d trades a team a year\./)).toBeTruthy();
    expect(within(panel).getByText("1 of 12 teams has no owner.")).toBeTruthy();
    // One trade in the last six months: ahead of the user's dead league, behind the busy one.
    expect(within(panel).getByText(/On the last 6 months it would be the 2nd most active of 3 leagues with yours/)).toBeTruthy();
    const table = within(panel).getByRole("table", { name: "Owners in Outside League" });
    expect(within(table).getAllByRole("row")).toHaveLength(13);
    expect(within(table).getByText("No owner")).toBeTruthy();
    expect(within(table).getByText("New this season")).toBeTruthy();
    // Ann is in both of the user's leagues.
    expect(within(table).getByText(/In 2 of your leagues/)).toBeTruthy();
    expect(within(panel).getByText(/1 of them is in leagues with you\./)).toBeTruthy();
  });

  it("warns when Sleeper didn't send everything and reads it again on request", () => {
    reads.check = { status: "ready", facts: facts({ missing: ["2 weeks of 2025 trades and pickups"] }) };
    show({ openLeagueId: OUTSIDE });
    expect(screen.getByText(/2 weeks of 2025 trades and pickups\. The grade may read low\./)).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Read it again" })[0]);
    expect(reads.recheck).toHaveBeenCalledTimes(1);
  });

  it("says why a check failed, tries again, and closes", () => {
    reads.check = { status: "failed", why: "Sleeper has no league with that id." };
    show({ openLeagueId: OUTSIDE });
    expect(screen.getByRole("alert").textContent).toContain("Sleeper has no league with that id.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reads.recheck).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(setOpen).toHaveBeenLastCalledWith(null);
  });

  it("doesn't read Sleeper for one of the user's own leagues: its row opens instead", () => {
    show({ openLeagueId: "L2" });
    expect(reads.asked.every((id) => id === null)).toBe(true);
    expect(screen.getByRole("button", { name: /Dead League/, expanded: true })).toBeTruthy();
  });
});

describe("stay or leave", () => {
  it("lists the user's leagues, the most to weigh first, with the plan on each row", () => {
    show();
    const rows = screen.getAllByRole("button", { expanded: false }).map((b) => b.textContent ?? "").filter((t) => /League/.test(t));
    expect(rows[0]).toContain("Dead League");
    expect(rows[0]).toContain("1 thing to weigh");
    expect(rows[1]).toContain("Busy League");
    expect(rows[1]).toContain("Nothing stands out · Staying");
    expect((screen.getByRole("combobox", { name: "Your plan for Busy League" }) as HTMLSelectElement).value).toBe("staying");
    fireEvent.change(screen.getByRole("combobox", { name: "Your plan for Dead League" }), { target: { value: "leaving" } });
    expect(setCommitment).toHaveBeenCalledWith("L2", "leaving");
  });

  it("filters to the leagues with something to weigh", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Something to weigh (1)" }));
    expect(screen.queryByRole("button", { name: /Busy League/, expanded: false })).toBeNull();
    expect(screen.getByRole("button", { name: /Dead League/, expanded: false })).toBeTruthy();
    // No league is waiting on a renewal: that filter isn't offered.
    expect(screen.queryByRole("button", { name: /Not renewed yet/ })).toBeNull();
  });

  it("opens a row to what there is to weigh, what pulls the other way, and the owners", () => {
    show({ openLeagueId: "L1" });
    fireEvent.click(screen.getByRole("button", { name: /Dead League/, expanded: false }));
    expect(setOpen).toHaveBeenLastCalledWith("L2");
    const panel = document.getElementById("stay-L1")!;
    expect(within(panel).getByText("Nothing stands out.")).toBeTruthy();
    expect(within(panel).getByText("Active league: grade A.")).toBeTruthy();
    expect(within(panel).getByText("You run it.")).toBeTruthy();
    expect(within(panel).getByText(`Paid ahead: ${Y + 1}.`)).toBeTruthy();
    expect(within(panel).getByText(/Your team's odds aren't counted\./)).toBeTruthy();
    const table = within(panel).getByRole("table", { name: "Owners in Busy League" });
    expect(within(table).getByText("Me (you)")).toBeTruthy();
    // Every other owner is in both leagues with the user; the user's own row doesn't say so.
    expect(within(table).getAllByText("2 leagues with you").length).toBe(3);
    expect(within(panel).getByText(/[0-9]+ trades of your own here since/)).toBeTruthy();
  });

  it("never says leave and never mentions odds as a reason", () => {
    show({ openLeagueId: "L2" });
    const panel = document.getElementById("stay-L2")!;
    expect(within(panel).getByText(/Inactive: grade F/)).toBeTruthy();
    expect(panel.textContent ?? "").not.toMatch(/you should|leave this|playoff/i);
  });
});

describe("the Management screen", () => {
  const api = {
    saveLeagueSettings: vi.fn(async () => true), setPaid: vi.fn(async () => true), savePayoutRules: vi.fn(async () => true),
    saveWinnings: vi.fn(async () => true), savePayoutMark: vi.fn(async () => true), saveLeagueBylaws: vi.fn(), saveLeagueSafeLink: vi.fn(async () => true),
  };
  const setTab = vi.fn();
  const hub = (over: Partial<Parameters<typeof ManagementHub>[0]> = {}) => render(
    <ManagementHub
      mgmtHubTab="LEAGUE_CHECK" setMgmtHubTab={setTab} openLeagueId={null} setOpenLeagueId={setOpen}
      user={{ user_id: "me" } as SleeperUser} leagues={leagues} leagueOverviewData={overview} leagueOverviewLoaded
      leagueMgmtData={mgmt} paidBook={{}} paymentsStatus={"ready" as PaymentsStatus} payoutRules={{}} seasonMoney={{}}
      leagueBylaws={{}} leagueSafeLinks={{}} {...api} {...over}
    />,
  );
  beforeEach(() => setTab.mockClear());

  it("has League check as its third tab", () => {
    hub();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["My money", "Commissioner", "League check"]);
    expect(screen.getByRole("heading", { name: "Check a league" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Stay or leave" })).toBeTruthy();
  });

  it("closes a league being checked when the tab changes to one that doesn't have it, and keeps one of the user's own", () => {
    reads.check = { status: "loading" };
    hub({ openLeagueId: OUTSIDE });
    fireEvent.click(screen.getByRole("tab", { name: "My money" }));
    expect(setTab).toHaveBeenLastCalledWith("MY_MONEY");
    expect(setOpen).toHaveBeenLastCalledWith(null);
    cleanup();
    setOpen.mockClear();
    hub({ openLeagueId: "L2" });
    fireEvent.click(screen.getByRole("tab", { name: "My money" }));
    expect(setOpen).not.toHaveBeenCalled();
    // L2 isn't a league the user runs: Commissioner doesn't have it.
    fireEvent.click(screen.getByRole("tab", { name: "Commissioner" }));
    expect(setOpen).toHaveBeenLastCalledWith(null);
  });
});
