// Tests for next season's rosters (prediction model stage 15): each player's team going into next season, the shares
// and alignment the next-season fit and the cron both read, and the work vacated around a player.

import { describe, it, expect } from "vitest";
import type { PlayerGameRow } from "@/lib/nflverse/ingest";
import {
  alignOverlap, countsAsMoved, DEFAULT_ALIGN, freeAgentsAssumedGone, hasNoLine, nextSeasonTeam, rosterMoves, rosterReason, seasonShares, superBowlDate,
  vacatedWork, type RosterClock, type RosterFacts, type SeasonShare,
} from "@/lib/projections/offseason";
import { pffPlayerKey, type PffPlayerRole } from "@/lib/projections/pffRoles";
import { modelPosition } from "@/lib/projections/playerLayer";

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

describe("superBowlDate", () => {
  it("is the second Sunday of the February after the season", () => {
    expect(day(superBowlDate(2025))).toBe("2026-02-08");
    expect(day(superBowlDate(2026))).toBe("2027-02-14");
    expect(new Date(superBowlDate(2027)).getUTCDay()).toBe(0);
  });

  it("reads leavers as gone from the day after it", () => {
    expect(freeAgentsAssumedGone(Date.parse("2027-02-14T23:00:00Z"), 2026)).toBe(false);
    expect(freeAgentsAssumedGone(Date.parse("2027-02-15T00:00:00Z"), 2026)).toBe(true);
    expect(freeAgentsAssumedGone(Date.parse("2026-12-01T00:00:00Z"), 2026)).toBe(false);
  });
});

describe("nextSeasonTeam", () => {
  const clock = (over: Partial<RosterClock> = {}): RosterClock => ({ season: 2026, assumeGone: false, preseason: false, ...over });
  const facts = (over: Partial<RosterFacts> = {}): RosterFacts => ({ teamNow: "KC", read: null, call: null, ...over });

  it("keeps a signed player with his team, and one Sleeper doesn't list on his last team", () => {
    expect(nextSeasonTeam("KC", facts(), clock())).toEqual({ team: "KC", status: "same" });
    expect(nextSeasonTeam("KC", facts({ teamNow: undefined }), clock({ assumeGone: true }))).toEqual({ team: "KC", status: "same" });
  });

  it("follows Sleeper's team when it changed", () => {
    expect(nextSeasonTeam("KC", facts({ teamNow: "DEN", read: "leaves", call: "stays" }), clock())).toEqual({ team: "DEN", status: "moved" });
  });

  it("reads a leaver as gone only once the Super Bowl is played", () => {
    expect(nextSeasonTeam("KC", facts({ read: "leaves" }), clock())).toEqual({ team: "KC", status: "same" });
    expect(nextSeasonTeam("KC", facts({ read: "leaves" }), clock({ assumeGone: true }))).toEqual({ team: null, status: "expiring" });
  });

  it("keeps a deal that ends when the contract read has him back or a toss-up", () => {
    expect(nextSeasonTeam("LAR", facts({ teamNow: "LAR", read: "back" }), clock({ assumeGone: true })).status).toBe("same");
    expect(nextSeasonTeam("LAR", facts({ teamNow: "LAR", read: "toss-up" }), clock({ assumeGone: true })).status).toBe("same");
  });

  it("lets the user's call win, before or after the Super Bowl", () => {
    expect(nextSeasonTeam("KC", facts({ call: "goes" }), clock())).toEqual({ team: null, status: "goes" });
    expect(nextSeasonTeam("KC", facts({ read: "leaves", call: "stays" }), clock({ assumeGone: true }))).toEqual({ team: "KC", status: "stays" });
    // A stays call on a player signed for next season changes nothing.
    expect(nextSeasonTeam("KC", facts({ call: "stays" }), clock()).status).toBe("same");
  });

  it("gives a player on no team a line until the preseason, and none if Sleeper lists him as not active", () => {
    expect(nextSeasonTeam("KC", facts({ teamNow: null }), clock())).toEqual({ team: null, status: "freeAgent" });
    expect(nextSeasonTeam("KC", facts({ teamNow: null }), clock({ preseason: true })).status).toBe("unsigned");
    expect(nextSeasonTeam("KC", facts({ teamNow: null, inactive: true }), clock()).status).toBe("inactive");
    // Not active but on a team: his team stands.
    expect(nextSeasonTeam("KC", facts({ inactive: true }), clock()).status).toBe("same");
  });

  it("says which statuses mean a new team's line, and which mean none", () => {
    expect((["moved", "expiring", "goes", "freeAgent"] as const).every(countsAsMoved)).toBe(true);
    expect((["same", "stays", "unsigned", "inactive"] as const).some(countsAsMoved)).toBe(false);
    expect(hasNoLine("unsigned") && hasNoLine("inactive")).toBe(true);
    expect(hasNoLine("freeAgent")).toBe(false);
  });

  it("explains every status but the plain one", () => {
    expect(rosterReason({ team: "KC", status: "same" }, "KC", 2026)).toBeNull();
    expect(rosterReason({ team: "DEN", status: "moved" }, "KC", 2026)).toBe("Changed teams: KC to DEN");
    expect(rosterReason({ team: null, status: "expiring" }, "KC", 2026)).toContain("2026");
    expect(rosterReason({ team: null, status: "goes" }, "KC", 2026)).toContain("Your call");
  });
});

