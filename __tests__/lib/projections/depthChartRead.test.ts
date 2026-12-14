// Tests for what the next-season model reads from the user's depth chart (D3 of the offseason depth chart plan,
// 2026-12-13): places in rooms he ordered, rookies arriving, a move's destination, and the blend in the model.

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { PlayerGameRow } from "@/lib/nflverse/ingest";
import { emptyChart, pickKey, setMove, setRoom, tiedEntry, type DepthChartDoc } from "@/lib/depthChartBuilder";
import { openMove, readChart, teamCode } from "@/lib/projections/depthChartRead";
import {
  AGE_MID, chartWeight, draftCapital, DRAFT_ADD_PICK, GAMES_FEATURES, NEXT_FEATURES, placeAt, projectNextSeason, projectNextSeasonRows,
  type NextSeasonInput, type NextSeasonModel, type SeasonLine,
} from "@/lib/projections/nextSeason";
import { nextSeasonTeam, type RosterFacts } from "@/lib/projections/offseason";
import { modelPosition } from "@/lib/projections/playerLayer";

const MODEL = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../lib/projections/models/nextSeason.json"), "utf8")) as NextSeasonModel;
// ESPN ids: NYJ 20, DAL 6, KC 12.
const NYJ = 20, DAL = 6;

describe("readChart", () => {
  const doc = (): DepthChartDoc => {
    let d = emptyChart();
    d = setRoom(d, NYJ, "QB", ["q1", "draft:1:a", "q2", "gone", "q3", "q4"]);
    d = setRoom(d, NYJ, "RB", ["draft:2:b", "draft:4:c", "r1"]);
    d = setRoom(d, NYJ, "WR", ["w1", "draft:1:d"]);
    return d;
  };
  const teamOf = (id: string) => (id === "gone" ? "DAL" : "NYJ");

  it("places a player in a room he ordered: draft adds take a place, players who left the room don't", () => {
    const r = readChart({ doc: doc(), teamOf, picks: null });
    expect(r.place("q1", "NYJ", "QB")).toEqual({ place: 1, label: "QB1" });
    // A Round 1 QB above him: QB3, deep (as the Week-1 charts the fit was trained on read a third QB).
    expect(r.place("q2", "NYJ", "QB")).toEqual({ place: 3, label: "QB3" });
    // "gone" is on Dallas now: he takes no place, so q3 is QB4 (deep), not QB5.
    expect(r.place("q3", "NYJ", "QB")).toEqual({ place: 3, label: "QB4" });
    expect(r.place("gone", "NYJ", "QB")).toBeNull();
    expect(r.place("r1", "NYJ", "RB")).toEqual({ place: 3, label: "RB3" }); // third: deep
    // Receivers' order isn't read; nor is a room he never ordered, or another team's.
    expect(r.place("w1", "NYJ", "WR")).toBeNull();
    expect(r.place("q1", "DAL", "QB")).toBeNull();
    expect(r.summary).toMatchObject({ orderedRooms: 2, draftAdds: 4, realPicks: 0 });
  });

  it("reads an add tied to a pick at that pick's number while the team holds it (D8c), else by its round", () => {
    let d = emptyChart();
    const r1 = { round: 1, original: NYJ }, r5 = { round: 5, original: DAL }, r2 = { round: 2, original: NYJ };
    d = setRoom(d, NYJ, "WR", ["w1", tiedEntry(r1), tiedEntry(r5)]);
    d = setRoom(d, NYJ, "RB", [tiedEntry(r2)]);
    const at: Record<string, { holder: number; overall: number | null }> = {
      [pickKey(r1)]: { holder: NYJ, overall: 7 },
      [pickKey(r5)]: { holder: NYJ, overall: null }, // the order isn't known: by its round (Day 3)
      [pickKey(r2)]: { holder: DAL, overall: 40 }, // traded away since he tied it: by its round
    };
    const r = readChart({ doc: d, teamOf, picks: null, pickAt: (p) => at[pickKey(p)] ?? null });
    expect(r.rookiesIn("NYJ", "WR")).toEqual({ capital: draftCapital(7) + draftCapital(DRAFT_ADD_PICK[4]), from: "chart", label: "1.07 (pick 7), Day 3" });
    expect(r.rookiesIn("NYJ", "RB")).toEqual({ capital: draftCapital(DRAFT_ADD_PICK[2]), from: "chart", label: "Round 2" });
    expect(r.summary).toMatchObject({ draftAdds: 3, tiedAdds: 3, tiedRead: 1 });
    // With no pick read at all, every add reads by its round, as before D8c.
    expect(readChart({ doc: d, teamOf, picks: null }).rookiesIn("NYJ", "WR")?.capital).toBe(draftCapital(DRAFT_ADD_PICK[1]) + draftCapital(DRAFT_ADD_PICK[4]));
    // Once the draft is in, the real picks decide, tied or not.
    expect(readChart({ doc: d, teamOf, picks: [{ team: "NYJ", pos: "WR", overall: 20 }], pickAt: (p) => at[pickKey(p)] ?? null }).rookiesIn("NYJ", "WR"))
      .toEqual({ capital: draftCapital(20), from: "draft", label: "pick 20" });
  });

  it("reads rookies arriving from his draft adds before the draft, from the real picks after", () => {
    const before = readChart({ doc: doc(), teamOf, picks: null });
    expect(before.rookiesIn("NYJ", "RB")).toEqual({ capital: draftCapital(DRAFT_ADD_PICK[2]) + draftCapital(DRAFT_ADD_PICK[4]), from: "chart", label: "Round 2, Day 3" });
    // Receivers' draft adds count, though their order doesn't.
    expect(before.rookiesIn("NYJ", "WR")?.label).toBe("Round 1");
    // No draft add at the position: unknown (the model's average), not none.
    expect(before.rookiesIn("NYJ", "TE")).toBeNull();
    expect(before.rookiesIn("DAL", "QB")).toBeNull();

    const after = readChart({ doc: doc(), teamOf, picks: [{ team: "NYJ", pos: "RB", overall: 40 }, { team: "NYJ", pos: "RB", overall: 9 }] });
    expect(after.rookiesIn("NYJ", "RB")).toEqual({ capital: draftCapital(9) + draftCapital(40), from: "draft", label: "picks 9, 40" });
    // Once the draft is in, a team with no pick at the position spent nothing there, whatever the chart's adds said.
    expect(after.rookiesIn("NYJ", "WR")).toEqual({ capital: 0, from: "draft", label: "none" });
  });

  it("reads nothing without a chart", () => {
    const r = readChart({ doc: null, teamOf, picks: null });
    expect(r.place("q1", "NYJ", "QB")).toBeNull();
    expect(r.rookiesIn("NYJ", "QB")).toBeNull();
  });
});

