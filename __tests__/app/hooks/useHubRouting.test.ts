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
    expect(result.current.tradeHubSection).toBe("CALCULATOR");
    expect(params().get("page")).toBe("home");
  });

  it("comes back to the screen and tab in the address on a reload within the visit", () => {
    continuingVisit();
    setUrl("page=trade&tab=finder");
    const { result } = renderHook(() => useHubRouting());
    expect(result.current.mainTab).toBe("TRADE_HUB");
    expect(result.current.tradeHubSection).toBe("FINDER");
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
    expect(result.current.tradeHubSection).toBe("CALCULATOR");
  });

  it("remembers tabs for the visit only, and clears the old lasting memory", () => {
    localStorage.setItem("todoView", JSON.stringify("BY_PLAYER"));
    const first = renderHook(() => useHubRouting());
    expect(first.result.current.todoView).toBe("BY_LEAGUE");
    expect(localStorage.getItem("todoView")).toBeNull();
    later();
    act(() => { first.result.current.setTodoView("WAIVER_WATCH"); });
    first.unmount();
    // A reload within the visit, on another screen: To-Do's view is remembered.
    setUrl("page=home");
    expect(renderHook(() => useHubRouting()).result.current.todoView).toBe("WAIVER_WATCH");
    // A new visit: forgotten.
    sessionStorage.removeItem("dz:visit");
    expect(renderHook(() => useHubRouting()).result.current.todoView).toBe("BY_LEAGUE");
  });
});

describe("useHubRouting — Back and Forward", () => {
  it("adds a history entry for a screen change and for a tab change", () => {
    const { result } = renderHook(() => useHubRouting());
    later();
    const before = window.history.length;
    act(() => { result.current.setMainTab("TRADE_HUB"); });
    expect(params().get("page")).toBe("trade");
    act(() => { result.current.setTradeHubSection("FINDER"); });
    expect(params().get("tab")).toBe("finder");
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
    act(() => { popTo("page=todo&tab=by-player&league=111"); });
    expect(result.current.mainTab).toBe("TODO");
    expect(result.current.todoView).toBe("BY_PLAYER");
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
