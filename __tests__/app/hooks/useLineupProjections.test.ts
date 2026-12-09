// @vitest-environment jsdom
// useLineupProjections (stage 12): the consensus by default, the model's week read when the user picks it (each game
// from its newest save, the calls applied), the consensus kept while the model has no save, and the switch rule's
// verdict read from the graded live weeks. The pick is the account's since 2026-12-09 (useAppState passes it in from
// the settings): the hook holds none of its own.
import { useState } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, act, cleanup } from "@testing-library/react";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ db: {} as Record<string, Row[]> }));

vi.mock("@/lib/supabaseclient", () => {
  function builder(table: string) {
    const filters: Array<(r: Row) => boolean> = [];
    const run = () => ({ data: (h.db[table] ?? []).filter((r) => filters.every((f) => f(r))), error: null });
    const b: Record<string, unknown> = {
      select: () => b, order: () => b, range: () => b, limit: () => b,
      eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return b; },
      in: (c: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[c])); return b; },
      then: (resolve: (v: unknown) => unknown) => Promise.resolve(run()).then(resolve),
    };
    return b;
  }
  return { supabase: { from: (t: string) => builder(t) } };
});

import { useLineupProjections } from "@/app/hooks/useLineupProjections";
import type { LineupSource } from "@/lib/projections/lineupModel";
import type { SleeperPlayer } from "@/lib/types";

const PLAYERS = { s1: { player_id: "s1", full_name: "Wide Out", position: "WR" } } as unknown as Record<string, SleeperPlayer>;
const KICK = new Date(Date.now() + 48 * 3_600_000).toISOString();

beforeEach(() => {
  localStorage.clear();
  h.db = {
    projection_model_runs: [
      { id: "r1", season: 2026, week: 13, kind: "routine", label: "routine", taken_at: new Date(Date.now() - 3_600_000).toISOString(), ruled_out: [] },
    ],
    projection_model_rows: [
      { run_id: "r1", gsis_id: "g1", sleeper_id: "s1", name: "Wide Out", position: "WR", team: "SF", opponent: "SEA", game_id: "G1", kickoff_at: KICK,
        stats: { rec_tgt: 8, rec: 5, rec_yd: 70, rec_td: 0.5 }, p_play: 0.8, calls: null },
    ],
    projection_week_grades: [],
    nfl_games: [{ season: 2026, week: 13, game_id: "G1", kickoff_at: KICK }],
  };
});
afterEach(cleanup);

const inputs = { season: 2026, week: 13, enabled: true, players: PLAYERS, scoring: null };
/** The hook with the pick held the way useAppState holds the account's. */
function useWithPick(base: typeof inputs, first: LineupSource | null = null) {
  const [choice, setChoice] = useState<LineupSource | null>(first);
  return useLineupProjections({ ...base, choice, setChoice });
}

describe("useLineupProjections (stage 12)", () => {
  it("uses the consensus until the user (or the rule) picks the model, then reads the model's week", async () => {
    const { result } = renderHook(() => useWithPick(inputs));
    expect(result.current.wanted).toBe("consensus");
    expect(result.current.active).toBe("consensus");
    expect(result.current.rows).toEqual([]);
    await waitFor(() => expect(result.current.verdict).not.toBeNull(), { timeout: 5000 });
    expect(result.current.verdict!.passes).toBe(false);

    act(() => result.current.setChoice("model"));
    await waitFor(() => expect(result.current.active).toBe("model"), { timeout: 5000 });
    expect(result.current.modelStatus).toBe("ready");
    expect(result.current.rows).toHaveLength(1);
    expect(result.current.rows[0].model?.pPlay).toBe(0.8);
    expect(result.current.draws?.has("s1")).toBe(true);
    expect(result.current.choice).toBe("model");
    // Nothing is kept on the device any more: the pick is the account's.
    expect(localStorage.getItem("dz.lineup.projectionSource")).toBeNull();
  });

  it("stays on the consensus while the model has no save for the week, and does nothing out of season", async () => {
    h.db.projection_model_runs = [];
    const { result } = renderHook(() => useWithPick(inputs, "model"));
    await waitFor(() => expect(result.current.modelStatus).toBe("none"), { timeout: 5000 });
    expect(result.current.wanted).toBe("model");
    expect(result.current.active).toBe("consensus");

    const off = renderHook(() => useWithPick({ ...inputs, enabled: false }, "model"));
    expect(off.result.current.active).toBe("consensus");
    expect(off.result.current.modelStatus).toBe("off");
  });
});
