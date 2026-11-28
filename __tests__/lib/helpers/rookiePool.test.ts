import { describe, it, expect } from "vitest";
import {
  ROOKIE_ADP_QUERY, rookieMarketPool, rookieMarketValue, sleeperClassRookies, sortRookiePool,
} from "@/lib/helpers/rookiePool";
import type { RookieBoardPlayer } from "@/lib/types";

// The rookie market pool (positional value stage 8, 2026-11-28): Sleeper's ADP
// list holds every player with a dynasty ADP, veterans too (3,118 for 2026,
// Josh Allen first), so the pool keeps the class's rookies only, then adds
// FantasyCalc's rookies of the class Sleeper doesn't list yet.

const adp = (id: number, first: string, last: string, position: string, rookieYear: number | null, value?: number, team = "") => ({
  player_id: String(id),
  player: { first_name: first, last_name: last, position, team, metadata: rookieYear == null ? {} : { rookie_year: String(rookieYear) } },
  stats: value == null ? {} : { adp_dynasty_2qb: value },
});

const fc = (name: string, position: string, value: number, extra: Record<string, unknown> = {}) => ({
  value,
  player: { name, position, maybeYoe: 0, maybeTeam: null, maybeDraftInfo: null, ...extra },
});

describe("ROOKIE_ADP_QUERY", () => {
  it("sends the positions as position[] (Sleeper reads a repeated plain position= as WR only)", () => {
    expect(ROOKIE_ADP_QUERY).toContain("position[]=QB&position[]=RB&position[]=WR&position[]=TE");
    expect(ROOKIE_ADP_QUERY).not.toMatch(/[?&]position=/);
    expect(ROOKIE_ADP_QUERY).toContain("order_by=adp_dynasty_2qb");
  });
});

describe("sleeperClassRookies", () => {
  it("keeps only the class's rookies: no veterans, no other class, no first-year player without a class", () => {
    const list = [
      adp(7564, "Ja'Marr", "Chase", "WR", 2021, 4.4, "CIN"),
      adp(13279, "Carnell", "Tate", "WR", 2026, 46.4, "TEN"),
      adp(12500, "Last", "Year", "RB", 2025, 60),
      adp(13400, "No", "Class", "WR", null, 300),
      adp(13281, "Jordyn", "Tyson", "WR", 2026, 75.9, "NO"),
    ];
    expect(sleeperClassRookies(list, 2026).map((r) => r.name)).toEqual(["Carnell Tate", "Jordyn Tyson"]);
    expect(sleeperClassRookies(list, 2027)).toEqual([]);
  });

  it("drops placeholders and non-skill positions, keeps a rookie with no ADP yet at the end, and dedupes a name", () => {
    const list = [
      adp(1, "Player", "Invalid", "WR", 2027, 10),
      adp(2, "Kick", "Er", "K", 2027, 20),
      adp(3, "Fresh", "Rookie", "RB", 2027),
      adp(4, "Fresh", "Rookie", "RB", 2027, 90),
      adp(5, "Tight", "End", "TE", 2027, 50),
    ];
    const out = sleeperClassRookies(list, 2027);
    expect(out.map((r) => [r.player_id, r.adp])).toEqual([["3", Number.MAX_SAFE_INTEGER], ["5", 50]]);
  });

  it("tolerates junk entries", () => {
    expect(sleeperClassRookies([null, {}, { player: null }, { player_id: 9 }], 2027)).toEqual([]);
  });
});

describe("rookieMarketPool", () => {
  it("is Sleeper's class rookies by FC value (by Sleeper id, else the class's name), then ADP", () => {
    const list = [adp(10, "Alpha", "One", "WR", 2027, 30), adp(11, "Beta", "Two", "RB", 2027, 10), adp(12, "Gamma", "Three", "QB", 2027, 20)];
    const raw = [
      { value: 5000, player: { name: "Alpha One", position: "WR", sleeperId: "10" } },
      fc("Gamma Three", "QB", 7000),
    ];
    const pool = rookieMarketPool(list, raw, 2027);
    expect(pool.map((r) => [r.name, r.fcValue])).toEqual([["Gamma Three", 7000], ["Alpha One", 5000], ["Beta Two", 0]]);
    expect(pool[0]).toMatchObject({ player_id: "12", position: "QB", adp: 20 });
  });

  it("never gives a rookie a same-named veteran's FC value", () => {
    const list = [adp(20, "Josh", "Allen", "QB", 2027, 100)];
    const raw = [{ value: 9500, player: { name: "Josh Allen", position: "QB", sleeperId: "4984", maybeYoe: 8, maybeTeam: "BUF" } }];
    expect(rookieMarketPool(list, raw, 2027)[0].fcValue).toBe(0);
  });

  it("adds FantasyCalc's class rookies Sleeper doesn't list, with no id until FantasyCalc has one", () => {
    const list = [adp(30, "Listed", "Guy", "WR", 2027, 15)];
    const raw = [
      fc("Unlisted Star", "RB", 8000),
      fc("Listed Guy", "WR", 4000),
      fc("Has Id", "TE", 3000, { sleeperId: 31 }),
      fc("Old Vet", "WR", 6000, { maybeYoe: 6, maybeTeam: "KC" }),
      fc("Last Class", "WR", 5000, { maybeDraftInfo: { year: 2026 }, maybeTeam: "NYJ" }),
      fc("Kicker Kid", "K", 2000),
    ];
    const pool = rookieMarketPool(list, raw, 2027);
    expect(pool.map((r) => [r.name, r.player_id, r.fcValue])).toEqual([
      ["Unlisted Star", null, 8000], ["Listed Guy", "30", 4000], ["Has Id", "31", 3000],
    ]);
  });

  it("from January to late April (Sleeper lists none of the class) the pool is FantasyCalc's class alone", () => {
    const pool = rookieMarketPool([], [fc("Early One", "WR", 4000), fc("Early Two", "QB", 6000)], 2027);
    expect(pool.map((r) => r.name)).toEqual(["Early Two", "Early One"]);
  });
});

describe("sortRookiePool", () => {
  it("orders by FC value, then ADP, then name", () => {
    const r = (name: string, fcValue: number, a: number): RookieBoardPlayer => ({ player_id: null, name, position: "WR", team: "", adp: a, fcValue });
    expect(sortRookiePool([r("C", 0, 5), r("B", 100, 9), r("A", 100, 3), r("D", 0, 5)]).map((x) => x.name)).toEqual(["A", "B", "C", "D"]);
  });
});

describe("rookieMarketValue", () => {
  const base = { player_id: "5", fcValue: 1200 };
  it("reads the league's FC value by Sleeper id first", () => {
    expect(rookieMarketValue(base, { "5": 1500 })).toBe(1500);
  });
  it("falls back to his own FC value, never to a name match", () => {
    expect(rookieMarketValue(base, {})).toBe(1200);
    expect(rookieMarketValue({ player_id: null, fcValue: 800 }, { "5": 1500 })).toBe(800);
    expect(rookieMarketValue({ player_id: null, fcValue: 0 }, {})).toBe(0);
  });
});
