// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import type { Prospect } from "@/lib/types";
import { seasonPool } from "@/lib/scouting/reportCard";

// The NFL report card tab (prediction model stage 18): the hook's seasons are faked; the grading is the real module.

const load = vi.hoisted(() => ({ current: { data: null as unknown, loading: false, missing: false, error: null as string | null } }));
vi.mock("@/hooks/useScoutingReportCard", () => ({ useScoutingReportCard: () => load.current }));
vi.mock("@/lib/supabaseclient", () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));

import ReportCardTab from "@/components/scouting/stats/ReportCardTab";

afterEach(cleanup);

const prospect = (id: string, name: string, over: Partial<Prospect>): Prospect => ({
  id, user_id: "u", name, position: "WR", draft_class_year: 2026, birthday: null, draft_round: 1, draft_pick: 10, draft_team: "DET",
  overall_rank: 1, personal_rank: 1, pre_draft_grade: 86, post_draft_grade: null, ae_score_lock: null, sleeper_id: id,
  board_scores: { dynasty: 1, plus: 2, sample: { n: 1, share: 1, tier: "full" }, weights: { age: 1, size: 1, draft: 2 }, saved_at: "" },
  ...over,
} as unknown as Prospect);

const prospects = [
  prospect("a", "Alpha Early", { draft_pick: 8, overall_rank: 2, board_scores: { dynasty: 0.2, plus: 2, sample: { n: 1, share: 1, tier: "full" }, weights: { age: 1, size: 1, draft: 2 }, saved_at: "" } }),
  prospect("b", "Bravo Late", { draft_pick: 120, draft_round: 4, overall_rank: 1 }),
  prospect("c", "Charlie Free", { draft_round: 8, draft_pick: null, overall_rank: 3, sleeper_id: null }),
];

describe("ReportCardTab", () => {
  it("says to run the migration when the season read isn't there", () => {
    load.current = { data: null, loading: false, missing: true, error: null };
    render(<ReportCardTab prospects={prospects} />);
    expect(screen.getByText(/121_scouting_report_card\.sql/)).toBeTruthy();
  });

  it("grades the class: status, the score table, the players, and the drafted-only switch", () => {
    const pool = seasonPool(2026, [
      { sleeper_id: "a", position: "WR", games: 12, last_week: 13, stats: { rec: 40, rec_yd: 400 } },
      { sleeper_id: "b", position: "WR", games: 12, last_week: 13, stats: { rec: 70, rec_yd: 900 } },
    ]);
    load.current = { data: { pools: new Map([[2026, pool]]), tiers: { "2026_b": "starter" } }, loading: false, missing: false, error: null };
    const onSelect = vi.fn();
    render(<ReportCardTab prospects={prospects} onSelectProspect={onSelect} />);
    expect(screen.getByText(/2026 class · Year 1 of 3, through week 13: provisional/)).toBeTruthy();
    expect(screen.getByText(/no draft-eve record/)).toBeTruthy();
    expect(screen.getByText("Your Dynasty Score")).toBeTruthy();
    expect(screen.getByText("NFL draft order")).toBeTruthy();
    expect(screen.getAllByText("Bravo Late").length).toBeGreaterThan(0);
    expect(screen.getByText("no link")).toBeTruthy();
    expect(screen.getByTitle("Starter")).toBeTruthy(); // Draft History's tier for Bravo
    fireEvent.click(screen.getAllByText("Bravo Late")[0]);
    expect(onSelect).toHaveBeenCalledWith(prospects[1]);
    fireEvent.click(screen.getByLabelText("Drafted players only"));
    expect(screen.queryByText("Charlie Free")).toBeNull();
  });
});
