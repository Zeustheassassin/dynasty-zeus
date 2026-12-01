// Tests for the next-season model (prediction model stage 14): a season from game rows, the features, and the
// shipped fit's behavior (age, a season in progress, the stats that follow their parent).

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { PlayerGameRow } from "@/lib/nflverse/ingest";
import { computeLeagueFpts, DEFAULT_SCORING } from "@/lib/helpers/scoring";
import {
  AGE_MID, ageEffect, fullSeasonGames, NEXT_FEATURES, NEXT_MIN_GAMES, nextSeasonFeatures, nextSeasonRow, projectNextSeason, projectNextSeasonRows,
  seasonLine, SEASON_GAMES, type NextSeasonInput, type NextSeasonModel, type SeasonLine,
} from "@/lib/projections/nextSeason";
import { modelPosition } from "@/lib/projections/playerLayer";

const MODEL = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../lib/projections/models/nextSeason.json"), "utf8")) as NextSeasonModel;

const WR = { rec_tgt: 9, rec: 6, rec_yd: 80, rec_td: 0.5, rec_fd: 4, fum_lost: 0.05 };
const line = (stats: Record<string, number>, games = 16): SeasonLine => ({ games, perGame: stats, late: stats });
const input = (over: Partial<NextSeasonInput> = {}): NextSeasonInput => ({
  pos: "WR", age: AGE_MID.WR, secondYear: false, cur: line(WR), prev: line(WR), moved: false, vacTgt: 0, vacCarry: 0, ...over,
});
const pts = (st: Record<string, number>) => computeLeagueFpts(st, DEFAULT_SCORING, "WR");

describe("seasonLine", () => {
  const row = (week: number, stats: Record<string, number>, snaps = 50) => ({ week, stats, offense_snaps: snaps });
  it("averages the games he played, and his last six apart", () => {
    const rows = [...Array.from({ length: 8 }, (_, i) => row(i + 1, { rec_tgt: 4 })), ...Array.from({ length: 6 }, (_, i) => row(i + 9, { rec_tgt: 10 }))];
    const s = seasonLine([row(15, {}, 0), ...rows.reverse()])!;
    expect(s.games).toBe(14);
    expect(s.perGame.rec_tgt).toBeCloseTo((8 * 4 + 6 * 10) / 14, 6);
    expect(s.late.rec_tgt).toBe(10);
    expect(seasonLine([row(1, {}, 0)])).toBeNull();
  });

  it("reads a season in progress at its 17-game pace", () => {
    expect(fullSeasonGames({ ...line(WR, 11), of: 11 })).toBe(SEASON_GAMES);
    expect(fullSeasonGames({ ...line(WR, 8), of: 12 })).toBeCloseTo((17 * 8) / 12, 6);
    expect(fullSeasonGames(line(WR, 11))).toBe(11);
  });
});

describe("nextSeasonFeatures", () => {
  it("pulls a short season toward the position's average and flags a missing earlier season", () => {
    const names = [...NEXT_FEATURES];
    const at = (x: NextSeasonInput, name: (typeof NEXT_FEATURES)[number]) => nextSeasonFeatures(x, "rec_tgt", 5)[names.indexOf(name)];
    expect(at(input({ cur: line(WR, 3) }), "cur")).toBeCloseTo((3 * 9 + 3 * 5) / 6, 6);
    expect(at(input(), "no_prev")).toBe(0);
    const rookie = input({ prev: null, secondYear: true });
    expect(at(rookie, "no_prev")).toBe(1);
    expect(at(rookie, "prev")).toBeCloseTo(at(rookie, "cur"), 6);
    expect(at(rookie, "second_year_cur")).toBeCloseTo(at(rookie, "cur"), 6);
    // Vacated targets count in targets a game; a rushing stat reads the carries.
    expect(at(input({ vacTgt: 0.1 }), "vacated")).toBeCloseTo(3.3, 6);
    expect(nextSeasonFeatures(input({ vacTgt: 0.1, vacCarry: 0.2 }), "rush_att", 1)[names.indexOf("vacated")]).toBeCloseTo(5, 6);
  });
});

