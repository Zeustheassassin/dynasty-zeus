// The trade generator (Finder rework stage 24): what a trade is worth to a team by its Direction, and the board the
// generator builds from a league's value engine: every cut, the caps, the order, and that it reads the same way twice.

import { describe, it, expect, vi } from "vitest";
import { acceptChance, acceptFeatures, acceptSide, chanceOf, featuresFromSides, type AcceptPiece } from "@/lib/helpers/acceptance/acceptanceModel";
import { appLeagueDirections, type AppDirectionInput } from "@/lib/helpers/direction/appDirections";
import { applyLaneOverride, applyLeaving, type TeamDirection } from "@/lib/helpers/direction/teamDirection";
import {
  bestPiece, buildTradeBoard, givesForLaterPick, isLateVet, pastWindow, pieceKey, readOffer, rookieOnlyTaxi, startTradeBoard, tradeFingerprint, tradeFit, tradeLook, unseenRookie, windowApplies, winsSoon, GENERATOR_MODEL,
  type BoardInput, type GeneratorModel,
} from "@/lib/helpers/generator/tradeBoard";
import {
  gainContext, otherProfile, ownProfile, sideGain, timeProfile, BUYER_WEIGHTS, FLOOR_SHARE, LATER_MASS, NEUTRAL_WEIGHTS, RESALE_SHARE, SELLER_WEIGHTS,
} from "@/lib/helpers/generator/tradeGain";
import { checkOffer, whyText } from "@/lib/helpers/generator/offerCheck";
import { assetTiming } from "@/lib/helpers/priceTiming/priceTiming";
import { appValueEngine } from "@/lib/helpers/valueEngine/appEngine";
import type { EngineAsset, PickAsset, ValueEngine } from "@/lib/helpers/valueEngine/engine";

type Pos = "QB" | "RB" | "WR" | "TE";
const LEAGUE = { roster_positions: ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "SUPER_FLEX", "BN", "BN", "BN", "BN"], scoring_settings: { rec_yd: 0.1, rush_yd: 0.1, pass_yd: 0.04 } };
const POSITIONS: Pos[] = ["QB", "QB", "QB", "RB", "RB", "RB", "WR", "WR", "WR", "WR", "TE", "TE"];

/** Six teams of twelve; team t's players are worth `level[t]` × a per-slot base, tilted so rosters differ by position. */
function league(level: number[]) {
  const players: Record<string, { position: string; age: number; full_name: string; years_exp: number }> = {};
  const dynasty: Record<string, number> = {}, redraft: Record<string, number> = {};
  const rosters = level.map((lv, t) => {
    const ids = POSITIONS.map((pos, n) => {
      const id = `${pos}${t + 1}${String.fromCharCode(97 + n)}`;
      // Odd teams are deep at receiver and thin at running back; even teams the other way round.
      const tilt = pos === "WR" ? (t % 2 ? 1.35 : 0.7) : pos === "RB" ? (t % 2 ? 0.7 : 1.35) : 1;
      players[id] = { position: pos, age: 23 + ((n * 3 + t) % 9), full_name: id, years_exp: 4 };
      dynasty[id] = Math.round(lv * tilt * (6200 - 430 * n));
      redraft[id] = Math.round(lv * tilt * (5000 - 380 * n) * (players[id].age >= 29 ? 1.25 : 0.9));
      return id;
    });
    return { roster_id: t + 1, players: ids };
  });
  const picks = [2027, 2028].flatMap((season) => [1, 2].flatMap((round) => rosters.map((r) => ({ season, round, roster_id: r.roster_id, owner_id: r.roster_id }))));
  const pickValues: Record<string, number> = {
    "2027-1": 3200, "2027-1-early": 4300, "2027-1-mid": 3200, "2027-1-late": 2300, "2028-1": 2700,
    "2027-2": 1300, "2027-2-early": 1700, "2027-2-mid": 1300, "2027-2-late": 1000, "2028-2": 1100,
  };
  return { players, dynasty, redraft, rosters, picks, pickValues };
}

const ODDS: Array<{ playoff: number; title: number }> = [
  { playoff: 96, title: 40 }, { playoff: 88, title: 30 }, { playoff: 70, title: 18 }, { playoff: 40, title: 8 }, { playoff: 10, title: 3 }, { playoff: 2, title: 1 },
];

function build(level = [1.25, 1.15, 1.05, 0.95, 0.8, 0.65]) {
  const L = league(level);
  const inp: AppDirectionInput = {
    league: LEAGUE, rosters: L.rosters, picks: L.picks, players: L.players as unknown as AppDirectionInput["players"], outlook: null, week: 10, season: 2026,
    sim: { odds: new Map(L.rosters.map((r, i) => [r.roster_id, ODDS[i]])) },
    dynastyValue: (id) => L.dynasty[id] ?? 0, redraftValues: L.redraft, pickValues: L.pickValues,
  };
  const directions = appLeagueDirections(inp)!;
  const engine = appValueEngine({ ...inp, directions })!;
  return { L, inp, directions, engine };
}

/** Loose enough that a small synthetic league fills a board; each test tightens the cut it is about. */
const LOOSE: GeneratorModel = { ...GENERATOR_MODEL, minChanceShare: 0, topGainShare: 1, minGain: 1, minGainShare: 0, theirFloorShare: -9, lateVetRule: false };

function boardInput(engine: ValueEngine, L: ReturnType<typeof league>, myRosterId: number, extra: Partial<BoardInput> = {}): BoardInput {
  return { engine, myRosterId, rosters: L.rosters, picks: L.picks, owner: () => ({ deals: 0, capableQbs: 2 }), model: LOOSE, ...extra };
}

describe("how a team counts the seasons", () => {
  it("reads the neutral team at the model's own rate, and only moves value between seasons for any other", () => {
    const neutral = timeProfile(NEUTRAL_WEIGHTS, false);
    expect(neutral.season).toEqual([1, 1, 1]);
    expect(neutral.later).toBe(1);
    for (const weights of [BUYER_WEIGHTS, SELLER_WEIGHTS, [70, 20, 10] as const]) {
      const p = timeProfile(weights, false);
      const total = NEUTRAL_WEIGHTS.reduce((s, w, i) => s + (w / 100) * p.season[i], 0) + LATER_MASS * p.later;
      expect(total).toBeCloseTo(1 + LATER_MASS, 9);
    }
  });
  it("has a seller count the last season and what comes after most, and a buyer this season most", () => {
    const seller = timeProfile(SELLER_WEIGHTS, false), buyer = timeProfile(BUYER_WEIGHTS, false);
    expect(seller.later).toBeGreaterThan(1);
    expect(seller.season[0]).toBeLessThan(0.5);
    expect(buyer.season[0]).toBeGreaterThan(1);
    expect(buyer.later).toBeLessThan(1);
    expect(seller.later).toBeGreaterThan(buyer.later * 1.5);
  });
  it("leans only as far as it is told", () => {
    expect(timeProfile(SELLER_WEIGHTS, false, 0).season).toEqual([1, 1, 1]);
    const half = timeProfile(SELLER_WEIGHTS, false, 0.5), full = timeProfile(SELLER_WEIGHTS, false);
    expect(half.later).toBeGreaterThan(1);
    expect(half.later).toBeLessThan(full.later);
  });
  it("reads the user's team by its Direction and another owner by how owners in his spot trade", () => {
    const { directions } = build();
    const top = directions.teams.get(1)!, bottom = directions.teams.get(6)!;
    expect(top.likely).toBe("buyer");
    expect(bottom.likely).toBe("seller");
    expect(otherProfile(top).weights[0]).toBeCloseTo(0.5, 9);
    expect(otherProfile(bottom).weights[2]).toBeCloseTo(0.6, 9);
    expect(otherProfile(bottom).tank).toBe(bottom.tank || bottom.tanking);
    expect(otherProfile(null).season).toEqual([1, 1, 1]);
    // A Fringe team in the middle of the odds is read as neither: its lane (sell) is the user's rule, not its owner's.
    const middle: TeamDirection = { ...directions.teams.get(4)!, likely: "either", tanking: false };
    expect(otherProfile(middle).season).toEqual([1, 1, 1]);
    const own = ownProfile(top);
    expect(own.weights[0]).toBeCloseTo(top.weights[0] / 100, 9);
    expect(ownProfile(applyLaneOverride(bottom, "push", null)).tank).toBe(false);
  });
});

