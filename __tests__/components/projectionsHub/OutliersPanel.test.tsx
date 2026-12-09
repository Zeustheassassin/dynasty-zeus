// @vitest-environment jsdom
// The Projections Hub's Outliers tab (2026-12-09): a week ahead's widest gaps, a graded week with whose line was
// closer, the season's tally (live weeks apart from the earlier ones, what it says once a group is clear, a week
// opening its list), and the weeks left against Sleeper's weekly projections.
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import type { HubPlayer, WeekGrade } from "@/lib/projections/hubRows";
import type { RosRow } from "@/lib/projections/outlook";
import type { CompactGradeRow } from "@/lib/projections/weekFinals";
import type { WeekData } from "@/hooks/useProjectionsHub";
import type { OutlookData } from "@/hooks/useOutlook";
import type { WeeklyProjectionWeek } from "@/lib/helpers/weeklyProjections";

const store = vi.hoisted(() => ({ range: vi.fn(async (_season: string, _weeks: readonly number[]): Promise<Record<number, unknown>> => ({})) }));
vi.mock("@/lib/weeklyProjectionsStore", () => ({ getWeeklyProjectionsRange: store.range }));

import OutliersPanel from "@/components/projectionsHub/OutliersPanel";

const yards = (pts: number) => ({ rec_yd: pts * 10 });
function hub(id: string, name: string, model: number, consensus: number, pPlay = 1): HubPlayer {
  return {
    sleeperId: id, gsis: `g${id}`, name, pos: "WR", team: "KC", opponent: "LV", gameId: "g", kickoffAt: null, tier: 1, vegas: true, pffBehind: false, pPlay, calls: null,
    lines: { model: { stats: yards(model), fpts: null }, sleeper: { stats: yards(consensus), fpts: null } },
  };
}
const aheadWeek: WeekData = {
  week: 14, mode: "ahead", run: null, ruledOut: [], outsideTakenAt: null,
  players: [hub("1", "Low Star", 15, 22), hub("2", "High Fill-in", 11, 7, 0.7), hub("3", "Agreed On", 10, 11)],
};
const row = (id: string, name: string, p: Record<string, number>, a: number, played = true): CompactGradeRow => ({ id, name, pos: "WR", played, a, p });
const liveGrade: WeekGrade = { week: 13, rows: [
  row("1", "Low Star", { blend: 17, model: 12.5 }, 19), row("2", "High Fill-in", { blend: 8, model: 12 }, 11), row("4", "Sat Out", { blend: 1, model: 4.5 }, 0, false),
] };
// Twenty outliers the model had 4 under the consensus, the real points on the consensus's line but for a point of noise.
const retroGrade: WeekGrade = { week: 5, rows: Array.from({ length: 20 }, (_, i) => row(`r${i}`, `Retro ${i}`, { blend: 16, model_retro: 12 }, 16 + (i % 2 ? 1 : -1))) };
const finishedWeek: WeekData = { week: 13, mode: "finished", run: null, ruledOut: [], outsideTakenAt: null, players: [] };

const noRos: OutlookData<RosRow> = { run: null, rows: [], loading: false, missing: false, error: null };
const rosRow = (id: string, name: string, pts: number, p = 0.9): RosRow => ({
  gsis: `g${id}`, sleeperId: id, name, pos: "WR", team: "KC", played: null, weeks: [14, 15].map((w) => ({ w, opp: "LV", p, st: yards(pts) })),
});
const ros: OutlookData<RosRow> = {
  run: { season: 2026, week: 14, taken_at: "2026-12-09T12:50:00Z", info: {} }, rows: [rosRow("1", "Low Star", 15), rosRow("3", "Agreed On", 10)], loading: false, missing: false, error: null,
};

function props(over: Partial<React.ComponentProps<typeof OutliersPanel>> = {}): React.ComponentProps<typeof OutliersPanel> {
  return {
    season: 2026, week: 14, weekData: aheadWeek, grades: [retroGrade, liveGrade], restOfSeason: noRos, names: new Map(), myPlayers: new Set(["2"]),
    onOpenPlayer: vi.fn(), onPickWeek: vi.fn(), ...over,
  };
}

afterEach(() => { cleanup(); vi.clearAllMocks(); window.localStorage.clear(); });

