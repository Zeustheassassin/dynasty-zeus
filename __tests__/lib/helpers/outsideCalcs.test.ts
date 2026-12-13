// An offer as the other owner sees it (competitor sweep W4, 2026-12-12). The user opens KeepTradeCut and FantasyCalc
// "just to see what other people would be looking at if i made the offer. since both those calcs work different than
// my 'private' one". FantasyCalc's own read of the offer, and links that open both calculators with it filled in.

import { describe, it, expect } from "vitest";
import {
  FC_ADJUSTMENT, KTC_IDS, KTC_MAX_PIECES, fcAdjustment, fcBook, fcLink, fcListingOf, fcOfferRead, ktcIdOf, ktcLink,
  type KtcIds, type OfferFormat, type OfferPiece,
} from "@/lib/helpers/outsideCalcs/outsideCalcs";

const raw = [
  { player: { id: 9821, name: "Jahmyr Gibbs", position: "RB", sleeperId: "9221" }, value: 10767 },
  { player: { id: 100, name: "Wide Out", position: "WR", sleeperId: "1" }, value: 5000 },
  { player: { id: 101, name: "Tight End", position: "TE", sleeperId: "2" }, value: 3000 },
  { player: { id: 102, name: "Depth Back", position: "RB", sleeperId: "3" }, value: 600 },
  { player: { id: 15351, name: "2027 1st (Early)", position: "PICK", sleeperId: "FP_2027_early_0" }, value: 5132 },
  { player: { id: 15352, name: "2027 1st (Mid)", position: "PICK", sleeperId: "FP_2027_mid_0" }, value: 3380 },
  { player: { id: 15353, name: "2027 1st (Late)", position: "PICK", sleeperId: "FP_2027_late_0" }, value: 2624 },
  { player: { id: 9692, name: "2027 1st", position: "PICK", sleeperId: "FP_2027_1" }, value: 2893 },
  { player: { id: 9722, name: "2028 1st", position: "PICK", sleeperId: "FP_2028_1" }, value: 2302 },
  { player: { id: 7777, name: "2027 Pick 1.04", position: "PICK", sleeperId: "DP_0_3" }, value: 4400 },
  { player: { id: 1, name: "No value", position: "WR", sleeperId: "4" }, value: 0 },
];
const book = fcBook(raw);
const sf12: OfferFormat = { teams: 12, qb: "SF", ppr: 1, tep: 0 };
const player = (id: string, name = id): OfferPiece => ({ kind: "player", id, name });
const pick = (season: number, round: number, slot: number | null, exact = false): OfferPiece => ({ kind: "pick", season, round, slot, exact, name: `${season} R${round}` });

describe("fcBook: FantasyCalc's listings", () => {
  it("reads players by Sleeper id and picks by round, third and place, skipping a piece with no value", () => {
    expect(book.players.get("9221")).toEqual({ fcId: 9821, value: 10767, name: "Jahmyr Gibbs" });
    expect(book.players.has("4")).toBe(false);
    expect(book.picks.get("2027-1")?.fcId).toBe(9692);
    expect(book.picks.get("2027-1-early")?.fcId).toBe(15351);
    expect(book.picks.get("2027-1.04")?.fcId).toBe(7777);
    expect(book.picks.get("2028-1")?.value).toBe(2302);
  });
});

