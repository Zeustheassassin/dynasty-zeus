// The Finder's offers for one owner, inline on the League page's owner panel (the user, 2026-12-03): the board is the
// Finder's own, built for this owner alone; the best few show in short; "I sent this" logs through the acceptance read.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import type { BoardInput } from "@/lib/helpers/generator/tradeBoard";
import type { OwnerOffersArgs } from "@/components/LeagueHub/page/OwnerOffers";

const LEAGUE = { league_id: "L1", name: "Test league", season: "2026", settings: { trade_deadline: 12 } };
const ROSTERS = [{ roster_id: 1, owner_id: "me", players: ["a"] }, { roster_id: 2, owner_id: "u2", players: ["b"] }, { roster_id: 3, owner_id: "u3", players: [] }];

vi.mock("@/lib/PlayersContext", () => ({ usePlayers: () => ({}) }));
vi.mock("@/lib/LeagueContext", () => ({ useLeague: () => ({ selectedLeague: LEAGUE, rosters: ROSTERS, users: { me: "Me", u2: "Sam", u3: "Lee" } }) }));
vi.mock("@/lib/helpers/generator/rosterCuts", () => ({ leagueCrunch: () => null }));

const withPrediction = vi.fn((a: object) => ({ ...a, prediction: { p: 0.31, marked: true } }));
vi.mock("@/hooks/useAcceptance", () => ({ useAcceptance: () => ({ owner: () => ({ deals: 0, capableQbs: 2, dealsKnown: true, wants: null }), withPrediction }) }));

const base = { engine: {}, myRosterId: 1 } as unknown as BoardInput;
let ignored: { roster_id: number }[] = [];
let skip = new Set<string>();
vi.mock("@/hooks/useBoardBase", () => ({ useBoardBase: () => ({ input: base, memory: { skip }, ignored, myRosterId: 1 }) }));

const player = (id: string, name: string) => ({ kind: "player", id, name, pos: "WR", age: 25, market: 3000 });
const pick = (season: number, round: number, rosterId: number) => ({ kind: "pick", key: `${season}-${round}-${rosterId}`, season, round, rosterId, slot: null, market: 1200 });
const trade = (key: string, chance: number, give: object[], get: object[], fits?: string[]) => ({
  key, partnerRosterId: 2, give, get, chance, score: chance, purpose: "value", shape: "1 for 1", longShot: false,
  gain: { total: 850, timing: 0 }, theirs: { total: 120 }, accept: { chance }, facts: {},
  read: { a: { market: { edge: 0.02 }, lineup: { years: [0.4, 0.2, 0] } }, b: { direction: null } },
  ...(fits ? { wants: { fits } } : {}),
});
let inputs: (BoardInput | null)[] = [];
let trades: ReturnType<typeof trade>[] | null = [];
vi.mock("@/hooks/useTradeBoard", () => ({
  useTradeBoard: (input: BoardInput | null) => { inputs.push(input); return { board: input && trades ? { trades } : null, progress: null, ms: null }; },
}));
// The model's saved prediction reads the acceptance facts: not what this test is about.
vi.mock("@/lib/helpers/acceptance/acceptanceModel", () => ({ toPrediction: () => ({ p: 0.2 }) }));

import OwnerOffers, { OWNER_OFFERS_SHOWN } from "@/components/LeagueHub/page/OwnerOffers";

const sentRows: object[] = [];
const args = (extra: Partial<OwnerOffersArgs> = {}): OwnerOffersArgs => ({
  allPicks: [], fcTrendData: [], attempts: [], discardedTrades: {}, playerStances: {}, ignoredOwnerIds: [], mgmt: null,
  leagueOverviewData: {}, wantsOf: () => null, nflState: { season_type: "regular", week: 10, season: "2026" } as OwnerOffersArgs["nflState"],
  onMarkAttempted: async (a) => { sentRows.push(a); },
  ...extra,
});

