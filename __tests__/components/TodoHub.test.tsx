// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, afterAll } from "vitest";
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import TodoHub from "@/components/TodoHub";
import { WithRefreshSpot, REFRESH_BUTTON } from "../fixtures/withRefreshSpot";
import type { ActionItem, DoneRecord } from "@/lib/helpers/actionQueue";
import type { LeagueOverviewEntry, SleeperLeague, SleeperPlayer, SleeperRoster, SleeperUser } from "@/lib/types";
import type { WeeklyValueRisers } from "@/hooks/useWeeklyValueRisers";
import type { ModelJumpsData } from "@/hooks/useModelJumps";
import type { ModelJump } from "@/lib/projections/modelJumps";

// Waiver Watch's Supabase read, stubbed per test.
const risers = vi.hoisted(() => ({
  state: { data: null, error: null, loading: false, retry: () => {} } as {
    data: WeeklyValueRisers | null; error: string | null; loading: boolean; retry: () => void;
  },
}));
vi.mock("@/hooks/useWeeklyValueRisers", () => ({ useWeeklyValueRisers: () => risers.state }));
// The model's jumps (stage 17), stubbed per test.
const jumps = vi.hoisted(() => ({
  state: { data: null, loading: false, error: null } as { data: ModelJumpsData | null; loading: boolean; error: string | null },
}));
vi.mock("@/hooks/useModelJumps", () => ({ useModelJumps: () => jumps.state }));
// The sell-window items read each league's Direction (stage 28): no leagues read here, so none show.
vi.mock("@/hooks/useLeagueDirections", () => ({ useMyLeagueDirections: () => ({ byLeague: {}, ready: true }) }));

// This project doesn't set `test.globals: true`, so testing-library's auto-cleanup never registers.
afterEach(cleanup);

const HOUR = 3_600_000;
// By league puts a league first only when its deadline falls before Sunday's slate (Wed–Sun
// morning ET), so the moves below are timed from a fixed Thursday noon ET — on a Monday or
// Tuesday a real clock put Alpha first and failed the ordering test.
vi.useFakeTimers({ toFake: ["Date"] });
vi.setSystemTime(new Date("2026-10-15T16:00:00Z"));
afterAll(() => { vi.useRealTimers(); });
const NOW = Date.now();

const LEAGUES = [
  { league_id: "A", name: "Alpha" },
  { league_id: "B", name: "Bravo" },
] as SleeperLeague[];

const PLAYERS = {
  p1: { player_id: "p1", full_name: "Ace Runner", position: "RB", team: "KC", injury_status: null },
  p2: { player_id: "p2", full_name: "Bo Catcher", position: "WR", team: "SF", injury_status: "Out" },
} as unknown as Record<string, SleeperPlayer>;

function item(over: Partial<ActionItem> & Pick<ActionItem, "key" | "leagueId">): ActionItem {
  return {
    kind: "irEligible", leagueName: over.leagueId === "A" ? "Alpha" : "Bravo", playerIds: [],
    title: over.key, detail: "detail", deadline: null, deadlineLabel: null, expiresAt: null,
    earlyLockDay: null, appTab: "ROSTERS", asOf: NOW, ...over,
  };
}

// Bravo's lineup move locks first (Thursday), Alpha's on Friday: both before Sunday's slate, so Bravo leads.
// Alpha also has an untimed IR move, on the IR / Roster tab.
const SWAP = item({
  key: "lineup:B:p1:p2", leagueId: "B", kind: "lineup", playerIds: ["p1", "p2"], title: "Start Ace Runner over Bo Catcher",
  deadline: NOW + 2 * HOUR, deadlineLabel: "Locks", expiresAt: NOW + 2 * HOUR, earlyLockDay: "Thu", appTab: "STARTERS",
});
const LINEUP_A = item({
  key: "lineup:A:p1", leagueId: "A", kind: "lineup", playerIds: ["p1"], title: "Start Ace Runner",
  deadline: NOW + 30 * HOUR, deadlineLabel: "Locks", expiresAt: NOW + 30 * HOUR, earlyLockDay: "Fri", appTab: "STARTERS",
});
const IR_MOVE = item({ key: "irEligible:A:p2", leagueId: "A", playerIds: ["p2"], title: "Move Bo Catcher to IR" });
const LATE = item({ key: "pivotRisk:A:p2", leagueId: "A", kind: "pivotRisk", playerIds: ["p2"], title: "Bo Catcher may sit" });
const MY_DUES = item({ key: "myDues:A:2027", leagueId: "A", kind: "myDues", screen: "MY_MONEY", title: "You owe 2027 dues", asOf: null });
const COMM = item({ key: "commDues:B:2027:", leagueId: "B", kind: "commDues", screen: "COMMISSIONER", title: "2 owners owe dues", asOf: null });