describe("fcListingOf: a pick goes in as the other owner would enter it", () => {
  it("takes the exact place once the order is set, else the third the projection falls in, else the round", () => {
    expect(fcListingOf(book, pick(2027, 1, 4, true), 12)?.name).toBe("2027 Pick 1.04");
    // A projected 4th is the Early third, not the exact place.
    expect(fcListingOf(book, pick(2027, 1, 4, false), 12)?.name).toBe("2027 1st (Early)");
    expect(fcListingOf(book, pick(2027, 1, 6.4, false), 12)?.name).toBe("2027 1st (Mid)");
    expect(fcListingOf(book, pick(2027, 1, 11, true), 12)?.name).toBe("2027 1st (Late)");
    expect(fcListingOf(book, pick(2027, 1, null), 12)?.name).toBe("2027 1st");
    // A class with no thirds listed: the round.
    expect(fcListingOf(book, pick(2028, 1, 2), 12)?.name).toBe("2028 1st");
    expect(fcListingOf(book, pick(2029, 1, 2), 12)).toBeNull();
  });
  it("reads the thirds by the league's size", () => {
    // In a 10-team league the 4th is in the first third (1–4), the 5th in the middle.
    expect(fcListingOf(book, pick(2027, 1, 4), 10)?.name).toBe("2027 1st (Early)");
    expect(fcListingOf(book, pick(2027, 1, 5), 10)?.name).toBe("2027 1st (Mid)");
    expect(fcListingOf(book, pick(2027, 1, 8), 10)?.name).toBe("2027 1st (Late)");
  });
});

describe("fcAdjustment: FantasyCalc's value adjustment, as its calculator works it out", () => {
  it("gives nothing for equal counts or an empty side", () => {
    expect(fcAdjustment([8000], [5000])).toEqual({ side1: 0, side2: 0 });
    expect(fcAdjustment([], [5000, 3000])).toEqual({ side1: 0, side2: 0 });
  });
  it("gives the side with fewer pieces the other side's smallest extra pieces at 69.82%, capped at 753", () => {
    // 1 for 2: the 3,000 piece is the extra one: min(2,094.6, 753) = 753.
    expect(fcAdjustment([8000], [5000, 3000])).toEqual({ side1: 753, side2: 0 });
    // A small extra piece counts at its share: floor(600 × 0.6982) = 418.
    expect(fcAdjustment([5000, 600], [5600])).toEqual({ side1: 0, side2: 418 });
    // 1 for 3: the two smallest, the second cap a hair higher: floor(418.92) + floor(min(2094.6, 753.23)) = 418 + 753.
    expect(fcAdjustment([9000], [5000, 3000, 600])).toEqual({ side1: 418 + 753, side2: 0 });
    expect(FC_ADJUSTMENT).toEqual({ share: 0.6982, cap: 753, step: 0.23 });
  });
});

describe("fcOfferRead: the offer on FantasyCalc", () => {
  it("adds each side as FantasyCalc does and says who comes out ahead", () => {
    const read = fcOfferRead([player("9221", "Gibbs")], [player("1", "Wide Out"), player("2", "Tight End")], book, 12)!;
    expect(read.give).toMatchObject({ sum: 10767, adjustment: 753, total: 11520 });
    expect(read.get).toMatchObject({ sum: 8000, adjustment: 0, total: 8000 });
    expect(read.edge).toBeCloseTo((8000 - 11520) / 11520, 9);
    expect(read.missing).toEqual([]);
    expect(read.give.pieces[0]).toEqual({ name: "Gibbs", listedAs: "Jahmyr Gibbs", value: 10767 });
  });
  it("leaves out and names a piece FantasyCalc doesn't list, and counts pieces as entered there", () => {
    const read = fcOfferRead([player("9221", "Gibbs"), player("999", "Unlisted")], [player("1", "Wide Out")], book, 12)!;
    expect(read.missing).toEqual(["Unlisted"]);
    expect(read.give.adjustment + read.get.adjustment).toBe(0);
  });
  it("is null when a side has nothing FantasyCalc lists", () => {
    expect(fcOfferRead([player("999")], [player("1")], book, 12)).toBeNull();
  });
});

