// A league's scoring in a player's value, player by player (2026-12-05): the user's two examples (a back in a league
// that pays for carries, a tight end at two premiums), the replacement level moving with the scoring, a player with no
// line, the limits, and the fallback to the flat multipliers.

import { describe, it, expect } from "vitest";
import type { NextSeasonRow } from "@/lib/projections/outlook";
import { computeScoringMultipliers, FC_BASELINE_SCORING } from "@/lib/helpers/scoring";
import {
  everyLeagueValues, leagueValues, scoringPar, shiftValues, NEIGHBORS, SCORING_SHARE, SHIFT_CEILING, SHIFT_FLOOR, VALUE_BASELINE_SCORING,
} from "@/lib/helpers/scoringValue";

type Pos = "QB" | "RB" | "WR" | "TE";
const row = (id: string, pos: Pos, st: Record<string, number>, age = 25): NextSeasonRow => ({
  gsis: id, sleeperId: id, name: id, team: "AAA", pos, age, games: 16, st, base: st, baseGames: 16, why: [],
} as unknown as NextSeasonRow);

/** 30 quarterbacks, 50 backs, 60 receivers and 26 tight ends, each a step under the one before. The first back is a
 *  workhorse (many carries, few catches); the second catches passes (few carries, many catches) for the same points
 *  at the baseline. The first tight end catches twice what the second does for the same baseline points. */
function pool(): NextSeasonRow[] {
  const rows: NextSeasonRow[] = [];
  for (let i = 0; i < 30; i++) rows.push(row(`QB${i}`, "QB", { pass_att: 34 - i * 0.3, pass_cmp: 22 - i * 0.2, pass_yd: 255 - i * 4, pass_td: 1.8 - i * 0.03, pass_int: 0.6, rush_att: 3, rush_yd: 15 }));
  rows.push(row("RBwork", "RB", { rush_att: 19, rush_yd: 85, rush_td: 0.7, rec: 1.5, rec_tgt: 2, rec_yd: 10 }));
  rows.push(row("RBcatch", "RB", { rush_att: 9, rush_yd: 40, rush_td: 0.3, rec: 5.5, rec_tgt: 7, rec_yd: 43, rec_td: 0.2 }));
  for (let i = 2; i < 50; i++) rows.push(row(`RB${i}`, "RB", { rush_att: 15 - i * 0.25, rush_yd: 62 - i * 1.1, rush_td: 0.45 - i * 0.007, rec: 2.6 - i * 0.03, rec_tgt: 3.4, rec_yd: 20 - i * 0.3 }));
  for (let i = 0; i < 60; i++) rows.push(row(`WR${i}`, "WR", { rec: 6 - i * 0.07, rec_tgt: 9, rec_yd: 82 - i * 1.0, rec_td: 0.5 - i * 0.006 }));
  rows.push(row("TEmany", "TE", { rec: 6.5, rec_tgt: 9, rec_yd: 62, rec_td: 0.3 }));
  rows.push(row("TEfew", "TE", { rec: 3.3, rec_tgt: 5, rec_yd: 70, rec_td: 0.6 }));
  for (let i = 2; i < 26; i++) rows.push(row(`TE${i}`, "TE", { rec: 3.6 - i * 0.09, rec_tgt: 5, rec_yd: 38 - i * 1.0, rec_td: 0.25 - i * 0.006 }));
  return rows;
}

const SLOTS = ["QB", "RB", "RB", "WR", "WR", "WR", "TE", "FLEX", "FLEX", "SUPER_FLEX", "BN", "BN"];
const league = (extra: Record<string, number>) => ({ scoring_settings: { ...VALUE_BASELINE_SCORING, ...extra }, roster_positions: SLOTS });
/** A market that prices every modeled player by his rank at his position. */
function market(rows: readonly NextSeasonRow[]): { values: Record<string, number>; players: Record<string, { position: string }> } {
  const values: Record<string, number> = {}, players: Record<string, { position: string }> = {};
  const seen: Record<string, number> = {};
  for (const r of rows) {
    const n = seen[r.pos] = (seen[r.pos] ?? 0) + 1;
    values[r.sleeperId!] = Math.max(300, Math.round(9000 - n * 170));
    players[r.sleeperId!] = { position: r.pos };
  }
  return { values, players };
}
const read = (rows: readonly NextSeasonRow[], extra: Record<string, number>) => {
  const { values, players } = market(rows);
  return { values, players, out: leagueValues({ dynasty: values, redraft: values, players, league: league(extra), rosterCount: 12, next: rows }) };
};

