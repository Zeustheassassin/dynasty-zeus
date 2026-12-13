// @vitest-environment jsdom
// Startup draft plan S5 (2026-12-10): Draft → Startup Board. The user, 12/09: "a blend that essentially shows the best
// players available based on my model and the actual fantasy calc value ... you need to take one of these 3 now
// because they are the best overall blend". The screen shows the pool S4 builds (hooks/useStartupPool.ts, mocked here
// down to the pure builder so what the screen asks it for is checked): which startup, its season, what it takes and
// who is taken come from the app's one draft watch, or from the date when the league has no startup to read.
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, within, act } from "@testing-library/react";
import { useState } from "react";
import type { SleeperDraftPick, SleeperLeague, SleeperNFLState, SleeperRoster } from "@/lib/types";
import type { ListedDraft, MyDraftRow } from "@/lib/helpers/myDrafts";
import type { StartupClass } from "@/lib/helpers/startupClass";
import type { UseStartupPoolInput } from "@/hooks/useStartupPool";
import { AppSettingsContext } from "@/lib/AppSettingsContext";
import { DraftNightProvider } from "@/lib/DraftNightContext";
import { LeagueProvider } from "@/lib/LeagueContext";
import { NO_DRAFT_NIGHT, type DraftNightState } from "@/hooks/useDraftNight";
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/settings/appSettings";

const h = vi.hoisted(() => ({
  calls: [] as UseStartupPoolInput[],
  modeled: 4,
  players: {
    a: { full_name: "Alpha Back", position: "RB", team: "KC", age: 24 },
    b: { full_name: "Bravo Wide", position: "WR", team: "SF", age: 26 },
    c: { full_name: "Charlie Pass", position: "QB", team: "DET", age: 29 },
    d: { full_name: "Delta End", position: "TE", team: "NYG", age: 25 },
  } as Record<string, { full_name: string; position: string; team: string; age: number }>,
  // Model and market per player: the blend is half of each.
  model: { a: 10000, b: 8000, c: 4000 } as Record<string, number>,
  market: { a: 8000, b: 6000, c: 6000, d: 1600 } as Record<string, number>,
  pickValues: { "2027-1.01": 8000, "2027-1.02": 6000, "2027-2.01": 3000, "2027-2.02": 1000 } as Record<string, number>,
  // S6: the startup's own 30-second read, and the user's past kicker startups.
  live: { read: null, error: false, busy: false, refresh: () => {} } as { read: unknown; error: boolean; busy: boolean; refresh: () => void },
  liveCalls: [] as [string | null, boolean][],
  history: [] as { teams: number; kickerPickNos: number[] }[],
  historyCalls: [] as [string | null, number, string | null, boolean][],
}));
vi.mock("@/lib/PlayersContext", () => ({ usePlayers: () => h.players }));
vi.mock("@/hooks/useLiveStartupDraft", () => ({
  STARTUP_LIVE_POLL_MS: 30_000,
  useLiveStartupDraft: (id: string | null, live: boolean) => { h.liveCalls.push([id, live]); return h.live; },
}));
vi.mock("@/hooks/useKickerStartupHistory", () => ({
  useKickerStartupHistory: (userId: string | null, season: number, exclude: string | null, on: boolean) => {
    h.historyCalls.push([userId, season, exclude, on]);
    return { startups: on && userId ? h.history : [], status: on && userId ? "ready" : "off" };
  },
}));
vi.mock("@/hooks/useDraftBoardClass", () => ({ useDraftBoardClass: () => ({ classYear: 2027, source: "espn", ready: true }) }));
vi.mock("@/hooks/useStartupPool", async () => {
  const { buildStartupPool } = await import("@/lib/helpers/startupPool");
  return {
    useStartupPool: (input: UseStartupPoolInput) => {
      h.calls.push(input);
      const read = input.read;
      if (!input.league || !input.season || !read || input.enabled === false) return { pool: null, kind: null, status: "off", sources: null };
      const pool = buildStartupPool({
        kind: read.kind, players: h.players, market: h.market, model: new Map(h.modeled ? Object.entries(h.model) : []),
        adp: new Map([["a", 1.5], ["d", 40.2]]), drafted: input.drafted,
        picks: read.kind === "kickers"
          ? { season: input.season, teams: read.teams, rounds: read.rookieRounds, taken: read.kickers.length, values: h.pickValues, marketValues: { "2027-1": 2900, "2027-2": 1700 } }
          : null,
        rookies: read.kind === "rookies" ? [{ playerId: "r1", name: "Rookie Uno", pos: "WR", team: null, place: 1, ovr: 1, value: 7900 }] : null,
      });
      return {
        pool, kind: read.kind, status: "ready",
        sources: { values: "player", modelRun: h.modeled ? { season: 2026, week: 14, taken_at: "2026-12-10T12:50:00Z", info: {} } : null, modeled: h.modeled, adpKey: "adp_dynasty_2qb", adpCount: 2, boardOrder: read.kind === "rookies" ? "league" : null },
      };
    },
  };
});

import StartupBoardTab from "@/components/draftHub/StartupBoardTab";

const NOW = Date.UTC(2026, 11, 10, 18, 0);
const LEAGUE = {
  league_id: "L1", name: "New Startup", season: "2027", total_rosters: 2,
  roster_positions: ["QB", "RB", "WR", "TE", "SUPER_FLEX", "BN"], scoring_settings: { rec: 1 }, settings: { draft_rounds: 2 },
} as unknown as SleeperLeague;
const OTHER = { ...LEAGUE, league_id: "L2", name: "Second Startup" } as SleeperLeague;
const ROSTERS = [{ roster_id: 1, owner_id: "me" }, { roster_id: 2, owner_id: "bob" }] as SleeperRoster[];
const IN_SEASON = { season: "2026", season_type: "regular", week: 14 } as SleeperNFLState;
const OFFSEASON = { season: "2026", season_type: "post", week: 1 } as SleeperNFLState;

const draft = (over: Partial<ListedDraft> = {}): ListedDraft => ({
  draft_id: "S1", league_id: "L1", season: "2027", status: "drafting", type: "snake",
  start_time: Date.UTC(2027, 0, 12, 18, 0), last_picked: NOW, settings: { teams: 2, rounds: 10 }, metadata: {}, ...over,
}) as ListedDraft;
const pick = (pick_no: number, roster_id: number, player_id: string, position: string, first: string, last: string): SleeperDraftPick =>
  ({ pick_no, roster_id, player_id, round: Math.ceil(pick_no / 2), metadata: { first_name: first, last_name: last, position, years_exp: "3" } }) as SleeperDraftPick;
const row = (over: Partial<MyDraftRow> = {}): MyDraftRow => ({
  draftId: "S1", leagueId: "L1", leagueName: "New Startup", kind: "startup", status: "drafting", group: "clock", total: 20, made: 2,
  current: { slot: "2.01" }, mine: [{ slot: "2.01" }], myNextIn: 0, ...over,
}) as unknown as MyDraftRow;

function nightOf(drafts: ListedDraft[], picks: Record<string, SleeperDraftPick[]>, rows: MyDraftRow[], refresh = vi.fn()): DraftNightState {
  return {
    ...NO_DRAFT_NIGHT, rows,
    watch: {
      check: {
        drafts, failed: [], read: 0, checkedAt: NOW,
        entries: new Map(drafts.map((d) => [d.draft_id, { key: "k", picks: picks[d.draft_id] ?? [], tradedPicks: [], fetchedAt: NOW }])),
      },
      error: null, refreshing: false, refresh,
    },
  };
}

function Harness({ night, league = LEAGUE, nflState = OFFSEASON, calls = {}, user, spies }: {
  night?: DraftNightState; league?: SleeperLeague | null; nflState?: SleeperNFLState; calls?: Record<string, StartupClass>;
  user?: { user_id: string };
  spies: { openPlayer: (id: string) => void; onSwitchLeague: (id: string) => void; onOpenAllDrafts: () => void; settings?: (s: AppSettings) => void };
}) {
  const [settings, setSettings] = useState<AppSettings>({ ...DEFAULT_SETTINGS, startupCalls: calls });
  return (
    <AppSettingsContext.Provider value={{
      settings, loaded: true,
      updateSettings: (fn: (prev: AppSettings) => AppSettings) => setSettings((prev) => { const next = fn(prev); spies.settings?.(next); return next; }),
    } as never}>
      <DraftNightProvider value={night}>
        <LeagueProvider selectedLeague={league} rosters={league ? ROSTERS : []} users={{}}>
          <StartupBoardTab user={user} leagues={[LEAGUE, OTHER]} nflState={nflState} openPlayer={spies.openPlayer} onSwitchLeague={spies.onSwitchLeague} onOpenAllDrafts={spies.onOpenAllDrafts} />
        </LeagueProvider>
      </DraftNightProvider>
    </AppSettingsContext.Provider>
  );
}
const spies = () => ({ openPlayer: vi.fn(), onSwitchLeague: vi.fn(), onOpenAllDrafts: vi.fn(), settings: vi.fn() });
const lastCall = () => h.calls[h.calls.length - 1];
/** The three cards: "The three to take now" once the room is read for the user's picks, "The best three left" before. */
const best = () => within(screen.getByRole("region", { name: /^(The three to take now|The best three left)$/ }));
/** The table's body rows as text, tier headings included. */
const tableRows = () => within(screen.getByRole("table", { name: "Startup board" })).getAllByRole("row").slice(1);
const rowOf = (name: string) => tableRows().find((tr) => tr.textContent?.includes(name))!;

