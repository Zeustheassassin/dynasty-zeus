// @vitest-environment jsdom
// usePlayerShares: the user's shared player pages (/player/{token}, migration 135). Loads them once, makes a link on
// request, and saves a shared page again whenever the app reads it differently from what was saved.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, act, cleanup } from "@testing-library/react";
import { parseSharedPlayerReport, type SharedPlayerReport } from "@/lib/scouting/sharedPlayer";

type Answer = { data: unknown; error: { code?: string; message?: string } | null };
const h = vi.hoisted(() => ({ select: vi.fn(), rpc: vi.fn() }));

vi.mock("@/lib/supabaseclient", () => ({
  supabase: {
    from: (table: string) => ({ select: (cols: string) => h.select(table, cols) as Promise<Answer> }),
    rpc: (fn: string, args: unknown) => h.rpc(fn, args) as Promise<Answer>,
  },
}));

import { usePlayerShares } from "@/components/scouting/shared/hooks/usePlayerShares";

const TOKEN = "0123456789abcdef0123456789abcdef";
const report = (routes: number): SharedPlayerReport =>
  parseSharedPlayerReport({ name: "Jeremiah Smith", routes, open: 1, routeRows: [], coverage: [] }) as SharedPlayerReport;
const saved = (routes: number) => ({ prospect_id: "p1", token: TOKEN, report: report(routes), updated_at: "2026-12-07T18:00:00Z" });

beforeEach(() => {
  vi.clearAllMocks();
  h.select.mockResolvedValue({ data: [], error: null });
  h.rpc.mockResolvedValue({ data: TOKEN, error: null });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("usePlayerShares", () => {
  it("loads the user's links, and reads a missing table as migration 135 not applied", async () => {
    h.select.mockResolvedValueOnce({ data: [saved(208), { prospect_id: "p2", token: TOKEN, report: "junk", updated_at: "" }], error: null });
    const { result } = renderHook(() => usePlayerShares(null));
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(h.select).toHaveBeenCalledWith("prospect_shares", "prospect_id,token,report,updated_at");
    // A row that isn't a report is left out.
    expect([...result.current.shares.keys()]).toEqual(["p1"]);
    expect(h.rpc).not.toHaveBeenCalled();
    cleanup();

    h.select.mockResolvedValueOnce({ data: null, error: { code: "42P01", message: "relation does not exist" } });
    const second = renderHook(() => usePlayerShares(null));
    await waitFor(() => expect(second.result.current.status).toBe("missing"));
  });

  it("makes a link from the page as the app reads it now", async () => {
    const reports = new Map([["p1", report(208)]]);
    const { result } = renderHook(() => usePlayerShares(reports));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    let token: string | null = null;
    await act(async () => { token = await result.current.create("p1"); });
    expect(token).toBe(TOKEN);
    expect(h.rpc).toHaveBeenCalledWith("save_prospect_share", { p_prospect_id: "p1", p_report: reports.get("p1") });
    expect(result.current.shares.get("p1")?.token).toBe(TOKEN);
    // No page for him: no link, no write.
    await act(async () => { token = await result.current.create("nobody"); });
    expect(token).toBeNull();
    expect(h.rpc).toHaveBeenCalledTimes(1);
  });

  it("saves a shared page again when it reads differently, and only then", async () => {
    h.select.mockResolvedValueOnce({ data: [saved(208)], error: null });
    const { result, rerender } = renderHook(({ reports }) => usePlayerShares(reports), {
      initialProps: { reports: new Map([["p1", report(208)]]) as ReadonlyMap<string, SharedPlayerReport> | null },
    });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(h.rpc).not.toHaveBeenCalled();
    // Not loaded whole: nothing is rewritten.
    rerender({ reports: null });
    expect(h.rpc).not.toHaveBeenCalled();
    // More routes charted.
    rerender({ reports: new Map([["p1", report(240)]]) });
    await waitFor(() => expect(h.rpc).toHaveBeenCalledTimes(1));
    expect(h.rpc).toHaveBeenCalledWith("save_prospect_share", { p_prospect_id: "p1", p_report: report(240) });
    await waitFor(() => expect(result.current.shares.get("p1")?.report).toMatchObject({ routes: 240 }));
    // The same page again, and a player with nothing to show any more: no write.
    rerender({ reports: new Map([["p1", report(240)]]) });
    rerender({ reports: new Map() });
    expect(h.rpc).toHaveBeenCalledTimes(1);
  });

  it("leaves a shared QB's page alone until his position's plays have loaded, then saves what changed", async () => {
    const qb = (throws: number) => parseSharedPlayerReport({ name: "Arch Manning", pos: "QB", throws, onTarget: 1, routeRows: [], situations: [] }) as SharedPlayerReport;
    h.select.mockResolvedValueOnce({ data: [saved(208), { prospect_id: "q1", token: TOKEN, report: qb(150), updated_at: "2026-12-07T18:00:00Z" }], error: null });
    const wrOnly = { WR: true, QB: false, RB: false, TE: false };
    const all = { WR: true, QB: true, RB: true, TE: true };
    const { result, rerender } = renderHook(({ reports, ready }) => usePlayerShares(reports, ready), {
      initialProps: { reports: new Map([["p1", report(208)]]) as ReadonlyMap<string, SharedPlayerReport>, ready: wrOnly },
    });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    // The QBs' plays haven't loaded: he has no report, and his saved page is not touched.
    expect(result.current.ready).toEqual(wrOnly);
    expect(result.current.shares.get("q1")?.report).toMatchObject({ pos: "QB", throws: 150 });
    expect(h.rpc).not.toHaveBeenCalled();
    // They load, with more throws charted since.
    rerender({ reports: new Map([["p1", report(208)], ["q1", qb(178)]]), ready: all });
    await waitFor(() => expect(h.rpc).toHaveBeenCalledTimes(1));
    expect(h.rpc).toHaveBeenCalledWith("save_prospect_share", { p_prospect_id: "q1", p_report: qb(178) });
    expect(result.current.ready).toEqual(all);
  });

  it("doesn't retry a refused save until the page changes again", async () => {
    h.select.mockResolvedValueOnce({ data: [saved(208)], error: null });
    h.rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "not your prospect" } });
    const { result, rerender } = renderHook(({ reports }) => usePlayerShares(reports), {
      initialProps: { reports: new Map([["p1", report(240)]]) as ReadonlyMap<string, SharedPlayerReport> | null },
    });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await waitFor(() => expect(h.rpc).toHaveBeenCalledTimes(1));
    rerender({ reports: new Map([["p1", report(240)]]) });
    rerender({ reports: new Map([["p1", report(240)]]) });
    expect(h.rpc).toHaveBeenCalledTimes(1);
    rerender({ reports: new Map([["p1", report(250)]]) });
    await waitFor(() => expect(h.rpc).toHaveBeenCalledTimes(2));
  });
});
