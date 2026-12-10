// @vitest-environment jsdom
// The Projections Hub's stage-14 tabs: Rest of season (the league's numbers, the finish odds once simulated, a
// row's weeks), Next season (the per-game line, the reasons, the age curves), and the Reception Perception import
// (preview before saving, then only the new and changed rows saved).
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import { computeLeagueFpts, DEFAULT_SCORING } from "@/lib/helpers/scoring";
import type { NextSeasonRow, RosRow } from "@/lib/projections/outlook";
import type { OutlookData } from "@/hooks/useOutlook";
import type { RpDbRow } from "@/lib/projections/receptionPerception";
import type { SleeperPlayer } from "@/lib/types";

const rp = vi.hoisted(() => ({
  state: { saved: { rows: [] as unknown[], updatedAt: null as string | null }, gsisOf: new Map<string, string>(), missing: false, error: null as string | null },
  save: vi.fn(async (_rows: readonly unknown[]): Promise<string | null> => null),
}));
vi.mock("@/hooks/useReceptionPerception", () => ({ useReceptionPerception: () => ({ ...rp.state, save: rp.save }) }));

import RestOfSeasonPanel from "@/components/projectionsHub/RestOfSeasonPanel";
import NextSeasonPanel from "@/components/projectionsHub/NextSeasonPanel";
import ReceptionPerceptionPanel from "@/components/projectionsHub/ReceptionPerceptionPanel";

