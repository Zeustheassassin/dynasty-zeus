// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeAll } from "vitest";
import { render, fireEvent, cleanup } from "@testing-library/react";
import type { User as SupabaseUser } from "@supabase/auth-js";
import { MainLayout } from "@/app/components/MainLayout";
import type { MainTab } from "@/lib/hubs";
import type { SleeperUser, SleeperLeague, LeagueHubTab } from "@/lib/types";

// The sidebar's grades read the league trades from Supabase; not here.
vi.mock("@/hooks/useOwnerBook", () => ({
  useLeagueActivity: () => ({ L2: { grade: "A", tradesPerTeamYear: 3, trades: 9, activeTeams: 8, teams: 12 } }),
  leagueActivityTitle: () => "Trade activity",
}));

// The search's prospects are read from Supabase when it opens; not here.
vi.mock("@/hooks/useSearchProspects", () => ({ useSearchProspects: () => null }));

// To-Do Stage 3 (10/14): [ / ] step through the leagues needing attention on the League Hub and
// To-Do — never while typing, with a modifier, on key repeat or with a dialog open.

afterEach(cleanup);
// jsdom has no scrollIntoView (the command palette keeps its highlighted row in view).
beforeAll(() => { Element.prototype.scrollIntoView = vi.fn(); });

function renderLayout(mainTab: MainTab, children: React.ReactNode = null, extra: Partial<React.ComponentProps<typeof MainLayout>> = {}) {
  const stepLeague = vi.fn(() => true);
  render(
    <MainLayout
      leagueHubTab={"OVERVIEW" as LeagueHubTab}
      leagueOverviewData={{}}
      leagueMgmtData={{}}
      todoItems={[]}
      todoDone={{}}
      alertCount={0}
      supabaseUser={{ id: "acct", email: "a@b.c" } as SupabaseUser}
      user={{ user_id: "me", display_name: "Me" } as SleeperUser}
      disconnectSleeper={vi.fn()}
      signOut={vi.fn()}
      leagues={[]}
      selectedLeague={null}
      loadRoster={vi.fn()}
      mainTab={mainTab}
      setMainTab={vi.fn()}
      nflState={null}
      players={{}}
      setTradeHubSection={vi.fn()}
      setLeagueHubTab={vi.fn()}
      setDataHubTab={vi.fn()}
      setDraftHubSection={vi.fn()}
      openPlayer={vi.fn()}
      playerCard={{ id: null, onClose: vi.fn(), onOpenProjections: vi.fn(), shares: {}, totalLeagues: 0, playerStances: {}, onSetPlayerStance: vi.fn() }}
      setTodoView={vi.fn()}
      setScoutingTab={vi.fn()}
      setMgmtHubTab={vi.fn()}
      setSettingsTab={vi.fn()}
      setLeagueOpen={vi.fn()}
      openProspect={vi.fn()}
      stepLeague={stepLeague}
      peekLeagueStep={() => null}
      baseRefresh={{ onRefresh: vi.fn(), busy: false, updatedAt: null }}
      {...extra}
    >
      {children}
    </MainLayout>
  );
  return stepLeague;
}

describe("MainLayout — [ / ] league stepping", () => {
  it("steps Next on ] and Prev on [ in the League Hub and To-Do", () => {
    const step = renderLayout("LEAGUES");
    fireEvent.keyDown(document, { key: "]" });
    fireEvent.keyDown(document, { key: "[" });
    expect(step.mock.calls).toEqual([[1], [-1]]);
    cleanup();
    const todoStep = renderLayout("TODO");
    fireEvent.keyDown(document, { key: "]" });
    expect(todoStep).toHaveBeenCalledWith(1);
  });

  it("does nothing on other hubs", () => {
    const step = renderLayout("DATA_HUB");
    fireEvent.keyDown(document, { key: "]" });
    expect(step).not.toHaveBeenCalled();
  });

  it("stays out of the way while typing, with a modifier, on repeat, or with a dialog open", () => {
    const step = renderLayout("LEAGUES", (
      <>
        <input aria-label="search" />
        <textarea aria-label="note" />
        <select aria-label="pick"><option>x</option></select>
      </>
    ));
    for (const label of ["search", "note", "pick"]) {
      fireEvent.keyDown(document.querySelector(`[aria-label="${label}"]`)!, { key: "]" });
    }
    fireEvent.keyDown(document, { key: "]", ctrlKey: true });
    fireEvent.keyDown(document, { key: "]", metaKey: true });
    fireEvent.keyDown(document, { key: "]", repeat: true });
    expect(step).not.toHaveBeenCalled();

    // The command palette is a modal dialog: the brackets are left to it.
    fireEvent.keyDown(document, { key: "k", ctrlKey: true });
    expect(document.querySelector('[aria-modal="true"]')).not.toBeNull();
    fireEvent.keyDown(document, { key: "]" });
    expect(step).not.toHaveBeenCalled();
  });
});

