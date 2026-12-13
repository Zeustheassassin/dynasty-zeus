// Tests for the rookie model (prediction model stage 16): the shipped capital curves, the room a rookie walks into,
// and what each input does to his line.

import { describe, it, expect } from "vitest";
import { computeLeagueFpts, DEFAULT_SCORING } from "@/lib/helpers/scoring";
import type { PlayerGameRow } from "@/lib/nflverse/ingest";
import { seasonShares } from "@/lib/projections/offseason";
import { MODEL_POSITIONS, modelPosition, type ModelPosition } from "@/lib/projections/playerLayer";
import {
  CURVE_FLOOR, CURVE_KNOTS, projectRookie, rookieFeature, rookieTeamContext, roomVacancy, UDFA_PICK, WEIGHT_FROM_PICK,
  type RookieInput, type RookieModel, type RookieRoom,
} from "@/lib/projections/rookieModel";
import rookiesJson from "@/lib/projections/models/rookies.json";

const MODEL = rookiesJson as unknown as RookieModel;
const input = (pos: ModelPosition, pick: number | null, over: Partial<RookieInput> = {}): RookieInput => ({ pos, pick, age: null, ahead: 0, room: null, ...over });
const total = (x: RookieInput) => { const l = projectRookie(MODEL, x); return computeLeagueFpts(l.st, DEFAULT_SCORING, x.pos) * l.games; };

describe("the shipped rookie model", () => {
  it("is fitted on the 2015 classes on, every position", () => {
    expect(MODEL.trainedOn[0]).toBe(2015);
    for (const P of MODEL_POSITIONS) {
      expect(Object.keys(MODEL.pos[P].stats).length).toBeGreaterThan(3);
      expect(MODEL.pos[P].later).toHaveLength(2);
      expect(MODEL.pos[P].range.early[0]).toBeLessThan(MODEL.pos[P].range.early[2]);
    }
  });

  it("projects less for a later pick, and least for an undrafted rookie", () => {
    for (const P of MODEL_POSITIONS) {
      let prev = Infinity;
      for (const pick of [1, 4, 8, 12, 20, 32, 48, 64, 90, 105, 140, 180, 220, 257]) {
        const t = total(input(P, pick));
        // A straight segment in ln pick can rise a hair where a slope changes; never by more than a few points.
        expect(t).toBeLessThanOrEqual(prev + 3);
        prev = t;
      }
      expect(total(input(P, null))).toBeLessThan(total(input(P, 257)));
      expect(total(input(P, 10))).toBeGreaterThan(2 * total(input(P, 150)));
    }
  });

  it("reads a pick earlier than any in the fitted classes as the earliest one", () => {
    for (const P of ["RB", "WR", "TE"] as const) {
      expect(CURVE_FLOOR[P]).toBeGreaterThan(1);
      expect(total(input(P, 1))).toBeCloseTo(total(input(P, CURVE_FLOOR[P])), 6);
    }
    expect(total(input("QB", 1))).toBeGreaterThan(total(input("QB", 3)));
  });

  it("gives a line that can happen, with the stats that follow it", () => {
    const wr = projectRookie(MODEL, input("WR", 20));
    expect(wr.st.rec).toBeLessThanOrEqual(wr.st.rec_tgt);
    expect(wr.st.rec_fd).toBeGreaterThan(0);
    expect(wr.games).toBeGreaterThan(10);
    expect(wr.games).toBeLessThanOrEqual(17);
    const qb = projectRookie(MODEL, input("QB", 2));
    expect(qb.st.pass_inc).toBeCloseTo(qb.st.pass_att - qb.st.pass_cmp, 6);
    expect(qb.st.pass_sack).toBeGreaterThan(0);
    for (const v of Object.values(qb.st)) expect(Number.isFinite(v) && v >= 0).toBe(true);
  });

  it("gives a hit chance that falls with the pick, a range around the line and years 2–3", () => {
    for (const P of MODEL_POSITIONS) {
      const early = projectRookie(MODEL, input(P, 10)), late = projectRookie(MODEL, input(P, 200));
      expect(early.hit).toBeGreaterThan(late.hit);
      expect(early.hit).toBeLessThanOrEqual(1);
      expect(late.hit).toBeGreaterThanOrEqual(0);
      expect(early.range).toEqual(MODEL.pos[P].range.early);
      expect(late.range).toEqual(MODEL.pos[P].range.late);
      expect(early.later).toHaveLength(2);
      for (const l of early.later) { expect(l.mult).toBeGreaterThan(0.5); expect(l.games).toBeGreaterThan(5); }
    }
  });

  it("moves a back's line with the carries that opened up and the veteran already there", () => {
    const avg = MODEL.pos.RB.room;
    const open: RookieRoom = { ...avg, vacCarry: 0.5, topPpg: 4 };
    const crowded: RookieRoom = { ...avg, vacCarry: -0.1, topPpg: 20 };
    expect(total(input("RB", 40, { room: open }))).toBeGreaterThan(total(input("RB", 40)));
    expect(total(input("RB", 40, { room: crowded }))).toBeLessThan(total(input("RB", 40)));
    // No team yet = the average room.
    expect(total(input("RB", 40, { room: avg }))).toBeCloseTo(total(input("RB", 40)), 6);
  });

  it("reads a rookie QB's room in his games, not his line when he plays", () => {
    const avg = MODEL.pos.QB.room;
    const open = projectRookie(MODEL, input("QB", 40, { room: { ...avg, vacPass: 0.9, topPpg: 8 } }));
    const blocked = projectRookie(MODEL, input("QB", 40, { room: { ...avg, vacPass: 0, topPpg: 21 } }));
    expect(open.games).toBeGreaterThan(blocked.games);
    expect(open.st.pass_att).toBeCloseTo(blocked.st.pass_att, 6);
  });

  it("reads a tight end's weight only past the first round", () => {
    const light = { wt: 236 }, heavy = { wt: 262 };
    expect(total(input("TE", 80, light))).toBeGreaterThan(total(input("TE", 80, heavy)));
    expect(total(input("TE", 80, { wt: null }))).toBeCloseTo(total(input("TE", 80, { wt: MODEL.pos.TE.wt })), 6);
    expect(total(input("TE", WEIGHT_FROM_PICK, light))).toBeCloseTo(total(input("TE", WEIGHT_FROM_PICK, heavy)), 6);
    // Nobody else's weight is read.
    expect(total(input("WR", 80, light))).toBeCloseTo(total(input("WR", 80, heavy)), 6);
  });
});