beforeEach(() => {
  inputs = []; ignored = []; skip = new Set(); sentRows.length = 0; withPrediction.mockClear();
  trades = [
    trade("t1", 0.31, [player("a", "My Receiver")], [player("b", "Their Back")], ["RB2"]),
    trade("t2", 0.2, [pick(2028, 2, 1)], [player("b", "Their Back")]),
    trade("t3", 0.12, [player("a", "My Receiver")], [pick(2027, 1, 2)]),
    trade("t4", 0.05, [player("a", "My Receiver")], [pick(2028, 1, 3)]),
  ];
});

afterEach(cleanup);

describe("the Finder's offers for one owner, inline", () => {
  it("builds the board for that owner alone and shows the best few in short", () => {
    render(<OwnerOffers rosterId={2} args={args()} />);
    expect(inputs.at(-1)?.partners).toEqual([2]);
    expect(OWNER_OFFERS_SHOWN).toBe(3);
    expect(screen.getAllByText("I sent this")).toHaveLength(3);
    expect(screen.getAllByText("My Receiver (WR)").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Their Back (WR)").length).toBeGreaterThan(0);
    expect(screen.getByText("31%")).toBeTruthy();
    expect(screen.getAllByText("+850")).toHaveLength(3);
    expect(screen.getByText("Meets their ask: RB2")).toBeTruthy();
    // His pick reads plainly; one he got from another team says whose it was.
    expect(screen.getByText("2028 Rd 2")).toBeTruthy();
    expect(screen.getByText("1 more for them in the Finder.")).toBeTruthy();
  });

  it("logs a sent offer through the acceptance read and keeps it on the list, marked", async () => {
    render(<OwnerOffers rosterId={2} args={args()} />);
    fireEvent.click(screen.getAllByText("I sent this")[0]);
    await waitFor(() => expect(screen.getByText("✓ Logged as sent")).toBeTruthy());
    expect(withPrediction).toHaveBeenCalledTimes(1);
    expect(sentRows).toHaveLength(1);
    expect(sentRows[0]).toMatchObject({
      league_id: "L1", partner_roster_id: 2, partner_name: "Sam", source: "FINDER", initiated_by: "ME", status: "PENDING",
      give_players: [{ player_id: "a", name: "My Receiver" }], receive_players: [{ player_id: "b" }], prediction: { marked: true },
    });
    expect(screen.getAllByText("I sent this")).toHaveLength(2);
  });

  it("leaves out an offer the log holds back", () => {
    skip = new Set(["t1", "t2"]);
    render(<OwnerOffers rosterId={2} args={args()} />);
    expect(screen.getAllByText("I sent this")).toHaveLength(2);
    expect(screen.queryByText("31%")).toBeNull();
  });

  it("says why when there is nothing to show", () => {
    trades = [];
    const { unmount } = render(<OwnerOffers rosterId={2} args={args()} />);
    expect(screen.getByText(/No offer with them passes every cut right now/)).toBeTruthy();
    unmount();
    // Still being read.
    trades = null;
    const reading = render(<OwnerOffers rosterId={2} args={args()} />);
    expect(screen.getByText("Reading offers for them…")).toBeTruthy();
    reading.unmount();
    // Past the league's trade deadline: no board is built at all.
    inputs = [];
    const closed = render(<OwnerOffers rosterId={2} args={args({ nflState: { season_type: "regular", week: 13, season: "2026" } as OwnerOffersArgs["nflState"] })} />);
    expect(screen.getByText(/Trading is closed here \(the deadline was week 12\)/)).toBeTruthy();
    expect(inputs.every((i) => i == null)).toBe(true);
    closed.unmount();
    // An owner on the ignore list gets none, as in the Finder.
    ignored = [{ roster_id: 2 }];
    inputs = [];
    render(<OwnerOffers rosterId={2} args={args()} />);
    expect(screen.getByText(/on your ignore list/)).toBeTruthy();
    expect(inputs.every((i) => i == null)).toBe(true);
  });
});