describe("what a trade is worth to a team", () => {
  const { engine, L } = build();
  const ctx = gainContext(engine);
  const pickOf = (season: number, round: number, rosterId: number) => L.picks.find((p) => p.season === season && p.round === round && p.roster_id === rosterId)!;

  it("adds up the lineup change, the value past the three seasons and half the market's package edge", () => {
    const read = engine.readTrade({ a: { rosterId: 1, players: ["WR1g"], picks: [] }, b: { rosterId: 6, players: [], picks: [pickOf(2028, 1, 6)] } })!;
    const g = sideGain(read.a, timeProfile(NEUTRAL_WEIGHTS, false), ctx);
    expect(g.total).toBeCloseTo(g.lineup + g.later + g.resale + g.fit, 6);
    expect(g.lineup).toBeCloseTo(g.seasons[0] + g.seasons[1] + g.seasons[2], 6);
    expect(g.resale).toBeCloseTo(RESALE_SHARE * (read.a.market.gets - read.a.market.gives), 6);
    expect(g.fit).toBe(0);
    expect(sideGain(read.a, timeProfile(NEUTRAL_WEIGHTS, false), ctx, { dropCost: 200 }).total).toBeCloseTo(g.total - 200, 6);
    expect(sideGain(read.a, timeProfile(NEUTRAL_WEIGHTS, false), ctx, { fit: 350 }).total).toBeCloseTo(g.total + 350, 6);
  });
  it("counts a player the best lineup leaves out at a share of what his seasons are worth, and a starter at nothing", () => {
    const neutral = timeProfile(NEUTRAL_WEIGHTS, false);
    const roster = engine.team(1)!.players;
    // Team 1 has three quarterbacks for two spots (QB + Superflex): the third is spare, the first two aren't.
    const withThird = ctx.spareOf(roster, neutral), withoutThird = ctx.spareOf(roster.filter((id) => id !== "QB1c"), neutral);
    const third = engine.player("QB1c")!;
    const spare = FLOOR_SHARE * (ctx.worthOf(third) - ctx.laterOf(third));
    // (Within a tenth: in a season where he would out-score another flex player, that player is the spare one.)
    expect(withThird - withoutThird).toBeGreaterThan(0.9 * spare);
    expect(withThird - withoutThird).toBeLessThan(1.1 * spare);
    // Take a starter away instead: the third steps into the lineup and stops being spare.
    expect(ctx.spareOf(roster.filter((id) => id !== "QB1a"), neutral)).toBeLessThan(withThird - 0.9 * spare);
    expect(ctx.spareOf(roster, neutral, 0)).toBe(0);
    expect(ctx.spareOf([], neutral)).toBe(0);
    // A seller counts the later seasons of a spare player for more than a buyer does.
    expect(ctx.spareOf(roster, timeProfile(SELLER_WEIGHTS, false))).not.toBeCloseTo(ctx.spareOf(roster, timeProfile(BUYER_WEIGHTS, false)), 0);
  });
  it("gives the floor's part of a whole trade to each side, the players the trade never touches included", () => {
    const neutral = timeProfile(NEUTRAL_WEIGHTS, false);
    const third = engine.player("QB1c")!;
    const spare = FLOOR_SHARE * (ctx.worthOf(third) - ctx.laterOf(third));
    // Team 1 gives its spare quarterback for nothing: it loses what he counted for.
    const gift = tradeFit(engine, ctx, { a: { rosterId: 1, players: ["QB1c"], picks: [] }, b: { rosterId: 6, players: [], picks: [] } }, neutral, neutral);
    expect(gift.a).toBeLessThan(-0.9 * spare);
    expect(gift.a).toBeGreaterThan(-1.1 * spare);
    // It gives a starting quarterback instead: nothing spare leaves, but the third now starts, so the same is lost.
    const starter = tradeFit(engine, ctx, { a: { rosterId: 1, players: ["QB1a"], picks: [] }, b: { rosterId: 6, players: [], picks: [] } }, neutral, neutral);
    expect(starter.a).toBeLessThan(-0.9 * spare);
    // Team 6 gets him: he starts there and pushes one of its own quarterbacks out of the lineup, who becomes spare.
    expect(starter.b).toBeGreaterThan(0);
    // A pick is never spare, and no floor means no part.
    const pick = { a: { rosterId: 1, players: [], picks: [pickOf(2028, 1, 1)] }, b: { rosterId: 6, players: [], picks: [] } };
    expect(tradeFit(engine, ctx, pick, neutral, neutral)).toEqual({ a: 0, b: 0 });
    expect(tradeFit(engine, ctx, { a: { rosterId: 1, players: ["QB1c"], picks: [] }, b: { rosterId: 6, players: [], picks: [] } }, neutral, neutral, 0)).toEqual({ a: 0, b: 0 });
  });
  it("is worth more to a seller than to a buyer when a starter goes out for a future pick", () => {
    const read = engine.readTrade({ a: { rosterId: 1, players: ["WR1g"], picks: [] }, b: { rosterId: 6, players: [], picks: [pickOf(2028, 1, 6)] } })!;
    const seller = sideGain(read.a, timeProfile(SELLER_WEIGHTS, false), ctx).total;
    const buyer = sideGain(read.a, timeProfile(BUYER_WEIGHTS, false), ctx).total;
    expect(seller).toBeGreaterThan(buyer);
    // And the other way round for the side that takes the starter and gives the pick.
    expect(sideGain(read.b, timeProfile(BUYER_WEIGHTS, false), ctx).total).toBeGreaterThan(sideGain(read.b, timeProfile(SELLER_WEIGHTS, false), ctx).total);
  });
  it("counts this season's points against a tanking team", () => {
    const read = engine.readTrade({ a: { rosterId: 1, players: ["QB1a"], picks: [] }, b: { rosterId: 6, players: ["TE6l"], picks: [] } })!;
    expect(read.b.now).toBeGreaterThan(0);
    const playing = sideGain(read.b, timeProfile(SELLER_WEIGHTS, false), ctx), tanking = sideGain(read.b, timeProfile(SELLER_WEIGHTS, true), ctx);
    expect(playing.seasons[0]).toBeGreaterThan(0);
    expect(tanking.seasons[0]).toBeCloseTo(-playing.seasons[0], 6);
  });
  it("reads a pick's value past the three seasons as its price less what it adds inside them, never under nothing", () => {
    const near = engine.pick(pickOf(2027, 1, 6)), far = engine.pick(pickOf(2028, 1, 6));
    for (const asset of [near, far] as PickAsset[]) {
      expect(ctx.laterOf(asset)).toBeGreaterThanOrEqual(0);
      expect(ctx.laterOf(asset)).toBeLessThanOrEqual(asset.market);
    }
    // A later class adds less inside the three seasons, so more of its price sits past them.
    expect(ctx.laterOf(far) / far.market).toBeGreaterThan(ctx.laterOf(near) / near.market);
  });
  it("takes a player at the market's price when the model has no line, and moves it by the user's stance", () => {
    const asset = engine.player("WR1g")!;
    expect(asset.model).toBeNull();
    expect(ctx.worthOf(asset)).toBe(asset.market);
    const shifted = gainContext(engine, { shift: (a) => (a.kind === "player" && a.id === "WR1g" ? 1.2 : 1) });
    expect(shifted.worthOf(asset)).toBeCloseTo(1.2 * asset.market, 6);
    expect(shifted.laterOf(asset)).toBeCloseTo(1.2 * ctx.laterOf(asset), 6);
  });
});

describe("the acceptance model, one side at a time", () => {
  it("gives the same inputs and the same chance as the full read of an offer", () => {
    const gets: AcceptPiece[] = [{ value: 3100, pick: false, position: "QB" }, { value: 900, pick: true, position: null }];
    const gives: AcceptPiece[] = [{ value: 4200, pick: false, position: "WR" }];
    const facts = { gets, gives, deals: 1, capableQbs: 3 };
    const x = featuresFromSides(acceptSide(gets), acceptSide(gives), 1, 3);
    expect(x).toEqual(acceptFeatures(facts));
    expect(chanceOf(x)).toBeCloseTo(acceptChance(facts).chance, 12);
    expect(x.qbRoom).toBe(1);
    expect(x.tierUp).toBe(1);
  });
});

