// The rules written from the user's first 50 "Makes no sense" answers (the 2026-12-04 answers plan, stages A–C):
// young players as owners hold them, the quarterback room, and late picks.

import { describe, it, expect } from "vitest";
import { appLeagueDirections, type AppDirectionInput } from "@/lib/helpers/direction/appDirections";
import { appValueEngine } from "@/lib/helpers/valueEngine/appEngine";
import type { EngineAsset, PlayerAsset, TradeInput } from "@/lib/helpers/valueEngine/engine";
import {
  buildTradeBoard, heldYoung, qbCountOf, qbRoomBreak, qbRoomOf, readOffer, seenEdge, seenShare, withoutAnswerRules, youngShare, GENERATOR_MODEL, NO_QBS,
  type BoardInput, type GeneratorModel,
} from "@/lib/helpers/generator/tradeBoard";
import { cornerstoneTopUp, gainContext, isCornerstone, timeProfile, SELLER_WEIGHTS } from "@/lib/helpers/generator/tradeGain";
import { whyText } from "@/lib/helpers/generator/offerCheck";

const LEAGUE = { roster_positions: ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "SUPER_FLEX", "BN", "BN", "BN", "BN"], scoring_settings: { rec_yd: 0.1, rush_yd: 0.1, pass_yd: 0.04 } };
const POSITIONS = ["QB", "QB", "QB", "RB", "RB", "RB", "WR", "WR", "WR", "WR", "TE", "TE"];
const ODDS = [{ playoff: 96, title: 40 }, { playoff: 88, title: 30 }, { playoff: 70, title: 18 }, { playoff: 40, title: 8 }, { playoff: 10, title: 3 }, { playoff: 2, title: 1 }];

/** Six teams of twelve, the generator tests' league. `trend30`: the market's 30-day change by player. */
function build(opts: { trend30?: Record<string, number> } = {}) {
  const players: Record<string, { position: string; age: number; full_name: string; years_exp: number }> = {};
  const dynasty: Record<string, number> = {}, redraft: Record<string, number> = {};
  const rosters = [1.25, 1.15, 1.05, 0.95, 0.8, 0.65].map((lv, t) => ({
    roster_id: t + 1,
    players: POSITIONS.map((pos, n) => {
      const id = `${pos}${t + 1}${String.fromCharCode(97 + n)}`;
      const tilt = pos === "WR" ? (t % 2 ? 1.35 : 0.7) : pos === "RB" ? (t % 2 ? 0.7 : 1.35) : 1;
      players[id] = { position: pos, age: 23 + ((n * 3 + t) % 9), full_name: id, years_exp: 4 };
      dynasty[id] = Math.round(lv * tilt * (6200 - 430 * n));
      redraft[id] = Math.round(lv * tilt * (5000 - 380 * n) * (players[id].age >= 29 ? 1.25 : 0.9));
      return id;
    }),
  }));
  const picks = [2027, 2028, 2029].flatMap((season) => [1, 2, 3].flatMap((round) => rosters.map((r) => ({ season, round, roster_id: r.roster_id, owner_id: r.roster_id }))));
  const inp: AppDirectionInput = {
    league: LEAGUE, rosters, picks, players: players as unknown as AppDirectionInput["players"], outlook: null, week: 10, season: 2026,
    sim: { odds: new Map(rosters.map((r, i) => [r.roster_id, ODDS[i]])) },
    dynastyValue: (id) => dynasty[id] ?? 0, redraftValues: redraft,
    pickValues: { "2027-1": 3200, "2027-1-early": 4300, "2027-1-mid": 3200, "2027-1-late": 2300, "2028-1": 2700, "2029-1": 2500, "2027-2": 1300, "2028-2": 1100, "2029-2": 1000, "2027-3": 700, "2028-3": 650, "2029-3": 600 },
  };
  const engine = appValueEngine({ ...inp, directions: appLeagueDirections(inp)!, trend30: opts.trend30 ?? null })!;
  return { engine, rosters, picks, players, dynasty };
}

const LOOSE: GeneratorModel = { ...GENERATOR_MODEL, minChanceShare: 0, topGainShare: 1, minGain: 1, minGainShare: 0, theirFloorShare: -9, lateVetRule: false, cornerstonePremium: 0 };
const input = (b: ReturnType<typeof build>, myRosterId: number, extra: Partial<BoardInput> = {}): BoardInput =>
  ({ engine: b.engine, myRosterId, rosters: b.rosters, picks: b.picks, owner: () => ({ deals: 0, capableQbs: 2 }), model: LOOSE, ...extra });