describe("OutliersPanel", () => {
  it("lists a week ahead's widest gaps, filters by lean, and opens a player's page", () => {
    const p = props();
    render(<OutliersPanel {...p} />);
    expect(screen.getByRole("status").textContent).toMatch(/Week 14: 2 players 3\+ points apart/);
    const body = screen.getAllByRole("row").slice(1);
    expect(body).toHaveLength(2);
    expect(within(body[0]).getAllByRole("cell").map((c) => c.textContent)).toEqual([expect.stringContaining("Low Star"), "15.0", "22.0", "−7.0", "100%"]);
    expect(within(body[1]).getAllByRole("cell").map((c) => c.textContent)).toEqual([expect.stringContaining("High Fill-in"), "11.0", "7.0", "+4.0", "70%"]);
    expect(screen.queryByText("Agreed On")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Model higher 1" }));
    expect(screen.getAllByRole("row").slice(1)).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "High Fill-in" }));
    expect(p.onOpenPlayer).toHaveBeenCalledWith("2");
  });

  it("grades a finished week: whose line was closer, and the outlier who didn't play", () => {
    render(<OutliersPanel {...props({ week: 13, weekData: finishedWeek })} />);
    expect(screen.getByText("model lower on 1, higher on 2 · 1 didn't play")).toBeTruthy();
    // One each: the consensus closer on the star, the model on the fill-in.
    expect(screen.getByText("1–1")).toBeTruthy();
    const byName = (name: string) => within(screen.getByRole("row", { name: new RegExp(name) })).getAllByRole("cell").map((c) => c.textContent);
    expect(byName("Low Star").slice(1)).toEqual(["12.5", "17.0", "−4.5", "19.0", "Consensus"]);
    expect(byName("High Fill-in").slice(4)).toEqual(["11.0", "Model"]);
    expect(byName("Sat Out").slice(4)).toEqual(["Didn't play", "–"]);
  });

  it("waits for the picked week's read", () => {
    render(<OutliersPanel {...props({ week: 13, weekData: aheadWeek })} />);
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("tallies the season: live weeks are the record, the whole season adds the retro weeks and says what is clear", () => {
    const p = props();
    render(<OutliersPanel {...p} />);
    fireEvent.click(screen.getByRole("button", { name: "Season tally" }));
    // One live week, two graded outliers: nothing is clear yet.
    expect(screen.getByRole("button", { name: "Live weeks (1)" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText(/Nothing is clear yet/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Whole season (2)" }));
    expect(screen.getByText(/read on its retro line/)).toBeTruthy();
    expect(screen.getByText(/^Top players, model lower: over 21 graded, the real points landed 102% of the way/).textContent).toMatch(/The consensus's level was nearer/);
    const tally = screen.getByRole("table", { name: /by which way the model leaned/ });
    const lower = within(tally).getByRole("row", { name: /^All, model lower/ });
    expect(within(lower).getAllByRole("cell")[1].textContent).toBe("21");
    expect(within(lower).getAllByRole("cell")[9].textContent).toBe("The consensus");

    fireEvent.click(screen.getByRole("button", { name: /^Week 5/ }));
    expect(p.onPickWeek).toHaveBeenCalledWith(5);
    expect(screen.getByRole("button", { name: "Week 14" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("falls back to the whole season until a live week is graded", () => {
    render(<OutliersPanel {...props({ grades: [retroGrade] })} />);
    fireEvent.click(screen.getByRole("button", { name: "Season tally" }));
    expect(screen.getByRole("button", { name: "Whole season (1)" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Live weeks (none yet)" }));
    expect(screen.getByText(/No live week has been graded yet/)).toBeTruthy();
  });

  it("compares the weeks left with Sleeper's weekly projections, read only when the view opens", async () => {
    const week = (lines: Record<string, number>): WeeklyProjectionWeek => Object.fromEntries(Object.entries(lines).map(([id, pts]) => [id, { position: "WR", stats: yards(pts) }]));
    store.range.mockResolvedValueOnce({ 14: week({ "1": 22, "3": 11 }) });
    render(<OutliersPanel {...props({ restOfSeason: ros })} />);
    expect(store.range).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Weeks left" }));
    expect(await screen.findByText(/Week 14: the model's rest-of-season save/)).toBeTruthy();
    expect(store.range).toHaveBeenCalledWith("2026", [14, 15]);
    expect(screen.getByText(/Week 15 didn't load from Sleeper and is left out/)).toBeTruthy();
    const body = screen.getAllByRole("row").slice(1);
    expect(body).toHaveLength(1);
    expect(within(body[0]).getAllByRole("cell").map((c) => c.textContent)).toEqual([expect.stringContaining("Low Star"), "15.0", "22.0", "−7.0", "0.9 v 1"]);
  });

  it("says so when Sleeper's projections or the rest-of-season save can't be read", async () => {
    const { rerender } = render(<OutliersPanel {...props({ restOfSeason: ros })} />);
    fireEvent.click(screen.getByRole("button", { name: "Weeks left" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Couldn't read Sleeper's weekly projections/);
    rerender(<OutliersPanel {...props({ restOfSeason: noRos })} />);
    expect(screen.getByText(/No week is left to compare/)).toBeTruthy();
    rerender(<OutliersPanel {...props({ restOfSeason: { ...noRos, missing: true } })} />);
    expect(screen.getByText(/Migration 120 isn't applied yet/)).toBeTruthy();
  });
});
