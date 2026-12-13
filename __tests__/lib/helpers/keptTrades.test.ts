import { describe, it, expect } from "vitest";
import {
  myRosterInKeptTrade,
  playerTradeRows,
  rosterOwnerFromOverview,
  tradeMovesPlayer,
  utcDay,
  valueOnDay,
  type KeptTradeMe,
} from "@/lib/helpers/keptTrades";
import type { AnnotatedTransaction, LeagueOverviewEntry } from "@/lib/types";

// Competitor sweep W5: a player's trades in the user's leagues, from the kept trades. The kept owner map names each
// roster's owner (the cron writes display names), so the user's side is found by name, never by user id.

const ME: KeptTradeMe = { userId: "865", names: ["ZeustheAssassin", "zeus_user"] };
const MAP = { 1: "JakeX23", 2: "dsoltesz1985", 8: "ZeustheAssassin", 10: "chefjasper", 12: "Zenmara" };

function trade(over: Partial<AnnotatedTransaction> = {}): AnnotatedTransaction {
  return {
    transaction_id: "t1", type: "trade", status: "complete", leg: 1, week: 0, created: Date.UTC(2026, 3, 29), updated: 0,
    status_updated: Date.UTC(2026, 3, 30), roster_ids: [10, 12], adds: { 8205: 10, 12533: 12 }, drops: { 8205: 12, 12533: 10 },
    draft_picks: [], waiver_budget: [], settings: null, metadata: null, consenter_ids: [10, 12], creator: null,
    leagueName: "Dynasty 26", leagueId: "L26", rosterOwnerMap: MAP,
    ...over,
  };
}

describe("myRosterInKeptTrade", () => {
  it("finds the user's roster by his display name, not his user id", () => {
    expect(myRosterInKeptTrade(trade({ roster_ids: [8, 12] }), ME)).toBe(8);
  });

  it("matches the name however it is cased", () => {
    expect(myRosterInKeptTrade(trade({ roster_ids: [8, 12], rosterOwnerMap: { ...MAP, 8: "zeustheassassin" } }), ME)).toBe(8);
  });

  it("says no when his name is in the league but his roster isn't in the trade", () => {
    expect(myRosterInKeptTrade(trade(), ME)).toBeNull();
  });

  it("never reads the roster held today when his name is in the map (a team he took over later)", () => {
    expect(myRosterInKeptTrade(trade(), ME, () => "865")).toBeNull();
  });

  it("falls back on who holds the roster today when his name is nowhere in the map (renamed since)", () => {
    const renamed = trade({ roster_ids: [8, 12], rosterOwnerMap: { ...MAP, 8: "OldName" } });
    const owners = rosterOwnerFromOverview({ L26: { rosters: [{ roster_id: 8, owner_id: "865" }, { roster_id: 12, owner_id: "999" }] } as unknown as LeagueOverviewEntry });
    expect(myRosterInKeptTrade(renamed, ME)).toBeNull();
    expect(myRosterInKeptTrade(renamed, ME, owners)).toBe(8);
    // An earlier season's league id isn't on the account now: no fallback.
    expect(myRosterInKeptTrade({ ...renamed, leagueId: "L25" }, ME, owners)).toBeNull();
  });
});

describe("tradeMovesPlayer", () => {
  it("is a completed trade with him among the adds", () => {
    expect(tradeMovesPlayer(trade(), "8205")).toBe(true);
    expect(tradeMovesPlayer(trade(), "999")).toBe(false);
    expect(tradeMovesPlayer(trade({ status: "failed" }), "8205")).toBe(false);
    expect(tradeMovesPlayer(trade({ type: "waiver" }), "8205")).toBe(false);
    expect(tradeMovesPlayer(trade({ adds: null }), "8205")).toBe(false);
  });
});

