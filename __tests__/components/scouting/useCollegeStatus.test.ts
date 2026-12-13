// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { useCallback, useState } from "react";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { Prospect } from "@/lib/types";
import { statusChecks, toPortalRows, type PortalResponse, type StatusWrite } from "@/lib/scouting/collegeStatus";

// The hub's Declared / Returning / Transferred state (migration 140): one read of the portal list per hub load,
// the sure transfers saved by themselves in one call, the user's calls through the same call, a cleared portal
// status not coming straight back, and a missing migration stopping the saves.

const db = vi.hoisted(() => ({ rpc: vi.fn(), update: vi.fn(), eq: vi.fn() }));
vi.mock("@/lib/supabaseclient", () => ({
  supabase: { rpc: db.rpc, from: () => ({ update: (patch: unknown) => { db.update(patch); return { eq: db.eq }; } }) },
}));
vi.mock("@/components/scouting/pff/pffClient", () => ({ pffAuthHeader: async () => ({ Authorization: "Bearer t" }) }));

import { useCollegeStatus, type ProspectFieldPatch } from "@/components/scouting/status/useCollegeStatus";

const prospect = (id: string, name: string, over: Partial<Prospect> = {}): Prospect =>
  ({ id, name, position: "QB", school: "Baylor", draft_class_year: 2027, eligible_thru_year: 2028, overall_rank: null, draft_round: null, college_status: null, ...over }) as Prospect;

const entry = (firstName: string, lastName: string, position: string, origin: string, destination: string | null = null) =>
  ({ season: 2027, firstName, lastName, position, origin, destination, transferDate: "2026-12-08T17:00:00.000Z", eligibility: "Immediate" });
const ROWS = toPortalRows([entry("DJ", "Lagway", "QB", "Baylor"), entry("Rod", "Robinson", "RB", "UAB")], 2027);
const LIST: PortalResponse = { season: 2027, rows: ROWS, fetchedAt: "2026-12-12T15:00:00Z", fetched: false, remaining: null };
const PROSPECTS = [prospect("a", "DJ Lagway"), prospect("b", "Roderick Robinson", { position: "RB", school: "UAB" }), prospect("c", "Nobody Moving", { position: "WR", school: "Texas" })];

/** The hub's part: its prospects, with the hook's saves put back into them. */
function useHub(initial: Prospect[], ready: boolean) {
  const [prospects, setProspects] = useState(initial);
  const onSaved = useCallback((writes: readonly StatusWrite[]) => {
    const by = new Map(writes.map((w) => [w.id, w.college_status]));
    setProspects((ps) => ps.map((p) => (by.has(p.id) ? { ...p, college_status: by.get(p.id) ?? null } : p)));
  }, []);
  const onPatched = useCallback((patches: ReadonlyMap<string, ProspectFieldPatch>) => {
    setProspects((ps) => ps.map((p) => (patches.has(p.id) ? { ...p, ...patches.get(p.id) } : p)));
  }, []);
  return { s: useCollegeStatus(prospects, ready, onSaved, onPatched), prospects };
}

const fetchMock = vi.fn();
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 12, 12));
  db.rpc.mockReset().mockResolvedValue({ data: 1, error: null });
  db.update.mockReset();
  db.eq.mockReset().mockResolvedValue({ error: null });
  fetchMock.mockReset().mockImplementation(async () => new Response(JSON.stringify(LIST)));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const lagway = { status: "transferred", cycle: 2027, on: "2026-12-08", to: null, from: "Baylor", by: "portal", key: ROWS[0].key };

