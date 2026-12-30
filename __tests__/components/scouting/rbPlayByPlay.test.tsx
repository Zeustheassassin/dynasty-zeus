// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import RBChartingBoard from "@/components/scouting/rb/RBChartingBoard";
import type { OverviewData } from "@/components/scouting/overview/ProspectOverview";
import type { PbpPlay, PlayByPlay } from "@/lib/scouting/playByPlay";
import type { Prospect } from "@/lib/types";

// The RB board marked from the game's play-by-play (the user, 2026-12-23): each carry opens with the scorer's
// line for it already marked, a play charted as anything else leaves that carry waiting, and every mark is
// still his to change. The same harness as chartingSaves.test.tsx: the rows the board would save are read back.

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
      inserted = { ...row, id: `new${INSERTS.length}`, created_at: "2026-11-27T12:00:00Z" };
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
vi.mock("@/components/scouting/rb/RBPlayerCharts", () => ({ default: () => null }));
vi.mock("@/components/scouting/overview/ProspectOverview", () => ({ default: () => null }));
vi.mock("@/components/scouting/overview/ProspectScorePieces", () => ({ default: () => null }));
vi.mock("@/components/scouting/overview/ProspectProduction", () => ({ default: () => null }));
vi.mock("@/components/scouting/shared/RoleFields", () => ({ ShouldPlayField: () => null, WillPlayPostSelect: () => null }));

const EVENT = 401866465;
const pbpPlay = (id: string, kind: "run" | "catch", down: number, distance: number, yards: number, extra: Partial<PbpPlay> = {}): PbpPlay => ({
  id, kind, athleteId: "6", period: 1, clock: "9:44", down, distance, spot: `${down} & ${distance} at WMU 38`, yards,
  touchdown: false, penalty: false, noPlay: false, shotgun: false, ...extra,
});
const FEED: PlayByPlay = {
  eventId: String(EVENT),
  title: "EMU at WMU",
  athletes: [
    { id: "6", name: "Jalen Buckley", jersey: "6", team: "WMU", boxCarries: 3 },
    { id: "12", name: "Broc Lowry", jersey: "12", team: "WMU", boxCarries: 1 },
  ],
  plays: [
    pbpPlay("r1", "run", 1, 10, 72, { touchdown: true, shotgun: true }),
    pbpPlay("q1", "run", 3, 6, 13, { athleteId: "12" }),
    pbpPlay("r2", "run", 3, 2, -2),
    pbpPlay("c1", "catch", 2, 16, 15),
    pbpPlay("r3", "run", 2, 4, 3),
  ],
};

const fetchMock = vi.fn();

const name = (b: Element) => (b.textContent ?? "").replace(/\s+/g, " ").trim();
function button(label: string, nth = 0): HTMLButtonElement {
  const b = [...document.querySelectorAll("button")].filter((x) => name(x) === label)[nth];
  if (!b) throw new Error(`no "${label}" button`);
  return b as HTMLButtonElement;
}
/** A button of the play-by-play bar (the board has a Back of its own). */
function barButton(label: string): HTMLButtonElement {
  const b = [...document.querySelectorAll('[data-testid="pbp-bar"] button')].find((x) => name(x) === label);
  if (!b) throw new Error(`no "${label}" button in the play-by-play bar`);
  return b as HTMLButtonElement;
}
const on = (label: string, nth = 0) => button(label, nth).getAttribute("aria-pressed") === "true";
const click = (label: string, nth = 0) => fireEvent.click(button(label, nth));
/** The carry's marks as the form shows them. */
const marks = () => ({
  success: on("✓ SUCCESS"), fail: on("✗ FAIL"), stuff: on("Run Stuff"),
  thirdFourth: on("3rd/4th down"), short: on("Short yardage / goal line"), hitBehind: on("Hit behind the line"),
});
async function log(): Promise<Record<string, unknown>> {
  const n = INSERTS.length;
  click("Log Play");
  await waitFor(() => expect(INSERTS.length).toBe(n + 1));
  return INSERTS[n];
}

