// 2026-12-13, after the user's first practice startup: the three "always lists the next top 3 in value and doesn't
// really care about need at all or about how the board should run"; a player his model had far above the market "would
// sit there for like 5 rounds"; "I had 3 Running backs for the entire draft. Never once saw a rookie pick suggested";
// "It also isn't handcuff aware". So the three are the best first picks of a plan over his next picks, need is his
// count against the room's, a rookie pick answers a need nobody left can, and his backs' handcuffs are watched.

import { describe, it, expect } from "vitest";
import {
  ADVICE_SHOWN, HANDCUFF_SOON, NEED_CAP, NEED_SHORT, NEED_STEP, QB_AGE_LINE, QB_ROOM_STEP, REACH_MIN, WAIT_SAFE, ageOnDay, emptyAdviceTeam,
  establishedQbs, qbAgeDay, qbRoomDeadline, startupAdvice, type AdviceTeam, type StartupAdviceInput,
} from "@/lib/helpers/startupAdvice";
import type { StartupBoardRow } from "@/lib/helpers/startupBoard";
import {
  startupForecast, type ForecastKicker, type ForecastPlayer, type ForecastWindowPick, type StartupForecastInput, type StartupRoomModel,
} from "@/lib/helpers/startupRoom";

/** A room that follows its board closely and has no pull of its own, so a test reads the advice and not the room. */
const M: StartupRoomModel = {
  adpShare: 0.7, reach: [12, 2], outside: 0, depthPower: 0.5, rank: -0.7, logRank: -0.4,
  need: { QB: [0, 0, 0, 0, 0], RB: [0, 0, 0, 0, 0, 0, 0], WR: [0, 0, 0, 0, 0, 0, 0], TE: [0, 0, 0, 0] },
  run: 0, age: 0, late: 0, posAge: { QB: 27.5, RB: 25.2, WR: 25.4, TE: 26.1 }, pick: { base: 0, have: 0, lean: 0 },
  fitted: { at: "test", drafts: 0, picks: 0 },
};
const SLOTS = { QB: 2, RB: 2, WR: 2, TE: 1 };

/** Player i (1 = the room's first): the room takes them in order; his blend falls with it unless given. */
const player = (i: number, over: Partial<ForecastPlayer> = {}): ForecastPlayer => ({
  key: `p${i}`, name: `Player ${i}`, pos: "WR", age: 25, usual: i, blend: 6000 - 50 * i, ...over,
});
const row = (over: Partial<StartupBoardRow> & { key: string }): StartupBoardRow => ({
  kind: "player", playerId: over.key, name: over.key, pos: "WR", team: null, age: 25, market: 0, model: null, own: null, blend: 0, basis: "both",
  gap: null, adp: null, rank: 0, posRank: 0, marketRank: null, modelRank: null, taken: false, tier: 1, open: true, playerRank: null, room: null,
  usual: null, roomPick: null, ...over,
});
const pick = (pickNo: number, rosterId: number, mine = false): ForecastWindowPick => ({ pickNo, slot: `P${pickNo}`, rosterId, mine });
const picksWithMine = (n: number, mine: number[]): ForecastWindowPick[] =>
  Array.from({ length: n }, (_, i) => (mine.includes(i + 1) ? pick(i + 1, 1, true) : pick(i + 1, 10 + (i % 11))));
const team = (QB: number, RB: number, WR: number, TE: number, kickers = 0): AdviceTeam => ({ counts: { QB, RB, WR, TE }, kickers });

interface Setup {
  players: ForecastPlayer[];
  kickers?: ForecastKicker[];
  picks?: ForecastWindowPick[];
  teams?: Record<string, string | null>;
  forecast?: Partial<StartupForecastInput>;
  advice?: Partial<StartupAdviceInput>;
}

