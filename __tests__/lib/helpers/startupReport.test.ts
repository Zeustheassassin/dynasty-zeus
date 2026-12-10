// Startup draft plan S8 (2026-12-10): the report after a startup. The plan: "After the draft: report, saved startups,
// grade blend against each side a season on". Every pick is read against the board the startup was drafted on: where
// the player stood among what was left, what the board's best left was, and the pick's value over the board's par.
import { describe, it, expect } from "vitest";
import type { DraftSlotPick } from "@/lib/helpers/myDrafts";
import {
  rankCorrelation, reportPicksFromDraft, sideValues, startupReport,
  type ReportPickInput, type ReportRow, type StartupReportInput,
} from "@/lib/helpers/startupReport";
import type { SleeperDraftPick } from "@/lib/types";

const player = (key: string, pos: string, blend: number, rank: number, over: Partial<ReportRow> = {}): ReportRow => ({
  key, kind: "player", playerId: key, name: `P ${key}`, pos, team: "KC", age: 25, market: blend, model: blend, own: null, blend,
  basis: "both", adp: rank, rank, tier: 1, ...over,
});
const pickRow = (n: number, slot: string, blend: number, rank: number): ReportRow => ({
  key: `pick:${slot}`, kind: "pick", playerId: null, name: `Rookie pick ${slot}`, pos: "PICK", team: null, age: null, market: 2000, model: null,
  own: blend, blend, basis: "own", adp: null, rank, tier: 2, pick: { n, slot },
});
const taken = (pickNo: number, rosterId: number, playerId: string, pos: string, over: Partial<ReportPickInput> = {}): ReportPickInput => ({
  pickNo, round: Math.ceil(pickNo / 2), slot: `${Math.ceil(pickNo / 2)}.0${((pickNo - 1) % 2) + 1}`, rosterId, originalRosterId: rosterId,
  playerId, name: `P ${playerId}`, pos, team: "KC", kicker: null, ...over,
});

// The board: a 9000, the 1.01 8000, b 7000, the 1.02 6000, c 5000, d 4000, e 1000.
const ROWS: ReportRow[] = [
  player("a", "RB", 9000, 1), pickRow(1, "1.01", 8000, 2), player("b", "WR", 7000, 3), pickRow(2, "1.02", 6000, 4),
  player("c", "QB", 5000, 5), player("d", "TE", 4000, 6), player("e", "WR", 1000, 7),
];
const input = (picks: ReportPickInput[], over: Partial<StartupReportInput> = {}): StartupReportInput => ({
  rows: ROWS, picks, teams: [{ rosterId: 1, name: "Mine" }, { rosterId: 2, name: "Bob" }], myRosterIds: new Set([1]),
  rosterPositions: ["QB", "RB", "WR", "TE", "FLEX", "BN"], modelShare: 0.5, ...over,
});

