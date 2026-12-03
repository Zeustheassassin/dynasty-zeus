// Owner asks and the trade block (site revamp R8): league-wide levels, what fits a need, what closes one, the set
// lift on an offer, how long a block entry stands, and one league's notes read per owner.
import { describe, it, expect } from "vitest";
import {
  NEED_KEYS, NEED_LABEL, WANTS_MODEL, blockUntil, hasWants, isNeedKey, leagueTiers, leagueWants, liftedChance, needDays, needFilledBy, needFits, wantsLift,
  type OwnerWants, type WantPiece, type WantsContext,
} from "../../../../lib/helpers/owners/ownerWants";

const DAY = 86_400_000;
const player = (id: string): WantPiece => ({ kind: "player", id, label: id });
const pick = (id: string): WantPiece => ({ kind: "pick", id, label: "2027 round 1" });

// A 2-team league: tier 1 = the top 2 at a position, tier 2 the next 2, …
const POS: Record<string, string> = {};
const SCORE: Record<string, number> = {};
for (const pos of ["QB", "RB", "WR", "TE"]) for (let i = 1; i <= 10; i++) { POS[`${pos}${i}`] = pos; SCORE[`${pos}${i}`] = 1000 - i * 10; }
const tiers = leagueTiers(Object.keys(POS), (id) => POS[id], (id) => SCORE[id] ?? 0, 2);
const AGE: Record<string, number> = { WR1: 23, WR3: 29, RB1: 28, RB9: 30, QB1: 24 };
const ctx: WantsContext = { tier: (id) => tiers.get(id) ?? null, age: (id) => AGE[id] ?? null, injured: (id) => id === "WR9" };
const wants = (over: Partial<OwnerWants>): OwnerWants => ({ needs: [], asked: new Set(), positions: new Set(), block: new Set(), ...over });

describe("leagueTiers", () => {
  it("levels each position league-wide by the league's size", () => {
    expect(tiers.get("WR1")).toEqual({ pos: "WR", tier: 1, rank: 1 });
    expect(tiers.get("WR2")?.tier).toBe(1);
    expect(tiers.get("WR3")?.tier).toBe(2);
    expect(tiers.get("WR4")?.tier).toBe(2);
    expect(tiers.get("WR5")?.tier).toBe(3);
    // 12 teams: receivers 13 to 24 are WR2s.
    const twelve = leagueTiers(Array.from({ length: 30 }, (_, i) => `w${i + 1}`), () => "WR", (id) => 100 - Number(id.slice(1)), 12);
    expect([twelve.get("w12")?.tier, twelve.get("w13")?.tier, twelve.get("w24")?.tier, twelve.get("w25")?.tier]).toEqual([1, 2, 2, 3]);
  });
  it("leaves out a player with no value or no position", () => {
    const t = leagueTiers(["a", "b", "c"], (id) => (id === "c" ? null : "RB"), (id) => (id === "a" ? 5 : 0), 2);
    expect([...t.keys()]).toEqual(["a"]);
  });
});

describe("needFits / needFilledBy", () => {
  it("fits a level at its position only", () => {
    expect(needFits("WR2", player("WR3"), ctx)).toBe(true);
    expect(needFits("WR2", player("WR1"), ctx)).toBe(false);
    expect(needFits("WR2", player("RB3"), ctx)).toBe(false);
    expect(needFits("QB3", player("QB5"), ctx)).toBe(true);
    expect(needFits("TE1", pick("pick:2027-1-3"), ctx)).toBe(false);
  });
  it("reads a flex fill as the level after the usual starters, and depth as any of them", () => {
    expect(needFits("FLEX_RB", player("RB5"), ctx)).toBe(true); // tier 3
    expect(needFits("FLEX_RB", player("RB3"), ctx)).toBe(false); // an RB2
    expect(needFits("FLEX_WR", player("WR7"), ctx)).toBe(true); // tier 4
    expect(needFits("FLEX_TE", player("TE3"), ctx)).toBe(true); // tier 2
    expect(needFits("DEPTH", player("TE4"), ctx)).toBe(true);
    expect(needFits("DEPTH", player("QB5"), ctx)).toBe(false);
    expect(needFits("BYE_QB", player("QB4"), ctx)).toBe(true);
    expect(needFits("BYE_QB", player("QB1"), ctx)).toBe(false);
  });
  it("fits picks, injured players, youth and win-now vets by what the piece is", () => {
    expect(needFits("PICKS", pick("pick:2027-1-3"), ctx)).toBe(true);
    expect(needFits("PICKS", player("WR1"), ctx)).toBe(false);
    expect(needFits("INJURED", player("WR9"), ctx)).toBe(true);
    expect(needFits("INJURED", player("WR1"), ctx)).toBe(false);
    expect(needFits("YOUTH", player("WR1"), ctx)).toBe(true);
    expect(needFits("YOUTH", player("WR3"), ctx)).toBe(false);
    // A vet has to be old enough AND a starter: RB1 is 28 and a top back; RB9 is 30 and a backup.
    expect(needFits("VETS", player("RB1"), ctx)).toBe(true);
    expect(needFits("VETS", player("RB9"), ctx)).toBe(false);
    expect(needFits("VETS", player("QB1"), ctx)).toBe(false);
  });
  it("is filled by a fit or a level either side (asked for a WR2: a WR1 or a WR3 fills it, a WR4 doesn't)", () => {
    expect(needFilledBy("WR2", ["WR1"], ctx)).toBe(true);
    expect(needFilledBy("WR2", ["WR3"], ctx)).toBe(true);
    expect(needFilledBy("WR2", ["WR5"], ctx)).toBe(true);
    expect(needFilledBy("WR2", ["WR7"], ctx)).toBe(false);
    expect(needFilledBy("WR2", ["RB3"], ctx)).toBe(false);
    // Picks, youth and the like run their days.
    expect(needFilledBy("PICKS", ["WR1"], ctx)).toBe(false);
    expect(needFilledBy("YOUTH", ["WR1"], ctx)).toBe(false);
  });
  it("names every need and gives a bye-week quarterback 10 days, the rest 45", () => {
    for (const key of NEED_KEYS) expect(NEED_LABEL[key]).toBeTruthy();
    expect(isNeedKey("WR2")).toBe(true);
    expect(isNeedKey("NOTE")).toBe(false);
    expect(needDays("BYE_QB")).toBe(10);
    expect(needDays("WR2")).toBe(45);
  });
});