/** The forecast played and the advice on it; the board's rows are the same players by blend. */
function advise(setup: Setup) {
  const kickers = setup.kickers ?? [];
  const forecast = startupForecast({
    players: setup.players, kickers, picks: setup.picks ?? picksWithMine(40, [1, 8, 20, 30]), teams: new Map(), teamCount: 12, slots: SLOTS, model: M,
    sims: 600, ...setup.forecast,
  })!;
  const rows = [
    ...setup.players.map((p) => row({ key: p.key, name: p.name, pos: p.pos, blend: p.blend, team: setup.teams?.[p.key] ?? null })),
    ...kickers.map((k, i) => row({ key: k.key, playerId: null, name: k.name, pos: "PICK", kind: "pick", blend: k.blend, basis: "own", open: i === 0, pick: { n: k.n, slot: k.key.slice(5), round: 1, inRound: k.n, next: i === 0 } })),
  ].sort((a, b) => b.blend - a.blend).map((r, i) => ({ ...r, rank: i + 1 }));
  const advice = startupAdvice({ rows, forecast, mine: emptyAdviceTeam(), others: Array.from({ length: 11 }, () => emptyAdviceTeam()), ...setup.advice })!;
  return { forecast, advice, rows };
}

const PLAYERS = Array.from({ length: 90 }, (_, i) => player(i + 1));

describe("the three are the best first picks of his next few picks, not the top of the blend", () => {
  it("a player the room leaves for rounds can wait: the one about to go is taken first", () => {
    // His two best by far, A and A2, sit 70th and 80th on the room's board: it leaves them through all four of his
    // picks. B is the room's first and his third.
    const players = PLAYERS.map((p) => (p.key === "p70" ? { ...p, name: "A", blend: 9000 } : p.key === "p80" ? { ...p, name: "A2", blend: 8950 } : p.key === "p1" ? { ...p, name: "B", blend: 7000 } : p));
    const { advice, forecast } = advise({ players });
    expect(forecast.stay.get("p70")![3]).toBeGreaterThan(0.9);
    expect(advice.onClock).toBe(true);
    expect(advice.ahead.map((a) => a.pickNo)).toEqual([1, 8, 20, 30]);
    expect(advice.take).toBe("p1");
    expect(advice.three[0].name).toBe("B");
    expect(advice.three[0].gone).toBeGreaterThan(0.8);
    expect(advice.three[0].behind).toBe(0);
    // A is first on his board and far from first to take: taking him now loses B and gains nothing, since A is still
    // there at the next pick, and the one after.
    const a = advice.picks.find((p) => p.name === "A")!;
    expect(a.behind).toBeGreaterThan(1000);
    expect(a.until).toBe(3);
    expect(a.stay[3]).toBeGreaterThanOrEqual(WAIT_SAFE);
    // He is told so: above the one to take on his board, and can wait.
    expect(advice.wait.map((p) => p.name)).toEqual(["A", "A2"]);
    expect(advice.three.some((p) => p.name === "A")).toBe(false);
  });

  it("when the top of his board is also who the room takes next, he is the one to take", () => {
    const { advice } = advise({ players: PLAYERS });
    expect(advice.take).toBe("p1");
    expect(advice.three.map((p) => p.key)).toEqual(["p1", "p2", "p3"]);
    expect(advice.three).toHaveLength(ADVICE_SHOWN);
    expect(advice.wait).toEqual([]);
    expect(advice.three.every((p) => p.why === "plan")).toBe(true);
  });

  it("his last pick: the best left by value, nothing to wait for", () => {
    const { advice } = advise({ players: PLAYERS, picks: picksWithMine(12, [1]) });
    expect(advice.ahead).toHaveLength(1);
    expect(advice.take).toBe("p1");
    expect(advice.three[0].gone).toBeNull();
    expect(advice.three[0].until).toBeNull();
    expect(advice.wait).toEqual([]);
  });

  it("not on the clock: read for the pick that is coming, with the chance each reaches it", () => {
    const { advice } = advise({ players: PLAYERS, picks: picksWithMine(40, [6, 19, 30]) });
    expect(advice.onClock).toBe(false);
    // The room's first is nearly always gone by pick 6. He would be the pick if he got there, and he is not one of the
    // three: they are of the players likely to be there.
    expect(advice.picks.find((p) => p.key === "p1")!.stay[0]).toBeLessThan(REACH_MIN);
    expect(advice.three.some((p) => p.key === "p1")).toBe(false);
    for (const p of advice.three) { expect(p.stay[0]).toBeGreaterThanOrEqual(REACH_MIN); expect(p.stay[0]).toBeLessThan(1); }
    // Of those, the best of his board first.
    expect(advice.three[0].blend).toBeGreaterThan(advice.three[1].blend);
  });

  it("says the same thing twice", () => {
    const a = advise({ players: PLAYERS }).advice, b = advise({ players: PLAYERS }).advice;
    expect(a.picks).toEqual(b.picks);
  });
});