const WR = { rec_tgt: 8, rec: 5, rec_yd: 70, rec_td: 0.5 };
const wrPts = computeLeagueFpts(WR, DEFAULT_SCORING, "WR");
const times = (st: Record<string, number>, k: number) => Object.fromEntries(Object.entries(st).map(([key, v]) => [key, v * k]));
const ros = (gsis: string, name: string, k: number): RosRow => ({
  gsis, sleeperId: `s-${gsis}`, name, pos: "WR", team: "KC",
  weeks: [14, 15, 16].map((w) => ({ w, opp: w === 15 ? "DEN" : "LV", p: 0.9, st: times(WR, k), mu: w === 15 ? 1.1 : 1 })),
  played: { g: 12, st: times(WR, 12 * k) },
});
const run = { season: 2026, week: 14, taken_at: "2026-12-01T12:55:00Z", info: { through: 12 } };
const loaded = <T,>(rows: T[]): OutlookData<T> => ({ run, rows, loading: false, missing: false, error: null });

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("RestOfSeasonPanel", () => {
  const rows = [ros("a", "Alpha Receiver", 1.5), ros("b", "Bravo Receiver", 1)];
  const props = { scoring: DEFAULT_SCORING, scoringLabel: "PPR, TE +0.5", myPlayers: new Set(["s-b"]), onOpenPlayer: vi.fn() };

  it("shows each player's games, points to come, playoff weeks and schedule, best first", async () => {
    render(<RestOfSeasonPanel data={loaded(rows)} {...props} />);
    expect(screen.getByText(/as of week 14/)).toBeTruthy();
    expect(screen.getByText(/the season so far counts weeks 1–12/)).toBeTruthy();
    const body = screen.getAllByRole("row").slice(1);
    expect(within(body[0]).getByText("Alpha Receiver")).toBeTruthy();
    const cells = within(body[0]).getAllByRole("cell").map((c) => c.textContent);
    expect(cells[1]).toBe("2.7");
    expect(cells[2]).toBe((1.5 * wrPts).toFixed(1));
    expect(cells[3]).toBe((2.7 * 1.5 * wrPts).toFixed(0));
    expect(cells[4]).toBe((1.8 * 1.5 * wrPts).toFixed(0));
    expect(cells[5]).toBe((3 / (2 + 1 / 1.1)).toFixed(2));
    // The finish odds arrive after the table paints.
    await waitFor(() => expect(within(screen.getAllByRole("row")[1]).getAllByRole("cell")[7].textContent).toBe("WR1"));
    expect(within(screen.getAllByRole("row")[1]).getAllByRole("cell")[8].textContent).toBe("100%");
  });

  it("opens a row's weeks and filters to my players", async () => {
    render(<RestOfSeasonPanel data={loaded(rows)} {...props} />);
    fireEvent.click(screen.getAllByRole("row")[1]);
    expect(screen.getByText("Week 15")).toBeTruthy();
    expect(screen.getByText("vs DEN")).toBeTruthy();
    expect(screen.getByText("×1.10")).toBeTruthy();
    expect(screen.getByText(/So far: \d+ points in 12 games/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText("My players"));
    expect(screen.queryByText("Alpha Receiver")).toBeNull();
    expect(screen.getByText("Bravo Receiver")).toBeTruthy();
    fireEvent.click(screen.getByText("Bravo Receiver"));
    expect(props.onOpenPlayer).toHaveBeenCalledWith("s-b");
  });

  it("says what's missing: the migration, a failed read, no save yet", () => {
    const { rerender } = render(<RestOfSeasonPanel data={{ run: null, rows: [], loading: false, missing: true, error: null }} {...props} />);
    expect(screen.getByText(/Migration 120 isn't applied yet/)).toBeTruthy();
    rerender(<RestOfSeasonPanel data={{ run: null, rows: [], loading: false, missing: false, error: "boom" }} {...props} />);
    expect(screen.getByText(/Couldn't read the rest-of-season save: boom/)).toBeTruthy();
    rerender(<RestOfSeasonPanel data={{ run: null, rows: [], loading: false, missing: false, error: null }} {...props} />);
    expect(screen.getByText(/hasn't saved the rest of the season yet/)).toBeTruthy();
  });
});

describe("NextSeasonPanel", () => {
  const row = (gsis: string, name: string, k: number, age: number): NextSeasonRow => ({
    gsis, sleeperId: `s-${gsis}`, name, pos: "WR", team: "KC", age, games: 15, st: times(WR, k), base: WR, baseGames: 11,
    why: ["This season: 14.5 points a game over 11 games", `Age ${age} next September`],
  });
  const props = { season: 2026, scoring: DEFAULT_SCORING, scoringLabel: "PPR, TE +0.5", myPlayers: new Set<string>(), onOpenPlayer: vi.fn() };

  it("shows next season's line next to this season's, and why", () => {
    render(<NextSeasonPanel data={loaded([row("a", "Alpha Receiver", 0.8, 31), row("b", "Bravo Receiver", 1.2, 23)])} {...props} />);
    expect(screen.getByText(/2027, saved/)).toBeTruthy();
    const body = screen.getAllByRole("row").slice(1);
    expect(within(body[0]).getByText("Bravo Receiver")).toBeTruthy();
    const cells = within(body[0]).getAllByRole("cell").map((c) => c.textContent);
    expect(cells[1]).toBe("23");
    expect(cells[3]).toBe((1.2 * wrPts).toFixed(1));
    expect(cells[4]).toBe(`+${(0.2 * wrPts).toFixed(1)}`);
    expect(cells[5]).toBe("15.0");
    expect(cells[6]).toBe((15 * 1.2 * wrPts).toFixed(0));
    fireEvent.click(body[0]);
    expect(screen.getByText("Age 23 next September")).toBeTruthy();
    expect(screen.getByText(/Per game next season: 9\.6 targets/)).toBeTruthy();
  });

  it("says where the rookies are until their draft is in", () => {
    render(<NextSeasonPanel data={loaded([row("a", "Alpha Receiver", 1, 27)])} {...props} />);
    expect(screen.getByText(/The 2027 rookies join once their draft is in/)).toBeTruthy();
    expect(screen.queryByLabelText("Rookies")).toBeNull();
  });

  it("tags a rookie with his pick, shows his range, hit chance and years 2–3, and filters to rookies (stage 16)", () => {
    const rookie: NextSeasonRow = {
      gsis: "rookie:9001", sleeperId: "9001", name: "Arch Runner", pos: "WR", team: "KC", age: 21.6, games: 14, st: WR, base: {}, baseGames: 0,
      why: ["Pick 12 of the 2027 draft", "Hit chance 46%: a top-24 WR season by points a game within three years"],
      rookie: { classYear: 2027, pick: 12, hit: 0.46, hitCut: 24, range: [0.6, 0.95, 1.4], later: [{ mult: 1.1, games: 13 }, { mult: 1.2, games: 12.5 }] },
    };
    render(<NextSeasonPanel data={loaded([row("a", "Alpha Receiver", 1.2, 27), rookie])} {...props} />);
    expect(screen.getByText(/The 2027 rookies are in \(1\)/)).toBeTruthy();
    const body = screen.getAllByRole("row").slice(1);
    const cells = within(body[1]).getAllByRole("cell").map((c) => c.textContent);
    expect(within(body[1]).getByText("Rookie · #12")).toBeTruthy();
    // No season behind him: nothing to compare with.
    expect(cells[2]).toBe("–");
    expect(cells[4]).toBe("–");
    expect(cells[3]).toBe(wrPts.toFixed(1));
    expect(cells[6]).toBe((14 * wrPts).toFixed(0));
    fireEvent.click(body[1]);
    expect(screen.getByText("Pick 12 of the 2027 draft")).toBeTruthy();
    expect(screen.getByText(new RegExp(`With this scoring: ${(0.6 * wrPts).toFixed(1)} to ${(1.4 * wrPts).toFixed(1)} points a game`))).toBeTruthy();
    expect(screen.getByText(new RegExp(`year 2: ${(1.1 * wrPts).toFixed(1)} a game over 13.0 games`))).toBeTruthy();
    expect(screen.queryByText(/^This season:/)).toBeNull();
    fireEvent.click(screen.getByLabelText("Rookies"));
    expect(screen.getAllByRole("row").slice(1).filter((r) => within(r).queryByText("Alpha Receiver"))).toHaveLength(0);
    expect(screen.getByText("Arch Runner")).toBeTruthy();
  });

  it("marks a projected pick and an undrafted rookie", () => {
    const base = { sleeperId: null, pos: "WR" as const, team: null, age: null, games: 3, st: WR, base: {}, baseGames: 0, why: [] };
    const info = { classYear: 2027, hit: 0.02, hitCut: 24, range: [0.3, 0.7, 1.4] as [number, number, number], later: [] };
    render(<NextSeasonPanel data={loaded([
      { ...base, gsis: "rookie:2027:a", name: "Projected One", rookie: { ...info, pick: 40, projected: true } },
      { ...base, gsis: "rookie:2027:b", name: "Undrafted One", rookie: { ...info, pick: null } },
    ])} {...props} />);
    expect(screen.getByText("Rookie · proj #40")).toBeTruthy();
    expect(screen.getByText("Rookie · UDFA")).toBeTruthy();
  });

  it("tags a veteran who lost the season, with nothing to compare his line with (startup draft plan M1)", () => {
    const lost: NextSeasonRow = {
      ...row("l", "Lost Receiver", 0.7, 28), base: {}, baseGames: 0, lost: true, hurt: true, prev: { ppg: 14.5, games: 16 },
      why: ["This season: no game played, on injured reserve", "Last season: 14.5 a game over 16 games: his line is read from it, a year on"],
    };
    render(<NextSeasonPanel data={loaded([row("a", "Alpha Receiver", 1.2, 27), lost])} {...props} />);
    expect(screen.getByText(/one on injured reserve with fewer is read from 2025, marked Lost season/)).toBeTruthy();
    const body = screen.getAllByRole("row").slice(1);
    const tag = within(body[1]).getByText("Lost season");
    expect(tag.getAttribute("title")).toMatch(/On injured reserve with no game this season: his line is read from last season \(14\.5 a game over 16 games, default scoring\), a year on\./);
    const cells = within(body[1]).getAllByRole("cell").map((c) => c.textContent);
    // This season as he played it; no change to show against a season he didn't play.
    expect(cells[2]).toBe("0.0 · 0 g");
    expect(cells[3]).toBe((0.7 * wrPts).toFixed(1));
    expect(cells[4]).toBe("–");
    fireEvent.click(body[1]);
    expect(screen.getByText("This season: no game played, on injured reserve")).toBeTruthy();
    expect(screen.queryByText(/^This season:\s*$/)).toBeNull();
    // A healthy veteran isn't tagged.
    expect(within(body[0]).queryByText("Lost season")).toBeNull();
    expect(within(body[0]).getAllByRole("cell")[4].textContent).toBe(`+${(0.2 * wrPts).toFixed(1)}`);
  });

  it("shows the fitted age curves", () => {
    render(<NextSeasonPanel data={loaded([row("a", "Alpha Receiver", 1, 27)])} {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /The fitted age curves/ }));
    expect(screen.getByText(/What the same season is worth next year at each age/)).toBeTruthy();
    expect(screen.getAllByText("1.00").length).toBeGreaterThanOrEqual(4);
  });
});

describe("ReceptionPerceptionPanel", () => {
  const ALIGN = `"Player","Year","Snaps","Outside%","LWide%","RWide%","Slot%","Backfield%","Off LOS%","On LOS%"`;
  const align = (name: string, year: number, outside: number, onLos: number) => `"${name}","${year}","400","${outside}","${outside / 2}","${outside / 2}","${100 - outside}","0.0","${100 - onLos}","${onLos}"`;
  const file = (text: string) => { const f = new File([text], "Alignment Data.csv", { type: "text/csv" }); return Object.assign(f, { text: async () => text }); };
  const players = { "s-al": { full_name: "Al Outside", position: "WR", years_exp: 3 }, "s-sam": { full_name: "Sam Slot", position: "WR", years_exp: 1 } } as unknown as Record<string, SleeperPlayer>;
  const pick = (text: string) => fireEvent.change(screen.getByLabelText("Reception Perception CSV files"), { target: { files: [file(text)] } });

  beforeEach(() => {
    rp.state.saved = { rows: [], updatedAt: null };
    rp.state.gsisOf = new Map([["s-al", "g-al"]]);
    rp.state.missing = false;
  });

  it("previews an import, names who it couldn't match, and saves on Save", async () => {
    render(<ReceptionPerceptionPanel season={2026} players={players} onOpenPlayer={vi.fn()} />);
    expect(screen.getByText("Nothing saved yet.")).toBeTruthy();
    pick([ALIGN, align("Al Outside", 2025, 90, 88), align("Sam Slot", 2025, 20, 10), align("Old Timer", 2015, 80, 50)].join("\n"));
    expect(await screen.findByText("What this import would do")).toBeTruthy();
    expect(screen.getByText("3 new")).toBeTruthy();
    expect(screen.getByText(/Not matched to a Sleeper player \(1; saved by name, without an id\): Old Timer \(2015\)/)).toBeTruthy();
    expect(screen.getByText("Route Percentage: not among the files")).toBeTruthy();
    expect(rp.save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save 3 player-seasons" }));
    await waitFor(() => expect(rp.save).toHaveBeenCalledTimes(1));
    const saved = rp.save.mock.calls[0][0] as RpDbRow[];
    const byName = new Map(saved.map((r) => [r.player_name, r]));
    expect(byName.size).toBe(3);
    expect(byName.get("Al Outside")).toMatchObject({ sleeper_id: "s-al", gsis_id: "g-al", season: 2025, role: expect.stringMatching(/^[XZ]/) });
    expect(byName.get("Sam Slot")).toMatchObject({ sleeper_id: "s-sam", gsis_id: null, role: expect.stringMatching(/^Slot/) });
    expect(byName.get("Old Timer")).toMatchObject({ sleeper_id: null, gsis_id: null, season: 2015 });
    expect(await screen.findByText("Saved 3 player-seasons.")).toBeTruthy();
  });

  it("saves nothing when the files match what's saved, and lists the saved receivers with their role", async () => {
    render(<ReceptionPerceptionPanel season={2026} players={players} onOpenPlayer={vi.fn()} />);
    const text = [ALIGN, align("Al Outside", 2025, 90, 88), align("Sam Slot", 2025, 20, 10)].join("\n");
    pick(text);
    fireEvent.click(await screen.findByRole("button", { name: "Save 2 player-seasons" }));
    await waitFor(() => expect(rp.save).toHaveBeenCalledTimes(1));
    cleanup();
    // What came back from the database: the same rows, their JSON keys in another order.
    const reorder = (v: unknown): unknown => (Array.isArray(v) ? v.map(reorder) : v && typeof v === "object"
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).reverse().map(([k, x]) => [k, reorder(x)])) : v);
    rp.state.saved = { rows: (rp.save.mock.calls[0][0] as RpDbRow[]).map((r) => reorder(r)), updatedAt: "2026-12-01T13:00:00Z" };
    render(<ReceptionPerceptionPanel season={2026} players={players} onOpenPlayer={vi.fn()} />);
    expect(screen.getByText(/Saved now: 2 player-seasons, 2025–2025/)).toBeTruthy();
    const table = screen.getAllByRole("row").slice(1);
    expect(within(table[0]).getByText("Al Outside")).toBeTruthy();
    expect(table.some((r) => within(r).queryByText("Sam Slot") && within(r).queryByText("Slot"))).toBe(true);
    pick(text);
    expect(await screen.findByRole("button", { name: "Nothing to save" })).toBeTruthy();
    expect(screen.getByText(/0 new/)).toBeTruthy();
  });

  it("asks for migration 119 when the table isn't there", () => {
    rp.state.missing = true;
    render(<ReceptionPerceptionPanel season={2026} players={players} onOpenPlayer={vi.fn()} />);
    expect(screen.getByText(/Migration 119 isn't applied yet/)).toBeTruthy();
  });
});
