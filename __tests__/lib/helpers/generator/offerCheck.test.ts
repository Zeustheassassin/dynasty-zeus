// The Calculator on the engine (Finder rework stage 26): the verdict on an offer the user is making or got, the
// why-not lines, offers close to one that pass, target mode's fair and strong offer, and who pays most.

import { describe, it, expect } from "vitest";
import { appLeagueDirections, type AppDirectionInput } from "@/lib/helpers/direction/appDirections";
import { appValueEngine } from "@/lib/helpers/valueEngine/appEngine";
import type { TradeInput } from "@/lib/helpers/valueEngine/engine";
import {
  buildTradeBoard, givesForLaterPick, readOffer, tradeFingerprint, GENERATOR_MODEL, type BoardInput, type GeneratorModel,
} from "@/lib/helpers/generator/tradeBoard";
import {
  checkOffer, nearbyOffers, targetBlock, targetPair, whoPaysMost, whyText, wideModel, FAIR_BAND, type BoardBaseInput,
} from "@/lib/helpers/generator/offerCheck";

const LEAGUE = { roster_positions: ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "SUPER_FLEX", "BN", "BN", "BN", "BN"], scoring_settings: { rec_yd: 0.1, rush_yd: 0.1, pass_yd: 0.04 } };
const POSITIONS = ["QB", "QB", "QB", "RB", "RB", "RB", "WR", "WR", "WR", "WR", "TE", "TE"];
const ODDS = [{ playoff: 96, title: 40 }, { playoff: 88, title: 30 }, { playoff: 70, title: 18 }, { playoff: 40, title: 8 }, { playoff: 10, title: 3 }, { playoff: 2, title: 1 }];

/** Six teams of twelve, the generator tests' league. */
function build() {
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
  const picks = [2027, 2028].flatMap((season) => [1, 2].flatMap((round) => rosters.map((r) => ({ season, round, roster_id: r.roster_id, owner_id: r.roster_id }))));
  const inp: AppDirectionInput = {
    league: LEAGUE, rosters, picks, players: players as unknown as AppDirectionInput["players"], outlook: null, week: 10, season: 2026,
    sim: { odds: new Map(rosters.map((r, i) => [r.roster_id, ODDS[i]])) },
    dynastyValue: (id) => dynasty[id] ?? 0, redraftValues: redraft,
    pickValues: { "2027-1": 3200, "2027-1-early": 4300, "2027-1-mid": 3200, "2027-1-late": 2300, "2028-1": 2700, "2027-2": 1300, "2028-2": 1100 },
  };
  const engine = appValueEngine({ ...inp, directions: appLeagueDirections(inp)! })!;
  return { engine, rosters, picks };
}

/** Loose enough that a small synthetic league fills a board (the generator tests' own). */
const LOOSE: GeneratorModel = { ...GENERATOR_MODEL, minChanceShare: 0, topGainShare: 1, minGain: 1, minGainShare: 0, theirFloorShare: -9, lateVetRule: false };

const { engine, rosters, picks } = build();
const base = (extra: Partial<BoardBaseInput> = {}, model: GeneratorModel = LOOSE): BoardBaseInput =>
  ({ engine, myRosterId: 3, rosters, picks, owner: () => ({ deals: 0, capableQbs: 2 }), model, ...extra });
const one = (give: string, get: string, partner = 5): TradeInput => ({ a: { rosterId: 3, players: [give], picks: [] }, b: { rosterId: partner, players: [get], picks: [] } });
// The user's third receiver for his best quarterback (he comes out far behind), and the other way round.
const ROBBERY = one("WR3i", "QB5a");
const GIFT = one("QB3a", "WR5i");
const STRICT = { ...GENERATOR_MODEL, lateVetRule: false };

