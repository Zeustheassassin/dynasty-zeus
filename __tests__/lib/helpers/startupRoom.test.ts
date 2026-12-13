// Startup draft plan S9 (2026-12-10): who goes before my next pick. The user, 12/10: "Will the draftboard be able to
// make guesses as to who will be picked bettween selections based on team needs Teams apparent direction etc. SO it can
// help me make educated decisions on who i should pick when." And: "based on what the average human does this is what
// would happen. Because no one will have my blended rankings". So the room's picks are played on the room's board, each
// team by its needs and lean, and what is left is read on his blend.

import { describe, it, expect } from "vitest";
import {
  FORECAST_AHEAD, FORECAST_MAX_WINDOW, NEED_RANGE, PICK_CODE, ROOM_POSITIONS, STARTUP_ROOM_MODEL, addToRoomTeam, emptyRoomTeam, needBucket, roomFeatureNames,
  roomFeatures, roomGoneChances, roomLine, roomModelFromVector, roomPickWeights, roomReach, roomSlots, roomTeamUtility, roomTeamsFromPicks, roomUtility,
  roomVector, startupForecast, teamLean,
  type ForecastKicker, type ForecastPlayer, type ForecastWindowPick, type RoomPickContext, type RoomTeam, type StartupForecastInput, type StartupRoomModel,
} from "@/lib/helpers/startupRoom";

/** A model with round numbers, so a test doesn't move when the fit is run again. */
const M: StartupRoomModel = {
  adpShare: 0.7, reach: [12, 2], outside: 0, depthPower: 0.5, rank: -0.7, logRank: -0.4,
  need: { QB: [1.4, 1.3, 0, -0.2, -0.1], RB: [0.2, 0.25, 0, -0.6, -0.8, -0.75, -0.9], WR: [0.65, 0.4, 0, -0.35, -0.55, -0.75, -0.9], TE: [1.2, 0, -0.25, -0.55] },
  run: 0.25, age: 0.06, late: -0.3, posAge: { QB: 27.5, RB: 25.2, WR: 25.4, TE: 26.1 }, pick: { base: 1.5, have: 0.5, lean: 0 },
  fitted: { at: "test", drafts: 0, picks: 0 },
};
const SLOTS = { QB: 2, RB: 2, WR: 2, TE: 1 };
const POS = ["QB", "RB", "WR", "TE"];
/** Player i (1 = the room's first): the room takes them in order; the user's blend is the same order unless given. */
const player = (i: number, over: Partial<ForecastPlayer> = {}): ForecastPlayer => ({
  key: `p${i}`, name: `Player ${i}`, pos: POS[(i - 1) % 4], age: 25, usual: i, blend: 6000 - 50 * i, ...over,
});
const PLAYERS = Array.from({ length: 80 }, (_, i) => player(i + 1));
const pick = (pickNo: number, rosterId: number, mine = false): ForecastWindowPick => ({ pickNo, slot: `1.${String(pickNo).padStart(2, "0")}`, rosterId, mine });
/** Picks 1 to `n`, roster 1 holding `mine`, the others a roster each. */
const picksWithMine = (n: number, mine: number[]): ForecastWindowPick[] =>
  Array.from({ length: n }, (_, i) => (mine.includes(i + 1) ? pick(i + 1, 1, true) : pick(i + 1, 10 + i)));
const input = (over: Partial<StartupForecastInput> = {}): StartupForecastInput => ({
  players: PLAYERS, picks: picksWithMine(12, [1, 8]), teams: new Map(), teamCount: 12, slots: SLOTS, model: M, sims: 800, ...over,
});
const team = (counts: RoomTeam["counts"], over: Partial<RoomTeam> = {}): RoomTeam => ({ ...emptyRoomTeam(), counts, ...over });