const league = (id: string, name: string, order: number) =>
  ({ league_id: id, name, avatar: null, display_order: order }) as unknown as SleeperLeague;

describe("MainLayout — the R1 shell", () => {
  const leagues = [league("L1", "Gridiron Guild", 1), league("L2", "Iron Bank", 0)];

  it("lists the leagues in Sleeper order with their grade and a crown where the user runs the league", () => {
    renderLayout("DASHBOARD", null, { leagues, leagueMgmtData: { L1: { commissioner: true } as never } });
    const nav = document.querySelector('nav[aria-label="Leagues"]')!;
    const rows = Array.from(nav.querySelectorAll("button")).map((b) => b.textContent?.trim());
    expect(rows[0]).toContain("Iron Bank");
    expect(rows[0]).toContain("A");
    expect(rows[1]).toContain("Gridiron Guild");
    expect(nav.querySelectorAll('[aria-label="You are commissioner"]')).toHaveLength(1);
  });

  it("opens a league on its own page from Home", () => {
    const setMainTab = vi.fn();
    const setLeagueHubTab = vi.fn();
    const loadRoster = vi.fn();
    renderLayout("DASHBOARD", null, { leagues, setMainTab, setLeagueHubTab, loadRoster });
    const nav = document.querySelector('nav[aria-label="Leagues"]')!;
    fireEvent.click(Array.from(nav.querySelectorAll("button")).find((b) => b.textContent?.includes("Gridiron Guild"))!);
    expect(loadRoster).toHaveBeenCalledWith(leagues[0]);
    // The one-league page (site revamp R5).
    expect(setLeagueHubTab).toHaveBeenCalledWith("LEAGUE");
    expect(setMainTab).toHaveBeenCalledWith("LEAGUES");
  });

  it("keeps another screen where it is when a league is chosen (it becomes the working league)", () => {
    const setMainTab = vi.fn();
    const loadRoster = vi.fn();
    renderLayout("TRADE_HUB", null, { leagues, setMainTab, loadRoster });
    const nav = document.querySelector('nav[aria-label="Leagues"]')!;
    fireEvent.click(Array.from(nav.querySelectorAll("button")).find((b) => b.textContent?.includes("Iron Bank"))!);
    expect(loadRoster).toHaveBeenCalledWith(leagues[1]);
    expect(setMainTab).not.toHaveBeenCalled();
  });

  it("puts Gameday in the menu in season and under More out of season", () => {
    renderLayout("DASHBOARD", null, { nflState: { season_type: "regular", week: 13, season: "2026" } as never });
    const menuText = () => Array.from(document.querySelectorAll('header nav[aria-label="Main"]')[0].querySelectorAll("button")).map((b) => b.textContent?.trim());
    expect(menuText()).toContain("Gameday");
    cleanup();
    renderLayout("DASHBOARD", null, { nflState: { season_type: "off", week: 0, season: "2026" } as never });
    expect(menuText()).not.toContain("Gameday");
    expect(menuText()).toContain("More");
  });

  it("shows the Home tab row (Home, To-Do) and the bell's count", () => {
    const setMainTab = vi.fn();
    renderLayout("TODO", null, { setMainTab, alertCount: 4 });
    const tabs = document.querySelector('[role="tablist"]')!;
    expect(Array.from(tabs.querySelectorAll('[role="tab"]')).map((t) => t.textContent)).toEqual(["Home", "To-Do"]);
    fireEvent.click(tabs.querySelector('[role="tab"]')!);
    expect(setMainTab).toHaveBeenCalledWith("DASHBOARD");
    expect(document.querySelector('[aria-label="Alerts, 4 new"]')).not.toBeNull();
  });

  it("confirms Disconnect Sleeper in the app, not with a browser pop-up", () => {
    const disconnectSleeper = vi.fn();
    const confirmSpy = vi.spyOn(window, "confirm");
    renderLayout("DASHBOARD", null, { disconnectSleeper });
    fireEvent.click(document.querySelectorAll('[aria-label="Account"]')[0]);
    fireEvent.click(Array.from(document.querySelectorAll('[role="menu"] button')).find((b) => b.textContent === "Disconnect Sleeper")!);
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    fireEvent.click(Array.from(document.querySelectorAll('[role="alertdialog"] button')).find((b) => b.textContent === "Disconnect")!);
    expect(disconnectSleeper).toHaveBeenCalledTimes(1);
    expect(confirmSpy).not.toHaveBeenCalled();
  });
});
