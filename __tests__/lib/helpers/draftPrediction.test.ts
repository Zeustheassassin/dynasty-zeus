import { describe, it, expect } from "vitest";
import type { RookieBoardPlayer, SleeperDraftPick } from "@/lib/types";
import {
  OWNER_PICK_PRIOR, OWNER_PICK_WEIGHT, OWNER_PICK_WEIGHT_ROUND1, PREDICTION_MARKET_WEIGHT, PREDICTION_RANK_SHIFT,
  isRookiePicks, marketOrder, marketPlaces, ownerPickSignal, ownerTookShare, pickNameIds, pickScore,
  predictDraftPicks, predictionWhy, type OtherDraft, type OwnerPickSignal, type PredictDraftInput,
} from "@/lib/helpers/draftPrediction";

// Stage 6 of the 2026-11-27 positional value plan (draft board sync stage 6): the
// old engine took the market's best available every time (35.3% right on the
// user's 35 drafts of 2026). The new one adds each manager's picks in his other
// rookie drafts of the class (39.1%); roster need and older habits are out.

const rookie = (id: string, position = "WR", over: Partial<RookieBoardPlayer> = {}): RookieBoardPlayer =>
  ({ player_id: id, name: `Player ${id.toUpperCase()}`, position, team: "", adp: 9999, fcValue: 0, ...over });
const MARKET = ["a", "b", "c", "d", "e", "f", "g", "h"].map((id) => rookie(id));
const pick = (player_id: string, picked_by: string, years_exp = "0"): Pick<SleeperDraftPick, "player_id" | "picked_by" | "metadata"> =>
  ({ player_id, picked_by, metadata: { first_name: "Player", last_name: player_id.toUpperCase(), years_exp } });
const done = (draftId: string, picks: ReturnType<typeof pick>[]): OtherDraft => ({ draftId, complete: true, picks });
const live = (draftId: string, picks: ReturnType<typeof pick>[]): OtherDraft => ({ draftId, complete: false, picks });

describe("pickScore", () => {
  it("is the market place on a log scale, shifted, plus the manager's share (weaker in round 1)", () => {
    expect(pickScore(1, 0, 2)).toBeCloseTo(-PREDICTION_MARKET_WEIGHT * Math.log(1 + PREDICTION_RANK_SHIFT));
    // Deep in the order the places run together: 30 vs 31 is far closer than 1 vs 2.
    expect(pickScore(1, 0, 2) - pickScore(2, 0, 2)).toBeGreaterThan(10 * (pickScore(30, 0, 2) - pickScore(31, 0, 2)));
    expect(pickScore(5, 0.5, 2) - pickScore(5, 0, 2)).toBeCloseTo(OWNER_PICK_WEIGHT * 0.5);
    expect(pickScore(5, 0.5, 1) - pickScore(5, 0, 1)).toBeCloseTo(OWNER_PICK_WEIGHT_ROUND1 * 0.5);
    expect(OWNER_PICK_WEIGHT_ROUND1).toBeLessThan(OWNER_PICK_WEIGHT);
  });
});