describe("the board", () => {
  const { engine, L } = build();
  const board = buildTradeBoard(boardInput(engine, L, 3));

  it("builds offers, best first, each with both teams' read and the chance the full model gives", () => {
    expect(board.trades.length).toBeGreaterThan(0);
    expect(board.trades.length).toBeLessThanOrEqual(LOOSE.limit);
    for (let i = 1; i < board.trades.length; i++) expect(board.trades[i - 1].score).toBeGreaterThanOrEqual(board.trades[i].score);
    for (const t of board.trades) {
      expect(t.read.a.rosterId).toBe(3);
      expect(t.read.b.rosterId).toBe(t.partnerRosterId);
      expect(t.chance).toBeCloseTo(acceptChance(t.facts).chance, 12);
      expect(t.score).toBeCloseTo(Math.pow(t.chance, LOOSE.chancePower) * t.gain.total, 6);
      expect(t.give.length).toBeLessThanOrEqual(3);
      expect(t.get.length).toBeLessThanOrEqual(2);
      expect(t.key).toBe(tradeFingerprint(t.partnerRosterId, t.give.map(pieceKey), t.get.map(pieceKey)));
      expect(t.shape).toBe(`${t.give.length} for ${t.get.length}`);
    }
    expect(board.stats.partners).toBe(5);
    expect(board.stats.considered).toBeGreaterThan(board.stats.read);
    expect(board.typicalChance).toBeGreaterThan(0);
  });
  it("reads the same board every time", () => {
    const again = buildTradeBoard(boardInput(engine, L, 3));
    expect(again.trades.map((t) => t.key)).toEqual(board.trades.map((t) => t.key));
    expect(again.trades.map((t) => t.score)).toEqual(board.trades.map((t) => t.score));
  });
  it("gives the same board read owner by owner", () => {
    const run = startTradeBoard(boardInput(engine, L, 3));
    expect(run.partners).toEqual([1, 2, 4, 5, 6]);
    run.runPartner(run.partners[0]);
    const part = run.result();
    expect(part.trades.every((t) => t.partnerRosterId === 1)).toBe(true);
    for (const id of run.partners.slice(1)) run.runPartner(id);
    expect(run.result().trades.map((t) => t.key)).toEqual(board.trades.map((t) => t.key));
  });
  it("keeps to its caps: offers to one owner, offers asking for the same piece, offers giving the same piece", () => {
    const perPartner = new Map<number, number>(), asked = new Map<string, number>(), given = new Map<string, number>();
    for (const t of board.trades) {
      perPartner.set(t.partnerRosterId, (perPartner.get(t.partnerRosterId) ?? 0) + 1);
      for (const a of t.get) asked.set(`${t.partnerRosterId}|${pieceKey(a)}`, (asked.get(`${t.partnerRosterId}|${pieceKey(a)}`) ?? 0) + 1);
      for (const a of t.give) given.set(pieceKey(a), (given.get(pieceKey(a)) ?? 0) + 1);
    }
    expect(Math.max(...perPartner.values())).toBeLessThanOrEqual(LOOSE.caps.partner);
    expect(Math.max(...asked.values())).toBeLessThanOrEqual(LOOSE.caps.asked);
    expect(Math.max(...given.values())).toBeLessThanOrEqual(LOOSE.caps.given);
    expect(new Set(board.trades.map((t) => tradeLook(t.partnerRosterId, t.give, t.get))).size).toBe(board.trades.length);
  });
  it("shows an owner the user has sent offers to at a limit one offer, not three, unless he is the one owner chosen", () => {
    const wideOpen = boardInput(engine, L, 3, { model: { ...LOOSE, limit: 999 } });
    const open = buildTradeBoard(wideOpen);
    const counts = new Map<number, number>();
    for (const t of open.trades) counts.set(t.partnerRosterId, (counts.get(t.partnerRosterId) ?? 0) + 1);
    const busy = [...counts].find(([, n]) => n > 1)?.[0];
    expect(busy).toBeDefined();
    const capped = buildTradeBoard({ ...wideOpen, partnerCap: (id) => (id === busy ? 1 : undefined) });
    expect(capped.trades.filter((t) => t.partnerRosterId === busy).length).toBe(1);
    // Never off the board, and the best of his offers is the one kept.
    expect(capped.trades.find((t) => t.partnerRosterId === busy)?.key).toBe(open.trades.find((t) => t.partnerRosterId === busy)?.key);
    // The others keep theirs (a freed cap on a piece he gave can let one more of theirs in).
    for (const [id, n] of counts) if (id !== busy) expect(capped.trades.filter((t) => t.partnerRosterId === id).length).toBeGreaterThanOrEqual(n);
    const chosen = buildTradeBoard({ ...wideOpen, partners: [busy!], partnerCap: () => 1 });
    expect(chosen.trades.length).toBeGreaterThan(1);
  });
  it("doesn't hold its caps against what the user asked for: one owner, a piece to get, a piece to give", () => {
    const wideOpen = boardInput(engine, L, 3, { model: { ...LOOSE, limit: 999 } });
    // One owner chosen: more offers to him than the cap on offers to one owner.
    const one = buildTradeBoard({ ...wideOpen, partners: [board.trades[0].partnerRosterId] });
    expect(one.trades.length).toBeGreaterThan(LOOSE.caps.partner);
    // A piece every offer asks for: more than one offer asks him for it, and still only one for any other piece.
    const target = pieceKey(board.trades[0].get[0]);
    const targeted = buildTradeBoard({ ...wideOpen, mustGet: [target] });
    const perOwner = new Map<number, number>(), others = new Map<string, number>();
    for (const t of targeted.trades) {
      perOwner.set(t.partnerRosterId, (perOwner.get(t.partnerRosterId) ?? 0) + 1);
      for (const a of t.get) if (pieceKey(a) !== target) others.set(`${t.partnerRosterId}|${pieceKey(a)}`, (others.get(`${t.partnerRosterId}|${pieceKey(a)}`) ?? 0) + 1);
    }
    expect(Math.max(...perOwner.values())).toBeGreaterThan(LOOSE.caps.asked);
    expect(Math.max(0, ...others.values())).toBeLessThanOrEqual(LOOSE.caps.asked);
    // A piece every offer gives: more offers give it than the cap on offers giving one piece.
    const mine = pieceKey(board.trades[0].give[0]);
    const giving = buildTradeBoard({ ...wideOpen, mustGive: [mine] });
    expect(giving.trades.length).toBeGreaterThan(LOOSE.caps.given);
    expect(giving.trades.every((t) => t.give.some((a) => pieceKey(a) === mine))).toBe(true);
  });
  it("never offers padding: every piece of a side is worth a fair share of the side's best", () => {
    for (const t of [...board.trades, ...board.pool]) {
      for (const side of [t.give, t.get]) {
        const best = Math.max(...side.map((a) => a.market));
        for (const a of side) {
          expect(a.market).toBeGreaterThanOrEqual(LOOSE.padShare * best);
          expect(a.market).toBeGreaterThanOrEqual(LOOSE.minPiece);
        }
      }
    }
  });
  it("never asks the other owner to come out further behind at owners' prices than the lowball cut, nor the user than the user's own rule", () => {
    const pushing = engine.team(3)!.direction!.lane === "push";
    for (const t of [...board.trades, ...board.pool]) {
      expect(-t.seenEdge).toBeGreaterThanOrEqual(-LOOSE.maxBehind - 1e-9);
      expect(t.seenEdge).toBeGreaterThanOrEqual(-(pushing ? LOOSE.userBehind.cap : LOOSE.userBehind.base) - 1e-9);
    }
  });
});