describe("wantsLift / liftedChance", () => {
  it("is nothing when nothing he said bears on the offer", () => {
    expect(wantsLift(null, [player("WR3")], [player("RB1")], ctx)).toBeNull();
    expect(hasWants(wants({}))).toBe(false);
    expect(wantsLift(wants({ needs: ["WR2"] }), [player("RB3")], [player("RB1")], ctx)).toBeNull();
    expect(wantsLift(wants({ block: new Set(["RB1"]) }), [player("WR3")], [player("RB2")], ctx)).toBeNull();
  });
  it("lifts an offer that gives him what he asked for, once however many asks it meets", () => {
    const one = wantsLift(wants({ needs: ["WR2"] }), [player("WR3")], [player("RB1")], ctx)!;
    expect(one).toEqual({ lift: WANTS_MODEL.askLift, fits: ["WR2"] });
    const two = wantsLift(wants({ needs: ["WR2", "YOUTH"], asked: new Set(["WR1"]) }), [player("WR3"), player("WR1")], [player("RB1")], ctx)!;
    expect(two.lift).toBe(WANTS_MODEL.askLift);
    expect(two.fits).toEqual(["WR2", "Youth", "asked about WR1"]);
  });
  it("reads a position asked for with no level as any starter there, and a pick asked about by its label", () => {
    expect(wantsLift(wants({ positions: new Set(["TE"]) }), [player("TE5")], [], ctx)?.fits).toEqual(["a TE"]);
    expect(wantsLift(wants({ positions: new Set(["TE"]) }), [player("TE9")], [], ctx)).toBeNull();
    expect(wantsLift(wants({ asked: new Set(["2027 round 1"]) }), [pick("pick:2027-1-3")], [], ctx)?.fits[0]).toMatch(/asked about/);
  });
  it("lifts an offer that asks for a piece on his block, and multiplies when it meets an ask too", () => {
    const up = wantsLift(wants({ block: new Set(["RB1", "pick:2027-1-3"]) }), [player("WR5")], [player("RB1")], ctx)!;
    expect(up.lift).toBe(WANTS_MODEL.blockLift);
    expect(up.fits).toEqual(["RB1 is on their block"]);
    const both = wantsLift(wants({ needs: ["WR2"], block: new Set(["RB1", "pick:2027-1-3"]) }), [player("WR3")], [player("RB1"), pick("pick:2027-1-3")], ctx)!;
    expect(both.lift).toBeCloseTo(WANTS_MODEL.askLift * WANTS_MODEL.blockLift);
    expect(both.fits).toEqual(["WR2", "2 pieces on their block"]);
  });
  it("never lowers a chance and never lifts one past 90%", () => {
    expect(liftedChance(0.1, 1.5)).toBeCloseTo(0.15);
    expect(liftedChance(0.1, null)).toBe(0.1);
    expect(liftedChance(0.7, 2.25)).toBe(WANTS_MODEL.maxChance);
    expect(liftedChance(0.95, 1.5)).toBe(0.95);
    expect(liftedChance(0, 1.5)).toBe(0);
  });
});

