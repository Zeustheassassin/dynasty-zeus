// @vitest-environment jsdom
// The acceptance model for the league on screen (Finder rework stage 23): the chance for an offer from its pieces,
// the record with the other owner (the cached league trades) and his QB room; the prediction attached to an offer the
// user marks as sent; and the Calculator's card.
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, renderHook, screen, cleanup, waitFor } from "@testing-library/react";
import type { LeagueOverviewEntry, SleeperPlayer } from "@/lib/types";
import type { AcceptPrediction } from "@/lib/helpers/acceptance/acceptanceModel";

const NOW = Date.now();
const DAY = 86_400_000;

const db = vi.hoisted(() => ({ tables: {} as Record<string, unknown[]> }));
vi.mock("@/lib/supabaseclient", () => {
  const builder = (table: string) => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "gte", "order", "range", "overrideTypes", "in"]) b[m] = () => b;
    b.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
      Promise.resolve({ data: db.tables[table] ?? [], error: null }).then(ok, bad);
    return b;
  };
  return { supabase: { from: (t: string) => builder(t) } };
});

// 34 QBs league-wide, so the 32nd sets the "capable" line; roster 2 holds the top three.
const QBS = Array.from({ length: 34 }, (_, i) => `qb${i + 1}`);
const PLAYERS = {
  ...Object.fromEntries(QBS.map((id) => [id, { player_id: id, full_name: id, position: "QB" }])),
  w1: { player_id: "w1", full_name: "Wes Wideout", position: "WR" },
  m1: { player_id: "m1", full_name: "Mine One", position: "QB" },
} as unknown as Record<string, SleeperPlayer>;
const VALUES: Record<string, number> = { ...Object.fromEntries(QBS.map((id, i) => [id, 9000 - i * 200])), w1: 3000, m1: 3300 };
vi.mock("@/lib/PlayersContext", () => ({ usePlayers: () => PLAYERS }));
vi.mock("@/lib/AuthContext", () => ({ useAuth: () => ({ supabaseUser: { id: "u1" }, isLoggedIn: true }) }));
const ROSTERS = [
  { roster_id: 1, owner_id: "me", players: ["m1"] },
  { roster_id: 2, owner_id: "o2", players: ["qb1", "qb2", "qb3", "qb34", "w1"] },
  { roster_id: 3, owner_id: "o3", players: ["qb4"] },
];
vi.mock("@/lib/LeagueContext", () => ({ useLeague: () => ({ selectedLeague: { league_id: "L1", name: "Home" }, rosters: ROSTERS, users: {} }) }));
vi.mock("@/lib/RosterContext", () => ({ useMyRoster: () => ({ myRoster: ROSTERS[0] }) }));
vi.mock("@/lib/ValuesContext", () => ({ useValues: () => ({ leagueAdjustedFcValues: VALUES }) }));

import { capableQbCut, useAcceptance, type NewAttempt } from "@/hooks/useAcceptance";
import { clearOwnerTradesCache } from "@/hooks/useOwnerBook";
import AcceptanceCard from "@/components/tradeHub/AcceptanceCard";

const overview = {
  L1: { league: { league_id: "L1", name: "Home" }, rosters: ROSTERS, picks: [], userMap: { me: "Me", o2: "Bob", o3: "Quentin" }, drafts: [] },
} as unknown as Record<string, LeagueOverviewEntry>;

const offer = (give: Array<[string, number, string]>, receive: Array<[string, number, string]>) => ({
  give_players: give.map(([player_id, value, position]) => ({ player_id, name: player_id, position, value })), give_picks: [],
  receive_players: receive.map(([player_id, value, position]) => ({ player_id, name: player_id, position, value })), receive_picks: [],
});