describe("the verdict on an offer the user is making", () => {
  it("says send for an offer the board itself built, with nothing tripped", () => {
    const board = buildTradeBoard({ ...base(), partners: [5] } as BoardInput);
    const trade = board.trades[0];
    const check = checkOffer(base(), trade.input, "me")!;
    expect(check.kind).toBe("send");
    expect(check.why).toEqual([]);
    expect(check.offer.chance).toBeCloseTo(trade.chance, 6);
    expect(check.held).toBe(false);
  });

  it("names every cut a bad offer trips, the one he would think of first leading", () => {
    const check = checkOffer(base({}, STRICT), ROBBERY, "me")!;
    expect(check.kind).toBe("dont");
    const codes = check.why.map((w) => w.code);
    expect(codes).toContain("lowball");
    // He would see nothing in it before he saw the price.
    expect(["senseless", "theirGain", "lowball"]).toContain(codes[0]);
    expect(check.why.every((w) => w.text.length > 0)).toBe(true);
  });

  it("calls an offer that passes everything but the chance a long shot", () => {
    const board = buildTradeBoard({ ...base(), partners: [5] } as BoardInput);
    const trade = board.trades[0];
    // A chance bar above anything the model gives.
    const check = checkOffer(base({}, { ...LOOSE, minChanceShare: 99 }), trade.input, "me")!;
    expect(check.kind).toBe("longShot");
    expect(check.why.map((w) => w.code)).toEqual(["chance"]);
  });

  it("says when the exact offer is already out or was answered lately", () => {
    const skip = new Set([tradeFingerprint(5, ["WR3i"], ["QB5a"])]);
    expect(checkOffer(base({ skip }), ROBBERY, "me")!.held).toBe(true);
    expect(checkOffer(base({ skip }), GIFT, "me")!.held).toBe(false);
  });

  it("says don't for an offer he turned down but for the user's picks, and offers nothing close to it that is the same", () => {
    const trade = buildTradeBoard({ ...base(), partners: [5] } as BoardInput).trades[0];
    const at = Date.parse("2026-12-04T12:00:00Z");
    const check = checkOffer(base({ at, tweak: () => at - 4 * 86_400_000 }), trade.input, "me")!;
    expect(check.kind).toBe("dont");
    expect(check.headline).toBe("Nearly the offer he turned down");
    expect(check.why[0].code).toBe("tweak");
    expect(check.why[0].text).toContain("4 days ago");
    expect(nearbyOffers(base(), trade.input, 50).length).toBeGreaterThan(0);
    expect(nearbyOffers(base({ tweak: () => 1 }), trade.input, 50)).toHaveLength(0);
    // An offer he sent isn't judged by what he turned down.
    expect(checkOffer(base({ tweak: () => 1 }), trade.input, "them")!.why.map((w) => w.code)).not.toContain("tweak");
  });

  it("says don't for a pick given for a later one in a league where the user's picks fill the taxi squad", () => {
    const pick = (season: number, rosterId: number) => picks.find((p) => p.season === season && p.round === 1 && p.roster_id === rosterId)!;
    const later: TradeInput = { a: { rosterId: 3, players: [], picks: [pick(2027, 3)] }, b: { rosterId: 5, players: [], picks: [pick(2028, 5)] } };
    const check = checkOffer(base({ taxiRookies: true }), later, "me")!;
    expect(check.kind).toBe("dont");
    expect(check.why.map((w) => w.code)).toContain("laterPick");
    expect(check.why.find((w) => w.code === "laterPick")!.text).toContain("taxi squad");
    // Every league since 2026-12-05, in its own words; with that rule off, the taxi leagues only.
    const any = checkOffer(base(), later, "me")!.why.find((w) => w.code === "laterPick")!;
    expect(any.text).toContain("from a later draft");
    expect(any.text).not.toContain("taxi squad");
    expect(checkOffer(base({}, { ...LOOSE, laterPick: { rule: false } }), later, "me")!.why.map((w) => w.code)).not.toContain("laterPick");
    // An offer he got is his to weigh: the rule is on what the app proposes.
    expect(checkOffer(base({ taxiRookies: true }), later, "them")!.why.map((w) => w.code)).not.toContain("laterPick");
    const trade = buildTradeBoard({ ...base(), partners: [5] } as BoardInput).trades[0];
    for (const n of nearbyOffers(base({ taxiRookies: true }), trade.input, 50)) expect(givesForLaterPick(n.give, n.get)).toBe(false);
  });

  it("returns nothing for a trade the engine can't read", () => {
    expect(checkOffer(base(), { a: { rosterId: 3, players: [], picks: [] }, b: { rosterId: 3, players: [], picks: [] } }, "me")).toBeNull();
  });
});

