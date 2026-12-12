// Startup draft plan S5 (2026-12-10): the Startup Board's read of the pool. The user, 12/09: "you need to take one of
// these 3 now because they are the best overall blend". Tiers are value brackets from the top (his Rookie Big Board
// rule, 11/17: brackets counted down from the top, and "if a tier is skipped then actually skip a tier").

import { describe, it, expect } from "vitest";
import { BEST_NOW, TIER_STEP, leagueStartupDraft, startupBoard, tierOf, tierRange } from "@/lib/helpers/startupBoard";
import { buildStartupPool, type StartupPoolInput } from "@/lib/helpers/startupPool";

const player = (name: string, position: string) => ({ full_name: name, position, team: "KC", age: 25 });
const PLAYERS = {
  a: player("Alpha Back", "RB"), b: player("Bravo Wide", "WR"), c: player("Charlie Pass", "QB"), d: player("Delta End", "TE"),
  e: player("Echo Wide", "WR"), f: player("Foxtrot Back", "RB"),
};
// Blends (both sides equal, so the blend is the value): 10000, 8000, 7999, 6400, 5000, 1000.
const VALUES = { a: 10000, b: 8000, c: 7999, d: 6400, e: 5000, f: 1000 };
const input = (over: Partial<StartupPoolInput> = {}): StartupPoolInput => ({
  kind: "rookies", players: PLAYERS, market: VALUES, model: new Map(Object.entries(VALUES)), ...over,
});

// 2026-12-12: with Sleeper's ADP switched off the room column reads the room's own board, never the ADP.
describe("startupBoard with the ADP off", () => {
  it("every row reads the pick where the room's board has him, less his place on this board", () => {
    const pool = buildStartupPool(input({ adp: new Map([["a", 40], ["b", 1]]) }));
    const on = startupBoard(pool);
    expect(on.rows.find((r) => r.key === "a")).toMatchObject({ room: 39, roomPick: null });
    const off = startupBoard(pool, undefined, null, new Map([["a", 3], ["b", 1], ["c", 2]]));
    const r = (key: string) => off.rows.find((x) => x.key === key)!;
    expect(r("a")).toMatchObject({ rank: 1, roomPick: 3, room: 2 });
    expect(r("b")).toMatchObject({ rank: 2, roomPick: 1, room: -1 });
    // A row the room's board doesn't hold has no reading (and the ADP isn't used in its place).
    expect(r("d")).toMatchObject({ roomPick: null, room: null });
    // Tiers and the three to take are the blend's either way.
    expect(off.best.map((b) => b.row.key)).toEqual(on.best.map((b) => b.row.key));
    expect(off.tiers).toEqual(on.tiers);
  });
});

describe("tierOf: brackets of 80% counted down from the best value", () => {
  it("a tier's floor is 80% of its ceiling, and a bracket holds its lower edge", () => {
    expect(TIER_STEP).toBe(0.8);
    expect(tierOf(10000, 10000)).toBe(1);
    expect(tierOf(8000, 10000)).toBe(1);
    expect(tierOf(7999, 10000)).toBe(2);
    expect(tierOf(6400, 10000)).toBe(2);
    expect(tierOf(6399, 10000)).toBe(3);
    expect(tierOf(5120, 10000)).toBe(3);
    expect(tierOf(1000, 10000)).toBe(11);
  });

  it("nothing above tier 1, and no tier for a row worth nothing", () => {
    expect(tierOf(12000, 10000)).toBe(1);
    expect(tierOf(0, 10000)).toBeNull();
    expect(tierOf(500, 0)).toBeNull();
  });

  it("the range a tier is shown with is the whole values it holds", () => {
    expect(tierRange(10000, 1)).toEqual({ from: 8000, to: 10000 });
    expect(tierRange(10000, 2)).toEqual({ from: 6400, to: 7999 });
    expect(tierRange(10000, 3)).toEqual({ from: 5120, to: 6399 });
    // A top that doesn't divide evenly: every whole value lands in the tier its range names.
    const top = 11605;
    for (const tier of [1, 2, 3, 4, 9]) {
      const { from, to } = tierRange(top, tier);
      expect(tierOf(from, top)).toBe(tier);
      expect(tierOf(to, top)).toBe(tier);
      expect(tierOf(from - 1, top)).toBe(tier + 1);
    }
  });
});

