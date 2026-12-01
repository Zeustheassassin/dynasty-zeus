// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import type { DraftBoardProspect } from "@/lib/helpers/draftBoard";

// Prediction model stage 16: the Rookie Big Board's Proj column, each
// prospect's rookie season from the rookie model. Before the draft it reads
// his place on the consensus big board (no team); once his pick is on his row
// it reads the pick and his team's room from the cron's last next-season save.

const h = vi.hoisted(() => ({ prospects: [] as unknown[], rooms: null as unknown, tables: [] as string[] }));

vi.mock("@/hooks/useNflSeasonLines", () => ({ useNflSeasonLines: () => ({ lines: null, seasons: [], error: null, retry: () => {} }) }));
vi.mock("@/lib/supabaseclient", () => {
  interface Chain extends PromiseLike<{ data: unknown; error: null }> {
    select(): Chain; eq(): Chain; in(): Chain; order(): Chain; limit(): Chain; maybeSingle(): Promise<{ data: null; error: null }>;
  }
  const chainFor = (table: string) => {
    const chain = {} as Chain;
    chain.select = () => chain;
    chain.eq = () => chain;
    chain.in = () => chain;
    chain.order = () => chain;
    chain.limit = () => chain;
    chain.maybeSingle = () => Promise.resolve({ data: null, error: null });
    chain.then = (ok, bad) => Promise.resolve({
      data: table === "projection_outlook_runs" ? (h.rooms ? [{ season: 2026, week: 19, rooms: h.rooms }] : []) : [...h.prospects], error: null,
    }).then(ok, bad);
    return chain;
  };
  return { supabase: { from: (table: string) => { h.tables.push(table); return chainFor(table); } } };
});
vi.mock("@/lib/AuthContext", () => ({ useAuth: () => ({ supabaseUser: { id: "u1" } }) }));
vi.mock("@/lib/fcValuesStore", () => ({ getFcValuesRaw: () => Promise.resolve([]) }));
vi.mock("@/hooks/useDraftBoardClass", () => ({ useDraftBoardClass: () => ({ classYear: 2027, ready: true }) }));
vi.mock("@/lib/ValuesContext", () => ({ useValues: () => ({ pickFcValues: {} }) }));
vi.mock("@/lib/LeagueContext", () => ({ useLeague: () => ({ selectedLeague: null }) }));

import RookieBigBoard from "@/components/draftHub/RookieBigBoard";
import { DEFAULT_SCORING } from "@/lib/helpers/scoring";
import { nextSeasonSummary } from "@/lib/projections/outlook";
import { boardRookieRows } from "@/lib/projections/rookieClass";
import type { RookieModel } from "@/lib/projections/rookieModel";
import { projectedPickWindow } from "@/lib/scouting/dynastyScore";
import { consensusRankOf } from "@/lib/scouting/consensusBoard";
import rookiesJson from "@/lib/projections/models/rookies.json";

const MODEL = rookiesJson as unknown as RookieModel;
afterEach(cleanup);
beforeEach(() => { h.rooms = null; h.tables.length = 0; });

const prospect = (id: string, position: string, rank: number, over: Partial<DraftBoardProspect> = {}): DraftBoardProspect => ({
  id, name: id, position, school: "State", draft_class_year: 2027, overall_rank: rank, draft_round: null, draft_pick: null, draft_team: null,
  board_scores: null, consensus_rank: null, consensus_class: null, ...over,
});
const board = () => render(
  <RookieBigBoard nflState={null} draftedPlayerIds={new Set()} rookieSearch="" setRookieSearch={() => {}} onOpenScouting={() => {}}
    leagues={[]} leagueViewId={null} setLeagueViewId={() => {}} />,
);
const projOf = (name: string) => {
  const row = screen.getByText(name).closest("div.grid") as HTMLElement;
  return [...row.querySelectorAll("span")].find((s) => s.className.includes("text-sky-300") && s.className.includes("font-mono"))!;
};

describe("the Rookie Big Board's Proj column", () => {
  it("projects each prospect from his consensus place before the draft, and reads no rooms", async () => {
    const prospects = [
      prospect("Top Back", "RB", 1, { consensus_rank: 10, consensus_class: 2027 }),
      prospect("Late Receiver", "WR", 2, { consensus_rank: 180, consensus_class: 2027 }),
      prospect("Off Board", "WR", 3),
    ];
    h.prospects = prospects;
    board();
    await waitFor(() => expect(screen.getByText("Top Back")).toBeTruthy());
    expect(screen.getByText("Proj")).toBeTruthy();
    const rows = boardRookieRows(MODEL, prospects, { classYear: 2027, rooms: null, rankOf: consensusRankOf, windowOf: projectedPickWindow, draftOver: false });
    for (const p of prospects) expect(projOf(p.name).textContent).toBe(nextSeasonSummary(rows.get(p.id)!, DEFAULT_SCORING).total.toFixed(0));
    expect(Number(projOf("Top Back").textContent)).toBeGreaterThan(Number(projOf("Late Receiver").textContent));
    expect(projOf("Top Back").title).toMatch(/^Rookie season \(PPR, TE \+0\.5\): .* Hit chance \d+% \(a top-24 RB season within three years\)\. year 2: .*Projected pick 10/);
    expect(projOf("Off Board").title).toContain("Not on the consensus big board: projected undrafted");
    expect(h.tables).not.toContain("projection_outlook_runs");
  });

  it("reads a drafted prospect's pick and his team's room", async () => {
    const room = { ...MODEL.pos.RB.room, vacCarry: 0.6, topPpg: 3 };
    h.rooms = { KC: { RB: room } };
    const prospects = [prospect("Drafted Back", "RB", 1, { draft_round: 2, draft_pick: 40, draft_team: "Chiefs", consensus_rank: 12, consensus_class: 2027 })];
    h.prospects = prospects;
    board();
    await waitFor(() => expect(screen.getByText("Drafted Back")).toBeTruthy());
    const withRoom = boardRookieRows(MODEL, prospects, { classYear: 2027, rooms: { KC: { RB: room } }, rankOf: consensusRankOf, windowOf: projectedPickWindow, draftOver: false });
    const want = nextSeasonSummary(withRoom.get("Drafted Back")!, DEFAULT_SCORING).total.toFixed(0);
    await waitFor(() => expect(projOf("Drafted Back").textContent).toBe(want));
    expect(h.tables).toContain("projection_outlook_runs");
    expect(projOf("Drafted Back").title).toContain("Pick 40 of the 2027 draft, KC.");
  });
});
