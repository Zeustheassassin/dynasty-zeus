// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { CHANCE_STORE_KEY, useChanceChecks } from "@/components/scouting/stats/useChanceChecks";
import type { ChanceJob } from "@/lib/scouting/gradingChecks";
import type { ChanceResult } from "@/lib/scouting/tagCorrection";

// The Grading checks' chance checks, run in the background and kept in this
// browser until the data behind them changes (2026-12-03).

beforeEach(() => { vi.useFakeTimers(); window.localStorage.clear(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const result = (passes: boolean): ChanceResult => ({ shuffles: passes ? 200 : 31, atLeast: passes ? 0 : 11, p: passes ? 1 / 201 : 12 / 201, stoppedEarly: !passes, passes });

/** A job whose run takes `steps` steps; `starts` counts how often it was started. */
function job(id: string, signature: string, passes: boolean, steps = 3, starts = { n: 0 }): ChanceJob & { starts: { n: number } } {
  return {
    id, kind: "tag", model: "wr_sae", column: id, label: id, signature, starts,
    start() {
      starts.n++;
      let left = steps;
      return { step: () => --left <= 0, result: () => result(passes) };
    },
  };
}
const flush = () => act(() => { vi.runAllTimers(); });

describe("useChanceChecks", () => {
  it("runs every job, hands back each result and counts down what's pending", () => {
    const jobs = [job("a", "s1", true), job("b", "s1", false)];
    const { result: hook } = renderHook(() => useChanceChecks(jobs));
    expect(hook.current.pending).toBe(2);
    expect(hook.current.results.size).toBe(0);
    flush();
    expect(hook.current.pending).toBe(0);
    expect(hook.current.results.get("a")?.passes).toBe(true);
    expect(hook.current.results.get("b")?.passes).toBe(false);
  });

  it("keeps a finished result in this browser: the same job isn't run again", () => {
    const first = [job("a", "s1", true)];
    renderHook(() => useChanceChecks(first));
    flush();
    expect(first[0].starts.n).toBe(1);
    expect(JSON.parse(window.localStorage.getItem(CHANCE_STORE_KEY)!)).toMatchObject({ a: { signature: "s1", result: { passes: true } } });

    const again = [job("a", "s1", true)];
    const { result: hook } = renderHook(() => useChanceChecks(again));
    expect(hook.current.pending).toBe(0);
    expect(hook.current.results.get("a")?.passes).toBe(true);
    flush();
    expect(again[0].starts.n).toBe(0);
  });

  it("runs a job again once its signature changes (the data moved), and drops what's no longer on the page", () => {
    renderHook(() => useChanceChecks([job("a", "s1", true), job("gone", "s1", true)]));
    flush();
    const moved = [job("a", "s2", false)];
    const { result: hook } = renderHook(() => useChanceChecks(moved));
    expect(hook.current.pending).toBe(1);
    flush();
    expect(moved[0].starts.n).toBe(1);
    expect(hook.current.results.get("a")?.passes).toBe(false);
    expect(Object.keys(JSON.parse(window.localStorage.getItem(CHANCE_STORE_KEY)!))).toEqual(["a"]);
  });

  it("a job that can't run or throws is finished without a result, and the rest still run", () => {
    const broken: ChanceJob = { ...job("x", "s1", true), start: () => { throw new Error("boom"); } };
    const none: ChanceJob = { ...job("y", "s1", true), start: () => null };
    const jobs = [broken, none, job("z", "s1", true)];
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { result: hook } = renderHook(() => useChanceChecks(jobs));
    flush();
    expect(hook.current.pending).toBe(0);
    expect([...hook.current.results.keys()]).toEqual(["z"]);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it("ignores a saved entry that isn't a result", () => {
    window.localStorage.setItem(CHANCE_STORE_KEY, JSON.stringify({ a: { signature: "s1", result: { passes: "yes" } } }));
    const jobs = [job("a", "s1", true)];
    const { result: hook } = renderHook(() => useChanceChecks(jobs));
    expect(hook.current.pending).toBe(1);
    flush();
    expect(jobs[0].starts.n).toBe(1);
  });

  it("stops when the page goes away", () => {
    const jobs = [job("a", "s1", true, 1000)];
    const { unmount } = renderHook(() => useChanceChecks(jobs));
    unmount();
    flush();
    expect(window.localStorage.getItem(CHANCE_STORE_KEY)).toBeNull();
  });
});
