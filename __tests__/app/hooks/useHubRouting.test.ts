// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, act, cleanup } from "@testing-library/react";
import { useHubRouting } from "@/app/hooks/useHubRouting";

// Stage R1 of the site revamp: `/?page=&tab=&league=`, every move a history entry, a new visit
// always opens on Home, a reload within the visit (30 minutes) comes back where it was.

function setUrl(search: string) {
  window.history.replaceState(null, "", search ? `/?${search}` : "/");
}
const params = () => new URLSearchParams(window.location.search);

let now = Date.parse("2026-12-02T18:00:00Z");
/** Move the clock past the settle window that follows a load or Back / Forward. */
const later = (ms = 2000) => { now += ms; vi.setSystemTime(now); };
/** A visit already under way in this browser tab (a reload). */
const continuingVisit = () => sessionStorage.setItem("dz:visit", String(now - 60_000));

function popTo(search: string) {
  setUrl(search);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  localStorage.clear();
  sessionStorage.clear();
  setUrl("");
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("useHubRouting — opening", () => {
  it("opens on Home with nothing in the address", () => {
    const { result } = renderHook(() => useHubRouting());
    expect(result.current.mainTab).toBe("DASHBOARD");
    expect(params().get("page")).toBe("home");
  });

  it("opens a new visit on Home even when the address names another screen (old or new form)", () => {
    setUrl("page=trade&tab=finder");
    expect(renderHook(() => useHubRouting()).result.current.mainTab).toBe("DASHBOARD");
    sessionStorage.clear();
    setUrl("hub=TRADE_HUB&tab=FINDER");
    const { result } = renderHook(() => useHubRouting());
    expect(result.current.mainTab).toBe("DASHBOARD");
    expect(result.current.tradeHubSection).toBe("FIND");
    expect(params().get("page")).toBe("home");
  });

  it("comes back to the screen and tab in the address on a reload within the visit", () => {
    continuingVisit();
    setUrl("page=trade&tab=history");
    const { result } = renderHook(() => useHubRouting());
    expect(result.current.mainTab).toBe("TRADE_HUB");
    expect(result.current.tradeHubSection).toBe("HISTORY");
  });

  it("opens an old Trade or Draft tab where it lives since R9", () => {
    continuingVisit();
    setUrl("page=trade&tab=finder");
    expect(renderHook(() => useHubRouting()).result.current.tradeHubSection).toBe("FIND");
    setUrl("page=trade&tab=attempts");
    expect(renderHook(() => useHubRouting()).result.current.tradeHubSection).toBe("HISTORY");
    setUrl("hub=TRADE_HUB&tab=TRADE_LOG");
    expect(renderHook(() => useHubRouting()).result.current.tradeHubSection).toBe("HISTORY");
    setUrl("page=draft&tab=pick-values");
    const { result } = renderHook(() => useHubRouting());
    expect(result.current.mainTab).toBe("TRADE_HUB");
    expect(result.current.tradeHubSection).toBe("PICK_VALUES");
    // R14a: Historical Boards & Drafts joined Draft History in one History tab.
    setUrl("page=draft&tab=historical");
    const draft = renderHook(() => useHubRouting()).result.current;
    expect(draft.mainTab).toBe("DRAFT");
    expect(draft.draftHubSection).toBe("HISTORY");
  });

  it("opens a push alert's link where it points, even on a new visit (R14b)", () => {
    setUrl("page=draft&tab=all-drafts&via=alert");
    const { result } = renderHook(() => useHubRouting());
    expect(result.current.mainTab).toBe("DRAFT");
    expect(result.current.draftHubSection).toBe("ALL_DRAFTS");
    expect(window.location.search).toBe("?page=draft&tab=all-drafts");
  });

  it("reads an old ?hub= link within a visit and rewrites it to the new form", () => {
    continuingVisit();
    setUrl("hub=DATA_HUB&tab=MODEL_MARKET");
    const { result } = renderHook(() => useHubRouting());
    expect(result.current.mainTab).toBe("DATA_HUB");
    expect(result.current.dataHubTab).toBe("MODEL_MARKET");
    expect(window.location.search).toBe("?page=players&tab=model-market");
  });

  it("treats a visit idle for more than 30 minutes as new", () => {
    sessionStorage.setItem("dz:visit", String(now - 31 * 60_000));
    setUrl("page=trade&tab=finder");
    expect(renderHook(() => useHubRouting()).result.current.mainTab).toBe("DASHBOARD");
  });

  it("ignores an unknown screen or tab", () => {
    continuingVisit();
    setUrl("page=nowhere");
    expect(renderHook(() => useHubRouting()).result.current.mainTab).toBe("DASHBOARD");
    setUrl("page=trade&tab=market");
    const { result } = renderHook(() => useHubRouting());
    expect(result.current.mainTab).toBe("TRADE_HUB");
    expect(result.current.tradeHubSection).toBe("FIND");
  });

  it("remembers tabs for the visit only, and clears the old lasting memory", () => {
    localStorage.setItem("todoView", JSON.stringify("WAIVER_WATCH"));
    const first = renderHook(() => useHubRouting());
    expect(first.result.current.todoView).toBe("LINEUP");
    expect(localStorage.getItem("todoView")).toBeNull();
    later();
    act(() => { first.result.current.setTodoView("WAIVER_WATCH"); });
    first.unmount();
    // A reload within the visit, on another screen: To-Do's view is remembered.
    setUrl("page=home");
    expect(renderHook(() => useHubRouting()).result.current.todoView).toBe("WAIVER_WATCH");
    // A new visit: forgotten.
    sessionStorage.removeItem("dz:visit");
    expect(renderHook(() => useHubRouting()).result.current.todoView).toBe("LINEUP");
  });

  it("opens an old By league / By player To-Do link on the Lineup tab (12/03)", () => {
    continuingVisit();
    setUrl("page=todo&tab=by-player");
    const { result } = renderHook(() => useHubRouting());
    expect(result.current.mainTab).toBe("TODO");
    expect(result.current.todoView).toBe("LINEUP");
  });
});

describe("useHubRouting — Back and Forward", () => {
  it("adds a history entry for a screen change and for a tab change", () => {
    const { result } = renderHook(() => useHubRouting());
    later();
    const before = window.history.length;
    act(() => { result.current.setMainTab("TRADE_HUB"); });
    expect(params().get("page")).toBe("trade");
    act(() => { result.current.setTradeHubSection("HISTORY"); });
    expect(params().get("tab")).toBe("history");
    expect(window.history.length).toBe(before + 2);
  });

  it("puts the selected league in the address: filled in when it first arrives, a new entry when it changes", () => {
    const { result, rerender } = renderHook(({ leagueId }) => useHubRouting({ leagueId }), { initialProps: { leagueId: null as string | null } });
    later();
    const before = window.history.length;
    rerender({ leagueId: "111" });
    expect(params().get("league")).toBe("111");
    expect(window.history.length).toBe(before);
    rerender({ leagueId: "222" });
    expect(params().get("league")).toBe("222");
    expect(window.history.length).toBe(before + 1);
    expect(result.current.mainTab).toBe("DASHBOARD");
  });

  it("restores the screen, tab and league on Back / Forward", () => {
    const onLeagueFromHistory = vi.fn();
    const { result } = renderHook(() => useHubRouting({ leagueId: "222", onLeagueFromHistory }));
    later();
    act(() => { result.current.setMainTab("TRADE_HUB"); });
    act(() => { popTo("page=todo&tab=late-risk&league=111"); });
    expect(result.current.mainTab).toBe("TODO");
    expect(result.current.todoView).toBe("LATE_RISK");
    expect(onLeagueFromHistory).toHaveBeenCalledWith("111");
  });

  it("writes nothing while restoring from Back / Forward", () => {
    const { result } = renderHook(() => useHubRouting());
    later();
    act(() => { result.current.setMainTab("TRADE_HUB"); });
    const pushSpy = vi.spyOn(window.history, "pushState");
    const replaceSpy = vi.spyOn(window.history, "replaceState");
    act(() => {
      window.history.replaceState.call(window.history, null, "", "/?page=home");
      replaceSpy.mockClear();
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(result.current.mainTab).toBe("DASHBOARD");
    expect(pushSpy).not.toHaveBeenCalled();
    expect(replaceSpy).not.toHaveBeenCalled();
    pushSpy.mockRestore();
    replaceSpy.mockRestore();
  });

  it("rewrites, rather than adds to, the entry when a screen adjusts itself right after Back", () => {
    const { result } = renderHook(() => useHubRouting());
    later();
    act(() => { result.current.setMainTab("TRADE_HUB"); });
    later();
    act(() => { popTo("page=draft"); });
    const before = window.history.length;
    act(() => { result.current.setDraftHubSection("ALL_DRAFTS"); });
    expect(window.history.length).toBe(before);
    expect(params().get("tab")).toBe("all-drafts");
    later();
    act(() => { result.current.setDraftHubSection("BIG_BOARD"); });
    expect(window.history.length).toBe(before + 1);
  });

  it("ignores a Back / Forward entry with no screen it knows", () => {
    const { result } = renderHook(() => useHubRouting());
    later();
    act(() => { result.current.setMainTab("TRADE_HUB"); });
    act(() => { popTo(""); });
    expect(result.current.mainTab).toBe("TRADE_HUB");
  });
});

// Stage R5: the League screen is one page per league that opens downward; what is open rides in `open`, and the old
// one-league tabs and the Trade screen's Owners open the page with that part open.
describe("useHubRouting — the one-league page", () => {
  it("opens the League screen on the one-league page, with nothing in `open` (its defaults)", () => {
    const { result } = renderHook(() => useHubRouting());
    later();
    act(() => { result.current.setMainTab("LEAGUES"); });
    expect(result.current.leagueHubTab).toBe("LEAGUE");
    expect(result.current.leagueOpen).toBeNull();
    expect(params().get("tab")).toBe("league");
    expect(params().get("open")).toBeNull();
  });

  it("adds a history entry for each part opened, and Back closes it again", () => {
    const { result } = renderHook(() => useHubRouting());
    later();
    act(() => { result.current.setMainTab("LEAGUES"); });
    const before = window.history.length;
    act(() => { result.current.setLeagueOpen(["owners"]); });
    act(() => { result.current.setLeagueOpen(["owners", "owner-4"]); });
    expect(params().get("open")).toBe("owners.owner-4");
    expect(window.history.length).toBe(before + 2);
    act(() => { popTo("page=leagues&tab=league&open=owners"); });
    expect(result.current.leagueOpen).toEqual(["owners"]);
    act(() => { popTo("page=leagues&tab=league"); });
    expect(result.current.leagueOpen).toBeNull();
  });

  it("writes everything closed as open=none, apart from the defaults", () => {
    const { result } = renderHook(() => useHubRouting());
    later();
    act(() => { result.current.setMainTab("LEAGUES"); });
    act(() => { result.current.setLeagueOpen([]); });
    expect(params().get("open")).toBe("none");
  });

  it("opens an old one-league tab as the page with that part open", () => {
    const { result } = renderHook(() => useHubRouting());
    later();
    act(() => { result.current.setMainTab("LEAGUES"); });
    act(() => { result.current.setLeagueHubTab("STARTERS"); });
    expect(result.current.leagueHubTab).toBe("LEAGUE");
    expect(result.current.leagueOpen).toEqual(["rosters", "starters"]);
    act(() => { result.current.setLeagueHubTab("SIMULATOR"); });
    expect(result.current.leagueOpen).toEqual(["outlook", "sim", "rosters", "starters"]);
    act(() => { result.current.setLeagueHubTab("ROSTER_CRUNCH"); });
    expect(result.current.leagueHubTab).toBe("ROSTER_CRUNCH");
    expect(params().get("open")).toBeNull();
  });

  it("reads an old link to a one-league tab, or to the Trade screen's Owners, as the page within a visit", () => {
    continuingVisit();
    setUrl("page=leagues&tab=standings&league=111");
    let r = renderHook(() => useHubRouting()).result;
    expect(r.current.mainTab).toBe("LEAGUES");
    expect(r.current.leagueHubTab).toBe("LEAGUE");
    expect(r.current.leagueOpen).toEqual(["outlook"]);
    cleanup();
    setUrl("page=trade&tab=owners");
    r = renderHook(() => useHubRouting()).result;
    expect(r.current.mainTab).toBe("LEAGUES");
    expect(r.current.leagueOpen).toEqual(["owners"]);
    expect(params().get("page")).toBe("leagues");
    expect(params().get("open")).toBe("owners");
  });

  it("restores what was open on a reload within the visit", () => {
    continuingVisit();
    setUrl("page=leagues&tab=league&open=rosters.crunch.bogus");
    const { result } = renderHook(() => useHubRouting());
    expect(result.current.leagueOpen).toEqual(["rosters", "crunch"]);
  });
});

// Site revamp R11: the Management screen's tab and the league opened on it ride in the address.
describe("useHubRouting — the Management screen", () => {
  it("writes the tab and the opened league, a history entry each, and Back closes the league again", () => {
    const { result } = renderHook(() => useHubRouting());
    later();
    act(() => result.current.setMainTab("MANAGEMENT_HUB"));
    expect(params().get("page")).toBe("management");
    expect(params().get("tab")).toBe("my-money");
    expect(params().get("open")).toBeNull();
    later();
    const before = window.history.length;
    act(() => result.current.setMgmtOpen("123456"));
    expect(params().get("open")).toBe("123456");
    expect(window.history.length).toBe(before + 1);
    later();
    act(() => result.current.setMgmtHubTab("COMMISSIONER"));
    expect(params().get("tab")).toBe("commissioner");
    act(() => { popTo("page=management&tab=my-money"); });
    expect(result.current.mgmtHubTab).toBe("MY_MONEY");
    expect(result.current.mgmtOpen).toBeNull();
  });

  it("writes the Scouting tab, a history entry each, and Back walks it (site revamp R16)", () => {
    const { result } = renderHook(() => useHubRouting());
    later();
    act(() => result.current.setMainTab("SCOUTING_HUB"));
    expect(params().get("page")).toBe("scouting");
    expect(params().get("tab")).toBe("prospects");
    later();
    const before = window.history.length;
    act(() => result.current.setScoutingTab("due_now"));
    expect(params().get("tab")).toBe("due-now");
    expect(window.history.length).toBe(before + 1);
    act(() => { popTo("page=scouting&tab=chart-next"); });
    expect(result.current.scoutingTab).toBe("chart_next");
  });

  it("writes Gameday's tab and Back walks it; old Dashboard / League Matchups links open the board / League tab (F3)", () => {
    const { result } = renderHook(() => useHubRouting());
    later();
    act(() => result.current.setMainTab("GAMEDAY_HUB"));
    expect(params().get("page")).toBe("gameday");
    expect(params().get("tab")).toBe("board");
    later();
    const before = window.history.length;
    act(() => result.current.setGamedayTab("LEAGUE"));
    expect(params().get("tab")).toBe("league");
    expect(window.history.length).toBe(before + 1);
    act(() => { popTo("page=gameday&tab=board"); });
    expect(result.current.gamedayTab).toBe("BOARD");
    act(() => { popTo("page=gameday&tab=matchups"); });
    expect(result.current.gamedayTab).toBe("LEAGUE");

    cleanup();
    window.sessionStorage.clear();
    continuingVisit();
    setUrl("page=gameday&tab=dashboard");
    const old = renderHook(() => useHubRouting());
    expect(old.result.current.mainTab).toBe("GAMEDAY_HUB");
    expect(old.result.current.gamedayTab).toBe("BOARD");
  });

  it("restores the Scouting tab on a reload within the visit, and an unknown one falls back", () => {
    continuingVisit();
    setUrl("page=scouting&tab=big-board");
    const first = renderHook(() => useHubRouting());
    expect(first.result.current.mainTab).toBe("SCOUTING_HUB");
    expect(first.result.current.scoutingTab).toBe("big_board");
    first.unmount();
    // A tab that no longer exists (Recruit Statistics is a view of Recruits now): the visit's tab, else Prospects.
    continuingVisit();
    setUrl("page=scouting&tab=recruit-statistics");
    const again = renderHook(() => useHubRouting());
    expect(again.result.current.scoutingTab).toBe("big_board");
    again.unmount();
    window.sessionStorage.clear();
    continuingVisit();
    setUrl("page=scouting&tab=recruit-statistics");
    const { result } = renderHook(() => useHubRouting());
    expect(result.current.scoutingTab).toBe("prospects");
  });

  it("restores the tab and the opened league on a reload within the visit", () => {
    continuingVisit();
    setUrl("page=management&tab=commissioner&open=987654321");
    const { result } = renderHook(() => useHubRouting());
    expect(result.current.mainTab).toBe("MANAGEMENT_HUB");
    expect(result.current.mgmtHubTab).toBe("COMMISSIONER");
    expect(result.current.mgmtOpen).toBe("987654321");
  });

  it("restores League check with the league being checked, and writes its address (site revamp R12)", () => {
    continuingVisit();
    setUrl("page=management&tab=league-check&open=1100000000000000000");
    const { result } = renderHook(() => useHubRouting());
    expect(result.current.mgmtHubTab).toBe("LEAGUE_CHECK");
    expect(result.current.mgmtOpen).toBe("1100000000000000000");
    later();
    act(() => result.current.setMgmtOpen(null));
    expect(params().get("tab")).toBe("league-check");
    expect(params().get("open")).toBeNull();
  });

  it("ignores an `open` that isn't a league id, and keeps a league page's `open` apart", () => {
    continuingVisit();
    setUrl("page=management&tab=my-money&open=owners.owner-5");
    const { result } = renderHook(() => useHubRouting());
    expect(result.current.mgmtOpen).toBeNull();
    later();
    act(() => result.current.setMgmtOpen("42"));
    later();
    act(() => result.current.setMainTab("LEAGUES"));
    // The League page's own `open` (its defaults: none written) isn't the Management league.
    expect(params().get("open")).toBeNull();
  });
});
