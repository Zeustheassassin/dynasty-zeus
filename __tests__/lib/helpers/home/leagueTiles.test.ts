import { describe, it, expect } from "vitest";
import { ordinal, orderTiles, standingsRank, tileFigures, type TileData } from "@/lib/helpers/home/leagueTiles";
import type { TeamDirection } from "@/lib/helpers/direction/teamDirection";
import type { SleeperRoster } from "@/lib/types";

const dir = (over: Partial<TeamDirection> = {}): TeamDirection => ({
  rosterId: 1, n: 12, label: "Contender", chasing: false, lane: "push", tank: false, targetYear: 2026, targetOpen: false,
  weights: [60, 30, 10],
  years: [
    { season: 2026, strength: 0, fromPlayers: 0, fromPicks: 0, rank: 2, title: 14, titleSource: "sim", favoriteTitle: 20, status: "real" },
    { season: 2027, strength: 0, fromPlayers: 0, fromPicks: 0, rank: 2, title: 12, titleSource: "projected", favoriteTitle: 20, status: "real" },
    { season: 2028, strength: 0, fromPlayers: 0, fromPicks: 0, rank: 2, title: 10, titleSource: "projected", favoriteTitle: 20, status: "real" },
  ],
  playoffOdds: 86, inMix: true, slim: false, oldShare: 0, oldCore: false, marketRank: 3, likely: "buyer", tanking: false,
  tells: [], headline: "", actions: [], why: [],
  ...over,
});

const tile = (over: Partial<TileData> = {}): TileData => ({
  leagueId: "L1", name: "Gridiron Guild", avatar: null, direction: dir(), playoffOdds: 86, titleOdds: 14, oneOhOne: 0,
  record: { wins: 8, losses: 4, ties: 0 }, rank: 3, teams: 12, ...over,
});

describe("tileFigures (site revamp R13)", () => {
  it("in season: playoff odds big, title odds beside them, record with the place", () => {
    expect(tileFigures(tile(), "season")).toEqual({
      big: "86%", bigLabel: "Playoffs", side: "14%", sideLabel: "Title", chip: "Contender · Push", record: "8–4 · 3rd",
    });
  });
  it("a team that is out shows its chance at the 1.01", () => {
    const f = tileFigures(tile({ playoffOdds: 0, oneOhOne: 31, record: { wins: 3, losses: 9, ties: 0 }, rank: 11 }), "season");
    expect(f.big).toBe("Out");
    expect(f.side).toBe("31%");
    expect(f.sideLabel).toBe("Chance at the 1.01");
    expect(f.record).toBe("3–9 · 11th");
  });
  it("a tanking team under the line reads as out too, even with some odds", () => {
    expect(tileFigures(tile({ playoffOdds: 30, direction: dir({ tank: true }) }), "season").sideLabel).toBe("Chance at the 1.01");
    expect(tileFigures(tile({ playoffOdds: 17 }), "season").sideLabel).toBe("Chance at the 1.01");
  });
  it("before the league's first sim", () => {
    expect(tileFigures(tile({ playoffOdds: null }), "season").bigLabel).toBe("Playoffs · no sim yet");
  });
  it("out of season: the title odds for the season in play and the market value rank", () => {
    const f = tileFigures(tile({ record: { wins: 0, losses: 0, ties: 0 } }), "offseason");
    expect(f.big).toBe("14%");
    expect(f.bigLabel).toBe("2026 title");
    expect(f.side).toBe("3 of 12");
    expect(f.record).toBe("0–0");
  });
});

describe("orderTiles", () => {
  it("in season: best playoff odds first, never-simulated last", () => {
    const tiles = [tile({ leagueId: "a", playoffOdds: 40 }), tile({ leagueId: "b", playoffOdds: null }), tile({ leagueId: "c", playoffOdds: 90 })];
    expect(orderTiles(tiles, "season").map((t) => t.leagueId)).toEqual(["c", "a", "b"]);
  });
  it("out of season: Direction's order, then market value", () => {
    const tiles = [
      tile({ leagueId: "a", direction: dir({ label: "Rebuilding", marketRank: 1 }) }),
      tile({ leagueId: "b", direction: dir({ label: "Dynasty", marketRank: 2 }) }),
      tile({ leagueId: "c", direction: dir({ label: "Dynasty", marketRank: 1 }) }),
      tile({ leagueId: "d", direction: null }),
    ];
    expect(orderTiles(tiles, "offseason").map((t) => t.leagueId)).toEqual(["c", "b", "a", "d"]);
  });
});

describe("standingsRank and ordinal", () => {
  const r = (id: number, wins: number, losses: number, fpts: number) =>
    ({ roster_id: id, settings: { wins, losses, ties: 0, fpts, fpts_decimal: 0 } }) as unknown as SleeperRoster;
  it("wins, then points for", () => {
    const rosters = [r(1, 8, 4, 1400), r(2, 9, 3, 1300), r(3, 8, 4, 1500)];
    expect(standingsRank(rosters, 1)).toBe(3);
    expect(standingsRank(rosters, 3)).toBe(2);
    expect(standingsRank(rosters, 9)).toBeNull();
  });
  it("1st, 2nd, 3rd, 11th, 22nd", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 22].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "22nd"]);
  });
});