describe("the baseline", () => {
  it("is FantasyCalc's scoring with the lost fumble", () => {
    expect(VALUE_BASELINE_SCORING).toEqual({ ...FC_BASELINE_SCORING, fum_lost: -2 });
  });
  it("a league on the baseline's scoring moves nobody", () => {
    const rows = pool();
    const { values, out } = read(rows, {});
    expect(out.source).toBe("player");
    for (const [id, v] of Object.entries(values)) expect(out.dynasty[id]).toBe(v);
  });
});

describe("points per carry (the user's Jahmyr Gibbs example)", () => {
  const rows = pool();
  const { values, out } = read(rows, { rush_att: 0.25, bonus_rec_rb: 0.25 });
  const ratio = (id: string) => out.dynasty[id] / values[id];

  it("lifts a back, which the flat multipliers never did for carries", () => {
    expect(computeScoringMultipliers({ ...VALUE_BASELINE_SCORING, rush_att: 0.25 }).RB).toBe(1);
    expect(ratio("RBwork")).toBeGreaterThan(1.08);
  });
  it("lifts the workhorse more than the pass catcher", () => {
    expect(ratio("RBwork")).toBeGreaterThan(ratio("RBcatch"));
  });
  it("takes a little off the receivers the backs now beat to a flex spot", () => {
    expect(ratio("WR0")).toBeLessThan(1);
    expect(ratio("WR0")).toBeGreaterThan(0.85);
  });
  it("moves the replacement level with the scoring: a back's edge grows by less than the points he gains", () => {
    const par = scoringPar(rows, league({ rush_att: 0.25, bonus_rec_rb: 0.25 }), 12)!;
    const work = par.get("RBwork")!;
    // 19 carries and 1.5 catches a game at a quarter point each, 16 games: 82 more points next season alone.
    const gained = 16 * (19 * 0.25 + 1.5 * 0.25);
    expect(work.redraft.league - work.redraft.base).toBeGreaterThan(0);
    expect(work.redraft.league - work.redraft.base).toBeLessThan(gained);
  });
});

describe("a tight end premium (the user's Trey McBride example)", () => {
  const rows = pool();
  const half = read(rows, { bonus_rec_te: 0.5 }), full = read(rows, { bonus_rec_te: 1 });

  it("lifts the tight end who catches more by more, where the flat multiplier gave both the same", () => {
    const many = half.out.dynasty.TEmany / half.values.TEmany, few = half.out.dynasty.TEfew / half.values.TEfew;
    expect(many).toBeGreaterThan(few);
    expect(few).toBeGreaterThan(1);
  });
  it("a bigger premium is a bigger lift", () => {
    expect(full.out.dynasty.TEmany).toBeGreaterThan(half.out.dynasty.TEmany);
    expect(half.out.dynasty.TEmany).toBeGreaterThan(half.values.TEmany);
  });
  it("counts half of the model's read", () => {
    expect(SCORING_SHARE).toBe(0.5);
    const par = scoringPar(rows, league({ bonus_rec_te: 0.5 }), 12)!;
    let value = 0, points = 0;
    for (const [id, p] of par) { value += half.values[id]; points += p.dynasty.base; }
    const te = par.get("TEmany")!;
    const whole = (value / points) * (te.dynasty.league - te.dynasty.base);
    expect(half.out.dynasty.TEmany - half.values.TEmany).toBe(Math.round(half.values.TEmany + 0.5 * whole) - half.values.TEmany);
  });
});

