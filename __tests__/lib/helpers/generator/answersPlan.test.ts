// The rules written from the user's first 50 "Makes no sense" answers (the 2026-12-04 answers plan, stages A–C):
// young players as owners hold them, the quarterback room, and late picks.

import { describe, it, expect } from "vitest";
import { appLeagueDirections, type AppDirectionInput } from "@/lib/helpers/direction/appDirections";
import { appValueEngine } from "@/lib/helpers/valueEngine/appEngine";
import type { EngineAsset, PlayerAsset, TradeInput } from "@/lib/helpers/valueEngine/engine";
import {
  buildTradeBoard, heldYoung, isLatePick, lateForYoung, lateShare, qbCountOf, qbRoomBreak, qbRoomOf, readOffer, seenEdge, seenShare, withoutAnswerRules, youngShare, GENERATOR_MODEL, NO_QBS, PRE_ANSWERS_MAX_BEHIND,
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
  // The premium on the price lines shipped at 15% and is 0 since 2026-12-05 (completed trades showed owners let young
  // players go at the market's price). The mechanism is still there for any premium: these read it at the old 15%.
  const HELD: GeneratorModel = { ...GENERATOR_MODEL, youth: { ...youth, premium: 0.15 } };
  const LOOSE_HELD: GeneratorModel = { ...LOOSE, youth: { ...youth, premium: 0.15 } };
  const at = (age: number | null, trend: number | null = null): PlayerAsset => ({ ...player(b, "WR1g"), age, trend });

  it("ships on, at 24 and under and a fall of 15% in 30 days, with no premium on the price lines", () => {
    expect(youth).toEqual({ rule: true, maxAge: 24, premium: 0, fall: 0.15 });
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
    // As shipped a young player is priced at the market's price, like anyone; with a premium, in full at 24 and half at 25.
    expect(seenShare(at(22), GENERATOR_MODEL)).toBe(1);
    expect(seenShare(at(22), HELD)).toBeCloseTo(1.15, 9);
    expect(seenShare(at(25), HELD)).toBeCloseTo(1.075, 9);
  });
  it("reads the engine's 30-day trend as a share of where the player was", () => {
    const id = "WR1g";
    const withTrend = build({ trend30: { [id]: -1000 } });
    const a = withTrend.engine.player(id)!;
    expect(a.trend).toBeCloseTo(-1000 / (a.market + 1000), 9);
    expect(build().engine.player(id)!.trend ?? null).toBeNull();
  });
  it("prices the edge at owners' prices: with a premium a young player for an older one of the same market price leaves the user behind; as shipped it is even", () => {
    const young = at(22), old = { ...at(30), id: "x" } as EngineAsset;
    const edge = seenEdge([young], [old], HELD, b.engine.k);
    expect(edge).toBeCloseTo(-0.15 / 1.15, 6);
    expect(seenEdge([young], [old], withoutAnswerRules(HELD), b.engine.k)).toBeCloseTo(0, 9);
    expect(seenEdge([old], [young], HELD, b.engine.k)).toBeCloseTo(0.15 / 1.15, 6);
    expect(seenEdge([young], [old], GENERATOR_MODEL, b.engine.k)).toBeCloseTo(0, 9);
    expect(seenEdge([old], [young], GENERATOR_MODEL, b.engine.k)).toBeCloseTo(0, 9);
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
  it("with a premium, trips the user's own line on a young player given at the market's price; as shipped it reads the market", () => {
    const me = 5;
    const off = withoutAnswerRules(LOOSE_HELD);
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
        const on = readOffer(input(b, me, { model: LOOSE_HELD }), trade)!, was = readOffer(input(b, me, { model: off }), trade)!;
        expect(on.seenEdge).toBeLessThan(on.read.a.market.edge);
        // As shipped (no premium) a young player for an older one or an early pick is read at the market's edge.
        const shipped = readOffer(input(b, me), trade)!;
        if (side.picks.length === 0) expect(shipped.seenEdge).toBeCloseTo(shipped.read.a.market.edge, 9);
        expect(was.seenEdge).toBeCloseTo(was.read.a.market.edge, 9);
        expect(on.trips.includes("userBehind")).toBe(on.seenEdge < -LOOSE.userBehind.base);
        expect(was.trips.includes("userBehind")).toBe(was.read.a.market.edge < -LOOSE.userBehind.base);
        if (on.trips.includes("userBehind") && !was.trips.includes("userBehind")) {
          caught++;
          expect(whyText("userBehind", on, input(b, me, { model: LOOSE_HELD }))).toMatch(/held 15% over the market as a young player; (a late pick under it; )?on the market alone/);
          // As shipped no young player is named: owners' prices differ from the market's only on late picks.
          expect(whyText("userBehind", on, input(b, me))).not.toMatch(/held \d+% over the market/);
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

describe("late picks as owners price them (stage C)", () => {
  const b = build();
  // The shares shipped at 70 / 50 / 35% and are all 100% since 2026-12-05: priced with the engine's own package math,
  // completed trades balance best with no markdown on a late pick. The mechanism is read here at the old shares.
  const late = { rule: true, back2: 0.7, third: 0.5, fourth: 0.35 };
  const PRICED: GeneratorModel = { ...GENERATOR_MODEL, latePick: late };
  const pickAt = (round: number, slot: number | null, season = 2027): EngineAsset => ({
    ...b.engine.pick(b.picks.find((p) => p.season === season && p.round === Math.min(3, round))!), round,
    slot: slot == null ? null : { slot, lo: slot, hi: slot, source: "set" as const },
  });

  it("ships on, with every late pick at the market's price (the cut on a young player for one is still on)", () => {
    expect(GENERATOR_MODEL.latePick).toEqual({ rule: true, back2: 1, third: 1, fourth: 1 });
    for (const [round, slot] of [[2, 7], [2, 12], [3, 1], [4, 1]] as const) expect(lateShare(pickAt(round, slot), GENERATOR_MODEL.latePick, 12)).toBe(1);
    expect(withoutAnswerRules(GENERATOR_MODEL).latePick.rule).toBe(false);
    // The lowball line: 7% at owners' prices, 14% on the market's before the answers.
    expect(GENERATOR_MODEL.maxBehind).toBe(0.07);
    expect(withoutAnswerRules(GENERATOR_MODEL).maxBehind).toBe(PRE_ANSWERS_MAX_BEHIND);
    expect(PRE_ANSWERS_MAX_BEHIND).toBe(0.14);
  });
  it("prices a 1st and the first half of the 2nd at the market's, and the rest under it", () => {
    expect(lateShare(pickAt(1, 12), late, 12)).toBe(1);
    expect(lateShare(pickAt(2, 6), late, 12)).toBe(1);
    expect(lateShare(pickAt(2, 7), late, 12)).toBe(late.back2);
    expect(lateShare(pickAt(2, 12), late, 12)).toBe(late.back2);
    expect(lateShare(pickAt(3, 1), late, 12)).toBe(late.third);
    expect(lateShare(pickAt(4, 1), late, 12)).toBe(late.fourth);
    // In a ten-team league the first half is the top 5.
    expect(lateShare(pickAt(2, 6), late, 10)).toBe(late.back2);
    // Over the slot range: a quarter at each end, half at the middle.
    const spread = { ...pickAt(2, 6), slot: { slot: 6, lo: 3, hi: 9, source: "sim" as const } } as EngineAsset;
    expect(lateShare(spread, late, 12)).toBeCloseTo(0.25 + 0.5 + 0.25 * late.back2, 9);
    // No slot read: every place alike, half of them late.
    expect(lateShare(pickAt(2, null), late, 12)).toBeCloseTo((1 + late.back2) / 2, 9);
    expect(lateShare(pickAt(2, 12), { ...late, rule: false }, 12)).toBe(1);
    expect(lateShare(player(b, "WR1g"), late, 12)).toBe(1);
    expect(seenShare(pickAt(3, 4), PRICED, 12)).toBe(0.5);
    expect(seenShare(pickAt(3, 4), GENERATOR_MODEL, 12)).toBe(1);
  });
  it("calls a pick late for the cut only when it is expected past the first half of the 2nd, or a 3rd or later", () => {
    expect(isLatePick(pickAt(2, 7), 12)).toBe(true);
    expect(isLatePick(pickAt(2, 6), 12)).toBe(false);
    expect(isLatePick(pickAt(2, null), 12)).toBe(false);
    expect(isLatePick(pickAt(3, null), 12)).toBe(true);
    expect(isLatePick(pickAt(1, 12), 12)).toBe(false);
  });
  it("stops a young player given for a late pick as the main return, unless he is falling", () => {
    const young = { ...player(b, "WR1g"), age: 22, trend: null } as EngineAsset;
    const falling = { ...young, trend: -0.3 } as EngineAsset;
    const old = { ...young, age: 29 } as EngineAsset;
    expect(lateForYoung([young], [pickAt(2, 9)], GENERATOR_MODEL, 12)).toBe(true);
    expect(lateForYoung([young], [pickAt(3, 2), pickAt(3, 5)], GENERATOR_MODEL, 12)).toBe(true);
    expect(lateForYoung([young], [pickAt(2, 3)], GENERATOR_MODEL, 12)).toBe(false);
    expect(lateForYoung([young], [pickAt(1, 10)], GENERATOR_MODEL, 12)).toBe(false);
    expect(lateForYoung([falling], [pickAt(2, 9)], GENERATOR_MODEL, 12)).toBe(false);
    expect(lateForYoung([old], [pickAt(2, 9)], GENERATOR_MODEL, 12)).toBe(false);
    // A player beside the late pick worth more than it: the pick isn't the main piece.
    expect(lateForYoung([young], [pickAt(2, 9), { ...old, market: 9000 } as EngineAsset], GENERATOR_MODEL, 12)).toBe(false);
    expect(lateForYoung([young], [pickAt(2, 9)], withoutAnswerRules(GENERATOR_MODEL), 12)).toBe(false);
  });
  it("keeps such offers off a board, either way round, and names them in readOffer", () => {
    const me = 5;
    const board = buildTradeBoard(input(b, me));
    for (const t of [...board.trades, ...board.pool]) {
      expect(lateForYoung(t.give, t.get, LOOSE, 6)).toBe(false);
      expect(lateForYoung(t.get, t.give, LOOSE, 6)).toBe(false);
    }
    // Team 5 gives a young player for another team's 3rd.
    const young = b.engine.team(me)!.players.find((id) => heldYoung(player(b, id), LOOSE.youth))!;
    const third = b.picks.find((p) => p.round === 3 && Number(p.owner_id) === 1)!;
    const trade: TradeInput = { a: { rosterId: me, players: [young], picks: [] }, b: { rosterId: 1, players: [], picks: [third] } };
    const on = readOffer(input(b, me), trade)!;
    expect(on.trips).toContain("lateForYoung");
    expect(readOffer(input(b, me, { model: withoutAnswerRules(LOOSE) }), trade)!.trips).not.toContain("lateForYoung");
    const text = whyText("lateForYoung", on, input(b, me));
    expect(text.startsWith(`You would give ${young} for a 2027 3rd`)).toBe(true);
    expect(text).toContain("unless he is falling on the market");
  });
});