describe("startupReport: each pick against the board", () => {
  it("places the player among what was left, names the board's best left and what it was worth more", () => {
    const r = startupReport(input([taken(1, 2, "c", "QB"), taken(2, 1, "a", "RB"), taken(3, 1, "d", "TE"), taken(4, 2, "b", "WR")]));
    // Pick 1 took the board's 4th player (a, the 1.01 and b ahead of him): 3rd of what could be taken is wrong, the
    // 1.01 can be taken (it is the next kicker's), so c is 4th.
    expect(r.picks[0]).toMatchObject({ value: 5000, place: 4, left: 4000, best: { key: "a", blend: 9000 }, par: 9000, over: -4000, mine: false });
    expect(r.picks[1]).toMatchObject({ value: 9000, place: 1, left: 0, best: null, par: 8000, over: 1000, mine: true });
    // Pick 3: the 1.01 and b are still there.
    expect(r.picks[2]).toMatchObject({ place: 3, best: { key: "pick:1.01" }, left: 4000, par: 7000, over: -3000 });
    expect(r.picks[3]).toMatchObject({ place: 2, best: { key: "pick:1.01" }, left: 1000 });
  });

  it("a kicker is the rookie pick he stands for, and only the next kicker's pick counts as left", () => {
    const k = (pickNo: number, rosterId: number, n: number, slot: string | null) => taken(pickNo, rosterId, `k${n}`, "K", { kicker: { n, slot } });
    const r = startupReport(input([taken(1, 1, "b", "WR"), k(2, 2, 1, "1.01"), k(3, 1, 2, "1.02"), k(4, 2, 3, null)]));
    // Pick 1: a and the 1.01 were better; the 1.02 isn't counted (it can't be had before the 1.01).
    expect(r.picks[0]).toMatchObject({ place: 3, best: { key: "a" } });
    // Kicker 1 is the 1.01 at the user's Pick Values; a (9000) was the best left.
    expect(r.picks[1]).toMatchObject({ value: 8000, yours: 8000, market: 2000, place: 2, left: 1000 });
    expect(r.picks[1].row?.key).toBe("pick:1.01");
    // Kicker 2: the 1.02, now the next one.
    expect(r.picks[2]).toMatchObject({ value: 6000, place: 2 });
    // A kicker past the rookie draft's last pick stands for nothing.
    expect(r.picks[3]).toMatchObject({ row: null, value: 0, place: null });
    expect(r.teams.find((t) => t.rosterId === 1)!.rookiePicks).toEqual(["1.02"]);
  });

  it("a player the board doesn't list is worth nothing and has no place", () => {
    const r = startupReport(input([taken(1, 1, "zz", "DEF")]));
    expect(r.picks[0]).toMatchObject({ row: null, value: 0, place: null, best: null });
    expect(r.my).toMatchObject({ listed: 0, best: 0 });
  });
});

describe("startupReport: the teams, the user and the room", () => {
  const PICKS = [taken(1, 2, "c", "QB"), taken(2, 1, "a", "RB"), taken(3, 1, "b", "WR"), taken(4, 2, "d", "TE"), taken(5, 2, "e", "WR")];

  it("adds each team up on the blend, both sides and over par, and ranks them", () => {
    const r = startupReport(input(PICKS));
    const mine = r.mine!, bob = r.teams.find((t) => t.rosterId === 2)!;
    expect(r.teams.map((t) => t.rosterId)).toEqual([1, 2]);
    expect(mine).toMatchObject({ name: "Mine", mine: true, picks: 2, blend: 16000, yours: 16000, market: 16000, counts: { RB: 1, WR: 1 }, age: 25 });
    expect(bob).toMatchObject({ picks: 3, blend: 10000 });
    // Par for picks 2 and 3 is 8000 and 7000: 16000 − 15000. Bob's picks 1, 4 and 5: 10000 − (9000 + 6000 + 5000).
    expect(mine.over).toBe(1000);
    expect(bob.over).toBe(-10000);
    expect(mine.rank).toMatchObject({ blend: 1, over: 1, starters: 1 });
    expect(bob.rank).toMatchObject({ blend: 2, over: 2 });
    // Bob fills QB, TE and WR; RB and FLEX stay open.
    expect(bob).toMatchObject({ starters: 10000, open: 2 });
  });

  it("the user's picks: how many took the board's best left", () => {
    const r = startupReport(input(PICKS));
    // Pick 2 took a (the best left); pick 3 took b with the 1.01 still there.
    expect(r.my).toMatchObject({ listed: 2, best: 1, top3: 2, medianPlace: 1.5, left: 1000 });
    expect(r.my.picks.map((p) => p.playerId)).toEqual(["a", "b"]);
  });

  it("lists the room's best values and biggest reaches by value over par", () => {
    const r = startupReport(input(PICKS));
    expect(r.values.map((p) => p.playerId)).toEqual(["a"]);
    expect(r.reaches.map((p) => p.playerId)).toEqual(["c", "e", "d"]);
  });

  it("says which order the room followed, once enough players are taken", () => {
    expect(startupReport(input(PICKS)).room).toMatchObject({ blend: null, players: 5 });
    const rows = Array.from({ length: 10 }, (_, i) => player(`p${i}`, "WR", 10000 - i * 500, i + 1, { market: 1000 + i * 100, adp: i + 1 }));
    const r = startupReport(input(rows.map((row, i) => taken(i + 1, (i % 2) + 1, row.key, "WR")), { rows }));
    // Taken exactly in the blend's and the ADP's order, and in the reverse of FantasyCalc's.
    expect(r.room.blend).toBeCloseTo(1, 6);
    expect(r.room.adp).toBeCloseTo(1, 6);
    expect(r.room.market).toBeCloseTo(-1, 6);
  });

  it("a team with no pick is still listed", () => {
    const r = startupReport(input([taken(1, 1, "a", "RB")]));
    expect(r.teams.find((t) => t.rosterId === 2)).toMatchObject({ picks: 0, blend: 0 });
  });
});

