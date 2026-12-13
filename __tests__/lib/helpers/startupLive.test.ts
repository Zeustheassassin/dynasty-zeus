import { describe, it, expect } from "vitest";
import { draftPickOrder, type ListedDraft } from "@/lib/helpers/myDrafts";
import { readStartup } from "@/lib/helpers/startupClass";
import {
  KICKER_ROOM_MIN_STARTUPS, KICKER_ROOM_WEAK_CLASSES, KICKER_STARTUP_MIN_ROUNDS, kickerRoom, kickerRoomHistory, pastKickerPickNos, startupGrid, startupLineup,
  type LineupPlayer,
} from "@/lib/helpers/startupLive";
import type { SleeperDraftPick } from "@/lib/types";
import fixture from "../../fixtures/startup-kickers-2026-12-10.json";

// Startup draft plan S6 (2026-12-10), the live startup board: "a board for 25-30 rounds, his roster by lineup slot,
// best available by blend, the three while on the clock, one row for the next kicker".

type Row = [number, number, number, string, string];
const KICKER_STARTUPS = fixture.kickerStartups as unknown as { label: string; draft: { settings: { teams: number } }; picks: Row[] }[];
const asPicks = (rows: readonly Row[]) =>
  rows.map(([pick_no, round, roster_id, position, years_exp], i) => ({
    pick_no, round, roster_id, player_id: `p${i + 1}`, metadata: { position, years_exp, first_name: position, last_name: String(pick_no) },
  }));

const ROSTERS = [{ roster_id: 1, owner_id: "me", co_owners: null }, { roster_id: 2, owner_id: "bob", co_owners: null }, { roster_id: 3, owner_id: "cy", co_owners: null }];
const pick = (pick_no: number, roster_id: number, player_id: string, position: string, name: string, team = "KC") =>
  ({ pick_no, roster_id, player_id, metadata: { first_name: name.split(" ")[0], last_name: name.split(" ")[1], position, team } }) as SleeperDraftPick;

describe("startupGrid", () => {
  // Three teams, a snake with a third-round reversal: round 1 runs 1-2-3, round 2 3-2-1, round 3 3-2-1 again.
  const draft = {
    draft_id: "S", league_id: "L", season: "2027", status: "drafting", type: "snake",
    settings: { teams: 3, rounds: 3, reversal_round: 3 }, slot_to_roster_id: { 1: 1, 2: 2, 3: 3 },
  } as unknown as ListedDraft;
  // Bob traded his round-3 pick to the user.
  const order = draftPickOrder(draft, ROSTERS, [{ season: "2027", round: 3, roster_id: 2, owner_id: 1 }]);
  const picks = [
    pick(1, 1, "a", "RB", "Alpha Back"), pick(2, 2, "b", "WR", "Bravo Wide"), pick(3, 3, "c", "QB", "Charlie Pass"),
    pick(4, 3, "k1", "K", "Kick One", "BAL"),
  ];
  const read = readStartup({ draft, picks, league: { roster_positions: ["QB", "RB"], settings: { draft_rounds: 1 } } });
  const grid = startupGrid({ order, picks, myRosterIds: new Set([1]), kickers: read.kickers, currentPickNo: 5 });

  it("puts each pick in its round under its board column, so a snake's even round runs right to left", () => {
    expect(grid.map((r) => r.map((c) => c.pickNo))).toEqual([[1, 2, 3], [6, 5, 4], [9, 8, 7]]);
    expect(grid[1].map((c) => c.slot)).toEqual(["2.03", "2.02", "2.01"]);
  });

  it("marks who took whom, a kicker's rookie pick, the user's picks, a traded pick and the clock", () => {
    expect(grid[0][0]).toMatchObject({ made: { playerId: "a", name: "Alpha Back", pos: "RB", team: "KC" }, mine: true, holder: 1, traded: false });
    // The kicker taken at 2.01 (column 3) is the first kicker: rookie pick 1.01.
    expect(grid[1][2]).toMatchObject({ pickNo: 4, made: { name: "Kick One", pos: "K" }, kicker: { n: 1, slot: "1.01" }, mine: false });
    expect(grid[1][1]).toMatchObject({ pickNo: 5, made: null, current: true, holder: 2 });
    // Round 3, column 2: Bob's pick, now the user's.
    expect(grid[2][1]).toMatchObject({ pickNo: 8, made: null, original: 2, holder: 1, traded: true, mine: true, current: false });
  });
});