describe("a team, and what moves its pick", () => {
  it("a Superflex slot is a quarterback's; a flex slot is nobody's own", () => {
    expect(roomSlots(["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "FLEX", "SUPER_FLEX", "BN", "BN"])).toEqual({ QB: 2, RB: 2, WR: 2, TE: 1 });
    expect(roomSlots(null)).toEqual({ QB: 0, RB: 0, WR: 0, TE: 0 });
  });

  it("need is the count less the starting slots, clamped to the position's range", () => {
    expect(needBucket("QB", 0, 2)).toBe(0);
    expect(needBucket("QB", 2, 2)).toBe(2);
    expect(needBucket("QB", 9, 2)).toBe(NEED_RANGE.QB[1] - NEED_RANGE.QB[0]);
    expect(needBucket("TE", 0, 1)).toBe(0);
    expect(needBucket("TE", 0, 2)).toBe(0);
    expect(needBucket("RB", 6, 2)).toBe(6);
  });

  it("a team's lean is how much older than usual its players run, pulled towards 0 while it has few", () => {
    const t = emptyRoomTeam();
    addToRoomTeam(M, t, 0, 31.5);
    expect(t.counts).toEqual([1, 0, 0, 0]);
    expect(teamLean(t)).toBeCloseTo(2, 6);
    addToRoomTeam(M, t, 1, 29.2);
    expect(teamLean(t)).toBeCloseTo(8 / 3, 6);
    // No age: counted at his position, not in the lean. A kicker pick is a pick.
    addToRoomTeam(M, t, 2, null);
    addToRoomTeam(M, t, PICK_CODE, null);
    expect(t.counts).toEqual([1, 1, 1, 0]);
    expect(t.aged).toBe(2);
    expect(t.kickers).toBe(1);
  });

  it("reads each roster's team from the picks made: a kicker is a rookie pick only in a startup of kicker picks", () => {
    const made = [
      { pickNo: 2, rosterId: 5, pos: "K", age: 30 }, { pickNo: 1, rosterId: 5, pos: "QB", age: 24.5 }, { pickNo: 3, rosterId: 6, pos: "WR", age: null },
    ];
    const kickers = roomTeamsFromPicks(made, true, M);
    expect(kickers.kickersTaken).toBe(1);
    expect(kickers.recent).toEqual(["QB", "PICK", "WR"]);
    expect(kickers.teams.get(5)).toMatchObject({ counts: [1, 0, 0, 0], kickers: 1, aged: 1 });
    expect(kickers.teams.get(5)!.ageOver).toBeCloseTo(-3, 6);
    const real = roomTeamsFromPicks(made, false, M);
    expect(real.kickersTaken).toBe(0);
    expect(real.teams.get(5)!.kickers).toBe(0);
    expect(real.recent).toEqual(["QB", "K", "WR"]);
  });

  it("the play's sum for a candidate is the fit's row times the model's numbers", () => {
    const names = roomFeatureNames();
    for (const model of [M, STARTUP_ROOM_MODEL]) {
      const vec = roomVector(model);
      expect(vec).toHaveLength(names.length);
      const ctx: RoomPickContext = { pickNo: 45, team: team([0, 3, 2, 1], { kickers: 2, ageOver: 4.5, aged: 5 }), slots: SLOTS, kickersPerTeam: 0.75, runShare: [0.5, 0, 1 / 6, 0] };
      for (const cand of [{ pos: 0, ageOver: 3, usual: 30 }, { pos: 1, ageOver: -2, usual: 45 }, { pos: 2, ageOver: 0, usual: 60 }, { pos: 3, ageOver: 1.5 }, { pos: PICK_CODE, ageOver: 0, usual: 20 }]) {
        for (const place of [1, 4, 17]) {
          const dot = roomFeatures(ctx, cand, place, model.depthPower).reduce((s, f, j) => s + f * vec[j], 0);
          expect(roomUtility(model, ctx, cand, place)).toBeCloseTo(dot, 9);
        }
      }
      expect(roomVector(roomModelFromVector(vec, model))).toEqual(vec);
    }
  });

  // Practice draft plan P1 (2026-12-12): one pick as weights, for a room that is played a pick at a time.
  it("one pick as weights: e^utility of each of the best left, the next kicker pick at its place in the line", () => {
    const players = [{ pos: 0, ageOver: 1, usual: 10 }, { pos: 2, ageOver: -2, usual: 12 }, { pos: 1, ageOver: 0, usual: 15 }, { pos: 3, ageOver: 3, usual: 22 }];
    const kicker = { pos: PICK_CODE, ageOver: 0, usual: 12 };
    // The kicker goes ahead of the first player the room takes no earlier than it; last when all go earlier.
    expect(roomLine(players, kicker).map((c) => c.usual)).toEqual([10, 12, 12, 15, 22]);
    expect(roomLine(players, kicker)[1]).toBe(kicker);
    expect(roomLine(players, { ...kicker, usual: 99 })[4].pos).toBe(PICK_CODE);
    expect(roomLine(players, null)).toEqual(players);
    const ctx: RoomPickContext = { pickNo: 45, team: team([0, 3, 2, 1], { kickers: 2, ageOver: 4.5, aged: 5 }), slots: SLOTS, kickersPerTeam: 0.75, runShare: [0.5, 0, 1 / 6, 0] };
    for (const model of [M, STARTUP_ROOM_MODEL]) {
      const line = roomLine(players, kicker);
      const ws = roomPickWeights(model, ctx, line);
      expect(ws).toHaveLength(5);
      line.forEach((c, j) => expect(ws[j]).toBeCloseTo(Math.exp(roomUtility(model, ctx, c, j + 1)), 9));
      // A count cuts the line: the first three alone.
      expect(roomPickWeights(model, ctx, line, 3)).toEqual(ws.slice(0, 3));
      // What the team adds is the utility with the board's part taken out.
      for (const c of line) expect(roomTeamUtility(model, ctx, c)).toBeCloseTo(roomUtility({ ...model, late: 0 }, ctx, c, 1), 9);
    }
  });

  it("the forecast's play of a pick takes each player as often as those weights say", () => {
    const f = startupForecast(input({ picks: [pick(1, 10), pick(2, 1, true)], sims: 6000, model: { ...M, outside: 0 } }))!;
    const ctx: RoomPickContext = { pickNo: 1, team: emptyRoomTeam(), slots: SLOTS, kickersPerTeam: 0, runShare: [0, 0, 0, 0] };
    const line = PLAYERS.map((p) => ({ pos: POS.indexOf(p.pos), ageOver: p.age! - M.posAge[p.pos as "QB"], usual: p.usual }));
    const ws = roomPickWeights(M, ctx, line);
    const total = ws.reduce((a, b) => a + b, 0);
    for (const l of f.teams[0].likely) {
      const i = PLAYERS.findIndex((p) => p.key === l.key);
      const chance = ws[i] / total;
      expect(Math.abs(l.chance - chance)).toBeLessThan(4 * Math.sqrt(chance * (1 - chance) / 6000));
    }
  });

  it("the reach grows with the root of the pick and never falls under 8", () => {
    expect(roomReach({ reach: [-20, 7] }, 1)).toBe(8);
    expect(roomReach({ reach: [-20, 7] }, 100)).toBe(50);
  });
});

describe("the fitted model", () => {
  const m = STARTUP_ROOM_MODEL;
  it("follows the room's board: a place further down is less likely, at every depth", () => {
    expect(m.rank).toBeLessThan(0);
    expect(m.logRank).toBeLessThan(0);
    expect(m.adpShare).toBeGreaterThan(0.5);
    expect(m.outside).toBeGreaterThan(0);
    expect(m.outside).toBeLessThan(0.15);
  });

  it("a team short at a position takes it more often than one past its starting slots", () => {
    for (const pos of ROOM_POSITIONS) {
      const need = m.need[pos];
      expect(need).toHaveLength(NEED_RANGE[pos][1] - NEED_RANGE[pos][0] + 1);
      expect(need[-NEED_RANGE[pos][0]]).toBe(0);
      expect(need[0]).toBeGreaterThan(need[need.length - 1]);
    }
    // No quarterback in a Superflex league, no tight end: each well over twice as likely as with the slots filled.
    expect(Math.exp(m.need.QB[0])).toBeGreaterThan(2);
    expect(Math.exp(m.need.TE[0])).toBeGreaterThan(2);
  });

  it("a team drafting old keeps taking older players, and one with more kickers than the room takes the next", () => {
    expect(m.age).toBeGreaterThan(0);
    expect(m.pick.have).toBeGreaterThan(0);
  });
});

describe("startupForecast: the picks before the user's next few picks, played", () => {
  it("is null with no pick of the user's left, or his next one too far off to play", () => {
    expect(startupForecast(input({ picks: picksWithMine(12, []) }))).toBeNull();
    expect(startupForecast(input({ picks: picksWithMine(FORECAST_MAX_WINDOW + 5, [FORECAST_MAX_WINDOW + 2]) }))).toBeNull();
  });

  it("on the clock: his pick, the one after, and the room's picks between", () => {
    const f = startupForecast(input())!;
    expect(f.onClock).toBe(true);
    expect(f.mine.pickNo).toBe(1);
    expect(f.next?.pickNo).toBe(8);
    expect(f.before).toBe(0);
    expect(f.between).toBe(6);
    expect(f.teams).toHaveLength(6);
    expect(f.teams.every((t) => !t.before)).toBe(true);
    // Everyone is there for the pick he is making.
    expect(f.there.get("p1")!.mine).toBe(1);
    expect(f.ahead.map((a) => a.pickNo)).toEqual([1, 8]);
    expect(f.stay.get("p1")![0]).toBe(1);
    expect(f.stay.get("p1")![1]).toBe(f.there.get("p1")!.next);
  });

  it("plays to his next four picks: who is still there at each, and every played window is kept", () => {
    const f = startupForecast(input({ picks: picksWithMine(40, [1, 8, 20, 30, 39]) }))!;
    expect(FORECAST_AHEAD).toBe(4);
    expect(f.ahead.map((a) => a.pickNo)).toEqual([1, 8, 20, 30]);
    // The teams listed are still the ones before his pick after next.
    expect(f.between).toBe(6);
    expect(f.teams).toHaveLength(6);
    // A player only ever leaves: the chance he is there falls pick by pick.
    for (const p of PLAYERS) { const st = f.stay.get(p.key)!; for (let k = 1; k < st.length; k++) expect(st[k]).toBeLessThanOrEqual(st[k - 1]); }
    // 26 picks of the room before his fourth pick take 26 players.
    expect(PLAYERS.reduce((sum, p) => sum + (1 - f.stay.get(p.key)![3]), 0)).toBeCloseTo(26, 1);
    // The played windows say the same as the chances: a player is there at pick k when he was seen at more than k.
    const { runs } = f;
    expect(runs.sims).toBe(f.sims);
    expect(runs.keys).toHaveLength(PLAYERS.length);
    const i = runs.at.get("p30")!;
    for (let k = 0; k < 4; k++) {
      let n = 0;
      for (let sim = 0; sim < runs.sims; sim++) if (runs.seen[sim * runs.keys.length + i] > k) n++;
      expect(n / runs.sims).toBeCloseTo(f.stay.get("p30")![k], 9);
    }
  });

  it("a pick of his further off than the window is left out", () => {
    const f = startupForecast(input({ picks: picksWithMine(FORECAST_MAX_WINDOW + 10, [1, FORECAST_MAX_WINDOW + 6]) }))!;
    expect(f.ahead).toHaveLength(1);
    expect(f.next).toBeNull();
  });

  it("says the same thing twice (the play is seeded)", () => {
    const a = startupForecast(input())!, b = startupForecast(input())!;
    expect([...a.stay]).toEqual([...b.stay]);
    expect([...a.there]).toEqual([...b.there]);
    expect(a.runs.seen).toEqual(b.runs.seen);
  });

  it("the room takes its own board's best first: the further down, the likelier still there", () => {
    const f = startupForecast(input())!;
    const next = (k: string) => f.there.get(k)!.next!;
    expect(next("p1")).toBeLessThan(0.2);
    expect(next("p3")).toBeLessThan(next("p12"));
    expect(next("p12")).toBeLessThan(next("p40"));
    expect(next("p70")).toBe(1);
    // Six picks take six players.
    const gone = PLAYERS.reduce((s, p) => s + (1 - next(p.key)), 0);
    expect(gone).toBeCloseTo(6, 1);
  });

  it("a player the room has far down its board lasts, whatever the user's blend says of him", () => {
    // The user's two best: A, whom the room has 60th (it leaves him), and B, the room's first (it takes him).
    const players = PLAYERS.map((p) => (p.key === "p60" ? { ...p, name: "A", blend: 9000 } : p.key === "p1" ? { ...p, name: "B", blend: 8900 } : p));
    const f = startupForecast(input({ players }))!;
    expect(f.stay.get("p60")![1]).toBeGreaterThan(0.95);
    expect(f.stay.get("p1")![1]).toBeLessThan(0.2);
  });

  it("with nobody between his two picks, everyone is still there for the second", () => {
    const f = startupForecast(input({ picks: picksWithMine(12, [1, 2]) }))!;
    expect(f.between).toBe(0);
    expect(f.stay.get("p1")).toEqual([1, 1]);
    expect(f.teams).toHaveLength(0);
  });

  it("his last pick has no pick after: chances of being there at it, and nothing later", () => {
    const f = startupForecast(input({ picks: picksWithMine(12, [5]) }))!;
    expect(f.onClock).toBe(false);
    expect(f.next).toBeNull();
    expect(f.before).toBe(4);
    expect(f.ahead).toHaveLength(1);
    expect(f.there.get("p1")!.mine).toBeLessThan(0.3);
    expect(f.there.get("p1")!.next).toBeNull();
    expect(f.teams.every((t) => t.before)).toBe(true);
  });

  it("not on the clock: the room's first is less likely to reach his pick than a player further down", () => {
    const f = startupForecast(input({ picks: picksWithMine(16, [5, 12]) }))!;
    expect(f.before).toBe(4);
    expect(f.between).toBe(6);
    expect(f.there.get("p1")!.mine).toBeLessThan(f.there.get("p8")!.mine);
    expect(f.stay.get("p8")![0]).toBe(f.there.get("p8")!.mine);
    expect(f.teams.filter((t) => t.before)).toHaveLength(4);
    expect(f.teams.filter((t) => !t.before)).toHaveLength(6);
  });

  it("a team with no quarterback takes one far more often than a team with three", () => {
    const picks = [pick(1, 1, true), pick(2, 20), pick(3, 21), pick(4, 1, true)];
    const teams = new Map<number, RoomTeam>([[20, team([0, 2, 2, 1])], [21, team([3, 2, 2, 1])]]);
    const f = startupForecast(input({ picks, teams, sims: 2000 }))!;
    const qb = (rosterId: number) => f.teams.find((t) => t.rosterId === rosterId)!.takes.find((x) => x.pos === "QB")?.chance ?? 0;
    expect(qb(20)).toBeGreaterThan(2 * qb(21));
    expect(f.teams.find((t) => t.rosterId === 20)!.counts).toEqual({ QB: 0, RB: 2, WR: 2, TE: 1 });
    // The likeliest players of a team's pick are named with their chances.
    const likely = f.teams.find((t) => t.rosterId === 20)!.likely;
    expect(likely.length).toBeGreaterThan(0);
    expect(likely[0].chance).toBeGreaterThanOrEqual(likely[likely.length - 1].chance);
  });

  it("a team drafting old takes the older of two players more often than a team drafting young", () => {
    const players = PLAYERS.map((p, i) => ({ ...p, pos: "WR", age: i % 2 === 0 ? 31 : 22 }));
    const picks = [pick(1, 1, true), pick(2, 20), pick(3, 1, true)];
    const takesOld = (lean: number) => {
      const teams = new Map<number, RoomTeam>([[20, team([1, 1, 1, 0], { ageOver: lean * 4, aged: 3 })]]);
      const f = startupForecast(input({ players, picks, teams, model: { ...M, age: 0.2 }, sims: 3000 }))!;
      return PLAYERS.reduce((s, p, i) => s + (i % 2 === 0 ? 1 - f.there.get(p.key)!.next! : 0), 0);
    };
    expect(takesOld(4)).toBeGreaterThan(takesOld(-4) + 0.2);
  });

  it("kicker picks go in order: only the next one can be taken, and each play says which is next at his picks", () => {
    const kickers: ForecastKicker[] = [1, 2, 3].map((n) => ({ key: `pick:1.0${n}`, name: `Rookie pick 1.0${n}`, n, usual: 2 + n, blend: 7000 - 100 * n }));
    const f = startupForecast(input({ kickers }))!;
    const k = (n: number) => f.there.get(`pick:1.0${n}`)!.next!;
    expect(k(1)).toBeLessThan(k(2));
    expect(k(2)).toBeLessThanOrEqual(k(3));
    expect(f.runs.kickers).toEqual(["pick:1.01", "pick:1.02", "pick:1.03"]);
    // On the clock no kicker has gone; at his next pick as many have gone as the play took.
    const A = f.ahead.length;
    let goneLater = 0;
    for (let sim = 0; sim < f.runs.sims; sim++) {
      expect(f.runs.kickersGone[sim * A]).toBe(0);
      goneLater += f.runs.kickersGone[sim * A + 1] > 0 ? 1 : 0;
    }
    expect(goneLater / f.runs.sims).toBeCloseTo(1 - k(1), 9);
  });

  it("a pick now and then goes off the board: the watched players last a little longer", () => {
    const gone = (outside: number) => {
      const f = startupForecast(input({ model: { ...M, outside }, sims: 3000 }))!;
      return PLAYERS.reduce((s, p) => s + (1 - f.there.get(p.key)!.next!), 0);
    };
    expect(gone(0)).toBeCloseTo(6, 1);
    expect(gone(0.5)).toBeCloseTo(3, 0);
  });

  it("roomGoneChances plays the room alone: the chance each is gone before a later pick", () => {
    const gone = roomGoneChances({ players: PLAYERS, picks: [2, 3, 4, 5].map((n) => ({ pickNo: n, rosterId: n })), teams: new Map(), teamCount: 12, slots: SLOTS, model: M, sims: 800 });
    expect(gone.get("p1")).toBeGreaterThan(gone.get("p20")!);
    expect([...gone.values()].reduce((s, x) => s + x, 0)).toBeCloseTo(4, 1);
  });
});