describe("sideValues", () => {
  it("the model's value, the user's Pick Values for a pick, and what the peers rule implies with no model line", () => {
    expect(sideValues({ basis: "both", model: 9000, own: null, market: 7000, blend: 8000 }, 0.5)).toEqual({ yours: 9000, market: 7000 });
    expect(sideValues({ basis: "own", model: null, own: 6000, market: 2900, blend: 6000 }, 0.5)).toEqual({ yours: 6000, market: 2900 });
    // No model line: blend 4,400 on a market of 4,000 at half and half = peers read him at 4,800.
    expect(sideValues({ basis: "peers", model: null, own: null, market: 4000, blend: 4400 }, 0.5)).toEqual({ yours: 4800, market: 4000 });
    // Not in FantasyCalc: the blend is the model's share of the model's value.
    expect(sideValues({ basis: "model", model: 600, own: null, market: 0, blend: 300 }, 0.5)).toEqual({ yours: 600, market: 0 });
  });
});

describe("rankCorrelation", () => {
  it("is 1 for the same order, −1 for the reverse, null for too few or a flat list", () => {
    const xs = [1, 2, 3, 4, 5, 6, 7, 8];
    expect(rankCorrelation(xs, xs.map((x) => x * 10))).toBeCloseTo(1, 9);
    expect(rankCorrelation(xs, xs.map((x) => -x))).toBeCloseTo(-1, 9);
    expect(rankCorrelation([1, 2, 3], [1, 2, 3])).toBeNull();
    expect(rankCorrelation(xs, xs.map(() => 5))).toBeNull();
  });
});

describe("reportPicksFromDraft", () => {
  const dp = (pick_no: number, roster_id: number, player_id: string, position: string): SleeperDraftPick =>
    ({ pick_no, roster_id, player_id, round: Math.ceil(pick_no / 2), metadata: { first_name: "F", last_name: player_id, position, team: "KC" } }) as SleeperDraftPick;
  const order: DraftSlotPick[] = [
    { pickNo: 1, round: 1, slot: "1.01", draftSlot: 1, originalRosterId: 1, ownerRosterId: 1 },
    { pickNo: 2, round: 1, slot: "1.02", draftSlot: 2, originalRosterId: 2, ownerRosterId: 1 },
  ];

  it("reads who made each pick, a traded pick's first team and the kicker it took", () => {
    const out = reportPicksFromDraft({
      picks: [dp(2, 1, "k9", "K"), dp(1, 1, "a", "RB"), { pick_no: 3, roster_id: 2, player_id: "", round: 2, metadata: {} } as never],
      order, kickers: [{ n: 1, slot: "1.01", startupPickNo: 2 }], teams: 2,
    });
    expect(out).toEqual([
      { pickNo: 1, round: 1, slot: "1.01", rosterId: 1, originalRosterId: 1, playerId: "a", name: "F a", pos: "RB", team: "KC", kicker: null },
      { pickNo: 2, round: 1, slot: "1.02", rosterId: 1, originalRosterId: 2, playerId: "k9", name: "F k9", pos: "K", team: "KC", kicker: { n: 1, slot: "1.01" } },
    ]);
  });

  it("without an order the round and place come from the pick itself", () => {
    const out = reportPicksFromDraft({ picks: [dp(4, 2, "b", "WR")], order: null, kickers: [], teams: 2 });
    expect(out[0]).toMatchObject({ pickNo: 4, round: 2, slot: "2.02", rosterId: 2, originalRosterId: null });
  });
});
