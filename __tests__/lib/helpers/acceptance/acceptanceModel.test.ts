// The acceptance model (Finder rework stage 23): the inputs it builds from an offer, the chance it gives, the reasons
// it tells, what is saved with a logged offer, and how the offer log's completed-trade rows are told apart.
import { describe, it, expect } from "vitest";
import {
  acceptChance, acceptFeatures, factsFromOffer, toPrediction, oneIn, ACCEPT_FEATURES, ACCEPT_MODEL, FULL_QB_ROOM,
  type AcceptFacts, type AcceptModel, type AcceptPiece,
} from "../../../../lib/helpers/acceptance/acceptanceModel";
import { isPredictableOffer, isTradeLogRow } from "../../../../lib/helpers/acceptance/offerLog";

const player = (value: number, position = "WR"): AcceptPiece => ({ value, pick: false, position });
const pick = (value: number): AcceptPiece => ({ value, pick: true, position: null });
const facts = (gets: AcceptPiece[], gives: AcceptPiece[], extra: Partial<AcceptFacts> = {}): AcceptFacts => ({ gets, gives, deals: 0, capableQbs: 2, ...extra });

/** A fixed fit, so the tests read the model's rules and not this season's numbers. */
const MODEL: AcceptModel = {
  fitted: "test", k: 3, intercept: -2.8,
  coef: { edge: 0.55, best: 0.6, tierUp: -0.7, onlyPicks: 0.85, ask: -0.4, dealt: 0.55, qbRoom: -0.5 },
  typical: { edge: 0, best: 0.5, tierUp: 0.27, onlyPicks: 0.1, ask: 0, dealt: 0.14, qbRoom: 0.05 },
  draws: [
    [-3.0, 0.4, 0.5, -0.8, 0.7, -0.5, 0.4, -0.5],
    [-2.6, 0.7, 0.7, -0.6, 1.0, -0.3, 0.7, -0.5],
    [-2.8, 0.55, 0.6, -0.7, 0.85, -0.4, 0.55, -0.5],
  ],
  base: { rate: 0.084, lo: 0.066, hi: 0.1, logRate: 0.69 },
};

describe("acceptFeatures", () => {
  it("reads an even one-for-one as no edge, no trade-up, no picks", () => {
    const x = acceptFeatures(facts([player(3000)], [player(3000)]));
    expect(x.edge).toBeCloseTo(0, 6);
    expect(x.best).toBe(0);
    expect(x.tierUp).toBe(0);
    expect(x.onlyPicks).toBe(0);
    expect(x.dealt).toBe(0);
    expect(x.qbRoom).toBe(0);
  });

  it("counts the best piece for far more than a plain sum does", () => {
    // He gets 2,000 + 1,600 (3,600 added up) for his 3,000: ahead on the sum, behind once the best piece dominates.
    const x = acceptFeatures(facts([player(2000), player(1600)], [player(3000)]), 3);
    expect(x.edge).toBeLessThan(0);
    expect(x.tierUp).toBe(1);
    expect(x.best).toBe(0);
    // At k = 1 the same offer reads as a gain for him.
    expect(acceptFeatures(facts([player(2000), player(1600)], [player(3000)]), 1).edge).toBeGreaterThan(0);
  });

  it("flags picks-only offers, a past deal and a QB into a full room", () => {
    expect(acceptFeatures(facts([pick(1500), pick(1500)], [player(2500)])).onlyPicks).toBe(1);
    expect(acceptFeatures(facts([pick(1500), player(1500)], [player(2500)])).onlyPicks).toBe(0);
    expect(acceptFeatures(facts([player(3000)], [player(3000)], { deals: 2 })).dealt).toBe(1);
    const qbIn = [player(3000, "QB")];
    expect(acceptFeatures(facts(qbIn, [player(3000, "RB")], { capableQbs: FULL_QB_ROOM })).qbRoom).toBe(1);
    expect(acceptFeatures(facts(qbIn, [player(3000, "RB")], { capableQbs: FULL_QB_ROOM - 1 })).qbRoom).toBe(0);
    // A QB going back the other way: the room doesn't grow.
    expect(acceptFeatures(facts(qbIn, [player(3000, "QB")], { capableQbs: FULL_QB_ROOM })).qbRoom).toBe(0);
    // Not known = not flagged.
    expect(acceptFeatures(facts(qbIn, [player(3000, "RB")], { capableQbs: null })).qbRoom).toBe(0);
  });

  it("caps a lopsided edge and floors a tiny ask", () => {
    const x = acceptFeatures(facts([player(9000)], [player(300)]));
    expect(x.edge).toBeLessThanOrEqual(1.2);
    expect(acceptFeatures(facts([player(300)], [player(9000)])).edge).toBeGreaterThanOrEqual(-1.2);
    expect(acceptFeatures(facts([player(500)], [player(50)])).ask).toBeCloseTo(Math.log(200 / 2500), 6);
    expect(acceptFeatures(facts([player(500)], [player(5000)])).ask).toBeCloseTo(Math.log(2), 6);
  });
});

