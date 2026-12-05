// Finder rework stage 28a: the aging-veteran lines, young cornerstones, league dues paid ahead, who pays most on the
// market, and the offer loop's helpers (a logged offer as a trade, the offers waiting on the user, the saved verdict).

import { describe, it, expect } from "vitest";
import { appLeagueDirections, type AppDirectionInput } from "@/lib/helpers/direction/appDirections";
import { appValueEngine } from "@/lib/helpers/valueEngine/appEngine";
import type { EngineAsset, PlayerAsset, TradeInput, ValueEngine } from "@/lib/helpers/valueEngine/engine";
import { PICK_DUES_ANY_ROUND, PICK_DUES_ROUNDS } from "@/lib/helpers/money/dues";
import {
  buildTradeBoard, cornerstonePremium, duesPickSeasons, duesSeasons, isLateVet, lateVetWhy, ownPicksTradedThrough, readOffer, GENERATOR_MODEL, LATE_AGE,
  type BoardInput, type GeneratorModel,
} from "@/lib/helpers/generator/tradeBoard";
import { cornerstoneTopUp, gainContext, isCornerstone, ownProfile, timeProfile, SELLER_WEIGHTS, BUYER_WEIGHTS } from "@/lib/helpers/generator/tradeGain";
import { checkOffer, lateVetText, passesBoard, payModel, targetBlock, whoPaysMost, whyText, type BoardBaseInput } from "@/lib/helpers/generator/offerCheck";
import { duesAmount, duesPicksText, leagueDues, seasonList } from "@/lib/helpers/generator/leagueDues";
import { attemptTrade, isReceivedVerdict, receivedVerdict, tradeStillStands, waitingOffers } from "@/lib/helpers/generator/offerLoop";
import type { LeagueMgmtRow, TradeAttempt } from "@/lib/types";

const LEAGUE = { roster_positions: ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "SUPER_FLEX", "BN", "BN", "BN", "BN"], scoring_settings: { rec_yd: 0.1, rush_yd: 0.1, pass_yd: 0.04 } };
const POSITIONS = ["QB", "QB", "QB", "RB", "RB", "RB", "WR", "WR", "WR", "WR", "TE", "TE"];
const ODDS = [{ playoff: 96, title: 40 }, { playoff: 88, title: 30 }, { playoff: 70, title: 18 }, { playoff: 40, title: 8 }, { playoff: 10, title: 3 }, { playoff: 2, title: 1 }];

/** Six teams of twelve, the generator tests' league. `rookies`: players made first-year, with their NFL draft pick.
 *  `traded`: picks that sit on another roster, as [season, round, original roster, owner]. */
function build(opts: { rookies?: Record<string, number>; traded?: Array<[number, number, number, number]> } = {}) {
  const players: Record<string, { position: string; age: number; full_name: string; years_exp: number }> = {};
  const dynasty: Record<string, number> = {}, redraft: Record<string, number> = {};
  const rosters = [1.25, 1.15, 1.05, 0.95, 0.8, 0.65].map((lv, t) => ({
    roster_id: t + 1,
    players: POSITIONS.map((pos, n) => {
      const id = `${pos}${t + 1}${String.fromCharCode(97 + n)}`;
      const tilt = pos === "WR" ? (t % 2 ? 1.35 : 0.7) : pos === "RB" ? (t % 2 ? 0.7 : 1.35) : 1;
      players[id] = { position: pos, age: 23 + ((n * 3 + t) % 9), full_name: id, years_exp: opts.rookies?.[id] != null ? 0 : 4 };
      dynasty[id] = Math.round(lv * tilt * (6200 - 430 * n));
      redraft[id] = Math.round(lv * tilt * (5000 - 380 * n) * (players[id].age >= 29 ? 1.25 : 0.9));
      return id;
    }),
  }));
  const picks = [2027, 2028, 2029].flatMap((season) => [1, 2].flatMap((round) => rosters.map((r) => {
    const moved = opts.traded?.find(([s, rd, from]) => s === season && rd === round && from === r.roster_id);
    return { season, round, roster_id: r.roster_id, owner_id: moved ? moved[3] : r.roster_id };
  })));
  const inp: AppDirectionInput = {
    league: LEAGUE, rosters, picks, players: players as unknown as AppDirectionInput["players"], outlook: null, week: 10, season: 2026,
    sim: { odds: new Map(rosters.map((r, i) => [r.roster_id, ODDS[i]])) },
    dynastyValue: (id) => dynasty[id] ?? 0, redraftValues: redraft,
    pickValues: { "2027-1": 3200, "2027-1-early": 4300, "2027-1-mid": 3200, "2027-1-late": 2300, "2028-1": 2700, "2029-1": 2500, "2027-2": 1300, "2028-2": 1100, "2029-2": 1000 },
  };
  const engine = appValueEngine({ ...inp, directions: appLeagueDirections(inp)!, draftPicks: opts.rookies ?? null })!;
  return { engine, rosters, picks, players };
}