describe("openMove and team codes", () => {
  it("reads a move only while Sleeper has him where it was made", () => {
    const d = setMove(emptyChart(), "p", { from: 12, to: NYJ });
    expect(openMove(d, "p", "KC")).toEqual({ to: "NYJ" });
    expect(openMove(d, "p", "DEN")).toBeNull();
    expect(openMove(d, "x", "KC")).toBeNull();
    expect(openMove(setMove(emptyChart(), "fa", { from: null, to: null }), "fa", null)).toEqual({ to: null });
  });

  it("spells teams as the model's rows do (Sleeper's)", () => {
    expect([teamCode(14), teamCode(28), teamCode(30), teamCode(13), teamCode(null)]).toEqual(["LAR", "WAS", "JAX", "LV", null]);
  });
});

describe("nextSeasonTeam with the chart's destination", () => {
  const clock = { season: 2026, assumeGone: false, preseason: false };
  const f = (over: Partial<RosterFacts>): RosterFacts => ({ teamNow: "KC", read: null, call: null, ...over });

  it("sends a leaving player to the team his chart names", () => {
    expect(nextSeasonTeam("KC", f({ call: "goes", to: "NYJ" }), clock)).toEqual({ team: "NYJ", status: "goes" });
    expect(nextSeasonTeam("KC", f({ call: "goes", to: null }), clock)).toEqual({ team: null, status: "goes" });
    expect(nextSeasonTeam("KC", f({ call: "goes" }), clock)).toEqual({ team: null, status: "goes" });
  });

  it("sends a player Sleeper has moved since his last game on, when his chart moves him from there", () => {
    // Played for KC; Sleeper has him on DEN; his chart (made since) sends him DEN → NYJ.
    expect(nextSeasonTeam("KC", f({ teamNow: "DEN", call: "goes", to: "NYJ" }), clock)).toEqual({ team: "NYJ", status: "goes" });
    // A stays / goes call alone may predate the move: Sleeper's team stands.
    expect(nextSeasonTeam("KC", f({ teamNow: "DEN", call: "goes" }), clock)).toEqual({ team: "DEN", status: "moved" });
  });

  it("signs a free agent there, but not once camps are open", () => {
    expect(nextSeasonTeam("KC", f({ teamNow: null, to: "NYJ" }), clock)).toEqual({ team: "NYJ", status: "goes" });
    expect(nextSeasonTeam("KC", f({ teamNow: null, to: "NYJ" }), { ...clock, preseason: true })).toEqual({ team: null, status: "unsigned" });
    expect(nextSeasonTeam("KC", f({ teamNow: null, to: "NYJ", inactive: true }), clock)).toEqual({ team: null, status: "inactive" });
  });
});

