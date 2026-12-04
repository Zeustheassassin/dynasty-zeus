// The start / sit face-off (follow-up F2): which saves a week reads, the kickoff-by-kickoff replay of each side's
// lineup, the calls the sides split, and the record over league-weeks.
import { describe, expect, it } from "vitest";
import {
  buildFaceoffBook, faceoffCalls, faceoffLeagueWeek, faceoffRecord, faceoffWhy, isFaceoffSlot, planFaceoffWeek, replayLineup, tallyCalls,
  type FaceoffActual, type FaceoffGame, type FaceoffModelRow, type FaceoffRunMeta, type FaceoffSnapMeta, type FaceoffSnapRow, type FaceoffWeekRow,
} from "../../../lib/projections/faceoff";

const THU = "2026-12-04T01:15:00Z";
const SUN = "2026-12-06T18:00:00Z";
const SUN_LATE = "2026-12-06T21:25:00Z";
const GAMES: FaceoffGame[] = [
  { game_id: "G1", kickoff_at: THU, home_team: "AAA", away_team: "BBB" },
  { game_id: "G2", kickoff_at: SUN, home_team: "CCC", away_team: "DDD" },
  { game_id: "G3", kickoff_at: SUN_LATE, home_team: "EEE", away_team: "FFF" },
];
// One point per 10 receiving / rushing yards, so a line's points are easy to read off.
const SCORING = { rec_yd: 0.1, rush_yd: 0.1, pass_yd: 0.1 };
const yards = (points: number) => ({ rec_yd: points * 10 });

const run = (id: string, kind: string, taken_at: string): FaceoffRunMeta => ({ id, kind, taken_at });
const snap = (id: string, kind: string, taken_at: string, sources: Record<string, unknown>, label = `${kind}:${id}`): FaceoffSnapMeta => ({ id, kind, label, taken_at, sources });
const modelRow = (run_id: string, id: string, position: string, team: string, kickoff_at: string, points: number, p_play = 1): FaceoffModelRow =>
  ({ run_id, sleeper_id: id, name: `Player ${id}`, position, team, kickoff_at, stats: yards(points), p_play });
const sleeperRow = (snapshot_id: string, id: string, position: string, team: string, points: number): FaceoffSnapRow =>
  ({ snapshot_id, source: "sleeper", sleeper_id: id, name: `Player ${id}`, position, team, fpts: null, stats: yards(points) });
const actual = (id: string, position: string, team: string, points: number, played = true): FaceoffActual =>
  ({ sleeper_id: id, position, team, stats: played ? { ...yards(points), off_snp: 40 } : {} });