describe("the cuts", () => {
  const { engine, L } = build();
  const count = (model: Partial<GeneratorModel>, extra: Partial<BoardInput> = {}) => {
    const b = buildTradeBoard(boardInput(engine, L, 3, { model: { ...LOOSE, limit: 999, caps: { partner: 999, asked: 999, given: 999, sameAsk: 999 }, ...model }, ...extra }));
    return b;
  };
  const all = count({});

  it("asks for a trade worth something to the other owner's team when told to", () => {
    const strict = count({ theirFloorShare: 0.03 });
    expect(strict.trades.length).toBeLessThan(all.trades.length);
    for (const t of strict.trades) expect(t.theirs.total).toBeGreaterThanOrEqual(0.03 * Math.max(t.read.a.market.gives, t.read.a.market.gets) - 1e-6);
    expect(strict.stats.rejected.theirGain ?? 0).toBeGreaterThan(0);
  });
  it("leaves out trades too small to be more than a waiver-wire swap", () => {
    const strict = count({ minPackage: 6000 });
    expect(strict.trades.length).toBeGreaterThan(0);
    expect(strict.trades.length).toBeLessThan(all.trades.length);
    for (const t of strict.trades) expect(Math.max(t.read.a.market.gives, t.read.a.market.gets)).toBeGreaterThanOrEqual(6000);
  });
  it("asks for a gain worth an offer", () => {
    const strict = count({ minGain: 400, minGainShare: 0.05 });
    for (const t of strict.trades) expect(t.gain.total).toBeGreaterThanOrEqual(Math.max(400, 0.05 * Math.max(t.read.a.market.gives, t.read.a.market.gets)) - 1e-6);
    expect(strict.trades.length).toBeLessThanOrEqual(all.trades.length);
  });
  it("drops an offer under half a typical offer's chance, and a long shot without a top gain", () => {
    const strict = count({ minChanceShare: 0.5, topGainShare: 0.2 });
    for (const t of strict.trades) {
      expect(t.chance).toBeGreaterThanOrEqual(0.5 * strict.typicalChance);
      expect(t.longShot).toBe(t.chance < strict.typicalChance);
    }
    const longShots = strict.trades.filter((t) => t.longShot), rest = strict.trades.filter((t) => !t.longShot);
    if (longShots.length && rest.length) expect(Math.min(...longShots.map((t) => t.gain.total))).toBeGreaterThanOrEqual(Math.min(...rest.map((t) => t.gain.total)));
  });
  it("leaves out the user's kept pieces, the pieces not to ask for, and offers already out", () => {
    const first = all.trades[0];
    const kept = pieceKey(first.give[0]), avoided = pieceKey(first.get[0]);
    expect(count({}, { keep: new Set([kept]) }).trades.some((t) => t.give.some((a) => pieceKey(a) === kept))).toBe(false);
    const avoid = count({}, { avoid: (partner, key) => partner === first.partnerRosterId && key === avoided });
    expect(avoid.trades.some((t) => t.partnerRosterId === first.partnerRosterId && t.get.some((a) => pieceKey(a) === avoided))).toBe(false);
    const skipped = count({}, { skip: new Set([first.key]) });
    expect(skipped.trades.some((t) => t.key === first.key)).toBe(false);
    expect(skipped.stats.rejected.skipped).toBe(1);
  });
  it("builds only offers to the owners asked for, and only ones that carry the pieces asked for", () => {
    expect(count({}, { partners: [5] }).trades.every((t) => t.partnerRosterId === 5)).toBe(true);
    const target = pieceKey(all.trades[0].get[0]);
    const targeted = count({}, { mustGet: [target] });
    expect(targeted.trades.length).toBeGreaterThan(0);
    expect(targeted.trades.every((t) => t.get.some((a) => pieceKey(a) === target))).toBe(true);
    const mine = pieceKey(all.trades[0].give[0]);
    expect(count({}, { mustGive: [mine] }).trades.every((t) => t.give.some((a) => pieceKey(a) === mine))).toBe(true);
  });
  it("counts what a cut player costs when a roster has no room", () => {
    const more = all.trades.find((t) => t.read.a.rosterDelta > 0);
    if (!more) return;
    const full = count({}, { openSpots: () => 0, mustGet: more.get.map(pieceKey), mustGive: more.give.map(pieceKey), partners: [more.partnerRosterId] });
    const same = full.trades.find((t) => t.key === more.key) ?? full.pool.find((t) => t.key === more.key);
    if (same) {
      expect(same.gain.dropCost).toBeGreaterThan(0);
      expect(same.gain.total).toBeCloseTo(more.gain.total - same.gain.dropCost, 6);
      expect(same.gain.fit).toBeCloseTo(more.gain.fit, 6);
    }
  });
  it("follows one offer through the first pass", () => {
    const first = all.trades[0];
    expect(count({}, { probe: first.key }).probe).toBe("read");
    expect(count({}, { probe: "9|nobody|nothing" }).probe).toBe("not built");
    expect(count({}).probe).toBeUndefined();
  });
});

describe("any offer read the generator's way", () => {
  const { engine, L } = build();
  it("names the cuts an offer trips", () => {
    const input = { engine, owner: () => ({ deals: 0, capableQbs: 2 }), model: { ...GENERATOR_MODEL, lateVetRule: false } };
    // The user's third receiver for his best quarterback: he is asked to come out far behind.
    const robbery = readOffer(input, { a: { rosterId: 3, players: ["WR3i"], picks: [] }, b: { rosterId: 5, players: ["QB5a"], picks: [] } })!;
    expect(robbery.trips).toContain("lowball");
    expect(robbery.read.a.market.edge).toBeGreaterThan(0);
    // The other way round: the user is the one far behind.
    const gift = readOffer(input, { a: { rosterId: 3, players: ["QB3a"], picks: [] }, b: { rosterId: 5, players: ["WR5i"], picks: [] } })!;
    expect(gift.trips).toContain("userBehind");
    expect(gift.trips).not.toContain("lowball");
    expect(gift.score).toBeCloseTo(Math.pow(gift.chance, GENERATOR_MODEL.chancePower) * gift.gain.total, 6);
    expect(readOffer(input, { a: { rosterId: 3, players: [], picks: [] }, b: { rosterId: 3, players: [], picks: [] } })).toBeNull();
  });
  it("tells two picks of the same class, round and slot apart by key but not by look", () => {
    const a = engine.pick(L.picks.find((p) => p.season === 2027 && p.round === 1 && p.roster_id === 5)!);
    const twin: PickAsset = { ...a, key: "2027-1-99", rosterId: 99 };
    expect(pieceKey(a)).not.toBe(pieceKey(twin));
    expect(tradeLook(2, [a], [])).toBe(tradeLook(2, [twin], []));
    expect(tradeFingerprint(2, ["b", "a"], ["d", "c"])).toBe(tradeFingerprint(2, ["a", "b"], ["c", "d"]));
  });
});

// Picks past the user's window (2026-12-04): a team built for a later season counts a pick that drafts after that
// season at a share of what it reads as, and never takes one as the best piece coming back.
describe("picks that draft after the season the user's team is built for", () => {
  // Team 3 as a rebuild whose window opens in 2027: the league's 2028 picks are past its window, its 2027 picks not.
  // (A team trying to win has no use for any pick: the next block.)
  const { L, inp, directions } = build();
  const teams = new Map(directions.teams);
  teams.set(3, { ...applyLaneOverride(directions.teams.get(3)!, "build", null), lane: "sell" });
  const engine = appValueEngine({ ...inp, directions: { ...directions, teams } })!;
  const mine = engine.team(3)!.direction!;
  const pick = (season: number, rosterId: number, round = 1) => L.picks.find((p) => p.season === season && p.roster_id === rosterId && p.round === round)!;
  const input = { engine, owner: () => ({ deals: 0, capableQbs: 2 }), model: LOOSE };
  const off: GeneratorModel = { ...LOOSE, window: { rule: false, share: 1 } };
  const forPick = (season: number, round = 1) => ({ a: { rosterId: 3, players: ["WR3g"], picks: [] }, b: { rosterId: 4, players: [], picks: [pick(season, 4, round)] } });

  it("follows the window: after the target season, and only for a window that opens later and is in sight", () => {
    expect(mine).toMatchObject({ lane: "sell", targetYear: 2027, targetOpen: false });
    expect(winsSoon(mine)).toBe(false);
    expect(windowApplies(engine, mine)).toBe(true);
    expect(windowApplies(engine, { ...mine, targetOpen: true })).toBe(false);
    expect(windowApplies(engine, { ...mine, lane: "retool", targetYear: engine.season })).toBe(false);
    expect(windowApplies(engine, null)).toBe(false);
    const late = engine.pick(pick(2028, 4)), inWindow = engine.pick(pick(2027, 4));
    expect(pastWindow(engine, late, mine)).toBe(true);
    expect(pastWindow(engine, inWindow, mine)).toBe(false);
    expect(pastWindow(engine, engine.player("QB4a")!, mine)).toBe(false);
    // Built for 2028: its 2028 picks land in the window. Built for the season in play, no window in sight, no read.
    expect(pastWindow(engine, late, { ...mine, targetYear: 2028 })).toBe(false);
    expect(pastWindow(engine, late, { ...mine, targetYear: engine.season })).toBe(false);
    expect(pastWindow(engine, late, { ...mine, targetOpen: true })).toBe(false);
    expect(pastWindow(engine, late, null)).toBe(false);
  });

  it("counts such a pick at a share of what it reads as, on the user's side only", () => {
    const marked = readOffer(input, forPick(2028))!, plain = readOffer({ ...input, model: off }, forPick(2028))!;
    expect(plain.gain.window).toBe(0);
    expect(marked.gain.window).toBeGreaterThan(0);
    expect(marked.gain.total).toBeCloseTo(plain.gain.total - marked.gain.window, 6);
    expect(marked.theirs.window).toBe(0);
    expect(marked.theirs.total).toBeCloseTo(plain.theirs.total, 6);
    // The share is the model's: at a half, two thirds of the markdown at a quarter.
    const half = readOffer({ ...input, model: { ...LOOSE, window: { rule: true, share: 0.5 } } }, forPick(2028))!;
    expect(half.gain.window).toBeCloseTo(marked.gain.window * (0.5 / 0.75), 6);
    // At least the market's half of three quarters of its price.
    expect(marked.gain.window).toBeGreaterThanOrEqual(0.75 * RESALE_SHARE * engine.pick(pick(2028, 4)).market - 1e-6);
    // A pick inside the window, and a pick the user gives, are read as before.
    expect(readOffer(input, forPick(2027))!.gain.window).toBe(0);
    const giving = { a: { rosterId: 3, players: [], picks: [pick(2028, 3)] }, b: { rosterId: 4, players: ["WR4g"], picks: [] } };
    expect(readOffer(input, giving)!.gain.window).toBe(0);
    expect(readOffer(input, giving)!.gain.total).toBeCloseTo(readOffer({ ...input, model: off }, giving)!.gain.total, 6);
  });

  it("trips an offer whose best piece coming back is such a pick, and not one where it rides beside a better player", () => {
    expect(readOffer(input, forPick(2028))!.trips).toContain("farPick");
    expect(readOffer({ ...input, model: off }, forPick(2028))!.trips).not.toContain("farPick");
    expect(readOffer(input, forPick(2027))!.trips).not.toContain("farPick");
    const beside = { a: { rosterId: 3, players: ["QB3a"], picks: [] }, b: { rosterId: 4, players: ["QB4a"], picks: [pick(2028, 4, 2)] } };
    const read = readOffer(input, beside)!;
    expect(bestPiece(read.read.a.gets)!.kind).toBe("player");
    expect(read.trips).not.toContain("farPick");
    expect(read.gain.window).toBeGreaterThan(0);
  });

  it("says so in the Calculator's verdict on an offer the user builds, and judges an offer he gets on its gain alone", () => {
    const base = boardInput(engine, L, 3);
    const check = checkOffer(base, forPick(2028), "me")!;
    expect(check.kind).toBe("dont");
    const far = check.why.find((w) => w.code === "farPick")!;
    expect(far.text).toContain("a 2028 pick");
    expect(far.text).toContain("built for 2027");
    expect(far.text).toContain("25%");
    // The gain's own line names the markdown.
    const gainLine = whyText("gain", check.offer, base);
    expect(gainLine).toContain("the 2028 pick you get at 25%");
    expect(gainLine).toContain("after 2027");
    expect(whyText("gain", readOffer(input, forPick(2027))!, base)).not.toContain("25%");
    expect(checkOffer(base, forPick(2028), "them")!.why.map((w) => w.code)).not.toContain("farPick");
  });

  it("keeps them off the board as the main return, and reads each offer the way the Calculator does", () => {
    const wide = (m: GeneratorModel): GeneratorModel => ({ ...m, caps: { partner: 999, asked: 999, given: 999, sameAsk: 999 }, limit: 400, pool: 0 });
    const farMain = (t: { get: EngineAsset[] }) => pastWindow(engine, bestPiece(t.get)!, mine);
    const open = buildTradeBoard(boardInput(engine, L, 3, { model: wide(off) }));
    const board = buildTradeBoard(boardInput(engine, L, 3, { model: wide(LOOSE) }));
    expect(open.trades.some(farMain)).toBe(true);
    expect(open.stats.rejected.farPick ?? 0).toBe(0);
    expect(board.trades.some(farMain)).toBe(false);
    expect(board.stats.rejected.farPick ?? 0).toBeGreaterThan(0);
    expect(board.trades.length).toBeGreaterThan(0);
    for (const t of board.trades) {
      const read = readOffer(input, t.input)!;
      expect(read.gain.window).toBeCloseTo(t.gain.window, 6);
      expect(read.gain.total).toBeCloseTo(t.gain.total, 6);
      expect(read.trips).not.toContain("farPick");
    }
    // A team with no window in sight keeps every pick at what it reads as.
    const openTeams = new Map(directions.teams);
    openTeams.set(3, { ...mine, targetYear: 2028, targetOpen: true });
    const far = appValueEngine({ ...inp, directions: { ...directions, teams: openTeams } })!;
    const farBoard = buildTradeBoard(boardInput(far, L, 3, { model: wide(LOOSE) }));
    expect(farBoard.stats.rejected.farPick ?? 0).toBe(0);
    for (const t of farBoard.trades) expect(t.gain.window).toBe(0);
  });
});