beforeEach(() => {
  localStorage.clear();
  h.calls = [];
  h.modeled = 4;
  h.live = { read: null, error: false, busy: false, refresh: () => {} };
  h.liveCalls = [];
  h.history = [];
  h.historyCalls = [];
  vi.useFakeTimers({ shouldAdvanceTime: true, now: NOW });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("Startup Board: a league with no startup to read", () => {
  it("asks for a league first", () => {
    render(<Harness league={null} spies={spies()} />);
    expect(screen.getByText(/Pick a league first/)).toBeTruthy();
  });

  it("in Weeks 1–17 shows what a startup held today would see: the board's class, kickers by the date", () => {
    render(<Harness nflState={IN_SEASON} spies={spies()} />);
    expect(screen.getByText(/Drafts aren't read in Weeks 1–17, so this is the board a startup in New Startup held today would see\./)).toBeTruthy();
    // December 2026: before the 2027 NFL draft, no K slot in the lineup, so kickers stand for the 2027 rookie picks.
    expect(lastCall()).toMatchObject({ season: "2027", rosterCount: 2, enabled: true, drafted: null });
    expect(lastCall().read).toMatchObject({ kind: "kickers", basis: "timing", teams: 2, rookieRounds: 2, kickers: [] });
    expect(screen.getByText(/by the date: before the NFL draft, no K slot in the lineup/)).toBeTruthy();
    expect(screen.getByText("New Startup · 2027 class")).toBeTruthy();
  });

  it("names the first three by the blend, each with his numbers and how many share his tier", () => {
    render(<Harness night={nightOf([], {}, [])} spies={spies()} />);
    expect(screen.getByText(/Sleeper lists no startup for New Startup this season/)).toBeTruthy();
    expect(screen.getByText("The first three off this board")).toBeTruthy();
    const cards = best().getAllByRole("listitem");
    // Alpha Back 9,000 (10,000 and 8,000), rookie pick 1.01 at the user's 8,000, Bravo Wide 7,000.
    expect(cards.map((li) => li.textContent)).toEqual([
      expect.stringContaining("Best left#1 · Tier 1"), expect.stringContaining("Second#2 · Tier 1"), expect.stringContaining("Third#3 · Tier 2"),
    ]);
    expect(within(cards[0]).getByRole("button", { name: "Alpha Back" })).toBeTruthy();
    expect(cards[0].textContent).toContain("9,000blend");
    expect(cards[0].textContent).toContain("Model 10,000 · FantasyCalc 8,000");
    expect(cards[0].textContent).toContain("+2,000");
    expect(cards[0].textContent).toContain("2 in tier 1");
    expect(cards[0].textContent).toContain("ADP 1.5");
    // A pick is the user's Pick Values, not a blend, with FantasyCalc's price beside it.
    expect(cards[1].textContent).toContain("Rookie pick 1.01");
    expect(cards[1].textContent).toContain("The next kicker taken is this pick");
    expect(cards[1].textContent).toContain("8,000your Pick Values");
    expect(cards[1].textContent).toContain("FantasyCalc 2,900");
    // What can be taken now in each tier: pick 1.02 is tier 2 too, but it can't be had until 1.01 is gone.
    expect(best().getByText("By tier: T1 2 · T2 1 · T3 1 · T8 1")).toBeTruthy();
  });

  it("lists the whole pool in the blend's order under tier headings, both numbers and the gap on every row", () => {
    render(<Harness spies={spies()} />);
    expect(tableRows().map((tr) => tr.textContent)).toEqual([
      "Tier 1 · 7,200 to 9,000 · 2",
      expect.stringMatching(/^1RB1Alpha BackKC · 249,000T110,0008,000\+2,0001\.5$/),
      expect.stringMatching(/^2RPPICKRookie pick 1\.01Next kicker taken8,000T1—2,900\+5,100—$/),
      "Tier 2 · 5,760 to 7,199 · 2",
      expect.stringMatching(/^3WR1Bravo WideSF · 267,000T28,0006,000\+2,000—$/),
      expect.stringMatching(/^4RPPICKRookie pick 1\.02kicker 26,000T2—2,900\+3,100—$/),
      "Tier 3 · 4,608 to 5,759 · 1",
      expect.stringMatching(/^5QB1Charlie PassDET · 295,000T34,0006,000−2,000—$/),
      "Tier 5 · 2,950 to 3,686 · 1",
      expect.stringMatching(/^6RPPICKRookie pick 2\.01kicker 33,000T5—1,700\+1,300—$/),
      // No model line: moved as his position's nearest-priced peers are (none here, so the market's value).
      "Tier 8 · 1,510 to 1,887 · 1",
      expect.stringMatching(/^7TE1Delta EndNYG · 25No model line1,600T8—1,600—40\.2$/),
      "Tier 10 · 967 to 1,207 · 1",
      expect.stringMatching(/^8RPPICKRookie pick 2\.02kicker 41,000T10—1,700−700—$/),
    ]);
    // Nobody is taken: no Left / Everyone switch.
    expect(screen.queryByRole("group", { name: "Show" })).toBeNull();
  });

  it("filters by position and by name, and a name opens the player's card", () => {
    const s = spies();
    render(<Harness spies={s} />);
    fireEvent.click(within(screen.getByRole("group", { name: "Position" })).getByRole("button", { name: "Picks" }));
    expect(tableRows().filter((tr) => !tr.textContent?.startsWith("Tier")).map((tr) => tr.textContent?.slice(0, 22))).toEqual([
      "2RPPICKRookie pick 1.0", "4RPPICKRookie pick 1.0", "6RPPICKRookie pick 2.0", "8RPPICKRookie pick 2.0",
    ]);
    fireEvent.click(within(screen.getByRole("group", { name: "Position" })).getByRole("button", { name: "All" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Search players" }), { target: { value: "bravo" } });
    expect(tableRows().map((tr) => tr.textContent?.slice(0, 16))).toEqual(["Tier 2 · 5,760 t", "3WR1Bravo WideSF"]);
    fireEvent.click(within(rowOf("Bravo Wide")).getByRole("button", { name: "Bravo Wide" }));
    expect(s.openPlayer).toHaveBeenCalledWith("b");
  });

  it("can be looked at as the other kind of startup, and back", () => {
    render(<Harness spies={spies()} />);
    const takes = within(screen.getByRole("group", { name: "What the startup takes" }));
    expect(takes.getByRole("button", { name: "Kicker picks" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(takes.getByRole("button", { name: "Rookies" }));
    expect(lastCall().read).toMatchObject({ kind: "rookies", call: "rookies", auto: "kickers" });
    expect(screen.getByText(/It takes the 2027 rookies \(your call; the date says kicker picks\)/)).toBeTruthy();
    // The board's rookie at the user's Pick Values for his place, marked as the board's; no pick rows.
    expect(rowOf("Rookie Uno").textContent).toMatch(/Your board #17,900T1/);
    expect(screen.queryByText(/Rookie pick 1\.01/)).toBeNull();
    expect(within(screen.getByRole("group", { name: "Position" })).queryByRole("button", { name: "Picks" })).toBeNull();
    fireEvent.click(takes.getByRole("button", { name: "Kicker picks" }));
    expect(lastCall().read).toMatchObject({ kind: "kickers", call: null });
  });

  it("says so when the model's save couldn't be read, and when the class's picks have no value", () => {
    h.modeled = 0;
    const saved = h.pickValues;
    h.pickValues = {};
    render(<Harness spies={spies()} />);
    expect(screen.getByText(/The model's next-season save couldn't be read, so right now this is FantasyCalc's order alone/)).toBeTruthy();
    h.pickValues = saved;
  });
});

describe("Startup Board: the league's startup under way", () => {
  // Alpha Back went 1.01 and a kicker 1.02: the kicker is rookie pick 1.01.
  const PICKS = { S1: [pick(1, 2, "a", "RB", "Alpha", "Back"), pick(2, 1, "k1", "K", "Kick", "One")] };

  it("reads the startup the watch holds: its season, what its picks say it takes and who is gone", () => {
    render(<Harness night={nightOf([draft()], PICKS, [row()])} spies={spies()} />);
    expect(lastCall().season).toBe("2027");
    expect(lastCall().read).toMatchObject({ kind: "kickers", basis: "kickers", picksMade: 2, teams: 2, rookieRounds: 2 });
    expect(lastCall().read!.kickers.map((k) => [k.n, k.slot, k.playerId])).toEqual([[1, "1.01", "k1"]]);
    expect([...lastCall().drafted!]).toEqual(expect.arrayContaining(["a", "k1", "name:alphaback"]));
    expect(screen.getByText(/On pick 2\.01 · 2 of 20 made\. You're on the clock\./)).toBeTruthy();
    expect(screen.getByText(/1 kicker taken, no K slot in the lineup/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open in Sleeper ↗" }).getAttribute("href")).toBe("https://sleeper.com/draft/nfl/S1");
  });

  it("on the clock: take one of these 3 now, of what is left, the next kicker's pick among them", () => {
    render(<Harness night={nightOf([draft()], PICKS, [row()])} spies={spies()} />);
    expect(screen.getByText("Take one of these 3 now")).toBeTruthy();
    const cards = best().getAllByRole("listitem");
    expect(cards.map((li) => li.textContent)).toEqual([
      expect.stringContaining("Bravo Wide"), expect.stringContaining("Rookie pick 1.02"), expect.stringContaining("Charlie Pass"),
    ]);
    // Tier 2 held Bravo Wide and pick 1.02; tier 3 Charlie Pass alone.
    expect(cards[0].textContent).toContain("2 left in tier 2");
    expect(cards[2].textContent).toContain("Last of tier 3");
    expect(best().getByText("Left by tier: T2 2 · T3 1 · T8 1")).toBeTruthy();
  });

  it("not on the clock: the best three left, and when the user picks next", () => {
    render(<Harness night={nightOf([draft()], PICKS, [row({ group: "drafting", myNextIn: 3 })])} spies={spies()} />);
    expect(screen.getByText("The best three left")).toBeTruthy();
    expect(screen.getByText(/Your next pick: 2\.01, in 3 picks\./)).toBeTruthy();
  });

  it("lists who is left, and everyone on request with the taken struck out", () => {
    render(<Harness night={nightOf([draft()], PICKS, [row()])} spies={spies()} />);
    const show = within(screen.getByRole("group", { name: "Show" }));
    expect(show.getByRole("button", { name: "Left (4)" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("button", { name: "Alpha Back" })).toBeNull();
    expect(tableRows()[0].textContent).toBe("Tier 2 · 5,760 to 7,199 · 2 of 2 left");
    expect(rowOf("Rookie pick 1.02").textContent).toContain("Next kicker taken");
    fireEvent.click(show.getByRole("button", { name: "Everyone" }));
    expect(tableRows()[0].textContent).toBe("Tier 1 · 7,200 to 9,000 · 0 of 2 left");
    expect(rowOf("Alpha Back").textContent).toContain("Taken");
    expect(rowOf("Rookie pick 1.01").textContent).toContain("Taken");
  });

  it("the user's call for the startup is the account's, the one All My Drafts sets", () => {
    const s = spies();
    render(<Harness night={nightOf([draft()], PICKS, [row()])} spies={s} />);
    const takes = within(screen.getByRole("group", { name: "What the startup takes" }));
    fireEvent.click(takes.getByRole("button", { name: "Rookies" }));
    expect(s.settings).toHaveBeenLastCalledWith(expect.objectContaining({ startupCalls: { S1: "rookies" } }));
    expect(lastCall().read).toMatchObject({ kind: "rookies", call: "rookies", auto: "kickers" });
    // Back to what the picks say clears the call.
    fireEvent.click(takes.getByRole("button", { name: "Kicker picks" }));
    expect(s.settings).toHaveBeenLastCalledWith(expect.objectContaining({ startupCalls: {} }));
  });

  it("a saved call is read", () => {
    render(<Harness night={nightOf([draft()], PICKS, [row()])} calls={{ S1: "rookies" }} spies={spies()} />);
    expect(lastCall().read).toMatchObject({ kind: "rookies", call: "rookies" });
  });

  it("before it starts: nobody taken, the start time, the first three", () => {
    const pre = draft({ status: "pre_draft", last_picked: 0 });
    render(<Harness night={nightOf([pre], {}, [row({ status: "pre_draft", group: "pre", current: null, myNextIn: null, made: 0 })])} spies={spies()} />);
    expect(screen.getByText(/The startup hasn't started: set for /)).toBeTruthy();
    expect(lastCall().read).toMatchObject({ kind: "kickers", basis: "timing", picksMade: 0 });
    expect(screen.getByText("The first three off this board")).toBeTruthy();
  });

  it("once it is done: everyone, who went, and no three to take", () => {
    const done = draft({ status: "complete" });
    render(<Harness night={nightOf([done], PICKS, [row({ status: "complete", group: "done", current: null })])} spies={spies()} />);
    expect(screen.getByText(/The startup is done: 2 picks\./)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "The best three left" })).toBeNull();
    // S8: a finished startup opens on its report; the board is one tap away.
    fireEvent.click(within(screen.getByRole("group", { name: "View" })).getByRole("button", { name: "Best available" }));
    expect(within(screen.getByRole("group", { name: "Show" })).getByRole("button", { name: "Everyone" }).getAttribute("aria-pressed")).toBe("true");
    expect(rowOf("Alpha Back").textContent).toContain("Taken");
  });

  it("left: one row for the next kicker; the later picks under Picks and Everyone", () => {
    render(<Harness night={nightOf([draft()], PICKS, [row()])} spies={spies()} />);
    expect(screen.queryByText("Rookie pick 2.01")).toBeNull();
    fireEvent.click(within(screen.getByRole("group", { name: "Position" })).getByRole("button", { name: "Picks" }));
    expect(tableRows().filter((tr) => !tr.textContent?.startsWith("Tier")).map((tr) => tr.textContent?.slice(0, 22))).toEqual([
      "4RPPICKRookie pick 1.0", "6RPPICKRookie pick 2.0", "8RPPICKRookie pick 2.0",
    ]);
  });

  it("links the user's other startups, which become the selected league", () => {
    const s = spies();
    const night = nightOf([draft(), draft({ draft_id: "S2", league_id: "L2" })], PICKS,
      [row(), row({ draftId: "S2", leagueId: "L2", leagueName: "Second Startup", group: "drafting" })]);
    render(<Harness night={night} spies={s} />);
    fireEvent.click(screen.getByRole("button", { name: "Second Startup" }));
    expect(s.onSwitchLeague).toHaveBeenCalledWith("L2");
    fireEvent.click(screen.getByRole("button", { name: "All My Drafts" }));
    expect(s.onOpenAllDrafts).toHaveBeenCalled();
  });
});

describe("Startup Board: the live startup (S6)", () => {
  // Two teams, snake: column 1 is Bob's (roster 2), column 2 the user's. Bob took Alpha Back at 1.01, the user a kicker
  // at 1.02 (rookie pick 1.01); 2.01 (column 2 again) is the user's, on the clock.
  const LIVE = draft({ slot_to_roster_id: { 1: 2, 2: 1 } });
  const PICKS = { S1: [pick(1, 2, "a", "RB", "Alpha", "Back"), pick(2, 1, "k1", "K", "Kick", "One")] };
  const ME = { user_id: "me" };

  it("reads the startup on its own every 30 seconds while it is under way, and the watch's read until that is in", () => {
    render(<Harness night={nightOf([LIVE], PICKS, [row()])} user={ME} spies={spies()} />);
    expect(h.liveCalls[h.liveCalls.length - 1]).toEqual(["S1", true]);
    expect(screen.getByText(/again every 2 minutes, or Refresh/)).toBeTruthy();
    cleanup();
    // The faster read has Bravo Wide gone at 2.01 too: the board, the clock and the read time follow it.
    h.live = {
      read: { draftId: "S1", picks: [...PICKS.S1, pick(3, 1, "b", "WR", "Bravo", "Wide")], tradedPicks: [], readAt: NOW + 60_000 },
      error: false, busy: false, refresh: () => {},
    };
    render(<Harness night={nightOf([LIVE], PICKS, [row()])} user={ME} spies={spies()} />);
    expect([...lastCall().drafted!]).toEqual(expect.arrayContaining(["a", "k1", "b"]));
    expect(screen.getByText(/On pick 2\.02 · 3 of 20 made\./)).toBeTruthy();
    expect(screen.getByText(/again every 30 seconds while this tab is open/)).toBeTruthy();
    // Bob is on 2.02; the three are read for the user's next pick.
    expect(screen.getByText("For your pick 3.02: the three to take if they are there")).toBeTruthy();
  });

  it("a finished or not started startup isn't read on its own", () => {
    render(<Harness night={nightOf([draft({ status: "complete" })], PICKS, [row({ group: "done" })])} spies={spies()} />);
    expect(h.liveCalls[h.liveCalls.length - 1]).toEqual(["S1", false]);
  });

  it("works out the clock from the freshest picks when it knows the rosters and the user", () => {
    // The watch's row (2 minutes old) says drafting; the picks say the user is on 2.01.
    render(<Harness night={nightOf([LIVE], PICKS, [row({ group: "drafting", myNextIn: 3 })])} user={ME} spies={spies()} />);
    expect(screen.getByText(/On pick 2\.01 · 2 of 20 made\. You're on the clock\./)).toBeTruthy();
    expect(screen.getByText("Take one of these 3 now")).toBeTruthy();
  });

  it("the draft grid: every round under its team, who took whom, the kicker's rookie pick, the clock", () => {
    const s = spies();
    render(<Harness night={nightOf([LIVE], PICKS, [row()])} user={ME} spies={s} />);
    fireEvent.click(within(screen.getByRole("group", { name: "View" })).getByRole("button", { name: "Draft grid" }));
    const grid = screen.getByRole("table", { name: "Startup draft board" });
    const trs = within(grid).getAllByRole("row");
    expect(trs[0].textContent).toBe("RdTeam 2You");
    expect(trs).toHaveLength(11);
    expect(trs[1].textContent).toBe("11.01A. BackRB1.02K. OneK → rookie 1.01");
    // Round 2 runs back: 2.02 under Bob, 2.01 (on the clock) under the user.
    expect(trs[2].textContent).toBe("22.022.01On the clock");
    expect(screen.queryByRole("table", { name: "Startup board" })).toBeNull();
    fireEvent.click(within(grid).getByRole("button", { name: "A. Back" }));
    expect(s.openPlayer).toHaveBeenCalledWith("a");
  });

  it("your team by lineup slot, the kicker held as a rookie pick", () => {
    render(<Harness night={nightOf([LIVE], PICKS, [row()])} user={ME} spies={spies()} />);
    expect(screen.getByText("Your team: 0 of 5 starters filled · rookie picks 1.01.")).toBeTruthy();
    fireEvent.click(within(screen.getByRole("group", { name: "View" })).getByRole("button", { name: "Your team" }));
    const starters = within(screen.getByRole("region", { name: "Your starters" }));
    expect(starters.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["QBOpen", "RBOpen", "WROpen", "TEOpen", "SFOpen"]);
    expect(within(screen.getByRole("region", { name: "Your rookie picks" })).getByRole("listitem").textContent).toBe("1.01K Kick One8,000");
  });

  it("a kicker pick says where the user's past kicker startups took that kicker", () => {
    // Kicker 2 went at pick 9 in a past 2-team startup: 5.01 here.
    h.history = [{ teams: 2, kickerPickNos: [5, 9, 12, 20] }];
    render(<Harness night={nightOf([LIVE], PICKS, [row()])} user={ME} spies={spies()} />);
    expect(h.historyCalls[h.historyCalls.length - 1]).toEqual(["me", 2027, "S1", true]);
    const card = best().getAllByRole("listitem").find((li) => li.textContent?.includes("Rookie pick 1.02"))!;
    expect(card.textContent).toContain("Rooms take kicker 2 near 5.01");
    // The ADP cell, then the chance he is there at the user's pick after this one (S9).
    expect(rowOf("Rookie pick 1.02").textContent).toMatch(/~9\d+%$/);
    expect(screen.getByText(/the middle of your 1 past kicker startups/)).toBeTruthy();
  });
});

describe("Startup Board: who goes before my next pick (S9)", () => {
  // The S6 room: Bob (roster 2) took Alpha Back at 1.01, the user a kicker at 1.02. The user is on 2.01 and picks again
  // at 3.02, after Bob's 2.02 and 3.01.
  const LIVE = draft({ slot_to_roster_id: { 1: 2, 2: 1 } });
  const PICKS = { S1: [pick(1, 2, "a", "RB", "Alpha", "Back"), pick(2, 1, "k1", "K", "Kick", "One")] };
  const ME = { user_id: "me" };
  const section = () => within(screen.getByRole("region", { name: "Before your next pick" }));

  it("on the clock: who to take now, and for each of the best how long the room leaves him", () => {
    render(<Harness night={nightOf([LIVE], PICKS, [row()])} user={ME} spies={spies()} />);
    expect(section().getByText("Who can wait")).toBeTruthy();
    expect(section().getByText(/^Take .+ now\.$/)).toBeTruthy();
    expect(section().getByText(/The room makes 2 picks before you pick again at 3\.02/)).toBeTruthy();
    // Read over his next four picks: 2.01 (now), 3.02, 4.01 and 5.02.
    expect(section().getByText(/Read over your next 4 picks \(2\.01, 3\.02, 4\.01, 5\.02\)/)).toBeTruthy();
    const plans = within(section().getByRole("table", { name: "The best on your board: take now or wait" })).getAllByRole("row");
    expect(plans[0].textContent).toBe("PlayerBlendNeedThere at 3.02There at 4.01There at 5.02Taking him first");
    expect(plans.slice(1).map((tr) => tr.textContent)).toEqual(expect.arrayContaining([
      expect.stringContaining("Bravo Wide"), expect.stringContaining("Rookie pick 1.02"), expect.stringContaining("Charlie Pass"),
    ]));
    // One is the one to take; taking him first is the best start, and the card of that player says so.
    const take = plans.slice(1).filter((tr) => tr.textContent?.includes("take now"));
    expect(take).toHaveLength(1);
    expect(take[0].textContent).toMatch(/best$/);
    expect(screen.getByRole("region", { name: "The three to take now" })).toBeTruthy();
    expect(best().getAllByText("Take now")).toHaveLength(1);
    expect(best().getAllByRole("listitem").filter((li) => /Second choice|Third choice/.test(li.textContent ?? ""))).toHaveLength(2);
    expect(best().getAllByText(/^Gone before 3\.02: \d+%$/).length).toBeGreaterThan(0);
    // The team picking between, with what it holds and what it is likely to take.
    expect(section().getByText("Picking between 2.01 and 3.02")).toBeTruthy();
    const team = section().getAllByRole("listitem");
    expect(team).toHaveLength(1);
    expect(team[0].textContent).toMatch(/^2\.02, 3\.01Team 2QB 0 · RB 1 · WR 0 · TE 0 · K 0.*→ /);
  });

  it("the board says for every player the chance he is there at the pick after this one", () => {
    render(<Harness night={nightOf([LIVE], PICKS, [row()])} user={ME} spies={spies()} />);
    const head = within(screen.getByRole("table", { name: "Startup board" })).getAllByRole("row")[0];
    expect(head.textContent).toContain("There at 3.02");
    expect(rowOf("Bravo Wide").textContent).toMatch(/\d+%$/);
  });

  it("a back of his has a backup still on the board: the handcuff is named under the three, with how long the room leaves him", () => {
    // The user took Alpha Back (KC) at 1.02; Echo Backup is the other KC back, far down the board.
    h.players.e = { full_name: "Echo Backup", position: "RB", team: "KC", age: 25 };
    h.market.e = 1000;
    try {
      const picks = { S1: [pick(1, 2, "k1", "K", "Kick", "One"), pick(2, 1, "a", "RB", "Alpha", "Back")] };
      render(<Harness night={nightOf([LIVE], picks, [row()])} user={ME} spies={spies()} />);
      const cuffs = best().getByText("Handcuffs").parentElement!;
      const line = within(cuffs).getByRole("listitem");
      expect(line.textContent).toMatch(/^Echo Backup backs up Alpha Back \(KC\)\. (About to go: the room takes him before 3\.02 \d+% of the time\. If you want your handcuff, take him now\.|He can wait: gone before 3\.02 \d+% of the time \(still there at 3\.02 \d+% · 4\.01 \d+% · 5\.02 \d+%\)\.)$/);
      // Nobody else's back is offered: Bravo Wide's team has no line.
      expect(within(cuffs).getAllByRole("listitem")).toHaveLength(1);
    } finally {
      delete h.players.e;
      delete h.market.e;
    }
  });

  it("not on the clock: who is likely there at the user's pick, and the teams picking before it", () => {
    // Bob is on 1.01 with nobody taken: the user's picks are 1.02 and 2.01, back to back.
    render(<Harness night={nightOf([LIVE], { S1: [] }, [row({ group: "drafting", made: 0, current: { slot: "1.01" }, mine: [{ slot: "1.02" }], myNextIn: 1 } as never)])} user={ME} spies={spies()} />);
    expect(section().getByText("Before your pick 1.02")).toBeTruthy();
    expect(section().getByText(/^If he is there at 1\.02, take .+\.$/)).toBeTruthy();
    expect(section().getByText(/You pick again at 2\.01 with nobody between/)).toBeTruthy();
    expect(section().getByText(/1 pick to go before 1\.02\./)).toBeTruthy();
    expect(section().getByText("Picking before you at 1.02: what each has, and what it is likely to take")).toBeTruthy();
    expect(best().getAllByText(/^There at 1\.02: \d+%$/).length).toBeGreaterThan(0);
  });

  it("no forecast when the app can't tell which team is the user's, or once the startup is done", () => {
    const { unmount } = render(<Harness night={nightOf([LIVE], PICKS, [row()])} spies={spies()} />);
    expect(screen.queryByRole("region", { name: "Before your next pick" })).toBeNull();
    unmount();
    render(<Harness night={nightOf([draft({ status: "complete", slot_to_roster_id: { 1: 2, 2: 1 } })], PICKS, [row({ status: "complete", group: "done" } as never)])} user={ME} spies={spies()} />);
    expect(screen.queryByRole("region", { name: "Before your next pick" })).toBeNull();
  });
});

describe("Startup Board: pick values (S7)", () => {
  // The S6 startup: two teams, snake, ten rounds. Bob took Alpha Back at 1.01, the user a kicker at 1.02; the user is
  // on the clock at 2.01 (pick 3) and holds 3.02 (pick 6) next.
  const LIVE = draft({ slot_to_roster_id: { 1: 2, 2: 1 } });
  const PICKS = { S1: [pick(1, 2, "a", "RB", "Alpha", "Back"), pick(2, 1, "k1", "K", "Kick", "One")] };
  const ME = { user_id: "me" };
  const chart = () => within(screen.getByRole("table", { name: "Startup pick values" })).getAllByRole("row").slice(1);

  it("lists every pick still to make with who holds it, what it is worth to the user and to the room, and who it likely takes", () => {
    render(<Harness night={nightOf([LIVE], PICKS, [row()])} user={ME} spies={spies()} />);
    fireEvent.click(within(screen.getByRole("group", { name: "View" })).getByRole("button", { name: "Pick values" }));
    const trs = chart();
    // 18 picks left, under their rounds (2 to 10).
    expect(trs.filter((tr) => /^Round \d+$/.test(tr.textContent ?? "")).map((tr) => tr.textContent)).toEqual(
      ["Round 2", "Round 3", "Round 4", "Round 5", "Round 6", "Round 7", "Round 8", "Round 9", "Round 10"]);
    // On the clock: the best of the board for sure (Bravo Wide, blend 7,000); the room's price is the best on the
    // market's values (6,000).
    const first = trs[1].textContent!;
    expect(first).toContain("2.01#3You");
    expect(first).toContain("7,0006,000+1,000");
    expect(first).toContain("Bravo Wide 100%");
    // The next pick is Bob's.
    expect(trs[2].textContent).toContain("2.02#4Team 2");
    expect(screen.getByText(/Trade → Calculator reads these: this startup's picks are on both sides there/)).toBeTruthy();
    expect(screen.queryByRole("table", { name: "Startup board" })).toBeNull();
  });

  it("shows only the user's picks on request", () => {
    render(<Harness night={nightOf([LIVE], PICKS, [row()])} user={ME} spies={spies()} />);
    fireEvent.click(within(screen.getByRole("group", { name: "View" })).getByRole("button", { name: "Pick values" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Whose picks" })).getByRole("button", { name: "Yours (9)" }));
    const picks = chart().filter((tr) => !/^Round \d+$/.test(tr.textContent ?? ""));
    expect(picks).toHaveLength(9);
    expect(picks.every((tr) => tr.textContent?.includes("You"))).toBe(true);
  });

  it("with no startup to read: the league's roster size in rounds, nobody holding a pick", () => {
    render(<Harness night={nightOf([], {}, [])} spies={spies()} />);
    fireEvent.click(within(screen.getByRole("group", { name: "View" })).getByRole("button", { name: "Pick values" }));
    // Two teams, six roster spots.
    expect(chart().filter((tr) => !/^Round \d+$/.test(tr.textContent ?? ""))).toHaveLength(12);
    expect(screen.getByText(/No draft order to read yet, so nobody holds a pick and each reads as if it were yours/)).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Whose picks" })).toBeNull();
  });

  it("a finished startup has no pick left to value", () => {
    render(<Harness night={nightOf([draft({ status: "complete", slot_to_roster_id: { 1: 2, 2: 1 } })], PICKS, [row({ status: "complete", group: "done" })])} user={ME} spies={spies()} />);
    expect(within(screen.getByRole("group", { name: "View" })).queryByRole("button", { name: "Pick values" })).toBeNull();
  });
});

describe("Startup Board: the report (S8)", () => {
  const LIVE = draft({ slot_to_roster_id: { 1: 2, 2: 1 } });
  const DONE = draft({ status: "complete", slot_to_roster_id: { 1: 2, 2: 1 } });
  // Bob takes the board's best; the user takes the first kicker (rookie pick 1.01, 8,000 on his Pick Values), then
  // Bob passes over Bravo Wide (7,000) for Charlie Pass (5,000).
  const PICKS = { S1: [pick(1, 2, "a", "RB", "Alpha", "Back"), pick(2, 1, "k1", "K", "Kick", "One"), pick(3, 1, "b", "WR", "Bravo", "Wide"), pick(4, 2, "c", "QB", "Charlie", "Pass")] };
  const ME = { user_id: "me" };
  const view = () => within(screen.getByRole("group", { name: "View" }));
  const report = () => within(screen.getByRole("region", { name: "Startup report" }));

  it("a finished startup opens on its report: the user's draft among the teams, his picks against the board", () => {
    render(<Harness night={nightOf([DONE], PICKS, [row({ status: "complete", group: "done", current: null, myRosterIds: [1] } as never)])} user={ME} spies={spies()} />);
    expect(view().getByRole("button", { name: "Report" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("table", { name: "Startup board" })).toBeNull();
    // The user: the 1.01 (8,000) and Bravo Wide (7,000) = 15,000; Bob: Alpha Back (9,000) and Charlie Pass (5,000) = 14,000.
    expect(report().getByText("Your draft")).toBeTruthy();
    expect(report().getByText(/of 2 by the blend · 15,000/)).toBeTruthy();
    expect(report().getByText("2 of 2")).toBeTruthy();
    const teams = within(report().getByRole("table", { name: "Every team's draft" })).getAllByRole("row").slice(1);
    expect(teams[0].textContent).toContain("You");
    expect(teams[0].textContent).toContain("15,000");
    expect(teams[1].textContent).toContain("14,000");
    // His picks: the kicker reads as the rookie pick it stands for.
    const picks = within(report().getByRole("table", { name: "The picks against the board" })).getAllByRole("row").slice(1);
    expect(picks).toHaveLength(2);
    expect(picks[0].textContent).toContain("Kick One");
    expect(picks[0].textContent).toContain("rookie 1.01");
    expect(picks[0].textContent).toContain("8,000");
    expect(picks[0].textContent).toContain("Best left");
    expect(report().getByText(/saved on its own/)).toBeTruthy();
  });

  it("every pick on request: a pick that passed over the board's best left says who and by how much", () => {
    render(<Harness night={nightOf([DONE], PICKS, [row({ status: "complete", group: "done", current: null, myRosterIds: [1] } as never)])} user={ME} spies={spies()} />);
    fireEvent.click(within(report().getByRole("group", { name: "Whose picks" })).getByRole("button", { name: "Every pick (4)" }));
    const rows = within(report().getByRole("table", { name: "The picks against the board" })).getAllByRole("row").slice(1).filter((tr) => !/^Round \d+$/.test(tr.textContent ?? ""));
    expect(rows).toHaveLength(4);
    // Pick 4: Charlie Pass at 5,000 with the 1.02 (6,000) the board's best left.
    expect(rows[3].textContent).toContain("Charlie Pass");
    expect(rows[3].textContent).toContain("2nd");
    expect(rows[3].textContent).toContain("Rookie pick 1.02 · 6,000");
    expect(rows[3].textContent).toContain("−1,000");
  });

  it("under way it is the report so far, and the board stays the first view", () => {
    render(<Harness night={nightOf([LIVE], PICKS, [row({ made: 4, myRosterIds: [1] } as never)])} user={ME} spies={spies()} />);
    expect(screen.getByRole("table", { name: "Startup board" })).toBeTruthy();
    fireEvent.click(view().getByRole("button", { name: "Report so far" }));
    expect(report().getByText("Your draft so far")).toBeTruthy();
  });

  it("no report before a pick is made, or for a league with no startup", () => {
    render(<Harness night={nightOf([], {}, [])} user={ME} spies={spies()} />);
    expect(view().queryByRole("button", { name: /Report/ })).toBeNull();
  });
});

// Practice draft plan P2 (2026-12-12). The user, 12/12: "add the practice mock drafts idea i love it and it will help me
// see exactlly how the entire system will work and if it works as effectivly as a i hope it will". A practice startup
// kept on this device stands in for the league's startup on this board; the other team is the fitted room model.
describe("Startup Board: a practice draft (P2)", () => {
  const ME = { user_id: "me" };
  const practice = () => within(screen.getByRole("region", { name: "Practice controls" }));
  const kept = () => JSON.parse(localStorage.getItem("dz:practice:startup:L1") ?? "null");
  const start = (seat?: string) => {
    fireEvent.click(screen.getByRole("button", { name: "Practice this startup" }));
    if (seat) fireEvent.change(screen.getByRole("combobox", { name: "Your seat" }), { target: { value: seat } });
    fireEvent.click(screen.getByRole("button", { name: "Start the practice" }));
  };

  it("is offered on a league with no startup, in Weeks 1–17 too, and asks which team is his", () => {
    render(<Harness nflState={IN_SEASON} user={ME} spies={spies()} />);
    expect(within(screen.getByRole("region", { name: "Practice draft" })).getByRole("button", { name: "Practice this startup" })).toBeTruthy();
    cleanup();
    render(<Harness nflState={IN_SEASON} spies={spies()} />);
    expect((screen.getByRole("button", { name: "Practice this startup" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/A practice needs to know which team is yours/)).toBeTruthy();
  });

  it("plays the room's picks, his own with Draft, and marks it Practice; nothing goes to Sleeper or his settings", () => {
    const s = spies();
    render(<Harness night={nightOf([], {}, [])} user={ME} spies={s} />);
    start("2");
    // Two teams, six rounds (the league's roster size), Bob on the clock at 1.01.
    expect(screen.getAllByText("Practice").length).toBeGreaterThan(0);
    expect(screen.getByText(/Practice draft: on pick 1\.01 · 0 of 12 made\./)).toBeTruthy();
    expect(practice().getByText("Pick 1.01 is the room's. Your next pick: 1.02, in 1 pick.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Draft (?!grid)/ })).toBeNull();
    expect(screen.queryByRole("group", { name: "What the startup takes" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Open in Sleeper ↗" })).toBeNull();
    expect(kept()).toMatchObject({ v: 1, state: { setup: { leagueId: "L1", teams: 2, rounds: 6, myRosterId: 1, seats: { 1: 2, 2: 1 }, variance: "real" }, picks: [] } });

    fireEvent.click(practice().getByRole("button", { name: "To my next pick" }));
    expect(kept().state.picks).toHaveLength(1);
    expect(practice().getByText("You're on the clock at 1.02: press Draft on a player.")).toBeTruthy();
    expect(screen.getByText("Take one of these 3 now")).toBeTruthy();
    // The room's pick, with his place on the room's board, and what the board said before it.
    const run = within(screen.getByRole("region", { name: "The room since your last pick" }));
    expect(within(run.getByRole("list", { name: "The room's picks" })).getAllByRole("listitem")[0].textContent).toMatch(/^1\.01Team 2/);
    expect(run.getByText(/Before these picks the board gave each of your best a chance to be there at 1\.02: it expected \d\.\d of \d+ there, and \d+ (was|were)\./)).toBeTruthy();

    // His pick from the three to take: the clock moves to 2.01, his again.
    const first = best().getAllByRole("listitem")[0];
    const name = within(first).getByRole("button", { name: /^Draft / }).getAttribute("aria-label")!.slice("Draft ".length);
    fireEvent.click(within(first).getByRole("button", { name: /^Draft / }));
    expect(kept().state.picks.map((p: { by: string }) => p.by)).toEqual(["room", "me"]);
    expect(practice().getByText("You're on the clock at 2.01: press Draft on a player.")).toBeTruthy();
    fireEvent.click(within(screen.getByRole("group", { name: "View" })).getByRole("button", { name: "Draft grid" }));
    expect(within(screen.getByRole("table", { name: "Startup draft board" })).getAllByRole("row")[1].textContent).toContain(name.split(" ").slice(-1)[0]);

    // Back to his last pick: 1.02 is on the clock again.
    fireEvent.click(practice().getByRole("button", { name: "Back to my last pick" }));
    expect(kept().state.picks).toHaveLength(1);
    expect(practice().getByText("You're on the clock at 1.02: press Draft on a player.")).toBeTruthy();

    // Nothing was read from Sleeper for it, and no call was written to his settings.
    expect(h.liveCalls[h.liveCalls.length - 1]).toEqual([null, false]);
    expect(s.settings).not.toHaveBeenCalled();

    fireEvent.click(practice().getByRole("button", { name: "End practice" }));
    expect(kept()).toBeNull();
    expect(screen.getByRole("button", { name: "Practice this startup" })).toBeTruthy();
    expect(screen.getByText(/Sleeper lists no startup for New Startup this season/)).toBeTruthy();
  });

  it("the room can finish the draft for him, and a finished practice opens on its report", () => {
    render(<Harness night={nightOf([], {}, [])} user={ME} spies={spies()} />);
    start();
    fireEvent.click(practice().getByRole("button", { name: "Let the room finish" }));
    // Eight in the pool, twelve picks: the practice ends when the pool runs out.
    expect(practice().getByText("The practice is done: the Report reads every team's draft.")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "View" })).getByRole("button", { name: "Report" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText(/A practice, read on today's board: nothing of it is saved/)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "The best three left" })).toBeNull();
  });

  it("is kept on this device: the same practice after the board is opened again", () => {
    render(<Harness night={nightOf([], {}, [])} user={ME} spies={spies()} />);
    start("2");
    fireEvent.click(practice().getByRole("button", { name: "To my next pick" }));
    const picks = kept().state.picks;
    cleanup();
    render(<Harness night={nightOf([], {}, [])} user={ME} spies={spies()} />);
    expect(practice().getByText("You're on the clock at 1.02: press Draft on a player.")).toBeTruthy();
    expect(kept().state.picks).toEqual(picks);
  });

  it("a real startup that hasn't started: its own order and pick trades", () => {
    const pre = draft({ status: "pre_draft", last_picked: 0, slot_to_roster_id: { 1: 1, 2: 2 }, settings: { teams: 2, rounds: 10, reversal_round: 3 } });
    const night = nightOf([pre], {}, [row({ status: "pre_draft", group: "pre", current: null, myNextIn: null, made: 0 })]);
    (night.watch.check!.entries as Map<string, unknown>).set("S1", { key: "k", picks: [], tradedPicks: [{ season: "2027", round: 2, roster_id: 2, owner_id: 1, previous_owner_id: 2 }], fetchedAt: NOW } as never);
    render(<Harness night={night} user={ME} spies={spies()} />);
    fireEvent.click(screen.getByRole("button", { name: "Practice this startup" }));
    expect(screen.getByText(/Sleeper's order is set: you pick/)).toBeTruthy();
    expect(screen.getByText(/10 rounds · round 3 reversal · 1 pick trade as Sleeper has them/)).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Your seat" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Start the practice" }));
    expect(kept().state.setup).toMatchObject({ rounds: 10, reversalRound: 3, seats: { 1: 1, 2: 2 }, trades: [{ round: 2, rosterId: 2, ownerId: 1 }] });
    // His at 1.01, and both of round 2 (his own and Bob's, traded to him).
    expect(practice().getByText("You're on the clock at 1.01: press Draft on a player.")).toBeTruthy();
    expect(kept().state.setup.leagueId).toBe("L1");
  });

  // P4: a pick still to come moved by hand, as a trade of it would; the board reads it as Sleeper's own trade.
  it("moves a pick to another team by hand, and the board and the clock follow it", () => {
    render(<Harness night={nightOf([], {}, [])} user={ME} spies={spies()} />);
    start("2");
    expect(practice().getByText("Pick 1.01 is the room's. Your next pick: 1.02, in 1 pick.")).toBeTruthy();
    fireEvent.click(practice().getByText("Move a pick"));
    // Bob's 1.01 to him.
    fireEvent.change(practice().getByRole("combobox", { name: "Pick to move" }), { target: { value: "1" } });
    expect(within(practice().getByRole("combobox", { name: "Team to move it to" })).getAllByRole("option").map((o) => o.textContent)).toEqual(["You"]);
    fireEvent.click(practice().getByRole("button", { name: "Move it" }));
    expect(kept().state.setup.trades).toEqual([{ round: 1, rosterId: 2, ownerId: 1 }]);
    expect(practice().getByText("1.01 is yours now.")).toBeTruthy();
    expect(practice().getByText("You're on the clock at 1.01: press Draft on a player.")).toBeTruthy();
    expect(practice().getByText(/^Move a pick \(1 changed hands\)$/)).toBeTruthy();
    // A pick already made can't move.
    const first = best().getAllByRole("listitem")[0];
    fireEvent.click(within(first).getByRole("button", { name: /^Draft / }));
    expect(within(practice().getByRole("combobox", { name: "Pick to move" })).getAllByRole("option").map((o) => o.textContent?.slice(0, 4))).not.toContain("1.01");
  });

  it("not offered while the real startup is under way, and a kept practice is set aside for it", () => {
    render(<Harness night={nightOf([], {}, [])} user={ME} spies={spies()} />);
    start();
    cleanup();
    render(<Harness night={nightOf([draft({ slot_to_roster_id: { 1: 2, 2: 1 } })], {}, [row()])} user={ME} spies={spies()} />);
    expect(screen.queryByRole("button", { name: "Practice this startup" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Practice controls" })).toBeNull();
    expect(h.liveCalls[h.liveCalls.length - 1]).toEqual(["S1", true]);
    expect(screen.getByText(/Your practice of this startup is set aside while the real one is under way/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "End the practice" }));
    expect(kept()).toBeNull();
  });
});

// 2026-12-12, the user: "since there is no true updated sleeper ADP since probably August the true value of the players
// is all screwed until a true sleeper ADP starts to come up can we make a toggle that turns it off and follows
// essentially fantasy calcs values?"
describe("Startup Board: Sleeper ADP on or off", () => {
  const ME = { user_id: "me" };
  const boardSwitch = () => within(screen.getByRole("group", { name: "Sleeper ADP in the room's board" }));
  const header = (name: RegExp) => within(screen.getByRole("table", { name: "Startup board" })).queryByRole("columnheader", { name });
  const kept = () => JSON.parse(localStorage.getItem("dz:practice:startup:L1") ?? "null");

  it("is on until he switches it off; off, the room is read on FantasyCalc alone and the choice is the account's", () => {
    const s = spies();
    render(<Harness night={nightOf([], {}, [])} spies={s} />);
    expect(boardSwitch().getByRole("button", { name: "On" }).getAttribute("aria-pressed")).toBe("true");
    // December: Sleeper's list isn't of this year's drafts yet, and the board says so.
    expect(screen.getByText(/read from Sleeper's ADP mixed with FantasyCalc's order\. Sleeper's list is last summer's or a few early drafts until about March/)).toBeTruthy();
    expect(header(/^ADP/)).toBeTruthy();
    expect(header(/^Room pick/)).toBeNull();
    // Alpha Back has an ADP of 1.5 on the list.
    expect(rowOf("Alpha Back").textContent).toContain("1.5");

    fireEvent.click(boardSwitch().getByRole("button", { name: "Off" }));
    expect(s.settings).toHaveBeenLastCalledWith(expect.objectContaining({ startupRoomBoard: "market" }));
    expect(boardSwitch().getByRole("button", { name: "Off" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText(/Sleeper's ADP is off: where the other teams take players is read from FantasyCalc's order alone/)).toBeTruthy();
    expect(header(/^Room pick/)).toBeTruthy();
    expect(header(/^ADP/)).toBeNull();
    // The room's pick for each row, off the market's order (Alpha 8,000 first; the ADP's 1.5 is gone from the row).
    expect(rowOf("Alpha Back").textContent).toContain("~1");
    expect(rowOf("Alpha Back").textContent).not.toContain("1.5");
    // The blend and its order don't move.
    expect(best().getAllByRole("listitem")[0].textContent).toContain("9,000blend");

    fireEvent.click(boardSwitch().getByRole("button", { name: "On" }));
    expect(s.settings).toHaveBeenLastCalledWith(expect.objectContaining({ startupRoomBoard: "adp" }));
    expect(header(/^ADP/)).toBeTruthy();
  });

  it("a practice begun with it off drafts off the market board, and moves with the switch", () => {
    const s = spies();
    render(<Harness night={nightOf([], {}, [])} user={ME} spies={s} />);
    fireEvent.click(boardSwitch().getByRole("button", { name: "Off" }));
    fireEvent.click(screen.getByRole("button", { name: "Practice this startup" }));
    expect(screen.getByText(/The other teams draft off the room's board \(FantasyCalc's order moved by position, Sleeper's ADP being off\)/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Start the practice" }));
    expect(kept().state.setup.board).toBe("market");
    // Back on mid-practice: the practice's room follows, the picks made stay.
    fireEvent.click(within(screen.getByRole("region", { name: "Practice controls" })).getByRole("button", { name: "Next pick" }));
    const made = kept().state.picks.length;
    fireEvent.click(boardSwitch().getByRole("button", { name: "On" }));
    expect(kept().state.setup.board).toBe("adp");
    expect(kept().state.picks).toHaveLength(made);
    expect(s.settings).toHaveBeenLastCalledWith(expect.objectContaining({ startupRoomBoard: "adp" }));
  });

  it("lists where the Nth of each position went in his past startups, to plan by", () => {
    render(<Harness night={nightOf([], {}, [])} spies={spies()} />);
    const table = within(screen.getByRole("table", { name: "Where the Nth of each position went" }));
    expect(table.getAllByRole("columnheader").map((th) => th.textContent)).toEqual(["Nth taken", "QB", "RB", "WR", "TE"]);
    // The first quarterback goes at the top of a Superflex startup; every cell is a pick and the middle half.
    expect(table.getAllByRole("row")[1].textContent).toMatch(/^1pick \d+ \(\d+–\d+\)/);
    expect(screen.getByText(/The room's board is not built from this table/)).toBeTruthy();
  });
});

// Practice draft plan P5 (2026-12-13): "Does the advice win, and replay. The board drafts his seat about 200 times three
// ways (its 'take now' advice, the top of the blend, the market's order) and the teams are compared; and a real finished
// draft replayed with the other teams making their real picks (the room model only when their player is gone)."
describe("Startup Board: a replay of the real startup, and does the advice win (P5)", () => {
  const ME = { user_id: "me" };
  // Column 1 is Bob's (roster 2), column 2 the user's. Bob took Alpha Back at 1.01, the user a kicker at 1.02 (rookie
  // pick 1.01) and Bravo Wide at 2.01, Bob Charlie Pass at 2.02.
  const DONE = draft({ status: "complete", slot_to_roster_id: { 1: 2, 2: 1 }, last_picked: NOW - 3 * 86_400_000 });
  const PICKS = { S1: [pick(1, 2, "a", "RB", "Alpha", "Back"), pick(2, 1, "k1", "K", "Kick", "One"), pick(3, 1, "b", "WR", "Bravo", "Wide"), pick(4, 2, "c", "QB", "Charlie", "Pass")] };
  const done = (picks = PICKS) => nightOf([DONE], picks, [row({ status: "complete", group: "done", current: null, myRosterIds: [1] } as never)]);
  const practice = () => within(screen.getByRole("region", { name: "Practice controls" }));
  const trial = () => within(screen.getByRole("region", { name: "Does the advice win" }));
  const kept = () => JSON.parse(localStorage.getItem("dz:practice:startup:L1") ?? "null");
  const tick = () => act(() => { vi.advanceTimersByTime(200); });

  it("is offered on a finished startup he drafted in, and the other teams make their real picks", () => {
    render(<Harness night={done()} user={ME} spies={spies()} />);
    expect(screen.getByText(/Replay: this league's startup is finished \(4 picks, 2 of them yours\)/)).toBeTruthy();
    // Three days old: no warning that the board has moved on.
    expect(screen.queryByText(/It finished \d+ days ago/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Replay the real startup" }));

    // The board, not the report; every real pick kept with the team that made it.
    expect(screen.getByRole("table", { name: "Startup board" })).toBeTruthy();
    expect(practice().getByText("Replay of the real startup")).toBeTruthy();
    expect(screen.getByText(/^Replay of the real startup: on pick 1\.01 · 0 of 20 made\./)).toBeTruthy();
    expect(kept().state.setup).toMatchObject({ rounds: 10, myRosterId: 1, variance: "real", replay: { draftId: "S1" } });
    expect(kept().state.setup.replay.picks.map((p: { rosterId: number; take: string; key: string }) => [p.rosterId, p.take, p.key])).toEqual([
      [2, "player", "a"], [1, "kicker", "k1"], [1, "player", "b"], [2, "player", "c"],
    ]);
    // A replay holds the picks as they were: no moving one.
    expect(practice().queryByText(/^Move a pick/)).toBeNull();
    expect(practice().getByRole("button", { name: "Finish as it really went" })).toBeTruthy();
    expect(practice().queryByRole("button", { name: "Let the room finish" })).toBeNull();

    // Bob's 1.01 is his real pick, and the bar says what the user really took at 1.02.
    fireEvent.click(practice().getByRole("button", { name: "To my next pick" }));
    expect(kept().state.picks[0]).toMatchObject({ pickNo: 1, by: "room", key: "a", real: true });
    expect(practice().getByText(/In the real draft you took/).textContent).toBe("In the real draft you took a rookie pick (Kick One) here.");

    // He takes Bravo Wide a pick early, then Charlie Pass, the player Bob really took at 2.02.
    fireEvent.click(screen.getAllByRole("button", { name: "Draft Bravo Wide" })[0]);
    expect(practice().getByText(/In the real draft you took/).textContent).toBe("In the real draft you took Bravo Wide (WR) here: gone in this replay.");
    fireEvent.click(screen.getAllByRole("button", { name: "Draft Charlie Pass" })[0]);
    fireEvent.click(practice().getByRole("button", { name: "To my next pick" }));
    // Bob's player is gone: the room model picks for him, and the room's run says whom he really took.
    expect(kept().state.picks[3]).toMatchObject({ pickNo: 4, by: "room", instead: "Charlie Pass" });
    expect(kept().state.picks[3].real).toBeFalsy();
    const run = within(screen.getByRole("region", { name: "The room since your last pick" }));
    expect(run.getByText("the room model's pick: Charlie Pass was gone")).toBeTruthy();
    expect(practice().getByText(/The room model picks\s+for a team only when the player it really took is gone \(\d of the \d so far\)/)).toBeTruthy();
  });

  it("finished as it really went, every team has the players it really took", () => {
    render(<Harness night={done()} user={ME} spies={spies()} />);
    fireEvent.click(screen.getByRole("button", { name: "Replay the real startup" }));
    fireEvent.click(practice().getByRole("button", { name: "Finish as it really went" }));
    const picks = kept().state.picks as { key: string; rosterId: number; real?: boolean }[];
    expect(picks.slice(0, 4).map((p) => [p.rosterId, p.key, p.real])).toEqual([[2, "a", true], [1, "pick:1.01", true], [1, "b", true], [2, "c", true]]);
  });

  it("isn't offered when he made no pick in it, or while the startup is under way", () => {
    const bobs = { S1: [pick(1, 2, "a", "RB", "Alpha", "Back"), pick(4, 2, "c", "QB", "Charlie", "Pass")] };
    render(<Harness night={done(bobs)} user={ME} spies={spies()} />);
    expect(screen.getByRole("button", { name: "Practice this startup" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Replay the real startup" })).toBeNull();
    cleanup();
    render(<Harness night={nightOf([draft({ slot_to_roster_id: { 1: 2, 2: 1 } })], PICKS, [row()])} user={ME} spies={spies()} />);
    expect(screen.queryByRole("button", { name: "Replay the real startup" })).toBeNull();
  });

  it("says how rough today's board is for a startup that finished long ago", () => {
    const old = draft({ status: "complete", slot_to_roster_id: { 1: 2, 2: 1 }, last_picked: NOW - 200 * 86_400_000 });
    render(<Harness night={nightOf([old], PICKS, [row({ status: "complete", group: "done", current: null, myRosterIds: [1] } as never)])} user={ME} spies={spies()} />);
    expect(screen.getByText(/It finished 200 days ago and a replay reads today's board/)).toBeTruthy();
  });

  it("does the advice win: his seat drafted three ways in the same rooms, the teams side by side", () => {
    const s = spies();
    render(<Harness night={nightOf([], {}, [])} user={ME} spies={s} />);
    expect(screen.queryByRole("region", { name: "Does the advice win" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Practice this startup" }));
    fireEvent.click(screen.getByRole("button", { name: "Start the practice" }));
    expect(trial().getByText(/Your own practice is not touched/)).toBeTruthy();
    expect(within(trial().getByRole("group", { name: "Rooms" })).getAllByRole("button").map((b) => b.textContent)).toEqual(["20 rooms", "50 rooms", "100 rooms", "200 rooms"]);
    fireEvent.click(trial().getByRole("button", { name: "20 rooms" }));
    const before = JSON.stringify(kept());
    fireEvent.click(trial().getByRole("button", { name: "Run it" }));
    tick();
    expect(trial().getByRole("status").textContent).toMatch(/^20 rooms played in \d+ seconds?\.$/);
    const rows = within(trial().getByRole("table", { name: "Your team, by how your seat was drafted" })).getAllByRole("row");
    expect(rows.slice(1).map((tr) => within(tr).getByRole("rowheader").textContent)).toEqual([
      "The first card, every pick", "The top of your blend, every pick", "FantasyCalc's order, every pick",
    ]);
    expect(trial().getByText("Averages over 20 rooms. Values are the blend's unless the column says FantasyCalc.")).toBeTruthy();
    expect(trial().getByText("The first card against the top of your blend, room by room:")).toBeTruthy();
    expect(trial().getAllByRole("listitem").map((li) => li.textContent?.split(":")[0])).toEqual(["Starting lineup", "All picks together"]);
    expect(trial().getByRole("button", { name: "Run again" })).toBeTruthy();
    // His own practice and his settings are as they were.
    expect(JSON.stringify(kept())).toBe(before);
    expect(s.settings).not.toHaveBeenCalled();

    // Ending the practice takes the trial with it.
    fireEvent.click(practice().getByRole("button", { name: "End practice" }));
    expect(screen.queryByRole("region", { name: "Does the advice win" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Practice this startup" }));
    fireEvent.click(screen.getByRole("button", { name: "Start the practice" }));
    expect(trial().queryByRole("table")).toBeNull();
    expect(trial().getByRole("button", { name: "Run it" })).toBeTruthy();
  });

  it("in a replay: against the real room, with the team he really drafted beside the three", () => {
    render(<Harness night={done()} user={ME} spies={spies()} />);
    fireEvent.click(screen.getByRole("button", { name: "Replay the real startup" }));
    expect(trial().getByText(/against the picks the other teams really made/)).toBeTruthy();
    expect(within(trial().getByRole("group", { name: "Plays" })).getAllByRole("button").map((b) => b.textContent)).toEqual(["3 plays", "10 plays", "20 plays"]);
    fireEvent.click(trial().getByRole("button", { name: "Run it" }));
    tick();
    expect(trial().getByRole("status").textContent).toMatch(/^3 plays played in \d+ seconds?\.$/);
    const rows = within(trial().getByRole("table", { name: "Your team, by how your seat was drafted" })).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(4);
    // As he really drafted: the 1.01 (8,000) and Bravo Wide (7,000) on today's board.
    expect(within(rows[3]).getByRole("rowheader").textContent).toBe("As you really drafted");
    expect(rows[3].textContent).toContain("15,000");
    expect(trial().getByText(/The room model made \d\.\d of the other teams' picks a play; the rest were their real picks\. Read on today's board\./)).toBeTruthy();
    expect(trial().getByText(/These are the real room's picks, so this is a test of the plan against a real room\./)).toBeTruthy();
  });
});