describe("ownerPickSignal / ownerTookShare", () => {
  it("counts a manager's other rookie drafts with a pick of his, and what he took in them", () => {
    const drafts = [
      done("d1", [pick("a", "x"), pick("c", "m1"), pick("b", "y")]),
      done("d2", [pick("c", "m1"), pick("a", "y")]),
      live("d3", [pick("a", "z"), pick("d", "m1")]),
      done("d4", [pick("c", "y")]), // no pick of his: not counted
      done("now", [pick("c", "m1")]), // the draft being predicted
    ];
    const s = ownerPickSignal(["m1"], drafts, "now")!;
    expect(s).toMatchObject({ drafts: 3, completeDrafts: 2 });
    expect(s.took.get("c")).toBe(2);
    expect(s.took.get("d")).toBe(1);
    // The live draft has settled the players gone there (a, d), not the rest.
    expect(s.goneInLive.get("a")).toBe(1);
    expect(s.goneInLive.has("c")).toBe(false);
    expect(ownerTookShare(s, "c")).toEqual({ took: 2, of: 2, share: 2 / (2 + OWNER_PICK_PRIOR) });
    expect(ownerTookShare(s, "d")).toEqual({ took: 1, of: 3, share: 1 / (3 + OWNER_PICK_PRIOR) });
    expect(ownerTookShare(s, "a")).toEqual({ took: 0, of: 3, share: 0 });
    expect(ownerTookShare(null, "c").share).toBe(0);
  });

  it("joins co-owners, skips drafts that aren't rookie drafts, and is null with nothing to go on", () => {
    const vets = done("vet", [pick("v1", "m1", "6"), pick("v2", "y", "4"), pick("a", "z")]);
    const drafts = [done("d1", [pick("a", "m1")]), done("d2", [pick("a", "co")]), vets];
    const s = ownerPickSignal(["m1", "co"], drafts)!;
    expect(s.drafts).toBe(2);
    expect(s.took.get("a")).toBe(2);
    expect(isRookiePicks(vets.picks)).toBe(false);
    expect(ownerPickSignal(["nobody"], drafts)).toBeNull();
    expect(ownerPickSignal([], drafts)).toBeNull();
  });

  it("maps pick names to Sleeper ids for board prospects with no id", () => {
    expect(pickNameIds([done("d1", [pick("qz", "m1")])]).get("playerqz")).toBe("qz");
  });
});

describe("marketOrder", () => {
  const pool = [
    rookie("a", "WR", { adp: 3 }), rookie("b", "RB", { adp: 1 }), rookie("c", "QB", { adp: 2 }), rookie("d", "TE"),
  ];
  const value: Record<string, number> = { a: 5000, b: 4000, c: 6000 };
  it("without the consensus: FantasyCalc value, then ADP, then the pool's order", () => {
    const out = marketOrder(pool, { valueOf: (r) => value[r.player_id!] ?? 0, consensusPickOf: () => undefined, consensusActive: false });
    expect(out.map((r) => r.player_id)).toEqual(["c", "a", "b", "d"]);
  });
  it("with the consensus: its average pick first, then the rest by value", () => {
    const avg: Record<string, number> = { b: 1.4, d: 2.2 };
    const out = marketOrder(pool, { valueOf: (r) => value[r.player_id!] ?? 0, consensusPickOf: (r) => avg[r.player_id!], consensusActive: true });
    expect(out.map((r) => r.player_id)).toEqual(["b", "d", "c", "a"]);
  });
  it("places every rookie by id and name", () => {
    expect(marketPlaces(MARKET.slice(0, 2))).toEqual({ byPlayerId: { a: 1, b: 2 }, byName: { playera: 1, playerb: 2 } });
  });
});

