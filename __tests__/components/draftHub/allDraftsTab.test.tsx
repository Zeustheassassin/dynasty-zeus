// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import type { LeagueOverviewEntry, SleeperDraftPick, SleeperLeague, SleeperNFLState, SleeperRoster, SleeperUser } from "@/lib/types";
import type { NflSeasonLinesState } from "@/hooks/useNflSeasonLines";
import type { LinePos, SeasonLine } from "@/lib/helpers/nflSeasonLines";
import type { DraftBoardProspect } from "@/lib/helpers/draftBoard";
import type { ListedDraft } from "@/lib/helpers/myDrafts";
import type { StartupClass } from "@/lib/helpers/startupClass";
import { useState } from "react";
import { AppSettingsContext } from "@/lib/AppSettingsContext";
import { DEFAULT_SETTINGS, type AppSettings } from "@/lib/settings/appSettings";

// Draft Hub → All My Drafts (stage 5 of the 2026-11-27 positional value plan):
// every rookie draft at once, who's on the clock, the user's picks, and the
// first three on their board in each league's order.

const h = vi.hoisted(() => ({ state: null as unknown as NflSeasonLinesState }));
const api = vi.hoisted(() => ({
  getUserDrafts: vi.fn(),
  getDraftPicksFresh: vi.fn(),
  getLeagueTradedPicks: vi.fn(),
  getDraftTradedPicks: vi.fn(),
}));
vi.mock("@/lib/sleeperApi", () => ({ sleeperApi: api }));
vi.mock("@/hooks/useNflSeasonLines", () => ({
  useNflSeasonLines: (enabled = true) => (enabled ? h.state : { ...h.state, lines: null }),
}));
vi.mock("@/lib/PlayersContext", () => ({ usePlayers: () => ({}) }));

const PRICES = [7900, 6400, 5300, 5000, 4600, 4300, 3800, 3300, 3000, 2800, 2600, 2400];
const PICK_VALUES = Object.fromEntries(PRICES.map((v, i) => [`2027-1.${String(i + 1).padStart(2, "0")}`, v]));
vi.mock("@/lib/ValuesContext", () => ({ useValues: () => ({ pickFcValues: PICK_VALUES }) }));

import AllDraftsTab from "@/components/draftHub/AllDraftsTab";
import { DraftNightProvider } from "@/lib/DraftNightContext";
import { NO_DRAFT_NIGHT } from "@/hooks/useDraftNight";
import { myDraftRow } from "@/lib/helpers/myDrafts";
import { leagueDraftNight } from "@/lib/helpers/draftNight/draftNight";
import { practiceSession, practiceSetup, practiceStart } from "@/lib/helpers/practiceDraft";
import { watchedStartupPractice } from "@/lib/helpers/practiceWatch";
import { resetMyDraftsCache } from "@/hooks/useMyDrafts";
import { leagueFormat } from "@/lib/helpers/leagueFormat";
import { homeFormat, leagueValues } from "@/lib/helpers/positionalValue";
import { leagueBoardRows, pickValueCurve } from "@/lib/helpers/leagueBoard";

afterEach(cleanup);

const SF = ["QB", "RB", "RB", "WR", "WR", "WR", "TE", "FLEX", "FLEX", "SUPER_FLEX", "BN"];
const league = (id: string, name: string, scoring: Record<string, number>): SleeperLeague =>
  ({
    league_id: id, name, season: "2027", season_type: "regular", status: "pre_draft", sport: "nfl", total_rosters: 4,
    roster_positions: SF, scoring_settings: scoring, avatar: null, draft_id: null, previous_league_id: null,
    settings: { playoff_week_start: 15, playoff_teams: 6, num_teams: 4, type: 2, draft_rounds: 3 },
  }) as SleeperLeague;
