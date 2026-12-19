// @vitest-environment jsdom
// useAppSettings and the Consensus | Model pick (2026-12-09). The pick was kept on each device
// (`dz.lineup.projectionSource`); it is the account's now. A device that still holds one hands it to the account
// once, an account that already has its own keeps it, and the device's copy is then dropped.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, act, cleanup } from "@testing-library/react";

const h = vi.hoisted(() => ({
  row: null as { settings: unknown } | null,
  readError: null as { code: string; message: string } | null,
  upserts: [] as { user_id: string; settings: Record<string, unknown> }[],
}));

vi.mock("@/lib/supabaseclient", () => ({
  supabase: {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: h.row, error: h.readError }) }) }),
      upsert: (row: { user_id: string; settings: Record<string, unknown> }) => { h.upserts.push(row); return Promise.resolve({ error: null }); },
    }),
  },
}));

import { LEGACY_SOURCE_KEY, LEGACY_WEIGHTS_KEY, useAppSettings } from "@/hooks/useAppSettings";
import { withDynastyWeights, withProjectionSource } from "@/lib/settings/appSettings";
import { DEFAULT_DYNASTY_WEIGHTS } from "@/lib/scouting/dynastyScore";

beforeEach(() => {
  localStorage.clear();
  h.row = null;
  h.readError = null;
  h.upserts = [];
});
afterEach(cleanup);

describe("useAppSettings: the Consensus | Model pick", () => {
  it("an account with no pick of its own takes the one this device held, stamped now, and the device's is dropped", async () => {
    localStorage.setItem(LEGACY_SOURCE_KEY, '"model"');
    h.row = { settings: { tankSwapMinGain: 5 } };
    const before = Date.now();
    const { result } = renderHook(() => useAppSettings("u1"));
    await waitFor(() => expect(h.upserts).toHaveLength(1));
    expect(result.current.settings.projectionSource).toBe("model");
    // The rest of the account's row is kept.
    expect(result.current.settings.tankSwapMinGain).toBe(5);
    expect(h.upserts[0]).toMatchObject({ user_id: "u1", settings: { projectionSource: "model", tankSwapMinGain: 5 } });
    // Stamped as a change made now: the leagues' saved odds are due a run on it.
    expect(Date.parse(String(h.upserts[0].settings.projectionSourceAt))).toBeGreaterThanOrEqual(before);
    expect(localStorage.getItem(LEGACY_SOURCE_KEY)).toBeNull();
    await waitFor(() => expect(result.current.saveState).toBe("account"));
  });

  it("an account that has a pick keeps it over a device's old one", async () => {
    localStorage.setItem(LEGACY_SOURCE_KEY, '"consensus"');
    h.row = { settings: { projectionSource: "model", projectionSourceAt: "2026-12-09T18:00:00.000Z" } };
    const { result } = renderHook(() => useAppSettings("u1"));
    await waitFor(() => expect(result.current.saveState).toBe("account"));
    expect(result.current.settings.projectionSource).toBe("model");
    expect(result.current.settings.projectionSourceAt).toBe("2026-12-09T18:00:00.000Z");
    expect(h.upserts).toHaveLength(0);
    expect(localStorage.getItem(LEGACY_SOURCE_KEY)).toBeNull();
  });

  it("an account with no row yet is saved this device's pick with its other choices", async () => {
    localStorage.setItem(LEGACY_SOURCE_KEY, '"model"');
    const { result } = renderHook(() => useAppSettings("u1"));
    await waitFor(() => expect(h.upserts).toHaveLength(1));
    expect(h.upserts[0].settings.projectionSource).toBe("model");
    expect(result.current.settings.projectionSource).toBe("model");
    expect(localStorage.getItem(LEGACY_SOURCE_KEY)).toBeNull();
  });

  it("a device with no old pick and an account with none: the switch rule's, nothing saved", async () => {
    h.row = { settings: {} };
    const { result } = renderHook(() => useAppSettings("u1"));
    await waitFor(() => expect(result.current.saveState).toBe("account"));
    expect(result.current.settings.projectionSource).toBeNull();
    expect(h.upserts).toHaveLength(0);
  });

  it("while the account can't be read the device's old pick is still used, and kept for the next try", async () => {
    localStorage.setItem(LEGACY_SOURCE_KEY, '"model"');
    h.readError = { code: "42P01", message: "relation does not exist" };
    const { result } = renderHook(() => useAppSettings("u1"));
    await waitFor(() => expect(result.current.saveState).toBe("device"));
    expect(result.current.settings.projectionSource).toBe("model");
    expect(localStorage.getItem(LEGACY_SOURCE_KEY)).toBe('"model"');
  });

  it("a pick made here is saved to the account, whenSaved waits for it, and the device's old one can't come back", async () => {
    h.row = { settings: {} };
    const { result } = renderHook(() => useAppSettings("u1"));
    await waitFor(() => expect(result.current.saveState).toBe("account"));
    // Left behind by an older build on this device.
    localStorage.setItem(LEGACY_SOURCE_KEY, '"model"');
    act(() => result.current.updateSettings((prev) => withProjectionSource(prev, "consensus")));
    await act(async () => { await result.current.whenSaved(); });
    expect(h.upserts).toHaveLength(1);
    expect(h.upserts[0].settings.projectionSource).toBe("consensus");
    expect(result.current.settings.projectionSource).toBe("consensus");
    expect(localStorage.getItem(LEGACY_SOURCE_KEY)).toBeNull();
    // Back to the switch rule's: saved as a change, not undone by anything on the device.
    act(() => result.current.updateSettings((prev) => withProjectionSource(prev, null)));
    await act(async () => { await result.current.whenSaved(); });
    expect(h.upserts[1].settings.projectionSource).toBeNull();
    expect(typeof h.upserts[1].settings.projectionSourceAt).toBe("string");
  });
});

