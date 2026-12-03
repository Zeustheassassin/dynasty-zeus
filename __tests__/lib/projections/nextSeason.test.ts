// Tests for the next-season model (prediction model stage 14): a season from game rows, the features, and the
// shipped fit's behavior (age, a season in progress, the stats that follow their parent).

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { PlayerGameRow } from "@/lib/nflverse/ingest";
import { computeLeagueFpts, DEFAULT_SCORING } from "@/lib/helpers/scoring";
import {
  AGE_MID, ageEffect, draftCapital, GAMES_FEATURES, gamesFeatures, isReserveStatus, lateness, fullSeasonGames, NEXT_FEATURES, NEXT_MIN_GAMES, nextSeasonFeatures, nextSeasonRow, projectNextSeason, projectNextSeasonRows,
  seasonLine, SEASON_GAMES, type NextSeasonInput, type NextSeasonModel, type SeasonLine,
} from "@/lib/projections/nextSeason";
import type { RosterFacts } from "@/lib/projections/offseason";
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

describe("projectNextSeasonRows on next season's rosters (stage 15)", () => {
  const game = (gsis: string, week: number, team: string, stats: Record<string, number>): PlayerGameRow => ({
    season: 2026, week, gsis_id: gsis, game_id: `2026_${week}_${team}`, team, opponent: "LV", position: "WR", name: gsis, sleeper_id: `s-${gsis}`,
    offense_snaps: 50, offense_pct: 0.8, st_snaps: 0, stats, usage: {},
  });
  const weeks = Array.from({ length: 12 }, (_, i) => i + 1);
  const rows = [
    ...weeks.map((w) => game("star", w, "KC", WR)),
    ...weeks.map((w) => game("leaver", w, "KC", WR)),
    ...weeks.map((w) => game("camp", w, "KC", WR)),
    ...weeks.map((w) => game("signed", w, "DEN", WR)),
  ];
  const facts: Record<string, RosterFacts> = {
    star: { teamNow: "KC", read: "back", call: null },
    leaver: { teamNow: "KC", read: "leaves", call: null },
    camp: { teamNow: null, read: null, call: null },
    signed: { teamNow: "KC", read: null, call: null },
  };
  const run = (clock: { assumeGone: boolean; preseason: boolean }) => projectNextSeasonRows(MODEL, {
    season: 2026, rows, modelPosition, yearsToSeptember: 0.5,
    who: (gsis) => ({ sleeperId: `s-${gsis}`, name: gsis, team: facts[gsis]?.teamNow ?? null, age: 26, exp: 4 }),
    roster: { pff: null, facts: (gsis) => facts[gsis], clock },
  });
  const by = (out: ReturnType<typeof run>) => new Map(out.map((r) => [r.gsis, r]));

  it("keeps everyone with his team before the Super Bowl, a signing aside", () => {
    const out = by(run({ assumeGone: false, preseason: false }));
    expect(out.get("leaver")).toMatchObject({ team: "KC", status: "same", from: null });
    expect(out.get("signed")).toMatchObject({ team: "KC", status: "moved", from: "DEN" });
    expect(out.get("signed")!.why).toContain("Changed teams: DEN to KC");
    expect(out.get("camp")).toMatchObject({ team: null, status: "freeAgent", from: "KC" });
  });

  it("reads a leaver as gone after it, and gives his targets to the teammates who stay", () => {
    const before = by(run({ assumeGone: false, preseason: false }));
    const after = by(run({ assumeGone: true, preseason: false }));
    expect(after.get("leaver")).toMatchObject({ team: null, status: "expiring", from: "KC" });
    expect(after.get("leaver")!.why.some((w) => w.includes("a new team's line"))).toBe(true);
    // A deal that ends but reads as back stays put.
    expect(after.get("star")).toMatchObject({ team: "KC", status: "same" });
    // One more receiver gone from Kansas City: more targets for the one who stays.
    expect(after.get("star")!.st.rec_tgt).toBeGreaterThan(before.get("star")!.st.rec_tgt);
    // The reason line follows: the receiver who signed still adds more than the two who left opened, but less so.
    const added = (r: { why: string[] }) => Number(/Targets added on his team at his spots: (\d+)%/.exec(r.why.join(" · "))?.[1]);
    expect(added(after.get("star")!)).toBeLessThan(added(before.get("star")!));
  });

  it("drops a player still on no team once the preseason starts", () => {
    const out = by(run({ assumeGone: true, preseason: true }));
    expect(out.has("camp")).toBe(false);
    expect(out.has("star")).toBe(true);
  });
});