// A team trying to win (2026-12-04, late, from the user's first "Makes no sense" answers): pushing for this season or built
// for the next one, it has no use for any pick coming back, whatever year it drafts in.
describe("picks coming back to a team trying to win", () => {
  const { L, inp, directions } = build();
  const pick = (season: number, rosterId: number, round = 1) => L.picks.find((p) => p.season === season && p.roster_id === rosterId && p.round === round)!;
  const engineFor = (lane: "push" | "build" | "retool") => {
    const teams = new Map(directions.teams);
    teams.set(3, applyLaneOverride(directions.teams.get(3)!, lane, null));
    return appValueEngine({ ...inp, directions: { ...directions, teams } })!;
  };
  const forPick = (season: number) => ({ a: { rosterId: 3, players: ["WR3g"], picks: [] }, b: { rosterId: 4, players: [], picks: [pick(season, 4)] } });
  const owner = () => ({ deals: 0, capableQbs: 2 });
  const wide: GeneratorModel = { ...LOOSE, caps: { partner: 999, asked: 999, given: 999, sameAsk: 999 }, limit: 400, pool: 0 };

  it("reads every pick as one its window has no use for, and never takes one as the main return", () => {
    for (const lane of ["push", "build"] as const) {
      const engine = engineFor(lane);
      const mine = engine.team(3)!.direction!;
      expect(mine.lane).toBe(lane);
      expect(winsSoon(mine)).toBe(true);
      expect(windowApplies(engine, mine)).toBe(true);
      for (const season of [2027, 2028]) expect(pastWindow(engine, engine.pick(pick(season, 4)), mine)).toBe(true);
      expect(pastWindow(engine, engine.player("QB4a")!, mine)).toBe(false);
      // The pick of the very next draft too: it scores nothing in the season the team is built for.
      const read = readOffer({ engine, owner, model: LOOSE }, forPick(2027))!;
      expect(read.trips).toContain("farPick");
      expect(read.gain.window).toBeGreaterThan(0);
      const board = buildTradeBoard(boardInput(engine, L, 3, { model: wide }));
      expect(board.trades.length).toBeGreaterThan(0);
      expect(board.trades.some((t) => bestPiece(t.get)!.kind === "pick")).toBe(false);
      expect(board.stats.rejected.farPick ?? 0).toBeGreaterThan(0);
      // A pick beside a better player still rides along, marked down; the picks the team gives are read as before.
      for (const t of board.trades) expect(t.gain.window > 0).toBe(t.get.some((a) => a.kind === "pick"));
    }
  });

  it("leaves a Retool team's picks alone, and says why in the verdict", () => {
    const retool = engineFor("retool");
    const dir = retool.team(3)!.direction!;
    expect(winsSoon(dir)).toBe(false);
    expect(readOffer({ engine: retool, owner, model: LOOSE }, forPick(2027))!.gain.window).toBe(0);
    const engine = engineFor("build");
    const base = boardInput(engine, L, 3);
    const check = checkOffer(base, forPick(2027), "me")!;
    expect(check.kind).toBe("dont");
    const far = check.why.find((w) => w.code === "farPick")!.text;
    expect(far).toContain("a 2027 pick");
    expect(far).toContain("built to win in 2027");
    expect(far).toContain("scores no points");
    expect(whyText("gain", check.offer, base)).toContain("a pick scores no points for a team built to win in 2027");
  });
});