describe("acceptChance", () => {
  const even = facts([player(3000)], [player(3000)]);
  it("gives a better offer a better chance, and a trade-up a worse one", () => {
    const base = acceptChance(even, MODEL).chance;
    expect(acceptChance(facts([player(3300)], [player(3000)]), MODEL).chance).toBeGreaterThan(base);
    expect(acceptChance(facts([player(2000), player(1600)], [player(3000)]), MODEL).chance).toBeLessThan(base);
    expect(acceptChance(facts([pick(3000)], [player(3000)]), MODEL).chance).toBeGreaterThan(base);
    expect(acceptChance(facts([player(7000)], [player(7000)]), MODEL).chance).toBeLessThan(base);
    expect(acceptChance({ ...even, deals: 1 }, MODEL).chance).toBeGreaterThan(base);
  });

  it("puts the chance inside its range and reads the range off the resampled fits", () => {
    const r = acceptChance(facts([player(3300)], [player(3000)]), MODEL);
    expect(r.lo).toBeLessThanOrEqual(r.chance);
    expect(r.hi).toBeGreaterThanOrEqual(r.chance);
    expect(r.hi).toBeGreaterThan(r.lo);
    expect(r.base).toBe(0.084);
    expect(r.version).toBe("test");
    // No resampled fits on hand: the range is the chance itself.
    const bare = acceptChance(even, { ...MODEL, draws: [] });
    expect(bare.lo).toBe(bare.chance);
    expect(bare.hi).toBe(bare.chance);
  });

  it("tells the reasons that move the odds, biggest first, against a typical offer", () => {
    const r = acceptChance(facts([player(2000), player(1600)], [player(6000)], { deals: 1 }), MODEL);
    expect(r.reasons.length).toBeGreaterThan(1);
    for (let i = 1; i < r.reasons.length; i++) {
      expect(Math.abs(Math.log(r.reasons[i - 1].factor))).toBeGreaterThanOrEqual(Math.abs(Math.log(r.reasons[i].factor)));
    }
    const tier = r.reasons.find((x) => x.feature === "tierUp")!;
    expect(tier.factor).toBeLessThan(1);
    expect(tier.text).toMatch(/trading up/);
    const dealt = r.reasons.find((x) => x.feature === "dealt")!;
    expect(dealt.factor).toBeGreaterThan(1);
    const ask = r.reasons.find((x) => x.feature === "ask")!;
    expect(ask.text).toContain("6,000");
    // A reason that barely moves the odds isn't told.
    expect(r.reasons.every((x) => x.factor >= 1.15 || x.factor <= 1 / 1.15)).toBe(true);
  });

  it("reads the shipped fit: every input has a weight, a level and resampled fits of the right width", () => {
    for (const f of ACCEPT_FEATURES) expect(typeof ACCEPT_MODEL.coef[f]).toBe("number");
    expect(ACCEPT_MODEL.base.rate).toBeGreaterThan(0.01);
    expect(ACCEPT_MODEL.base.rate).toBeLessThan(0.3);
    for (const d of ACCEPT_MODEL.draws) expect(d).toHaveLength(ACCEPT_FEATURES.length + 1);
    // What the fit found, as rules the rest of the rework leans on.
    expect(ACCEPT_MODEL.coef.tierUp).toBeLessThan(0);
    expect(ACCEPT_MODEL.coef.best).toBeGreaterThan(0);
    const r = acceptChance(even);
    expect(r.chance).toBeGreaterThan(0);
    expect(r.chance).toBeLessThan(1);
  });
});