describe("startupLineup", () => {
  const P = (name: string, pos: string, value: number): LineupPlayer => ({ key: name, playerId: name, name, pos, value });
  const SF = ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "FLEX", "SUPER_FLEX", "BN", "BN", "IR"];

  it("fills each one-position slot best first, then the flex slots narrowest first, the rest on the bench", () => {
    const team = startupLineup(SF, [
      P("QB a", "QB", 9000), P("QB b", "QB", 7000), P("QB c", "QB", 3000),
      P("RB a", "RB", 8000), P("WR a", "WR", 6000), P("WR b", "WR", 5000), P("WR c", "WR", 4000), P("TE a", "TE", 2000),
    ]);
    expect(team.starters.map((s) => [s.label, s.player?.name ?? null])).toEqual([
      ["QB", "QB a"], ["RB", "RB a"], ["RB", null], ["WR", "WR a"], ["WR", "WR b"], ["TE", "TE a"],
      ["FLEX", "WR c"], ["FLEX", null], ["SF", "QB b"],
    ]);
    expect(team.bench.map((p) => p.name)).toEqual(["QB c"]);
    expect(team.open).toBe(2);
  });

  it("a slot nobody can play stays open, and a league that says nothing starts nobody", () => {
    expect(startupLineup(["K", "BN"], [P("RB a", "RB", 1)])).toMatchObject({ starters: [{ slot: "K", player: null }], open: 1, bench: [{ name: "RB a" }] });
    expect(startupLineup(null, [])).toEqual({ starters: [], bench: [], open: 0 });
  });
});

describe("where rooms take kicker N: the user's past kicker startups", () => {
  const history = KICKER_STARTUPS.map((s) => ({ teams: s.draft.settings.teams, kickerPickNos: pastKickerPickNos(asPicks(s.picks), s.draft.settings.teams) }));

  it("reads each startup's kickers in order, and only a startup that took rounds of them", () => {
    expect(history.map((h) => h.kickerPickNos.slice(0, 3))).toEqual([[14, 49, 58], [19, 59, 60], [28, 33, 39]]);
    expect(history.map((h) => h.kickerPickNos.length)).toEqual([48, 51, 48]);
    // A league that starts a kicker takes one or two a team: not a kicker startup.
    const oneEach = Array.from({ length: 12 * KICKER_STARTUP_MIN_ROUNDS - 1 }, (_, i) => pick(300 + i, 1, `k${i}`, "K", "Kick Er"));
    expect(pastKickerPickNos(oneEach, 12)).toEqual([]);
  });

  it("is the middle of the three for each kicker, with the earliest and latest", () => {
    // Kicker 1 went at 14, 19 and 28; kicker 12 at 99, 101 and 96; kicker 48 at 306, 354 and 288.
    expect(kickerRoom(history, 1, 12)).toEqual({ pickNo: 19, slot: "2.07", from: 14, to: 28, drafts: 3 });
    expect(kickerRoom(history, 12, 12)).toMatchObject({ pickNo: 99, slot: "9.03", from: 96, to: 101 });
    expect(kickerRoom(history, 48, 12)).toMatchObject({ pickNo: 306, from: 288, to: 354, drafts: 3 });
    // Past the 48 kickers of two of them only the third (51) counts.
    expect(kickerRoom(history, 50, 12)).toMatchObject({ drafts: 1 });
    expect(kickerRoom([], 1, 12)).toBeNull();
  });

  // The user, 12/13: "generally 4.12 is gone before end of round 22 -23 last year was outlier as it was a weak draft class".
  it("a weak class's startups are left out of the kicker room while enough others remain", () => {
    const weak = KICKER_ROOM_WEAK_CLASSES[0];
    expect(weak).toBe(2026);
    const of = (season: number | undefined, last: number) => ({ teams: 12, season, kickerPickNos: [10, last] });
    const four = [of(2024, 250), of(2025, 254), of(2025, 258), of(weak, 310), of(weak, 320)];
    expect(kickerRoomHistory(four).map((h) => h.season)).toEqual([2024, 2025, 2025]);
    // The last rookie pick's middle: 258 with the weak class in, 254 without.
    expect(kickerRoom(four, 2, 12)).toMatchObject({ pickNo: 258, drafts: 5 });
    expect(kickerRoom(kickerRoomHistory(four), 2, 12)).toMatchObject({ pickNo: 254, to: 258, drafts: 3 });
    // Fewer than three others: the weak class is read after all, rather than a kicker room of one or two startups.
    expect(KICKER_ROOM_MIN_STARTUPS).toBe(3);
    const thin = [of(2025, 254), of(weak, 310), of(weak, 320)];
    expect(kickerRoomHistory(thin)).toEqual(thin);
    // A startup kept before seasons were recorded stays in.
    expect(kickerRoomHistory([of(undefined, 240), ...four])).toHaveLength(4);
    expect(kickerRoomHistory([])).toEqual([]);
  });

  it("a startup of another size matches the same share of a round", () => {
    // Kicker 5 of 10 teams is kicker 6 of 12; pick 60 of 12 teams is pick 50 of 10.
    const h = [{ teams: 12, kickerPickNos: [10, 20, 30, 40, 50, 60, 70] }];
    expect(kickerRoom(h, 5, 10)).toMatchObject({ pickNo: 50, slot: "5.10" });
    // Between two kickers: kicker 1 of 10 is kicker 1.2 of 12, a fifth of the way from 10 to 20.
    expect(kickerRoom(h, 1, 10)?.pickNo).toBe(10);
  });
});
