// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

// Site revamp R16: the Scouting screen's tab row (Due now beside Chart Next, the two Recruits tabs as one), the tab
// remembered for the visit, and the shared class picker. The real ScoutingHub; only the database is stubbed, and the
// two Recruits views (they call CollegeFootballData) are stand-ins.

vi.mock("@/lib/supabaseclient", () => {
  function query() {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "order", "range", "limit", "is", "not", "gte", "lte", "neq", "or", "update", "insert", "upsert", "delete"]) {
      q[m] = () => q;
    }
    q.single = () => Promise.resolve({ data: null, error: null });
    q.maybeSingle = q.single;
    q.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve({ data: [], error: null, count: 0 }).then(ok, bad);
    return q;
  }
  return {
    supabase: {
      from: () => query(),
      rpc: () => Promise.resolve({ data: null, error: null }),
      auth: { getUser: async () => ({ data: { user: { id: "u" } } }) },
    },
  };
});

vi.mock("next/dynamic", () => ({
  default: (loader: () => Promise<{ default: React.ComponentType<Record<string, unknown>> } | React.ComponentType<Record<string, unknown>>>) => {
    const Lazy = React.lazy(async () => {
      const m = await loader();
      return { default: "default" in m ? m.default : m };
    });
    return function Dynamic(props: Record<string, unknown>) {
      return React.createElement(React.Suspense, { fallback: null }, React.createElement(Lazy, props));
    };
  },
}));

vi.mock("@/components/scouting/RecruitsTab", () => ({ default: () => <p>The recruit class list</p> }));
vi.mock("@/components/scouting/RecruitStatsTab", () => ({ default: () => <p>Recruit counts by year</p> }));
// Sleeper's player list: not reached for in these tests.
vi.mock("@/components/scouting/sleeper/useSleeperLinks", () => ({
  useSleeperLinks: () => ({ list: null, plans: new Map(), saveState: "idle" }),
}));

import ClassPicker from "@/components/scouting/shared/ClassPicker";
import { startVisit } from "@/lib/siteNav";

afterEach(() => { cleanup(); window.sessionStorage.clear(); });

// The Analysis tables and the Big Board size their proxy scrollbars with a ResizeObserver, which jsdom lacks. Without
// this the Analysis table threw whenever it mounted before the test moved on (a full-run flake noted in R17).
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });

async function showHub() {
  const { default: ScoutingHub } = await import("@/components/ScoutingHub");
  return render(<ScoutingHub />);
}
// A tab's name without its count badge: Due now carries one whenever a dated check has come due, which depends on
// the day the test runs ("Due now1" from 2026-12-05).
const tabName = (t: Element) => (t.textContent ?? "").replace(/\d+$/, "");
const selected = () => screen.getAllByRole("tab", { selected: true }).map(tabName);

describe("the Scouting tab row (R16)", () => {
  it("has Due now beside Chart Next, and one Recruits tab", async () => {
    await showHub();
    expect(screen.getByRole("heading", { level: 1, name: "Scouting" })).toBeTruthy();
    const row = screen.getByRole("tablist", { name: "Scouting" });
    const names = Array.from(row.querySelectorAll('[role="tab"]')).map(tabName);
    expect(names).toEqual(["Prospects", "Big Board", "Chart Next", "Due now", "Analysis", "Compare", "Recruits", "PFF Links", "Sleeper Links", "College status", "Unwatched"]);
    expect(screen.queryByRole("tab", { name: /Recruit Statistics/ })).toBeNull();
  }, 20_000);

  it("shows Recruits as a class list or counts by year, the view remembered", async () => {
    await showHub();
    fireEvent.click(screen.getByRole("tab", { name: "Recruits" }));
    expect(await screen.findByText("The recruit class list")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "By year" }));
    expect(await screen.findByText("Recruit counts by year")).toBeTruthy();
    cleanup();
    await showHub();
    // The tab and the view come back within the visit.
    expect(await screen.findByText("Recruit counts by year")).toBeTruthy();
    expect(selected()).toContain("Recruits");
  }, 20_000);

  it("remembers the tab for the visit only", async () => {
    await showHub();
    fireEvent.click(screen.getByRole("tab", { name: "Compare" }));
    cleanup();
    await showHub();
    expect(selected()).toContain("Compare");
    cleanup();
    // A new visit opens on Prospects.
    startVisit();
    await showHub();
    expect(selected()).toContain("Prospects");
  }, 20_000);

  it("opens Due now from Analysis → Grading checks", async () => {
    await showHub();
    fireEvent.click(screen.getByRole("tab", { name: "Analysis" }));
    // Analysis loads lazily: under a full, busy run its tabs can take over the default second (F5, 2026-12-04).
    fireEvent.click(await screen.findByRole("tab", { name: /Grading checks/ }, { timeout: 5000 }));
    fireEvent.click(await screen.findByRole("button", { name: /^Due now tab/ }, { timeout: 5000 }));
    await waitFor(() => expect(selected()).toContain("Due now"));
    expect(await screen.findByRole("region", { name: "Due now" }, { timeout: 5000 })).toBeTruthy();
  }, 20_000);
});

describe("ClassPicker", () => {
  it("picks every class or one", () => {
    const onChange = vi.fn();
    render(<ClassPicker years={[2026, 2027]} value={null} onChange={onChange} />);
    expect(screen.getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "2027" }));
    expect(onChange).toHaveBeenLastCalledWith(2027);
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("has no All where one class is always shown, and keeps a picked class with nobody on file", () => {
    const onChange = vi.fn();
    render(<ClassPicker requireOne years={[2026]} value={2028} onChange={onChange} />);
    expect(screen.queryByRole("button", { name: "All" })).toBeNull();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["2026", "2028"]);
    expect(screen.getByRole("button", { name: "2028" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "2026" }));
    expect(onChange).toHaveBeenLastCalledWith(2026);
  });
});