function renderBoard(prospectName = "Jalen Buckley") {
  const prospect = { id: "p", name: prospectName, position: "RB", school: "Western Michigan", draft_class_year: 2027 } as Prospect;
  return render(<RBChartingBoard prospect={prospect} initialGameId="g1" onBack={vi.fn()} onDataChanged={vi.fn()}
    overviewData={{} as OverviewData} allProspects={[]} allGames={[]} leaguePlays={[]} />);
}

beforeEach(() => {
  INSERTS.length = 0;
  localStorage.clear();
  TABLES.scouting_games = [{
    id: "g1", user_id: "u", prospect_id: "p", season_year: 2026, opponent: "Eastern Michigan", game_slot: 1,
    game_type: "regular", created_at: "2026-11-20T12:00:00Z", count_in_sample: true,
  }];
  TABLES.rb_plays = [];
  TABLES.scouting_game_context = [{
    game_id: "g1", prospect_id: "p", cfd_game_id: EVENT, cfd_match_status: "auto", cfd_match_note: null,
    team_school: "Western Michigan", opponent_school: "Eastern Michigan",
  }];
  TABLES.cfd_games = [{ id: EVENT, season: 2026, home_team: "Western Michigan", away_team: "Eastern Michigan" }];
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

describe("the RB board marked from the play-by-play", () => {
  it("reads the matched game once, with the caller's token", async () => {
    renderBoard();
    await screen.findByText(/Next carry, 1 of 3:/);
    const calls = fetchMock.mock.calls.filter(([url]) => String(url).includes("play-by-play"));
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe(`/api/scouting/play-by-play?event=${EVENT}`);
    expect(calls[0][1].headers.Authorization).toBe("Bearer token");
    expect(screen.getByText(/Jalen Buckley #6 · 3 carries · 1 catch/)).toBeTruthy();
  });

  it("opens each carry marked, holds a carry's marks through the plays between, and marks a catch on its route", async () => {
    renderBoard();
    // Carry 1: 1st & 10, 72 yards, touchdown, Shotgun.
    await screen.findByText(/Next carry, 1 of 3:/);
    expect(marks()).toEqual({ success: true, fail: false, stuff: false, thirdFourth: false, short: false, hitBehind: false });
    expect(on("Gun")).toBe(true);
    expect(await log()).toMatchObject({ run_type: "outside_zone", success: true, run_stuff: false, third_fourth_down: false, short_yardage: false, hit_behind_line: false, formation: "gun" });

    // Carry 2: 3rd & 2 for a loss of 2 (the user's example).
    await screen.findByText(/Next carry, 2 of 3:/);
    const stuffed = { success: false, fail: true, stuff: true, thirdFourth: true, short: true, hitBehind: true };
    expect(marks()).toEqual(stuffed);
    expect(screen.getByText(/Marked: 3rd\/4th down · Short yardage · Fail · Run Stuff · Hit behind the line/)).toBeTruthy();

    // But this snap was a pass block: the carry's marks come off it, and the carry waits.
    click("Pass Block");
    expect(on("3rd/4th down")).toBe(false);
    expect(on("Short yardage / goal line")).toBe(false);
    expect(screen.getByText(/Held for his next carry: 3rd\/4th down/)).toBeTruthy();
    expect(await log()).toMatchObject({ run_type: "pass_block", success: true, run_stuff: false, third_fourth_down: false, short_yardage: false });
    await waitFor(() => expect(marks()).toEqual(stuffed));
    expect(screen.getByText(/Next carry, 2 of 3:/)).toBeTruthy();

    // Switched away and back: the marks return with the carry.
    click("Decoy");
    expect(on("3rd/4th down")).toBe(false);
    click("Inside", 1);
    expect(marks()).toEqual(stuffed);

    // Every mark is still his: he takes Hit behind the line off, and that is what saves.
    click("Hit behind the line");
    expect(await log()).toMatchObject({ run_type: "inside_zone", success: false, run_stuff: true, third_fourth_down: true, short_yardage: true, hit_behind_line: false });

    // Carry 3 (2nd & 4, 3 yards) is next, and a catch comes before it.
    await screen.findByText(/Next carry, 3 of 3:/);
    expect(marks()).toEqual({ success: false, fail: true, stuff: false, thirdFourth: false, short: false, hitBehind: false });
    expect(screen.getByText(/A catch comes first:/)).toBeTruthy();
    click("Route Run");
    expect(on("Yes", 1)).toBe(true);
    expect(on("Caught ✓")).toBe(true);
    expect(await log()).toMatchObject({ run_type: "route", targeted: true, success: true });
    await waitFor(() => expect(screen.queryByText(/A catch comes first:/)).toBeNull());
    expect(screen.getByText(/Next carry, 3 of 3:/)).toBeTruthy();

    // A route after the catch is charted starts untargeted, as it always did.
    click("Route Run");
    expect(on("Yes", 1)).toBe(false);
    expect(await log()).toMatchObject({ run_type: "route", targeted: false, success: null });

    await waitFor(() => expect(marks().fail).toBe(true));
    expect(await log()).toMatchObject({ run_type: "outside_zone", success: false, run_stuff: false });
    await screen.findByText(/All 3 of his carries in the play-by-play are charted\./);
    // Nothing queued: a carry starts with no result, as it does without a play-by-play.
    expect(marks()).toMatchObject({ success: false, fail: false });
  });

  it("saves each carry's line with it, and nothing on a play that isn't a carry (migration 147)", async () => {
    renderBoard();
    await screen.findByText(/Next carry, 1 of 3:/);
    expect((screen.getByLabelText("Yards gained") as HTMLInputElement).value).toBe("72");
    expect(await log()).toMatchObject({ down: 1, distance: 10, yards: 72 });
    await screen.findByText(/Next carry, 2 of 3:/);
    click("Pass Block");
    expect(await log()).toMatchObject({ run_type: "pass_block", down: null, distance: null, yards: null });
    await waitFor(() => expect((screen.getByLabelText("Yards gained") as HTMLInputElement).value).toBe("-2"));
    expect(screen.getByText(/3rd & 2 in the play-by-play/)).toBeTruthy();
    // The yards are his to correct: the scorer's down and yards to go stay.
    fireEvent.change(screen.getByLabelText("Yards gained"), { target: { value: "-1" } });
    expect(await log()).toMatchObject({ down: 3, distance: 2, yards: -1, short_yardage: true });
  });

  it("a short-yardage run that beat the 4-yard bar opens without the Short yardage tag (2026-12-30)", async () => {
    fetchMock.mockImplementation(async () => ({ ok: true, status: 200, json: async () => ({
      ...FEED, plays: [pbpPlay("r1", "run", 3, 2, 5), pbpPlay("r2", "run", 3, 2, 3), pbpPlay("r3", "run", 4, 1, 0)],
    }) }));
    renderBoard();
    // His example: a 5-yard gain on 3rd & 2 "just counts as a normal successful run". The down stays tagged.
    await screen.findByText(/Next carry, 1 of 3:/);
    expect(marks()).toMatchObject({ success: true, thirdFourth: true, short: false });
    expect(await log()).toMatchObject({ success: true, third_fourth_down: true, short_yardage: false, down: 3, distance: 2, yards: 5 });
    // A 3-yard gain on 3rd & 2 keeps it, and so does a stop.
    await screen.findByText(/Next carry, 2 of 3:/);
    await waitFor(() => expect(marks()).toMatchObject({ success: true, thirdFourth: true, short: true }));
    expect(await log()).toMatchObject({ success: true, short_yardage: true, yards: 3 });
    await screen.findByText(/Next carry, 3 of 3:/);
    await waitFor(() => expect(marks()).toMatchObject({ fail: true, thirdFourth: true, short: true }));
  });

  it("without a play-by-play the yards are blank and can be typed in", async () => {
    TABLES.scouting_game_context = [];
    renderBoard();
    await screen.findByText(/isn't matched to its play-by-play yet/);
    click("✓ SUCCESS");
    expect(screen.getByText(/Not known: left out of his yards per carry/)).toBeTruthy();
    expect(await log()).toMatchObject({ down: null, distance: null, yards: null });
    click("✓ SUCCESS");
    fireEvent.change(screen.getByLabelText("Yards gained"), { target: { value: "8" } });
    expect(await log()).toMatchObject({ down: null, distance: null, yards: 8 });
  });

  it("Skip and Back move the queued carry, and the form with it", async () => {
    renderBoard();
    await screen.findByText(/Next carry, 1 of 3:/);
    expect(barButton("Back").disabled).toBe(true);
    fireEvent.click(barButton("Skip"));
    await screen.findByText(/Next carry, 2 of 3:/);
    expect(marks()).toMatchObject({ fail: true, stuff: true, thirdFourth: true });
    fireEvent.click(barButton("Back"));
    await screen.findByText(/Next carry, 1 of 3:/);
    expect(marks()).toMatchObject({ success: true, stuff: false, thirdFourth: false });
  });

  it("picks up at the next carry in a game partly charted", async () => {
    TABLES.rb_plays = [
      { id: "a", game_id: "g1", run_type: "inside_zone", success: true, formation: "gun", targeted: false, created_at: "2026-11-21T12:00:00Z" },
      { id: "b", game_id: "g1", run_type: "pass_block", success: true, formation: "gun", targeted: false, created_at: "2026-11-21T12:01:00Z" },
    ];
    renderBoard();
    await screen.findByText(/Next carry, 2 of 3:/);
    await waitFor(() => expect(marks()).toMatchObject({ fail: true, stuff: true, thirdFourth: true, short: true, hitBehind: true }));
  });

  it("turned off, the form is as it was before; the choice is kept for the game", async () => {
    renderBoard();
    await screen.findByText(/Next carry, 1 of 3:/);
    click("Turn off");
    await screen.findByText(/Pre-marks are off for this game\./);
    expect(marks()).toMatchObject({ success: false, fail: false });
    cleanup();
    renderBoard();
    await screen.findByText(/Pre-marks are off for this game\./);
    click("Turn on");
    await screen.findByText(/Next carry, 1 of 3:/);
    expect(marks().success).toBe(true);
  });

  it("asks who he is when the play-by-play has no one by his name", async () => {
    renderBoard("Somebody Else");
    await screen.findByText(/has no one by his name/);
    expect(marks()).toMatchObject({ success: false, fail: false });
    fireEvent.change(screen.getByLabelText("Which player is he"), { target: { value: "6" } });
    await screen.findByText(/Next carry, 1 of 3:/);
    expect(marks().success).toBe(true);
  });

  it("says so when the read fails, and charts as before", async () => {
    fetchMock.mockImplementation(async () => ({ ok: false, status: 502, json: async () => ({ error: "Couldn't read the play-by-play: ESPN answered 500" }) }));
    renderBoard();
    await screen.findByText(/ESPN answered 500/);
    expect(marks()).toMatchObject({ success: false, fail: false });
    fetchMock.mockImplementation(async () => ({ ok: true, status: 200, json: async () => FEED }));
    click("Try again");
    await screen.findByText(/Next carry, 1 of 3:/);
  });

  it("a game not matched takes a pasted ESPN link", async () => {
    TABLES.scouting_game_context = [];
    renderBoard();
    await screen.findByText(/isn't matched to its play-by-play yet/);
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("play-by-play"))).toHaveLength(0);
    fireEvent.change(screen.getByLabelText("ESPN game link"), { target: { value: "not a link" } });
    click("Use this game");
    expect(screen.getByRole("alert").textContent).toMatch(/isn't an ESPN game link/);
    fireEvent.change(screen.getByLabelText("ESPN game link"), { target: { value: "https://www.espn.com/college-football/playbyplay/_/gameId/401866465" } });
    click("Use this game");
    await screen.findByText(/Next carry, 1 of 3:/);
    expect(fetchMock.mock.calls.some(([url]) => url === "/api/scouting/play-by-play?event=401866465")).toBe(true);
  });
});
