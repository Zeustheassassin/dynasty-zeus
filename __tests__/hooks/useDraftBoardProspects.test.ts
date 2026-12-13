// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

// The board the live draft and (positional value stage 8) the Simulator's offseason mock rookie
// draft read. `settled` tells Run All Sims the board has loaded or failed, so it doesn't save a
// league's odds before the user's team can pick down it.

const h = vi.hoisted(() => ({
  ready: true,
  result: { data: [] as unknown[] | null, error: null as { message: string } | null },
  reads: [] as unknown[][],
}));

vi.mock("@/hooks/useDraftBoardClass", () => ({
  useDraftBoardClass: () => ({ classYear: 2027, source: "calendar", ready: h.ready }),
}));
vi.mock("@/lib/supabaseclient", () => {
  const q = {
    select: (...a: unknown[]) => { h.reads.push(["select", ...a]); return q; },
    eq: (...a: unknown[]) => { h.reads.push(["eq", ...a]); return q; },
    in: (...a: unknown[]) => { h.reads.push(["in", ...a]); return Promise.resolve(h.result); },
  };
  return { supabase: { from: () => q } };
});

import { useDraftBoardProspects } from "@/hooks/useDraftBoardProspects";

const row = (id: string, rank: number | null) => ({
  id, name: id, position: "WR", school: "State", draft_class_year: 2027, overall_rank: rank,
  draft_round: null, draft_pick: null, draft_team: null, board_scores: null, sleeper_id: null,
});

beforeEach(() => {
  h.ready = true;
  h.result = { data: [], error: null };
  h.reads = [];
});

describe("useDraftBoardProspects", () => {
  it("has no board and reads nothing when nobody is signed in", () => {
    const { result } = renderHook(() => useDraftBoardProspects(null, null, true));
    expect(result.current.rows).toEqual([]);
    expect(h.reads).toEqual([]);
  });

  it("says which class the board is on once that has settled (practice draft plan P3)", () => {
    const settled = renderHook(() => useDraftBoardProspects(null, null, true));
    expect(settled.result.current.classYear).toBe(2027);
    h.ready = false;
    const waiting = renderHook(() => useDraftBoardProspects(null, null, true));
    expect(waiting.result.current.classYear).toBeNull();
  });

  it("reads nothing until it's active", () => {
    const { result } = renderHook(() => useDraftBoardProspects("u1", null, false));
    expect(result.current.rows).toEqual([]);
    expect(h.reads).toEqual([]);
  });

  it("loads the class's board in board order, with the consensus columns", async () => {
    h.result = { data: [row("Second", 2), row("First", 1)], error: null };
    const { result } = renderHook(() => useDraftBoardProspects("u1", null, true));
    await waitFor(() => expect(result.current.rows.map((r) => r.id)).toEqual(["First", "Second"]));
    expect(String(h.reads[0][1])).toContain("consensus_rank,consensus_class");
    expect(h.reads).toContainEqual(["eq", "draft_class_year", 2027]);
  });

  it("has no rows when the load fails", async () => {
    h.result = { data: null, error: { message: "boom" } };
    const { result } = renderHook(() => useDraftBoardProspects("u1", null, true));
    await waitFor(() => expect(h.reads.length).toBeGreaterThan(0));
    expect(result.current.rows).toEqual([]);
  });

  it("waits for the class to settle before reading", () => {
    h.ready = false;
    const { result } = renderHook(() => useDraftBoardProspects("u1", null, true));
    expect(result.current.rows).toEqual([]);
    expect(h.reads).toEqual([]);
  });
});