describe("blockUntil", () => {
  it("runs to the league's trade deadline, and with none to the end of the playoffs", () => {
    const oct = Date.UTC(2026, 9, 1);
    // Week 11 of 2026: Sunday November 22; the block clears the day after.
    expect(new Date(blockUntil(oct, 2026, 11)).toISOString().slice(0, 10)).toBe("2026-11-23");
    // No deadline (Sleeper's 99): the Tuesday after Week 17 (Sunday January 3, 2027).
    expect(new Date(blockUntil(oct, 2026, 99)).toISOString().slice(0, 10)).toBe("2027-01-05");
    expect(new Date(blockUntil(oct, 2026, null)).toISOString().slice(0, 10)).toBe("2027-01-05");
  });
  it("after the deadline runs to the end of the playoffs, and in the offseason to the coming season's deadline", () => {
    const dec = Date.UTC(2026, 11, 2);
    expect(new Date(blockUntil(dec, 2026, 11)).toISOString().slice(0, 10)).toBe("2027-01-05");
    // February 2027, the league still on its 2026 season: the 2027 deadline.
    const feb = Date.UTC(2027, 1, 10);
    expect(new Date(blockUntil(feb, 2026, 11)).toISOString().slice(0, 10)).toBe("2027-11-22");
    expect(blockUntil(feb, 2026, 11)).toBeGreaterThan(feb);
  });
});

describe("leagueWants", () => {
  const now = Date.UTC(2026, 11, 1);
  const soon = new Date(now + 20 * DAY).toISOString(), past = new Date(now - DAY).toISOString();
  const rosters = [
    { rosterId: 1, ownerId: "me", players: ["WR3"] },
    { rosterId: 2, ownerId: "o2", players: ["RB1", "RB2", "WR9"] },
    { rosterId: 3, ownerId: "o3", players: ["QB1"] },
  ];
  const base = { rosters, ctx, now, asks: [] as never[] };
  const need = (rosterId: number, ownerId: string, n: "WR2" | "PICKS" | null, expires = soon, text = "") => ({ rosterId, ownerId, need: n, text, expires });
  const up = (rosterId: number, ownerId: string, ref: string, expires = soon) => ({ rosterId, ownerId, ref, note: "", expires });

  it("reads each owner's open needs and standing block entries", () => {
    const out = leagueWants({ ...base, needs: [need(2, "o2", "WR2"), need(2, "o2", null, soon, "wants a deal done fast")], block: [up(2, "o2", "RB1")] });
    const two = out.get(2)!;
    expect(two.wants.needs).toEqual(["WR2"]);
    expect(two.needs).toHaveLength(2);
    expect([...two.wants.block]).toEqual(["RB1"]);
    expect(out.has(3)).toBe(false);
  });
  it("ignores a note left for the roster's previous owner, and one that has run out", () => {
    const out = leagueWants({ ...base, needs: [need(2, "gone", "WR2"), need(2, "o2", "PICKS", past)], block: [up(2, "gone", "RB1")] });
    expect(out.has(2)).toBe(false);
  });
  it("drops a need once he got a player who fits or comes close, and a block piece once it left his roster", () => {
    const needs = [need(2, "o2", "WR2")];
    const open = leagueWants({ ...base, needs, block: [], gotSince: () => ["RB5"] });
    expect(open.get(2)?.wants.needs).toEqual(["WR2"]);
    const filled = leagueWants({ ...base, needs, block: [], gotSince: () => ["WR1"] });
    expect(filled.has(2)).toBe(false);
    // The need was noted 25 days ago (45 − 20 left): only what he got since then is asked for.
    let since = 0;
    leagueWants({ ...base, needs, block: [], gotSince: (_r, s) => { since = s; return []; } });
    expect(Math.round((now - since) / DAY)).toBe(25);
    const block = leagueWants({ ...base, needs: [], block: [up(2, "o2", "RB1"), up(2, "o2", "WR1")] });
    expect(block.get(2)?.block.map((b) => b.ref)).toEqual(["RB1"]);
  });
  it("keeps a pick on the block while he holds it", () => {
    const block = [up(2, "o2", "pick:2027-1-2"), up(2, "o2", "pick:2027-2-2")];
    const held = leagueWants({ ...base, needs: [], block, pickHolder: (ref) => (ref === "pick:2027-1-2" ? 2 : 3) });
    expect(held.get(2)?.block.map((b) => b.ref)).toEqual(["pick:2027-1-2"]);
    // With no pick ownership on hand an entry stands.
    expect(leagueWants({ ...base, needs: [], block }).get(2)?.block).toHaveLength(2);
  });
  it("folds in the older notes: asked about one of the user's, a position, a player he'll move", () => {
    const asks = [
      { rosterId: 2, kind: "asked" as const, ref: "WR3", expires: soon },
      { rosterId: 2, kind: "position" as const, ref: "TE", expires: soon },
      { rosterId: 2, kind: "move" as const, ref: "RB2", expires: soon },
      { rosterId: 2, kind: "move" as const, ref: "WR1", expires: soon }, // not on his roster any more
      { rosterId: 2, kind: "asked" as const, ref: "QB9", expires: past },
    ];
    const two = leagueWants({ ...base, needs: [], block: [], asks }).get(2)!;
    expect([...two.wants.asked]).toEqual(["WR3"]);
    expect([...two.wants.positions]).toEqual(["TE"]);
    expect([...two.wants.block]).toEqual(["RB2"]);
  });
});
