// @vitest-environment jsdom
// Trade Hub → Owners (Finder rework stage 22): every other owner in the selected league from the cached league
// trades, the user's offer log and hand-noted asks.
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import type { LeagueOverviewEntry, SleeperPlayer, TradeAttempt } from "@/lib/types";

const NOW = Date.now();
const DAY = 86_400_000;

// A chainable fake of the supabase-js builder: every call returns the builder, awaiting it gives the table's rows.
const db = vi.hoisted(() => ({
  tables: {} as Record<string, unknown[]>,
  writes: [] as Array<{ table: string; op: string; row?: unknown }>,
}));
vi.mock("@/lib/supabaseclient", () => {
  const builder = (table: string) => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "gte", "order", "range", "overrideTypes"]) b[m] = () => b;
    b.upsert = (row: unknown) => { db.writes.push({ table, op: "upsert", row }); return b; };
    b.delete = () => { db.writes.push({ table, op: "delete" }); return b; };
    b.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
      Promise.resolve({ data: db.tables[table] ?? [], error: null }).then(ok, bad);
    return b;
  };
  return { supabase: { from: (t: string) => builder(t) } };
});

const PLAYERS = {
  q1: { player_id: "q1", full_name: "Quinn Arm", position: "QB", age: 27 },
  r1: { player_id: "r1", full_name: "Rex Runner", position: "RB", age: 24 },
  w1: { player_id: "w1", full_name: "Wes Wideout", position: "WR", age: 25 },
  m1: { player_id: "m1", full_name: "Mine One", position: "WR", age: 26 },
} as unknown as Record<string, SleeperPlayer>;
vi.mock("@/lib/PlayersContext", () => ({ usePlayers: () => PLAYERS }));
vi.mock("@/lib/AuthContext", () => ({ useAuth: () => ({ supabaseUser: { id: "u1" }, isLoggedIn: true }) }));
const ROSTERS = [
  { roster_id: 1, owner_id: "me", players: ["m1"] },
  { roster_id: 2, owner_id: "o2", players: ["q1", "r1", "w1"] },
  { roster_id: 3, owner_id: "o3", players: [] },
];
vi.mock("@/lib/LeagueContext", () => ({ useLeague: () => ({ selectedLeague: { league_id: "L1", name: "Home" }, rosters: ROSTERS, users: {} }) }));
vi.mock("@/lib/RosterContext", () => ({ useMyRoster: () => ({ myRoster: ROSTERS[0] }) }));
vi.mock("@/lib/ValuesContext", () => ({
  useValues: () => ({ rawFcValues: { q1: 8000, r1: 6000, w1: 3000, m1: 4000 }, leagueAdjustedFcValues: {}, selectedLeagueDirections: null }),
}));

import { OwnersTab } from "@/components/tradeHub/OwnersTab";
import { clearOwnerTradesCache } from "@/hooks/useOwnerBook";

const overview = {
  L1: {
    league: { league_id: "L1", name: "Home" }, rosters: ROSTERS, picks: [],
    userMap: { me: "Me", o2: "Busy Bob", o3: "Quiet Quentin" }, drafts: [],
  },
} as unknown as Record<string, LeagueOverviewEntry>;

const attempts: TradeAttempt[] = [{
  id: "a1", user_id: "u1", league_id: "L1", partner_roster_id: 2, partner_name: "Busy Bob",
  give_players: [{ player_id: "m1", name: "Mine One", position: "WR", value: 4000 }], give_picks: [],
  receive_players: [{ player_id: "w1", name: "Wes Wideout", position: "WR", value: 3000 }], receive_picks: [],
  source: "CALCULATOR", initiated_by: "THEM", status: "DECLINED", counter_details: null,
  attempted_at: new Date(NOW - 5 * DAY).toISOString(), resolved_at: null,
}];

beforeEach(() => {
  clearOwnerTradesCache();
  db.writes = [];
  db.tables = {
    league_transactions_cache: [100, 60, 20].map((d, i) => ({
      transaction_id: `t${i}`, league_id: "L1", created: NOW - d * DAY, updated: NOW - d * DAY, rosters: [2, 3],
      adds: { [`x${i}`]: 2 }, drops: {}, picks: [{ season: "2027", round: 1, roster_id: 2, owner_id: 3, previous_owner_id: 2 }], creator: "o2", status: "complete",
    })),
    finder_temp_blocks: [],
  };
});
afterEach(cleanup);

describe("OwnersTab", () => {
  it("shows the league's activity and each other owner, busiest first, with his offer's asks", async () => {
    render(<OwnersTab leagueOverviewData={overview} allTradeAttempts={attempts} />);
    await waitFor(() => expect(screen.getByText("League activity")).toBeTruthy());
    expect(screen.getByText(/3 trades this season · 2 of 3 teams have traded/)).toBeTruthy();
    const names = screen.getAllByText(/Busy Bob|Quiet Quentin/).map((n) => n.textContent);
    expect(names[0]).toBe("Busy Bob");
    expect(screen.queryByText("Me")).toBeNull();
    // His offer: he'll move Wes, he asked about the user's player.
    expect(screen.getByText(/Will move Wes Wideout/)).toBeTruthy();
    expect(screen.getByText(/Asked about Mine One \(WR\)/)).toBeTruthy();
    expect(screen.getAllByText(/lately paying with picks/).length).toBe(1);
  });

  it("opens an owner's card and saves a hand-noted ask", async () => {
    render(<OwnersTab leagueOverviewData={overview} allTradeAttempts={attempts} />);
    await waitFor(() => expect(screen.getByText("Busy Bob")).toBeTruthy());
    fireEvent.click(screen.getByText("Busy Bob"));
    expect(screen.getByText(/he sent 1 \(you took 0\)/)).toBeTruthy();
    expect(screen.getByText(/3 trades, proposed 3/)).toBeTruthy();
    fireEvent.change(screen.getAllByLabelText("Kind of ask")[0], { target: { value: "position" } });
    fireEvent.change(screen.getAllByLabelText("Which")[0], { target: { value: "TE" } });
    fireEvent.click(screen.getAllByText("Save ask")[0]);
    await waitFor(() => expect(screen.getByText(/Wants a TE/)).toBeTruthy());
    const write = db.writes.find((w) => w.op === "upsert");
    expect(write?.row).toMatchObject({ user_id: "u1", league_id: "L1", kind: "OWNER_ASK", block_key: "2|position|TE" });
  });
});
