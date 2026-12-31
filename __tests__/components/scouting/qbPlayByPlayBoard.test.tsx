// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import QBChartingBoard from "@/components/scouting/qb/QBChartingBoard";
import type { OverviewData } from "@/components/scouting/overview/ProspectOverview";
import type { QbPbpPlay, QbPlayByPlay } from "@/lib/scouting/qbPlayByPlay";
import type { Prospect } from "@/lib/types";

// The QB board marked from the game's play-by-play (the user, 2026-12-30): each of his plays opens with the
// scorer's line for it already marked (target, depth row, side, result; a sack; a run), in game order, and every
// mark is still his to change. The same harness as rbPlayByPlay.test.tsx: the rows the board would save are read back.

const { TABLES, INSERTS } = vi.hoisted(() => ({
  TABLES: {} as Record<string, Record<string, unknown>[]>,
  INSERTS: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/supabaseclient", () => {
  function query(table: string) {
    const filters: [string, unknown][] = [];
    let inserted: Record<string, unknown> | null = null;
    const rows = () => (TABLES[table] ?? []).filter((r) => filters.every(([k, v]) => r[k] === v));
    const q: Record<string, unknown> = {};
    for (const m of ["select", "in", "order", "range", "limit", "is", "not", "gte", "lte", "neq", "or", "update", "upsert", "delete"]) q[m] = () => q;
    q.insert = (row: Record<string, unknown>) => {
      inserted = { ...row, id: `new${INSERTS.length}`, created_at: "2026-12-30T12:00:00Z" };
      INSERTS.push(row);
      return q;
    };
    q.eq = (k: string, v: unknown) => { filters.push([k, v]); return q; };
    q.single = () => Promise.resolve({ data: inserted ?? rows()[0] ?? null, error: null });
    q.maybeSingle = q.single;
    q.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) =>
      Promise.resolve({ data: rows(), error: null, count: rows().length }).then(ok, bad);
    return q;
  }
  return {
    supabase: {
      from: (t: string) => query(t),
      rpc: () => Promise.resolve({ data: null, error: null }),
      auth: {
        getUser: async () => ({ data: { user: { id: "u" } } }),
        getSession: async () => ({ data: { session: { access_token: "token" } } }),
      },
    },
  };
});
vi.mock("@/components/scouting/qb/QBOverviewPanel", () => ({ default: () => null }));
vi.mock("@/components/scouting/qb/QBPlayerCharts", () => ({ default: () => null }));
vi.mock("@/components/scouting/overview/ProspectOverview", () => ({ default: () => null }));
vi.mock("@/components/scouting/overview/ProspectScorePieces", () => ({ default: () => null }));
vi.mock("@/components/scouting/overview/ProspectProduction", () => ({ default: () => null }));
vi.mock("@/components/scouting/shared/RoleFields", () => ({ ShouldPlayField: () => null, WillPlayPostSelect: () => null }));

const EVENT = 401858469;
const pbpPlay = (id: string, kind: QbPbpPlay["kind"], extra: Partial<QbPbpPlay> = {}): QbPbpPlay => ({
  id, kind, athleteId: "14", period: 1, clock: "14:40", down: 2, distance: 6, spot: "2nd & 6 at USC 39", yards: 0,
  touchdown: false, penalty: false, noPlay: false, shotgun: true, completion: null, airYards: null, endZone: false,
  depthWord: null, side: null, targetName: null, targetPos: null, noTarget: false, hurried: false, brokenUp: false, ...extra,
});
const FEED: QbPlayByPlay = {
  eventId: String(EVENT),
  title: "ORE at USC",
  athletes: [
    { id: "14", name: "Jayden Maiava", jersey: "14", team: "USC", boxAttempts: 3 },
    { id: "5", name: "Dante Moore", jersey: "5", team: "ORE", boxAttempts: 1 },
  ],
  plays: [
    pbpPlay("t1", "throw", { completion: "caught", airYards: 16, depthWord: "short", side: "center", targetName: "Kayden Dixon-Wyatt", targetPos: "te", yards: 20 }),
    pbpPlay("o1", "throw", { athleteId: "5", completion: "caught", airYards: 3, side: "left", targetPos: "rb" }),
    pbpPlay("s1", "sack", { yards: -6 }),
    pbpPlay("t2", "throw", { completion: "incomplete", airYards: 13, depthWord: "short", side: "left", noTarget: true, hurried: true }),
    pbpPlay("r1", "run", { yards: 3 }),
    pbpPlay("t3", "throw", { completion: "interception", airYards: 32, endZone: true }),
  ],
};

