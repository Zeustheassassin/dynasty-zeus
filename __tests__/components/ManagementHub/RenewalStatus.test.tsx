// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import RenewalStatus, { buildRenewalSummary } from "@/components/ManagementHub/RenewalStatus";
import { buildLeagueChainIndex } from "@/lib/leagueChain";
import type { SleeperLeague } from "@/lib/types";

// The renewal line on the Management Hub (site revamp R4): how the season's renewals stand and what
// followed each renewed league.

const league = (league_id: string, previous_league_id: string | null, season: string, name: string) => ({ league_id, previous_league_id, season, name }) as unknown as SleeperLeague;
const FEB = new Date(2027, 1, 20);
const leagues = [league("102", "101", "2027", "Renewed League"), league("201", null, "2026", "Waiting League")];
const base = {
  leagues,
  chain: buildLeagueChainIndex(leagues, { 101: { leagueId: "101", chainId: "101", season: "2026", previousLeagueId: null } }, true),
  leagueMgmtData: { 102: { paid_2026: true, paid_2027: true, commissioner: true }, 999: { commissioner: false } } as never,
  commPaymentsData: { 102: { o1: {}, o2: {} } } as never,
  leagueBylaws: { 102: "No tanking." },
  leagueSafeLinks: { 102: { 2027: "https://www.leaguesafe.com/league/1", 2028: "" } },
  now: FEB,
};

describe("buildRenewalSummary", () => {
  it("counts renewed and waiting leagues and lists what a renewed league has", () => {
    const s = buildRenewalSummary(base);
    expect(s.season).toBe("2027");
    expect(s.renewed).toEqual([{ leagueId: "102", name: "Renewed League", seasons: 2, carried: ["settings and 2 paid years", "payments for 2 owners", "bylaws", "1 LeagueSafe link"] }]);
    expect(s.awaiting).toEqual([{ leagueId: "201", name: "Waiting League" }]);
    expect(s.unconfirmed).toEqual([]);
    expect(s.unattached).toEqual(["999"]);
  });

  it("flags a league whose earlier seasons couldn't be confirmed", () => {
    const chain = buildLeagueChainIndex(leagues, {}, true);
    expect(buildRenewalSummary({ ...base, chain }).unconfirmed).toEqual([{ leagueId: "102", name: "Renewed League" }]);
  });
});

describe("RenewalStatus", () => {
  it("shows nothing outside the renewal months when every chain is confirmed", () => {
    const now = new Date(2026, 11, 2);
    const current = [league("101", null, "2026", "A League")];
    const { container } = render(<RenewalStatus {...base} leagues={current} chain={buildLeagueChainIndex(current, {}, true)} now={now} />);
    expect(container.firstChild).toBeNull();
  });

  it("says nothing in December about leagues that renewed back in February", () => {
    // Every league of the season under way renewed from last season months ago: that is not news.
    const current = [league("102", "101", "2026", "Renewed League")];
    const chain = buildLeagueChainIndex(current, { 101: { leagueId: "101", chainId: "101", season: "2025", previousLeagueId: null } }, true);
    expect(buildRenewalSummary({ ...base, leagues: current, chain, now: new Date(2026, 11, 2) }).renewed).toEqual([]);
    const { container } = render(<RenewalStatus {...base} leagues={current} chain={chain} now={new Date(2026, 11, 2)} />);
    expect(container.firstChild).toBeNull();
  });

  it("says how the renewals stand and opens to the list", () => {
    render(<RenewalStatus {...base} />);
    expect(screen.getByText(/1 of 2 leagues renewed/)).toBeTruthy();
    expect(screen.getByText(/1 not renewed yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show the list" }));
    expect(screen.getByText("Renewed League")).toBeTruthy();
    expect(screen.getByText(/settings and 2 paid years, payments for 2 owners, bylaws, 1 LeagueSafe link/)).toBeTruthy();
    expect(screen.getByText("Waiting League")).toBeTruthy();
    expect(screen.getByText(/1 league with saved settings is not in your list/)).toBeTruthy();
  });
});