describe("the verdict on an offer the user got", () => {
  it("accepts a trade far in the user's favour, with a word that it reads as a loss for him", () => {
    const check = checkOffer(base({}, STRICT), ROBBERY, "them")!;
    expect(check.kind).toBe("accept");
    expect(check.why).toEqual([]);
    expect(check.caution).toMatch(/loss for his team/);
  });

  it("declines one that costs the user's team, and judges it on the user's side only", () => {
    const check = checkOffer(base({}, STRICT), GIFT, "them")!;
    expect(check.offer.gain.total).toBeLessThan(0);
    expect(check.kind).toBe("decline");
    // His chance and his side never decide an offer he made.
    expect(check.why.every((w) => ["gain", "userBehind", "lateVet"].includes(w.code))).toBe(true);
  });

  it("counters one worth something to the user's team but under the bar", () => {
    const board = buildTradeBoard({ ...base(), partners: [5] } as BoardInput);
    const trade = board.trades[0];
    const gain = trade.gain.total;
    expect(gain).toBeGreaterThan(0);
    const check = checkOffer(base({}, { ...LOOSE, minGain: gain * 2 }), trade.input, "them")!;
    expect(check.kind).toBe("counter");
    expect(check.why.map((w) => w.code)).toContain("gain");
  });
});

describe("the why-not lines", () => {
  it("print the numbers behind each cut", () => {
    const offer = readOffer(base({}, STRICT), ROBBERY)!;
    expect(whyText("lowball", offer, base({}, STRICT))).toContain(`${Math.round(GENERATOR_MODEL.maxBehind * 100)}%`);
    expect(whyText("gain", offer, base({}, STRICT))).toContain(Math.round(offer.bars.gain).toLocaleString("en-US"));
    expect(whyText("small", offer, base({}, STRICT))).toContain(GENERATOR_MODEL.minPackage.toLocaleString("en-US"));
  });

  it("hold an offer to the bars readOffer reports", () => {
    const offer = readOffer(base({}, STRICT), GIFT)!;
    expect(offer.bars.big).toBeCloseTo(Math.max(offer.read.a.market.gives, offer.read.a.market.gets), 6);
    expect(offer.bars.gain).toBeCloseTo(Math.max(GENERATOR_MODEL.minGain, GENERATOR_MODEL.minGainShare * offer.bars.big), 6);
    expect(offer.trips.includes("gain")).toBe(offer.gain.total < offer.bars.gain);
  });
});