describe("playerTradeRows", () => {
  it("gives each team's side, the team that got him first and him first in it", () => {
    const t = trade({
      roster_ids: [8, 12],
      adds: { 100: 12, 8205: 8, 200: 12 }, drops: { 100: 8, 8205: 12, 200: 8 },
      draft_picks: [
        { season: "2027", round: 2, roster_id: 8, owner_id: 12, previous_owner_id: 8, slot: "2" },
        { season: "2026", round: 1, roster_id: 3, owner_id: 12, previous_owner_id: 8, slot: "1.04" },
      ],
      waiver_budget: [{ amount: 15, receiver: 8, sender: 12 }],
    });
    const [row] = playerTradeRows([t], "8205", ME);
    expect(row.mine).toBe(true);
    expect(row.leagueName).toBe("Dynasty 26");
    expect(row.at).toBe(Date.UTC(2026, 3, 30));
    expect(row.sides.map((s) => [s.team, s.mine, s.gotHim])).toEqual([["ZeustheAssassin", true, true], ["Zenmara", false, false]]);
    expect(row.sides[0].players).toEqual(["8205"]);
    expect(row.sides[0].faab).toBe(15);
    expect(row.sides[1].players).toEqual(["100", "200"]);
    // Picks oldest season first; a bare round has no slot, a placed pick keeps its own.
    expect(row.sides[1].picks.map((p) => [p.season, p.round, p.slot, p.originalRosterId])).toEqual([["2026", 1, "1.04", 3], ["2027", 2, null, 8]]);
  });

  it("puts the team that got him first even when he came second in the trade's rosters", () => {
    const [row] = playerTradeRows([trade()], "12533", ME);
    expect(row.sides.map((s) => s.team)).toEqual(["Zenmara", "chefjasper"]);
    expect(row.mine).toBe(false);
  });

  it("reads every team of a three-team trade, the sender second", () => {
    const t = trade({ roster_ids: [1, 2, 10], adds: { 5: 10, 6: 1, 7: 2 }, drops: { 5: 2, 6: 10, 7: 1 } });
    const [row] = playerTradeRows([t], "5", ME);
    expect(row.sides.map((s) => s.team)).toEqual(["chefjasper", "dsoltesz1985", "JakeX23"]);
  });

  it("names a roster the map doesn't hold as Team n", () => {
    const [row] = playerTradeRows([trade({ rosterOwnerMap: {} })], "8205", ME);
    expect(row.sides.map((s) => s.team)).toEqual(["Team 10", "Team 12"]);
  });

  it("shows each trade once, newest first, and only trades that moved him", () => {
    const rows = playerTradeRows([
      trade({ transaction_id: "a", status_updated: Date.UTC(2026, 4, 1) }),
      trade({ transaction_id: "b", status_updated: Date.UTC(2026, 9, 1) }),
      trade({ transaction_id: "a", status_updated: Date.UTC(2026, 4, 1), leagueId: "L27" }),
      trade({ transaction_id: "c", adds: { 1: 10 }, drops: { 1: 12 } }),
    ], "8205", ME);
    expect(rows.map((r) => r.transactionId)).toEqual(["b", "a"]);
  });

  it("dates a trade by its proposal when Sleeper gives no acceptance time", () => {
    const [row] = playerTradeRows([trade({ status_updated: undefined })], "8205", ME);
    expect(row.at).toBe(Date.UTC(2026, 3, 29));
  });
});

describe("valueOnDay", () => {
  const h = [{ date: "2026-04-01", value: 100 }, { date: "2026-04-10", value: 200 }, { date: "2026-04-11", value: 210 }];
  it("is the last saved value on or before the day", () => {
    expect(valueOnDay(h, "2026-04-10")).toBe(200);
    expect(valueOnDay(h, "2026-04-12")).toBe(210);
    expect(valueOnDay(h, "2026-04-05")).toBe(100);
  });
  it("is null before the history starts or across a gap of more than a week", () => {
    expect(valueOnDay(h, "2026-03-31")).toBeNull();
    expect(valueOnDay(h, "2026-04-09")).toBeNull();
    expect(valueOnDay(h, "2026-04-30")).toBeNull();
    expect(valueOnDay([], "2026-04-10")).toBeNull();
  });
  it("reads the trade's day in UTC, as the history is saved", () => {
    expect(utcDay(Date.UTC(2026, 3, 30, 23, 30))).toBe("2026-04-30");
  });
});