describe("six points a passing touchdown", () => {
  it("lifts quarterbacks, the one who throws more of them by more points over replacement", () => {
    const rows = pool();
    const par = scoringPar(rows, league({ pass_td: 6 }), 12)!;
    const first = par.get("QB0")!, tenth = par.get("QB10")!;
    expect(first.dynasty.league).toBeGreaterThan(first.dynasty.base);
    expect(first.dynasty.league - first.dynasty.base).toBeGreaterThan(tenth.dynasty.league - tenth.dynasty.base);
  });
});

describe("a player with no line", () => {
  const rows = pool();
  const { values, players } = market(rows);
  const par = scoringPar(rows, league({ bonus_rec_te: 1 }), 12)!;

  it("moves as the players at his position priced nearest him do", () => {
    const withRookie = { ...values, rookieTE: values.TE3 + 5, rookieWR: values.WR9 - 5, kicker: 400 };
    const out = shiftValues(withRookie, par, "dynasty", { ...players, rookieTE: { position: "TE" }, rookieWR: { position: "WR" }, kicker: { position: "K" } });
    const near = ["TE2", "TE3", "TE4", "TE5", "TE6", "TEfew", "TEmany"].map((id) => out[id] / values[id]);
    expect(out.rookieTE / withRookie.rookieTE).toBeGreaterThan(Math.min(...near) - 0.01);
    expect(out.rookieTE / withRookie.rookieTE).toBeLessThan(Math.max(...near) + 0.01);
    expect(out.rookieTE).toBeGreaterThan(withRookie.rookieTE);
    expect(out.rookieWR).toBeLessThanOrEqual(withRookie.rookieWR);
    // A position the model doesn't price, and a player the market doesn't, are left alone.
    expect(out.kicker).toBe(400);
    expect(shiftValues({ ...values, nobody: 0 }, par, "dynasty", { ...players, nobody: { position: "TE" } }).nobody).toBe(0);
    expect(NEIGHBORS).toBe(7);
  });
});

describe("the limits", () => {
  it("never moves a value past its floor or ceiling", () => {
    const rows = pool();
    const { values, out } = read(rows, { bonus_rec_te: 4, rush_att: 1, rec: -0.5 });
    for (const [id, v] of Object.entries(values)) {
      expect(out.dynasty[id]).toBeLessThanOrEqual(Math.round(SHIFT_CEILING * v));
      expect(out.dynasty[id]).toBeGreaterThanOrEqual(Math.round(SHIFT_FLOOR * v));
    }
    expect(Object.entries(values).some(([id, v]) => out.dynasty[id] === Math.round(SHIFT_CEILING * v))).toBe(true);
  });
});

describe("when the lines can't be read", () => {
  const rows = pool();
  const { values, players } = market(rows);
  const scoring = { ...VALUE_BASELINE_SCORING, bonus_rec_te: 0.5, pass_td: 6 };

  it("falls back to the flat multipliers with no lines, or a lineup the model can't fill", () => {
    const flat = computeScoringMultipliers(scoring);
    for (const input of [
      { next: null, roster_positions: SLOTS },
      { next: [], roster_positions: SLOTS },
      { next: rows, roster_positions: ["BN", "BN"] },
    ]) {
      const out = leagueValues({ dynasty: values, redraft: values, players, league: { scoring_settings: scoring, roster_positions: input.roster_positions }, rosterCount: 12, next: input.next });
      expect(out.source).toBe("position");
      expect(out.dynasty.TEmany).toBe(Math.round(values.TEmany * flat.TE));
      expect(out.dynasty.QB0).toBe(Math.round(values.QB0 * flat.QB));
      expect(out.dynasty.WR0).toBe(values.WR0);
    }
  });
  it("keeps the raw prices for a league with no scoring, and with no league", () => {
    for (const lg of [null, { roster_positions: SLOTS }]) {
      const out = leagueValues({ dynasty: values, redraft: values, players, league: lg, rosterCount: 12, next: rows });
      expect(out.source).toBe("raw");
      expect(out.dynasty).toBe(values);
    }
  });
  it("reads the same league the same way twice", () => {
    const lg = { scoring_settings: scoring, roster_positions: SLOTS };
    expect(scoringPar(rows, lg, 12)).toBe(scoringPar(rows, { ...lg }, 12));
    expect(scoringPar(rows, lg, 10)).not.toBe(scoringPar(rows, lg, 12));
  });
});

