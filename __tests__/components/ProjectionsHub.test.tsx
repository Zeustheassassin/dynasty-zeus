// @vitest-environment jsdom
// The Projections Hub v0 (prediction model stage 6) on a mocked Supabase: a week ahead with the model next
// to the consensus, a row's reasons, a graded week, the Accuracy tab, and the note before migration 113.
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import type { SleeperLeague, SleeperPlayer } from "@/lib/types";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ db: {} as Record<string, Row[]>, missing: new Set<string>() }));

vi.mock("@/lib/supabaseclient", () => {
  function builder(table: string) {
    const filters: Array<(r: Row) => boolean> = [];
    let single = false;
    const run = () => {
      if (h.missing.has(table)) return { data: null, error: { message: `relation "public.${table}" does not exist` } };
      const rows = (h.db[table] ?? []).filter((r) => filters.every((f) => f(r)));
      return single ? { data: rows[0] ?? null, error: null } : { data: rows, error: null };
    };
    const b: Record<string, unknown> = {
      select: () => b, order: () => b, range: () => b, limit: () => b,
      eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return b; },
      in: (c: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[c])); return b; },
      maybeSingle: () => { single = true; return Promise.resolve(run()); },
      then: (resolve: (v: unknown) => unknown) => Promise.resolve(run()).then(resolve),
    };
    return b;
  }
  return { supabase: { from: (t: string) => builder(t) } };
});

import ProjectionsHub from "@/components/ProjectionsHub";

const S = new Date().getUTCMonth() >= 2 ? new Date().getUTCFullYear() : new Date().getUTCFullYear() - 1;

beforeEach(() => {
  h.missing.clear();
  h.db = {
    nfl_games: [
      { season: S, game_id: "g12", week: 12, away_team: "LV", home_team: "KC", kickoff_at: "2026-11-29T18:00:00Z", away_score: 10, home_score: 20 },
      { season: S, game_id: "g13", week: 13, away_team: "KC", home_team: "LV", kickoff_at: "2026-12-06T18:00:00Z", away_score: null, home_score: null },
    ],
    projection_model_runs: [
      { id: "run13", season: S, week: 13, kind: "routine", label: "routine:2026-12-01", taken_at: "2026-12-01T12:50:00Z",
        inputs: { teamGames: 2, vegasTeams: 2, pffRead: 0.98, ruledOut: [{ id: "g9", team: "KC", pos: "WR", why: "Sleeper: Out", name: "Hurt Receiver", sleeperId: "9" }] } },
      { id: "retro12", season: S, week: 12, kind: "retro", label: "retro", taken_at: "2026-12-01T13:50:00Z", inputs: {} },
    ],
    projection_model_rows: [
      { run_id: "run13", gsis_id: "g1", sleeper_id: "1", name: "Kelce Travis", position: "TE", team: "KC", opponent: "LV", kickoff_at: "2026-12-06T18:00:00Z",
        tier: 1, stats: { rec: 6, rec_yd: 70, rec_td: 0.5 }, stats_alone: { rec: 6, rec_yd: 65, rec_td: 0.5 }, vegas: true, pff_behind: false },
    ],
    projection_model_reasons: [{ season: S, week: 13, gsis_id: "g1", sleeper_id: "1", reasons: ["KC offense (model + Vegas): 36 dropbacks", "TE starter on the depth chart"], taken_at: "2026-12-01T12:50:00Z" }],
    projection_snapshots: [{ id: "snap13", season: S, week: 13, kind: "routine", label: "routine:2026-12-01", taken_at: "2026-12-01T12:40:00Z" }],
    projection_snapshot_rows: [
      { snapshot_id: "snap13", source: "sleeper", sleeper_id: "1", name: "Travis Kelce", position: "TE", team: "KC", fpts: null, stats: { rec: 5, rec_yd: 55, rec_td: 0.4 } },
    ],
    projection_week_grades: [{ season: S, week: 12, rows: [
      { id: "1", name: "Travis Kelce", pos: "TE", played: true, a: 15, p: { sleeper: 12, blend: 12.5, model_retro: 14 } },
      { id: "2", name: "Other", pos: "TE", played: true, a: 6, p: { sleeper: 8, blend: 8.2, model_retro: 7 } },
    ] }],
    projection_week_finals: [
      { season: S, week: 12, source: "sleeper", sleeper_id: "1", name: "Travis Kelce", position: "TE", team: "KC", fpts: null, stats: { rec: 5, rec_yd: 60 } },
      { season: S, week: 12, source: "model_retro", sleeper_id: "1", name: "Travis Kelce", position: "TE", team: "KC", fpts: null, stats: { rec: 6, rec_yd: 70 } },
    ],
    nfl_weekly_actuals: [{ season: S, week: 12, sleeper_id: "1", position: "TE", team: "KC", stats: { rec: 7, rec_yd: 80 } }],
  };
});
afterEach(cleanup);

