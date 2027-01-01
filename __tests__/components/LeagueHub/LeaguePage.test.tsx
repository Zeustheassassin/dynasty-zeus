// @vitest-environment jsdom
// The one-league page (site revamp R5): the header and fact tiles, Outlook, and Owners (moved from the Trade screen:
// every other owner from the cached league trades, the user's offer log and hand-noted asks), each part opening
// downward and saying what is open through setLeagueOpen.
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { useState } from "react";
import type { LeagueOverviewEntry, SleeperPlayer, TradeAttempt } from "@/lib/types";

const NOW = Date.now();
// The dues window is this calendar year and the three after it (getPaymentYears), so the league's season, what is
// paid and the traded pick follow today's year: fixed years failed from the next January 1.
const Y = new Date(NOW).getFullYear();
const DAY = 86_400_000;

const db = vi.hoisted(() => ({
  tables: {} as Record<string, unknown[]>,
  writes: [] as Array<{ table: string; op: string; row?: unknown }>,
}));
vi.mock("@/lib/supabaseclient", () => {
  const builder = (table: string) => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "gte", "order", "range", "overrideTypes", "in"]) b[m] = () => b;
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
  { roster_id: 1, owner_id: "me", players: ["m1"], settings: {} },
  { roster_id: 2, owner_id: "o2", players: ["q1", "r1", "w1"], settings: {} },
  { roster_id: 3, owner_id: "o3", players: [], settings: {} },
];
const LEAGUE = {
  league_id: "L1", name: "Home League", season: String(Y), total_rosters: 3, avatar: null,
  roster_positions: ["QB", "RB", "WR", "SUPER_FLEX", "BN", "BN"], scoring_settings: { rec: 1 },
  settings: { playoff_teams: 2, num_teams: 3 },
};
vi.mock("@/lib/LeagueContext", () => ({
  useLeague: () => ({ selectedLeague: LEAGUE, rosters: ROSTERS, users: { 1: "Me", me: "Me", 2: "Busy Bob", o2: "Busy Bob", 3: "Quiet Quentin", o3: "Quiet Quentin" } }),
}));
vi.mock("@/lib/RosterContext", () => ({ useMyRoster: () => ({ myRoster: ROSTERS[0] }) }));
// The market has the quarterback above the back; this league's scoring has the back above him.
const MARKET = { q1: 8000, r1: 6000, w1: 3000, m1: 4000 };
const IN_LEAGUE = { q1: 7000, r1: 7600, w1: 3100, m1: 4100 };
vi.mock("@/lib/ValuesContext", () => ({
  useValues: () => ({
    rawFcValues: MARKET, leagueAdjustedFcValues: IN_LEAGUE, valuesByLeague: { L1: { dynasty: IN_LEAGUE, redraft: {}, source: "player" } },
    selectedLeagueDirections: null, selectedLeagueDirection: null,
  }),
}));

import LeaguePage, { type LeaguePageProps } from "@/components/LeagueHub/LeaguePage";
import { clearOwnerTradesCache } from "@/hooks/useOwnerBook";