// The user, 2026-12-18: "The dynasty weights need to be consistant anywhere a user opens the account so same here as
// phone". They were kept in each browser (`dynastyScoreWeights`); they are the account's now.
describe("useAppSettings: the Big Board's Dynasty weights", () => {
  const MOVED = { ...DEFAULT_DYNASTY_WEIGHTS, draft: 1, lightInside: 1.5 };

  it("an account with none takes the sliders this device had moved, and the device keeps its copy", async () => {
    localStorage.setItem(LEGACY_WEIGHTS_KEY, JSON.stringify(MOVED));
    h.row = { settings: { tankSwapMinGain: 5 } };
    const { result } = renderHook(() => useAppSettings("u1"));
    await waitFor(() => expect(h.upserts).toHaveLength(1));
    expect(result.current.settings.dynastyWeights).toEqual(MOVED);
    expect(h.upserts[0]).toMatchObject({ user_id: "u1", settings: { dynastyWeights: MOVED, tankSwapMinGain: 5 } });
    expect(JSON.parse(localStorage.getItem(LEGACY_WEIGHTS_KEY)!)).toEqual(MOVED);
  });

  it("an account that has weights keeps them over this device's: the phone reads the computer's", async () => {
    localStorage.setItem(LEGACY_WEIGHTS_KEY, JSON.stringify({ ...DEFAULT_DYNASTY_WEIGHTS, age: 3 }));
    h.row = { settings: { dynastyWeights: MOVED } };
    const { result } = renderHook(() => useAppSettings("u1"));
    await waitFor(() => expect(result.current.saveState).toBe("account"));
    expect(result.current.settings.dynastyWeights).toEqual(MOVED);
    expect(h.upserts).toHaveLength(0);
  });

  it("a device whose sliders sit at the defaults (or that never moved one) hands nothing over", async () => {
    localStorage.setItem(LEGACY_WEIGHTS_KEY, JSON.stringify(DEFAULT_DYNASTY_WEIGHTS));
    h.row = { settings: { tankSwapMinGain: 5 } };
    const { result } = renderHook(() => useAppSettings("u1"));
    await waitFor(() => expect(result.current.saveState).toBe("account"));
    expect(result.current.settings.dynastyWeights).toBeNull();
    expect(h.upserts).toHaveLength(0);
  });

  it("a slider moved here is saved to the account; a reset saves the defaults, so no device's old copy comes back", async () => {
    h.row = { settings: {} };
    const { result } = renderHook(() => useAppSettings("u1"));
    await waitFor(() => expect(result.current.saveState).toBe("account"));
    act(() => result.current.updateSettings((prev) => withDynastyWeights(prev, MOVED)));
    await act(() => result.current.whenSaved());
    expect(h.upserts[0]).toMatchObject({ settings: { dynastyWeights: MOVED } });
    act(() => result.current.updateSettings((prev) => withDynastyWeights(prev, DEFAULT_DYNASTY_WEIGHTS)));
    await act(() => result.current.whenSaved());
    expect(h.upserts[1]).toMatchObject({ settings: { dynastyWeights: DEFAULT_DYNASTY_WEIGHTS } });
  });
});
