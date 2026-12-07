// @vitest-environment jsdom
// Finder rework stage 28a, the screens of the offer loop (moved to the Trade screen's History in the site revamp's R9):
// the offer log hands a counter to the Calculator (the hand-built counter form is gone), offers waiting on the user, the "He asked?" tap, and the
// read of NFL draft picks behind the cornerstone rule.
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, renderHook, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import type { TradeAttempt } from "@/lib/types";

const db = vi.hoisted(() => ({ rows: [] as unknown[], error: null as null | { message: string }, calls: [] as Array<[string, ...unknown[]]> }));
vi.mock("@/lib/supabaseclient", () => {
  const builder = () => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "not", "gte", "lte"]) b[m] = (...args: unknown[]) => { db.calls.push([m, ...args]); return b; };
    b.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve({ data: db.rows, error: db.error }).then(ok, bad);
    return b;
  };
  return { supabase: { from: () => builder() } };
});
vi.mock("@/lib/LeagueContext", () => ({ useLeague: () => ({ selectedLeague: { league_id: "L1", name: "Home" }, rosters: [], users: {} }) }));

import TradeAttempts, { OpenOffers } from "@/components/tradeHub/TradeAttempts";
import WaitingOffers from "@/components/tradeHub/WaitingOffers";
import { AskedTap } from "@/components/tradeHub/AskedTap";
import { clearDraftCapitalCache, loadDraftCapital, useDraftCapital } from "@/hooks/useDraftCapital";

const attempt = (extra: Partial<TradeAttempt> = {}): TradeAttempt => ({
  id: "a1", user_id: "u1", league_id: "L1", partner_roster_id: 2, partner_name: "Busy Bob",
  give_players: [{ player_id: "m1", name: "Mine One", position: "WR", value: 4000 }], give_picks: [],
  receive_players: [{ player_id: "w1", name: "Wes Wideout", position: "WR", value: 3000 }], receive_picks: [{ key: "2027-2-2", label: "2027 Rd 2", value: 1200 }],
  source: "FINDER", initiated_by: "ME", status: "PENDING", counter_details: null,
  attempted_at: "2026-11-28T12:00:00Z", resolved_at: null, ...extra,
});

beforeEach(() => { db.rows = []; db.error = null; db.calls = []; clearDraftCapitalCache(); });
afterEach(cleanup);