describe("rookieFeature", () => {
  const m = { room: MODEL.pos.WR.room, age: 22.5, wt: 250 };
  it("reads the capital curve's pieces from the pick", () => {
    expect(rookieFeature("lnp", input("QB", 1), m)).toBe(0);
    expect(rookieFeature("lnp", input("WR", 1), m)).toBeCloseTo(Math.log(CURVE_FLOOR.WR), 9);
    expect(rookieFeature("lnp", input("WR", null), m)).toBeCloseTo(Math.log(UDFA_PICK), 9);
    expect(rookieFeature("udfa", input("WR", null), m)).toBe(1);
    expect(rookieFeature("udfa", input("WR", 257), m)).toBe(0);
    expect(rookieFeature("day2", input("WR", CURVE_KNOTS.WR[0]), m)).toBe(0);
    expect(rookieFeature("day2", input("WR", 100), m)).toBeCloseTo(Math.log(100 / CURVE_KNOTS.WR[0]), 9);
    expect(rookieFeature("day3", input("QB", 200), m)).toBeCloseTo(Math.log(200 / CURVE_KNOTS.QB[1]), 9);
  });

  it("reads the room, or the average one with no team", () => {
    const room: RookieRoom = { ...m.room, vacTgt: 0.3, vacCarry: 0.4, vacPass: 0.5, topPpg: 9 };
    expect(rookieFeature("vac", input("WR", 20, { room }), m)).toBe(0.3);
    expect(rookieFeature("vac", input("RB", 20, { room }), m)).toBe(0.4);
    expect(rookieFeature("vac", input("QB", 20, { room }), m)).toBe(0.5);
    expect(rookieFeature("top", input("WR", 20, { room }), m)).toBe(9);
    expect(rookieFeature("vac", input("WR", 20), m)).toBe(roomVacancy("WR", m.room));
    expect(rookieFeature("ahead", input("WR", 20, { ahead: 5 }), m)).toBe(2);
    expect(rookieFeature("age", input("WR", 20, { age: 21.5 }), m)).toBeCloseTo(-1, 9);
    expect(rookieFeature("age", input("WR", 20), m)).toBe(0);
  });

  it("reads the test-only rookies arriving and Week-1 chart place, nothing when absent", () => {
    expect(rookieFeature("rivals", input("WR", 20, { rivals: 0.6 }), m)).toBe(0.6);
    expect(rookieFeature("rivals", input("WR", 20), m)).toBe(0);
    expect(rookieFeature("chart_top", input("WR", 20, { chart: 1 }), m)).toBe(1);
    expect(rookieFeature("chart_deep", input("WR", 20, { chart: 3 }), m)).toBe(1);
    expect([rookieFeature("chart_top", input("WR", 20, { chart: 2 }), m), rookieFeature("chart_deep", input("WR", 20), m)]).toEqual([0, 0]);
  });
});