// No pick of the user's goes for a pick from a later draft: in every league since 2026-12-05 (GeneratorModel.laterPick),
// and with that rule off still where the user's picks fill a rookie-only taxi squad (2026-12-04).
describe("a pick for a pick from a later draft", () => {
  const { engine, L } = build();
  const pick = (season: number, rosterId: number, round = 1) => L.picks.find((p) => p.season === season && p.roster_id === rosterId && p.round === round)!;
  const input = { engine, owner: () => ({ deals: 0, capableQbs: 2 }), model: LOOSE };
  /** The every-league rule off: the taxi leagues only, as it was. */
  const TAXI_ONLY: GeneratorModel = { ...LOOSE, laterPick: { rule: false } };

  it("reads the league's setting the way Roster Crunch does", () => {
    expect(rookieOnlyTaxi({ settings: { taxi_slots: 4, taxi_allow_vets: 0 } })).toBe(true);
    expect(rookieOnlyTaxi({ settings: { taxi_slots: 4 } })).toBe(true);
    expect(rookieOnlyTaxi({ settings: { taxi_slots: 4, taxi_allow_vets: 1 } })).toBe(false);
    expect(rookieOnlyTaxi({ settings: { taxi_slots: 0, taxi_allow_vets: 0 } })).toBe(false);
    expect(rookieOnlyTaxi({ settings: {} })).toBe(false);
    expect(rookieOnlyTaxi(null)).toBe(false);
  });

  it("trips an offer that gives a pick for a pick from a later draft, and no other", () => {
    const later = { a: { rosterId: 3, players: [], picks: [pick(2027, 3)] }, b: { rosterId: 4, players: [], picks: [pick(2028, 4)] } };
    expect(readOffer({ ...input, taxiRookies: true }, later)!.trips).toContain("laterPick");
    // Every league, whatever its taxi squad takes.
    expect(readOffer(input, later)!.trips).toContain("laterPick");
    expect(readOffer({ ...input, taxiRookies: false }, later)!.trips).toContain("laterPick");
    // With the every-league rule off: only where the picks fill the taxi squad.
    expect(readOffer({ ...input, model: TAXI_ONLY, taxiRookies: true }, later)!.trips).toContain("laterPick");
    expect(readOffer({ ...input, model: TAXI_ONLY }, later)!.trips).not.toContain("laterPick");
    expect(readOffer({ ...input, model: TAXI_ONLY, taxiRookies: false }, later)!.trips).not.toContain("laterPick");
    // With players beside the picks it is still a pick for a later one.
    const beside = { a: { rosterId: 3, players: ["WR3i"], picks: [pick(2027, 3, 2)] }, b: { rosterId: 4, players: ["RB4e"], picks: [pick(2028, 4, 2)] } };
    expect(readOffer({ ...input, taxiRookies: true }, beside)!.trips).toContain("laterPick");
    // A later pick for an earlier one, the same draft's, and a pick for a player are not touched.
    const earlier = { a: { rosterId: 3, players: [], picks: [pick(2028, 3)] }, b: { rosterId: 4, players: [], picks: [pick(2027, 4)] } };
    const same = { a: { rosterId: 3, players: [], picks: [pick(2027, 3)] }, b: { rosterId: 4, players: [], picks: [pick(2027, 4, 2)] } };
    const forPlayer = { a: { rosterId: 3, players: [], picks: [pick(2027, 3)] }, b: { rosterId: 4, players: ["RB4e"], picks: [] } };
    for (const trade of [earlier, same, forPlayer]) expect(readOffer({ ...input, taxiRookies: true }, trade)!.trips).not.toContain("laterPick");
  });

  it("keeps every such offer off the board, and only those", () => {
    const wide: GeneratorModel = { ...TAXI_ONLY, caps: { partner: 999, asked: 999, given: 999, sameAsk: 999 }, limit: 400, pool: 0 };
    const open = buildTradeBoard(boardInput(engine, L, 3, { model: wide }));
    const taxi = buildTradeBoard(boardInput(engine, L, 3, { model: wide, taxiRookies: true }));
    const laterFor = (t: { give: EngineAsset[]; get: EngineAsset[] }) => givesForLaterPick(t.give, t.get);
    // The shipped rule: the same board in a league with no taxi squad at all.
    const every = buildTradeBoard(boardInput(engine, L, 3, { model: { ...wide, laterPick: { rule: true } } }));
    expect(every.trades.some(laterFor)).toBe(false);
    expect(every.trades.map((t) => t.key)).toEqual(taxi.trades.map((t) => t.key));
    expect(taxi.trades.some(laterFor)).toBe(false);
    expect(taxi.stats.rejected.laterPick ?? 0).toBeGreaterThan(0);
    expect(open.stats.rejected.laterPick ?? 0).toBe(0);
    // Every other offer the open board shows is still there.
    const kept = new Set(taxi.trades.map((t) => t.key));
    for (const t of open.trades.filter((t) => !laterFor(t))) expect(kept.has(t.key)).toBe(true);
  });
});

// A league the user marked Leaving (2026-12-05): only the season in play counts, and when it is over nothing is built.
describe("a league the user is leaving", () => {
  /** The league with one team's read set to Leaving before the engine is built, as the app does it. */
  const leaving = (rosterId: number) => {
    const { L, inp, directions } = build();
    directions.teams.set(rosterId, applyLeaving(directions.teams.get(rosterId)!));
    return { L, engine: appValueEngine({ ...inp, directions })! };
  };

  it("builds nothing once the season is all but over for the team", () => {
    const { engine, L } = leaving(6);
    expect(engine.team(6)!.direction!.slim).toBe(true);
    const board = buildTradeBoard(boardInput(engine, L, 6));
    expect(board.trades).toHaveLength(0);
    expect(board.stats.considered).toBe(0);
    // Staying, the same team has a board.
    const stay = build();
    expect(buildTradeBoard(boardInput(stay.engine, stay.L, 6)).trades.length).toBeGreaterThan(0);
  });

  it("with the season alive it pushes: no pick is the main piece back, and no dues are paid ahead", () => {
    const { engine, L } = leaving(3);
    const mine = engine.team(3)!.direction!;
    expect(mine.lane).toBe("push");
    expect(mine.slim).toBe(false);
    const wide: GeneratorModel = { ...LOOSE, caps: { partner: 999, asked: 999, given: 999, sameAsk: 999 }, limit: 400, pool: 0 };
    const dues = { perSeason: 1500 };
    const board = buildTradeBoard(boardInput(engine, L, 3, { model: wide, dues }));
    expect(board.trades.length).toBeGreaterThan(0);
    for (const t of board.trades) {
      expect(bestPiece(t.get)!.kind).toBe("player");
      expect(t.gain.dues).toBe(0);
    }
    expect(board.stats.rejected.duesWall ?? 0).toBeGreaterThan(0);
    // Staying, the same dues are a price, not a wall.
    const stay = build();
    expect(buildTradeBoard(boardInput(stay.engine, stay.L, 3, { model: wide, dues })).stats.rejected.duesWall ?? 0).toBe(0);
  });
});

// A rookie the model can't judge yet (2026-12-05): an early pick whose line is built on a short season, or who has none.
describe("a rookie the model can't judge yet", () => {
  const rule = { rule: true, maxPick: 64 };
  const rookie = (patch: Record<string, unknown>) => ({ kind: "player", yearsExp: 0, draftPick: 3, flags: [{ code: "short", text: "" }], ...patch }) as unknown as EngineAsset;

  it("is an early pick in his first season with a short season behind his line, or no line", () => {
    expect(unseenRookie(rookie({}), rule)).toBe(true);
    expect(unseenRookie(rookie({ flags: [{ code: "noLine", text: "" }] }), rule)).toBe(true);
    expect(unseenRookie(rookie({ draftPick: 33 }), rule)).toBe(true);
    expect(unseenRookie(rookie({ draftPick: 65 }), rule)).toBe(false);
    expect(unseenRookie(rookie({ draftPick: null }), rule)).toBe(false);
    expect(unseenRookie(rookie({ yearsExp: 1 }), rule)).toBe(false);
    // A full rookie season is a line the model can read.
    expect(unseenRookie(rookie({ flags: [] }), rule)).toBe(false);
    expect(unseenRookie(rookie({}), { ...rule, rule: false })).toBe(false);
    expect(unseenRookie(rookie({}), undefined)).toBe(false);
    expect(unseenRookie({ kind: "pick" } as unknown as EngineAsset, rule)).toBe(false);
  });

  it("is never offered from the user's roster, unless the user names him", () => {
    const { engine, L } = build();
    const wide: GeneratorModel = { ...LOOSE, hurtRookie: { rule: false, maxPick: 64 }, caps: { partner: 999, asked: 999, given: 999, sameAsk: 999 }, limit: 400, pool: 0 };
    const open = buildTradeBoard(boardInput(engine, L, 3, { model: wide }));
    const id = open.trades.flatMap((t) => t.give).find((a) => a.kind === "player")!.id as string;
    // The same league with that player read as a second-round rookie who played six games (a first-round one is a
    // cornerstone too, which already makes him dear to give).
    const hurt: ValueEngine = { ...engine, player: (pid: string) => { const a = engine.player(pid); return a && pid === id ? { ...a, yearsExp: 0, draftPick: 40, flags: [{ code: "short", text: "Only 6 games this season behind his line" }] } : a; } };
    const gives = (board: ReturnType<typeof buildTradeBoard>) => board.trades.filter((t) => t.give.some((a) => a.kind === "player" && a.id === id)).length;
    expect(gives(buildTradeBoard(boardInput(hurt, L, 3, { model: wide })))).toBeGreaterThan(0);
    const held = buildTradeBoard(boardInput(hurt, L, 3, { model: { ...wide, hurtRookie: rule } }));
    expect(held.trades.length).toBeGreaterThan(0);
    expect(gives(held)).toBe(0);
    expect(gives(buildTradeBoard(boardInput(hurt, L, 3, { model: { ...wide, hurtRookie: rule }, mustGive: [id] })))).toBeGreaterThan(0);
  });
});

