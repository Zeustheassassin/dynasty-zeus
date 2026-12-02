import { describe, expect, it } from "vitest";
import {
  ALL_LEAGUES_FRESH_MS, boardIsFresh, leagueBoardSetup, mergeAllLeagues, offerAttempt, type AllLeagueContext, type AllLeagueOffer, type LeagueBoardSummary,
} from "../../../../lib/helpers/generator/allLeagues";
import type { SleeperLeague } from "../../../../lib/types";

const offer = (leagueId: string, key: string, score: number, over: Partial<AllLeagueOffer> = {}): AllLeagueOffer => ({
  leagueId, leagueName: `League ${leagueId}`, key, partnerRosterId: 2, partnerName: "Sam",
  give: [{ kind: "player", id: "p1", name: "A", pos: "WR", age: 24, market: 3000 }, { kind: "pick", key: "2027-1-1", label: "2027 Rd 1", market: 2500 }],
  get: [{ kind: "player", id: "p2", name: "B", pos: "RB", age: 23, market: 5600 }],
  chance: 0.12, gain: 400, theirs: 200, score, purpose: "now", shape: "2 for 1", longShot: false, edge: -0.02, timing: 0,
  prediction: { v: "2026-12-01", p: 0.12, lo: 0.06, hi: 0.2, x: {} as never, deals: 0, qbs: 1 },
  ...over,
});
const board = (leagueId: string, offers: AllLeagueOffer[]): LeagueBoardSummary => ({ leagueId, leagueName: `League ${leagueId}`, builtAt: 0, direction: null, offers, typicalChance: 0.075 });

describe("the all-leagues board", () => {
  it("merges the boards best first, at most a few from one league, leaving out what the log holds back", () => {
    const boards = [
      board("A", [offer("A", "a1", 90), offer("A", "a2", 80), offer("A", "a3", 70), offer("A", "a4", 60)]),
      board("B", [offer("B", "b1", 85), offer("B", "b2", 10)]),
    ];
    expect(mergeAllLeagues(boards, { perLeague: 3 }).map((o) => o.key)).toEqual(["a1", "b1", "a2", "a3", "b2"]);
    expect(mergeAllLeagues(boards, { perLeague: 2, limit: 3 }).map((o) => o.key)).toEqual(["a1", "b1", "a2"]);
    expect(mergeAllLeagues(boards, { hidden: (o) => o.key === "a1" }).map((o) => o.key)[0]).toBe("b1");
  });

  it("logs an offer as sent from the Finder with the chance the board gave it", () => {
    const o = offer("A", "a1", 90);
    const a = offerAttempt(o);
    expect(a).toMatchObject({ league_id: "A", partner_roster_id: 2, source: "FINDER", initiated_by: "ME", status: "PENDING", prediction: o.prediction });
    expect(a.give_players).toEqual([{ player_id: "p1", name: "A", position: "WR", value: 3000 }]);
    expect(a.give_picks).toEqual([{ key: "2027-1-1", label: "2027 Rd 1", value: 2500 }]);
    expect(a.receive_players).toHaveLength(1);
    expect(a.receive_picks).toEqual([]);
  });

  it("rebuilds a kept board when it is old or built before a change", () => {
    expect(boardIsFresh({ builtAt: 1000 }, 1000 + ALL_LEAGUES_FRESH_MS - 1)).toBe(true);
    expect(boardIsFresh({ builtAt: 1000 }, 1000 + ALL_LEAGUES_FRESH_MS)).toBe(false);
    expect(boardIsFresh({ builtAt: 1000 }, 2000, 1500)).toBe(false);
  });

  it("builds nothing in a league whose trade deadline has passed", () => {
    const league = { league_id: "A", name: "A", season: "2026", settings: { trade_deadline: 11 } } as unknown as SleeperLeague;
    const ctx = { nflState: { week: 13, season_type: "regular", season: "2026" } } as unknown as AllLeagueContext;
    expect(leagueBoardSetup({ league, rosters: [], picks: [], userMap: {}, myRosterId: 1 }, ctx)).toEqual({ kind: "closed", deadline: 11 });
  });
});
