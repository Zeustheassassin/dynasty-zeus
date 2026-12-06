// Tests for the next-season model (prediction model stage 14): a season from game rows, the features, and the
// shipped fit's behavior (age, a season in progress, the stats that follow their parent).

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { PlayerGameRow } from "@/lib/nflverse/ingest";
import { computeLeagueFpts, DEFAULT_SCORING } from "@/lib/helpers/scoring";
import {
  AGE_MID, ageEffect, draftCapital, GAMES_FEATURES, gamesFeatures, isReserveStatus, lateness, fullSeasonGames, NEXT_FEATURES, NEXT_MIN_GAMES, nextSeasonFeatures, nextSeasonRow, NO_GAMES, projectNextSeason, projectNextSeasonRows,
  rookieOwnShare, rookiePriorLine, seasonLine, SEASON_GAMES, type NextSeasonInput, type NextSeasonModel, type RookiePrior, type SeasonLine,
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
    // Five games at running back: half the line is his own, half his draft slot's, and the reason says so.
    expect(hurtRookie.why.some((w) => w.includes("50% of the line is his own") && w.includes("drafted near pick 3"))).toBe(true);
    // A late pick with the same five games is read from them alone, his pick beside it as before.
    expect(run({ exp: 0, pick: 150 }).why.some((w) => w.includes("pick 150 of his draft"))).toBe(true);
    expect(hurtRookie.why.some((w) => w.startsWith("On injured reserve"))).toBe(true);
    // A veteran's pick isn't read, and a healthy player carries no mark.
    const vet = run({ exp: 4, pick: 3 });
    expect(vet.pick).toBeUndefined();
    expect(vet.hurt).toBeUndefined();
    expect(hurtRookie.games).toBeGreaterThan(run({ exp: 0, pick: null }).games);
  });
});

