// @vitest-environment jsdom
// useSimModel (stage 13): the Simulator follows the lineup tools' Consensus | Model choice; with the model it adds the
// other weeks' lines (next week's saves, the last weeks' retro) to this week's and builds the SimModel each league
// scores. Off with the consensus; "loading" (Run All Sims waits) until the weeks are read.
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
      gte: (c: string, v: number) => { filters.push((r) => Number(r[c]) >= v); return b; },
      lte: (c: string, v: number) => { filters.push((r) => Number(r[c]) <= v); return b; },
      in: (c: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[c])); return b; },
      then: (resolve: (v: unknown) => unknown) => Promise.resolve(run()).then(resolve),
    };
    return b;
  }
  return { supabase: { from: (t: string) => builder(t) } };
});

import { useLineupProjections } from "@/app/hooks/useLineupProjections";
import { useSimModel } from "@/app/hooks/useSimModel";
import { DEFAULT_SCORING } from "@/lib/helpers/scoring";
import type { LineupSource } from "@/lib/projections/lineupModel";
import type { SleeperPlayer } from "@/lib/types";

const PLAYERS = {
  s1: { player_id: "s1", full_name: "Wide Out", position: "WR" },
  s2: { player_id: "s2", full_name: "Bye Week", position: "RB" },
} as unknown as Record<string, SleeperPlayer>;
const KICK = new Date(Date.now() + 48 * 3_600_000).toISOString();

beforeEach(() => {
  localStorage.clear();
  h.db = {
    projection_model_runs: [
      { id: "r1", season: 2026, week: 13, kind: "routine", label: "routine", taken_at: new Date(Date.now() - 3_600_000).toISOString(), ruled_out: [] },
      { id: "x12", season: 2026, week: 12, kind: "retro", label: "retro", taken_at: new Date(Date.now() - 86_400_000).toISOString() },
    ],
    projection_model_rows: [
      { run_id: "r1", gsis_id: "g1", sleeper_id: "s1", name: "Wide Out", position: "WR", team: "SF", opponent: "SEA", game_id: "G1", kickoff_at: KICK,
        stats: { rec_tgt: 8, rec: 5, rec_yd: 70, rec_td: 0.5 }, p_play: 0.8, calls: null },
      // On bye in week 13: only week 12's retro has him.
      { run_id: "x12", gsis_id: "g2", sleeper_id: "s2", name: "Bye Week", position: "RB", team: "DAL", opponent: "NYG", game_id: "G0", kickoff_at: null,
        stats: { rush_att: 16, rush_yd: 70, rush_td: 0.5, rec_tgt: 3, rec: 2, rec_yd: 15 }, p_play: 1, calls: null },
    ],
    projection_week_grades: [],
    nfl_games: [{ season: 2026, week: 13, game_id: "G1", kickoff_at: KICK }],
  };
});
afterEach(cleanup);

const inputs = { season: 2026, week: 13, enabled: true, players: PLAYERS, scoring: null };
/** The lineup hook with the pick held the way useAppState holds the account's. */
function useWithPick() {
  const [choice, setChoice] = useState<LineupSource | null>(null);
  return useLineupProjections({ ...inputs, choice, setChoice });
}

describe("useSimModel (stage 13)", () => {
  it("is off with the consensus, and builds the model from this week plus the earlier weeks once the model is picked", async () => {
    const { result } = renderHook(() => {
      const lp = useWithPick();
      return { lp, sim: useSimModel(lp) };
    });
    expect(result.current.sim.status).toBe("off");
    expect(result.current.sim.model).toBeNull();

    act(() => result.current.lp.setChoice("model"));
    expect(result.current.sim.status).toBe("loading");
    await waitFor(() => expect(result.current.sim.status).toBe("ready"), { timeout: 5000 });
    const league = result.current.sim.model!.forLeague(DEFAULT_SCORING);
    expect(league.week).toBe(13);
    expect(league.currentLine("s1")).toBeGreaterThan(0);
    // The bye-week back has no line this week but keeps last week's for later weeks.
    expect(league.current("s2")).toBeNull();
    expect(league.laterLine("s2")).toBeGreaterThan(0);

    act(() => result.current.lp.setChoice("consensus"));
    expect(result.current.sim.status).toBe("off");
    expect(result.current.sim.model).toBeNull();
  });

  it("falls back to the consensus (not loading) when the model has no save for the week", async () => {
    h.db.projection_model_runs = [];
    const { result } = renderHook(() => {
      const lp = useWithPick();
      return { lp, sim: useSimModel(lp) };
    });
    act(() => result.current.lp.setChoice("model"));
    await waitFor(() => expect(result.current.lp.modelStatus).toBe("none"), { timeout: 5000 });
    expect(result.current.sim.status).toBe("off");
  });
});