const YARDS = { pass_yd: 0.04, rush_yd: 0.1, rec_yd: 0.1, rec_td: 6 };
const LEAGUES = [
  league("1", "Alpha Dynasty", { ...YARDS, rec: 1, bonus_rec_te: 0.5, pass_td: 4 }),
  league("2", "Beta Dynasty", { ...YARDS, rec: 1, bonus_rec_te: 0.5, pass_td: 4 }),
  league("3", "Gamma TEP", { ...YARDS, rec: 1, bonus_rec_te: 1.5, pass_td: 4 }),
];

const line = (season: number, pos: LinePos, stats: Record<string, number>): SeasonLine => ({ season, pos, games: 16, stats });
const LINES: SeasonLine[] = [2024, 2025].flatMap((season) => [
  ...Array.from({ length: 30 }, (_, i) => line(season, "QB", { pass_td: 40 - i, pass_yd: 4500 - 60 * i })),
  ...Array.from({ length: 50 }, (_, i) => line(season, "RB", { rush_yd: 1600 - 25 * i, rec: 60 - i, rec_yd: 450 - 5 * i })),
  ...Array.from({ length: 70 }, (_, i) => line(season, "WR", { rec: 115 - i, rec_yd: 1500 - 17 * i, rec_td: 10 - i / 10 })),
  ...Array.from({ length: 35 }, (_, i) => line(season, "TE", { rec: 95 - 2 * i, rec_yd: 1100 - 25 * i, rec_td: 8 - i / 5 })),
]);

const prospect = (name: string, position: string, rank: number, dynasty: number): DraftBoardProspect => ({
  id: name, name, position, school: "State", draft_class_year: 2027, overall_rank: rank,
  draft_round: null, draft_pick: null, draft_team: null,
  board_scores: {
    // Dynasty+ = Dynasty here, so the order reads the same on either side of the NFL draft.
    dynasty, plus: dynasty, plus_projected: true, sample: { n: 300, share: 1, tier: "full" },
    weights: { age: 1, size: 1, draft: 2 }, saved_at: "2026-11-27T12:00:00Z",
  },
});
const PROSPECTS = [
  prospect("Wr One", "WR", 1, 2.6), prospect("Rb One", "RB", 2, 2.3), prospect("Wr Two", "WR", 3, 2.1),
  prospect("Qb One", "QB", 4, 1.9), prospect("Wr Three", "WR", 5, 1.6), prospect("Te One", "TE", 6, 1.55),
  prospect("Te Two", "TE", 7, 1.5), prospect("Rb Two", "RB", 8, 1.0), prospect("Wr Four", "WR", 9, 0.9),
  prospect("Qb Two", "QB", 10, 0.7), prospect("Rb Three", "RB", 11, 0.5), prospect("Wr Five", "WR", 12, 0.3),
];

const roster = (roster_id: number, owner_id: string) => ({ roster_id, owner_id, co_owners: null }) as SleeperRoster;
const overviewFor = (l: SleeperLeague): LeagueOverviewEntry => ({
  league: l, picks: [],
  rosters: [roster(1, "me"), roster(2, "bob"), roster(3, "amy"), roster(4, "cal")],
  userMap: { me: "Me", bob: "Bob", amy: "Amy", cal: "Cal" },
  tradedPicks: [],
});
const OVERVIEW = Object.fromEntries(LEAGUES.map((l) => [l.league_id, overviewFor(l)]));

const NOW = Date.UTC(2027, 4, 2, 15, 0);
const draft = (id: string, leagueId: string, over: Partial<ListedDraft> = {}): ListedDraft =>
  ({
    draft_id: id, league_id: leagueId, season: "2027", status: "drafting", type: "linear",
    start_time: NOW - 10 * 3600_000, last_picked: NOW - (3 * 60 + 10) * 60_000,
    draft_order: { amy: 1, me: 2, cal: 3, bob: 4 }, settings: { teams: 4, rounds: 3, pick_timer: 8 * 3600 }, metadata: {},
    ...over,
  }) as ListedDraft;
const pick = (pick_no: number, roster_id: number, first: string, last: string): SleeperDraftPick =>
  ({ pick_no, roster_id, player_id: `p${pick_no}`, round: 1, metadata: { first_name: first, last_name: last } }) as SleeperDraftPick;