// The draft slot's line (2026-12-05): an early pick at running back or receiver coming off a short rookie year is read
// partly from what second-year players drafted where he was went on to post.
describe("a rookie year too short to read alone", () => {
  const RB = { rush_att: 13, rush_yd: 45, rush_td: 0.2, rec_tgt: 2.3, rec: 1.8, rec_yd: 6, rec_td: 0.17 };
  const rb = (st: Record<string, number>) => computeLeagueFpts(st, DEFAULT_SCORING, "RB");
  const rookie = (over: Partial<NextSeasonInput> = {}) => input({ pos: "RB", age: 22, secondYear: true, prev: null, pick: 3, cur: line(RB, 6), ...over });
  const without = (model: NextSeasonModel): NextSeasonModel => ({ ...model, pos: Object.fromEntries(Object.entries(model.pos).map(([P, m]) => [P, { ...m, rookie: undefined }])) as NextSeasonModel["pos"] });
  const prior = MODEL.pos.RB.rookie!;

  it("is fitted for running backs and receivers only, for rounds 1-2, full at ten games", () => {
    expect(MODEL.pos.RB.rookie).toBeDefined();
    expect(MODEL.pos.WR.rookie).toBeDefined();
    expect(MODEL.pos.QB.rookie).toBeUndefined();
    expect(MODEL.pos.TE.rookie).toBeUndefined();
    expect(prior).toMatchObject({ full: 10, maxPick: 64, topPick: 8 });
  });

  it("counts his own games for games ÷ full of the line, all of it from a full sample, for a late pick, or with no prior", () => {
    expect(rookieOwnShare(prior, 6, 3)).toBeCloseTo(0.6, 9);
    expect(rookieOwnShare(prior, 4, 40)).toBeCloseTo(0.4, 9);
    expect(rookieOwnShare(prior, 0, 12)).toBe(0);
    expect(rookieOwnShare(prior, 10, 3)).toBe(1);
    expect(rookieOwnShare(prior, 17, 3)).toBe(1);
    expect(rookieOwnShare(prior, 6, 65)).toBe(1);
    expect(rookieOwnShare(prior, 6, null)).toBe(1);
    expect(rookieOwnShare(undefined, 6, 3)).toBe(1);
    expect(rookieOwnShare({ ...prior, full: 0 }, 6, 3)).toBe(1);
  });

  it("the slot's line falls with the pick, and a pick above the eighth reads as the eighth", () => {
    const at = (pick: number, p: RookiePrior = prior) => rb(rookiePriorLine(p, "RB", pick));
    expect(at(8)).toBeGreaterThan(at(32));
    expect(at(32)).toBeGreaterThan(at(64));
    expect(at(1)).toBe(at(8));
    expect(at(3)).toBe(at(8));
    // Without the cap the straight line runs away at the top of the draft.
    expect(at(3, { ...prior, topPick: undefined })).toBeGreaterThan(at(8) + 2);
    // Where the backs taken near there landed (Saquon Barkley, Bijan Robinson, Jahmyr Gibbs: 19 to 21 a game).
    expect(at(8)).toBeGreaterThan(17);
    expect(at(8)).toBeLessThan(23);
  });

  it("lifts an early pick's line after six quiet games, and leaves the same line from a full year alone", () => {
    const blended = projectNextSeason(MODEL, rookie()), plain = projectNextSeason(without(MODEL), rookie());
    expect(rb(blended.st)).toBeGreaterThan(rb(plain.st) + 1.5);
    // 60% his own, 40% his slot's, stat by stat.
    const slot = rookiePriorLine(prior, "RB", 3);
    expect(blended.st.rush_yd).toBeCloseTo(0.6 * plain.st.rush_yd + 0.4 * slot.rush_yd, 6);
    const full = rookie({ cur: line(RB, 16) });
    expect(projectNextSeason(MODEL, full).st).toEqual(projectNextSeason(without(MODEL), full).st);
  });

  it("the fewer the games, the more of the line is his slot's", () => {
    const at = (games: number) => rb(projectNextSeason(MODEL, rookie({ cur: line(RB, games) })).st);
    expect(at(2)).toBeGreaterThan(at(4));
    expect(at(4)).toBeGreaterThan(at(8));
  });

  it("is not read for a late pick, a veteran, a quarterback or a tight end", () => {
    const same = (x: NextSeasonInput) => expect(projectNextSeason(MODEL, x).st).toEqual(projectNextSeason(without(MODEL), x).st);
    same(rookie({ pick: 120 }));
    same(rookie({ pick: null }));
    same(rookie({ secondYear: false }));
    same(input({ pos: "TE", age: 22, secondYear: true, prev: null, pick: 10, cur: line(WR, 5) }));
    same(input({ pos: "QB", age: 23, secondYear: true, prev: null, pick: 1, cur: line({ pass_att: 30, pass_cmp: 19, pass_yd: 210, pass_td: 1.2, pass_int: 0.8, rush_att: 3, rush_yd: 12 }, 4) }));
  });

  it("reads how good he is for his expected games from the same blend: one scoreless game isn't a player nobody keeps", () => {
    const blank = rookie({ pick: 33, reserve: true, cur: line({ rush_att: 1, rush_yd: 0 }, 1) });
    expect(projectNextSeason(MODEL, blank).games).toBeGreaterThan(projectNextSeason(without(MODEL), blank).games + 1);
  });

  it("gives an early pick with under four games, or none, a row from his slot's line; nobody else", () => {
    const game = (gsis: string, week: number, stats: Record<string, number>, position: string) => ({
      season: 2026, week, gsis_id: gsis, team: "ARI", position, offense_snaps: 40, name: gsis, stats,
    });
    const rows = [
      ...[1, 2].map((week) => game("twoGames", week, RB, "RB")),
      ...[1, 2].map((week) => game("lateTwo", week, RB, "RB")),
      ...[1, 2].map((week) => game("vetTwo", week, RB, "RB")),
      ...[1, 2].map((week) => game("qbTwo", week, { pass_att: 30, pass_cmp: 19, pass_yd: 210, pass_td: 1 }, "QB")),
      ...Array.from({ length: 12 }, (_, i) => game("mate", i + 1, { rec_tgt: 6, rec: 4, rec_yd: 50 }, "WR")),
    ] as unknown as Parameters<typeof projectNextSeasonRows>[1]["rows"];
    const picks: Record<string, { exp: number; pick: number | null }> = {
      twoGames: { exp: 0, pick: 20 }, lateTwo: { exp: 0, pick: 150 }, vetTwo: { exp: 3, pick: 20 }, qbTwo: { exp: 0, pick: 5 },
      noGames: { exp: 0, pick: 40 }, noGamesTE: { exp: 0, pick: 12 }, mate: { exp: 4, pick: null },
    };
    const out = projectNextSeasonRows(MODEL, {
      season: 2026, rows, modelPosition, yearsToSeptember: 0.75,
      who: (gsis) => ({ sleeperId: `s-${gsis}`, name: gsis, team: "ARI", age: 22, reserve: gsis === "noGames", ...picks[gsis] }),
      unplayed: [{ gsis: "noGames", position: "WR" }, { gsis: "noGamesTE", position: "TE" }, { gsis: "twoGames", position: "RB" }, { gsis: "nobody", position: null }],
    });
    expect(out.map((r) => r.gsis).sort()).toEqual(["mate", "noGames", "twoGames"]);
    const two = out.find((r) => r.gsis === "twoGames")!, none = out.find((r) => r.gsis === "noGames")!;
    expect(two.baseGames).toBe(2);
    expect(two.why.join(" ")).toMatch(/2 games are a small sample, so 20% of the line is his own/);
    expect(rb(two.st)).toBeGreaterThan(8);
    expect(none.baseGames).toBe(0);
    expect(none.base).toEqual({});
    expect(none.why[0]).toBe("This season: no game played");
    expect(none.why.join(" ")).toMatch(/Coming off a rookie season he missed: the line is what second-year WRs drafted near pick 40 went on to post/);
    // His whole line is his slot's.
    const slot = rookiePriorLine(MODEL.pos.WR.rookie!, "WR", 40);
    expect(none.st.rec_yd).toBeCloseTo(slot.rec_yd, 2);
    expect(none.games).toBeGreaterThan(0);
    expect(none).toMatchObject({ hurt: true, pick: 40 });
    expect(NO_GAMES).toEqual({ games: 0, perGame: {}, late: {} });
  });
});
