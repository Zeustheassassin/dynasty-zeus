// Site revamp R9 side fix (2026-12-03): one team's quarterbacks share its season, and an NFL backup is marked.
import { describe, it, expect } from "vitest";
import { nextRowsFromDb, shareTeamQbGames, twoSeasonPpg, QB_STARTER_PPG, TEAM_QB_GAMES, type NextSeasonRow } from "@/lib/projections/outlook";

// 25 pass yards a point, 4 a touchdown: a per-game line worth `ppg` points.
const line = (ppg: number) => ({ pass_yd: ppg * 25 });
const row = (name: string, team: string | null, games: number, ppg: number, prev: { ppg: number; games: number } | null, extra: Partial<NextSeasonRow> = {}): NextSeasonRow => ({
  gsis: name, sleeperId: name, name, pos: "QB", team, age: 30, games, st: line(ppg), base: line(ppg), baseGames: 11, why: [], prev, ...extra,
});

describe("shareTeamQbGames", () => {
  it("leaves a backup what is left of the team's games, behind the better two-season quarterback", () => {
    const out = shareTeamQbGames([row("Starter", "SEA", 14, 15, { ppg: 16, games: 17 }), row("Fill-in", "SEA", 7.1, 17, { ppg: 0, games: 5 })]);
    const [starter, fill] = out;
    expect(starter.games).toBe(14);
    expect(starter.behind).toBeUndefined();
    expect(fill.behind).toBe("Starter");
    expect(fill.games).toBe(TEAM_QB_GAMES - 14);
    expect(fill.backup).toBe(true);
    expect(fill.why.at(-1)).toMatch(/Behind Starter at SEA/);
  });

  it("puts an injured starter ahead of the veteran who replaced him, by two seasons", () => {
    const out = shareTeamQbGames([row("Vet", "BAL", 11.2, 14, { ppg: 16.8, games: 14 }), row("Star", "BAL", 8.8, 19, { ppg: 17, games: 13 })]);
    expect(out[1].behind).toBeUndefined();
    expect(out[0].behind).toBe("Star");
  });

  it("marks a career backup on a team of his own, and leaves teams of one, free agents and rookies alone", () => {
    const out = shareTeamQbGames([
      row("Backup", "PIT", 3.8, 9, { ppg: 3.4, games: 5 }),
      row("Free", null, 6, 12, { ppg: 14, games: 12 }),
      row("Rookie", "PIT", 10, 30, null, { rookie: {} as never }),
    ]);
    expect(out[0].games).toBe(3.8);
    expect(out[0].backup).toBe(true);
    expect(out[1].backup).toBeUndefined();
    expect(out[2].backup).toBeUndefined();
  });

  it("changes nothing the second time", () => {
    const once = shareTeamQbGames([row("A", "SF", 13, 20, { ppg: 21, games: 16 }), row("B", "SF", 8, 12, { ppg: 10, games: 6 })]);
    expect(shareTeamQbGames(once)).toEqual(once);
  });

  it("reads last season from the reasons on a save made before `prev` was kept", () => {
    const r = row("Old", "NE", 10, 15, null, { why: ["Last season: 12.0 a game over 10 games"] });
    expect(twoSeasonPpg(r)).toBeCloseTo((15 * 11 + 12 * 10) / 21, 5);
    expect(QB_STARTER_PPG).toBeGreaterThan(9);
  });

  it("is what the app reads a save through", () => {
    const db = (name: string, games: number, ppg: number, prev: { ppg: number; games: number }) => ({
      gsis_id: name, sleeper_id: name, name, position: "QB", team: "SEA",
      data: { games, st: line(ppg), base: line(ppg), baseGames: 11, why: [], prev },
    });
    const out = nextRowsFromDb([db("S", 14, 15, { ppg: 16, games: 17 }), db("L", 7, 17, { ppg: 0, games: 5 })] as never);
    expect(out.find((r) => r.name === "L")?.behind).toBe("S");
  });
});