function renderHub(props: Partial<React.ComponentProps<typeof TodoHub>> = {}) {
  const handlers = { onMarkDone: vi.fn(), onUndoDone: vi.fn(), setView: vi.fn(), onRefresh: vi.fn(), onOpenInApp: vi.fn() };
  render(
    <WithRefreshSpot>
    <TodoHub
      user={{ user_id: "me" } as SleeperUser}
      leagues={LEAGUES}
      players={PLAYERS}
      leagueOverviewData={{}}
      committedSimsByLeague={{}}
      leagueSimCache={{}}
      items={[SWAP, LINEUP_A, IR_MOVE]}
      done={{}}
      view="LINEUP"
      focusPlayerId={null}
      isInSeason
      lineupReady
      overviewLoaded
      loadingOverview={false}
      updatedAt={NOW}
      refreshing={false}
      {...handlers}
      {...props}
    />
    </WithRefreshSpot>
  );
  return handlers;
}

const tabTexts = () => screen.getAllByRole("tab").map((t) => t.textContent);

describe("TodoHub — tabs (the user, 12/03)", () => {
  it("shows one tab per kind with its count of moves, roster moves first and Waiver Watch last", () => {
    renderHub({ items: [SWAP, LINEUP_A, IR_MOVE, LATE], moneyItems: [MY_DUES, COMM] });
    expect(tabTexts()).toEqual(["Lineup2", "Late Risks1", "IR / Roster1", "Trading", "Pickups", "Commissioner1", "Money1", "Waiver Watch"]);
  });

  it("counts a lineup move in gold (it lights the sidebar dot), the rest in grey", () => {
    renderHub({ items: [SWAP, IR_MOVE] });
    const [lineup, , ir] = screen.getAllByRole("tab");
    expect(within(lineup).getByLabelText("1 lineup move").className).toContain("bg-gold");
    expect(within(ir).getByLabelText("1 roster move").className).not.toContain("bg-gold");
  });

  it("drops a Done move from its tab's count", () => {
    renderHub({ done: { "lineup:A:p1": { at: NOW + 1 } } });
    expect(tabTexts()[0]).toBe("Lineup1");
  });

  it("switches tabs", () => {
    const { setView } = renderHub();
    fireEvent.click(screen.getByRole("tab", { name: /IR \/ Roster/ }));
    expect(setView).toHaveBeenCalledWith("IR_ROSTER");
  });

  it("has no On the clock tab unless the user is on the clock", () => {
    renderHub();
    expect(tabTexts().some((t) => t?.startsWith("On the clock"))).toBe(false);
  });
});

describe("TodoHub — Lineup", () => {
  it("lists only lineup moves, by league, earliest deadline first, and counts them", () => {
    renderHub();
    const names = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(names).toEqual(["Bravo", "Alpha"]);
    expect(screen.queryByText("Move Bo Catcher to IR")).toBeNull();
    expect(screen.getByText("2 lineup moves in 2 leagues. Make each one in Sleeper, then mark it done.")).toBeTruthy();
  });

  it("links each league to Sleeper and into the app, stepping through this tab's leagues", () => {
    const { onOpenInApp } = renderHub();
    const bravo = within(screen.getByRole("region", { name: "Bravo" }));
    expect(bravo.getByRole("link", { name: /Open in Sleeper/ }).getAttribute("href")).toBe("https://sleeper.com/leagues/B");
    fireEvent.click(bravo.getByRole("button", { name: "Open in app" }));
    expect(onOpenInApp).toHaveBeenCalledWith("B", "STARTERS", ["lineup", "emptySlot"]);
  });

  it("shows the T badge and the lock time on an early-locking lineup move", () => {
    renderHub();
    expect(screen.getByRole("img", { name: /Thursday game/ }).textContent).toBe("T");
    expect(screen.getAllByText(/^Locks /).length).toBe(2);
  });

  it("outlines and scrolls to the moves of the player the Injury Report asked for", () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    renderHub({ focusPlayerId: "p2" });
    const rows = screen.getAllByRole("listitem");
    expect(rows.filter((r) => r.getAttribute("data-todo-focus") === "true").map((r) => r.textContent)).toEqual([
      expect.stringContaining("Start Ace Runner over Bo Catcher"),
    ]);
    expect(scrollIntoView).toHaveBeenCalled();
  });
});

