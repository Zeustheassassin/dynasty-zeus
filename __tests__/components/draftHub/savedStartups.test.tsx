// @vitest-environment jsdom
// Startup draft plan S8 (2026-12-10): Draft → History → Saved startups. Every startup the app saved on its own: its
// report on the board it was drafted on, and "A season on", the blend graded against the model's side and
// FantasyCalc's. Until the startup's season has been played the grade is an early look on today's values alone, and
// says so; once it is over, Sleeper's season totals are read (once, only when the grade is opened).
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import type { ReportPickInput, ReportRow } from "@/lib/helpers/startupReport";
import type { StartupSnapshotData, StartupSnapshotRow } from "@/lib/helpers/startupSnapshot";
import type { SleeperNFLState } from "@/lib/types";

const N = 40;
// Forty players, two teams taking turns. The market has them 8,000 down by 100; the model has the even ones 1,000
// higher and the odd ones 1,000 lower; the blend is half of each.
const ROWS: ReportRow[] = Array.from({ length: N }, (_, i) => {
  const market = 8000 - i * 100, model = market + (i % 2 === 0 ? 1000 : -1000);
  return {
    key: `p${i}`, kind: "player", playerId: `p${i}`, name: `Player ${i}`, pos: "WR", team: "KC", age: 25,
    market, model, own: null, blend: (market + model) / 2, basis: "both", adp: i + 1, rank: i + 1, tier: 1,
  };
});
const PICKS: ReportPickInput[] = ROWS.map((r, i) => ({
  pickNo: i + 1, round: Math.ceil((i + 1) / 2), slot: `${Math.ceil((i + 1) / 2)}.0${(i % 2) + 1}`, rosterId: (i % 2) + 1, originalRosterId: (i % 2) + 1,
  playerId: r.key, name: r.name, pos: r.pos, team: "KC", kicker: null,
}));
const snapshot = (over: Partial<StartupSnapshotData> = {}): StartupSnapshotData => ({
  v: 1, draftId: "S1", leagueId: "L27", leagueName: "New Startup", season: "2027", teams: 2, rounds: 20, kind: "kickers", draftType: "snake",
  reversalRound: null, startTime: null, status: "done", boardAt: "2027-01-12T18:00:00.000Z", finishedAt: "2027-01-20T18:00:00.000Z",
  rosterPositions: ["QB", "WR", "WR", "BN"], scoring: { rec: 1 }, teamNames: [{ rosterId: 1, name: "My Team" }, { rosterId: 2, name: "Bob" }],
  myRosterIds: [1], modelShare: 0.5, sources: { modelRunAt: "2027-01-10T12:00:00.000Z", modeled: N, values: "player", adpKey: null, adpCount: 0 },
  rows: ROWS, picks: PICKS, ...over,
});
const listRow = (over: Partial<StartupSnapshotRow> = {}): StartupSnapshotRow => ({
  id: "row1", draft_id: "S1", league_id: "L27", season: "2027", league_name: "New Startup", status: "done",
  board_at: "2027-01-12T18:00:00.000Z", finished_at: "2027-01-20T18:00:00.000Z", ...over,
});

const h = vi.hoisted(() => ({
  account: "acct" as string | null,
  selected: null as { league_id: string } | null,
  list: { rows: [] as unknown[], status: "ready" as string },
  opened: {} as Record<string, unknown>,
  openedIds: [] as (string | null)[],
  seasons: [] as (string | null)[],
  stats: { stats: null as Record<string, Record<string, number>> | null, status: "off" as string },
  valuesByLeague: {} as Record<string, { dynasty: Record<string, number> }>,
  rawFcValues: {} as Record<string, number>,
  currentOf: new Map<string, string>(),
}));
vi.mock("@/lib/AuthContext", () => ({ useAuth: () => ({ supabaseUser: h.account ? { id: h.account } : null }) }));
vi.mock("@/lib/LeagueContext", () => ({ useLeague: () => ({ selectedLeague: h.selected }) }));
vi.mock("@/lib/PlayersContext", () => ({ usePlayers: () => new Proxy({}, { get: (_t, id) => (typeof id === "string" && id.startsWith("p") ? { position: "WR" } : undefined) }) }));
vi.mock("@/lib/ValuesContext", () => ({ useValues: () => ({ valuesByLeague: h.valuesByLeague, rawFcValues: h.rawFcValues }) }));
vi.mock("@/hooks/useLeagueChain", () => ({ useLeagueChainIndex: () => ({ key: "k", settled: true, leagues: new Map(), currentOf: h.currentOf, rank: new Map() }) }));
vi.mock("@/hooks/useSavedStartups", () => ({
  useSavedStartupList: (userId: string | null) => (userId ? h.list : { rows: [], status: "off" }),
  useSavedStartup: (_userId: string | null, id: string | null) => {
    h.openedIds.push(id);
    const data = id ? h.opened[id] : null;
    return data === "loading" ? { data: null, status: "loading" } : { data: data ?? null, status: data ? "ready" : "failed" };
  },
  useSeasonStats: (season: string | null) => { h.seasons.push(season); return season ? h.stats : { stats: null, status: "off" }; },
}));

