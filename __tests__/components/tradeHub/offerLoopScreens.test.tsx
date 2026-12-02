// @vitest-environment jsdom
// Finder rework stage 28a, the screens of the offer loop: Attempted Trades hands a counter to the Calculator (the
// hand-built counter form is gone), the Finder's strip of offers waiting on the user, the "He asked?" tap, and the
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

import TradeAttempts from "@/components/tradeHub/TradeAttempts";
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

describe("Attempted Trades", () => {
  const renderRows = (rows: TradeAttempt[], handlers: { update?: ReturnType<typeof vi.fn>; open?: ReturnType<typeof vi.fn> } = {}) => render(
    <TradeAttempts
      tradeAttempts={rows} loadingTradeAttempts={false} tradeAttemptsError={null} tradeAttemptsLeagueId="L1"
      onUpdateAttemptStatus={(handlers.update ?? vi.fn(async () => {})) as never} onDeleteAttempt={vi.fn(async () => {})} onLoadTradeAttempts={vi.fn(async () => {})}
      onOpenInCalculator={handlers.open as never}
    />
  );

  it("marks an offer countered and opens his counter in the Calculator, with no form to build it by hand", async () => {
    const update = vi.fn(async () => {}), open = vi.fn();
    renderRows([attempt()], { update, open });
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
      initiated_by: "THEM", source: "CALCULATOR",
      prediction: { r: 1, v: "2026-12-01", kind: "counter", gain: 120, bar: 300, edge: -0.02, line: 0.05, theirs: 900, chance: 0.2, trips: ["gain"] },
    })], { open });
    expect(screen.getByText("App said Counter")).toBeTruthy();
    expect(screen.queryByText(/Model said/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Check it in the Calculator" }));
    expect(open.mock.calls[0][1]).toBe("check");
    // His offer countered by the user opens the same way: the Calculator builds the counter from it.
    fireEvent.click(screen.getByRole("button", { name: "Countered →" }));
    await waitFor(() => expect(open).toHaveBeenCalledTimes(2));
    expect(open.mock.calls[1][1]).toBe("check");
  });

  it("keeps the chance of a yes on an offer the user sent, and leaves the Calculator buttons out of a read-only view", () => {
    renderRows([attempt({ prediction: { v: "2026-12-01", p: 0.081, lo: 0.05, hi: 0.12, x: {} as never, deals: 0, qbs: 2 } })]);
    expect(screen.getByText("Model said 8.1%")).toBeTruthy();
    expect(screen.queryByText("Calculator")).toBeNull();
    expect(screen.getByRole("button", { name: "Countered" })).toBeTruthy();
  });
});

describe("offers waiting on the user (the Finder's strip)", () => {
  it("lists each one with the taps that answer it, before the league has been read", async () => {
    const answer = vi.fn(async () => {}), open = vi.fn(), logNew = vi.fn();
    const offers = [attempt({ id: "t1", initiated_by: "THEM" })];
    render(<WaitingOffers offers={offers} base={null} myRosterId={1} now={Date.parse("2026-11-30T12:00:00Z")} onAnswer={answer} onOpen={open} onLogNew={logNew} />);
    expect(screen.getByText("Offers you got: 1 waiting on you")).toBeTruthy();
    expect(screen.getByText(/Wes Wideout \+ 2027 Rd 2/)).toBeTruthy();
    expect(screen.getByText(/received 2 days ago/)).toBeTruthy();
    expect(screen.getByText(/Reading the league for the verdict/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "I declined" }));
    expect(answer).toHaveBeenCalledWith("t1", "DECLINED");
    fireEvent.click(screen.getByRole("button", { name: "I countered →" }));
    await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(answer).toHaveBeenCalledWith("t1", "COUNTERED");
    fireEvent.click(screen.getByRole("button", { name: "Log an offer you got" }));
    expect(logNew).toHaveBeenCalledTimes(1);
  });

  it("says so when none is logged", () => {
    render(<WaitingOffers offers={[]} base={null} myRosterId={1} now={Date.now()} onAnswer={vi.fn()} onOpen={vi.fn()} onLogNew={vi.fn()} />);
    expect(screen.getByText("Offers you got")).toBeTruthy();
    expect(screen.getByText(/None logged/)).toBeTruthy();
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
