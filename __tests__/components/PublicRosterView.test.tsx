// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";

// The public roster page (/roster/{leagueId}/{rosterId}) prices its league from the model's next-season lines, read
// without a login from /api/next-season-lines, by the call the app makes for the league on screen (league values
// alignment V3, 2026-12-07). Until then a shared roster showed the flat per-position multipliers' numbers and its
// owner's League page showed others (C.J. Stroud 4,968 on the link, 5,052 in the app). With no lines the roster still
// shows, on the flat stand-in.

const h = vi.hoisted(() => ({
  getLeagueInfo: vi.fn(), getLeagueRosters: vi.fn(), getLeagueUsers: vi.fn(), getLeagueTradedPicks: vi.fn(), getLeagueDrafts: vi.fn(),
  getFcValuesRaw: vi.fn(),
}));
vi.mock("@/lib/sleeperApi", () => ({ sleeperApi: {
  getLeagueInfo: h.getLeagueInfo, getLeagueRosters: h.getLeagueRosters, getLeagueUsers: h.getLeagueUsers,
  getLeagueTradedPicks: h.getLeagueTradedPicks, getLeagueDrafts: h.getLeagueDrafts,
} }));
vi.mock("@/lib/fcValuesStore", () => ({ getFcValuesRaw: h.getFcValuesRaw }));

import PublicRosterView from "@/components/PublicRosterView";
import { leagueValues, VALUE_BASELINE_SCORING } from "@/lib/helpers/scoringValue";
import type { NextSeasonRow } from "@/lib/projections/outlook";

type Pos = "QB" | "RB" | "WR" | "TE";
const line = (id: string, pos: Pos, st: Record<string, number>): NextSeasonRow => ({
  gsis: id, sleeperId: id, name: id, team: "AAA", pos, age: 25, games: 16, st, base: st, baseGames: 16, why: [],
} as unknown as NextSeasonRow);
const lines: NextSeasonRow[] = [];
for (let i = 0; i < 30; i++) lines.push(line(`QB${i}`, "QB", { pass_att: 34 - i * 0.3, pass_cmp: 22 - i * 0.2, pass_yd: 255 - i * 4, pass_td: 1.8 - i * 0.03, pass_int: 0.6, rush_att: 3, rush_yd: 15 }));
lines.push(line("RBwork", "RB", { rush_att: 19, rush_yd: 85, rush_td: 0.7, rec: 1.5, rec_tgt: 2, rec_yd: 10 }));
for (let i = 1; i < 50; i++) lines.push(line(`RB${i}`, "RB", { rush_att: 15 - i * 0.25, rush_yd: 62 - i * 1.1, rush_td: 0.45 - i * 0.007, rec: 2.6 - i * 0.03, rec_tgt: 3.4, rec_yd: 20 - i * 0.3 }));
for (let i = 0; i < 60; i++) lines.push(line(`WR${i}`, "WR", { rec: 6 - i * 0.07, rec_tgt: 9, rec_yd: 82 - i * 1.0, rec_td: 0.5 - i * 0.006 }));
for (let i = 0; i < 26; i++) lines.push(line(`TE${i}`, "TE", { rec: 4.5 - i * 0.1, rec_tgt: 6, rec_yd: 50 - i * 1.2, rec_td: 0.35 - i * 0.008 }));

const market: Record<string, number> = {};
const players: Record<string, { full_name: string; position: string; age: number }> = {};
const seen: Record<string, number> = {};
for (const r of lines) {
  const n = (seen[r.pos] = (seen[r.pos] ?? 0) + 1);
  market[r.sleeperId!] = Math.max(300, Math.round(9000 - n * 170));
  players[r.sleeperId!] = { full_name: `Player ${r.sleeperId}`, position: r.pos, age: 25 };
}

