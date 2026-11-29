import { describe, it, expect } from "vitest";
import { lastGamesProjector, type PlayedGame } from "@/lib/projections/baselines";
import { depthArg, rollingFolds } from "../../../scripts/model/history";

const g = (season: number, week: number, rec: number, playerId = "1"): PlayedGame => ({ season, week, playerId, stats: { rec, rec_yd: rec * 10 } });

describe("lastGamesProjector", () => {
  const project = lastGamesProjector([g(2025, 16, 2), g(2025, 17, 4), g(2025, 18, 6), g(2026, 1, 8), g(2026, 3, 10), g(2024, 17, 30)]);

  it("averages the last 4 games played before the week, key by key", () => {
    // Before week 4: weeks 3, 1, 2025-18, 2025-17 → rec (10 + 8 + 6 + 4) / 4 = 7.
    expect(project("1", 2026, 4)).toEqual({ stats: { rec: 7, rec_yd: 70 }, games: 4 });
  });

  it("never reads the week itself or later, and reaches into last season early on", () => {
    // Week 3 itself is out: weeks 1, 18, 17, 16 → (8 + 6 + 4 + 2) / 4 = 5.
    expect(project("1", 2026, 3)?.stats.rec).toBe(5);
    // Week 1: 2025's last three, not 2024's (two seasons back).
    expect(project("1", 2026, 1)).toEqual({ stats: { rec: 4, rec_yd: 40 }, games: 3 });
  });
});

describe("lastGamesProjector reach", () => {
  it("keeps last season but not the one before", () => {
    const project = lastGamesProjector([g(2024, 17, 30), g(2025, 2, 6)]);
    expect(project("1", 2025, 1)).toEqual({ stats: { rec: 30, rec_yd: 300 }, games: 1 });
    expect(project("1", 2026, 1)).toEqual({ stats: { rec: 6, rec_yd: 60 }, games: 1 });
    expect(project("1", 2027, 1)).toBeNull();
    expect(project("2", 2026, 1)).toBeNull();
  });
});

describe("rollingFolds", () => {
  it("trains each test season on the seasons before it only", () => {
    expect(rollingFolds(2022, 2024)).toEqual([
      { test: 2022, train: [2018, 2019, 2020, 2021] },
      { test: 2023, train: [2018, 2019, 2020, 2021, 2022] },
      { test: 2024, train: [2018, 2019, 2020, 2021, 2022, 2023] },
    ]);
  });
});

describe("depthArg", () => {
  it("reads --depth=RB:96,WR:120 as a cap on those positions; no flag = everyone who played", () => {
    expect(depthArg(["2022", "--depth=rb:96,WR:120"])).toEqual({ RB: 96, WR: 120 });
    expect(depthArg(["2022"])).toBeNull();
    expect(() => depthArg(["--depth=K:10"])).toThrow(/bad --depth/);
  });
});