const player = (b: ReturnType<typeof build>, id: string): PlayerAsset => b.engine.player(id)!;

describe("young players as owners hold them (stage A)", () => {
  const b = build();
  const youth = GENERATOR_MODEL.youth;
  const at = (age: number | null, trend: number | null = null): PlayerAsset => ({ ...player(b, "WR1g"), age, trend });

  it("ships on, at 24 and under, a 15% premium, and a fall of 15% in 30 days", () => {
    expect(youth).toEqual({ rule: true, maxAge: 24, premium: 0.15, fall: 0.15 });
    expect(withoutAnswerRules(GENERATOR_MODEL).youth.rule).toBe(false);
  });
  it("holds a player of 24 or under in full, one of 25 at half, and none older, falling or unread", () => {
    expect(youngShare(at(21), youth)).toBe(1);
    expect(youngShare(at(24), youth)).toBe(1);
    expect(youngShare(at(25), youth)).toBe(0.5);
    expect(youngShare(at(26), youth)).toBe(0);
    expect(youngShare(at(null), youth)).toBe(0);
    // Falling: a true decline of value, the user's exception.
    expect(youngShare(at(22, -0.2), youth)).toBe(0);
    expect(youngShare(at(22, -0.15), youth)).toBe(0);
    expect(youngShare(at(22, -0.1), youth)).toBe(1);
    expect(youngShare(at(22, 0.3), youth)).toBe(1);
    expect(heldYoung(at(24), youth)).toBe(true);
    expect(heldYoung(at(25), youth)).toBe(false);
    expect(youngShare(at(22), { ...youth, rule: false })).toBe(0);
    const pick = b.engine.pick(b.picks[0]);
    expect(youngShare(pick, youth)).toBe(0);
    expect(seenShare(pick, GENERATOR_MODEL)).toBe(1);
    expect(seenShare(at(22), GENERATOR_MODEL)).toBeCloseTo(1.15, 9);
    expect(seenShare(at(25), GENERATOR_MODEL)).toBeCloseTo(1.075, 9);
  });
  it("reads the engine's 30-day trend as a share of where the player was", () => {
    const id = "WR1g";
    const withTrend = build({ trend30: { [id]: -1000 } });
    const a = withTrend.engine.player(id)!;
    expect(a.trend).toBeCloseTo(-1000 / (a.market + 1000), 9);
    expect(build().engine.player(id)!.trend ?? null).toBeNull();
  });
  it("prices the edge at owners' prices: a young player for an older one of the same market price leaves the user behind", () => {
    const young = at(22), old = { ...at(30), id: "x" } as EngineAsset;
    const edge = seenEdge([young], [old], GENERATOR_MODEL, b.engine.k);
    expect(edge).toBeCloseTo(-0.15 / 1.15, 6);
    expect(seenEdge([young], [old], withoutAnswerRules(GENERATOR_MODEL), b.engine.k)).toBeCloseTo(0, 9);
    expect(seenEdge([old], [young], GENERATOR_MODEL, b.engine.k)).toBeCloseTo(0.15 / 1.15, 6);
  });
  it("reads a young player at least as a pick of his price, whatever round he was drafted in", () => {
    const ctx = gainContext(b.engine);
    const seller = timeProfile(SELLER_WEIGHTS, false);
    const young = at(22);
    expect(isCornerstone(young)).toBe(false);
    expect(cornerstoneTopUp(young, 0, seller, ctx)).toBe(0);
    expect(cornerstoneTopUp(young, 0, seller, ctx, true)).toBeCloseTo(ctx.worthOf(young) * seller.later, 6);
    expect(cornerstoneTopUp(b.engine.pick(b.picks[0]), 0, seller, ctx, true)).toBe(0);
  });
  it("trips the user's own line on a young player given at the market's price, and only with the rule on", () => {
    const me = 5;
    const off = withoutAnswerRules(LOOSE);
    const mine = b.engine.team(me)!.players.map((id) => player(b, id)).filter((a) => heldYoung(a, LOOSE.youth));
    expect(mine.length).toBeGreaterThan(0);
    // Every single piece of every other team: an older player or a pick.
    const theirs = b.rosters.filter((r) => r.roster_id !== me).flatMap((r) => [
      ...r.players.filter((id) => youngShare(player(b, id), LOOSE.youth) === 0).map((id) => ({ him: r.roster_id, side: { players: [id], picks: [] } })),
      ...b.picks.filter((p) => Number(p.owner_id) === r.roster_id).map((p) => ({ him: r.roster_id, side: { players: [] as string[], picks: [p] } })),
    ]);
    let caught = 0;
    for (const a of mine) {
      for (const { him, side } of theirs) {
        const trade: TradeInput = { a: { rosterId: me, players: [a.id], picks: [] }, b: { rosterId: him, ...side } };
        const on = readOffer(input(b, me), trade)!, was = readOffer(input(b, me, { model: off }), trade)!;
        expect(on.seenEdge).toBeLessThan(on.read.a.market.edge);
        expect(was.seenEdge).toBeCloseTo(was.read.a.market.edge, 9);
        expect(on.trips.includes("userBehind")).toBe(on.seenEdge < -LOOSE.userBehind.base);
        expect(was.trips.includes("userBehind")).toBe(was.read.a.market.edge < -LOOSE.userBehind.base);
        if (on.trips.includes("userBehind") && !was.trips.includes("userBehind")) {
          caught++;
          expect(whyText("userBehind", on, input(b, me))).toMatch(/held 15% over the market as a young player; on the market alone/);
        }
      }
    }
    expect(caught).toBeGreaterThan(0);
  });
  it("keeps every offer on a board inside both lines at owners' prices", () => {
    const board = buildTradeBoard(input(b, 5));
    expect(board.trades.length).toBeGreaterThan(0);
    for (const t of [...board.trades, ...board.pool]) {
      expect(t.seenEdge).toBeLessThanOrEqual(LOOSE.maxBehind + 1e-9);
      expect(t.seenEdge).toBeGreaterThanOrEqual(-LOOSE.userBehind.base - 1e-9);
    }
  });
});

