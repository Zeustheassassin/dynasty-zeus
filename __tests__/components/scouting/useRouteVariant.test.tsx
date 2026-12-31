// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useRouteVariant } from "@/components/scouting/shared/hooks/useRouteVariant";

describe("useRouteVariant", () => {
  it("starts a new route on its default and keeps a pick when the same route is clicked again", () => {
    const { result } = renderHook(() => useRouteVariant("curl"));
    expect(result.current.value).toBe("short");

    act(() => result.current.set("deep"));
    act(() => result.current.pickRoute("curl", "curl"));
    expect(result.current.value).toBe("deep");

    act(() => result.current.pickRoute("dig", "curl"));
    expect(result.current.value).toBe("intermediate");
    expect(result.current.missing("dig")).toBe(false);
  });

  it("starts a route on the sub-route for the throw's depth row, and follows the row until one is picked by hand", () => {
    const { result } = renderHook(() => useRouteVariant(null));
    act(() => result.current.pickRoute("curl", null, "mid"));
    expect(result.current.value).toBe("intermediate");
    // The depth corrected after the route: the sub-route goes with it.
    act(() => result.current.followDepth("curl", "deep"));
    expect(result.current.value).toBe("deep");
    // A row the route has no depth for is its default (Curl: Smoke).
    act(() => result.current.followDepth("curl", "short"));
    expect(result.current.value).toBe("short");
    // Picked by hand: the row no longer moves it.
    act(() => result.current.set("intermediate"));
    act(() => result.current.followDepth("curl", "deep"));
    expect(result.current.value).toBe("intermediate");
    // A new route starts over; a route with no depth sub-routes takes its default whatever the row.
    act(() => result.current.pickRoute("post", "curl", "deep"));
    expect(result.current.value).toBe("deep");
    act(() => result.current.pickRoute("slant", "post", "deep"));
    expect(result.current.value).toBe("true_slant");
  });

  it("leaves a saved play's sub-route alone when its depth row is edited, and a board that gives no row on its defaults", () => {
    const { result } = renderHook(() => useRouteVariant(null));
    act(() => result.current.startEdit("short"));
    act(() => result.current.followDepth("curl", "deep"));
    expect(result.current.value).toBe("short");
    act(() => result.current.reset(null));
    act(() => result.current.pickRoute("dig", null));
    expect(result.current.value).toBe("intermediate");
  });

  it("makes Other wait for a pick", () => {
    const { result } = renderHook(() => useRouteVariant(null));
    expect(result.current.value).toBeNull();
    act(() => result.current.pickRoute("other", null));
    expect(result.current.missing("other")).toBe(true);
    act(() => result.current.set("wheel"));
    expect(result.current.missing("other")).toBe(false);

    // After the log, back to the route's default: Other is empty again.
    act(() => result.current.reset("other"));
    expect(result.current.value).toBeNull();
  });

  it("clears the sub-route when the QB board's route is clicked off, and takes Zig under Other", () => {
    const { result } = renderHook(() => useRouteVariant(null));
    act(() => result.current.pickRoute("other", null));
    act(() => result.current.set("zig"));
    expect(result.current.missing("other")).toBe(false);
    // QB route buttons toggle: clicking Other again leaves no route.
    act(() => result.current.pickRoute(null, "other"));
    expect(result.current.value).toBeNull();
    expect(result.current.missing(null)).toBe(false);
  });

  it("lets an old route be edited without a sub-route, until its route changes", () => {
    const { result } = renderHook(() => useRouteVariant("curl"));
    act(() => result.current.startEdit(null));
    expect(result.current.legacy).toBe(true);
    expect(result.current.missing("other")).toBe(false);

    act(() => result.current.pickRoute("other", "curl"));
    expect(result.current.legacy).toBe(false);
    expect(result.current.missing("other")).toBe(true);

    act(() => result.current.startEdit("seam"));
    expect(result.current.value).toBe("seam");
    expect(result.current.legacy).toBe(false);
  });
});