describe("need: his count at a position against what the other teams hold", () => {
  const others = Array.from({ length: 11 }, () => team(2, 4, 5, 1));
  // Every fourth player a back; the rest receivers.
  const mixed = PLAYERS.map((p, i) => (i % 4 === 1 ? { ...p, pos: "RB" } : p));

  it("a position he is short at is worth more to him, one he is deep at less, to the cap", () => {
    const { advice } = advise({ players: mixed, advice: { mine: team(2, 1, 8, 1), others } });
    expect(advice.room).toEqual({ QB: 2, RB: 4, WR: 5, TE: 1 });
    const rb = advice.picks.find((p) => p.pos === "RB")!, wr = advice.picks.find((p) => p.pos === "WR")!;
    // Three backs short (capped at NEED_CAP), three receivers over.
    expect(rb.need).toBeCloseTo(NEED_STEP * NEED_CAP, 9);
    expect(wr.need).toBeCloseTo(-NEED_STEP * NEED_CAP, 9);
    expect(rb.value).toBeCloseTo(rb.blend * (1 + rb.need), 6);
    // p2 is a back worth 50 less than the receiver p1: need settles a call that close.
    expect(advice.take).toBe("p2");
  });

  // P5 (2026-12-13): the offline check plays the advice with need switched off, to see what the "can wait" plan is
  // worth on its own.
  it("with need switched off (the check's own arm), the same team is advised by value alone", () => {
    const { advice } = advise({ players: mixed, advice: { mine: team(2, 1, 8, 1), others, needStep: 0 } });
    expect(advice.picks.every((p) => p.need === 0 && p.value === p.blend)).toBe(true);
    expect(advice.take).toBe("p1");
  });

  it("level with the room, nobody's value moves", () => {
    const { advice } = advise({ players: mixed, advice: { mine: team(2, 4, 5, 1), others } });
    expect(advice.picks.every((p) => p.need === 0)).toBe(true);
    expect(advice.needs).toEqual([]);
  });

  it("a shortage is listed with what is left of the position now and at his pick after", () => {
    const { advice } = advise({ players: mixed, advice: { mine: team(2, 1, 5, 1), others } });
    expect(advice.needs.map((n) => n.pos)).toEqual(["RB"]);
    const n = advice.needs[0];
    expect(n.mine).toBe(1);
    expect(n.room).toBe(4);
    expect(n.short).toBe(3);
    expect(n.short).toBeGreaterThanOrEqual(NEED_SHORT);
    expect(n.best?.key).toBe("p2");
    expect(n.now).toBe(5900);
    // The room takes six players before his next pick, the best backs among them.
    expect(n.later!).toBeLessThan(n.now);
    expect(n.route).toBe("wait");
    expect(n.pick).toBeNull();
  });

  it("the position drops off before his next pick: the best there now takes the third card", () => {
    // Two backs worth having, both near the top of the room's board; after them the backs are worth a third as much.
    const players = PLAYERS.map((p, i) => (p.key === "p4" || p.key === "p6" ? { ...p, pos: "RB", blend: 3500 } : i % 4 === 1 ? { ...p, pos: "RB", blend: 1000 - i } : p));
    const { advice } = advise({ players, advice: { mine: team(2, 1, 5, 1), others } });
    const n = advice.needs[0];
    expect(n.route).toBe("now");
    expect(n.drop!).toBeGreaterThan(0.15);
    expect(["p4", "p6"]).toContain(n.pick);
    const card = advice.three[ADVICE_SHOWN - 1];
    expect(card.key).toBe(n.pick);
    expect(card.why).toBe("need");
    // The first card is still the best first pick of the plan.
    expect(advice.three[0].why).toBe("plan");
  });

  it("nobody left at the position is worth the next rookie pick: the pick is the answer", () => {
    // The user, 12/13: "this guy doesn't have enough RBs and there are not any decent ones on the board. We should pick
    // a draft selection so that he can then target a RB in the rookie draft."
    const players = PLAYERS.map((p, i) => (i % 4 === 1 ? { ...p, pos: "RB", blend: 900 - i } : p));
    const kickers: ForecastKicker[] = [1, 2, 3, 4, 5, 6].map((n) => ({ key: `pick:2.0${n}`, name: `Rookie pick 2.0${n}`, n, usual: 30 + 6 * n, blend: 2400 - 100 * n }));
    const { advice } = advise({ players, kickers, advice: { mine: team(2, 1, 5, 1), others } });
    const n = advice.needs[0];
    expect(n.pos).toBe("RB");
    expect(n.route).toBe("pick");
    expect(n.pick).toBe("pick:2.01");
    // Worth far less than the receivers at the top of his board, so it is not one of the best first picks: it is shown
    // for the need.
    const card = advice.three[ADVICE_SHOWN - 1];
    expect(card.key).toBe("pick:2.01");
    expect(card.pos).toBe("PICK");
    expect(card.why).toBe("need");
    expect(card.need).toBe(0);
  });

  it("a rookie pick he holds over the room's average counts against the shortage, so it isn't advised for ever", () => {
    const players = PLAYERS.map((p, i) => (i % 4 === 1 ? { ...p, pos: "RB", blend: 900 - i } : p));
    const kickers: ForecastKicker[] = [1, 2, 3].map((n) => ({ key: `pick:2.0${n}`, name: `Rookie pick 2.0${n}`, n, usual: 30 + 6 * n, blend: 2400 - 100 * n }));
    const roomWithPicks = others.map((t) => ({ ...t, kickers: 1 }));
    // Three backs short; one rookie pick over the room's one a team: two short. Three over: level, and no need.
    const one = advise({ players, kickers, advice: { mine: team(2, 1, 5, 1, 2), others: roomWithPicks } }).advice;
    expect(one.needs[0].short).toBe(2);
    expect(one.needs[0].held).toBe(1);
    expect(one.needs[0].route).toBe("pick");
    const three = advise({ players, kickers, advice: { mine: team(2, 1, 5, 1, 4), others: roomWithPicks } }).advice;
    expect(three.needs).toEqual([]);
    expect(three.three.every((p) => p.why === "plan")).toBe(true);
  });
});