const fetchMock = vi.fn();
const button = (name: string) => screen.getByRole("button", { name });
const queryButton = (name: string) => screen.queryByRole("button", { name });
const on = (name: string) => button(name).getAttribute("aria-pressed") === "true";
const depthOn = (row: string, loc: string) =>
  within(screen.getByText(row).closest("tr") as HTMLElement).getByRole("button", { name: loc }).getAttribute("aria-pressed") === "true";
const bar = () => within(document.querySelector('[data-testid="qb-pbp-bar"]') as HTMLElement);
async function log(): Promise<Record<string, unknown>> {
  const n = INSERTS.length;
  fireEvent.click(button("Log Play"));
  await waitFor(() => expect(INSERTS.length).toBe(n + 1));
  return INSERTS[n];
}

function renderBoard(name = "Jayden Maiava") {
  const prospect = { id: "p", name, position: "QB", school: "USC", draft_class_year: 2027 } as Prospect;
  return render(<QBChartingBoard prospect={prospect} initialGameId="g1" onBack={vi.fn()} onDataChanged={vi.fn()}
    overviewData={{} as OverviewData} allProspects={[]} allGames={[]} />);
}

beforeEach(() => {
  INSERTS.length = 0;
  localStorage.clear();
  TABLES.scouting_games = [{
    id: "g1", user_id: "u", prospect_id: "p", season_year: 2026, opponent: "Oregon", game_slot: 1,
    game_type: "regular", created_at: "2026-12-20T12:00:00Z", count_in_sample: true,
  }];
  TABLES.qb_plays = [];
  TABLES.scouting_game_context = [{
    game_id: "g1", prospect_id: "p", cfd_game_id: EVENT, cfd_match_status: "auto", cfd_match_note: null,
    team_school: "USC", opponent_school: "Oregon",
  }];
  TABLES.cfd_games = [{ id: EVENT, season: 2026, home_team: "USC", away_team: "Oregon" }];
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) =>
    String(url).includes("/api/scouting/play-by-play")
      ? { ok: true, status: 200, json: async () => FEED }
      : { ok: false, status: 404, json: async () => ({ error: "not here" }) });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the QB board marked from the play-by-play", () => {
  it("reads the matched game once as a quarterback's, with the caller's token", async () => {
    renderBoard();
    await screen.findByText(/Next play, 1 of 5:/);
    const calls = fetchMock.mock.calls.filter(([url]) => String(url).includes("play-by-play"));
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe(`/api/scouting/play-by-play?event=${EVENT}&for=qb`);
    expect(calls[0][1].headers).toEqual({ Authorization: "Bearer token" });
    expect(bar().getByText(/Jayden Maiava #14 · 3 throws · 1 sack · 1 run/)).toBeTruthy();
  });

  it("opens a throw on the scorer's target, depth row, side and result, and saves them", async () => {
    renderBoard();
    await screen.findByText(/Next play, 1 of 5:/);
    expect(bar().getByText(/TE · Mid Center · Caught · 16 air yards/)).toBeTruthy();
    expect(on("TE")).toBe(true);
    expect(on("WR")).toBe(false);
    expect(depthOn("10-20 (Mid)", "Center")).toBe(true);
    expect(depthOn("U10 (Short)", "Center")).toBe(false);
    expect(on("Caught")).toBe(true);
    // The rest is the board's own fresh play, his to chart.
    for (const name of ["Shotgun", "Pass", "1st Option", "Clean Pocket", "On Platform", "On Target", "zone"]) expect(on(name), name).toBe(true);
    fireEvent.click(button("curl"));
    // The throw's line is saved with it: sixteen in the air, four after the catch. A Mid throw's Curl is the Intermediate one.
    expect(await log()).toMatchObject({ play_type: "pass", timing: "first_option", target_pos: "te", depth_zone: "mid_center", route_type: "curl", route_variant: "intermediate", completion: "caught", air_yards: 16, yards_after_catch: 4 });
    // His next line is the sack: the other passer's throw between them isn't his.
    await screen.findByText(/Next play, 2 of 5:/);
    expect(on("Sack")).toBe(true);
    expect(screen.queryByText("Target Position")).toBeNull();
  });

  it("starts the route on the sub-route for the depth row, follows a corrected depth, and keeps a sub-route he picks", async () => {
    renderBoard();
    await screen.findByText(/Next play, 1 of 5:/);
    const subRoute = (name: RegExp) => within(screen.getByRole("group", { name: /type$/ })).getByRole("button", { name });
    const lit = (name: RegExp) => subRoute(name).getAttribute("aria-pressed") === "true";
    const depth = (row: string, loc: string) => fireEvent.click(within(screen.getByText(row).closest("tr") as HTMLElement).getByRole("button", { name: loc }));
    fireEvent.click(button("curl"));
    expect(lit(/^Intermediate/)).toBe(true);
    // The scorer had the spot wrong: the depth corrected to Deep takes the sub-route with it.
    depth("20+ (Deep)", "Center");
    expect(lit(/^Deep/)).toBe(true);
    // A sub-route picked by hand stays through the next depth change.
    fireEvent.click(subRoute(/^Smoke/));
    depth("10-20 (Mid)", "Center");
    expect(lit(/^Smoke/)).toBe(true);
    // A new route starts from the row again.
    fireEvent.click(button("dig"));
    expect(lit(/^Intermediate/)).toBe(true);
    expect(await log()).toMatchObject({ depth_zone: "mid_center", route_type: "dig", route_variant: "intermediate" });
  });

  it("every mark stays his to change", async () => {
    renderBoard();
    await screen.findByText(/Next play, 1 of 5:/);
    fireEvent.click(button("WR"));
    fireEvent.click(within(screen.getByText("20+ (Deep)").closest("tr") as HTMLElement).getByRole("button", { name: "Right" }));
    fireEvent.click(button("Incomplete"));
    fireEvent.click(button("curl"));
    // A depth row set against the scorer's spot drops his air yards.
    expect(await log()).toMatchObject({ target_pos: "wr", depth_zone: "deep_right", completion: "incomplete", air_yards: null, yards_after_catch: null });
  });

  it("keeps the air yards when only the side and the result are changed, and saves none without a play-by-play line", async () => {
    renderBoard();
    await screen.findByText(/Next play, 1 of 5:/);
    fireEvent.click(within(screen.getByText("10-20 (Mid)").closest("tr") as HTMLElement).getByRole("button", { name: "Left" }));
    fireEvent.click(button("Incomplete"));
    fireEvent.click(button("curl"));
    expect(await log()).toMatchObject({ depth_zone: "mid_left", completion: "incomplete", air_yards: 16, yards_after_catch: null });
    fireEvent.click(bar().getByRole("button", { name: "Turn off" }));
    await screen.findByText("Pre-marks are off for this game.");
    fireEvent.click(button("curl"));
    expect(await log()).toMatchObject({ depth_zone: "short_center", air_yards: null, yards_after_catch: null });
  });

  it("marks an incompletion with no receiver as a throw-away, and gives the throw back when it wasn't one", async () => {
    renderBoard();
    await screen.findByText(/Next play, 1 of 5:/);
    fireEvent.click(bar().getByRole("button", { name: "Skip" }));
    fireEvent.click(bar().getByRole("button", { name: "Skip" }));
    await screen.findByText(/Next play, 3 of 5:/);
    expect(bar().getByText(/Throw Away \(no receiver named\) · Mid Left · Incomplete · 13 air yards/)).toBeTruthy();
    expect(on("Throw Away")).toBe(true);
    expect(screen.queryByText("Target Position")).toBeNull();
    fireEvent.click(button("2nd Option +"));
    expect(on("Incomplete")).toBe(true);
    expect(depthOn("10-20 (Mid)", "Left")).toBe(true);
    expect(on("WR")).toBe(true); // no target named: the board's own
    expect(on("On Platform")).toBe(true);
  });

  it("marks his run as a Run and an interception by its depth, and steps Back", async () => {
    renderBoard();
    await screen.findByText(/Next play, 1 of 5:/);
    for (let i = 0; i < 3; i++) fireEvent.click(bar().getByRole("button", { name: "Skip" }));
    await screen.findByText(/Next play, 4 of 5:/);
    expect(on("Run")).toBe(true);
    expect(queryButton("1st Option")).toBeNull();
    fireEvent.click(bar().getByRole("button", { name: "Skip" }));
    await screen.findByText(/Next play, 5 of 5:/);
    expect(on("Pass")).toBe(true);
    expect(on("Interception")).toBe(true);
    expect(depthOn("20+ (Deep)", "Center")).toBe(true);
    expect(bar().getByText(/Deep, side not given · Interception · 32\+ air yards \(end zone\)/)).toBeTruthy();
    fireEvent.click(bar().getByRole("button", { name: "Back" }));
    await screen.findByText(/Next play, 4 of 5:/);
    expect(on("Run")).toBe(true);
    // Past the last one the bar says so and the form is the board's own again.
    fireEvent.click(bar().getByRole("button", { name: "Skip" }));
    fireEvent.click(bar().getByRole("button", { name: "Skip" }));
    await screen.findByText(/All 5 of his plays in the play-by-play are charted\./);
    expect(on("Pass")).toBe(true);
    expect(depthOn("U10 (Short)", "Center")).toBe(true);
  });

  it("goes back to the board's own fresh play when turned off, and stays off for the game", async () => {
    renderBoard();
    await screen.findByText(/Next play, 1 of 5:/);
    fireEvent.click(bar().getByRole("button", { name: "Turn off" }));
    await screen.findByText("Pre-marks are off for this game.");
    expect(on("WR")).toBe(true);
    expect(depthOn("U10 (Short)", "Center")).toBe(true);
    cleanup();
    renderBoard();
    await screen.findByText("Pre-marks are off for this game.");
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("play-by-play"))).toHaveLength(1);
  });

  it("asks which passer he is when the play-by-play has no one by his name, and marks nothing until told", async () => {
    renderBoard("Somebody Else");
    await screen.findByText(/no passer by his name/);
    expect(on("WR")).toBe(true);
    expect(depthOn("U10 (Short)", "Center")).toBe(true);
    fireEvent.change(bar().getByLabelText("Which player is he"), { target: { value: "14" } });
    await screen.findByText(/Next play, 1 of 5:/);
    expect(on("TE")).toBe(true);
  });

  it("starts from the play after the ones already charted", async () => {
    TABLES.qb_plays = [
      { id: "a", game_id: "g1", play_type: "pass", timing: "first_option", snap_position: "shotgun", created_at: "2026-12-29T12:00:00Z" },
      { id: "b", game_id: "g1", play_type: "pass", timing: "sack", snap_position: "shotgun", created_at: "2026-12-29T12:01:00Z" },
    ];
    renderBoard();
    await screen.findByText(/Next play, 3 of 5:/);
    expect(on("Throw Away")).toBe(true);
  });
});
