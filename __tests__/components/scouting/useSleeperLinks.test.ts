// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { Prospect } from "@/lib/types";
import type { SleeperRookie } from "@/lib/helpers/sleeperRookies";

// The Sleeper link's hub state (migration 110): one read of Sleeper's rookies per hub load, the
// sure links saved by themselves in one call, the user's calls through the same call, Re-check
// past the CDN copy, and a missing migration stopping the saves.

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabaseclient", () => ({ supabase: { rpc } }));

import { useSleeperLinks } from "@/components/scouting/sleeper/useSleeperLinks";

const rookie = (id: string, name: string, over: Partial<SleeperRookie> = {}): SleeperRookie => ({
  player_id: id, name, position: "WR", fantasy_positions: ["WR"], college: "Ohio State", birth_date: null,
  team: null, active: true, rookie_year: 2027, ...over,
});
const prospect = (id: string, name: string, over: Partial<Prospect> = {}): Prospect =>
  ({ id, name, position: "WR", school: "Ohio State", birthday: null, draft_class_year: 2027, overall_rank: null, ...over }) as Prospect;

const LIST = { since: 2026, fetchedAt: "2027-04-26T15:00:00Z", rookies: [rookie("10", "Jeremiah Smith"), rookie("11", "Sam Twin"), rookie("12", "Sam Twin")] };
const fetchMock = vi.fn();
beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: 1, error: null });
  fetchMock.mockReset().mockImplementation(async () => new Response(JSON.stringify(LIST)));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const PROSPECTS = [prospect("a", "Jeremiah Smith"), prospect("b", "Sam Twin"), prospect("c", "Not Listed", { position: "QB" })];

describe("useSleeperLinks", () => {
  it("waits for the hub, reads the list once, and saves the sure links in one call", async () => {
    const { result, rerender } = renderHook(({ ready }) => useSleeperLinks(PROSPECTS, ready), { initialProps: { ready: false } });
    expect(fetchMock).not.toHaveBeenCalled();
    rerender({ ready: true });
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/players/rookies");
    expect(rpc).toHaveBeenCalledWith("save_prospect_sleeper_links", {
      p_links: { a: { sleeper_id: "10", sleeper_link: { by: "auto", at: LIST.fetchedAt, name: "Jeremiah Smith" } } },
    });
    const plan = result.current.plans.get(2027)!;
    expect(plan.counts).toMatchObject({ linked: 1, pick: 1, waiting: 1 });
    await waitFor(() => expect(result.current.taken.has("10")).toBe(true));
    // Saved: the plan has nothing left to write, so no second call.
    rerender({ ready: true });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("This is him and Not him save the user's call", async () => {
    const { result } = renderHook(() => useSleeperLinks(PROSPECTS, true));
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
    await act(async () => { await result.current.pick("b", LIST.rookies[2]); });
    expect(rpc).toHaveBeenLastCalledWith("save_prospect_sleeper_links", {
      p_links: { b: { sleeper_id: "12", sleeper_link: expect.objectContaining({ by: "user", name: "Sam Twin" }) } },
    });
    await waitFor(() => expect(result.current.plans.get(2027)!.counts.linked).toBe(2));
    await act(async () => { await result.current.notHim("b", "12"); });
    expect(rpc).toHaveBeenCalledWith("save_prospect_sleeper_links", { p_links: { b: { sleeper_id: null, sleeper_link: { not: ["12"] } } } });
    // With 12 ruled out, the other Sam Twin at his school is the one sure match left: it links itself.
    await waitFor(() => expect(rpc).toHaveBeenLastCalledWith("save_prospect_sleeper_links", {
      p_links: { b: { sleeper_id: "11", sleeper_link: { by: "auto", at: LIST.fetchedAt, name: "Sam Twin", not: ["12"] } } },
    }));
  });

  it("a missing migration stops the saves and says so", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
    const { result } = renderHook(() => useSleeperLinks(PROSPECTS, true));
    await waitFor(() => expect(result.current.saveState).toBe("missing"));
    expect(result.current.saveError).toContain("migration 110");
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("a failed save isn't retried in a loop; Re-check reads Sleeper fresh and tries again", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "500", message: "boom" } });
    const { result } = renderHook(() => useSleeperLinks(PROSPECTS, true));
    await waitFor(() => expect(result.current.saveState).toBe("failed"));
    expect(rpc).toHaveBeenCalledTimes(1);
    act(() => result.current.recheck());
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls[1][0]).toBe("/api/players/rookies?fresh=1");
    await waitFor(() => expect(result.current.saveState).toBe("ok"));
  });

  it("a failed read keeps what's stored and says so", async () => {
    fetchMock.mockImplementation(async () => new Response("no", { status: 400 }));
    const { result } = renderHook(() => useSleeperLinks(PROSPECTS, true));
    await waitFor(() => expect(result.current.listError).toMatch(/Couldn't read Sleeper/));
    expect(result.current.plans.size).toBe(0);
    expect(rpc).not.toHaveBeenCalled();
  });
});