describe("handcuffs: the back behind each lead back he holds", () => {
  // His back S leads Atlanta's backfield; H is next on its depth chart and still on the board.
  const withBacks = (usualOfH: number) => PLAYERS.map((p) => (p.key === "p5" ? { ...p, key: "H", name: "Handcuff", pos: "RB", usual: usualOfH, blend: 900 } : p.key === "p9" ? { ...p, key: "O", name: "Other back", pos: "RB", blend: 800 } : p));
  const depth: Record<string, number> = { S: 1, H: 2, O: 3 };
  const base = { backs: [{ playerId: "S", name: "Starter", team: "ATL", depth: 1, value: 6000 }], depthOf: (id: string) => depth[id] ?? null };
  const teams = { H: "ATL", O: "ATL" };

  it("about to go: the room takes him before the user's pick after", () => {
    const { advice } = advise({ players: withBacks(3), teams, advice: base });
    expect(advice.handcuffs).toHaveLength(1);
    const h = advice.handcuffs[0];
    expect(h.key).toBe("H");
    expect(h.starter).toBe("Starter");
    expect(h.team).toBe("ATL");
    expect(h.gone!).toBeGreaterThanOrEqual(HANDCUFF_SOON);
    expect(h.soon).toBe(true);
  });

  it("far down the room's board he can wait, and is still named", () => {
    const { advice } = advise({ players: withBacks(85), teams, advice: base });
    const h = advice.handcuffs[0];
    expect(h.key).toBe("H");
    expect(h.soon).toBe(false);
    expect(h.gone!).toBeLessThan(0.1);
    expect(h.stay[3]).toBeGreaterThan(0.9);
  });

  it("a back who isn't his team's lead has no handcuff, nor has a team's second back he holds", () => {
    const backup = advise({ players: withBacks(3), teams, advice: { ...base, backs: [{ playerId: "S", name: "Starter", team: "ATL", depth: 2, value: 6000 }] } }).advice;
    expect(backup.handcuffs).toEqual([]);
    // He holds the lead and the next back already: the one after them is the handcuff left.
    const both = advise({ players: withBacks(3).filter((p) => p.key !== "H"), teams, advice: { ...base, backs: [...base.backs, { playerId: "H", name: "Handcuff", team: "ATL", depth: 2, value: 900 }] } }).advice;
    expect(both.handcuffs.map((h) => h.key)).toEqual(["O"]);
  });

  it("with no depth chart, the dearest back of the team is its lead and the next dearest his handcuff", () => {
    const noChart = { backs: [{ playerId: "S", name: "Starter", team: "ATL", depth: null, value: 6000 }] };
    const { advice } = advise({ players: withBacks(3), teams, advice: noChart });
    expect(advice.handcuffs.map((h) => h.key)).toEqual(["H"]);
    // A back cheaper than a teammate still on the board is not the lead.
    const cheap = advise({ players: withBacks(3), teams, advice: { backs: [{ playerId: "S", name: "Starter", team: "ATL", depth: null, value: 500 }] } }).advice;
    expect(cheap.handcuffs).toEqual([]);
  });

  it("his own chart (D5): teamOf puts an arrival in the room and takes a leaver out", () => {
    // H leaves Atlanta for a team unknown; O arrives from Denver as the second back on his chart.
    const chart = {
      ...base,
      depthOf: (id: string) => ({ S: 1, O: 2 } as Record<string, number>)[id] ?? null,
      teamOf: (id: string) => ({ S: "ATL", H: null, O: "ATL" } as Record<string, string | null>)[id],
    };
    const { advice } = advise({ players: withBacks(3), teams: { H: "ATL", O: "DEN" }, advice: chart });
    expect(advice.handcuffs.map((h) => h.key)).toEqual(["O"]);
    // Without it, the board's teams: H is Atlanta's, O Denver's.
    expect(advise({ players: withBacks(3), teams: { H: "ATL", O: "DEN" }, advice: base }).advice.handcuffs.map((h) => h.key)).toEqual(["H"]);
  });

  it("a back with no NFL team, or no back of his team left, has none", () => {
    expect(advise({ players: withBacks(3), teams, advice: { backs: [{ playerId: "S", name: "Starter", team: null, depth: 1, value: 6000 }] } }).advice.handcuffs).toEqual([]);
    expect(advise({ players: withBacks(3), teams: {}, advice: base }).advice.handcuffs).toEqual([]);
  });
});