describe("rookieTeamContext", () => {
  const game = (gsis: string, team: string, position: string, week: number, stats: Record<string, number>): PlayerGameRow => ({
    season: 2026, week, gsis_id: gsis, game_id: `g${week}${team}`, team, opponent: "X", position, name: gsis, sleeper_id: null,
    offense_snaps: 40, offense_pct: 0.6, st_snaps: 0, stats, usage: {},
  } as PlayerGameRow);
  const rows: PlayerGameRow[] = [];
  for (const week of [1, 2]) {
    rows.push(game("qb1", "KC", "QB", week, { pass_att: 30, pass_yd: 250, pass_td: 2 }), game("qb2", "KC", "QB", week, { pass_att: 10, pass_yd: 60 }));
    rows.push(game("rb1", "KC", "RB", week, { rush_att: 15, rush_yd: 70, rec_tgt: 3 }), game("rb2", "KC", "RB", week, { rush_att: 5, rush_yd: 20, rec_tgt: 1 }));
    rows.push(game("wr1", "KC", "WR", week, { rec_tgt: 10, rec: 7, rec_yd: 90 }), game("wr2", "KC", "WR", week, { rec_tgt: 6, rec: 4, rec_yd: 40 }));
    rows.push(game("vet", "DEN", "RB", week, { rush_att: 20, rush_yd: 90 }));
  }
  const shares = seasonShares(rows, 2026, null, modelPosition);
  // The lead back and the starting QB left; a Denver back arrived.
  const teamNext = (p: { gsis: string; team: string }) => (p.gsis === "rb1" || p.gsis === "qb1" ? null : p.gsis === "vet" ? "KC" : p.team);
  const ctx = rookieTeamContext({ rows, season: 2026, shares, teamNext, modelPosition });

  it("reads the work that left a room net of the veterans who came", () => {
    const rb = ctx.room("KC", "RB");
    // rb1 held 75% of the carries; the arrival held all of Denver's.
    expect(rb.vacCarry).toBeCloseTo(0.75 - 1, 6);
    expect(ctx.room("KC", "QB").vacPass).toBeCloseTo(0.75, 6);
    expect(ctx.room("KC", "WR").vacTgt).toBeGreaterThanOrEqual(0);
  });

  it("names the best veteran still in the room and the team's volume", () => {
    const rb = ctx.room("KC", "RB");
    // The arrival (9 points a game on all of Denver's carries) is the best back in Kansas City now.
    expect(rb.topPpg).toBeCloseTo(9, 6);
    expect(rb.topShare).toBeCloseTo(1, 6);
    const wr = ctx.room("KC", "WR");
    expect(wr.topPpg).toBeCloseTo(16, 6);
    expect(wr.held).toBeCloseTo(16 / 20, 6);
    expect(wr.passPg).toBeCloseTo(40, 6);
    expect(wr.rushPg).toBeCloseTo(20, 6);
    // A room nobody is left in.
    const empty = ctx.room("KC", "TE");
    expect(empty.topPpg).toBe(0);
    expect(empty.held).toBe(0);
  });
});
