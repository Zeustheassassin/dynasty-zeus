// nflDraftOrder: the coming NFL draft's order from the season's games (D8b of the 12/13 depth chart picks plan).

import { describe, expect, it } from "vitest";
import { AFC_TEAMS, draftOrderFrom, overallPick, pickLabel, recordLabel, slotIn, type OrderGame } from "../../lib/nflDraftOrder";
import { NFL_TEAMS } from "../../lib/nflDraft";

const S = 2026;
const g = (away: string, home: string, as: number | null, hs: number | null, gameType = "REG"): OrderGame =>
  ({ season: S, gameType, awayTeam: away, homeTeam: home, awayScore: as, homeScore: hs });
const ATL = 1, BUF = 2, DEN = 7, LAR = 14;
const abbr = (id: number) => NFL_TEAMS[id].abbr[0];

describe("draftOrderFrom in season", () => {
  it("is null before a regular-season game of the season is played", () => {
    expect(draftOrderFrom([g("ATL", "BUF", null, null)], S)).toBeNull();
    expect(draftOrderFrom([{ ...g("ATL", "BUF", 20, 10), season: 2025 }], S)).toBeNull();
  });

  it("orders worse records first, then the weaker schedule; reads nflverse's LA as the Rams", () => {
    const o = draftOrderFrom([
      g("CHI", "ATL", 10, 20), // ATL 1-0 over CHI
      g("DEN", "CHI", 30, 0), //  DEN 1-0 over CHI (CHI 0-2)
      g("CIN", "BUF", 10, 17), // BUF 1-0 over CIN
      g("DAL", "CIN", 3, 24), //  CIN 1-1
      g("LA", "NYG", 13, 10), //  LAR 1-0 over NYG (NYG 0-1)
    ], S)!;
    expect(o).toMatchObject({ year: 2027, season: S, basis: "record", gamesPlayed: 5, gamesScheduled: 5 });
    const at = (id: number) => o.order.indexOf(id);
    // 1-0 teams: ATL and DEN faced CHI (0-2: .000), LAR faced NYG (0-1: .000), BUF faced CIN (1-1: .500): BUF last of them.
    expect(at(BUF)).toBe(31);
    expect(Math.max(at(ATL), at(DEN), at(LAR))).toBeLessThan(at(BUF));
    expect(o.standings.find((s) => s.teamId === LAR)).toMatchObject({ wins: 1, losses: 0, games: 1, sos: 0 });
    // ATL, DEN and LAR are level on record and schedule: point differential splits them (+10, +30, +3).
    expect(o.unbroken).toContainEqual([LAR, ATL, DEN]);
    expect(o.order.slice(28, 31)).toEqual([LAR, ATL, DEN]);
  });

  it("rotates teams level on record within their group, round by round", () => {
    const o = draftOrderFrom([g("CHI", "ATL", 10, 20), g("DEN", "CIN", 30, 0)], S)!;
    // The 1-0 teams: ATL and DEN, both against an 0-1 team; point differential (+10, +30) puts them 31 and 32 in round 1.
    const group = o.rotations.find((r) => r.includes(ATL))!;
    expect(group).toEqual([ATL, DEN]);
    expect([slotIn(o, ATL, 1), slotIn(o, DEN, 1)]).toEqual([31, 32]);
    expect([slotIn(o, ATL, 2), slotIn(o, DEN, 2)]).toEqual([32, 31]);
    expect([slotIn(o, ATL, 3), slotIn(o, DEN, 3)]).toEqual([31, 32]);
    // A three-way group: the first moves to the end each round.
    const three = { order: [10, 11, 12, 13], rotations: [[11, 12, 13]] };
    expect([11, 12, 13].map((t) => slotIn(three, t, 2))).toEqual([4, 2, 3]);
    expect(slotIn(three, 10, 5)).toBe(1);
    expect(slotIn(three, 99, 1)).toBeNull();
  });
});