describe("useCollegeStatus", () => {
  it("waits for the hub, reads the cycle's list once, and saves the sure transfer in one call", async () => {
    const { result, rerender } = renderHook(({ ready }) => useHub(PROSPECTS, ready), { initialProps: { ready: false } });
    expect(result.current.s.cycle).toBe(2027);
    expect(fetchMock).not.toHaveBeenCalled();
    rerender({ ready: true });
    await waitFor(() => expect(db.rpc).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/scouting/portal");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ season: 2027 });
    expect(db.rpc).toHaveBeenCalledWith("save_prospect_college_status", { p_status: { a: { status: lagway } } });
    await waitFor(() => expect(result.current.prospects[0].college_status).toEqual({ status: lagway }));
    // The short first name is the user's to settle; nothing more is saved.
    expect(result.current.s.plan!.counts).toEqual({ filled: 1, pick: 1, differs: 0 });
    rerender({ ready: true });
    expect(db.rpc).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("a status by hand, This is him, and clearing a portal status so it doesn't come back", async () => {
    const { result } = renderHook(() => useHub(PROSPECTS, true));
    await waitFor(() => expect(result.current.prospects[0].college_status).toEqual({ status: lagway }));

    await act(async () => { expect(await result.current.s.setStatus("c", "declared", "2027-01-10")).toBe(true); });
    expect(db.rpc).toHaveBeenLastCalledWith("save_prospect_college_status", { p_status: { c: { status: { status: "declared", cycle: 2027, on: "2027-01-10", by: "user" } } } });

    await act(async () => { await result.current.s.pick("b", ROWS[1]); });
    await waitFor(() => expect(result.current.s.plan!.counts).toEqual({ filled: 2, pick: 0, differs: 0 }));

    const calls = db.rpc.mock.calls.length;
    await act(async () => { await result.current.s.clear("a"); });
    expect(db.rpc).toHaveBeenLastCalledWith("save_prospect_college_status", { p_status: { a: { not: [ROWS[0].key] } } });
    await waitFor(() => expect(result.current.s.plan!.counts.filled).toBe(1));
    expect(db.rpc).toHaveBeenCalledTimes(calls + 1);

    // A status set by hand clears to nothing.
    await act(async () => { await result.current.s.clear("c"); });
    expect(db.rpc).toHaveBeenLastCalledWith("save_prospect_college_status", { p_status: { c: null } });
    expect(await result.current.s.setStatus("nobody", "declared", null)).toBe(false);
  });

  it("a pasted list marks many in one call", async () => {
    const { result } = renderHook(() => useHub(PROSPECTS, true));
    await waitFor(() => expect(db.rpc).toHaveBeenCalledTimes(1));
    await act(async () => { await result.current.s.setMany(["b", "c", "gone"], "returning", null); });
    const by = { status: "returning", cycle: 2027, on: null, by: "user" };
    expect(db.rpc).toHaveBeenLastCalledWith("save_prospect_college_status", { p_status: { b: { status: by }, c: { status: by } } });
  });

  it("a class move writes his class (and Eligible Thru when it has to) and reaches the hub", async () => {
    const stuck = prospect("d", "Back Again", { position: "WR", school: "Texas", eligible_thru_year: 2027, college_status: { status: { status: "returning", cycle: 2027, on: null, by: "user" } } });
    const { result } = renderHook(() => useHub([stuck], true));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const moves = statusChecks(result.current.s.all, 2027).classMoves;
    expect(moves).toHaveLength(1);
    await act(async () => { expect(await result.current.s.moveClass(moves)).toBe(0); });
    expect(db.update).toHaveBeenCalledWith(expect.objectContaining({ draft_class_year: 2028, eligible_thru_year: 2028 }));
    expect(db.eq).toHaveBeenCalledWith("id", "d");
    await waitFor(() => expect(result.current.prospects[0]).toMatchObject({ draft_class_year: 2028, eligible_thru_year: 2028 }));
    expect(result.current.s.checks.classMoves).toEqual([]);

    db.eq.mockResolvedValueOnce({ error: { message: "nope", code: "500" } });
    await act(async () => { expect(await result.current.s.moveClass(moves)).toBe(1); });
  });

  it("a missing migration stops the saves and says so; Re-check asks for a fresh read", async () => {
    db.rpc.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
    const { result } = renderHook(() => useHub(PROSPECTS, true));
    await waitFor(() => expect(result.current.s.saveState).toBe("missing"));
    expect(result.current.s.saveError).toMatch(/migration 140/);
    expect(result.current.prospects[0].college_status).toBeNull();
    expect(db.rpc).toHaveBeenCalledTimes(1);

    db.rpc.mockResolvedValue({ data: 1, error: null });
    act(() => result.current.s.recheck());
    await waitFor(() => expect(result.current.prospects[0].college_status).toEqual({ status: lagway }));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ season: 2027, fresh: true });
    expect(result.current.s.saveState).toBe("ok");
  });

  it("the route saying the table is missing reads as the migration, not as an error", async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ error: "Apply migration 140", code: "MIGRATION_MISSING" }), { status: 500 }));
    const { result } = renderHook(() => useHub(PROSPECTS, true));
    await waitFor(() => expect(result.current.s.saveState).toBe("missing"));
    expect(result.current.s.listError).toBeNull();
    expect(result.current.s.plan).toBeNull();
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("a failed read keeps the statuses on file and says so", async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ error: "CFD 503" }), { status: 500 }));
    const { result } = renderHook(() => useHub(PROSPECTS, true));
    await waitFor(() => expect(result.current.s.listError).toMatch(/Couldn't read the transfer portal list/));
    expect(result.current.s.saveState).toBe("ok");
    expect(db.rpc).not.toHaveBeenCalled();
  });
});