beforeEach(() => {
  clearOwnerTradesCache();
  db.tables = {
    // One completed trade between the user (roster 1) and roster 3, proposed by roster 3's owner.
    league_transactions_cache: [{
      transaction_id: "t1", league_id: "L1", created: NOW - 40 * DAY, updated: NOW - 40 * DAY, rosters: [1, 3],
      adds: { qb4: 3 }, drops: {}, picks: [], creator: "o3", status: "complete",
    }],
  };
});
afterEach(cleanup);

describe("capableQbCut", () => {
  it("is the 32nd most valuable QB's value", () => {
    // 35 QBs with a value (the user’s own at 3,300 sits between the 29th and 30th of the others): the 32nd is 3,000.
    expect(capableQbCut(PLAYERS, VALUES)).toBe(3000);
    expect(capableQbCut({}, {})).toBe(Infinity);
  });
});

describe("useAcceptance", () => {
  it("reads the chance for an offer, with his QB room counted", () => {
    const { result } = renderHook(() => useAcceptance(overview));
    const plain = result.current.read(2, offer([["x", 3300, "WR"]], [["w1", 3000, "WR"]]))!;
    expect(plain.read.chance).toBeGreaterThan(0);
    expect(plain.facts.capableQbs).toBe(3);
    // A QB into his full room reads worse than a receiver of the same value.
    const qb = result.current.read(2, offer([["m1", 3300, "QB"]], [["w1", 3000, "WR"]]))!;
    expect(qb.read.features.qbRoom).toBe(1);
    expect(qb.read.chance).toBeLessThan(plain.read.chance);
    // Nothing on one side, or no owner picked: no read.
    expect(result.current.read(2, offer([], [["w1", 3000, "WR"]]))).toBeNull();
    expect(result.current.read(null, offer([["x", 3300, "WR"]], [["w1", 3000, "WR"]]))).toBeNull();
  });

  it("counts a past deal once the league trades are read", async () => {
    const { result } = renderHook(() => useAcceptance(overview));
    const deal = offer([["x", 3300, "WR"]], [["qb4", 3000, "QB"]]);
    await waitFor(() => expect(result.current.read(3, deal)!.dealsKnown).toBe(true));
    const withHim = result.current.read(3, deal)!;
    expect(withHim.facts.deals).toBe(1);
    expect(withHim.read.features.dealt).toBe(1);
    expect(result.current.read(2, offer([["x", 3300, "WR"]], [["w1", 3000, "WR"]]))!.facts.deals).toBe(0);
  });

  it("attaches the prediction to an offer the user is sending, and to nothing else", async () => {
    const { result } = renderHook(() => useAcceptance(overview));
    await waitFor(() => expect(result.current.read(3, offer([["x", 1], ["y", 1]] as never, [["z", 1]] as never))!.dealsKnown).toBe(true));
    const base: NewAttempt = {
      league_id: "L1", partner_roster_id: 3, partner_name: "Quentin", ...offer([["x", 3300, "WR"]], [["qb4", 3000, "QB"]]),
      source: "CALCULATOR", initiated_by: "ME", status: "PENDING", counter_details: null,
    };
    const sent = result.current.withPrediction(base);
    expect(sent.prediction).toBeTruthy();
    const saved = sent.prediction as AcceptPrediction;
    expect(saved.deals).toBe(1);
    expect(saved.p).toBeCloseTo(result.current.read(3, base)!.read.chance, 3);
    // An offer he sent, a completed trade from the Trade Log, another league's offer: no prediction.
    expect(result.current.withPrediction({ ...base, initiated_by: "THEM" }).prediction).toBeUndefined();
    expect(result.current.withPrediction({ ...base, source: "TRADE_LOG", status: "ACCEPTED" }).prediction).toBeUndefined();
    expect(result.current.withPrediction({ ...base, league_id: "L9" }).prediction).toBeUndefined();
  });

  it("lifts the chance for an offer that meets what the owner asked for, and keeps the lift with the prediction (R8)", () => {
    // Roster 3 asked for player x and put qb4 up: seen on the pieces the caller names.
    const wantsOf = (rosterId: number) => (rosterId !== 3 ? null : {
      team: { wants: { needs: [], asked: new Set<string>(), positions: new Set<string>(), block: new Set<string>() }, needs: [], block: [] },
      board: { gives: () => true, asks: () => true, read: () => ({ lift: 1.5, fits: ["WR2"] }) },
      offer: (gives: readonly { id: string }[], asks: readonly { id: string }[]) =>
        (gives.some((p) => p.id === "x") ? { lift: asks.some((p) => p.id === "qb4") ? 2.25 : 1.5, fits: ["WR2"] } : null),
    });
    const { result } = renderHook(() => useAcceptance(overview, wantsOf));
    const fits = result.current.read(3, offer([["x", 3300, "WR"]], [["qb4", 3000, "QB"]]))!;
    expect(fits.lift).toEqual({ lift: 2.25, fits: ["WR2"] });
    expect(fits.chance).toBeCloseTo(Math.min(0.9, fits.read.chance * 2.25));
    const not = result.current.read(3, offer([["y", 3300, "WR"]], [["qb4", 3000, "QB"]]))!;
    expect(not.lift).toBeNull();
    expect(not.chance).toBe(not.read.chance);
    // Another owner: nothing noted. The generator is handed his wants through the same facts.
    expect(result.current.read(2, offer([["x", 3300, "WR"]], [["w1", 3000, "WR"]]))!.lift).toBeNull();
    expect(result.current.owner(3).wants).toBeTruthy();
    expect(result.current.owner(2).wants).toBeNull();
    const base: NewAttempt = {
      league_id: "L1", partner_roster_id: 3, partner_name: "Quentin", ...offer([["x", 3300, "WR"]], [["qb4", 3000, "QB"]]),
      source: "CALCULATOR", initiated_by: "ME", status: "PENDING", counter_details: null,
    };
    const saved = result.current.withPrediction(base).prediction as AcceptPrediction;
    // `p` stays the model's own chance; the lift is kept beside it.
    expect(saved.p).toBeCloseTo(fits.read.chance, 3);
    expect(saved.lift).toBe(2.25);
    expect(saved.fits).toEqual(["WR2"]);
    expect((renderHook(() => useAcceptance(overview)).result.current.withPrediction(base).prediction as AcceptPrediction).lift).toBeUndefined();
  });

  it("marks the record as not read yet when the trades haven't loaded", () => {
    const { result } = renderHook(() => useAcceptance(overview));
    const base: NewAttempt = {
      league_id: "L1", partner_roster_id: 3, partner_name: "Quentin", ...offer([["x", 3300, "WR"]], [["qb4", 3000, "QB"]]),
      source: "FINDER", initiated_by: "ME", status: "PENDING", counter_details: null,
    };
    // First render, before the read resolves.
    expect((result.current.withPrediction(base).prediction as AcceptPrediction).deals).toBe(-1);
  });
});

describe("AcceptanceCard", () => {
  it("shows the chance, its range and the reasons", () => {
    const { result } = renderHook(() => useAcceptance(overview));
    const tierUp = result.current.read(2, offer([["x", 2000, "WR"], ["y", 1600, "WR"]], [["w1", 3000, "WR"]]));
    render(<AcceptanceCard result={tierUp} oppName="Bob" />);
    expect(screen.getByText("Chance Bob says yes")).toBeTruthy();
    expect(screen.getByText(/range \d/)).toBeTruthy();
    expect(screen.getByText(/you would be trading up/)).toBeTruthy();
    expect(screen.getByText(/well below a typical offer of yours/)).toBeTruthy();
    expect(screen.getByText(/Still reading the league’s trades/)).toBeTruthy();
  });

  it("renders nothing without an offer", () => {
    const { container } = render(<AcceptanceCard result={null} oppName="Bob" />);
    expect(container.firstChild).toBeNull();
  });
});