const overview = {
  L1: {
    league: LEAGUE, rosters: ROSTERS, picks: [],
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

const standings = [
  { roster_id: 2, wins: 9, losses: 3, ties: 0, fpts: 1500, max_pf: 1600, owner_id: "o2" },
  { roster_id: 1, wins: 7, losses: 5, ties: 0, fpts: 1400, max_pf: 1550, owner_id: "me" },
  { roster_id: 3, wins: 2, losses: 10, ties: 0, fpts: 1100, max_pf: 1250, owner_id: "o3" },
];

const finder = vi.fn();
const opened: Array<string[] | null> = [];

function Page({ initial, extra }: { initial: string[] | null; extra?: Partial<LeaguePageProps> }) {
  const [open, setOpen] = useState<string[] | null>(initial);
  const props = {
    leagues: [LEAGUE], user: { user_id: "me" }, standings, picks: [], allPicks: [], freeAgents: [], nflState: { season_type: "regular", week: 13 },
    scheduleByTeam: {}, lineupAvailability: {}, lineupProjections: {}, lineupProjectionData: [], leagueLineupStatus: {},
    loadingLeagueWeeklyMatchups: false, onSaveSim: () => {}, activityTransactions: [], loadingActivity: false,
    leagueOverviewData: overview, selectedLeagueMateProfilesView: [], allTradeAttempts: attempts,
    leagueMgmtData: { L1: { commissioner: true, year_in_advance: false, picks_traded: true, offseason_budget: false, amount: "$50", [`paid_${Y}`]: true } },
    paidBook: { L1: { me: { [Y]: true }, o2: { [Y]: true, [Y + 1]: true }, o3: {} } }, payoutRules: {}, seasonMoney: {}, leagueBylaws: { L1: "Rule 1: be nice." }, leagueSafeLinks: {},
    selectedLeagueOdds: { odds: new Map([[1, { playoff: 64, title: 12 }], [2, { playoff: 99.8, title: 40 }], [3, { playoff: 0, title: 0 }]]) },
    userAvatars: {}, playerStances: {}, onSetPlayerStance: () => {}, dangerIds: [], loadRoster: () => {}, setSelectedLeague: () => {},
    leagueOpen: open, setLeagueOpen: (o: string[] | null) => { opened.push(o); setOpen(o); }, openFinderForOwner: finder,
    ...extra,
  } as unknown as LeaguePageProps;
  return <LeaguePage {...props} />;
}

beforeEach(() => {
  clearOwnerTradesCache();
  db.writes = [];
  opened.length = 0;
  finder.mockReset();
  db.tables = {
    league_transactions_cache: [100, 60, 20].map((d, i) => ({
      transaction_id: `t${i}`, league_id: "L1", created: NOW - d * DAY, updated: NOW - d * DAY, rosters: [2, 3],
      adds: { [`x${i}`]: 2 }, drops: {}, picks: [{ season: String(Y + 1), round: 1, roster_id: 2, owner_id: 3, previous_owner_id: 2 }], creator: "o2", status: "complete",
    })),
    finder_temp_blocks: [],
  };
});
afterEach(cleanup);

describe("LeaguePage", () => {
  it("shows the header, the in-season facts, and opens on Outlook in season with the standings and odds", async () => {
    render(<Page initial={null} />);
    expect(screen.getByRole("heading", { name: "Home League" })).toBeTruthy();
    expect(screen.getByText("You run this league")).toBeTruthy();
    expect(screen.getAllByText("Playoffs").length).toBe(2); // the fact tile and the table's column
    expect(screen.getAllByText("64%").length).toBeGreaterThan(0);
    expect(screen.getByText("of 3 teams")).toBeTruthy();
    // Outlook is open: every team with its odds; the user's row is marked.
    expect(screen.getByText("Me (you)")).toBeTruthy();
    expect(screen.getByText("99%+")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Outlook/ }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: /^Owners/ }).getAttribute("aria-expanded")).toBe("false");
    // The league grade's parts (Grades v2): trades a team a year, or too little on record yet.
    await waitFor(() => expect(screen.getByText(/Trades [A-F] (.* a team a year)|teams have traded/)).toBeTruthy());
  });

  it("lists every other owner in standings order with their grade, dues and asks, and opens one downward", async () => {
    render(<Page initial={["owners"]} />);
    await waitFor(() => expect(screen.getAllByText("Busy Bob").length).toBeGreaterThan(0));
    expect(screen.queryByText("Quiet Quentin")).toBeTruthy();
    // Their offer: they'll move Wes, they asked about the user's player.
    expect(screen.getAllByText(/Will move Wes Wideout/).length).toBeGreaterThan(0);
    // Dues in a league the user runs: Bob paid two seasons, Quentin owes this one.
    expect(screen.getByText(`Paid through ${Y + 1}`)).toBeTruthy();
    expect(screen.getByText(`Owes ${Y}`)).toBeTruthy();
    fireEvent.click(screen.getAllByText("Busy Bob")[0]);
    expect(opened.at(-1)).toEqual(["owners", "owner-2"]);
    expect(screen.getByText(/they sent 1 \(you took 0\)/)).toBeTruthy();
    // Why the grade (Grades v2): each part with what stands behind it, then what sits apart from the grade.
    expect(screen.getByText(/a year · 3 trades on record|Too little on record to say/)).toBeTruthy();
    expect(screen.getByText("Lineups set")).toBeTruthy();
    expect(screen.getByText("How their trades turned out")).toBeTruthy();
    fireEvent.click(screen.getByText("Find offers for them"));
    expect(finder).toHaveBeenCalledWith("L1", 2);
  });

  it("saves a hand-noted ask from an owner's panel", async () => {
    render(<Page initial={["owners", "owner-2"]} />);
    await waitFor(() => expect(screen.getAllByLabelText("Kind of ask").length).toBe(1));
    fireEvent.change(screen.getByLabelText("Kind of ask"), { target: { value: "position" } });
    fireEvent.change(screen.getByLabelText("Which"), { target: { value: "TE" } });
    fireEvent.click(screen.getByText("+ Add the ask"));
    await waitFor(() => expect(screen.getAllByText(/Wants a TE/).length).toBeGreaterThan(0));
    const write = db.writes.find((w) => w.op === "upsert");
    expect(write?.row).toMatchObject({ user_id: "u1", league_id: "L1", kind: "OWNER_ASK", block_key: "2|position|TE" });
  });

  it("notes a one-tap need and a trade block piece for the owner, and takes them off again (R8)", async () => {
    render(<Page initial={["owners", "owner-2"]} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "WR2" })).toBeTruthy());
    const need = screen.getByRole("button", { name: "WR2" });
    expect(need.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(need);
    await waitFor(() => expect(screen.getByRole("button", { name: "WR2" }).getAttribute("aria-pressed")).toBe("true"));
    // The note is the owner's: his Sleeper id rides in the key with the roster.
    expect(db.writes.find((w) => w.op === "upsert" && (w.row as { kind?: string }).kind === "OWNER_NEED")?.row)
      .toMatchObject({ user_id: "u1", league_id: "L1", block_key: "2|o2|WR2" });
    // The row's Wants line carries it.
    expect(screen.getAllByText(/WR2/).length).toBeGreaterThan(1);

    // The block: tap one of his players.
    const piece = screen.getByRole("button", { name: /Quinn Arm/ });
    fireEvent.click(piece);
    await waitFor(() => expect(screen.getByRole("button", { name: "Take Quinn Arm off the block" })).toBeTruthy());
    expect(db.writes.find((w) => w.op === "upsert" && (w.row as { kind?: string }).kind === "TRADE_BLOCK")?.row)
      .toMatchObject({ league_id: "L1", block_key: "2|o2|q1|" });
    expect(screen.getAllByText(/1 on the block/).length).toBeGreaterThan(0);

    // Off again.
    const before = db.writes.filter((w) => w.op === "delete").length;
    fireEvent.click(screen.getByRole("button", { name: "Take Quinn Arm off the block" }));
    fireEvent.click(screen.getByRole("button", { name: "WR2" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "WR2" }).getAttribute("aria-pressed")).toBe("false"));
    expect(screen.queryByRole("button", { name: "Take Quinn Arm off the block" })).toBeNull();
    expect(db.writes.filter((w) => w.op === "delete").length).toBe(before + 2);
  });

  it("reads an owner's players on this league's values, the numbers his roster shows (league values alignment V2)", async () => {
    render(<Page initial={["owners", "owner-2"]} />);
    await waitFor(() => expect(screen.getByRole("button", { name: /Quinn Arm/ })).toBeTruthy());
    // The pieces he could put on the block, most valuable in this league first: the back, then the quarterback
    // (the market's order is the other way round).
    const pieces = screen.getAllByRole("button", { name: /^(QB|RB|WR)?s*(Quinn Arm|Rex Runner|Wes Wideout)/ }).map((b) => b.textContent ?? "");
    expect(pieces.map((t) => ["Rex Runner", "Quinn Arm", "Wes Wideout"].find((n) => t.includes(n)))).toEqual(["Rex Runner", "Quinn Arm", "Wes Wideout"]);
  });

  it("closing Owners folds the owner inside it", async () => {
    render(<Page initial={["owners", "owner-2"]} />);
    fireEvent.click(screen.getByRole("button", { name: /^Owners/ }));
    expect(opened.at(-1)).toEqual([]);
  });

  it("shows the format, the user's dues, who owes and the bylaws", () => {
    render(<Page initial={["format"]} />);
    expect(screen.getByText(/3 teams, Superflex, full PPR/)).toBeTruthy();
    expect(screen.getByText(`${Y} paid`)).toBeTruthy();
    expect(screen.getByText("Rule 1: be nice.")).toBeTruthy();
  });

  it("lists by Max PF, lowest first, when the user is out of it, and switches the facts", () => {
    render(<Page initial={["outlook"]} extra={{ selectedLeagueOdds: { odds: new Map([[1, { playoff: 0.2, title: 0 }], [2, { playoff: 99, title: 50 }], [3, { playoff: 0.8, title: 0 }]]) } as unknown as LeaguePageProps["selectedLeagueOdds"] }} />);
    expect(screen.getByText("Picks owned")).toBeTruthy();
    expect(screen.queryByText("of 3 teams")).toBeNull(); // no Title tile when out of it
    const rows = screen.getAllByText(/Quiet Quentin|Me \(you\)|Busy Bob/).map((n) => n.textContent);
    expect(rows).toEqual(["Quiet Quentin", "Me (you)", "Busy Bob"]);
  });
});