const LOOSE: GeneratorModel = { ...GENERATOR_MODEL, minChanceShare: 0, topGainShare: 1, minGain: 1, minGainShare: 0, theirFloorShare: -9, lateVetRule: false, cornerstonePremium: 0 };
const input = (b: ReturnType<typeof build>, myRosterId: number, extra: Partial<BoardInput> = {}): BoardBaseInput =>
  ({ engine: b.engine, myRosterId, rosters: b.rosters, picks: b.picks, owner: () => ({ deals: 0, capableQbs: 2 }), model: LOOSE, ...extra });
const pickOf = (b: ReturnType<typeof build>, season: number, round: number, roster: number) =>
  b.picks.find((p) => p.season === season && p.round === round && p.roster_id === roster)!;

describe("the aging-veteran rule (the user's 12/01 answer)", () => {
  const b = build();
  const me = b.engine.team(5)!;
  const later = { ...me.direction!, targetYear: b.engine.season + 2 };
  const FIRST: Record<string, string> = { QB: "QB1a", RB: "RB1d", WR: "WR1g", TE: "TE1k" };
  const at = (pos: string, age: number, tier: 0 | 1 | 2 | null = null): PlayerAsset => ({ ...b.engine.player(FIRST[pos])!, age, tier });

  it("keeps a player at or past his position's age off a team built for a later season, starter or not", () => {
    expect(LATE_AGE).toEqual({ QB: 33, RB: 27, WR: 29, TE: 29 });
    for (const pos of ["QB", "RB", "WR", "TE"]) {
      expect(lateVetWhy(b.engine, at(pos, LATE_AGE[pos]), later)).toBe("age");
      expect(lateVetWhy(b.engine, at(pos, LATE_AGE[pos] + 4, 0), later)).toBe("age");
      expect(lateVetWhy(b.engine, at(pos, LATE_AGE[pos] - 1), later)).toBeNull();
    }
    // A quarterback of Jalen Hurts' age stays; one of Geno Smith's doesn't. Older running backs are out.
    expect(isLateVet(b.engine, at("QB", 28, 2), later)).toBe(false);
    expect(isLateVet(b.engine, at("QB", 36, 1), later)).toBe(true);
    expect(isLateVet(b.engine, at("RB", 28, 2), later)).toBe(true);
  });

  it("reads nobody as late for a team built for the season in play, with no direction, or a pick", () => {
    expect(lateVetWhy(b.engine, at("RB", 31, 1), { ...me.direction!, targetYear: b.engine.season })).toBeNull();
    expect(lateVetWhy(b.engine, at("RB", 31, 1), null)).toBeNull();
    expect(lateVetWhy(b.engine, b.engine.pick(b.picks[0]), later)).toBeNull();
  });

  it("reads a younger starter on his own chance and a backup as kindly as a starter of his age", () => {
    const seen: Array<number | undefined> = [];
    const fake = (chance: number): ValueEngine => ({ ...b.engine, startChanceIn: (_id, _season, as) => { seen.push(as); return chance; } });
    expect(lateVetWhy(fake(0.13), at("WR", 25, 1), later)).toBe("starter");
    expect(seen.pop()).toBeUndefined();
    expect(lateVetWhy(fake(0.6), at("WR", 25, 2), later)).toBeNull();
    expect(lateVetWhy(fake(0.13), at("WR", 25, 0), later)).toBe("backup");
    expect(seen.pop()).toBe(1);
    expect(lateVetWhy(fake(0.6), at("WR", 25, 0), later)).toBeNull();
    // No tier (a rookie, or no line): the engine can't say.
    expect(lateVetWhy(fake(0.01), at("WR", 25, null), later)).toBeNull();
  });

  it("never puts such a player on the board of a team that isn't pushing, and says why in words", () => {
    expect(me.direction?.lane).not.toBe("push");
    expect(me.direction!.targetYear).toBeGreaterThan(b.engine.season);
    const board = buildTradeBoard({ ...input(b, 5, { model: { ...LOOSE, lateVetRule: true, limit: 999, caps: { partner: 999, asked: 999, given: 999, sameAsk: 999 } } }) });
    expect(board.trades.length).toBeGreaterThan(0);
    for (const t of board.trades) for (const a of t.get) if (a.kind === "player") expect((a.age ?? 0) < LATE_AGE[a.pos]).toBe(true);
    expect(lateVetText("Josh Jacobs", "age", 2028, "RB")).toMatch(/running back aged 27 or older/);
    expect(lateVetText("Kyle Juszczyk", "backup", 2028)).toMatch(/isn't a starter today/);
    // The Calculator's target mode says it before building anything.
    const old = b.rosters[0].players.find((id) => { const p = b.engine.player(id)!; return (p.age ?? 0) >= LATE_AGE[p.pos]; })!;
    expect(targetBlock(input(b, 5, { model: { ...LOOSE, lateVetRule: true } }), 1, old)).toMatch(/aged \d+ or older/);
  });
});

describe("young cornerstones (the user on Fernando Mendoza)", () => {
  // The user's team 5 holds a first-overall rookie quarterback; team 1 holds a first-round rookie receiver.
  const b = build({ rookies: { QB5a: 1, WR1g: 20, RB2d: 40 } });
  const ctx = gainContext(b.engine);
  const qb = b.engine.player("QB5a")!;

  it("is a first- or second-year player taken in the first round", () => {
    expect(isCornerstone(qb)).toBe(true);
    expect(isCornerstone(b.engine.player("WR1g")!)).toBe(true);
    expect(isCornerstone(b.engine.player("RB2d")!)).toBe(false); // a second-round pick
    expect(isCornerstone(b.engine.player("QB1a")!)).toBe(false); // no pick on file, fifth season
    expect(isCornerstone({ ...qb, yearsExp: 2 })).toBe(false);
    expect(isCornerstone(b.engine.pick(b.picks[0]))).toBe(false);
  });

  it("is read at least as a pick is: his whole value at the team's rate for later seasons", () => {
    const seller = timeProfile(SELLER_WEIGHTS, true), buyer = timeProfile(BUYER_WEIGHTS, false);
    expect(seller.later).toBeGreaterThan(1.5);
    expect(cornerstoneTopUp(qb, 1000, seller, ctx)).toBeCloseTo(ctx.worthOf(qb) * seller.later - 1000, 6);
    // Already read above that: nothing is added. Nobody else gets a top-up.
    expect(cornerstoneTopUp(qb, ctx.worthOf(qb) * 3, seller, ctx)).toBe(0);
    expect(cornerstoneTopUp(qb, ctx.worthOf(qb) * buyer.later + 1, buyer, ctx)).toBe(0);
    expect(cornerstoneTopUp(b.engine.player("QB1a")!, 0, seller, ctx)).toBe(0);
  });

  it("costs a team that isn't pushing a quarter more to let a cornerstone quarterback go, unless the user set a stance", () => {
    const assets = [qb, b.engine.player("WR1g")!, b.engine.pick(b.picks[0])];
    expect(cornerstonePremium(assets, ctx, 0.25)).toBeCloseTo(0.25 * ctx.worthOf(qb), 6);
    expect(cornerstonePremium(assets, ctx, 0.25, (a) => (a.kind === "player" && a.id === "QB5a" ? 0.8 : 1))).toBe(0);
    expect(GENERATOR_MODEL.cornerstonePremium).toBe(0.25);
  });

  it("makes the rookie quarterback for two firsts worth less to his team than the same trade for a veteran's price", () => {
    const me = b.engine.team(5)!;
    expect(me.direction?.lane).not.toBe("push");
    const trade: TradeInput = { a: { rosterId: 5, players: ["QB5a"], picks: [] }, b: { rosterId: 1, players: [], picks: [pickOf(b, 2027, 1, 1), pickOf(b, 2028, 1, 1)] } };
    const plain = readOffer(input(b, 5), trade)!;
    const kept = readOffer(input(b, 5, { model: { ...LOOSE, cornerstonePremium: 0.25 } }), trade)!;
    expect(plain.gain.cornerstone).toBeLessThanOrEqual(0);
    expect(kept.gain.cornerstone).toBeCloseTo(plain.gain.cornerstone - 0.25 * ctx.worthOf(qb), 6);
    expect(kept.gain.total).toBeCloseTo(plain.gain.total - 0.25 * ctx.worthOf(qb), 6);
    // What giving him costs is at least his whole value at the team's later rate.
    const profile = ownProfile(me.direction);
    const alone = readOffer(input(b, 5), { a: trade.a, b: { rosterId: 1, players: [], picks: [pickOf(b, 2027, 2, 1)] } })!;
    const pickOnly = alone.gain.lineup + alone.gain.later + alone.gain.fit + alone.gain.cornerstone;
    expect(pickOnly).toBeLessThan(-ctx.worthOf(qb) * profile.later + 2000);
    // The why-not line names him.
    const strict = input(b, 5, { model: { ...GENERATOR_MODEL, lateVetRule: false } });
    const check = checkOffer(strict, trade, "me")!;
    if (check.offer.trips.includes("gain")) expect(whyText("gain", check.offer, strict)).toMatch(/QB5a as a young player/);
  });

  it("counts on the other owner's side too, with no premium", () => {
    // Team 1 asks team 5 for the rookie: his read of giving him carries the top-up, the user's none of the premium.
    const trade: TradeInput = { a: { rosterId: 1, players: [], picks: [pickOf(b, 2027, 1, 1)] }, b: { rosterId: 5, players: ["QB5a"], picks: [] } };
    const read = readOffer(input(b, 1, { model: { ...LOOSE, cornerstonePremium: 0.25 } }), trade)!;
    expect(read.theirs.cornerstone).toBeLessThanOrEqual(0);
    expect(read.gain.cornerstone).toBeGreaterThanOrEqual(0);
  });
});

describe("league dues paid ahead (the user, 2026-12-02)", () => {
  it("names every season from the first one a traded pick makes an owner pay to the latest pick's", () => {
    expect(duesSeasons([2029], 2028, 0)).toEqual([2028, 2029]);
    expect(duesSeasons([2028, 2028], 2028, 0)).toEqual([2028]);
    expect(duesSeasons([2027], 2028, 0)).toEqual([]);
    expect(duesSeasons([], 2028, 0)).toEqual([]);
    // A season already paid, and seasons he must have paid because a pick of his own from then is gone.
    expect(duesSeasons([2029], 2028, 0, (y) => y === 2028)).toEqual([2029]);
    expect(duesSeasons([2029], 2028, 2028)).toEqual([2029]);
    expect(duesSeasons([2029], 2028, 2029)).toEqual([]);
  });

  it("finds the latest season one of a roster's own picks sits elsewhere", () => {
    const b = build({ traded: [[2028, 2, 3, 1]] });
    expect(ownPicksTradedThrough(b.picks, 3)).toBe(2028);
    expect(ownPicksTradedThrough(b.picks, 1)).toBe(0);
    // Only a 1st or a 2nd: a 3rd of his own on another roster never made him pay (the user, 2026-12-03).
    expect(ownPicksTradedThrough([...b.picks, { season: 2029, round: 3, roster_id: 3, owner_id: 1 }], 3)).toBe(2028);
  });

  it("counts only the giver's own 1sts and 2nds, the rule Management reads who owes by (the user, 2026-12-03)", () => {
    expect(PICK_DUES_ROUNDS).toBe(2);
    const pick = (season: number, round: number, rosterId: number) => ({ kind: "pick", season, round, rosterId }) as unknown as EngineAsset;
    const side = [pick(2029, 1, 3), pick(2028, 2, 3), pick(2029, 3, 3), pick(2029, 1, 5), { kind: "player", id: "WR3g" } as unknown as EngineAsset];
    expect(duesPickSeasons(side, 3)).toEqual([2029, 2028]);
    expect(duesPickSeasons(side, 5)).toEqual([2029]);
    expect(duesPickSeasons([pick(2029, 3, 3), pick(2029, 4, 3)], 3)).toEqual([]);
    // In a read: roster 3 holds roster 5's 2029 1st. Trading it on costs roster 3 no dues; its own 2029 1st does.
    const b = build({ traded: [[2029, 1, 5, 3]] });
    const dues = { perSeason: 1500 };
    const giving = (from: number): TradeInput => ({ a: { rosterId: 3, players: [], picks: [pickOf(b, 2029, 1, from)] }, b: { rosterId: 6, players: ["WR6g"], picks: [] } });
    expect(readOffer(input(b, 3, { dues }), giving(5))!.gain.dues).toBe(0);
    expect(readOffer(input(b, 3, { dues }), giving(3))!.gain.dues).toBe(3000);
  });

  it("counts the giver's own pick of any round in a league the user doesn't run (the user, 2026-12-04)", () => {
    const pick = (season: number, round: number, rosterId: number) => ({ kind: "pick", season, round, rosterId }) as unknown as EngineAsset;
    const side = [pick(2029, 4, 3), pick(2028, 3, 3), pick(2029, 4, 5)];
    expect(duesPickSeasons(side, 3)).toEqual([]);
    expect(duesPickSeasons(side, 3, PICK_DUES_ANY_ROUND)).toEqual([2029, 2028]);
    // Still his own only: roster 5's 4th traded on by roster 3 costs roster 3 nothing.
    expect(duesPickSeasons([pick(2029, 4, 5)], 3, PICK_DUES_ANY_ROUND)).toEqual([]);
    // A 3rd of his own on another roster means that season is already paid for there.
    const b = build({ traded: [[2028, 2, 3, 1]] });
    const picks = [...b.picks, { season: 2029, round: 3, roster_id: 3, owner_id: 1 }];
    expect(ownPicksTradedThrough(picks, 3)).toBe(2028);
    expect(ownPicksTradedThrough(picks, 3, PICK_DUES_ANY_ROUND)).toBe(2029);
    // The Management row decides which: the "You run this league" switch.
    const row = (commissioner: boolean): LeagueMgmtRow => ({ commissioner, year_in_advance: true, picks_traded: true, offseason_budget: false, amount: "25" });
    expect(leagueDues(row(true))!.rounds).toBe(PICK_DUES_ROUNDS);
    expect(leagueDues(row(false))!.rounds).toBe(PICK_DUES_ANY_ROUND);
    expect(leagueDues(null)!.rounds).toBe(PICK_DUES_ANY_ROUND);
    expect(duesPicksText(leagueDues(row(true)))).toBe("your own 1st or 2nd");
    expect(duesPicksText(leagueDues(row(false)))).toBe("any of your own picks");
    expect(duesPicksText({})).toBe("your own 1st or 2nd");
  });

  it("reads the Management Hub's row: the rule, the amount and the paid years", () => {
    const row = (extra: Partial<LeagueMgmtRow>): LeagueMgmtRow => ({ commissioner: false, year_in_advance: true, picks_traded: true, offseason_budget: false, amount: "25", ...extra });
    expect(duesAmount("$25")).toBe(25);
    expect(duesAmount("1,000 / yr")).toBe(1000);
    expect(duesAmount("")).toBeNull();
    const dues = leagueDues(row({ paid_2027: true, paid_2028: true }))!;
    expect(dues.perSeason).toBe(GENERATOR_MODEL.dues.perDollar * 25);
    expect(dues.known).toBe(true);
    expect(dues.paid!(2028)).toBe(true);
    expect(dues.paid!(2029)).toBe(false);
    // No rule in the league, or free: nothing is counted. No row, or no amount: the model's own dues.
    expect(leagueDues(row({ picks_traded: false }))).toBeNull();
    expect(leagueDues(row({ amount: "0" }))).toBeNull();
    expect(leagueDues(null)!.perSeason).toBe(GENERATOR_MODEL.dues.perDollar * GENERATOR_MODEL.dues.amount);
    expect(leagueDues(row({ amount: "" }))!.known).toBe(false);
    expect(seasonList([2028])).toBe("2028");
    expect(seasonList([2028, 2029])).toBe("2028 and 2029");
    expect(seasonList([2028, 2029, 2030])).toBe("2028, 2029 and 2030");
  });

  it("takes the dues off what a trade is worth to the user when he gives the pick, and the other owner's only at the model's share", () => {
    const b = build();
    const dues = { perSeason: 1500 };
    const give = (season: number): TradeInput => ({ a: { rosterId: 3, players: [], picks: [pickOf(b, season, 1, 3)] }, b: { rosterId: 5, players: ["WR5g"], picks: [] } });
    expect(readOffer(input(b, 3), give(2029))!.gain.dues).toBe(0);
    const far = readOffer(input(b, 3, { dues }), give(2029))!;
    expect(far.gain.dues).toBe(3000);
    expect(far.gain.total).toBeCloseTo(readOffer(input(b, 3), give(2029))!.gain.total - 3000, 6);
    expect(readOffer(input(b, 3, { dues }), give(2028))!.gain.dues).toBe(1500);
    expect(readOffer(input(b, 3, { dues }), give(2027))!.gain.dues).toBe(0);
    expect(readOffer(input(b, 3, { dues: { perSeason: 1500, paid: (y) => y === 2028 } }), give(2029))!.gain.dues).toBe(1500);
    // The other owner gives the far pick: nothing is counted for him as shipped (stage 27b measured no deterrent),
    // and the user's paid years say nothing about his.
    const ask: TradeInput = { a: { rosterId: 3, players: ["WR3g"], picks: [] }, b: { rosterId: 5, players: [], picks: [pickOf(b, 2029, 1, 5)] } };
    const asked = readOffer(input(b, 3, { dues: { perSeason: 1500, paid: () => true } }), ask)!;
    expect(GENERATOR_MODEL.dues.otherShare).toBe(0);
    expect(asked.theirs.dues).toBe(0);
    expect(asked.gain.dues).toBe(0);
    // The share still works when it is set (stage 28a's half): his dues at that share,
    const half = { ...GENERATOR_MODEL, dues: { ...GENERATOR_MODEL.dues, otherShare: 0.5 } };
    expect(readOffer(input(b, 3, { model: half, dues: { perSeason: 1500, paid: () => true } }), ask)!.theirs.dues).toBe(1500);
    // and nothing more when he has already traded one of his own 2029 picks: he is paid up.
    const traded = build({ traded: [[2029, 2, 5, 1]] });
    const again = readOffer(input(traded, 3, { model: half, dues }), { ...ask, b: { rosterId: 5, players: [], picks: [pickOf(traded, 2029, 1, 5)] } })!;
    expect(again.theirs.dues).toBe(0);
  });

  it("keeps a far pick off the board when the dues outweigh the trade, and reads the same in both passes", () => {
    const b = build();
    const wide = { ...LOOSE, limit: 999, caps: { partner: 999, asked: 999, given: 999, sameAsk: 999 } };
    const givesFar = (board: ReturnType<typeof buildTradeBoard>) => board.trades.filter((t) => t.give.some((a) => a.kind === "pick" && a.season >= 2028)).length;
    const free = buildTradeBoard({ ...input(b, 3, { model: wide }) });
    const priced = buildTradeBoard({ ...input(b, 3, { model: wide, dues: { perSeason: 1e6 } }) });
    expect(givesFar(free)).toBeGreaterThan(0);
    expect(givesFar(priced)).toBe(0);
    const some = buildTradeBoard({ ...input(b, 3, { model: wide, dues: { perSeason: 400 } }) });
    for (const t of some.trades) {
      const again = readOffer(input(b, 3, { model: wide, dues: { perSeason: 400 } }), t.input)!;
      expect(again.gain.dues).toBe(t.gain.dues);
      expect(again.theirs.dues).toBe(t.theirs.dues);
    }
  });

  it("pays no dues ahead at all in a league that grades D or worse (the user, 2026-12-05: an automatic check)", () => {
    const row: LeagueMgmtRow = { commissioner: false, year_in_advance: true, picks_traded: true, offseason_budget: false, amount: "25", paid_2028: true };
    expect(leagueDues(row, GENERATOR_MODEL, "D")!.weak).toBe(true);
    expect(leagueDues(row, GENERATOR_MODEL, "F")!.weak).toBe(true);
    expect(leagueDues(row, GENERATOR_MODEL, "C")!.weak).toBe(false);
    // Too new to grade, or no rule on dues for traded picks: no wall.
    expect(leagueDues(row, GENERATOR_MODEL, null)!.weak).toBe(false);
    expect(leagueDues({ ...row, picks_traded: false }, GENERATOR_MODEL, "F")).toBeNull();
    expect(leagueDues(row, { ...GENERATOR_MODEL, duesWall: { ...GENERATOR_MODEL.duesWall, rule: false } }, "F")!.weak).toBe(false);

    const b = build();
    const wide = { ...LOOSE, limit: 999, caps: { partner: 999, asked: 999, given: 999, sameAsk: 999 } };
    const owesAhead = (t: { gain: { dues: number } }) => t.gain.dues > 0;
    const priced = buildTradeBoard({ ...input(b, 3, { model: wide, dues: { perSeason: 1 } }) });
    const walled = buildTradeBoard({ ...input(b, 3, { model: wide, dues: { perSeason: 1, weak: true, grade: "D" } }) });
    expect(priced.trades.some(owesAhead)).toBe(true);
    expect(walled.trades.some(owesAhead)).toBe(false);
    expect(walled.stats.rejected.duesWall).toBeGreaterThan(0);
    // A pick from a season already paid, or next season's, still goes: only dues paid ahead are walled.
    expect(walled.trades.some((t) => t.give.some((a) => a.kind === "pick"))).toBe(true);
    // The read says so, and in words.
    const far: TradeInput = { a: { rosterId: 3, players: [], picks: [pickOf(b, 2029, 1, 3)] }, b: { rosterId: 5, players: ["WR5g"], picks: [] } };
    const base = input(b, 3, { model: wide, dues: { perSeason: 1, weak: true, grade: "D" } });
    const read = readOffer(base, far)!;
    expect(read.trips).toContain("duesWall");
    expect(readOffer(input(b, 3, { model: wide, dues: { perSeason: 1 } }), far)!.trips).not.toContain("duesWall");
    expect(whyText("duesWall", read, base)).toContain("grades D");
    expect(whyText("duesWall", read, base)).toContain("2029");
  });
});

describe("who pays most, the market's question", () => {
  const b = build();
  it("lists each owner's biggest return for the one piece alone, the owner who hands over most first", () => {
    const base = input(b, 3);
    const board = buildTradeBoard({ ...base, model: payModel(LOOSE), partners: [1, 2, 4, 5, 6], mustGive: ["WR3g"], exactGive: true });
    const all = [...board.trades, ...board.pool];
    expect(all.length).toBeGreaterThan(0);
    for (const t of all) expect(t.give.map((a) => (a.kind === "player" ? a.id : a.key))).toEqual(["WR3g"]);
    const rows = whoPaysMost(board);
    expect(rows.length).toBeGreaterThan(1);
    expect(new Set(rows.map((t) => t.partnerRosterId)).size).toBe(rows.length);
    for (const t of rows) {
      const same = all.filter((x) => x.partnerRosterId === t.partnerRosterId);
      expect(Math.max(...same.map((x) => x.read.a.market.gets))).toBe(t.read.a.market.gets);
      expect(typeof passesBoard(base, t)).toBe("boolean");
      // He is never asked past the lowball line (at owners' prices), whatever the chance.
      expect(-t.seenEdge).toBeGreaterThanOrEqual(-GENERATOR_MODEL.maxBehind - 1e-9);
    }
    for (let i = 1; i < rows.length; i++) expect(rows[i - 1].read.a.market.gets).toBeGreaterThanOrEqual(rows[i].read.a.market.gets);
  });

  it("takes the bars that are about the user off and leaves his", () => {
    const m = payModel();
    expect(m.minChanceShare).toBe(0);
    expect(m.topGainShare).toBe(1);
    expect(m.maxBehind).toBe(GENERATOR_MODEL.maxBehind);
    expect(m.theirFloorShare).toBe(GENERATOR_MODEL.theirFloorShare);
    expect(m.lateVetRule).toBe(GENERATOR_MODEL.lateVetRule);
  });
});

describe("the offer loop", () => {
  const b = build();
  const attempt = (extra: Partial<TradeAttempt> = {}): TradeAttempt => ({
    id: "a1", user_id: "u", league_id: "L1", partner_roster_id: 5, partner_name: "Quentin",
    give_players: [{ player_id: "WR3g", name: "WR3g", position: "WR", value: 3000 }], give_picks: [],
    receive_players: [], receive_picks: [{ key: "2027-1-5", label: "2027 Rd 1", value: 3200 }],
    source: "CALCULATOR", initiated_by: "THEM", status: "PENDING", counter_details: null,
    attempted_at: "2026-11-28T12:00:00Z", resolved_at: null, ...extra,
  });

  it("turns a logged offer into the trade the engine reads", () => {
    const trade = attemptTrade(attempt(), 3, b.picks)!;
    expect(trade.a).toEqual({ rosterId: 3, players: ["WR3g"], picks: [] });
    expect(trade.b.rosterId).toBe(5);
    expect(trade.b.picks).toEqual([pickOf(b, 2027, 1, 5)]);
    expect(tradeStillStands(trade, b.rosters)).toBe(true);
    // A pick that is gone, and an empty side: no trade. A player who has moved: the read is stale.
    expect(attemptTrade(attempt({ receive_picks: [{ key: "2026-1-5", label: "2026 1.05", value: 1 }] }), 3, b.picks)).toBeNull();
    expect(attemptTrade(attempt({ receive_picks: [] }), 3, b.picks)).toBeNull();
    const moved = attemptTrade(attempt({ give_players: [{ player_id: "WR4g", name: "WR4g", position: "WR", value: 1 }] }), 3, b.picks)!;
    expect(tradeStillStands(moved, b.rosters)).toBe(false);
  });

  it("lists the offers that wait on the user, newest first", () => {
    const rows = [
      attempt({ id: "old", attempted_at: "2026-11-20T12:00:00Z" }), attempt({ id: "new" }),
      attempt({ id: "mine", initiated_by: "ME" }), attempt({ id: "answered", status: "DECLINED" }), attempt({ id: "other", league_id: "L2" }),
    ];
    expect(waitingOffers(rows, "L1").map((a) => a.id)).toEqual(["new", "old"]);
  });

  it("keeps the checker's verdict with an offer the user got, and nothing for one he is making", () => {
    const base = input(b, 3, { model: { ...GENERATOR_MODEL, lateVetRule: false } });
    const trade = attemptTrade(attempt(), 3, b.picks)!;
    const check = checkOffer(base, trade, "them")!;
    const saved = receivedVerdict(check)!;
    expect(saved.r).toBe(1);
    expect(saved.kind).toBe(check.kind);
    expect(saved.gain).toBe(Math.round(check.offer.gain.total));
    expect(saved.bar).toBe(Math.round(check.offer.bars.gain));
    expect(saved.trips).toEqual(check.why.map((w) => w.code));
    expect(saved.v).toBe(GENERATOR_MODEL.fitted);
    expect(isReceivedVerdict(saved)).toBe(true);
    expect(isReceivedVerdict({ v: "2026-12-01", p: 0.08 })).toBe(false);
    expect(receivedVerdict(checkOffer(base, trade, "me"))).toBeNull();
    expect(receivedVerdict(null)).toBeNull();
  });
});