describe("offers close to one", () => {
  it("are offers to the same owner that pass every cut, best first, never the offer itself", () => {
    const near = nearbyOffers(base(), GIFT, 6);
    expect(near.length).toBeGreaterThan(0);
    const startKey = tradeFingerprint(5, ["QB3a"], ["WR5i"]);
    for (const n of near) {
      expect(n.partnerRosterId).toBe(5);
      expect(n.key).not.toBe(startKey);
      expect(readOffer(base(), n.trade)!.trips).toEqual([]);
    }
    for (let i = 1; i < near.length; i++) expect(near[i - 1].offer.score).toBeGreaterThanOrEqual(near[i].offer.score);
    expect(new Set(near.map((n) => n.key)).size).toBe(near.length);
  });

  it("leave out a piece he said he won't sell and one of the user's he said he doesn't want", () => {
    const all = nearbyOffers(base(), GIFT, 40);
    const his = all.flatMap((n) => n.trade.b.players);
    const mine = all.flatMap((n) => n.trade.a.players);
    const wontSell = his.find((id) => id !== "WR5i");
    const dontWant = mine.find((id) => id !== "QB3a");
    const held = nearbyOffers(base({
      avoid: (_p, key) => key === wontSell, avoidGive: (_p, key) => key === dontWant,
    }), GIFT, 40);
    for (const n of held) {
      if (n.change.kind !== "rebuild") {
        expect(n.trade.b.players.filter((id) => id === wontSell && id !== "WR5i")).toEqual([]);
        expect(n.trade.a.players.filter((id) => id === dontWant && id !== "QB3a")).toEqual([]);
      }
    }
  });
});

describe("target mode and who pays most", () => {
  it("finds a fair offer about even on the market and a strong one with a better chance", () => {
    const board = buildTradeBoard({ ...base(), model: wideModel(LOOSE), partners: [5], mustGet: ["QB5b"] });
    const { fair, strong, count } = targetPair(board);
    expect(count).toBeGreaterThan(0);
    expect(fair).not.toBeNull();
    for (const t of [...board.trades, ...board.pool]) expect(t.get.some((a) => a.kind === "player" && a.id === "QB5b")).toBe(true);
    const anyFair = [...board.trades, ...board.pool].some((t) => Math.abs(t.read.a.market.edge) <= FAIR_BAND);
    if (anyFair) expect(Math.abs(fair!.read.a.market.edge)).toBeLessThanOrEqual(FAIR_BAND);
    if (strong) expect(strong.chance).toBeGreaterThan(fair!.chance);
  });

  it("reads the whole board when the caps are off", () => {
    const capped = buildTradeBoard({ ...base(), partners: [5], mustGet: ["QB5b"] });
    const wide = buildTradeBoard({ ...base(), model: wideModel(LOOSE), partners: [5], mustGet: ["QB5b"] });
    expect(wide.trades.length).toBeGreaterThanOrEqual(capped.trades.length);
    expect(wide.pool).toEqual([]);
  });

  it("lists each owner's biggest return for one piece of the user's, the one who hands over most first", () => {
    // Since stage 28a this is the market's question (stage28a.test.ts has the model it is run with).
    const board = buildTradeBoard({ ...base(), model: wideModel(LOOSE), partners: [1, 2, 4, 5, 6], mustGive: ["WR3g"] });
    const rows = whoPaysMost(board);
    expect(rows.length).toBeGreaterThan(1);
    expect(new Set(rows.map((t) => t.partnerRosterId)).size).toBe(rows.length);
    for (const t of rows) {
      expect(t.give.some((a) => a.kind === "player" && a.id === "WR3g")).toBe(true);
      const sameOwner = [...board.trades, ...board.pool].filter((x) => x.partnerRosterId === t.partnerRosterId);
      expect(Math.max(...sameOwner.map((x) => x.read.a.market.gets))).toBe(t.read.a.market.gets);
    }
    for (let i = 1; i < rows.length; i++) expect(rows[i - 1].read.a.market.gets).toBeGreaterThanOrEqual(rows[i].read.a.market.gets);
  });

  it("says up front why no offer can ask for a player", () => {
    expect(targetBlock(base(), 5, "QB5b")).toBeNull();
    expect(targetBlock(base({ avoid: (p, key) => p === 5 && key === "QB5b" }), 5, "QB5b")).toMatch(/won't sell him/);
    expect(targetBlock(base({}, { ...LOOSE, minPiece: 1e9 }), 5, "QB5b")).toMatch(/never asked for/);
    expect(targetBlock(base(), 5, "nobody")).toMatch(/no read/);
  });
});