describe("predictDraftPicks", () => {
  // 3 teams, 2 rounds, linear: roster r takes pick r of each round. The user is roster 3.
  const base = (over: Partial<PredictDraftInput> = {}): PredictDraftInput => ({
    numTeams: 3,
    numRounds: 2,
    slotOwner: new Map([["1.01", 1], ["1.02", 2], ["1.03", 3], ["2.01", 1], ["2.02", 2], ["2.03", 3]]),
    mySlots: new Set(["1.03", "2.03"]),
    madeByPickNo: new Map(),
    nameOfPlayer: (id) => `Player ${id.toUpperCase()}`,
    market: MARKET,
    myList: [MARKET[5], MARKET[0], MARKET[6]],
    boardRankOf: (r) => [MARKET[5], MARKET[0], MARKET[6]].indexOf(r) + 1,
    setPicks: {},
    drafted: new Set(),
    signals: new Map(),
    nameIds: new Map(),
    ...over,
  });
  const names = (out: ReturnType<typeof predictDraftPicks>) =>
    Object.fromEntries(Object.entries(out).map(([slot, p]) => [slot, p.player_id]));

  it("with nothing known about the managers, everyone else takes the best available; the user goes down the board", () => {
    const out = predictDraftPicks(base());
    expect(names(out)).toEqual({ "1.01": "a", "1.02": "b", "1.03": "f", "2.01": "c", "2.02": "d", "2.03": "g" });
    expect(out["1.01"]).toMatchObject({ basis: "market", poolRank: 1, ownerTook: null });
    expect(out["1.03"]).toMatchObject({ basis: "board", boardRank: 1, poolRank: 6 });
  });

  it("a manager who took a player in his other drafts takes him over the best available", () => {
    // Team 2 took "e" in 4 of 4 other drafts: share 4/7. In round 2 that outweighs the market's
    // c (3rd) and d (4th) for e (5th); in round 1, against a and b, it doesn't.
    const s: OwnerPickSignal = { drafts: 4, completeDrafts: 4, took: new Map([["e", 4]]), goneInLive: new Map() };
    const out = predictDraftPicks(base({ signals: new Map([[2, s]]) }));
    expect(out["1.02"].player_id).toBe("b");
    expect(out["1.02"]).toMatchObject({ basis: "market", ownerTook: { took: 0, of: 4, drafts: 4 } });
    expect(out["2.02"].player_id).toBe("e");
    expect(out["2.02"]).toMatchObject({ basis: "manager", poolRank: 5, ownerTook: { took: 4, of: 4, drafts: 4 } });
    // Without the signal, round 1 would read the same and round 2 different: so the round-1 weight is what holds b.
    expect(pickScore(2, 0, 1)).toBeGreaterThan(pickScore(5, 4 / (4 + OWNER_PICK_PRIOR), 1));
    expect(pickScore(5, 4 / (4 + OWNER_PICK_PRIOR), 2)).toBeGreaterThan(pickScore(3, 0, 2));
  });

  it("one draft of one is a weak hint: it doesn't jump the market far", () => {
    const s: OwnerPickSignal = { drafts: 1, completeDrafts: 1, took: new Map([["h", 1]]), goneInLive: new Map() };
    const out = predictDraftPicks(base({ signals: new Map([[1, s]]) }));
    expect(out["2.01"].player_id).toBe("c");
  });

  it("made picks fill their slot by overall pick number and leave the pool; set picks hold", () => {
    const out = predictDraftPicks(base({
      madeByPickNo: new Map([[1, { player_id: "b" }]]),
      drafted: new Set(["b"]),
      setPicks: { "1.03": "g" },
    }));
    expect(out["1.01"]).toBeUndefined();
    expect(out["1.02"].player_id).toBe("a");
    expect(out["1.03"]).toMatchObject({ player_id: "g", basis: "board", poolRank: 0 });
    expect(out["2.03"].player_id).toBe("f");
  });

  it("labels slots by pick in round (allPicks' labels), so overall pick 4 is 2.01 in a snake draft too", () => {
    const out = predictDraftPicks(base({ madeByPickNo: new Map([[4, { player_id: "c" }]]), drafted: new Set(["c"]) }));
    expect(out["2.01"]).toBeUndefined();
    expect(out["2.03"]).toBeDefined();
  });

  it("a board prospect without a Sleeper id reads the manager's picks by name", () => {
    const noId = rookie("x", "RB", { player_id: null, name: "Player Qz" });
    const s: OwnerPickSignal = { drafts: 5, completeDrafts: 5, took: new Map([["qz", 5]]), goneInLive: new Map() };
    const out = predictDraftPicks(base({ market: [...MARKET.slice(0, 4), noId], signals: new Map([[1, s]]), nameIds: new Map([["playerqz", "qz"]]) }));
    expect(out["2.01"]).toMatchObject({ name: "Player Qz", basis: "manager" });
  });
});

describe("predictionWhy", () => {
  it("says where the market has him and what the manager did elsewhere", () => {
    expect(predictionWhy({ basis: "manager", poolRank: 9, boardRank: 0, ownerTook: { took: 3, of: 4, drafts: 5 } }))
      .toBe("Market #9, over the best available: this manager took him in 3 of 4 (of his 5 other rookie drafts this year, the ones that have settled him).");
    expect(predictionWhy({ basis: "market", poolRank: 2, boardRank: 0, ownerTook: null }))
      .toBe("Market #2, the best available: none of this manager's other rookie drafts this year to go on.");
    expect(predictionWhy({ basis: "market", poolRank: 2, boardRank: 0, ownerTook: { took: 0, of: 1, drafts: 1 } }))
      .toBe("Market #2, the best available. Nothing in this manager's 1 other rookie draft this year moves it.");
    expect(predictionWhy({ basis: "board", poolRank: 6, boardRank: 1, ownerTook: null })).toBe("Your board: #1 on it, the first one left.");
  });
});