describe("the quarterback room (stage B)", () => {
  const rule = GENERATOR_MODEL.qbRoom;
  const qbs = (capable: number, starters = capable, okThird = 0) => ({ capable, starters, okThird });
  const none = qbs(0);

  it("ships on: the league's 32 most valuable capable, 2 starters a team, a full room at 3, elite the top 4, cheap at 2,000", () => {
    expect(rule).toEqual({ rule: true, capableRank: 32, starterPerTeam: 2, full: 3, eliteRank: 4, cheap: 2000 });
    expect(withoutAnswerRules(GENERATOR_MODEL).qbRoom.rule).toBe(false);
  });
  it("adds none to a full room unless one goes back", () => {
    expect(qbRoomBreak(qbs(3), none, qbs(1), rule)).toBe("full");
    expect(qbRoomBreak(qbs(3), none, qbs(1, 1, 1), rule)).toBe("full");
    expect(qbRoomBreak(qbs(4), none, qbs(1), rule)).toBe("full");
    // A swap keeps the count.
    expect(qbRoomBreak(qbs(3), qbs(1), qbs(1), rule)).toBeNull();
    expect(qbRoomBreak(qbs(3), qbs(1), qbs(2), rule)).toBe("full");
  });
  it("lets a room of two add a third only when he is elite or cheap", () => {
    expect(qbRoomBreak(qbs(2), none, qbs(1), rule)).toBe("third");
    expect(qbRoomBreak(qbs(2), none, qbs(1, 1, 1), rule)).toBeNull();
    // One to three: the one past the second has to be elite or cheap.
    expect(qbRoomBreak(qbs(1), none, qbs(2), rule)).toBe("third");
    expect(qbRoomBreak(qbs(1), none, qbs(2, 2, 1), rule)).toBeNull();
    expect(qbRoomBreak(qbs(1), none, qbs(1), rule)).toBeNull();
    expect(qbRoomBreak(qbs(0), none, qbs(2), rule)).toBeNull();
  });
  it("leaves no team under two starters and fewer than it had", () => {
    expect(qbRoomBreak(qbs(3, 2), qbs(1, 1), none, rule)).toBe("short");
    expect(qbRoomBreak(qbs(3, 3), qbs(1, 1), none, rule)).toBeNull();
    // Already under two: what it has stays, more comes freely.
    expect(qbRoomBreak(qbs(1, 1), qbs(1, 1), none, rule)).toBe("short");
    expect(qbRoomBreak(qbs(2, 1), qbs(1, 0), none, rule)).toBeNull();
    expect(qbRoomBreak(qbs(2, 2), qbs(1, 1), qbs(1, 1), rule)).toBeNull();
    expect(qbRoomBreak(qbs(2, 2), qbs(1, 1), qbs(1, 0), rule)).toBe("short");
  });
  it("ranks the league's rostered quarterbacks, and reads nothing in a league that starts one", () => {
    const b = build();
    const room = qbRoomOf(b.engine, b.rosters, GENERATOR_MODEL)!;
    expect(room).not.toBeNull();
    expect(room.teams).toBe(6);
    // 18 rostered QBs in six teams: fewer than 32, so every one is capable; the top 12 are starters; the top 4 elite.
    const ranked = b.rosters.flatMap((r) => r.players).map((id) => player(b, id)).filter((a) => a.pos === "QB").sort((x, y) => y.market - x.market);
    expect(ranked.length).toBe(18);
    expect(room.cuts.capable).toBe(0);
    expect(room.cuts.starter).toBe(ranked[11].market);
    expect(room.cuts.elite).toBe(ranked[3].market);
    expect(room.of(ranked[0])).toEqual({ capable: 1, starters: 1, okThird: 1 });
    expect(room.of(ranked[17]).starters).toBe(0);
    expect(room.of(player(b, "WR1g"))).toEqual(NO_QBS);
    // A rookie the model doesn't read as starting this season isn't a starter; a veteran under the line still is.
    expect(room.of({ ...ranked[0], yearsExp: 0, tier: 0 }).starters).toBe(0);
    expect(room.of({ ...ranked[0], yearsExp: 0, tier: 1 }).starters).toBe(1);
    expect(room.of({ ...ranked[0], yearsExp: 8, tier: 0 }).starters).toBe(1);
    expect(room.roster(1)).toEqual(qbCountOf(room, b.engine.team(1)!.players.map((id) => player(b, id))));
    expect(qbRoomOf(b.engine, b.rosters, withoutAnswerRules(GENERATOR_MODEL))).toBeNull();
    const oneQb = { ...b.engine, slots: b.engine.slots.filter((slot) => slot !== "SUPER_FLEX") };
    expect(qbRoomOf(oneQb, b.rosters, GENERATOR_MODEL)).toBeNull();
  });
  it("cuts an offer that breaks either room, on the board and in readOffer, with the counts in words", () => {
    const b = build();
    const me = 1, him = 2;
    // Team 1 holds three QBs: asking for one of team 2's three without sending one back fills its room.
    const trade: TradeInput = { a: { rosterId: me, players: ["WR1g"], picks: [] }, b: { rosterId: him, players: ["QB2c"], picks: [] } };
    const on = readOffer(input(b, me), trade)!, off = readOffer(input(b, me, { model: withoutAnswerRules(LOOSE) }), trade)!;
    expect(on.qbRoom?.mine).toBe("full");
    expect(on.trips).toContain("qbRoom");
    expect(off.trips).not.toContain("qbRoom");
    expect(off.qbRoom).toBeNull();
    expect(whyText("qbRoom", on, input(b, me))).toMatch(/^You hold 3 quarterbacks among the league's 32 most valuable already: this adds another without sending one back\./);
    // No rosters given: the rule can't rank the league, so it reads nothing.
    expect(readOffer({ ...input(b, me), rosters: undefined }, trade)!.qbRoom).toBeNull();
    const board = buildTradeBoard(input(b, me));
    expect(board.stats.rejected.qbRoom ?? 0).toBeGreaterThan(0);
    const room = qbRoomOf(b.engine, b.rosters, LOOSE)!;
    for (const t of [...board.trades, ...board.pool]) {
      expect(qbRoomBreak(room.roster(me), qbCountOf(room, t.give), qbCountOf(room, t.get), LOOSE.qbRoom)).toBeNull();
      expect(qbRoomBreak(room.roster(t.partnerRosterId), qbCountOf(room, t.get), qbCountOf(room, t.give), LOOSE.qbRoom)).toBeNull();
    }
  });
});