// 2026-12-03: the user found the model marking down every player who had been hurt, and every early pick with a short
// rookie year. The line now tells an injury from a lost job and reads a rookie's draft pick.
describe("injuries and draft picks", () => {
  const gamesAt = (x: NextSeasonInput, name: (typeof GAMES_FEATURES)[number]) => gamesFeatures(x)[[...GAMES_FEATURES].indexOf(name)];
  const short = (over: Partial<NextSeasonInput> = {}) => input({ cur: line(WR, 5), ...over });

  it("scores draft capital from 1 (the first pick) down to 0 (undrafted), and lateness the other way past round 2", () => {
    expect(draftCapital(1)).toBe(1);
    expect(draftCapital(3)).toBeCloseTo(0.80, 2);
    expect(draftCapital(32)).toBeCloseTo(0.38, 2);
    expect(draftCapital(270)).toBe(0);
    expect(draftCapital(400)).toBe(0);
    expect(draftCapital(null)).toBe(0);
    expect(lateness(1)).toBe(0);
    expect(lateness(64)).toBeCloseTo(0, 6);
    expect(lateness(150)).toBeGreaterThan(0.5);
    expect(lateness(null)).toBe(1);
  });

  it("counts missed games as an injury only on a reserve list", () => {
    expect(gamesAt(short(), "missed_hurt")).toBe(0);
    expect(gamesAt(short({ reserve: true }), "missed_hurt")).toBe(12);
    // A season in progress: 5 of his team's 10 games is half a season missed, not twelve games.
    expect(gamesAt(short({ reserve: true, cur: { ...line(WR, 5), of: 10 } }), "missed_hurt")).toBeCloseTo(8.5, 6);
    expect(isReserveStatus("IR")).toBe(true);
    expect(isReserveStatus("PUP")).toBe(true);
    expect(isReserveStatus("Out")).toBe(false);
    expect(isReserveStatus(null)).toBe(false);
  });

  it("reads a draft pick only for a player coming off his rookie season", () => {
    expect(gamesAt(short({ pick: 3 }), "sy_capital_missed")).toBe(0);
    expect(gamesAt(short({ pick: 3, secondYear: true, prev: null }), "sy_capital_missed")).toBeCloseTo(draftCapital(3) * 12, 6);
    // A full rookie season: nothing was missed, so the pick adds nothing.
    expect(gamesAt(input({ cur: line(WR, 17), pick: 3, secondYear: true, prev: null }), "sy_capital_missed")).toBe(0);
    const stat = (x: NextSeasonInput) => nextSeasonFeatures(x, "rec_tgt", 5)[[...NEXT_FEATURES].indexOf("sy_late")];
    expect(stat(short({ pick: 3, secondYear: true }))).toBe(0);
    expect(stat(short({ pick: null, secondYear: true }))).toBe(5);
    expect(stat(short({ pick: null }))).toBe(0);
  });

  it("expects more games from a starter hurt on injured reserve than from one who simply didn't play (the shipped fit)", () => {
    for (const pos of ["QB", "RB", "WR", "TE"] as const) {
      const stats: Record<string, number> = pos === "QB" ? { pass_att: 34, pass_cmp: 22, pass_yd: 250, pass_td: 1.6, pass_int: 0.6, rush_att: 4, rush_yd: 18, rush_td: 0.15 }
        : pos === "RB" ? { rush_att: 16, rush_yd: 70, rush_td: 0.6, rec_tgt: 4, rec: 3, rec_yd: 25, rec_td: 0.1 } : WR;
      const base = { pos, age: AGE_MID[pos], cur: line(stats, 5), prev: line(stats, 16) };
      const hurt = projectNextSeason(MODEL, input({ ...base, reserve: true }));
      const out = projectNextSeason(MODEL, input(base));
      // Every position gets games back; a quarterback or a back a good deal more than a receiver (the fit's own sizes).
      expect(hurt.games).toBeGreaterThan(out.games + (pos === "QB" || pos === "RB" ? 1 : 0.2));
      // The injury changes how many games he is expected to play, not how he plays in them.
      expect(hurt.st).toEqual(out.st);
    }
  });

  it("expects more games from a top pick after a short rookie year than from a late pick with the same line", () => {
    const rookie = (pick: number | null) => projectNextSeason(MODEL, input({ pos: "RB", age: 22, secondYear: true, prev: null, pick, reserve: true,
      cur: line({ rush_att: 13, rush_yd: 45, rush_td: 0.2, rec_tgt: 2.3, rec: 1.8, rec_yd: 6, rec_td: 0.17 }, 6) }));
    const top = rookie(3), late = rookie(180);
    expect(top.games).toBeGreaterThan(late.games + 2);
    expect(computeLeagueFpts(top.st, DEFAULT_SCORING, "RB")).toBeGreaterThan(computeLeagueFpts(late.st, DEFAULT_SCORING, "RB"));
  });

  it("never reads a hurt player as sturdier than the same player after a full season", () => {
    const stats = { rush_att: 20, rush_yd: 95, rush_td: 0.9, rec_tgt: 5, rec: 4, rec_yd: 35, rec_td: 0.2 };
    for (const games of [4, 6, 8, 12]) {
      const hurt = projectNextSeason(MODEL, input({ pos: "RB", age: 22, secondYear: true, prev: null, pick: 1, reserve: true, cur: line(stats, games) }));
      const full = projectNextSeason(MODEL, input({ pos: "RB", age: 22, secondYear: true, prev: null, pick: 1, cur: line(stats, 17) }));
      expect(hurt.games).toBeLessThanOrEqual(full.games + 1e-9);
    }
  });

  it("carries the pick and the reserve mark from the live inputs onto the saved row, with the reasons", () => {
    // He played the first five of his team's twelve games (a teammate's rows carry the other weeks).
    const rows = [
      ...[1, 2, 3, 4, 5].map((week) => ({
        season: 2026, week, gsis_id: "g1", team: "ARI", position: "RB", offense_snaps: 40, name: "Rookie Back",
        stats: { rush_att: 13, rush_yd: 45, rush_td: 0.2, rec_tgt: 2, rec: 2, rec_yd: 8 },
      })),
      ...Array.from({ length: 12 }, (_, i) => ({
        season: 2026, week: i + 1, gsis_id: "g2", team: "ARI", position: "WR", offense_snaps: 50, name: "Teammate", stats: { rec_tgt: 6, rec: 4, rec_yd: 50 },
      })),
    ] as unknown as Parameters<typeof projectNextSeasonRows>[1]["rows"];
    const run = (who: { exp: number; pick?: number | null; reserve?: boolean }) => projectNextSeasonRows(MODEL, {
      season: 2026, rows, modelPosition, yearsToSeptember: 0.75,
      who: (gsis) => (gsis === "g1" ? { sleeperId: "s1", name: "Rookie Back", team: "ARI", age: 21.5, ...who } : { sleeperId: "s2", name: "Teammate", team: "ARI", age: 26, exp: 4 }),
    }).find((r) => r.gsis === "g1")!;
    const hurtRookie = run({ exp: 0, pick: 3, reserve: true });
    expect(hurtRookie).toMatchObject({ hurt: true, pick: 3 });
    expect(hurtRookie.why.some((w) => w.includes("pick 3 of his draft"))).toBe(true);
    expect(hurtRookie.why.some((w) => w.startsWith("On injured reserve"))).toBe(true);
    // A veteran's pick isn't read, and a healthy player carries no mark.
    const vet = run({ exp: 4, pick: 3 });
    expect(vet.pick).toBeUndefined();
    expect(vet.hurt).toBeUndefined();
    expect(hurtRookie.games).toBeGreaterThan(run({ exp: 0, pick: null }).games);
  });
});
