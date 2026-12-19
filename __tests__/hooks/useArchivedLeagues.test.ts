// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useArchivedLeagues, type UseArchivedLeaguesInput } from "@/hooks/useArchivedLeagues";
import type { SleeperLeague } from "@/lib/types";

// The user, 12/19: "Is there anyway that this app can pick up that tag and see the ones that i Archived already for
// this year so they are no longer on the feed?" The hook reads each league's member list for the account's own mark
// and hands back the league list without the archived ones; the list is saved to the account.

const api = vi.hoisted(() => ({ users: vi.fn() }));
vi.mock("@/lib/sleeperApi", () => ({ sleeperApi: { getLeagueUsers: api.users } }));

const ME = "me";
const league = (id: string, previous: string | null = null): SleeperLeague => ({
  league_id: id, name: `League ${id}`, season: "2026", season_type: "regular", status: "in_season",
  sport: "nfl", total_rosters: 12, roster_positions: [],
  settings: { taxi_slots: 2, playoff_week_start: 15, playoff_teams: 6, num_teams: 12 },
  scoring_settings: {}, avatar: null, draft_id: null, previous_league_id: previous,
});
const listed = [league("10"), league("20"), league("30")];
/** Sleeper's member lists: the leagues named are archived by ME; `failed` ones answer nothing. */
const sleeperSays = (archived: string[], failed: string[] = []) => {
  api.users.mockImplementation(async (id: string) => (failed.includes(id)
    ? []
    : [{ user_id: "other", metadata: { archived: "on" } }, { user_id: ME, metadata: { archived: archived.includes(id) ? "on" : "off" } }]));
};
const input = (over: Partial<UseArchivedLeaguesInput> = {}): UseArchivedLeaguesInput => ({
  userId: ME, listed, held: [], canSave: true, save: vi.fn(), ...over,
});
const ids = (leagues: SleeperLeague[]) => leagues.map((l) => l.league_id);

beforeEach(() => { api.users.mockReset(); });

describe("useArchivedLeagues", () => {
  it("drops the leagues archived in Sleeper from the list and saves them to the account", async () => {
    sleeperSays(["20"]);
    const props = input();
    const { result } = renderHook(() => useArchivedLeagues(props));
    // Before the marks are in: everything listed (nothing was held).
    expect(ids(result.current.leagues)).toEqual(["10", "20", "30"]);
    expect(result.current.checking).toBe(true);

    await waitFor(() => expect(result.current.checking).toBe(false));
    expect(ids(result.current.leagues)).toEqual(["10", "30"]);
    expect(ids(result.current.archived)).toEqual(["20"]);
    expect([...result.current.archivedIds]).toEqual(["20"]);
    expect(result.current.checkedAt).not.toBeNull();
    expect(props.save).toHaveBeenCalledTimes(1);
    expect(props.save).toHaveBeenCalledWith(["20"]);
    // One member-list read a league, through the shared cache (no bypass).
    expect(api.users.mock.calls).toEqual([["10", false], ["20", false], ["30", false]]);
  });

  it("holds the saved list until the marks are read, then follows Sleeper: a league brought back comes back", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    api.users.mockImplementation(async () => { await gate; return [{ user_id: ME, metadata: { archived: "off" } }]; });
    const props = input({ held: ["30"] });
    const { result } = renderHook(() => useArchivedLeagues(props));
    expect(ids(result.current.leagues)).toEqual(["10", "20"]);
    expect(props.save).not.toHaveBeenCalled();

    await act(async () => { release(); });
    await waitFor(() => expect(result.current.checking).toBe(false));
    expect(ids(result.current.leagues)).toEqual(["10", "20", "30"]);
    expect(props.save).toHaveBeenCalledWith([]);
  });

  it("keeps what was held for a league whose member list couldn't be read", async () => {
    sleeperSays(["10"], ["30"]);
    const props = input({ held: ["30"] });
    const { result } = renderHook(() => useArchivedLeagues(props));
    await waitFor(() => expect(result.current.checking).toBe(false));
    expect(ids(result.current.archived)).toEqual(["10", "30"]);
    expect(result.current.unread).toBe(1);
    expect(props.save).toHaveBeenCalledWith(["10", "30"]);
  });

  it("saves nothing when the list is the one held, or before the account's settings are read", async () => {
    sleeperSays(["20"]);
    const same = input({ held: ["20"] });
    const first = renderHook(() => useArchivedLeagues(same));
    await waitFor(() => expect(first.result.current.checking).toBe(false));
    expect(same.save).not.toHaveBeenCalled();

    const save = vi.fn();
    const later = renderHook((p: UseArchivedLeaguesInput) => useArchivedLeagues(p), { initialProps: input({ canSave: false, save }) });
    await waitFor(() => expect(later.result.current.checking).toBe(false));
    // Applied on this device straight away, saved once the settings row is in.
    expect(ids(later.result.current.leagues)).toEqual(["10", "30"]);
    expect(save).not.toHaveBeenCalled();
    later.rerender(input({ canSave: true, save }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(["20"]));
  });

  it("Check Sleeper now reads every league again, past the caches", async () => {
    sleeperSays([]);
    const props = input();
    const { result } = renderHook(() => useArchivedLeagues(props));
    await waitFor(() => expect(result.current.checking).toBe(false));
    expect(ids(result.current.leagues)).toEqual(["10", "20", "30"]);

    sleeperSays(["10"]);
    api.users.mockClear();
    act(() => { result.current.recheck(); });
    await waitFor(() => expect(ids(result.current.leagues)).toEqual(["20", "30"]));
    expect(api.users.mock.calls).toEqual([["10", true], ["20", true], ["30", true]]);
  });

  it("reads nothing while no Sleeper member is connected", () => {
    const props = input({ userId: null });
    const { result } = renderHook(() => useArchivedLeagues(props));
    expect(result.current.checking).toBe(false);
    expect(ids(result.current.leagues)).toEqual(["10", "20", "30"]);
    expect(api.users).not.toHaveBeenCalled();
  });
});