describe("projectNextSeason (the shipped fit)", () => {
  it("projects a line near this season's for a player at the middle age, and lower with age", () => {
    const mid = projectNextSeason(MODEL, input());
    expect(pts(mid.st)).toBeGreaterThan(0.6 * pts(WR));
    expect(pts(mid.st)).toBeLessThan(1.15 * pts(WR));
    const young = projectNextSeason(MODEL, input({ age: 22 })), old = projectNextSeason(MODEL, input({ age: 32 }));
    expect(pts(young.st)).toBeGreaterThan(pts(mid.st));
    expect(pts(old.st)).toBeLessThan(pts(mid.st));
    expect(ageEffect(MODEL, "WR", 22)!).toBeGreaterThan(1);
    expect(ageEffect(MODEL, "WR", 32)!).toBeLessThan(1);
    expect(ageEffect(MODEL, "WR", AGE_MID.WR)).toBe(1);
    expect(ageEffect(MODEL, "WR", null)).toBeNull();
  });

  it("keeps the line possible and carries the other stats at this season's ratio", () => {
    const l = projectNextSeason(MODEL, input());
    expect(l.st.rec).toBeLessThanOrEqual(l.st.rec_tgt);
    expect(l.st.rec_fd / l.st.rec).toBeCloseTo(WR.rec_fd / WR.rec, 6);
    expect(l.st.fum_lost).toBeGreaterThan(0);
    expect(l.games).toBeGreaterThan(8);
    expect(l.games).toBeLessThanOrEqual(SEASON_GAMES);
  });

  it("expects more games from a full season than from an injured one, and reads 11 of 11 as a full one", () => {
    const full = projectNextSeason(MODEL, input()).games;
    const hurt = projectNextSeason(MODEL, input({ cur: line(WR, 7) })).games;
    const inProgress = projectNextSeason(MODEL, input({ cur: { ...line(WR, 11), of: 11 } })).games;
    expect(hurt).toBeLessThan(full);
    expect(inProgress).toBeGreaterThan(projectNextSeason(MODEL, input({ cur: line(WR, 11) })).games);
  });

  it("writes the reasons", () => {
    const row = nextSeasonRow(MODEL, input({ age: 31.4, moved: true, cur: { ...line(WR, 11), of: 12 } }), { gsis: "g", sleeperId: "s", name: "A Receiver", team: "KC" });
    expect(row.why[0]).toMatch(/^This season: \d+\.\d points a game over 11 games/);
    expect(row.why.some((w) => /^Age 31 next September: ×0\.\d\d next to a 26-year-old WR/.test(w))).toBe(true);
    expect(row.why).toContain("Changed teams");
    expect(row.why[row.why.length - 1]).toMatch(/11 of his team's 12 games so far/);
    expect(row.baseGames).toBe(11);
    expect(row.age).toBe(31.4);
  });
});

describe("projectNextSeasonRows", () => {
  const game = (gsis: string, season: number, week: number, team: string, stats: Record<string, number>, position = "WR"): PlayerGameRow => ({
    season, week, gsis_id: gsis, game_id: `${season}_${week}_${team}`, team, opponent: "LV", position, name: gsis, sleeper_id: `s-${gsis}`,
    offense_snaps: 50, offense_pct: 0.8, st_snaps: 0, stats, usage: {},
  });
  const rows = [
    ...Array.from({ length: 10 }, (_, i) => game("vet", 2026, i + 1, "KC", WR)),
    ...Array.from({ length: 16 }, (_, i) => game("vet", 2025, i + 1, "DEN", WR)),
    ...Array.from({ length: NEXT_MIN_GAMES - 1 }, (_, i) => game("few", 2026, i + 1, "KC", WR)),
    ...Array.from({ length: 10 }, (_, i) => game("kicker", 2026, i + 1, "KC", {}, "K")),
  ];
  const out = projectNextSeasonRows(MODEL, {
    season: 2026, rows, modelPosition, yearsToSeptember: 0.75,
    who: (gsis) => ({ sleeperId: `s-${gsis}`, name: gsis, team: gsis === "vet" ? "KC" : "LV", age: 27, exp: 4 }),
  });

  it("projects veterans with enough games this season, at their age next September", () => {
    expect(out.map((r) => r.gsis)).toEqual(["vet"]);
    expect(out[0].age).toBe(27.8);
    expect(out[0].baseGames).toBe(10);
    // Ten of his team's ten games so far: a full-season pace.
    expect(out[0].games).toBeGreaterThan(12);
    expect(out[0].why.some((w) => w.startsWith("Last season:"))).toBe(true);
    expect(out[0].why).not.toContain("Changed teams");
  });
});