// Stage 25: what the screen hands the generator from the offer log and from the user's stances on players.
describe("the offer log's memory and the user's stances", () => {
  const { engine, L } = build();
  const base = buildTradeBoard(boardInput(engine, L, 3));
  const first = base.trades[0];

  it("doesn't offer an owner a piece he said he doesn't want, and still offers it to the others", () => {
    const unwanted = pieceKey(first.give[0]);
    const board = buildTradeBoard(boardInput(engine, L, 3, { avoidGive: (partner, key) => partner === first.partnerRosterId && key === unwanted }));
    expect(board.trades.some((t) => t.partnerRosterId === first.partnerRosterId && t.give.some((a) => pieceKey(a) === unwanted))).toBe(false);
    const everyone = buildTradeBoard(boardInput(engine, L, 3, { avoidGive: (_partner, key) => key === unwanted }));
    expect(everyone.trades.some((t) => t.give.some((a) => pieceKey(a) === unwanted))).toBe(false);
    expect(base.trades.some((t) => t.give.some((a) => pieceKey(a) === unwanted))).toBe(true);
  });

  it("after a no over the price, only comes back for the same pieces with a better offer", () => {
    const askKeys = first.get.map(pieceKey).sort();
    const sameAsk = (t: { partnerRosterId: number; get: typeof first.get }) =>
      t.partnerRosterId === first.partnerRosterId && t.get.map(pieceKey).sort().join(",") === askKeys.join(",");
    const turnedDown = first.read.a.market.gives;
    const board = buildTradeBoard(boardInput(engine, L, 3, {
      priced: (partner, keys) => (partner === first.partnerRosterId && [...keys].sort().join(",") === askKeys.join(",") ? turnedDown : null),
    }));
    expect(board.trades.some((t) => t.key === first.key)).toBe(false);
    for (const t of board.trades.filter(sameAsk)) expect(t.read.a.market.gives).toBeGreaterThanOrEqual(turnedDown * 1.05 - 1e-6);
    expect(board.stats.rejected.priced ?? 0).toBeGreaterThan(0);
    // The why-not read names it too.
    const input = { engine, owner: () => ({ deals: 0, capableQbs: 2 }), model: LOOSE, priced: () => turnedDown };
    expect(readOffer(input, first.input)!.trips).toContain("priced");
    expect(readOffer({ ...input, priced: () => null }, first.input)!.trips).not.toContain("priced");
  });

  it("doesn't go back to an owner with an offer he turned down but for the user's picks", () => {
    const board = buildTradeBoard(boardInput(engine, L, 3, { tweak: (partner) => (partner === first.partnerRosterId ? 5 : null) }));
    expect(board.trades.some((t) => t.partnerRosterId === first.partnerRosterId)).toBe(false);
    expect(board.trades.length).toBeGreaterThan(0);
    expect(board.stats.rejected.tweak ?? 0).toBeGreaterThan(0);
    // The memory is asked with the offer as the log keys it.
    const asked: string[] = [];
    buildTradeBoard(boardInput(engine, L, 3, { tweak: (partner, give, get) => { asked.push(tradeFingerprint(partner, give, get)); return null; } }));
    expect(asked).toContain(first.key);
    // The why-not read names it, with when he said no.
    const input = { engine, owner: () => ({ deals: 0, capableQbs: 2 }), model: LOOSE };
    const read = readOffer({ ...input, tweak: () => 5 }, first.input)!;
    expect(read.trips).toContain("tweak");
    expect(read.tweakAt).toBe(5);
    const clean = readOffer({ ...input, tweak: () => null }, first.input)!;
    expect(clean.trips).not.toContain("tweak");
    expect(clean.tweakAt).toBeNull();
    expect(readOffer(input, first.input)!.tweakAt).toBeNull();
  });

  it("counts a stance on the user's side only: a piece he wants is worth more to get, one he keeps costs more to give", () => {
    const wanted = first.get.find((a) => a.kind === "player") ?? null;
    const kept = first.give.find((a) => a.kind === "player") ?? null;
    const input = { engine, owner: () => ({ deals: 0, capableQbs: 2 }), model: LOOSE };
    const plain = readOffer(input, first.input)!;
    expect(plain.gain.stance).toBe(0);
    if (wanted && wanted.kind === "player") {
      const read = readOffer({ ...input, shift: (a) => (a.kind === "player" && a.id === wanted.id ? 1.25 : 1) }, first.input)!;
      expect(read.gain.stance).toBeGreaterThan(0);
      expect(read.gain.total).toBeCloseTo(plain.gain.total + read.gain.stance, 6);
      // The other owner's side never sees it.
      expect(read.theirs.total).toBeCloseTo(plain.theirs.total, 6);
      expect(read.theirs.stance).toBe(0);
    }
    if (kept && kept.kind === "player") {
      const read = readOffer({ ...input, shift: (a) => (a.kind === "player" && a.id === kept.id ? 1.4 : 1) }, first.input)!;
      expect(read.gain.stance).toBeLessThan(0);
      expect(read.gain.total).toBeLessThan(plain.gain.total);
      // On the board: with a real bar on the gain, fewer offers give the kept player.
      const strict = { ...LOOSE, minGain: 150, minGainShare: 0.03 };
      const gives = (b: ReturnType<typeof buildTradeBoard>) => [...b.trades, ...b.pool].filter((t) => t.give.some((a) => a.kind === "player" && a.id === kept.id)).length;
      const before = buildTradeBoard(boardInput(engine, L, 3, { model: strict }));
      const after = buildTradeBoard(boardInput(engine, L, 3, { model: strict, shift: (a) => (a.kind === "player" && a.id === kept.id ? 3 : 1) }));
      expect(gives(after)).toBeLessThanOrEqual(gives(before));
      for (const t of after.trades) expect(t.theirs.stance).toBe(0);
    }
  });
});

describe("the aging-veteran rule, any piece (stage 25)", () => {
  it("never asks a team that isn't pushing for a starter unlikely to still be one in the season it is built for", () => {
    const { engine, L } = build();
    const me = engine.team(5)!;
    expect(me.direction?.lane).not.toBe("push");
    // The rule reads the engine's own chance of still starting; with no model lines (the stand-in) nobody has a
    // tier, so a stand-in engine can't trip it: the check is that the rule's own test and the board agree.
    const late = (id: string) => isLateVet(engine, engine.player(id)!, me.direction);
    const strict = buildTradeBoard(boardInput(engine, L, 5, { model: { ...LOOSE, lateVetRule: true, limit: 999, caps: { partner: 999, asked: 999, given: 999, sameAsk: 999 } } }));
    for (const t of [...strict.trades, ...strict.pool]) for (const a of t.get) if (a.kind === "player") expect(late(a.id)).toBe(false);
    // A pick, a team with no direction, and a team built for the season in play are never read as late.
    expect(isLateVet(engine, engine.pick(L.picks[0]), me.direction)).toBe(false);
    expect(isLateVet(engine, engine.player("QB1a")!, null)).toBe(false);
    expect(isLateVet(engine, engine.player("QB1a")!, { ...me.direction!, targetYear: engine.season })).toBe(false);
    // A starter today with a low chance of starting in the target season is.
    const aging = { ...engine.player("QB1a")!, tier: 1 as const, age: 26 };
    const fake = { ...engine, startChanceIn: () => 0.13 } as typeof engine;
    expect(isLateVet(fake, aging, { ...me.direction!, targetYear: engine.season + 2 })).toBe(true);
    expect(isLateVet({ ...engine, startChanceIn: () => 0.6 } as typeof engine, aging, { ...me.direction!, targetYear: engine.season + 2 })).toBe(false);
    // A player who doesn't start is read as kindly as a starter of his age (stage 28a: stage28a.test.ts has the lines).
    expect(isLateVet(fake, { ...aging, tier: 0 as const }, { ...me.direction!, targetYear: engine.season + 2 })).toBe(true);
    expect(isLateVet({ ...engine, startChanceIn: () => 0.6 } as typeof engine, { ...aging, tier: 0 as const }, { ...me.direction!, targetYear: engine.season + 2 })).toBe(false);
  });
});

// The price-timing fit these tests read (a refit must not move a test): __tests__/fixtures/price-timing-fit.json, three
// seasons in which every future pick rose about 5% a half month from mid-August to early October.
vi.mock("@/lib/helpers/priceTiming/models/priceTiming.json", async () => ({ default: (await import("../../../fixtures/price-timing-fit.json")).default }));