describe("fcLink: FantasyCalc's calculator with the offer in it", () => {
  it("puts the ids and the league's format in the link", () => {
    const url = new URL(fcLink([player("9221"), pick(2027, 1, 2)], [player("1")], book, sf12)!);
    expect(url.origin + url.pathname).toBe("https://fantasycalc.com/trade-calculator");
    expect(url.searchParams.get("side1")).toBe("9821,15351");
    expect(url.searchParams.get("side2")).toBe("100");
    expect(url.searchParams.get("type")).toBe("Dynasty");
    expect(url.searchParams.get("qbs")).toBe("2");
    expect(url.searchParams.get("ppr")).toBe("1");
    expect(url.searchParams.get("teams")).toBe("12");
  });
  it("names the nearest PPR it offers and leaves out a size it doesn't", () => {
    const url = new URL(fcLink([player("9221")], [], book, { teams: 16, qb: "1QB", ppr: 0.5, tep: 0 })!);
    expect(url.searchParams.get("qbs")).toBe("1");
    expect(url.searchParams.get("ppr")).toBe(".5");
    expect(url.searchParams.has("teams")).toBe(false);
    expect(url.searchParams.has("side2")).toBe(false);
  });
  it("is null with nothing FantasyCalc lists", () => {
    expect(fcLink([player("999")], [], book, sf12)).toBeNull();
  });
});

const ids: KtcIds = { listedOn: "2026-12-02", players: { "9221": 1001, "1": 1002, "2": 1003 }, picks: { "2027-1-early": 1702, "2027-1-mid": 1703, "2027-1-late": 1704 } };

describe("ktcLink: KeepTradeCut's calculator with the offer in it", () => {
  it("puts the ids in team one (what the user gives) and team two, Superflex, no TE premium", () => {
    const { url, left } = ktcLink([player("9221"), pick(2027, 1, 11, true)], [player("1"), player("2")], sf12, ids);
    expect(url).toBe("https://keeptradecut.com/trade-calculator?var=5&pickVal=0&teamOne=1001|1704&teamTwo=1002|1003&format=2&isStartup=0&tep=0");
    expect(left).toEqual([]);
  });
  it("enters a pick with no slot as Mid, and leaves out what KeepTradeCut has no id for", () => {
    expect(ktcIdOf(pick(2027, 1, null), 12, ids)).toBe(1703);
    const { url, left } = ktcLink([player("9221"), pick(2027, 5, 3), pick(2030, 1, 3)], [player("999", "Unlisted")], { ...sf12, qb: "1QB" }, ids);
    expect(url).toBe("https://keeptradecut.com/trade-calculator?var=5&pickVal=0&teamOne=1001&teamTwo=&format=1&isStartup=0&tep=0");
    expect(left).toEqual(["2027 R5", "2030 R1", "Unlisted"]);
  });
  it("takes two picks of one third but not one player twice, and stops at 12 pieces", () => {
    const two = ktcLink([pick(2027, 1, 2), pick(2027, 1, 3)], [player("1"), player("1", "again")], sf12, ids);
    expect(two.url).toContain("teamOne=1702|1702&teamTwo=1002&");
    expect(two.left).toEqual(["again"]);
    const many = ktcLink(Array.from({ length: 13 }, (_, i) => pick(2027, 1, i % 12 + 1)), [player("1")], sf12, ids);
    expect(many.url!.split("teamOne=")[1].split("&")[0].split("|")).toHaveLength(KTC_MAX_PIECES);
    expect(many.left).toHaveLength(2);
  });
  it("is null when nothing has an id", () => {
    expect(ktcLink([player("999")], [], sf12, ids).url).toBeNull();
  });
});

describe("the KeepTradeCut id table", () => {
  it("holds today's players and every listed class's picks, Early / Mid / Late of rounds 1–4", () => {
    expect(Object.keys(KTC_IDS.players).length).toBeGreaterThan(600);
    // Players DynastyProcess's table has no ktc_id for (found by name in the saved pages).
    expect(KTC_IDS.players["11628"]).toBe(1585); // Marvin Harrison Jr.
    expect(KTC_IDS.players["11565"]).toBe(1555); // J.J. McCarthy
    for (const season of [2027, 2028, 2029]) for (const round of [1, 2, 3, 4]) for (const third of ["early", "mid", "late"]) {
      expect(KTC_IDS.picks[`${season}-${round}-${third}`]).toBeGreaterThan(0);
    }
    expect(KTC_IDS.picks["2027-1-early"]).toBe(1702);
  });
});