const OFFSEASON = { season: "2027", season_type: "off", week: 0 } as SleeperNFLState;
const USER = { user_id: "me" } as SleeperUser;

const renderTab = (props: Partial<Parameters<typeof AllDraftsTab>[0]> = {}) => {
  const onOpenLiveDraft = vi.fn();
  const onOpenStartupBoard = vi.fn();
  render(
    <AllDraftsTab
      user={USER} leagues={LEAGUES} leagueOverviewData={OVERVIEW} prospects={PROSPECTS}
      nflState={OFFSEASON} onOpenLiveDraft={onOpenLiveDraft} onOpenStartupBoard={onOpenStartupBoard} {...props}
    />,
  );
  return { onOpenLiveDraft, onOpenStartupBoard };
};

beforeEach(() => {
  resetMyDraftsCache();
  vi.useFakeTimers({ shouldAdvanceTime: true, now: NOW });
  h.state = { lines: LINES, seasons: [2024, 2025], error: null, retry: vi.fn() };
  api.getUserDrafts.mockReset().mockResolvedValue([
    // Alpha: Amy took Wr One at 1.01; I'm on the clock at 1.02, 3h 10m in.
    draft("dA", "1"),
    // Gamma: not started, order set, I pick second.
    draft("dG", "3", { status: "pre_draft", last_picked: 0, start_time: NOW + 26 * 3600_000 }),
    // Beta: done.
    draft("dB", "2", { status: "complete" }),
    // A league the app doesn't list: left out.
    draft("dX", "99"),
  ]);
  api.getDraftPicksFresh.mockReset().mockImplementation(async (id: string) =>
    id === "dA" ? [pick(1, 3, "Wr", "One")] : id === "dB" ? Array.from({ length: 12 }, (_, i) => pick(i + 1, 1, "P", `${i}`)) : []);
  api.getLeagueTradedPicks.mockReset().mockResolvedValue([]);
  api.getDraftTradedPicks.mockReset().mockResolvedValue([]);
});
afterEach(() => vi.useRealTimers());

const rowOf = (leagueName: string) => screen.getByRole("button", { name: leagueName }).closest("li") as HTMLElement;
const bestNames = (li: HTMLElement) => within(li).queryAllByRole("listitem").map((x) => x.textContent?.replace(/^\d+/, "").replace(/(QB|RB|WR|TE)$/, ""));