describe("planFaceoffWeek", () => {
  const liveRuns = [run("m-wed", "routine", "2026-12-02T12:50:00Z"), run("m-thu", "pre_kickoff", "2026-12-04T00:50:00Z"), run("m-sun", "pre_kickoff", "2026-12-06T17:50:00Z")];
  const snaps = [
    snap("o-wed", "routine", "2026-12-02T12:40:00Z", { sleeper: { rows: 300, matched: 300 }, espn: { rows: 200, matched: 198 }, numberfire: { skipped: "stale" } }),
    snap("o-sun", "pre_kickoff", "2026-12-06T17:40:00Z", { sleeper: { rows: 300, matched: 300 }, numberfire: { rows: 250, matched: 240 } }),
  ];

  it("a live week: each kickoff reads the newest model save and each source's newest save before it", () => {
    const plan = planFaceoffWeek(GAMES, [...liveRuns, run("retro", "retro", "2026-12-09T23:50:00Z")], snaps)!;
    expect(plan.kind).toBe("live");
    expect(plan.windows).toEqual([THU, SUN, SUN_LATE].map((k) => Date.parse(k)));
    expect(plan.modelRun).toEqual(["m-thu", "m-sun", "m-sun"]);
    // Thursday: numberFire was skipped as stale, so it isn't in the blend; Sunday's save has no ESPN, so Wednesday's is its newest.
    expect(plan.outside[0]).toEqual({ sleeper: "o-wed", espn: "o-wed" });
    expect(plan.outside[1]).toEqual({ sleeper: "o-sun", espn: "o-wed", numberfire: "o-sun" });
    expect(plan.runIds.sort()).toEqual(["m-sun", "m-thu"]);
    expect(plan.snapIds.sort()).toEqual(["o-sun", "o-wed"]);
    expect(plan.lastKickoff).toBe(Date.parse(SUN_LATE));
  });

  it("a week the model wasn't saved before every kickoff is a retro week, on the retro save throughout", () => {
    const late = [run("m-sun", "pre_kickoff", "2026-12-06T17:50:00Z"), run("retro", "retro", "2026-12-09T23:50:00Z")];
    const backfill = [snap("b1", "backfill", "2026-12-10T01:40:00Z", { sleeper: 300 }, "backfill:sleeper")];
    const plan = planFaceoffWeek(GAMES, late, backfill)!;
    expect(plan.kind).toBe("retro");
    expect(plan.modelRun).toEqual(["retro", "retro", "retro"]);
    // No save before the kickoffs: the after-the-week fetch (an old save's bare count reads as saved).
    expect(plan.outside).toEqual([{ sleeper: "b1" }, { sleeper: "b1" }, { sleeper: "b1" }]);
  });

  it("can't face off a week with no model line, no outside source before a kickoff, or no kickoffs", () => {
    expect(planFaceoffWeek(GAMES, [run("m-sun", "pre_kickoff", "2026-12-06T17:50:00Z")], snaps)).toBeNull();
    expect(planFaceoffWeek(GAMES, liveRuns, [snaps[1]])).toBeNull(); // nothing saved before Thursday
    expect(planFaceoffWeek([{ kickoff_at: null }], liveRuns, snaps)).toBeNull();
  });
});

describe("isFaceoffSlot", () => {
  it("covers the slots the model projects every position of", () => {
    expect(["QB", "RB", "WR", "TE", "FLEX", "REC_FLEX", "WRRB_FLEX", "SUPER_FLEX"].every(isFaceoffSlot)).toBe(true);
    expect(["K", "DEF", "DL", "IDP_FLEX", "BN", "IR", "TAXI"].some(isFaceoffSlot)).toBe(false);
  });
});

describe("replayLineup", () => {
  it("locks each game's players at its kickoff and never brings a benched one back", () => {
    const t1 = 100, t2 = 200;
    const cands = [{ id: "thu", pos: "WR" as const, kickoffAt: t1 }, { id: "sun", pos: "WR" as const, kickoffAt: t2 }, { id: "sun2", pos: "WR" as const, kickoffAt: t2 }];
    // On Thursday the Sunday player looks better, so the Thursday player is benched; by Sunday he is out.
    const view = (id: string, at: number) => ({ tier: 2, exp: id === "thu" ? 10 : id === "sun" ? (at === t1 ? 12 : 0) : 4 });
    expect(replayLineup(["WR"], cands, view).map((c) => c.id)).toEqual(["sun2"]);
  });

  it("keeps a locked starter in whatever comes later", () => {
    const cands = [{ id: "thu", pos: "WR" as const, kickoffAt: 100 }, { id: "sun", pos: "WR" as const, kickoffAt: 200 }];
    // Thursday: he beats the Sunday player's marked-down number. Sunday: the Sunday player is back to full, too late.
    const view = (id: string, at: number) => ({ tier: 2, exp: id === "thu" ? 10 : at === 100 ? 9 : 15 });
    expect(replayLineup(["WR"], cands, view).map((c) => c.id)).toEqual(["thu"]);
    expect(replayLineup(["WR", "FLEX"], cands, view).map((c) => c.id)).toEqual(["thu", "sun"]);
  });

  it("starts a ruled-out player only when nobody else fits", () => {
    const cands = [{ id: "out", pos: "TE" as const, kickoffAt: 100 }, { id: "ok", pos: "TE" as const, kickoffAt: 100 }];
    const view = (id: string) => ({ tier: id === "out" ? 1 : 2, exp: id === "out" ? 0 : 0 });
    expect(replayLineup(["TE"], cands, view).map((c) => c.id)).toEqual(["ok"]);
    expect(replayLineup(["TE", "TE"], cands, view).map((c) => c.id).sort()).toEqual(["ok", "out"]);
  });
});

