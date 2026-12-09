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
    // The one aliased JSON path the hub reads: each save's list of who it left out.
    let outAlias = false;
    const run = () => {
      if (h.missing.has(table)) return { data: null, error: { message: `relation "public.${table}" does not exist` } };
      const rows = (h.db[table] ?? []).filter((r) => filters.every((f) => f(r)))
        .map((r) => (outAlias ? { id: r.id, ruled_out: (r.inputs as Row | undefined)?.ruledOut ?? null } : r));
      return single ? { data: rows[0] ?? null, error: null } : { data: rows, error: null };
    };
    let del = false;
    const b: Record<string, unknown> = {
      select: (cols?: string) => { outAlias = !!cols?.includes("ruled_out:inputs->ruledOut"); return b; }, order: () => b, range: () => b, limit: () => b, overrideTypes: () => b,
      eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return b; },
      in: (c: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[c])); return b; },
      gte: (c: string, v: number) => { filters.push((r) => (r[c] as number) >= v); return b; },
      gt: (c: string, v: number) => { filters.push((r) => (r[c] as number) > v); return b; },
      lte: (c: string, v: number) => { filters.push((r) => (r[c] as number) <= v); return b; },
      // Stage 11: the calls are written from the hub.
      upsert: (rows: Row | Row[]) => {
        const list = (h.db[table] ??= []);
        for (const r of Array.isArray(rows) ? rows : [rows]) {
          const i = list.findIndex((x) => x.season === r.season && x.week === r.week && x.player_gsis === r.player_gsis);
          if (i >= 0) list[i] = { ...list[i], ...r };
          else list.push({ ...r });
        }
        return Promise.resolve({ error: null });
      },
      delete: () => { del = true; return b; },
      maybeSingle: () => { single = true; return Promise.resolve(run()); },
      then: (resolve: (v: unknown) => unknown) => {
        if (del) {
          h.db[table] = (h.db[table] ?? []).filter((r) => !filters.every((f) => f(r)));
          return Promise.resolve({ error: null }).then(resolve);
        }
        return Promise.resolve(run()).then(resolve);
      },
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
    nfl_player_ids: [{ gsis_id: "g8", sleeper_id: "8" }],
  };
});
// The hub's tab is remembered for the visit (site revamp R16): each test starts a fresh visit.
afterEach(() => { cleanup(); window.sessionStorage.clear(); });

const LEAGUES = [{ league_id: "L1", name: "Dynasty One", scoring_settings: { rec: 0.5, rec_yd: 0.1, bonus_rec_te: 0 } }] as unknown as SleeperLeague[];
const PLAYERS = {
  "1": { full_name: "Travis Kelce", team: "KC", position: "TE" },
  // Off the week's list (a season-ending injury): his role can still be called.
  "8": { full_name: "Long Injured", team: "KC", position: "TE" },
} as unknown as Record<string, SleeperPlayer>;

function renderHub() {
  render(<ProjectionsHub leagues={LEAGUES} allLeagueData={[{ leagueId: "L1", roster: { players: ["1"] } as never }]} players={PLAYERS} />);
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
    expect((await screen.findAllByText("Model (retro)")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("RotoWire (Sleeper)").length).toBeGreaterThan(0);
    // Stage 11: the full report card's sections.
    expect(screen.getByRole("region", { name: "Ranges" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Calibration" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Rookies vs veterans" })).toBeTruthy();
  });

  it("makes a call on a player for the week ahead (stage 11), badges it, and opens his player page", async () => {
    renderHub();
    fireEvent.click(await screen.findByRole("row", { name: /Kelce Travis/ }));
    expect(await screen.findByText("Your call, week 13")).toBeTruthy();
    expect(await screen.findByRole("option", { name: "Long Injured (not on this week's list)" })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Sits" }));
    fireEvent.change(screen.getByLabelText("Why"), { target: { value: "ankle" } });
    fireEvent.click(screen.getByRole("button", { name: "Save call" }));
    await waitFor(() => expect(h.db.projection_player_calls).toEqual([expect.objectContaining({ week: 13, player_gsis: "g1", play: "sits", note: "ankle", team: "KC" })]));
    // The badge on his row, and the call waiting for the next save.
    await waitFor(() => expect(within(screen.getByRole("row", { name: /Kelce Travis/ })).getByText("sits")).toBeTruthy());
    // (The fixture's save is dated ahead of the clock, so the call reads as in it; a real call after a save is waiting.)
    expect(screen.getByText(/^(waiting for the next save|in the latest save)$/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Player page/ }));
    expect(await screen.findByRole("button", { name: "← Back to players" })).toBeTruthy();
    // His graded week 12: real 18.5 (7 + 8 + 3.5 TE bonus), the retro model 16.0 (6 + 7 + 3).
    const season = await screen.findByRole("region", { name: "Season, week by week" });
    await waitFor(() => expect(within(season).getAllByRole("cell").map((c) => c.textContent)).toEqual(expect.arrayContaining(["18.5"])));
    expect(within(season).getAllByRole("cell").some((c) => c.textContent?.startsWith("16.0"))).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "← Back to players" }));
    expect(await screen.findByRole("row", { name: /Kelce Travis/ })).toBeTruthy();
  });

  it("lists the week's outliers on their own tab, in the report card's scoring, and a graded week's", async () => {
    renderHub();
    await screen.findByRole("row", { name: /Kelce Travis/ });
    fireEvent.click(screen.getByRole("tab", { name: "Outliers" }));
    // The model 19.0 (6 + 7 + 3 + 3 TE bonus) against the consensus 15.4: 3.6 apart.
    const row = await screen.findByRole("row", { name: /Kelce Travis/ }, { timeout: 5000 });
    expect(within(row).getAllByRole("cell").map((c) => c.textContent).slice(1, 4)).toEqual(["19.0", "15.4", "+3.6"]);
    expect(screen.queryByLabelText("Scoring")).toBeNull();
    // Week 12 is graded: the retro model within 3 of the consensus on both players.
    fireEvent.change(screen.getByLabelText("Week"), { target: { value: "12" } });
    expect(await screen.findByText("No outliers this week.")).toBeTruthy();
    expect(screen.getByText(/A practice round: week 12/)).toBeTruthy();
  });

  it("opens the model rules", async () => {
    renderHub();
    fireEvent.click(await screen.findByRole("button", { name: "Model rules" }));
    // The dialog is loaded when first opened (~70 KB of model files): more than the default second on a busy machine.
    expect(await screen.findByRole("dialog", { name: "Projection model rules" }, { timeout: 5000 })).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Team layer/ }));
    expect(screen.getByText("Coefficients, + Vegas (per standard deviation of the input)")).toBeTruthy();
  });

  it("keeps its tab for the visit (site revamp R16)", async () => {
    renderHub();
    fireEvent.click(await screen.findByRole("tab", { name: "Play-callers" }));
    cleanup();
    renderHub();
    expect(screen.getByRole("tab", { name: "Play-callers" }).getAttribute("aria-selected")).toBe("true");
  });

  it("says so before migration 113 is applied", async () => {
    h.missing.add("projection_model_runs");
    h.missing.add("projection_week_grades");
    renderHub();
    expect(await screen.findByText(/Migration 113 isn/)).toBeTruthy();
  });
});