describe("seasonShares", () => {
  const game = (gsis: string, week: number, team: string, stats: Record<string, number>, position = "WR", snaps = 50): PlayerGameRow => ({
    season: 2026, week, gsis_id: gsis, game_id: `2026_${week}_${team}`, team, opponent: "LV", position, name: gsis, sleeper_id: null,
    offense_snaps: snaps, offense_pct: 0.8, st_snaps: 0, stats, usage: {},
  });

  it("gives each player his last team and his share of its targets and carries", () => {
    const rows = [
      ...[1, 2, 3, 4].map((w) => game("a", w, "KC", { rec_tgt: 10 })),
      ...[1, 2, 3, 4].map((w) => game("b", w, "KC", { rec_tgt: 5 })),
      ...[1, 2, 3, 4].map((w) => game("rb", w, "KC", { rush_att: 20, rec_tgt: 5 }, "RB")),
      // Traded in week 3: his share is of his new team's work, over his games for it.
      ...[1, 2].map((w) => game("moved", w, "DEN", { rec_tgt: 8 })), ...[3, 4].map((w) => game("moved", w, "KC", { rec_tgt: 4 })),
      game("other", 1, "KC", { rec_tgt: 99 }, "K"), game("old", 1, "KC", {}, "WR", 0),
      { ...game("lastYear", 1, "KC", { rec_tgt: 50 }), season: 2025 },
    ];
    const shares = seasonShares(rows, 2026, null, modelPosition);
    const kcTargets = 4 * 10 + 4 * 5 + 4 * 5 + 2 * 4;
    expect(shares.get("a")).toMatchObject({ team: "KC", pos: "WR", align: DEFAULT_ALIGN.WR });
    expect(shares.get("a")!.tgtShare).toBeCloseTo(40 / kcTargets, 9);
    expect(shares.get("rb")).toMatchObject({ pos: "RB", carryShare: 1, align: DEFAULT_ALIGN.RB });
    expect(shares.get("moved")!.team).toBe("KC");
    expect(shares.get("moved")!.tgtShare).toBeCloseTo(8 / kcTargets, 9);
    // A kicker isn't a model position, last season's rows aren't this season's, and a player who never played has no season.
    expect(shares.has("other")).toBe(false);
    expect(shares.has("lastYear")).toBe(false);
    expect(shares.has("old")).toBe(false);
  });

  it("reads a receiver's alignment from PFF once he has enough charted snaps", () => {
    const rows = [1, 2].map((w) => game("slot", w, "KC", { rec_tgt: 6 }));
    const role = (wide: number, slot: number): PffPlayerRole => ({ routes: 30, passSnaps: 30, runSnaps: 20, slot, wide, inline: 0, pffPos: null, scheme: null });
    const pff = { players: new Map([[pffPlayerKey(2026, 1, "slot"), role(5, 25)], [pffPlayerKey(2026, 2, "slot"), role(5, 25)]]) };
    expect(seasonShares(rows, 2026, pff, modelPosition).get("slot")!.align).toEqual([10 / 60, 50 / 60, 0, 0]);
    const few = { players: new Map([[pffPlayerKey(2026, 1, "slot"), role(2, 8)]]) };
    expect(seasonShares(rows, 2026, few, modelPosition).get("slot")!.align).toEqual(DEFAULT_ALIGN.WR);
  });
});