describe("price timing on the user's side (stage 27)", () => {
  const { engine, L } = build();
  // Late August 2026: in the fit's seasons, future picks went on to rise against the market.
  const AUGUST = Date.UTC(2026, 7, 20);
  const wide = { ...LOOSE, limit: 999, caps: { partner: 999, asked: 999, given: 999, sameAsk: 999 } };
  const timingOfSide = (assets: readonly EngineAsset[], at: number) => assets.reduce((s, a) => s + a.market * assetTiming(a, at, L.rosters.length).change, 0);

  it("reads no timing without a date, and never for the other owner", () => {
    const board = buildTradeBoard(boardInput(engine, L, 5, { model: wide }));
    expect(board.trades.length).toBeGreaterThan(0);
    for (const t of board.trades) { expect(t.gain.timing).toBe(0); expect(t.theirs.timing).toBe(0); }
    const dated = buildTradeBoard(boardInput(engine, L, 5, { model: wide, at: AUGUST }));
    for (const t of dated.trades) expect(t.theirs.timing).toBe(0);
  });

  it("counts the coming price moves of what the user gets less what he gives, in full for a team that isn't pushing", () => {
    expect(engine.team(5)!.direction?.lane).not.toBe("push");
    expect(GENERATOR_MODEL.timingShare.other).toBe(1);
    const board = buildTradeBoard(boardInput(engine, L, 5, { model: wide, at: AUGUST }));
    const withPick = [...board.trades, ...board.pool].filter((t) => [...t.give, ...t.get].some((a) => a.kind === "pick"));
    expect(withPick.length).toBeGreaterThan(0);
    for (const t of withPick) {
      const expected = timingOfSide(t.get, AUGUST) - timingOfSide(t.give, AUGUST);
      expect(t.gain.timing).toBeCloseTo(expected, 6);
      const g = t.gain;
      expect(g.total).toBeCloseTo(g.lineup + g.later + g.resale + g.fit + g.stance + g.timing + g.cornerstone - g.dropCost, 6);
    }
    // A pick coming in during a buy window adds to the gain.
    const buying = withPick.find((t) => t.get.some((a) => a.kind === "pick" && a.season > 2026) && !t.give.some((a) => a.kind === "pick"));
    expect(buying).toBeDefined();
    expect(buying!.gain.timing).toBeGreaterThan(0);
  });

  it("counts it at half for a team pushing for this season", () => {
    expect(engine.team(1)!.direction?.lane).toBe("push");
    const board = buildTradeBoard(boardInput(engine, L, 1, { model: wide, at: AUGUST }));
    const t = [...board.trades, ...board.pool].find((x) => [...x.give, ...x.get].some((a) => a.kind === "pick"));
    expect(t).toBeDefined();
    expect(t!.gain.timing).toBeCloseTo(GENERATOR_MODEL.timingShare.push * (timingOfSide(t!.get, AUGUST) - timingOfSide(t!.give, AUGUST)), 6);
  });

  it("reads one offer the same way the board does", () => {
    const input = boardInput(engine, L, 5, { model: wide, at: AUGUST });
    const board = buildTradeBoard(input);
    const t = [...board.trades, ...board.pool].find((x) => [...x.give, ...x.get].some((a) => a.kind === "pick"))!;
    const offer = readOffer(input, t.input)!;
    expect(offer.gain.timing).toBeCloseTo(t.gain.timing, 6);
    expect(offer.gain.total).toBeCloseTo(t.gain.total, 6);
    expect(readOffer({ ...input, at: undefined }, t.input)!.gain.timing).toBe(0);
  });
});

describe("the slot premium on the user's side (stage 29)", () => {
  const { engine, L } = build();
  const wide = { ...LOOSE, limit: 999, caps: { partner: 999, asked: 999, given: 999, sameAsk: 999 } };
  // Every 2027 first-round pick reads 30% over its price for the user; every 2027 second 20% under.
  const slot = (a: EngineAsset): number => (a.kind === "pick" && a.season === 2027 ? (a.round === 1 ? 0.3 : -0.2) : 0);
  const slotOfSide = (assets: readonly EngineAsset[]) => assets.reduce((s, a) => s + a.market * slot(a), 0);
  const all = (board: ReturnType<typeof buildTradeBoard>) => [...board.trades, ...board.pool];

  it("reads none without a draft, and never for the other owner", () => {
    for (const t of all(buildTradeBoard(boardInput(engine, L, 5, { model: wide })))) { expect(t.gain.slot).toBe(0); expect(t.theirs.slot).toBe(0); }
    for (const t of all(buildTradeBoard(boardInput(engine, L, 5, { model: wide, slot })))) expect(t.theirs.slot).toBe(0);
  });

  it("counts what the picks the user gets are worth to them over their price, less the same for the picks given", () => {
    const board = buildTradeBoard(boardInput(engine, L, 5, { model: wide, slot }));
    const moved = all(board).filter((t) => [...t.give, ...t.get].some((a) => slot(a) !== 0));
    expect(moved.length).toBeGreaterThan(0);
    for (const t of moved) {
      expect(t.gain.slot).toBeCloseTo(slotOfSide(t.get) - slotOfSide(t.give), 6);
      const g = t.gain;
      expect(g.total).toBeCloseTo(g.lineup + g.later + g.resale + g.fit + g.stance + g.timing + g.cornerstone + g.slot - g.dropCost - g.dues, 6);
    }
    expect(moved.some((t) => t.gain.slot > 0)).toBe(true);
    expect(moved.some((t) => t.gain.slot < 0)).toBe(true);
  });

  it("reads one offer the same way the board does", () => {
    const input = boardInput(engine, L, 5, { model: wide, slot });
    const t = all(buildTradeBoard(input)).find((x) => x.gain.slot !== 0)!;
    const offer = readOffer(input, t.input)!;
    expect(offer.gain.slot).toBeCloseTo(t.gain.slot, 6);
    expect(offer.gain.total).toBeCloseTo(t.gain.total, 6);
    expect(readOffer({ ...input, slot: undefined }, t.input)!.gain.slot).toBe(0);
  });

  it("keeps the board to offers that move one of the named pieces when told to", () => {
    const moves = (a: EngineAsset): boolean => a.kind === "pick" && a.season === 2027;
    const board = buildTradeBoard(boardInput(engine, L, 5, { model: wide, moves }));
    expect(all(board).length).toBeGreaterThan(0);
    for (const t of all(board)) expect([...t.give, ...t.get].some(moves)).toBe(true);
    const open = buildTradeBoard(boardInput(engine, L, 5, { model: wide }));
    expect(all(open).some((t) => ![...t.give, ...t.get].some(moves))).toBe(true);
  });
});

describe("what an owner asked for and put up (site revamp R8)", () => {
  const { L, engine } = build();
  const wide = { model: { ...LOOSE, limit: 999, caps: { partner: 999, asked: 999, given: 999, sameAsk: 999 } } };
  const plain = buildTradeBoard(boardInput(engine, L, 3, wide));
  const target = plain.trades[plain.trades.length - 1];
  const wanted = pieceKey(target.give[0]), put = pieceKey(target.get[0]);
  const wants: BoardInput["wants"] = (rosterId) => (rosterId !== target.partnerRosterId ? null : {
    gives: (asset) => pieceKey(asset) === wanted,
    asks: (asset) => pieceKey(asset) === put,
    read: (give, ask) => {
      const fits = [...(give.some((a) => pieceKey(a) === wanted) ? ["WR2"] : []), ...(ask.some((a) => pieceKey(a) === put) ? ["on their block"] : [])];
      const lift = (give.some((a) => pieceKey(a) === wanted) ? 1.5 : 1) * (ask.some((a) => pieceKey(a) === put) ? 1.5 : 1);
      return lift > 1 ? { lift, fits } : null;
    },
  });
  const lifted = buildTradeBoard(boardInput(engine, L, 3, { ...wide, wants }));
  const find = (board: typeof lifted, key: string) => [...board.trades, ...board.pool].find((t) => t.key === key);

  it("lifts the chance of an offer that meets either, keeps the model's own number, and says why", () => {
    const same = find(lifted, target.key)!;
    expect(same.wants).toEqual({ lift: 2.25, fits: ["WR2", "on their block"] });
    expect(same.accept.chance).toBeCloseTo(target.accept.chance);
    expect(same.chance).toBeCloseTo(Math.max(target.chance, Math.min(0.9, target.chance * 2.25)));
    expect(same.score).toBeGreaterThan(target.score);
    // What it is worth to either team is untouched: nothing is re-priced.
    expect(same.gain.total).toBeCloseTo(target.gain.total);
    expect(same.theirs.total).toBeCloseTo(target.theirs.total);
  });
  it("moves that offer up the board and leaves every other owner's offers as they were", () => {
    const rank = (board: typeof lifted) => board.trades.findIndex((t) => t.key === target.key);
    expect(rank(lifted)).toBeLessThan(rank(plain));
    for (const t of plain.trades.filter((x) => x.partnerRosterId !== target.partnerRosterId)) {
      const other = find(lifted, t.key)!;
      expect(other.wants).toBeNull();
      expect(other.chance).toBeCloseTo(t.chance);
    }
    expect(plain.trades.every((t) => t.wants === null)).toBe(true);
  });
  it("reads one offer the same way (the Calculator)", () => {
    const input = boardInput(engine, L, 3, { ...wide, wants });
    const read = readOffer(input, target.input)!;
    expect(read.wants?.lift).toBe(2.25);
    expect(read.chance).toBeCloseTo(find(lifted, target.key)!.chance);
    expect(readOffer(boardInput(engine, L, 3, wide), target.input)!.wants).toBeNull();
  });
});