describe("faceoffLeagueWeek, a live week", () => {
  // Thursday WR "1" (AAA), Sunday WRs "2" (CCC) and "3" (DDD), Sunday QB "4" (CCC), late RB "5" (EEE).
  const runs = [run("m-thu", "pre_kickoff", "2026-12-04T00:50:00Z"), run("m-sun", "pre_kickoff", "2026-12-06T17:50:00Z"), run("m-late", "pre_kickoff", "2026-12-06T21:00:00Z")];
  const snaps = [
    snap("o-thu", "pre_kickoff", "2026-12-04T00:40:00Z", { sleeper: { rows: 5 } }),
    snap("o-sun", "pre_kickoff", "2026-12-06T17:40:00Z", { sleeper: { rows: 5 } }),
  ];
  const plan = planFaceoffWeek(GAMES, runs, snaps)!;
  const modelRows = [
    // Thursday night: the Sunday WR "2" has the bigger line but is 60% to play.
    modelRow("m-thu", "1", "WR", "AAA", THU, 10),
    modelRow("m-thu", "2", "WR", "CCC", SUN, 15, 0.6),
    modelRow("m-thu", "3", "WR", "DDD", SUN, 6),
    modelRow("m-thu", "4", "QB", "CCC", SUN, 18),
    modelRow("m-thu", "5", "RB", "EEE", SUN_LATE, 8),
    // Sunday: "2" is active after all.
    modelRow("m-sun", "2", "WR", "CCC", SUN, 15, 0.98),
    modelRow("m-sun", "3", "WR", "DDD", SUN, 6),
    modelRow("m-sun", "4", "QB", "CCC", SUN, 18),
    modelRow("m-sun", "5", "RB", "EEE", SUN_LATE, 8),
    modelRow("m-late", "5", "RB", "EEE", SUN_LATE, 8),
  ];
  const snapRows = [
    sleeperRow("o-thu", "1", "WR", "AAA", 9), sleeperRow("o-thu", "2", "WR", "CCC", 12), sleeperRow("o-thu", "3", "WR", "DDD", 7),
    sleeperRow("o-thu", "4", "QB", "CCC", 17), sleeperRow("o-thu", "5", "RB", "EEE", 9),
    sleeperRow("o-sun", "2", "WR", "CCC", 12), sleeperRow("o-sun", "3", "WR", "DDD", 7), sleeperRow("o-sun", "4", "QB", "CCC", 17), sleeperRow("o-sun", "5", "RB", "EEE", 9),
  ];
  const actuals = [actual("1", "WR", "AAA", 4), actual("2", "WR", "CCC", 21), actual("3", "WR", "DDD", 3), actual("4", "QB", "CCC", 20), actual("5", "RB", "EEE", 11)];
  const book = buildFaceoffBook({ plan, games: GAMES, runs, modelRows, snapRows, actuals, ruledOut: new Map() });
  const league = {
    slots: ["QB", "RB", "WR", "K", "BN", "BN", "TAXI"], scoring: SCORING, roster: ["1", "2", "3", "4", "5", "kicker"],
    starters: ["4", "5", "2", "kicker"], points: { "1": 4, "2": 21, "3": 3, "4": 20, "5": 11, kicker: 9 },
  };

  it("the model locks the Thursday player over a Sunday player marked down for his chance to play", () => {
    const r = faceoffLeagueWeek(book, league)!;
    expect(r.slots).toBe(3); // QB, RB, WR: the kicker's slot isn't faced off
    expect(r.m.ids.sort()).toEqual(["1", "4", "5"]);
    expect(r.c.ids.sort()).toEqual(["2", "4", "5"]);
    expect(r.m.pts).toBe(35);
    expect(r.c.pts).toBe(52);
    expect(r.u).toEqual({ pts: 52, ids: ["4", "5", "2"] });
    expect(r.best).toBe(52);
    expect(r.d).toHaveLength(1);
    const d = r.d[0];
    expect(d.slot).toBe("WR");
    // Both read at Thursday's kickoff, when the call was made.
    expect(d.m).toEqual({ id: "1", pts: 4, me: 10, ml: 10, mp: 1, ce: 9 });
    expect(d.c).toEqual({ id: "2", pts: 21, me: 9, ml: 15, mp: 0.6, ce: 12, u: true });
    expect(faceoffWhy(d)).toBe("chance");
    expect(r.who["2"]).toEqual(["Player 2", "WR"]);
    // What each side expected of its own lineup, each player read at his own kickoff.
    expect(r.m.exp).toBe(36);
    expect(r.c.exp).toBe(38);
  });

  it("a player the save had ruled out counts 0 for both sides", () => {
    const ruled = buildFaceoffBook({ plan, games: GAMES, runs, modelRows, snapRows, actuals, ruledOut: new Map([["m-thu", [{ sleeperId: "2" }]], ["m-sun", [{ sleeperId: "2" }]]]) });
    const r = faceoffLeagueWeek(ruled, league)!;
    // Thursday's WR beats the rest for both, so they agree.
    expect(r.m.ids.sort()).toEqual(["1", "4", "5"]);
    expect(r.c.ids.sort()).toEqual(["1", "4", "5"]);
    expect(r.d).toEqual([]);
  });

  it("leaves the taxi squad out unless the owner started the player", () => {
    const r = faceoffLeagueWeek(book, { ...league, starters: ["4", "5", "3", "kicker"], taxi: new Set(["2", "3"]) })!;
    expect(r.m.ids.sort()).toEqual(["1", "4", "5"]);
    expect(r.c.ids.sort()).toEqual(["1", "4", "5"]);
    expect(r.u.ids).toEqual(["4", "5", "3"]);
  });

  it("scores a player Sleeper sent no points for from his saved stat line", () => {
    const r = faceoffLeagueWeek(book, { ...league, points: { "4": 20, "5": 11 } })!;
    expect(r.c.pts).toBe(52); // "2": 210 yards × 0.1
  });

  it("has nothing to face off without a covered slot", () => {
    expect(faceoffLeagueWeek(book, { ...league, slots: ["K", "DEF", "BN"] })).toBeNull();
  });
});