import SavedStartups from "@/components/draftHub/SavedStartups";

const state = (season: string, season_type: string, week = 1) => ({ season, season_type, week }) as unknown as SleeperNFLState;
const DURING = state("2027", "regular", 6);
const AFTER = state("2027", "post");

beforeEach(() => {
  h.account = "acct"; h.selected = null; h.list = { rows: [listRow()], status: "ready" }; h.opened = { row1: snapshot() };
  h.openedIds = []; h.seasons = []; h.stats = { stats: null, status: "off" };
  h.valuesByLeague = {}; h.rawFcValues = {}; h.currentOf = new Map();
});
afterEach(cleanup);

describe("Saved startups: the list", () => {
  it("says what is missing: signed out, the table not there, a failed read, nothing saved yet", () => {
    h.account = null;
    const { rerender } = render(<SavedStartups nflState={DURING} />);
    expect(screen.getByText("Sign in to see your saved startups.")).toBeTruthy();

    h.account = "acct"; h.list = { rows: [], status: "loading" };
    rerender(<SavedStartups nflState={DURING} />);
    expect(screen.getByRole("status", { name: "Loading saved startups" })).toBeTruthy();

    h.list = { rows: [], status: "missing" };
    rerender(<SavedStartups nflState={DURING} />);
    expect(screen.getByText(/Saved startups need migration 137/)).toBeTruthy();

    h.list = { rows: [], status: "failed" };
    rerender(<SavedStartups nflState={DURING} />);
    expect(screen.getByText(/couldn.t be read\. Try again in a minute/)).toBeTruthy();

    h.list = { rows: [], status: "ready" };
    rerender(<SavedStartups nflState={DURING} />);
    expect(screen.getByText(/No startup saved yet/)).toBeTruthy();
  });

  it("lists the whole account's startups and opens the selected league's first, under its newer season's id", () => {
    h.list = { rows: [listRow({ id: "other", draft_id: "S0", league_id: "X", league_name: "Old League", season: "2026" }), listRow({ status: "live" })], status: "ready" };
    h.opened = { row1: snapshot({ status: "live", finishedAt: null }), other: snapshot({ leagueName: "Old League", season: "2026" }) };
    // The league the startup was saved under (L27) is L28 in the app today.
    h.currentOf = new Map([["L27", "L28"]]);
    h.selected = { league_id: "L28" };
    render(<SavedStartups nflState={DURING} />);
    const pills = within(screen.getByRole("group", { name: "Saved startups" })).getAllByRole("button");
    expect(pills.map((b) => b.textContent)).toEqual(["Old League 2026", "New Startup 2027 · under way"]);
    expect(pills[1].getAttribute("aria-pressed")).toBe("true");
    expect(h.openedIds.at(-1)).toBe("row1");
    expect(screen.getByText(/still under way when last saved/)).toBeTruthy();

    fireEvent.click(pills[0]);
    expect(h.openedIds.at(-1)).toBe("other");
    expect(screen.getByRole("heading", { name: /Old League/ })).toBeTruthy();
  });

  it("with no league selected, opens the newest; a startup that can't be read says so", () => {
    h.opened = {};
    render(<SavedStartups nflState={DURING} />);
    expect(h.openedIds.at(-1)).toBe("row1");
    expect(screen.getByText(/This saved startup couldn.t be read/)).toBeTruthy();
  });
});

