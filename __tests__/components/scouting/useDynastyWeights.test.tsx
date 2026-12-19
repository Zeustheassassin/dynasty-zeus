// @vitest-environment jsdom
// The Big Board's Dynasty weights are the account's (the user, 2026-12-18: "consistant anywhere a user opens the
// account so same here as phone"): read from the app's settings, saved there, with this browser's copy kept in step.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, cleanup } from "@testing-library/react";
import { useState, type ReactNode } from "react";

vi.mock("@/lib/supabaseclient", () => ({ supabase: {} }));

import { useDynastyWeights } from "@/components/scouting/shared/hooks/useProspectScores";
import { AppSettingsContext } from "@/lib/AppSettingsContext";
import { DEFAULT_SETTINGS, normalizeSettings, type AppSettings } from "@/lib/settings/appSettings";
import { DEFAULT_DYNASTY_WEIGHTS } from "@/lib/scouting/dynastyScore";

const KEY = "dynastyScoreWeights";
const ACCOUNT = { ...DEFAULT_DYNASTY_WEIGHTS, draft: 1, lightInside: 1.5 };
const saved: AppSettings[] = [];

function account(start: AppSettings) {
  return function Wrapper({ children }: { children: ReactNode }) {
    const [settings, setSettings] = useState(start);
    return (
      <AppSettingsContext.Provider value={{
        settings, saveState: "account", whenSaved: () => Promise.resolve(),
        updateSettings: (change) => setSettings((prev) => { const next = normalizeSettings(change(prev)); saved.push(next); return next; }),
      }}>
        {children}
      </AppSettingsContext.Provider>
    );
  };
}

beforeEach(() => { localStorage.clear(); saved.length = 0; });
afterEach(cleanup);

describe("useDynastyWeights", () => {
  it("reads the account's weights over this browser's copy, and brings the copy in step", () => {
    localStorage.setItem(KEY, JSON.stringify({ ...DEFAULT_DYNASTY_WEIGHTS, age: 3 }));
    const { result } = renderHook(() => useDynastyWeights(), { wrapper: account({ ...DEFAULT_SETTINGS, dynastyWeights: ACCOUNT }) });
    expect(result.current.weights).toEqual(ACCOUNT);
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual(ACCOUNT);
  });

  it("saves a moved slider to the account, and a reset as the defaults", () => {
    const { result } = renderHook(() => useDynastyWeights(), { wrapper: account({ ...DEFAULT_SETTINGS, dynastyWeights: ACCOUNT }) });
    act(() => result.current.setWeight("gap", 1));
    expect(result.current.weights).toEqual({ ...ACCOUNT, gap: 1 });
    expect(saved.at(-1)!.dynastyWeights).toEqual({ ...ACCOUNT, gap: 1 });
    act(() => result.current.reset());
    expect(result.current.weights).toEqual(DEFAULT_DYNASTY_WEIGHTS);
    expect(saved.at(-1)!.dynastyWeights).toEqual(DEFAULT_DYNASTY_WEIGHTS);
  });

  it("keeps the same weights object when another setting is saved (the scores aren't worked out again)", () => {
    const { result } = renderHook(() => ({ w: useDynastyWeights() }), { wrapper: account({ ...DEFAULT_SETTINGS, dynastyWeights: ACCOUNT }) });
    const before = result.current.w.weights;
    act(() => result.current.w.setWeight("gap", ACCOUNT.gap)); // no change of value: a new settings object at most
    expect(result.current.w.weights).toBe(before);
  });

  it("an account with none set shows this browser's copy over the defaults", () => {
    localStorage.setItem(KEY, JSON.stringify({ draft: 0.5 }));
    const { result } = renderHook(() => useDynastyWeights(), { wrapper: account(DEFAULT_SETTINGS) });
    expect(result.current.weights).toEqual({ ...DEFAULT_DYNASTY_WEIGHTS, draft: 0.5 });
  });

  it("outside the app's settings (a test, spy mode) it still works off this browser's copy", () => {
    const { result } = renderHook(() => useDynastyWeights());
    act(() => result.current.setWeight("draft", 0.5));
    expect(result.current.weights.draft).toBe(0.5);
    expect(JSON.parse(localStorage.getItem(KEY)!)).toMatchObject({ draft: 0.5 });
  });
});