const LEAGUES = [{ league_id: "L1", name: "Dynasty One", scoring_settings: { rec: 0.5, rec_yd: 0.1, bonus_rec_te: 0 } }] as unknown as SleeperLeague[];
const PLAYERS = { "1": { full_name: "Travis Kelce" } } as unknown as Record<string, SleeperPlayer>;

function renderHub() {
  const onOpenPlayer = vi.fn();
  render(<ProjectionsHub leagues={LEAGUES} allLeagueData={[{ leagueId: "L1", roster: { players: ["1"] } as never }]} players={PLAYERS} onOpenPlayer={onOpenPlayer} />);
  return { onOpenPlayer };
}

describe("ProjectionsHub", () => {
  it("opens on the week ahead: the model next to the consensus, and who it left out", async () => {
    renderHub();
    const row = await screen.findByRole("row", { name: /Kelce Travis/ });
    const cells = within(row).getAllByRole("cell").map((c) => c.textContent);
    // Model 6 + 7 + 3 + TE bonus 3 = 19.0; RotoWire 5 + 5.5 + 2.4 + 2.5 = 15.4 (the only source → consensus).
    expect(cells).toEqual(expect.arrayContaining(["19.0", "15.4", "+3.6"]));
    expect(screen.getByText(/morning save of/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Not projected to play \(1\)/ }));
    expect(screen.getByText(/Hurt Receiver/)).toBeTruthy();
  });

  it("rescores with the league picked, and opens a row's stat lines and reasons", async () => {
    renderHub();
    await screen.findByRole("row", { name: /Kelce Travis/ });
    fireEvent.change(screen.getByLabelText("Scoring"), { target: { value: "L1" } });
    // Half PPR, no TE bonus: 3 + 7 + 0 (rec_td not scored in this league) = 10.0.
    expect(within(screen.getByRole("row", { name: /Kelce Travis/ })).getAllByRole("cell").map((c) => c.textContent)).toContain("10.0");
    fireEvent.click(screen.getByRole("row", { name: /Kelce Travis/ }));
    expect(await screen.findByText("TE starter on the depth chart")).toBeTruthy();
    expect(screen.getByText("No Vegas")).toBeTruthy();
  });

  it("shows a graded week with the real points, and the accuracy card", async () => {
    renderHub();
    await screen.findByRole("row", { name: /Kelce Travis/ });
    fireEvent.change(screen.getByLabelText("Week"), { target: { value: "12" } });
    const row = await screen.findByRole("row", { name: /Travis Kelce/ });
    await waitFor(() => expect(within(row).getAllByRole("cell").map((c) => c.textContent)).toContain("18.5")); // 7 + 8 + 3.5 TE bonus
    fireEvent.click(screen.getByRole("tab", { name: "Accuracy" }));
    expect(await screen.findByText("Model (retro)")).toBeTruthy();
    expect(screen.getByText("RotoWire (Sleeper)")).toBeTruthy();
  });

  it("says so before migration 113 is applied", async () => {
    h.missing.add("projection_model_runs");
    h.missing.add("projection_week_grades");
    renderHub();
    expect(await screen.findByText(/Migration 113 isn/)).toBeTruthy();
  });
});