describe("faceoffLeagueWeek, a retro week", () => {
  const runs = [run("retro", "retro", "2026-12-09T23:50:00Z")];
  const snaps = [snap("b1", "backfill", "2026-12-10T01:40:00Z", { sleeper: { rows: 4 } }, "backfill:sleeper")];
  const plan = planFaceoffWeek(GAMES, runs, snaps)!;
  const book = buildFaceoffBook({
    plan, games: GAMES, runs,
    // The retro model lists only who played; the consensus still has the late scratch "3" at 14.
    modelRows: [modelRow("retro", "1", "RB", "AAA", THU, 11, 0.4), modelRow("retro", "2", "RB", "CCC", SUN, 9), modelRow("retro", "4", "TE", "EEE", SUN_LATE, 5)],
    snapRows: [sleeperRow("b1", "1", "RB", "AAA", 8), sleeperRow("b1", "2", "RB", "CCC", 10), sleeperRow("b1", "3", "RB", "DDD", 14), sleeperRow("b1", "4", "TE", "EEE", 6)],
    actuals: [actual("1", "RB", "AAA", 13), actual("2", "RB", "CCC", 7), actual("3", "RB", "DDD", 0, false), actual("4", "TE", "EEE", 2)],
    ruledOut: new Map(),
  });

  it("both sides pick only from who played, and the model's line is read at full chance", () => {
    const r = faceoffLeagueWeek(book, { slots: ["RB", "FLEX"], scoring: SCORING, roster: ["1", "2", "3", "4"], starters: ["3", "2"], points: { "1": 13, "2": 7, "3": 0, "4": 2 } })!;
    expect(r.m.ids.sort()).toEqual(["1", "2"]);
    expect(r.c.ids.sort()).toEqual(["1", "2"]); // not the scratch
    expect(r.d).toEqual([]);
    expect(r.m.exp).toBe(20); // 11 + 9: the saved 0.4 isn't applied to a retro line
    expect(r.u.pts).toBe(7);
  });

  it("pairs a flex given to another position, and names the flex", () => {
    const r = faceoffLeagueWeek(book, { slots: ["RB", "REC_FLEX", "FLEX"], scoring: { ...SCORING, bonus_rec_te: 0 }, roster: ["1", "2", "4"], starters: [], points: {} })!;
    // Three players, three slots they all fit: the same lineup.
    expect(r.d).toEqual([]);
    const tight = faceoffLeagueWeek(book, { slots: ["FLEX"], scoring: SCORING, roster: ["1", "2", "4"], starters: [], points: { "1": 13, "2": 7, "4": 2 } })!;
    expect(tight.m.ids).toEqual(["1"]);
    expect(tight.c.ids).toEqual(["2"]);
    expect(tight.d).toEqual([{ slot: "RB", m: { id: "1", pts: 13, me: 11, ml: 11, mp: 1, ce: 8 }, c: { id: "2", pts: 7, me: 9, ml: 9, mp: 1, ce: 10 } }]);
    expect(faceoffWhy(tight.d[0])).toBe("line");
  });
});

