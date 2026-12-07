// @vitest-environment jsdom
// The player map's load on a second mount in the same session (usePlayersMapLoad's "already loaded" path). Found in
// the league values alignment V2 browser check (2026-12-07): that path set the players and the NFL week again but
// not the pick values, which are React state and start empty on every mount. In dev, strict mode runs the load
// twice and drops the first run's answer, so after any reload every pick was worth 0 and a rebuilding team's
// market rank read 9th of 12 in place of 4th.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

const fc = vi.hoisted(() => ({ calls: 0 }));

vi.mock("@/lib/helpers", () => ({
  fetchFantasyCalcValues: vi.fn(async () => {
    fc.calls++;
    return { playerValues: { p1: 5000 }, pickValues: { "2027-1": 2918 }, trendData: [{ sleeperId: "p1" }] };
  }),
  withFcValues: (players: Record<string, { value?: number }>, values: Record<string, number>) =>
    Object.fromEntries(Object.entries(players).map(([id, p]) => [id, { ...p, value: values[id] ?? p.value }])),
}));
vi.mock("@/app/hooks/useVisibilityPolling", () => ({ useVisibilityPolling: () => {} }));

import { usePlayersMapLoad } from "@/app/hooks/usePlayersMapLoad";

const PLAYER = { player_id: "p1", full_name: "Pat One", position: "WR", fantasy_positions: ["WR"], years_exp: 2, search_rank: 10, injury_status: null, injury_body_part: null };

beforeEach(() => {
  fc.calls = 0;
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (url: string) => ({
    ok: true,
    json: async () => (String(url).startsWith("/api/players") ? { players: { p1: PLAYER }, nflState: { week: 13 } } : { week: 13 }),
  })));
});

const mount = () => {
  const setters = { setPlayers: vi.fn(), setNflState: vi.fn(), setPickFcValues: vi.fn(), setFcTrendData: vi.fn() };
  const view = renderHook(() => usePlayersMapLoad(setters));
  return { ...setters, unmount: view.unmount };
};

describe("usePlayersMapLoad", () => {
  it("loads the pick values again on a second mount, when the players come from this session's copy", async () => {
    const first = mount();
    await waitFor(() => expect(first.setPickFcValues).toHaveBeenCalledWith({ "2027-1": 2918 }));
    first.unmount();
    const playerReads = () => (fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.filter(([u]) => String(u).startsWith("/api/players")).length;
    const readsBefore = playerReads();

    const second = mount();
    // The players are this session's copy: /api/players is not asked again.
    await waitFor(() => expect(second.setPlayers).toHaveBeenCalled());
    await waitFor(() => expect(second.setPickFcValues).toHaveBeenCalledWith({ "2027-1": 2918 }));
    expect(second.setFcTrendData).toHaveBeenCalledWith([{ sleeperId: "p1" }]);
    expect(playerReads()).toBe(readsBefore);
  });

  it("a mount torn down before the values answer sets nothing", async () => {
    const gone = mount();
    gone.unmount();
    await new Promise((r) => setTimeout(r, 20));
    expect(gone.setPickFcValues).not.toHaveBeenCalled();
  });
});