describe("startupBoard", () => {
  it("gives every row its tier from the pool's best, and skips an empty bracket's number", () => {
    const board = startupBoard(buildStartupPool(input()));
    expect(board.top).toBe(10000);
    expect(board.rows.map((r) => [r.key, r.tier])).toEqual([["a", 1], ["b", 1], ["c", 2], ["d", 2], ["e", 4], ["f", 11]]);
    // Tier 3 (5,120 to 6,399) holds nobody: it isn't listed, and tier 4 keeps its number.
    expect(board.tiers.map((t) => [t.tier, t.from, t.to, t.total, t.left])).toEqual([
      [1, 8000, 10000, 2, 2], [2, 6400, 7999, 2, 2], [4, 4096, 5119, 1, 1], [11, 859, 1073, 1, 1],
    ]);
  });

  it("names the first three that can be taken, each with how many are left in his tier", () => {
    expect(BEST_NOW).toBe(3);
    const fresh = startupBoard(buildStartupPool(input()));
    expect(fresh.best.map((b) => [b.row.key, b.leftInTier])).toEqual([["a", 2], ["b", 2], ["c", 2]]);
    expect(fresh).toMatchObject({ taken: 0, left: 6 });

    const later = startupBoard(buildStartupPool(input({ drafted: new Set(["a", "c"]) })));
    expect(later.best.map((b) => [b.row.key, b.leftInTier])).toEqual([["b", 1], ["d", 1], ["e", 1]]);
    expect(later).toMatchObject({ taken: 2, left: 4 });
    // The tiers are of the whole pool: a taken row keeps its tier, and the top doesn't move when the best is gone.
    expect(later.top).toBe(10000);
    expect(later.rows.find((r) => r.key === "a")).toMatchObject({ taken: true, open: false, tier: 1 });
    expect(later.tiers[0]).toMatchObject({ tier: 1, total: 2, left: 1 });
  });

  it("a kicker startup: only the pick the next kicker stands for can be taken, and it counts in its tier", () => {
    const pool = buildStartupPool(input({
      kind: "kickers",
      picks: { season: "2027", teams: 2, rounds: 2, taken: 1, values: { "2027-1.01": 9000, "2027-1.02": 7000, "2027-2.01": 6500, "2027-2.02": 900 } },
    }));
    const board = startupBoard(pool);
    const pick = (slot: string) => board.rows.find((r) => r.key === `pick:${slot}`)!;
    expect(pick("1.01")).toMatchObject({ taken: true, open: false, tier: 1 });
    expect(pick("1.02")).toMatchObject({ taken: false, open: true, tier: 2 });
    // 2.01 is worth more than Delta End but can't be had until 1.02 is gone.
    expect(pick("2.01")).toMatchObject({ taken: false, open: false, tier: 2 });
    expect(board.best.map((b) => b.row.key)).toEqual(["a", "b", "c"]);
    // Tier 2: Charlie Pass, pick 1.02, pick 2.01, Delta End; three of them can be taken now.
    expect(board.tiers.find((t) => t.tier === 2)).toMatchObject({ total: 4, left: 3 });
    expect(board.left).toBe(7);
  });

  it("the room: Sleeper's ADP less his place among the players, picks not counted", () => {
    const pool = buildStartupPool(input({
      kind: "kickers", adp: new Map([["a", 1.2], ["d", 30.4], ["f", 3]]),
      picks: { season: "2027", teams: 2, rounds: 1, taken: 0, values: { "2027-1.01": 9000, "2027-1.02": 7000 } },
    }));
    const board = startupBoard(pool);
    const row = (key: string) => board.rows.find((r) => r.key === key)!;
    // Delta End is 6th in the pool behind two picks, 4th among the players.
    expect(row("d")).toMatchObject({ rank: 6, playerRank: 4, room: 26 });
    expect(row("a")).toMatchObject({ playerRank: 1, room: 0 });
    expect(row("f")).toMatchObject({ playerRank: 6, room: -3 });
    expect(row("b")).toMatchObject({ playerRank: 2, room: null });
    expect(row("pick:1.01")).toMatchObject({ playerRank: null, room: null, usual: null });

    // S6: with the user's past kicker startups, a pick's room is where they took that kicker less its place here.
    const withRoom = startupBoard(pool, undefined, (n) => (n === 1 ? { pickNo: 19, slot: "10.01", from: 14, to: 28, drafts: 3 } : null));
    const r = (key: string) => withRoom.rows.find((x) => x.key === key)!;
    expect(r("pick:1.01")).toMatchObject({ rank: 2, usual: { pickNo: 19 }, room: 17 });
    expect(r("pick:1.02")).toMatchObject({ usual: null, room: null });
    expect(r("d")).toMatchObject({ room: 26, usual: null });
  });

  it("an empty pool is an empty board", () => {
    expect(startupBoard({ rows: [] })).toMatchObject({ rows: [], top: 0, tiers: [], best: [], taken: 0, left: 0 });
  });

  it("a pool whose picks have no price: the picks get no tier", () => {
    const pool = buildStartupPool(input({ kind: "kickers", picks: { season: "2027", teams: 2, rounds: 1, taken: 0, values: {} } }));
    expect(pool.picksUnpriced).toBe(true);
    expect(startupBoard(pool).rows.filter((r) => r.kind === "pick").map((r) => r.tier)).toEqual([null, null]);
  });
});

describe("leagueStartupDraft: the league's startup among the drafts the watch lists", () => {
  const d = (draft_id: string, league_id: string, rounds: number, status: string) => ({ draft_id, league_id, status, settings: { rounds, teams: 12 } });

  it("is the draft over six rounds, never the league's rookie draft or another league's startup", () => {
    const drafts = [d("rookie", "L1", 4, "pre_draft"), d("startup", "L1", 30, "drafting"), d("other", "L2", 28, "drafting")];
    expect(leagueStartupDraft(drafts, "L1")?.draft_id).toBe("startup");
    expect(leagueStartupDraft(drafts, "L3")).toBeNull();
    expect(leagueStartupDraft(drafts, null)).toBeNull();
    expect(leagueStartupDraft([d("rookie", "L1", 4, "drafting")], "L1")).toBeNull();
  });

  it("takes the one not finished over a finished one, and a finished one when it is all there is", () => {
    const done = d("old", "L1", 30, "complete"), next = d("new", "L1", 30, "pre_draft");
    expect(leagueStartupDraft([done, next], "L1")?.draft_id).toBe("new");
    expect(leagueStartupDraft([done], "L1")?.draft_id).toBe("old");
  });
});
