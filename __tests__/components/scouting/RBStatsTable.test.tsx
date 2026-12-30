// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import StatsTableShell from "@/components/scouting/stats/StatsTableShell";
import { RB_STAT_COLS, buildRBStatRows } from "@/components/scouting/stats/RBStatsTable";
import type { Prospect, RBPlay, ScoutingGame } from "@/lib/types";

// The RB table's Run Splits (the user, 2026-12-30): success rate beside yards per carry for zone, man / gap,
// inside and outside runs, the prospect report's numbers, shown from 15 carries in the split.

afterEach(() => { cleanup(); window.localStorage.clear(); });
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });

const prospect = (id: string): Prospect => ({ id, name: `Back ${id}`, position: "RB", draft_class_year: 2027 } as unknown as Prospect);
const game = (id: string): ScoutingGame => ({ id: `${id}-g0`, prospect_id: id, count_in_sample: true } as unknown as ScoutingGame);
let seq = 0;
const run = (id: string, run_type: RBPlay["run_type"], success: boolean, yards: number | null): RBPlay => ({
  id: `p${seq++}`, game_id: `${id}-g0`, formation: "gun", run_type, success, loaded_box: false, run_stuff: false, targeted: false, yards,
} as unknown as RBPlay);
const times = <T,>(n: number, of: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => of(i));

// a: 20 zone carries (12 won) for 100 yards, 5 of them with no line; 4 gap carries.
// b: 40 zone carries (10 won) for 400 yards.
const PLAYS: RBPlay[] = [
  ...times(15, (i) => run("a", i % 2 ? "inside_zone" : "outside_zone", i < 9, i < 10 ? 10 : 0)),
  ...times(5, (i) => run("a", "inside_zone", i < 3, null)),
  ...times(4, () => run("a", "outside_man_gap", true, 20)),
  ...times(40, (i) => run("b", "outside_zone", i < 10, 10)),
];
const rows = () => buildRBStatRows([prospect("a"), prospect("b")], [game("a"), game("b")], PLAYS);

describe("RB stats: Run Splits", () => {
  it("gives each split's success rate, yards per carry and carries", () => {
    const [a, b] = rows();
    expect(a).toMatchObject({ sp_zone_pct: 60, sp_zone_won: 12, sp_zone_n: 20, sp_zone_ypc: 6.7, sp_zone_yn: 15 });
    expect(b).toMatchObject({ sp_zone_pct: 25, sp_zone_n: 40, sp_zone_ypc: 10, sp_zone_yn: 40, sp_out_pct: 25, sp_out_ypc: 10 });
    // b ran nothing inside or man / gap.
    expect(b).toMatchObject({ sp_in_pct: null, sp_in_ypc: null, sp_in_n: 0, sp_gap_n: 0 });
  });

  it("shows a rate from 15 carries in the split only, the count always", () => {
    const [a] = rows();
    // 4 man / gap carries, all won for 20 yards each: not shown, so they can't top the column.
    expect(a).toMatchObject({ sp_gap_pct: null, sp_gap_ypc: null, sp_gap_n: 4 });
    // 12 inside carries and 12 outside: under the bar too.
    expect(a).toMatchObject({ sp_in_n: 12, sp_in_pct: null });
    expect(a).toMatchObject({ sp_out_n: 12, sp_out_pct: null });
  });

  it("sits in the Core view before the single run types, success then yards then carries", () => {
    const keys = RB_STAT_COLS.filter((c) => c.group === "Run Splits").map((c) => c.key);
    expect(keys).toEqual([
      "sp_zone_pct", "sp_gap_pct", "sp_in_pct", "sp_out_pct", "sp_zone_ypc", "sp_gap_ypc", "sp_in_ypc", "sp_out_ypc", "sp_zone_n", "sp_gap_n", "sp_in_n", "sp_out_n",
    ]);
    const first = (group: string) => RB_STAT_COLS.findIndex((c) => c.group === group);
    expect(first("SRAE Breakdown")).toBeLessThan(first("Run Splits"));
    expect(first("Run Splits")).toBeLessThan(first("By Run Type"));
    expect(new Set(RB_STAT_COLS.map((c) => c.key)).size).toBe(RB_STAT_COLS.length);
  });

  it("reads the League row as all yards over all carries, not the mean of each back's average", () => {
    const cols = RB_STAT_COLS.filter((c) => c.key === "name" || c.key === "sp_zone_pct" || c.key === "sp_zone_ypc");
    render(<StatsTableShell tableId="rb-splits" cols={cols} rows={rows()} />);
    const footer = screen.getAllByRole("row").find((r) => r.textContent?.startsWith("League"))!;
    // Success: 22 of 60 = 36.7% (the mean of 60 and 25 would be 42.5). Yards: (6.7 x 15 + 10 x 40) / 55 = 9.1 (the mean, 8.3).
    expect(footer.textContent).toContain("36.7");
    expect(footer.textContent).toContain("9.1");
    expect(footer.textContent).not.toContain("8.3");
  });
});