describe("TodoHub — IR / Roster", () => {
  it("lists the IR move, opens the league's rosters and marks it done", () => {
    const { onOpenInApp, onMarkDone } = renderHub({ view: "IR_ROSTER" });
    expect(screen.queryByRole("region", { name: "Bravo" })).toBeNull();
    const alpha = within(screen.getByRole("region", { name: "Alpha" }));
    fireEvent.click(alpha.getByRole("button", { name: "Open in app" }));
    expect(onOpenInApp).toHaveBeenCalledWith("A", "ROSTERS", ["irStale", "irEligible", "overLimit"]);
    fireEvent.click(screen.getByRole("button", { name: "Done: Move Bo Catcher to IR" }));
    expect(onMarkDone).toHaveBeenCalledWith([{ key: "irEligible:A:p2", final: false }]);
  });
});

describe("TodoHub — Done marks", () => {
  it("hides a done move and lists it under its tab's Marked done with Undo", () => {
    const done: Record<string, DoneRecord> = { "irEligible:A:p2": { at: NOW + 1 } };
    const { onUndoDone } = renderHub({ done, view: "IR_ROSTER" });
    expect(screen.queryByRole("region", { name: "Alpha" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Marked done this week \(1\)/ }));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onUndoDone).toHaveBeenCalledWith("irEligible:A:p2");
  });

  it("doesn't list another tab's Done moves", () => {
    renderHub({ done: { "irEligible:A:p2": { at: NOW + 1 } } });
    expect(screen.queryByText(/Marked done this week/)).toBeNull();
  });

  it("brings a done move back, flagged, when data from after the click still has it — Done again is final", () => {
    const done: Record<string, DoneRecord> = { "irEligible:A:p2": { at: NOW - 1 } };
    const { onMarkDone } = renderHub({ done, view: "IR_ROSTER" });
    expect(screen.getByText(/Still showing in Sleeper/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done: Move Bo Catcher to IR" }));
    expect(onMarkDone).toHaveBeenCalledWith([{ key: "irEligible:A:p2", final: true }]);
  });

  it("drops a lineup move once its game has kicked off", () => {
    renderHub({ items: [{ ...SWAP, deadline: NOW - HOUR, expiresAt: NOW - HOUR }, LINEUP_A] });
    expect(screen.queryByRole("region", { name: "Bravo" })).toBeNull();
    expect(screen.getByRole("region", { name: "Alpha" })).toBeTruthy();
    expect(tabTexts()[0]).toBe("Lineup1");
  });
});

describe("TodoHub — states", () => {
  it("says it's the offseason on the lineup tabs only", () => {
    renderHub({ isInSeason: false, items: [IR_MOVE] });
    expect(screen.getByText(/Offseason — lineup moves start in Week 1/)).toBeTruthy();
    cleanup();
    renderHub({ isInSeason: false, items: [IR_MOVE], view: "IR_ROSTER" });
    expect(screen.queryByText(/Offseason/)).toBeNull();
  });

  it("says lineup moves are still loading", () => {
    renderHub({ lineupReady: false });
    expect(screen.getByText(/lineup moves will appear shortly/)).toBeTruthy();
  });

  it("shows each tab's own all-clear when it has nothing left", () => {
    renderHub({ items: [IR_MOVE] });
    expect(screen.getByText("Nothing to do here right now.")).toBeTruthy();
    expect(screen.getByText("Lineups look set in every league.")).toBeTruthy();
    cleanup();
    renderHub({ items: [], view: "MONEY" });
    expect(screen.getByText("You're paid up in every league.")).toBeTruthy();
  });

  it("refreshes from the top bar", () => {
    const { onRefresh } = renderHub();
    fireEvent.click(screen.getByRole("button", { name: REFRESH_BUTTON }));
    expect(onRefresh).toHaveBeenCalled();
  });
});

describe("TodoHub — Waiver Watch", () => {
  const WW_PLAYERS = {
    ...PLAYERS,
    low: { player_id: "low", full_name: "Low Guy", position: "RB", team: "NYJ", value: 800 },
    mid: { player_id: "mid", full_name: "Mid Guy", position: "WR", team: "NYG", value: 2500 },
    irGuy: { player_id: "irGuy", full_name: "Ir Guy", position: "TE", team: "LV", injury_status: "IR", value: 300 },
    hot: { player_id: "hot", full_name: "Hot Pickup", position: "WR", team: "DET", value: 2200 },
    warm: { player_id: "warm", full_name: "Warm Pickup", position: "TE", team: "ARI", value: 600 },
  } as unknown as Record<string, SleeperPlayer>;
  const lg = (id: string, name: string, reserveSlots: number) =>
    ({ league_id: id, name, roster_positions: ["WR", "BN"], settings: { reserve_slots: reserveSlots } } as unknown as SleeperLeague);
  const rosterOf = (owner: string, players: string[], reserve: string[] = []) =>
    ({ owner_id: owner, players, reserve, taxi: [] } as unknown as SleeperRoster);
  const ALPHA = lg("A", "Alpha", 1);
  const BRAVO = lg("B", "Bravo", 0);
  const OVERVIEW: Record<string, LeagueOverviewEntry> = {
    // Alpha: lowest is Low Guy (800); Ir Guy sits in the one IR slot with no overflow, so he's off.
    A: { league: ALPHA, rosters: [rosterOf("me", ["low", "mid", "irGuy"], ["irGuy"])], picks: [], userMap: {} },
    // Bravo: Hot Pickup is rostered by someone else; lowest is Mid Guy (2500), nothing beats it.
    B: { league: BRAVO, rosters: [rosterOf("me", ["mid"]), rosterOf("other", ["hot"])], picks: [], userMap: {} },
  };
  const DATA: WeeklyValueRisers = {
    latestDate: "2026-10-14",
    baseDate: "2026-10-07",
    risers: [
      { playerId: "hot", from: 1500, to: 2200, gain: 700 },
      { playerId: "warm", from: 200, to: 600, gain: 400 },
    ],
  };

  function renderWatch(state: Partial<typeof risers.state> = {}, props: Partial<React.ComponentProps<typeof TodoHub>> = {}) {
    risers.state = { data: DATA, error: null, loading: false, retry: vi.fn(), ...state };
    return renderHub({
      view: "WAIVER_WATCH",
      leagues: [BRAVO, ALPHA],
      players: WW_PLAYERS,
      leagueOverviewData: OVERVIEW,
      done: { "irEligible:A:p2": { at: NOW + 1 } },
      ...props,
    });
  }

  it("is its own tab, last in the row", () => {
    const { setView } = renderHub();
    expect(tabTexts().at(-1)).toBe("Waiver Watch");
    fireEvent.click(screen.getByRole("tab", { name: "Waiver Watch" }));
    expect(setView).toHaveBeenCalledWith("WAIVER_WATCH");
  });

  it("lists leagues in the user's Sleeper order, highlighting one whose rising free agent beats the lowest player", () => {
    renderWatch();
    // Sleeper order is the list order here (Bravo, then Alpha); the upgrade doesn't move Alpha up.
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Bravo", "Alpha"]);
    expect(screen.getByText("1 league has a rising free agent worth more than your lowest player.")).toBeTruthy();
    const alpha = within(screen.getByRole("region", { name: "Alpha" }));
    expect(alpha.getByText("Upgrade +1,400")).toBeTruthy();
    expect(alpha.getByText("Worth more than Low Guy")).toBeTruthy();
    expect(alpha.getByText("+700")).toBeTruthy();
    expect(alpha.queryByText("Ir Guy")).toBeNull();
    const bravo = within(screen.getByRole("region", { name: "Bravo" }));
    expect(bravo.queryByText("Hot Pickup")).toBeNull();
    expect(bravo.getByText("Warm Pickup")).toBeTruthy();
    expect(bravo.queryByText(/Worth more than/)).toBeNull();
  });

  it("links each league to Sleeper and its roster in the app", () => {
    const { onOpenInApp } = renderWatch();
    const alpha = within(screen.getByRole("region", { name: "Alpha" }));
    expect(alpha.getByRole("link", { name: /Open in Sleeper/ }).getAttribute("href")).toBe("https://sleeper.com/leagues/A");
    fireEvent.click(alpha.getByRole("button", { name: "Open in app" }));
    expect(onOpenInApp).toHaveBeenCalledWith("A", "ROSTERS");
  });

  it("leaves out the move list's Done section and season notes", () => {
    renderWatch({}, { isInSeason: false });
    expect(screen.queryByText(/Marked done this week/)).toBeNull();
    expect(screen.queryByText(/Offseason/)).toBeNull();
    cleanup();
    renderWatch({}, { lineupReady: false });
    expect(screen.queryByText(/lineup moves will appear/)).toBeNull();
  });

  it("still shows your lowest players while the risers fail to load, with Retry", () => {
    const retry = vi.fn();
    renderWatch({ data: null, error: "boom", retry });
    expect(within(screen.getByRole("region", { name: "Alpha" })).getByText("Low Guy")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalled();
  });

  it("says when there isn't a week of value history yet", () => {
    renderWatch({ data: null });
    expect(screen.getByText(/need a week of value history/)).toBeTruthy();
  });

  it("stage 17: a Breakout badge on a riser the model sees breaking out, and the model's other free-agent breakouts", () => {
    const jump = (id: string, from: number, to: number): ModelJump => ({
      sleeperId: id, name: id, pos: "WR", team: "DET", direction: "up", from, to, delta: to - from, week: 13, baseWeeks: [9, 10, 11],
    });
    const list = [jump("hot", 8, 14), jump("warm", 5, 11), jump("mid", 6, 12), jump("p1", 7, 13)];
    jumps.state = { data: { week: 13, takenAt: NOW, jumps: list, byId: new Map(list.map((j) => [j.sleeperId, j])) }, loading: false, error: null };
    try {
      renderWatch();
      const alpha = within(screen.getByRole("region", { name: "Alpha" }));
      // Hot Pickup is a value riser and a model breakout: badged in place.
      expect(alpha.getAllByText("Breakout").length).toBeGreaterThanOrEqual(1);
      // Ace Runner isn't a value riser but the model sees him breaking out; Mid Guy is on Alpha's roster.
      expect(alpha.getByText("Breaking out (model)")).toBeTruthy();
      expect(alpha.getByText("Ace Runner")).toBeTruthy();
      expect(alpha.getByText("7.0 → 13.0")).toBeTruthy();
      const bravo = within(screen.getByRole("region", { name: "Bravo" }));
      // In Bravo, Hot Pickup is rostered and Warm Pickup is a riser; nobody else is free.
      expect(bravo.queryByText("Hot Pickup")).toBeNull();
      expect(screen.getByText(/rose 3\+ points and 30% from weeks 9–11 to week 13/)).toBeTruthy();
    } finally {
      jumps.state = { data: null, loading: false, error: null };
    }
  });
});

describe("TodoHub — playoff odds on every league (10/14)", () => {
  const entry = (leagueId: string) => ({
    league: { league_id: leagueId }, rosters: [{ roster_id: 4, owner_id: "me", players: [] }], picks: [], userMap: {},
  }) as unknown as LeagueOverviewEntry;
  const sim = (playoff_odds: number) => ({
    4: { league_id: "x", roster_id: 4, playoff_odds, title_odds: 0, expected_wins: 0, avg_finish: 0, finish_range: null, computed_at: null },
  });
  const props = {
    leagueOverviewData: { A: entry("A"), B: entry("B") },
    leagueSimCache: { B: sim(62) },
    committedSimsByLeague: { A: { 4: { rosterId: 4, wins: 0, losses: 0, ties: 0, pointsFor: 0, playoffOdds: 8 } } },
  };

  it("each league card's odds, colored like League Overview", () => {
    renderHub(props);
    const bravo = within(screen.getByRole("region", { name: "Bravo" }));
    const alpha = within(screen.getByRole("region", { name: "Alpha" }));
    // Site revamp R2: good for you = text-good, bad for you = text-bad.
    expect(bravo.getByText("62% playoff").className).toContain("text-good");
    expect(alpha.getByText("8% playoff").className).toContain("text-bad");
  });

  it("says No sim for a league that has never been simulated", () => {
    renderHub({ ...props, leagueSimCache: {}, committedSimsByLeague: {} });
    expect(within(screen.getByRole("region", { name: "Bravo" })).getByText("No sim")).toBeTruthy();
  });

  it("Waiver Watch: on each league card", () => {
    risers.state = { data: null, error: null, loading: false, retry: vi.fn() };
    renderHub({ ...props, view: "WAIVER_WATCH" });
    expect(within(screen.getByRole("region", { name: "Alpha" })).getByText("8% playoff")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Bravo" })).getByText("62% playoff")).toBeTruthy();
  });
});

// Site revamp R11: dues owed and commissioner chores, each on its own tab (12/03), open the Management screen.
describe("TodoHub — money and commissioner chores", () => {
  it("lists dues owed on Money and the leagues you run on Commissioner, not with the lineup moves", () => {
    renderHub({ moneyItems: [MY_DUES, COMM] });
    expect(screen.queryByText("You owe 2027 dues")).toBeNull();
    expect(screen.queryByText("2 owners owe dues")).toBeNull();
    cleanup();
    renderHub({ moneyItems: [MY_DUES, COMM], view: "MONEY" });
    expect(within(screen.getByRole("region", { name: "Alpha" })).getByText("You owe 2027 dues")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Bravo" })).toBeNull();
    cleanup();
    renderHub({ moneyItems: [MY_DUES, COMM], view: "COMMISSIONER" });
    expect(within(screen.getByRole("region", { name: "Bravo" })).getByText("2 owners owe dues")).toBeTruthy();
  });

  it("opens the Management screen on the league", () => {
    const onOpenManagement = vi.fn();
    const handlers = renderHub({ moneyItems: [MY_DUES], onOpenManagement, view: "MONEY" });
    fireEvent.click(within(screen.getByRole("region", { name: "Alpha" })).getByRole("button", { name: "Open in app" }));
    expect(onOpenManagement).toHaveBeenCalledWith("MY_MONEY", "A");
    expect(handlers.onOpenInApp).not.toHaveBeenCalled();
  });

  it("marks one done like any other item", () => {
    const handlers = renderHub({ items: [], moneyItems: [COMM], view: "COMMISSIONER" });
    fireEvent.click(screen.getByRole("button", { name: /Done: 2 owners owe dues/ }));
    expect(handlers.onMarkDone).toHaveBeenCalledWith([{ key: "commDues:B:2027:", final: false }]);
  });
});

describe("TodoHub — offers waiting (site revamp R13)", () => {
  const OFFER = {
    id: "o1", user_id: "u", league_id: "B", partner_roster_id: 3, partner_name: "stormchaser",
    give_players: [{ player_id: "p1", name: "Ace Runner", position: "RB", value: 1 }], give_picks: [],
    receive_players: [{ player_id: "p2", name: "Bo Catcher", position: "WR", value: 1 }], receive_picks: [],
    source: "CALCULATOR" as const, initiated_by: "THEM" as const, status: "PENDING" as const, counter_details: null,
    attempted_at: new Date(NOW - 3 * HOUR).toISOString(), resolved_at: null,
  };

  it("lists an offer another owner sent on Trading, counted on its tab, and opens Trade History in its league", () => {
    const onOpenTradeHistory = vi.fn();
    const handlers = renderHub({ tradeAttempts: [OFFER, { ...OFFER, id: "o2", initiated_by: "ME" }], onOpenTradeHistory, view: "TRADING" });
    expect(screen.getByRole("tab", { name: /Trading/ }).textContent).toContain("1");
    const league = screen.getByRole("region", { name: "Bravo" });
    expect(within(league).getByText("stormchaser offers Bo Catcher for Ace Runner.")).toBeTruthy();
    expect(within(league).getByText(/Offer waiting 3 hours/)).toBeTruthy();
    fireEvent.click(within(league).getByRole("button", { name: "Open in app" }));
    expect(onOpenTradeHistory).toHaveBeenCalledWith("B");
    expect(handlers.onOpenInApp).not.toHaveBeenCalled();
  });
});