describe("the offer log (History)", () => {
  const renderRows = (rows: TradeAttempt[], handlers: { update?: ReturnType<typeof vi.fn>; open?: ReturnType<typeof vi.fn> } = {}, leagueId: string | null = null) => render(
    <TradeAttempts
      attempts={rows} leagueId={leagueId} leagueName={(id) => (id === "L2" ? "Away" : "Home")}
      onUpdateAttemptStatus={(handlers.update ?? vi.fn(async () => {})) as never} onDeleteAttempt={vi.fn(async () => {})}
      onOpenInCalculator={handlers.open as never}
    />
  );

  it("marks an offer countered and opens his counter in the Calculator, with no form to build it by hand", async () => {
    const update = vi.fn(async () => {}), open = vi.fn();
    renderRows([attempt({ status: "DECLINED", resolved_at: "2026-11-29T12:00:00Z" })], { update, open });
    expect(screen.queryByText(/Build the Trade/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Countered →" }));
    await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith("a1", "COUNTERED");
    expect(open.mock.calls[0][0].id).toBe("a1");
    expect(open.mock.calls[0][1]).toBe("counter");
  });

  it("opens an offer the user got as it is, and shows what the app said when it was logged", async () => {
    const open = vi.fn();
    renderRows([attempt({
      initiated_by: "THEM", source: "CALCULATOR", status: "DECLINED",
      prediction: { r: 1, v: "2026-12-01", kind: "counter", gain: 120, bar: 300, edge: -0.02, line: 0.05, theirs: 900, chance: 0.2, trips: ["gain"] },
    })], { open });
    expect(screen.getByText(/The app said counter/)).toBeTruthy();
    expect(screen.queryByText(/The model gave it/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Calculator" }));
    expect(open.mock.calls[0][1]).toBe("check");
    // His offer countered by the user opens the same way: the Calculator builds the counter from it.
    fireEvent.click(screen.getByRole("button", { name: "I countered →" }));
    await waitFor(() => expect(open).toHaveBeenCalledTimes(2));
    expect(open.mock.calls[1][1]).toBe("check");
  });

  it("keeps the chance of a yes on an offer the user sent, and leaves the Calculator buttons out of a read-only view", () => {
    renderRows([attempt({ status: "ACCEPTED", prediction: { v: "2026-12-01", p: 0.081, lo: 0.05, hi: 0.12, x: {} as never, deals: 0, qbs: 2 } })]);
    expect(screen.getByText(/The model gave it 8.1%/)).toBeTruthy();
    expect(screen.queryByText("Calculator")).toBeNull();
    expect(screen.getByRole("button", { name: "Countered" })).toBeTruthy();
  });

  it("leaves offers still waiting to the open list", () => {
    renderRows([attempt()]);
    expect(screen.getByText(/0 answered/)).toBeTruthy();
  });

  it("shows every league's answered offers, or one league's when History is on its league pill", () => {
    const rows = [
      attempt({ status: "DECLINED" }),
      attempt({ id: "a2", league_id: "L2", partner_name: "Other Olga", status: "DECLINED" }),
    ];
    const all = renderRows(rows);
    expect(screen.getByText(/2 answered/)).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "League" })).toBeNull();
    all.unmount();
    renderRows(rows, {}, "L2");
    expect(screen.getByText(/1 answered/)).toBeTruthy();
    expect(screen.getByText("Other Olga")).toBeTruthy();
    expect(screen.queryByText("Busy Bob")).toBeNull();
  });
});

describe("open offers (History)", () => {
  it("lists the ones sent to the user first, and says when the user's own turn into No response", () => {
    const now = Date.parse("2026-11-29T12:00:00Z");
    render(<OpenOffers
      attempts={[attempt(), attempt({ id: "t1", initiated_by: "THEM" })]} noResponseDays={2} now={now} leagueName={() => "Home"}
      onUpdateAttemptStatus={vi.fn(async () => {})} onOpenInCalculator={vi.fn()}
    />);
    expect(screen.getByText("Waiting on you")).toBeTruthy();
    expect(screen.getByText("Waiting on them")).toBeTruthy();
    expect(screen.getByText(/marked No response in 24 hours if not answered/)).toBeTruthy();
    expect(screen.getByText(/^Every league · yours turn to No response after 2 days/)).toBeTruthy();
  });

  it("says so when the list is one league's", () => {
    render(<OpenOffers
      attempts={[]} noResponseDays={2} now={Date.parse("2026-11-29T12:00:00Z")} leagueName={() => "Home"} oneLeague
      onUpdateAttemptStatus={vi.fn(async () => {})} onOpenInCalculator={vi.fn()}
    />);
    expect(screen.getByText(/^This league · yours turn to No response after 2 days/)).toBeTruthy();
    expect(screen.getByText(/^Nothing is waiting in this league\./)).toBeTruthy();
  });
});

describe("offers waiting on the user (top of Find and build)", () => {
  it("lists each one with the taps that answer it, before the league has been read", async () => {
    const answer = vi.fn(async () => {}), open = vi.fn(), logNew = vi.fn();
    const offers = [attempt({ id: "t1", initiated_by: "THEM" })];
    render(<WaitingOffers offers={offers} base={null} baseLeagueId="L1" leagueName={() => "Home"} myRosterId={1} now={Date.parse("2026-11-30T12:00:00Z")} onAnswer={answer} onOpen={open} onLogNew={logNew} />);
    expect(screen.getByText("Waiting on you")).toBeTruthy();
    expect(screen.getByText(/Wes Wideout \+ 2027 Rd 2/)).toBeTruthy();
    expect(screen.getByText(/sent 2 days ago/)).toBeTruthy();
    expect(screen.getByText(/Reading the league for the verdict/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "I declined" }));
    expect(answer).toHaveBeenCalledWith("t1", "DECLINED");
    fireEvent.click(screen.getByRole("button", { name: "I countered →" }));
    await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(answer).toHaveBeenCalledWith("t1", "COUNTERED");
    fireEvent.click(screen.getByRole("button", { name: "Log an offer you got" }));
    expect(logNew).toHaveBeenCalledTimes(1);
  });

  it("an offer in another league opens there for its verdict", () => {
    render(<WaitingOffers offers={[attempt({ id: "t2", initiated_by: "THEM", league_id: "L2" })]} base={null} baseLeagueId="L1" leagueName={(id) => (id === "L2" ? "Away" : "Home")} myRosterId={1} now={Date.now()} onAnswer={vi.fn()} onOpen={vi.fn()} onLogNew={vi.fn()} />);
    expect(screen.getByText(/Busy Bob · Away/)).toBeTruthy();
    expect(screen.getByText(/worked out in its own league/)).toBeTruthy();
  });

  it("says so when none is logged", () => {
    render(<WaitingOffers offers={[]} base={null} baseLeagueId="L1" leagueName={() => "Home"} myRosterId={1} now={Date.now()} onAnswer={vi.fn()} onOpen={vi.fn()} onLogNew={vi.fn()} />);
    expect(screen.getByText("Waiting on you")).toBeTruthy();
    expect(screen.getByText(/No offer sent to you is waiting/)).toBeTruthy();
  });
});

describe("the He asked tap", () => {
  it("toggles the note and says which way it stands", () => {
    const toggle = vi.fn();
    const { rerender } = render(<AskedTap asked={false} onToggle={toggle} name="Mine One" oppName="Busy Bob" />);
    const button = screen.getByRole("button", { name: "He asked?" });
    expect(button.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(button);
    expect(toggle).toHaveBeenCalledTimes(1);
    rerender(<AskedTap asked onToggle={toggle} name="Mine One" oppName="Busy Bob" />);
    expect(screen.getByRole("button", { name: "✓ He asked" }).getAttribute("aria-pressed")).toBe("true");
  });
});

describe("NFL draft picks for the cornerstone rule", () => {
  it("reads the last classes once and keys the picks by Sleeper id", async () => {
    db.rows = [{ sleeper_id: "13269", draft_number: 1 }, { sleeper_id: "12508", draft_number: 25 }, { sleeper_id: null, draft_number: 3 }, { sleeper_id: "9", draft_number: null }];
    const { result } = renderHook(() => useDraftCapital(2026));
    expect(result.current.ready).toBe(false);
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.picks).toEqual({ "13269": 1, "12508": 25 });
    expect(db.calls).toContainEqual(["gte", "rookie_year", 2024]);
    const calls = db.calls.length;
    await loadDraftCapital(2026);
    expect(db.calls.length).toBe(calls);
  });

  it("comes back ready and empty when the read fails, so the engine is still built", async () => {
    db.error = { message: "nope" };
    const { result } = renderHook(() => useDraftCapital(2026));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.picks).toEqual({});
  });

  it("waits for a season", () => {
    const { result } = renderHook(() => useDraftCapital(null));
    expect(result.current.ready).toBe(false);
  });
});
