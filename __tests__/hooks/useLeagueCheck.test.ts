// @vitest-environment jsdom
// The reads behind Management → League check (site revamp R12): a check is asked for with the account's token,
// kept for the visit, read again only on request, and a refusal is said in words.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";

const sleeper = vi.hoisted(() => ({
  getUserByUsername: vi.fn(),
  getUserLeagues: vi.fn(),
  getLeagueRosters: vi.fn(),
}));
const auth = vi.hoisted(() => ({ session: { access_token: "tok" } as { access_token: string } | null }));
vi.mock("@/lib/supabaseclient", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: auth.session } }) } } }));
vi.mock("@/lib/sleeperApi", () => ({ sleeperApi: sleeper }));

import { clearLeagueChecks, clearPreviousOwners, useLeagueCheckFacts, useMemberLeagues, usePreviousOwners } from "@/hooks/useLeagueCheck";

const ID = "1100000000000000000";
const facts = (name = "Checked") => ({ league: { league_id: ID, name }, readAt: Date.now(), missing: [] });
const fetchMock = vi.fn();

beforeEach(() => {
  clearLeagueChecks();
  clearPreviousOwners();
  sessionStorage.clear();
  auth.session = { access_token: "tok" };
  fetchMock.mockReset();
  Object.values(sleeper).forEach((fn) => fn.mockReset());
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const answer = (status: number, body: unknown = {}) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

describe("useLeagueCheckFacts", () => {
  it("asks for nothing with no league", () => {
    const { result } = renderHook(() => useLeagueCheckFacts(null));
    expect(result.current.state).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reads a league with the account's token and keeps it for the visit", async () => {
    fetchMock.mockResolvedValue(answer(200, facts()));
    const first = renderHook(() => useLeagueCheckFacts(ID));
    expect(first.result.current.state).toEqual({ status: "loading" });
    await waitFor(() => expect(first.result.current.state?.status).toBe("ready"));
    expect(fetchMock).toHaveBeenCalledWith(`/api/league-check/${ID}`, { headers: { Authorization: "Bearer tok" } });
    // Opened again (Back, another tab): no second read.
    const again = renderHook(() => useLeagueCheckFacts(ID));
    await waitFor(() => expect(again.result.current.state?.status).toBe("ready"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // After a reload the memory is gone but the visit's storage isn't.
    clearLeagueChecks();
    const reloaded = renderHook(() => useLeagueCheckFacts(ID));
    await waitFor(() => expect(reloaded.result.current.state?.status).toBe("ready"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reads it again from Sleeper when asked", async () => {
    fetchMock.mockResolvedValueOnce(answer(200, facts("Before"))).mockResolvedValueOnce(answer(200, facts("After")));
    const { result } = renderHook(() => useLeagueCheckFacts(ID));
    await waitFor(() => expect(result.current.state?.status).toBe("ready"));
    act(() => result.current.recheck());
    expect(result.current.state).toEqual({ status: "loading" });
    await waitFor(() => expect(result.current.state).toMatchObject({ status: "ready", facts: { league: { name: "After" } } }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("says in words why a check was refused, and doesn't keep the refusal", async () => {
    const whyFor = async (status: number) => {
      clearLeagueChecks();
      fetchMock.mockResolvedValueOnce(answer(status));
      const { result, unmount } = renderHook(() => useLeagueCheckFacts(ID));
      await waitFor(() => expect(result.current.state?.status).toBe("failed"));
      const why = (result.current.state as { why: string }).why;
      unmount();
      return why;
    };
    expect(await whyFor(404)).toBe("Sleeper has no league with that id.");
    expect(await whyFor(429)).toMatch(/a lot of checks/);
    expect(await whyFor(502)).toMatch(/Sleeper didn't answer/);
    // The next try reads again.
    fetchMock.mockResolvedValueOnce(answer(200, facts()));
    const { result } = renderHook(() => useLeagueCheckFacts(ID));
    await waitFor(() => expect(result.current.state?.status).toBe("ready"));
  });

  it("doesn't call the app signed out", async () => {
    auth.session = null;
    const { result } = renderHook(() => useLeagueCheckFacts(ID));
    await waitFor(() => expect(result.current.state).toEqual({ status: "failed", why: "Sign in again to check a league." }));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("useMemberLeagues", () => {
  const dynasty = (id: string) => ({ league_id: id, name: id, previous_league_id: null, settings: { taxi_slots: 3, best_ball: 0 }, roster_positions: [] });
  it("lists a member's dynasty leagues and counts the rest", async () => {
    sleeper.getUserByUsername.mockResolvedValue({ user_id: "u9", display_name: "Ann" });
    sleeper.getUserLeagues.mockImplementation(async (_id: string, season: string) => (
      season === String(new Date().getFullYear()) ? [dynasty("d1"), { league_id: "r1", name: "redraft", settings: { taxi_slots: 0 }, roster_positions: ["QB"] }] : []
    ));
    const { result } = renderHook(() => useMemberLeagues("ann_plays"));
    await waitFor(() => expect(result.current?.status).toBe("ready"));
    expect(result.current).toMatchObject({ name: "Ann", others: 1 });
    expect((result.current as { leagues: Array<{ league_id: string }> }).leagues.map((l) => l.league_id)).toEqual(["d1"]);
    expect(sleeper.getUserLeagues).toHaveBeenCalledWith("u9", String(new Date().getFullYear()));
  });
  it("says when Sleeper has no such member", async () => {
    sleeper.getUserByUsername.mockResolvedValue(null);
    const { result } = renderHook(() => useMemberLeagues("nobody"));
    await waitFor(() => expect(result.current).toEqual({ status: "failed", why: 'Sleeper has no member called "nobody".' }));
    expect(sleeper.getUserLeagues).not.toHaveBeenCalled();
  });
});

describe("usePreviousOwners", () => {
  it("reads last season's owners once a league, and answers null where there is no season before", async () => {
    sleeper.getLeagueRosters.mockResolvedValue([{ roster_id: 1, owner_id: "a" }, { roster_id: 2, owner_id: null }]);
    const leagues = [{ league_id: "L1", previous_league_id: "900" }, { league_id: "L2", previous_league_id: null }];
    const { result, rerender } = renderHook(() => usePreviousOwners(leagues));
    await waitFor(() => expect(Object.keys(result.current)).toHaveLength(2));
    expect(result.current).toEqual({ L1: { 1: "a", 2: null }, L2: null });
    rerender();
    renderHook(() => usePreviousOwners(leagues));
    await waitFor(() => expect(sleeper.getLeagueRosters).toHaveBeenCalledTimes(1));
    expect(sleeper.getLeagueRosters).toHaveBeenCalledWith("900");
  });
  it("leaves a league unknown (null) when the read fails, and tries again next time", async () => {
    sleeper.getLeagueRosters.mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce([{ roster_id: 1, owner_id: "a" }]);
    const leagues = [{ league_id: "L1", previous_league_id: "900" }];
    const first = renderHook(() => usePreviousOwners(leagues));
    await waitFor(() => expect(first.result.current).toEqual({ L1: null }));
    const second = renderHook(() => usePreviousOwners(leagues));
    await waitFor(() => expect(second.result.current).toEqual({ L1: { 1: "a" } }));
  });
});