describe("the model with his chart (the shipped fit)", () => {
  const QB = { pass_att: 34, pass_cmp: 22, pass_yd: 240, pass_td: 1.6, pass_int: 0.8, rush_att: 4, rush_yd: 18, rush_td: 0.15 };
  const line = (stats: Record<string, number>, games = 16): SeasonLine => ({ games, perGame: stats, late: stats });
  const qb = (over: Partial<NextSeasonInput> = {}): NextSeasonInput => ({ pos: "QB", age: AGE_MID.QB, secondYear: false, cur: line(QB), prev: line(QB), moved: false, vacTgt: 0, vacCarry: 0, ...over });

  it("ships rookies arriving in every fit and a chart fit at QB and RB", () => {
    expect(NEXT_FEATURES.slice(-2)).toEqual(["rk", "rk_cur"]);
    expect(GAMES_FEATURES.at(-1)).toBe("rk");
    for (const P of ["QB", "RB", "WR", "TE"] as const) expect(MODEL.pos[P].stats.rec_tgt?.features ?? MODEL.pos[P].stats.pass_att.features).toContain("rk");
    expect(MODEL.pos.QB.chart).toBeDefined();
    expect(MODEL.pos.RB.chart).toBeDefined();
    expect(MODEL.pos.WR.chart).toBeUndefined();
    expect(MODEL.chart?.trust).toEqual({ QB: 0.5, RB: 0, WR: 0, TE: 0 });
  });

  it("reads an unknown spring as the position's average", () => {
    expect(projectNextSeason(MODEL, qb())).toEqual(projectNextSeason(MODEL, qb({ rookiesIn: MODEL.rookiesIn!.mean.QB })));
  });

  it("marks a starter down when his team drafts a first-round QB", () => {
    const plain = projectNextSeason(MODEL, qb({ rookiesIn: 0 }));
    const drafted = projectNextSeason(MODEL, qb({ rookiesIn: draftCapital(10) }));
    expect(drafted.st.pass_att * drafted.games).toBeLessThan(plain.st.pass_att * plain.games);
  });

  it("blends the chart fit in at the QB's weight: QB1 up, a backup down; RB order unread", () => {
    const at = (place: 1 | 2 | 3) => projectNextSeason(MODEL, qb({ chart: { place, label: "QB1", team: "NYJ" } }));
    const none = projectNextSeason(MODEL, qb());
    const total = (l: { st: Record<string, number>; games: number }) => l.st.pass_att * l.games;
    expect(total(at(1))).toBeGreaterThan(total(at(2)));
    expect(total(at(2))).toBeLessThan(total(none));
    // Half of the chart fit's line: the same as averaging the two by hand.
    const full = projectNextSeason({ ...MODEL, chart: { ...MODEL.chart!, trust: { ...MODEL.chart!.trust, QB: 1 } } }, qb({ chart: { place: 2, label: "QB2", team: "NYJ" } }));
    expect(at(2).games).toBeCloseTo((none.games + full.games) / 2, 6);
    expect(chartWeight(MODEL, { pos: "RB", chart: { place: 1, label: "RB1", team: "NYJ" } })).toBe(0);
    // A model fitted before D3 reads no chart and no rookies arriving.
    const old: NextSeasonModel = { ...MODEL, chart: undefined, rookiesIn: undefined };
    expect(chartWeight(old, { pos: "QB", chart: { place: 1, label: "QB1", team: "NYJ" } })).toBe(0);
  });

  it("reads the chart fit by feature name, whatever order its file lists them in", () => {
    const x = qb({ chart: { place: 1, label: "QB1", team: "NYJ" } });
    const shuffle = <T,>(a: readonly T[]) => [...a.slice(3), ...a.slice(0, 3)];
    const fit = MODEL.pos.QB.chart!;
    const reorder = (m: typeof fit.games) => ({ ...m, features: shuffle(m.features), means: shuffle(m.means), sds: shuffle(m.sds), beta: shuffle(m.beta) });
    const shuffled: NextSeasonModel = { ...MODEL, pos: { ...MODEL.pos, QB: { ...MODEL.pos.QB, chart: { games: reorder(fit.games), stats: Object.fromEntries(Object.entries(fit.stats).map(([k, m]) => [k, reorder(m)])) } } } };
    const a = projectNextSeason(MODEL, x), b = projectNextSeason(shuffled, x);
    expect(b.games).toBeCloseTo(a.games, 9);
    expect(b.st.pass_att).toBeCloseTo(a.st.pass_att, 9);
  });

  it("puts the places a QB room's ladder reads as a Week-1 chart does", () => {
    expect([0, 1, 2, 3].map((i) => placeAt("QB", i))).toEqual([1, 2, 3, 3]); // as chartTiers: a third QB is deep
    expect([0, 2, 3, 4, 5].map((i) => placeAt("WR", i))).toEqual([1, 1, 2, 2, 3]);
  });
});

