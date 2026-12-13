// Competitor sweep W10: trades in other leagues, the rules.
import { describe, it, expect } from "vitest";
import { compactTrade, formatLabel, isNetworkFormat, legsToRead, outsideTradeView, sampleNetworkLeagues, tradesWithin } from "@/lib/helpers/networkTrades";
import type { SleeperTransaction } from "@/lib/types";

const FORMAT = { teams: 12, qb: "SF" as const, ppr: 1, tep: 0.5 };
const LEAGUE = { league_id: "L1", season: "2026" };
function tx(over: Partial<SleeperTransaction> = {}): SleeperTransaction {
  return {
    transaction_id: "T1", type: "trade", status: "complete", leg: 3, week: 3, created: Date.UTC(2026, 8, 20), updated: 0,
    status_updated: Date.UTC(2026, 8, 22), roster_ids: [2, 5], adds: { "9226": 2, "100": 5, "200": 5 }, drops: { "9226": 5, "100": 2, "200": 2 },
    draft_picks: [
      { season: "2027", round: 1, roster_id: 2, owner_id: 5, previous_owner_id: 2 },
      { season: "2028", round: 2, roster_id: 7, owner_id: 2, previous_owner_id: 5 },
    ] as SleeperTransaction["draft_picks"],
    waiver_budget: [{ sender: 2, receiver: 5, amount: 15 }], settings: null, metadata: null, consenter_ids: [], ...over,
  };
}

describe("compactTrade", () => {
  it("keeps each team's side, every player, the acceptance time and the format, and no names", () => {
    const row = compactTrade(tx(), LEAGUE, FORMAT)!;
    expect(row.transaction_id).toBe("T1");
    expect(row.completed_at).toBe("2026-09-22T00:00:00.000Z");
    expect(row.player_ids).toEqual(["100", "200", "9226"]);
    expect(row.sides).toEqual([
      { roster: 2, players: ["9226"], picks: [{ season: "2028", round: 2, from: 7 }], faab: 0 },
      { roster: 5, players: ["100", "200"], picks: [{ season: "2027", round: 1, from: 2 }], faab: 15 },
    ]);
    expect(row).toMatchObject({ teams: 12, qb: "SF", ppr: 1, tep: 0.5, season: "2026", league_id: "L1" });
    expect(JSON.stringify(row)).not.toMatch(/name|owner/i);
  });

  it("drops anything that isn't a completed trade with a player in it", () => {
    expect(compactTrade(tx({ status: "failed" }), LEAGUE, FORMAT)).toBeNull();
    expect(compactTrade(tx({ type: "waiver" }), LEAGUE, FORMAT)).toBeNull();
    expect(compactTrade(tx({ adds: null }), LEAGUE, FORMAT)).toBeNull();
  });

  it("falls back to the proposal time", () => {
    expect(compactTrade(tx({ status_updated: undefined }), LEAGUE, FORMAT)!.completed_at).toBe("2026-09-20T00:00:00.000Z");
  });
});

describe("isNetworkFormat", () => {
  it("takes superflex and 2QB, not 1QB or IDP", () => {
    expect(isNetworkFormat({ roster_positions: ["QB", "RB", "SUPER_FLEX", "BN"] })).toBe(true);
    expect(isNetworkFormat({ roster_positions: ["QB", "QB", "RB"] })).toBe(true);
    expect(isNetworkFormat({ roster_positions: ["QB", "RB", "FLEX"] })).toBe(false);
    expect(isNetworkFormat({ roster_positions: ["QB", "SUPER_FLEX", "LB"] })).toBe(false);
  });
});

describe("formatLabel", () => {
  it("leaves out the usual 1 PPR and no TE premium", () => {
    expect(formatLabel({ teams: 12, qb: "SF", ppr: 1, tep: 0 })).toBe("12 teams · SF");
    expect(formatLabel({ teams: 10, qb: "2QB", ppr: 0.5, tep: 0.75 })).toBe("10 teams · 2QB · 0.5 PPR · TE +0.75");
    expect(formatLabel({ teams: 14, qb: "SF", ppr: 0, tep: 1 })).toBe("14 teams · SF · no PPR · TE +1");
  });
});

describe("sampleNetworkLeagues", () => {
  it("is the same leagues whatever the order, and a league's place doesn't depend on the others", () => {
    const leagues = Array.from({ length: 50 }, (_, i) => ({ league_id: String(1_000_000 + i * 7919) }));
    const a = sampleNetworkLeagues(leagues, 10).map((l) => l.league_id);
    const b = sampleNetworkLeagues([...leagues].reverse(), 10).map((l) => l.league_id);
    expect(a).toEqual(b);
    expect(a).toHaveLength(10);
    // Dropping a league outside the sample changes nothing.
    const outside = leagues.find((l) => !a.includes(l.league_id))!;
    expect(sampleNetworkLeagues(leagues.filter((l) => l !== outside), 10).map((l) => l.league_id)).toEqual(a);
  });
});

describe("legsToRead", () => {
  it("reads a new league's season so far, an up-to-date one this leg and the last", () => {
    expect(legsToRead(14, 0)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    expect(legsToRead(14, 9)).toEqual([10, 11, 12, 13, 14]);
    expect(legsToRead(14, 13)).toEqual([13, 14]);
    expect(legsToRead(14, 14)).toEqual([13, 14]);
    expect(legsToRead(1, 0)).toEqual([1]);
    expect(legsToRead(1, 17)).toEqual([1]); // a new season's state on a league read last season
    expect(legsToRead(0, 0)).toEqual([1]);
  });
});

describe("outsideTradeView", () => {
  it("puts the team that got him first, him first among its players", () => {
    const row = compactTrade(tx({ adds: { "100": 2, "9226": 2 }, drops: { "100": 5, "9226": 5 } }), LEAGUE, FORMAT)!;
    const v = outsideTradeView(row, "9226")!;
    expect(v.got.roster).toBe(2);
    expect(v.got.players).toEqual(["9226", "100"]);
    expect(v.others.map((s) => s.roster)).toEqual([5]);
    expect(outsideTradeView(row, "555")).toBeNull();
    expect(tradesWithin([v], 30, Date.UTC(2026, 9, 10))).toBe(1);
    expect(tradesWithin([v], 30, Date.UTC(2026, 11, 10))).toBe(0);
  });
});