// Stage Q1 of the offseason depth chart plan (12/13), his rule: "2 established QB's by end of round 5 would be the goal.
// Generally try to stay under the age of 30/31 with both"; "Established for me means top 20 ish QB"; "under 31
// beggining of year".
describe("his QB room: two established QBs by the end of round 5", () => {
  const qbRow = (i: number, over: Partial<StartupBoardRow> = {}): StartupBoardRow =>
    row({ key: `q${i}`, pos: "QB", blend: 9000 - 100 * i, rank: i, age: 26, ...over });

  it("established: the top 20 QBs on his board by blend, taken or not, fading to none by the 25th, under 31", () => {
    const rows = Array.from({ length: 30 }, (_, i) => qbRow(i + 1, { taken: i < 10 }));
    const est = establishedQbs(rows);
    expect(est.get("q1")).toBe(1);
    expect(est.get("q20")).toBe(1);
    expect(est.get("q21")).toBeCloseTo(0.8);
    expect(est.get("q24")).toBeCloseTo(0.2);
    expect(est.has("q25")).toBe(false);
    // Taken QBs still hold their places: the line doesn't move as the draft goes.
    expect(est.size).toBe(24);
    // The age line, on the age given; no age known is counted; a board rookie and a WR never are.
    const aged = establishedQbs([qbRow(1, { age: QB_AGE_LINE }), qbRow(2, { age: QB_AGE_LINE - 0.01 }), qbRow(3, { age: null }), qbRow(4, { kind: "rookie" }), row({ key: "w", blend: 9999 })]);
    expect([...aged.keys()]).toEqual(["q2", "q3"]);
    expect([...establishedQbs([qbRow(1)], (r) => (r.key === "q1" ? 31.5 : 25)).keys()]).toEqual([]);
  });

  it("the age is read on January 1 of the draft's year; a draft from September on is the coming one's", () => {
    expect(new Date(qbAgeDay(Date.UTC(2027, 0, 10))).toISOString().slice(0, 10)).toBe("2027-01-01");
    expect(new Date(qbAgeDay(Date.UTC(2027, 3, 30))).toISOString().slice(0, 10)).toBe("2027-01-01");
    expect(new Date(qbAgeDay(Date.UTC(2026, 11, 13))).toISOString().slice(0, 10)).toBe("2027-01-01");
    // Born 1996-01-02: 30.99 on 2027-01-01, under the line; born 1996-01-01: 31.
    expect(ageOnDay("1996-01-02", Date.UTC(2027, 0, 1))!).toBeLessThan(31);
    expect(ageOnDay("1995-12-31", Date.UTC(2027, 0, 1))!).toBeGreaterThanOrEqual(31);
    expect(ageOnDay(null, 0)).toBeNull();
    expect(qbRoomDeadline(12)).toBe(60);
  });

  // The room takes the players in order; Q is a QB a little under the WRs around him on his board.
  const withQb = () => PLAYERS.map((p) => (p.key === "p6" ? { ...p, pos: "QB", name: "Q", blend: 4600 } : p));

  it("an established QB gains value as his picks before the deadline run out", () => {
    const at = (picksLeft: number) => advise({ players: withQb(), advice: { qbRoom: { held: [], deadline: 60, picksLeft } } }).advice.picks.find((p) => p.key === "p6")!;
    expect(at(5).qbRoom).toBeCloseTo(QB_ROOM_STEP * 2 / 5);
    expect(at(2).qbRoom).toBeCloseTo(QB_ROOM_STEP);
    expect(at(2).value).toBeCloseTo(4600 * (1 + QB_ROOM_STEP));
    // One established QB held (a key off the board counts for nothing): one short over four picks.
    const players = withQb().map((p) => (p.key === "p80" ? { ...p, pos: "QB" } : p));
    const one = advise({ players, advice: { qbRoom: { held: ["p80", "gone-from-board"], deadline: 60, picksLeft: 4 } } }).advice;
    expect(one.qbRoom!.held).toBe(1);
    expect(one.qbRoom!.short).toBe(1);
    expect(one.picks.find((p) => p.key === "p6")!.qbRoom).toBeCloseTo(QB_ROOM_STEP / 4);
  });

  it("no pick to spare: the best established QB takes the third card, ahead of the top of the board", () => {
    const { advice } = advise({ players: withQb(), advice: { qbRoom: { held: [], deadline: 60, picksLeft: 2 } } });
    expect(advice.qbRoom!.route).toBe("now");
    expect(advice.qbRoom!.pick).toBe("p6");
    expect(advice.three.some((p) => p.key === "p6")).toBe(true);
    expect(advice.three).toHaveLength(ADVICE_SHOWN);
    // Without the rule, Q is not among the three.
    expect(advise({ players: withQb() }).advice.three.some((p) => p.key === "p6")).toBe(false);
    expect(advise({ players: withQb() }).advice.qbRoom).toBeNull();
  });

  it("with two established QBs, or past round 5, the rule says nothing", () => {
    const players = withQb().map((p) => (p.key === "p80" || p.key === "p81" ? { ...p, pos: "QB" } : p));
    const met = advise({ players, advice: { qbRoom: { held: ["p80", "p81"], deadline: 60, picksLeft: 2 } } }).advice;
    expect(met.qbRoom!.route).toBe("met");
    expect(met.qbRoom!.held).toBe(2);
    expect(met.picks.every((p) => p.qbRoom === 0)).toBe(true);
    const past = advise({ players: withQb(), advice: { qbRoom: { held: [], deadline: 60, picksLeft: 0 } } }).advice;
    expect(past.qbRoom!.route).toBe("past");
    expect(past.picks.every((p) => p.qbRoom === 0)).toBe(true);
    expect(past.take).toBe(advise({ players: withQb() }).advice.take);
  });

  it("a QB over the age line is no answer to it", () => {
    const { advice } = advise({ players: withQb(), advice: { qbRoom: { held: [], deadline: 60, picksLeft: 2, ageOn: (r) => (r.key === "p6" ? 31.2 : 25) } } });
    expect(advice.picks.find((p) => p.key === "p6")!.qbRoom).toBe(0);
    expect(advice.qbRoom!.route).toBe("gone");
    expect(advice.three.some((p) => p.why === "qb")).toBe(false);
  });
});
