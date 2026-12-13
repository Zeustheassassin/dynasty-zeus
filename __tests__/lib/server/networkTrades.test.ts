// Competitor sweep W10: finding the network and reading a league's trades, with a fake Sleeper.
import { describe, it, expect } from "vitest";
import { discoverNetworkLeagues, readLeagueTrades, type NetFetch } from "@/lib/server/networkTrades";

const DYN_SF = { settings: { taxi_slots: 3, best_ball: 0 }, roster_positions: ["QB", "RB", "SUPER_FLEX", "BN"], scoring_settings: { rec: 1 }, total_rosters: 12, season: "2026" };
const DYN_1QB = { ...DYN_SF, roster_positions: ["QB", "RB", "FLEX", "BN"] };
const REDRAFT_SF = { ...DYN_SF, settings: { taxi_slots: 0, best_ball: 0 } };

function fake(routes: Record<string, unknown>) {
  const calls: string[] = [];
  const fetchJson: NetFetch = async <T,>(url: string) => {
    calls.push(url);
    const key = url.replace("https://api.sleeper.app/v1", "");
    return (key in routes ? routes[key] : null) as T | null;
  };
  return { fetchJson, calls };
}

describe("discoverNetworkLeagues", () => {
  it("reads the seeds' leaguemates' dynasty SF leagues, leaving out the seeds' own and other formats", async () => {
    const { fetchJson } = fake({
      "/user/me/leagues/nfl/2026": [{ league_id: "own1", ...DYN_SF }],
      "/league/own1/rosters": [{ roster_id: 1, owner_id: "me" }, { roster_id: 2, owner_id: "a" }, { roster_id: 3, owner_id: "b" }],
      "/user/a/leagues/nfl/2026": [{ league_id: "own1", ...DYN_SF }, { league_id: "x", ...DYN_SF }, { league_id: "q", ...DYN_1QB }],
      "/user/b/leagues/nfl/2026": [{ league_id: "x", ...DYN_SF }, { league_id: "r", ...REDRAFT_SF }],
    });
    const found = await discoverNetworkLeagues(["me"], fetchJson, { now: new Date(Date.UTC(2026, 11, 13)) });
    expect(found.leagues.map((l) => l.league_id)).toEqual(["x"]);
    expect(found.leaguemates).toBe(2);
    expect(found.failedLeaguemates).toBe(0);
    expect(found.ownLeagues).toBe(1);
  });

  it("counts a leaguemate whose list didn't read", async () => {
    const { fetchJson } = fake({
      "/user/me/leagues/nfl/2026": [{ league_id: "own1", ...DYN_SF }],
      "/league/own1/rosters": [{ roster_id: 2, owner_id: "a" }],
    });
    const found = await discoverNetworkLeagues(["me"], fetchJson, { now: new Date(Date.UTC(2026, 11, 13)) });
    expect(found.failedLeaguemates).toBe(1);
  });
});

describe("readLeagueTrades", () => {
  const trade = { transaction_id: "T1", type: "trade", status: "complete", created: 1, status_updated: Date.UTC(2026, 9, 1), roster_ids: [1, 2], adds: { "9226": 1 }, drops: { "9226": 2 }, draft_picks: [], waiver_budget: [] };
  const fmt = { teams: 12, qb: "SF" as const, ppr: 1, tep: 0 };

  it("reads each leg once and keeps each trade once", async () => {
    const { fetchJson, calls } = fake({
      "/league/L/transactions/13": [trade, { ...trade, transaction_id: "W", type: "waiver" }],
      "/league/L/transactions/14": [trade],
    });
    const read = await readLeagueTrades({ league_id: "L", season: "2026" }, fmt, [13, 14], fetchJson);
    expect(calls).toHaveLength(2);
    expect(read.ok).toBe(true);
    expect(read.rows.map((r) => r.transaction_id)).toEqual(["T1"]);
  });

  it("is not ok when a leg fails (the league is read again next run)", async () => {
    const { fetchJson } = fake({ "/league/L/transactions/14": [trade] });
    const read = await readLeagueTrades({ league_id: "L", season: "2026" }, fmt, [13, 14], fetchJson);
    expect(read.ok).toBe(false);
    expect(read.rows).toHaveLength(1);
  });
});