describe("the record and the calls", () => {
  const who = { a: ["Alpha", "WR"], b: ["Beta", "WR"], c: ["Gamma", "RB"] } as Record<string, [string, string]>;
  const pick = (id: string, pts: number, extra: object = {}) => ({ id, pts, me: 10, ml: 10, mp: 1, ce: 9, ...extra });
  const row = (leagueId: string, week: number, m: number, c: number, d: FaceoffWeekRow["result"]["d"], kind: "live" | "retro" = "live"): FaceoffWeekRow => ({
    leagueId, leagueName: `League ${leagueId}`, season: 2026, week, kind,
    result: { slots: 9, m: { pts: m, exp: m, ids: [] }, c: { pts: c, exp: c, ids: [] }, u: { pts: c - 1, ids: [] }, best: Math.max(m, c) + 10, d, who },
  });
  const rows = [
    row("1", 13, 120, 110, [{ slot: "WR", m: pick("a", 18, { u: true }), c: pick("b", 8) }]),
    row("2", 13, 100, 104, [{ slot: "WR", m: pick("a", 14), c: pick("b", 6, { u: true }) }, { slot: "RB", m: pick("c", 2), c: null }]),
    row("3", 13, 90, 90, []),
  ];

  it("counts league-weeks won, lost and tied, and the points between the lineups", () => {
    expect(faceoffRecord(rows)).toEqual({ n: 3, w: 1, l: 1, t: 1, same: 1, model: 310, consensus: 304, yours: 301, best: 344, gap: 6 });
  });

  it("counts a call once however many leagues it came up in, with the average gap", () => {
    const calls = faceoffCalls(rows);
    expect(calls).toHaveLength(2);
    const ab = calls.find((c) => c.m?.id === "a")!;
    expect(ab.leagues).toEqual(["League 1", "League 2"]);
    expect(ab.gap).toBe(9); // (10 + 8) / 2
    expect(ab.m?.name).toBe("Alpha");
    expect([ab.youModel, ab.youConsensus]).toEqual([1, 1]);
    const open = calls.find((c) => c.m?.id === "c")!;
    expect(open.c).toBeNull();
    expect(open.why).toBe("empty");
    expect(tallyCalls(calls)).toEqual({ n: 2, won: 2, lost: 0, gap: 11 });
  });

  it("reads why the model went the other way", () => {
    expect(faceoffWhy({ slot: "WR", m: pick("a", 1), c: pick("b", 2, { ml: null, mp: null, me: 0 }) })).toBe("no_line");
    expect(faceoffWhy({ slot: "WR", m: pick("a", 1), c: pick("b", 2, { ml: 14, mp: 0.6, me: 8.4 }) })).toBe("chance");
    expect(faceoffWhy({ slot: "WR", m: pick("a", 1), c: pick("b", 2, { ml: 8, me: 8 }) })).toBe("line");
  });
});