describe("draftOrderFrom through the playoffs", () => {
  // Every team plays every other once; the higher rating wins (rating = place in this list), so records are all different.
  const ids = Object.keys(NFL_TEAMS).map(Number);
  const rating = new Map(ids.map((id, i) => [id, i]));
  const reg: OrderGame[] = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) reg.push(g(abbr(ids[i]), abbr(ids[j]), 10, 20)); // later (higher) wins
  const conf = (afc: boolean) => ids.filter((id) => AFC_TEAMS.has(id) === afc).sort((a, b) => rating.get(b)! - rating.get(a)!);
  const [afc, nfc] = [conf(true), conf(false)];
  const play = (a: number, b: number, type: string) => // the higher rating wins
    g(abbr(a), abbr(b), rating.get(a)! > rating.get(b)! ? 30 : 10, rating.get(a)! > rating.get(b)! ? 10 : 30, type);
  const wildCard = (c: number[]) => [play(c[1], c[6], "WC"), play(c[2], c[5], "WC"), play(c[3], c[4], "WC")];
  const wc = [...wildCard(afc), ...wildCard(nfc)];

  it("finds the bye seeds while only the Wild Card games are listed, and puts the 18 others first", () => {
    const o = draftOrderFrom([...reg, ...wc.map((x) => ({ ...x, awayScore: null, homeScore: null }))], S)!;
    expect(o.basis).toBe("playoffs");
    const field = o.standings.filter((s) => s.playoff != null).map((s) => s.teamId);
    expect(field).toHaveLength(14);
    expect(field).toContain(afc[0]);
    expect(field).toContain(nfc[0]);
    expect(o.standings.slice(0, 18).every((s) => s.playoff == null)).toBe(true);
    expect(o.gamesPlayed).toBe(496);
  });

  it("orders playoff teams by the round they went out, the champion last", () => {
    const after = draftOrderFrom([...reg, ...wc], S)!;
    expect(after.standings.slice(18, 24).every((s) => s.playoff === "WC")).toBe(true);
    expect(after.standings.slice(24).every((s) => s.playoff === "alive")).toBe(true);

    const div = [play(afc[0], afc[3], "DIV"), play(afc[1], afc[2], "DIV"), play(nfc[0], nfc[3], "DIV"), play(nfc[1], nfc[2], "DIV")];
    const con = [play(afc[0], afc[1], "CON"), play(nfc[0], nfc[1], "CON")];
    const sb = [play(afc[0], nfc[0], "SB")];
    const o = draftOrderFrom([...reg, ...wc, ...div, ...con, ...sb], S)!;
    expect(o.basis).toBe("final");
    expect(o.standings.slice(18).map((s) => s.playoff)).toEqual([...Array(6).fill("WC"), ...Array(4).fill("DIV"), "CON", "CON", "SB", "champion"]);
    const champ = rating.get(afc[0])! > rating.get(nfc[0])! ? afc[0] : nfc[0];
    expect(o.order[31]).toBe(champ);
    // Within the Wild Card losers: worst record first.
    const wcLosers = o.standings.slice(18, 24).map((s) => s.winPct);
    expect(wcLosers).toEqual([...wcLosers].sort((a, b) => a - b));
  });
});

describe("labels", () => {
  it("numbers and names picks and records", () => {
    expect(overallPick(1, 7)).toBe(7);
    expect(overallPick(5, 16)).toBe(144);
    expect(pickLabel(1, 7)).toBe("1.07");
    expect(pickLabel(2, 39)).toBe("2.39");
    expect(pickLabel(5, 144)).toBe("5.144");
    expect(pickLabel(3, null)).toBe("R3");
    expect(recordLabel({ wins: 8, losses: 6, ties: 0 })).toBe("8-6");
    expect(recordLabel({ wins: 8, losses: 5, ties: 1 })).toBe("8-5-1");
  });
});