// A quarter point a carry: the flat multipliers leave every back at the market's value.
const league = {
  league_id: "123456789", name: "Carry League", season: "2026", total_rosters: 12,
  roster_positions: ["QB", "RB", "RB", "WR", "WR", "WR", "TE", "FLEX", "FLEX", "SUPER_FLEX", "BN", "BN"],
  scoring_settings: { ...VALUE_BASELINE_SCORING, rush_att: 0.25 },
};
const rosters = [
  { roster_id: 1, owner_id: "u1", players: ["RBwork", "QB3", "WR5", "TE2"], starters: ["RBwork"], reserve: null, taxi: null, settings: {} },
  { roster_id: 2, owner_id: "u2", players: ["RB1", "QB1", "WR2", "TE9"], starters: [], reserve: null, taxi: null, settings: {} },
];
const app = leagueValues({ dynasty: market, redraft: {}, players, league, rosterCount: rosters.length, next: lines });

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
/** The page's two own requests; `linesAnswers` are /api/next-season-lines' answers in order (the last one repeats). */
function stubFetch(linesAnswers: Array<() => Response>) {
  let call = 0;
  const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
    const path = String(url);
    if (path === "/api/players") return json({ players });
    if (path === "/api/next-season-lines") return linesAnswers[Math.min(call++, linesAnswers.length - 1)]();
    throw new Error(`unexpected request: ${path}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { linesCalls: () => fetchMock.mock.calls.filter(([url]) => String(url) === "/api/next-season-lines").length };
}

const rowValue = async (name: string) => {
  const row = (await screen.findByText(name)).closest("li")!;
  return within(row).getAllByText(/^[\d,]+$/)[0].textContent;
};

beforeEach(() => {
  vi.clearAllMocks();
  h.getLeagueInfo.mockResolvedValue(league);
  h.getLeagueRosters.mockResolvedValue(rosters);
  h.getLeagueUsers.mockResolvedValue([{ user_id: "u1", display_name: "Zeus" }, { user_id: "u2", display_name: "Bob" }]);
  h.getLeagueTradedPicks.mockResolvedValue([]);
  h.getLeagueDrafts.mockResolvedValue([]);
  h.getFcValuesRaw.mockResolvedValue(Object.entries(market).map(([sleeperId, value]) => ({ player: { sleeperId }, value })));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("PublicRosterView", () => {
  it("shows the league's own values, the ones the app shows, from the model's lines", async () => {
    const { linesCalls } = stubFetch([() => json({ season: 2026, week: 13, takenAt: "2026-12-07T12:50:13Z", rows: lines })]);
    render(<PublicRosterView leagueId="123456789" rosterId={1} />);
    expect(app.source).toBe("player");
    expect(app.dynasty.RBwork).toBeGreaterThan(market.RBwork * 1.05);
    expect(await rowValue("Player RBwork")).toBe(app.dynasty.RBwork.toLocaleString());
    expect(await rowValue("Player QB3")).toBe(app.dynasty.QB3.toLocaleString());
    expect(linesCalls()).toBe(1);
  });

  it("still shows the roster when the lines can't be read here, on the flat stand-in, and doesn't ask twice", async () => {
    const { linesCalls } = stubFetch([() => json({ error: "no database key", code: "NEXT_LINES_NOT_CONFIGURED" }, 503)]);
    render(<PublicRosterView leagueId="123456789" rosterId={1} />);
    expect(await rowValue("Player RBwork")).toBe(market.RBwork.toLocaleString());
    expect(linesCalls()).toBe(1);
  });

  it("asks once more after a failed read", async () => {
    const { linesCalls } = stubFetch([
      () => json({ error: "read failed", code: "NEXT_LINES_FAILED" }, 502),
      () => json({ season: 2026, week: 13, takenAt: "2026-12-07T12:50:13Z", rows: lines }),
    ]);
    render(<PublicRosterView leagueId="123456789" rosterId={1} />);
    expect(await rowValue("Player RBwork")).toBe(app.dynasty.RBwork.toLocaleString());
    expect(linesCalls()).toBe(2);
  });

  it("reads an answer with no rows as no lines", async () => {
    stubFetch([() => json({ season: 2026, week: 13, takenAt: "2026-12-07T12:50:13Z", rows: [] })]);
    render(<PublicRosterView leagueId="123456789" rosterId={1} />);
    expect(await rowValue("Player RBwork")).toBe(market.RBwork.toLocaleString());
  });
});