describe("All My Drafts", () => {
  it("groups the drafts: on the clock, not started, done; leaves out other leagues", async () => {
    renderTab();
    await screen.findByText("You're on the clock (1)");
    expect(screen.getByText("Not started (1)")).toBeTruthy();
    expect(screen.getByText("Done (1)")).toBeTruthy();
    expect(screen.queryByText(/Drafting \(/)).toBeNull();
    expect(screen.getByText(/On the clock 1 · Not started 1 · Done 1\./)).toBeTruthy();
    expect(screen.getByText(/Checks again every 2 minutes while this tab is open/)).toBeTruthy();
    // 1 list call; picks for the started ones only.
    expect(api.getUserDrafts).toHaveBeenCalledTimes(1);
    expect(api.getUserDrafts).toHaveBeenCalledWith("me", "2027");
    expect(api.getDraftPicksFresh.mock.calls.map((c) => c[0]).sort()).toEqual(["dA", "dB"]);
  });

  it("the on-the-clock row: where it stands, my clock, my picks, Sleeper's link", async () => {
    renderTab();
    await screen.findByText("You're on the clock (1)");
    const li = rowOf("Alpha Dynasty");
    expect(within(li).getByText("On pick 1.02 · 1 of 12 made")).toBeTruthy();
    expect(within(li).getByText("You · 3h 10m (8h clock)")).toBeTruthy();
    expect(within(li).getByText("Next: 1.02 · now")).toBeTruthy();
    expect(within(li).getByText("then 2.02, 3.02")).toBeTruthy();
    expect(within(li).getByRole("link", { name: /Open in Sleeper/ }).getAttribute("href")).toBe("https://sleeper.com/draft/nfl/dA");
  });

  it("best on my board in each league's order, the drafted left out", async () => {
    renderTab();
    await screen.findByText("You're on the clock (1)");
    const values = leagueValues(LINES, LEAGUES.map(leagueFormat), homeFormat(LEAGUES.map(leagueFormat))!);
    const curve = pickValueCurve(PICK_VALUES, 2027)!;
    const inLeague = (id: string) =>
      leagueBoardRows(PROSPECTS, (p) => p.board_scores?.dynasty, values.byLeague.get(id)!.mult, curve)!.rows.map((p) => p.name);

    const alpha = inLeague("1").filter((n) => n !== "Wr One").slice(0, 3);
    await waitFor(() => expect(bestNames(rowOf("Alpha Dynasty"))).toEqual(alpha));
    const gamma = inLeague("3").slice(0, 3);
    expect(bestNames(rowOf("Gamma TEP"))).toEqual(gamma);
    // The TE premium league lifts a TE into its top three; the usual format doesn't.
    expect(gamma.some((n) => n.startsWith("Te"))).toBe(true);
    expect(PROSPECTS.slice(0, 3).some((p) => p.position === "TE")).toBe(false);
  });

  it("best available stays up where I have no pick left (is a pick worth trading for?)", async () => {
    // Every Alpha pick of mine (roster 1) traded to Bob (roster 2).
    api.getLeagueTradedPicks.mockImplementation(async (leagueId: string) =>
      leagueId === "1" ? [1, 2, 3].map((round) => ({ season: "2027", round, roster_id: 1, owner_id: 2, previous_owner_id: 1 })) : []);
    renderTab();
    await screen.findByText("Drafting (1)");
    const li = rowOf("Alpha Dynasty");
    expect(within(li).getByText("No picks left")).toBeTruthy();
    expect(within(li).getByText(/^Bob · 3h 10m/)).toBeTruthy();
    expect(bestNames(li)).toHaveLength(3);
    expect(bestNames(li)).not.toContain("Wr One");
  });

  it("before the draft: who picks first, my first pick, the start time", async () => {
    renderTab();
    await screen.findByText("Not started (1)");
    const li = rowOf("Gamma TEP");
    expect(within(li).getByText(/^Starts /)).toBeTruthy();
    expect(within(li).getByText("Amy picks first")).toBeTruthy();
    expect(within(li).getByText("First: 1.02")).toBeTruthy();
  });

  it("the league name opens that league's draft on the Live Draft Board", async () => {
    const { onOpenLiveDraft } = renderTab();
    fireEvent.click(await screen.findByRole("button", { name: "Alpha Dynasty" }));
    expect(onOpenLiveDraft).toHaveBeenCalledWith("1");
  });

  it("until the seasons load, the board is in OVR order and the note says so", async () => {
    h.state = { lines: null, seasons: [2024, 2025], error: null, retry: vi.fn() };
    renderTab();
    await screen.findByText("You're on the clock (1)");
    expect(screen.getByText(/OVR where that can't be read yet/)).toBeTruthy();
    expect(bestNames(rowOf("Alpha Dynasty"))).toEqual(["Rb One", "Wr Two", "Qb One"]);
  });

  it("Weeks 1–17: the off-season note and no Sleeper calls", async () => {
    renderTab({ nflState: { season: "2026", season_type: "regular", week: 12 } as SleeperNFLState });
    expect(screen.getByText("Rookie drafts are done for the season")).toBeTruthy();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(api.getUserDrafts).not.toHaveBeenCalled();
  });

  it("no drafts yet: says why", async () => {
    api.getUserDrafts.mockResolvedValue([]);
    renderTab();
    expect(await screen.findByText(/No drafts in your 2027 leagues yet/)).toBeTruthy();
  });
});

// Startup draft plan S1 (2026-12-09): a startup is listed with the rookie drafts, its picks held as its own trades
// say (the league's traded picks are a rookie draft's), and it opens in Sleeper's draft room.
describe("All My Drafts: startups", () => {
  const STARTUP = { teams: 4, rounds: 25, pick_timer: 8 * 3600 };
  const startupRow = () => screen.getAllByRole("link", { name: "Alpha Dynasty" })[0].closest("li") as HTMLElement;

  it("a startup under way: marked, my picks after its own trades, Sleeper's room, what it takes", async () => {
    api.getUserDrafts.mockResolvedValue([draft("dS", "1", { settings: STARTUP })]);
    api.getDraftPicksFresh.mockImplementation(async (id: string) => (id === "dS" ? [pick(1, 3, "Vet", "One")] : []));
    // The startup's own trades: my round-2 pick (roster 1) went to Bob.
    api.getDraftTradedPicks.mockResolvedValue([{ season: "2027", round: 2, roster_id: 1, owner_id: 2, previous_owner_id: 1 }]);
    // The league's list is the rookie draft's: my rookie 1st to Bob. It must not move the startup's 1.02.
    api.getLeagueTradedPicks.mockResolvedValue([{ season: "2027", round: 1, roster_id: 1, owner_id: 2, previous_owner_id: 1 }]);
    const { onOpenStartupBoard } = renderTab();
    await screen.findByText("You're on the clock (1)");
    // S5 (2026-12-10): the row opens the Startup Board on its league.
    fireEvent.click(within(startupRow()).getByRole("button", { name: "Startup Board" }));
    expect(onOpenStartupBoard).toHaveBeenCalledWith("1");
    expect(api.getDraftTradedPicks).toHaveBeenCalledWith("dS", true);
    expect(api.getLeagueTradedPicks).not.toHaveBeenCalled();
    const li = startupRow();
    expect(within(li).getByText("Startup · 25 rounds · On pick 1.02 · 1 of 100 made")).toBeTruthy();
    expect(within(li).getByText("Next: 1.02 · now")).toBeTruthy();
    // 24 of my 25 picks left after the trade: the next, four more, and a count.
    expect(within(li).getByText("then 3.02, 4.02, 5.02, 6.02 +19 more")).toBeTruthy();
    // After the NFL draft, with no kicker or rookie taken yet: read as one that takes rookies until a pick says (S2).
    expect(within(li).getByText("Rookies taken here: the season's only draft")).toBeTruthy();
    expect(within(li).getByText("Guess until a kicker or rookie goes: after the NFL draft")).toBeTruthy();
    for (const a of within(li).getAllByRole("link")) expect(a.getAttribute("href")).toBe("https://sleeper.com/draft/nfl/dS");
    expect(screen.getByText(/rookie drafts and startups/)).toBeTruthy();
  });

  it("a startup and the league's rookie draft side by side: each its own row and its own trades", async () => {
    api.getUserDrafts.mockResolvedValue([draft("dA", "1"), draft("dS", "1", { status: "pre_draft", last_picked: 0, start_time: NOW + 48 * 3600_000, settings: STARTUP })]);
    renderTab();
    await screen.findByText("Not started (1)");
    expect(screen.getByRole("button", { name: "Alpha Dynasty" })).toBeTruthy();
    expect(within(startupRow()).getByText(/^Startup · 25 rounds · Starts /)).toBeTruthy();
    expect(api.getDraftTradedPicks).toHaveBeenCalledWith("dS", false);
    expect(api.getLeagueTradedPicks).toHaveBeenCalledWith("1", true);
  });

  it("before the order is set: how many picks, and the rounds traded off one a round", async () => {
    api.getUserDrafts.mockResolvedValue([
      draft("dS", "1", { status: "pre_draft", last_picked: 0, draft_order: null, slot_to_roster_id: null, settings: STARTUP }),
    ]);
    api.getDraftTradedPicks.mockResolvedValue([
      { season: "2027", round: 3, roster_id: 2, owner_id: 1, previous_owner_id: 2 },
      { season: "2027", round: 7, roster_id: 1, owner_id: 4, previous_owner_id: 1 },
      { season: "2027", round: 9, roster_id: 1, owner_id: 4, previous_owner_id: 1 },
    ]);
    renderTab();
    await screen.findByText("Not started (1)");
    const li = startupRow();
    expect(within(li).getByText("24 picks")).toBeTruthy();
    expect(within(li).getByText("R3 ×2 · none in R7, R9 · slots once the order is set")).toBeTruthy();
  });
});

// Startup draft plan S2 (2026-12-10): a startup before the NFL draft in a league with no K slot takes kickers that
// stand for the rookie draft's picks, the Nth kicker taken = pick N; the user can set what any startup takes.
describe("All My Drafts: kicker picks", () => {
  const STARTUP = { teams: 4, rounds: 25, pick_timer: 8 * 3600 };
  const FEB = Date.UTC(2027, 1, 20, 15, 0);
  const startupRow = () => screen.getAllByRole("link", { name: "Alpha Dynasty" })[0].closest("li") as HTMLElement;
  const kicker = (pick_no: number, roster_id: number, last: string): SleeperDraftPick =>
    ({ pick_no, roster_id, player_id: `k${pick_no}`, round: Math.ceil(pick_no / 4), metadata: { first_name: "Kick", last_name: last, position: "K", years_exp: "3" } }) as SleeperDraftPick;
  const vet = (pick_no: number, roster_id: number): SleeperDraftPick =>
    ({ pick_no, roster_id, player_id: `v${pick_no}`, round: Math.ceil(pick_no / 4), metadata: { first_name: "Vet", last_name: `${pick_no}`, position: "WR", years_exp: "4" } }) as SleeperDraftPick;

  /** The tab inside a settings context that keeps what it is given, as the app's does. */
  function Harness({ initial = {} as Record<string, StartupClass> }) {
    const [settings, setSettings] = useState<AppSettings>({ ...DEFAULT_SETTINGS, startupCalls: initial });
    return (
      <AppSettingsContext.Provider value={{ settings, saveState: "account", updateSettings: (f) => setSettings(f), whenSaved: () => Promise.resolve() }}>
        <AllDraftsTab user={USER} leagues={LEAGUES} leagueOverviewData={OVERVIEW} prospects={PROSPECTS} nflState={OFFSEASON} onOpenLiveDraft={vi.fn()} onOpenStartupBoard={vi.fn()} />
      </AppSettingsContext.Provider>
    );
  }

  beforeEach(() => {
    // The startup began in February, before the NFL draft; Alpha's lineup has no K slot and a 3-round rookie draft.
    api.getUserDrafts.mockResolvedValue([draft("dS", "1", { settings: STARTUP, start_time: FEB, type: "snake" })]);
    api.getDraftPicksFresh.mockImplementation(async (id: string) =>
      id === "dS" ? [vet(1, 3), kicker(2, 1, "Alpha"), kicker(3, 4, "Bravo"), vet(4, 2), vet(5, 2), kicker(6, 1, "Charlie")] : []);
  });

  it("counts the kickers taken as rookie picks: mine, the next one, and which kicker is which", async () => {
    render(<Harness />);
    await screen.findByRole("combobox", { name: "What this startup takes" });
    const li = startupRow();
    expect(within(li).getByText("Kickers = rookie picks · 3 of 12 taken")).toBeTruthy();
    expect(within(li).getByText("Next kicker taken = 1.04")).toBeTruthy();
    expect(within(li).getByText("Yours: 1.01, 1.03")).toBeTruthy();
    expect(within(li).getByText("In the order taken: kicker 1 is 1.01 of the rookie draft, kicker 5 is 2.01")).toBeTruthy();
    const list = within(li).getByText("Which kicker is which pick").closest("details") as HTMLElement;
    const items = within(list).getAllByRole("listitem").map((x) => x.textContent);
    expect(items).toEqual(["1.01Kick Alpha1.02 · You", "1.02Kick Bravo1.03 · Cal", "1.03Kick Charlie2.02 · You"]);
  });

  it("the switch sets what the startup takes, and back to the picks' read", async () => {
    render(<Harness />);
    await screen.findByRole("combobox", { name: "What this startup takes" });
    const select = within(startupRow()).getByRole("combobox", { name: "What this startup takes" }) as HTMLSelectElement;
    expect(select.value).toBe("");
    // Two choices besides the picks' read: every startup the user is in takes kickers or rookies (12/10).
    expect(Array.from(select.options).map((o) => o.value)).toEqual(["", "kickers", "rookies"]);
    fireEvent.change(select, { target: { value: "rookies" } });
    expect(within(startupRow()).getByText("Rookies taken here: the season's only draft")).toBeTruthy();
    expect(within(startupRow()).getByText("Your call; the picks read kicker picks")).toBeTruthy();
    expect(within(startupRow()).queryByText(/Kickers = rookie picks/)).toBeNull();
    fireEvent.change(select, { target: { value: "" } });
    expect(within(startupRow()).getByText("Kickers = rookie picks · 3 of 12 taken")).toBeTruthy();
  });

  it("a call saved on the account holds when the tab opens", async () => {
    render(<Harness initial={{ dS: "rookies" }} />);
    await screen.findByRole("combobox", { name: "What this startup takes" });
    expect(within(startupRow()).getByText("Rookies taken here: the season's only draft")).toBeTruthy();
    expect((within(startupRow()).getByRole("combobox", { name: "What this startup takes" }) as HTMLSelectElement).value).toBe("rookies");
  });

  // Practice draft plan P4: the practices the app follows are listed first, in Weeks 1-17 too; the league's name opens
  // the practice's board, and there is no Sleeper link and no "Counts as" switch.
  it("a practice startup in Weeks 1-17: listed under Practice drafts, opening its board, never Sleeper", async () => {
    const state = practiceStart(practiceSetup({
      seed: 3, leagueId: "1", season: "2027", teams: 4, rounds: 20, kind: "rookies", slots: { QB: 1, RB: 2, WR: 2, TE: 1 },
      rosterIds: [1, 2, 3, 4], myRosterId: 1, seat: 1, startedAt: NOW,
    }));
    const w = watchedStartupPractice(practiceSession(state, { players: [], kickers: [] }, NOW), "me");
    const ov = OVERVIEW["1"];
    const row = myDraftRow({ draft: w.draft, leagueName: "Alpha Dynasty", userId: "me", rosters: ov.rosters, userMap: ov.userMap, tradedPicks: w.tradedPicks, picks: w.picks, kind: "startup" });
    const night = leagueDraftNight({ draft: w.draft, row, rosters: ov.rosters, tradedPicks: [], picks: [], board: [], classYear: null, market: [], valueAt: null });
    const onOpenStartupBoard = vi.fn();
    render(
      <DraftNightProvider value={{ ...NO_DRAFT_NIGHT, practices: [night], practiceClock: [night] }}>
        <AllDraftsTab
          user={USER} leagues={LEAGUES} leagueOverviewData={OVERVIEW} prospects={PROSPECTS}
          nflState={{ season: "2026", season_type: "regular", week: 15 } as SleeperNFLState}
          onOpenLiveDraft={vi.fn()} onOpenStartupBoard={onOpenStartupBoard}
        />
      </DraftNightProvider>,
    );
    const section = screen.getByRole("region", { name: "Practice drafts" });
    expect(section.textContent).toContain("Practice");
    expect(section.textContent).toContain("A practice startup on this device only");
    expect(within(section).queryByRole("link", { name: "Open in Sleeper ↗" })).toBeNull();
    expect(within(section).queryByRole("combobox", { name: "What this startup takes" })).toBeNull();
    fireEvent.click(within(section).getByRole("button", { name: "Alpha Dynasty" }));
    expect(onOpenStartupBoard).toHaveBeenCalledWith("1");
    // The off-season note stays, and Sleeper isn't asked.
    expect(screen.getByText("Rookie drafts are done for the season")).toBeTruthy();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(api.getUserDrafts).not.toHaveBeenCalled();
  });
});