// One rule for every caller (2026-12-07): the league on screen used the league's own team count and the Finder's
// all-leagues board the rosters it had read.
describe("the team count", () => {
  const rows = pool();
  const { values, players } = market(rows);
  const lg = { scoring_settings: { ...VALUE_BASELINE_SCORING, bonus_rec_te: 0.5, pass_td: 6 }, roster_positions: SLOTS };
  const priced = (league: typeof lg & { total_rosters?: number | null }, rosterCount: number) =>
    leagueValues({ dynasty: values, redraft: values, players, league, rosterCount, next: rows });

  it("is the league's own setting, whatever number of rosters was read", () => {
    const ten = priced({ ...lg, total_rosters: 10 }, 10);
    expect(priced({ ...lg, total_rosters: 10 }, 12).dynasty).toEqual(ten.dynasty);
    expect(priced({ ...lg, total_rosters: 10 }, 0).dynasty).toEqual(ten.dynasty);
    // And the size matters: the replacement level sits elsewhere in a 12-team league.
    expect(priced({ ...lg, total_rosters: 12 }, 12).dynasty).not.toEqual(ten.dynasty);
  });
  it("is the rosters read when the league carries no count", () => {
    const ten = priced({ ...lg, total_rosters: 10 }, 10);
    expect(priced(lg, 10).dynasty).toEqual(ten.dynasty);
    expect(priced({ ...lg, total_rosters: null }, 10).dynasty).toEqual(ten.dynasty);
    expect(priced({ ...lg, total_rosters: 0 }, 10).dynasty).toEqual(ten.dynasty);
  });
  it("with neither, the flat multipliers stand in", () => {
    expect(priced(lg, 0).source).toBe("position");
  });
});

// League values alignment V2 (2026-12-07): what reads many leagues side by side prices each league itself.
describe("everyLeagueValues", () => {
  const rows = pool();
  const { values, players } = market(rows);
  const tePremium = league({ bonus_rec_te: 1 }), carries = league({ rush_att: 0.25 });
  const leagues = {
    A: { league: { ...tePremium, total_rosters: 12 }, rosters: new Array(12).fill({}) },
    B: { league: carries, rosters: new Array(10).fill({}) },
    C: { league: null, rosters: [] },
  };
  const out = everyLeagueValues({ dynasty: values, redraft: values, players, leagues, next: rows });

  it("prices every league as leagueValues does for that league alone", () => {
    expect(Object.keys(out).sort()).toEqual(["A", "B", "C"]);
    expect(out.A).toEqual(leagueValues({ dynasty: values, redraft: values, players, league: leagues.A.league, rosterCount: 12, next: rows }));
    // B carries no team count of its own: the rosters read for it are its teams.
    expect(out.B).toEqual(leagueValues({ dynasty: values, redraft: values, players, league: carries, rosterCount: 10, next: rows }));
    expect(out.B).not.toEqual(leagueValues({ dynasty: values, redraft: values, players, league: carries, rosterCount: 12, next: rows }));
  });
  it("gives each league its own numbers, not one league's for all", () => {
    expect(out.A.dynasty.TEmany).toBeGreaterThan(values.TEmany);
    expect(out.B.dynasty.TEmany).toBeLessThanOrEqual(values.TEmany);
    expect(out.B.dynasty.RBwork).toBeGreaterThan(out.A.dynasty.RBwork);
  });
  it("a league that can't be read keeps the market's values", () => {
    expect(out.C.source).toBe("raw");
    expect(out.C.dynasty).toBe(values);
  });
});