describe("Saved startups: the report", () => {
  it("opens on the report of the saved board: the user's draft, every team, the picks", () => {
    render(<SavedStartups nflState={DURING} />);
    expect(screen.getByText(/Kicker picks · 2 teams · 40 picks · finished/)).toBeTruthy();
    expect(screen.getByText(/board as it stood/)).toBeTruthy();
    expect(screen.getByText("Your draft")).toBeTruthy();
    expect(screen.getByRole("table", { name: /Every team's draft/ })).toBeTruthy();
    expect(screen.getByRole("table", { name: /The picks against the board/ })).toBeTruthy();
    // No season totals are read for the report.
    expect(h.seasons.every((s) => s === null)).toBe(true);
  });
});

describe("Saved startups: a season on", () => {
  const openGrade = () => fireEvent.click(screen.getByRole("button", { name: "A season on" }));

  it("before the season is over it is an early look on today's values alone, and reads no season totals", () => {
    // The market was right on every player.
    h.valuesByLeague = { L27: { dynasty: Object.fromEntries(ROWS.map((r) => [r.key, r.market])) } };
    render(<SavedStartups nflState={DURING} />);
    openGrade();
    expect(screen.getByText(/The 2027 season isn.t over, so this is an early look and not the grade/)).toBeTruthy();
    expect(h.seasons.every((s) => s === null)).toBe(true);
    const cards = screen.getAllByRole("listitem").filter((li) => /off a player/.test(li.textContent ?? ""));
    expect(cards.map((c) => c.textContent)).toEqual([
      expect.stringMatching(/^The blend500off a player/), expect.stringMatching(/^Your model1,000off a player/), expect.stringMatching(/^FantasyCalcClosest0off a player/),
    ]);
    expect(screen.getByText(/The share of your model that would have been closest/).textContent).toMatch(/closest: 0%.*The blend used 50%.*Over 40 players.*nearer on 0 and FantasyCalc.s on 40/);
    expect(screen.queryByText(/The app no longer lists this league/)).toBeNull();
    const teams = within(screen.getByRole("table", { name: /What each team's draft turned into/ }));
    expect(teams.getByText("My Team")).toBeTruthy();
    expect(teams.getByText("You")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Gained the most on the blend" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Lost the most on the blend" })).toBeTruthy();
  });

  it("a league the app no longer lists is read on FantasyCalc's own values, and says so", () => {
    h.rawFcValues = Object.fromEntries(ROWS.map((r) => [r.key, r.model as number]));
    render(<SavedStartups nflState={DURING} />);
    openGrade();
    expect(screen.getByText(/The app no longer lists this league, so today.s values are FantasyCalc.s own/)).toBeTruthy();
    const cards = screen.getAllByRole("listitem").filter((li) => /off a player/.test(li.textContent ?? ""));
    expect(cards[1].textContent).toMatch(/^Your modelClosest0off a player/);
  });

  it("the league's values today are found under its newer season's id", () => {
    h.currentOf = new Map([["L27", "L28"]]);
    h.valuesByLeague = { L28: { dynasty: Object.fromEntries(ROWS.map((r) => [r.key, r.blend])) } };
    render(<SavedStartups nflState={DURING} />);
    openGrade();
    expect(screen.queryByText(/The app no longer lists this league/)).toBeNull();
    const cards = screen.getAllByRole("listitem").filter((li) => /off a player/.test(li.textContent ?? ""));
    expect(cards[0].textContent).toMatch(/^The blendClosest0off a player/);
  });

  it("once the season is over, its totals are read when the grade is opened and the season counts", () => {
    h.valuesByLeague = { L27: { dynasty: Object.fromEntries(ROWS.map((r) => [r.key, r.market])) } };
    h.stats = { stats: Object.fromEntries(ROWS.map((r, i) => [r.key, { rec: 300 - i * 5 }])), status: "ready" };
    render(<SavedStartups nflState={AFTER} />);
    expect(h.seasons.every((s) => s === null)).toBe(true);
    openGrade();
    expect(h.seasons.at(-1)).toBe("2027");
    expect(screen.getByText(/What each player turned into: what he scored in 2027 \(points above a replacement starter in this league.s lineup and scoring, given 40% of the board.s value\) plus 80% of FantasyCalc.s value for him today/)).toBeTruthy();
    expect(screen.queryByText(/early look/)).toBeNull();
  });

  it("while the season's totals load it waits; if they can't be read it falls back to today's values and says so", () => {
    h.valuesByLeague = { L27: { dynasty: Object.fromEntries(ROWS.map((r) => [r.key, r.market])) } };
    h.stats = { stats: null, status: "loading" };
    const { rerender } = render(<SavedStartups nflState={AFTER} />);
    openGrade();
    expect(screen.getByRole("status", { name: "Reading the season" })).toBeTruthy();
    expect(screen.queryByText(/off a player/)).toBeNull();

    h.stats = { stats: {}, status: "failed" };
    rerender(<SavedStartups nflState={AFTER} />);
    expect(screen.getByRole("alert").textContent).toMatch(/The 2027 season.s totals couldn.t be read from Sleeper, so this is on today.s values alone/);
    expect(screen.getAllByText(/off a player/)).toHaveLength(3);
  });

  it("says why there is no grade: no values yet, or too few players both sides valued", () => {
    const { unmount } = render(<SavedStartups nflState={DURING} />);
    openGrade();
    expect(screen.getByText(/Today.s values haven.t loaded yet/)).toBeTruthy();
    unmount();

    h.opened = { row1: snapshot({ rows: ROWS.slice(0, 10), picks: PICKS.slice(0, 10) }) };
    h.rawFcValues = Object.fromEntries(ROWS.map((r) => [r.key, r.market]));
    render(<SavedStartups nflState={DURING} />);
    openGrade();
    expect(screen.getByText(/Too few of this board.s players have both a model value and a FantasyCalc value to grade/)).toBeTruthy();
  });
});