describe("projectNextSeasonRows with his chart", () => {
  const QB = { pass_att: 34, pass_cmp: 22, pass_yd: 240, pass_td: 1.6, pass_int: 0.8, rush_att: 4, rush_yd: 18, rush_td: 0.15 };
  const game = (gsis: string, week: number, team: string): PlayerGameRow => ({
    season: 2026, week, gsis_id: gsis, game_id: `2026_${week}_${team}`, team, opponent: "LV", position: "QB", name: gsis, sleeper_id: `s-${gsis}`,
    offense_snaps: 60, offense_pct: 1, st_snaps: 0, stats: QB, usage: {},
  });
  const rows = Array.from({ length: 12 }, (_, i) => game("starter", i + 1, "DAL"));

  it("projects him where the chart sends him, at his charted place, with the reasons", () => {
    const facts: RosterFacts = { teamNow: "DAL", read: null, call: "goes", to: "NYJ", byChart: true };
    let doc = setRoom(emptyChart(), NYJ, "QB", ["other", "draft:1:x", "s-starter"]);
    doc = setMove(doc, "s-starter", { from: DAL, to: NYJ });
    const chart = readChart({ doc, teamOf: (id) => (id === "s-starter" || id === "other" ? "NYJ" : null), picks: null });
    const [row] = projectNextSeasonRows(MODEL, {
      season: 2026, rows, modelPosition, yearsToSeptember: 0.5,
      who: () => ({ sleeperId: "s-starter", name: "starter", team: "DAL", age: 28, exp: 5 }),
      roster: { pff: null, facts: () => facts, clock: { assumeGone: false, preseason: false }, chart },
    });
    expect(row).toMatchObject({ team: "NYJ", status: "goes", from: "DAL" });
    expect(row.why).toContain("Your depth chart: he leaves DAL for NYJ");
    expect(row.why).toContain("Your depth chart: QB3 at NYJ (counts 50% as much as a real Week-1 chart would)");
    expect(row.why).toContain("Your depth chart's draft adds at QB on his team: Round 1");
  });

  it("reads a player with no next team known at the average, not his old team's rookies or room", () => {
    // His deal ends, read as leaving, after the Super Bowl: no team. Dallas drafts a QB at 16 and he is QB1 there on the chart.
    const facts: RosterFacts = { teamNow: "DAL", read: "leaves", call: null };
    const chart = readChart({ doc: setRoom(emptyChart(), DAL, "QB", ["s-starter", "draft:1:x"]), teamOf: () => "DAL", picks: null });
    const run = (c?: typeof chart) => projectNextSeasonRows(MODEL, {
      season: 2026, rows, modelPosition, yearsToSeptember: 0.5,
      who: () => ({ sleeperId: "s-starter", name: "starter", team: "DAL", age: 28, exp: 5 }),
      roster: { pff: null, facts: () => facts, clock: { assumeGone: true, preseason: false }, ...(c ? { chart: c } : {}) },
    })[0];
    const withChart = run(chart), without = run();
    expect(withChart).toMatchObject({ team: null, status: "expiring" });
    expect(withChart.why.some((w) => w.startsWith("Your depth chart"))).toBe(false);
    expect(withChart.st).toEqual(without.st);
    expect(withChart.games).toBe(without.games);
  });
});