describe("an offer as the app logs it", () => {
  const offer = {
    give_players: [{ player_id: "a", name: "A", position: "QB", value: 4000 }],
    give_picks: [{ key: "2027-2-3", label: "2027 Rd 2", value: 1500 }],
    receive_players: [{ player_id: "b", name: "B", position: "RB", value: 5000 }],
    receive_picks: [],
  };
  it("turns what the user gives into what the other owner gets", () => {
    const f = factsFromOffer(offer, { deals: 3, capableQbs: 4 });
    expect(f.gets).toEqual([{ value: 4000, pick: false, position: "QB" }, { value: 1500, pick: true, position: null }]);
    expect(f.gives).toEqual([{ value: 5000, pick: false, position: "RB" }]);
    expect(f.deals).toBe(3);
    expect(acceptFeatures(f).qbRoom).toBe(1);
    expect(acceptFeatures(f).tierUp).toBe(1);
  });

  it("keeps the chance, the range and the inputs, rounded", () => {
    const f = factsFromOffer(offer, { deals: 0, capableQbs: null });
    const p = toPrediction(acceptChance(f, MODEL), f);
    expect(p.v).toBe("test");
    expect(p.p).toBeGreaterThan(0);
    expect(p.lo).toBeLessThanOrEqual(p.p);
    expect(p.hi).toBeGreaterThanOrEqual(p.p);
    expect(Object.keys(p.x).sort()).toEqual([...ACCEPT_FEATURES].sort());
    expect(String(p.p).length).toBeLessThanOrEqual(6);
    expect(p.qbs).toBeNull();
  });

  it("says a chance as one in so many", () => {
    expect(oneIn(0.084)).toBe("1 in 12");
    expect(oneIn(0.25)).toBe("1 in 4");
    expect(oneIn(0.6)).toBe("60%");
    expect(oneIn(0)).toBe("almost never");
  });
});

describe("the offer log's rows", () => {
  it("knows a completed trade logged from the Trade Log, old shape and new", () => {
    expect(isTradeLogRow({ source: "TRADE_LOG", status: "ACCEPTED", initiated_by: "THEM", resolved_at: null })).toBe(true);
    // Before 2026-12-01 the button wrote an accepted Finder offer with no answer date.
    expect(isTradeLogRow({ source: "FINDER", status: "ACCEPTED", initiated_by: "ME", resolved_at: null })).toBe(true);
    // An offer marked accepted from the Attempts tab has one.
    expect(isTradeLogRow({ source: "FINDER", status: "ACCEPTED", initiated_by: "ME", resolved_at: "2026-10-01T00:00:00Z" })).toBe(false);
    expect(isTradeLogRow({ source: "CALCULATOR", status: "ACCEPTED", initiated_by: "ME", resolved_at: null })).toBe(false);
    expect(isTradeLogRow({ source: "FINDER", status: "PENDING", initiated_by: "ME", resolved_at: null })).toBe(false);
  });

  it("puts a prediction only on an offer the user is sending now", () => {
    expect(isPredictableOffer({ source: "CALCULATOR", status: "PENDING", initiated_by: "ME" })).toBe(true);
    expect(isPredictableOffer({ source: "FINDER", status: "PENDING", initiated_by: "ME" })).toBe(true);
    expect(isPredictableOffer({ source: "CALCULATOR", status: "PENDING", initiated_by: "THEM" })).toBe(false);
    expect(isPredictableOffer({ source: "TRADE_LOG", status: "ACCEPTED", initiated_by: "ME" })).toBe(false);
    expect(isPredictableOffer({ source: "PREDICTED_DECLINE", status: "DECLINED", initiated_by: "ME" })).toBe(false);
  });
});