describe("vacatedWork", () => {
  const share = (gsis: string, team: string, over: Partial<SeasonShare> = {}): SeasonShare => ({
    gsis, pos: "WR", team, tgtShare: 0.2, carryShare: 0, align: [1, 0, 0, 0], ...over,
  });
  const wideLeaver = share("wide", "KC", { tgtShare: 0.25 });
  const slotLeaver = share("slot", "KC", { tgtShare: 0.15, align: [0, 1, 0, 0] });
  const arrival = share("arrival", "DEN", { tgtShare: 0.1 });
  const stayer = share("stayer", "KC");
  const back = share("back", "KC", { pos: "RB", tgtShare: 0.1, carryShare: 0.6, align: DEFAULT_ALIGN.RB });
  const all = [wideLeaver, slotLeaver, arrival, stayer, back];
  const next: Record<string, string | null> = { wide: null, slot: "LV", arrival: "KC", stayer: "KC", back: null };
  const moves = rosterMoves(all, (p) => next[p.gsis]);

  it("lists who left a team and which veterans came", () => {
    expect(moves.left.get("KC")!.map((p) => p.gsis)).toEqual(["wide", "slot", "back"]);
    expect(moves.came.get("KC")!.map((p) => p.gsis)).toEqual(["arrival"]);
    expect(moves.came.get("LV")!.map((p) => p.gsis)).toEqual(["slot"]);
    expect(moves.left.get("DEN")!.map((p) => p.gsis)).toEqual(["arrival"]);
  });

  it("nets leavers against arrivals, weighting targets by where they line up", () => {
    // An outside receiver: the wide leaver's 25% counts in full, the slot leaver's and the back's not at all, the
    // (outside) arrival's 10% comes off.
    expect(vacatedWork(stayer, "KC", moves).vacTgt).toBeCloseTo(0.25 - 0.1, 9);
    // Unweighted: every pass-catcher who left, minus the arrival.
    expect(vacatedWork(stayer, "KC", moves, "plain").vacTgt).toBeCloseTo(0.25 + 0.15 + 0.1 - 0.1, 9);
    expect(vacatedWork(stayer, "KC", moves).vacCarry).toBe(0);
  });

  it("counts carries between backs only, and never a player's own leaving", () => {
    const backup = share("backup", "KC", { pos: "RB", carryShare: 0.2, align: DEFAULT_ALIGN.RB });
    expect(vacatedWork(backup, "KC", moves).vacCarry).toBeCloseTo(0.6, 9);
    expect(vacatedWork(back, "KC", moves).vacCarry).toBe(0);
    // The arrival himself doesn't crowd himself out.
    expect(vacatedWork(arrival, "KC", moves, "plain").vacTgt).toBeCloseTo(0.25 + 0.15 + 0.1, 9);
  });

  it("measures overlap as the shared part of two alignments", () => {
    expect(alignOverlap([0.7, 0.3, 0, 0], [0.1, 0.3, 0.6, 0])).toBeCloseTo(0.4, 9);
    expect(alignOverlap(DEFAULT_ALIGN.RB, DEFAULT_ALIGN.WR)).toBe(0);
  });
});
