import { describe, it, expect } from "vitest";
import { buildLeagueLineupStatus, type LeagueLineupStatusInput } from "@/lib/helpers/lineupStatus";
import { computeSuggestedLineup, type SuggestedLineupInput } from "@/lib/helpers/lineup";
import { INACTIVES_LEAD_MS } from "@/lib/helpers/lineupAvailability";
import type { SleeperPlayer } from "@/lib/types";

// The per-league lineup status behind the League Overview dot and the To-Do hub's lineup items
// (extracted from useAppState's leagueLineupStatus 10/14). It must stay one Lineup Coach run:
// swapCount / delta are exactly computeSuggestedLineup's, and the To-Do lists ride along.

const mk = (id: string, position: string, injury: string | null = null): SleeperPlayer =>
  ({ player_id: id, full_name: `Player ${id}`, position, team: "T", injury_status: injury } as SleeperPlayer);

// Week of Thu 2026-10-15 (US Eastern, UTC-4): TNF 8:15 PM ET, Sunday 1 PM ET and SNF 8:20 PM ET.
const THU = Date.parse("2026-10-16T00:15:00Z");
const SUN_EARLY = Date.parse("2026-10-18T17:00:00Z");
const SUN_LATE = Date.parse("2026-10-19T00:20:00Z");
const NOW = Date.parse("2026-10-15T12:00:00Z");

function input(
  players: Record<string, SleeperPlayer>,
  lineup: Partial<SuggestedLineupInput> & Pick<SuggestedLineupInput, "rosterPositions" | "starters" | "playerIds">,
  opts: {
    scores: Record<string, number>;
    kickoffs?: Record<string, number>;
    risky?: string[];
    asOf?: number | null;
  }
): LeagueLineupStatusInput {
  const kickoffs = opts.kickoffs ?? {};
  return {
    lineup: {
      players,
      scoreFn: (id) => opts.scores[id] ?? 0,
      hasKickoffData: false,
      isLockedFn: () => false,
      ...lineup,
    },
    upcomingKickoffFn: (id) => (kickoffs[id] != null && kickoffs[id] > NOW ? kickoffs[id] : null),
    scheduledKickoffFn: (id) => kickoffs[id] ?? null,
    isRiskFn: (id) => (opts.risky ?? []).includes(id),
    isUnavailableFn: (id) => !!players[id]?.injury_status && /out|doubtful|ir/i.test(players[id].injury_status ?? ""),
    asOf: opts.asOf ?? null,
  };
}

describe("buildLeagueLineupStatus — swaps", () => {
  const players = {
    rbOut: mk("rbOut", "RB", "Out"),
    rbThu: mk("rbThu", "RB"),
    wrSun: mk("wrSun", "WR"),
  };
  const statusInput = input(
    players,
    { rosterPositions: ["RB", "FLEX"], starters: ["rbOut", "wrSun"], playerIds: ["rbOut", "rbThu", "wrSun"] },
    { scores: { rbOut: 14, rbThu: 10, wrSun: 12 }, kickoffs: { rbOut: SUN_EARLY, rbThu: THU, wrSun: SUN_EARLY }, asOf: 123 }
  );

  it("lists each suggested swap with the first kickoff that locks it", () => {
    const status = buildLeagueLineupStatus(statusInput, NOW);
    expect(status.swaps).toEqual([{ slot: "RB", inId: "rbThu", outId: "rbOut", delta: 10, lockAt: THU }]);
    expect(status.asOf).toBe(123);
  });

  it("fills only the dead slots for a tanking team (R15a): every starter who plays stays, moved if a fill needs it", () => {
    // RB is Out; the healthy RB in FLEX has to move to RB so the bench WR can take FLEX. QB is on bye. TE is empty.
    // The full run would also start wrBig over the healthy wrSmall: not a fill.
    const more = {
      rbOut: mk("rbOut", "RB", "Out"), rbFlex: mk("rbFlex", "RB"), wrBench: mk("wrBench", "WR"),
      qbBye: mk("qbBye", "QB"), qb2: mk("qb2", "QB"), te1: mk("te1", "TE"), wrSmall: mk("wrSmall", "WR"), wrBig: mk("wrBig", "WR"),
    };
    const status = buildLeagueLineupStatus(input(
      more,
      {
        rosterPositions: ["QB", "RB", "WR", "TE", "FLEX"], starters: ["qbBye", "rbOut", "wrSmall", "0", "rbFlex"],
        playerIds: Object.keys(more),
        isByeFn: (id) => id === "qbBye",
      },
      { scores: { qbBye: 20, qb2: 15, rbOut: 14, rbFlex: 12, wrBench: 9, te1: 6, wrSmall: 5, wrBig: 11 } }
    ), NOW);
    expect(status.swaps.map((s) => s.inId)).toContain("wrBig");
    const fills = status.fillSwaps;
    expect(fills.map((s) => s.inId).sort()).toEqual(["qb2", "te1", "wrBig"]);
    // The gain is the new player's whole line: the benched are only the starters who won't play.
    expect(fills.every((s) => s.outId == null || ["qbBye", "rbOut"].includes(s.outId))).toBe(true);
    expect(Object.fromEntries(fills.map((s) => [s.inId, s.delta]))).toEqual({ qb2: 15, te1: 6, wrBig: 11 });
  });

  it("has no fills when every starter plays", () => {
    const status = buildLeagueLineupStatus({
      ...statusInput,
      lineup: { ...statusInput.lineup, starters: ["rbThu", "wrSun"] },
    }, NOW);
    expect(status.fillSwaps).toEqual([]);
  });

  it("keeps the dot's numbers exactly the Lineup Coach's", () => {
    const status = buildLeagueLineupStatus(statusInput, NOW);
    const coach = computeSuggestedLineup(statusInput.lineup, NOW);
    expect(status.swapCount).toBe(coach.swaps.length);
    expect(status.isOptimal).toBe(false);
    expect(status.delta).toBe(coach.suggestedLineupScore - coach.currentLineupScore);
  });

  it("prices the Thursday game's share of the change (T flag)", () => {
    const status = buildLeagueLineupStatus(statusInput, NOW);
    // Only the Thursday-game player is named; rbOut plays Sunday.
    expect(status.earlyLocks).toEqual([{ day: "Thu", stake: 10, moves: ["Player rbThu"] }]);
  });

  it("is optimal with nothing to list once the lineup matches", () => {
    const status = buildLeagueLineupStatus({
      ...statusInput,
      lineup: { ...statusInput.lineup, starters: ["rbThu", "wrSun"] },
    }, NOW);
    expect(status).toMatchObject({ isOptimal: true, swapCount: 0, swaps: [], earlyLocks: [], emptySlots: [] });
  });
});

describe("buildLeagueLineupStatus — early-game starters in FLEX", () => {
  // User, 11/12: Cam Skattebo plays Thursday from FLEX → the To-Do should say move him to RB.
  const players = { rbThu: mk("rbThu", "RB"), rbSnf: mk("rbSnf", "RB"), wrSun: mk("wrSun", "WR") };
  const kickoffs = { rbThu: THU, rbSnf: SUN_LATE, wrSun: SUN_EARLY };
  const flexInput = (starters: string[], over: Partial<SuggestedLineupInput> = {}) => input(
    players,
    {
      rosterPositions: ["RB", "WR", "FLEX"], starters, playerIds: ["rbThu", "rbSnf", "wrSun"],
      kickoffFn: (id) => kickoffs[id as keyof typeof kickoffs] ?? null, hasKickoffData: true, ...over,
    },
    { scores: { rbSnf: 15, rbThu: 10, wrSun: 9 }, kickoffs }
  );

  it("lists the move with his kickoff and day, and leaves the dot green (no points in it)", () => {
    const status = buildLeagueLineupStatus(flexInput(["rbSnf", "wrSun", "rbThu"]), NOW);
    expect(status.flexMoves).toEqual([
      { playerId: "rbThu", fromSlot: "FLEX", toSlot: "RB", swapWithId: "rbSnf", lockAt: THU, day: "Thu" },
    ]);
    expect(status).toMatchObject({ isOptimal: true, swapCount: 0, delta: 0, earlyLocks: [] });
  });

  it("lists nothing once he's at RB", () => {
    const status = buildLeagueLineupStatus(flexInput(["rbThu", "wrSun", "rbSnf"]), NOW);
    expect(status.flexMoves).toEqual([]);
  });

  it("lists nothing once his game has kicked off", () => {
    const status = buildLeagueLineupStatus(
      flexInput(["rbSnf", "wrSun", "rbThu"], { isLockedFn: (id) => id === "rbThu" }),
      THU + 60_000
    );
    expect(status.flexMoves).toEqual([]);
  });
});

describe("buildLeagueLineupStatus — Wednesday games", () => {
  // User, 11/25: "Like Thursday, Friday and Saturday games, add Wednesday games to the To-Do
  // list" — GB @ LAR, Wed Nov 25 8:00 PM EST, the night before Thanksgiving.
  const WED = Date.parse("2026-11-26T01:00:00Z");
  const THANKSGIVING = Date.parse("2026-11-26T17:30:00Z"); // Thu Nov 26, 12:30 PM EST
  const SUN = Date.parse("2026-11-29T18:00:00Z");
  const WED_MORNING = Date.parse("2026-11-25T15:00:00Z");

  it("prices the Wednesday game's share (W flag) ahead of Thursday's", () => {
    const players = {
      rbOut: mk("rbOut", "RB", "Out"), rbWed: mk("rbWed", "RB"),
      wrOut: mk("wrOut", "WR", "Out"), wrThu: mk("wrThu", "WR"),
    };
    const status = buildLeagueLineupStatus(input(
      players,
      { rosterPositions: ["RB", "WR"], starters: ["rbOut", "wrOut"], playerIds: ["rbOut", "rbWed", "wrOut", "wrThu"] },
      {
        scores: { rbOut: 14, rbWed: 10, wrOut: 12, wrThu: 8 },
        kickoffs: { rbOut: SUN, rbWed: WED, wrOut: SUN, wrThu: THANKSGIVING },
      }
    ), WED_MORNING);
    expect(status.earlyLocks).toEqual([
      { day: "Wed", stake: 10, moves: ["Player rbWed"] },
      { day: "Thu", stake: 8, moves: ["Player wrThu"] },
    ]);
    expect(status.swaps.find((s) => s.inId === "rbWed")?.lockAt).toBe(WED);
  });

  it("lists a Wednesday starter in FLEX as a move to his position", () => {
    const players = { rbWed: mk("rbWed", "RB"), rbSun: mk("rbSun", "RB"), wrSun: mk("wrSun", "WR") };
    const kickoffs = { rbWed: WED, rbSun: SUN, wrSun: SUN };
    const status = buildLeagueLineupStatus(input(
      players,
      {
        rosterPositions: ["RB", "WR", "FLEX"], starters: ["rbSun", "wrSun", "rbWed"], playerIds: ["rbWed", "rbSun", "wrSun"],
        kickoffFn: (id) => kickoffs[id as keyof typeof kickoffs] ?? null, hasKickoffData: true,
      },
      { scores: { rbSun: 15, rbWed: 10, wrSun: 9 }, kickoffs }
    ), WED_MORNING);
    expect(status.flexMoves).toEqual([
      { playerId: "rbWed", fromSlot: "FLEX", toSlot: "RB", swapWithId: "rbSun", lockAt: WED, day: "Wed" },
    ]);
  });
});

describe("buildLeagueLineupStatus — slots only a pickup can fill", () => {
  const players = {
    qbBye: mk("qbBye", "QB"),
    rbOut: mk("rbOut", "RB", "Out"),
    wrMarked: mk("wrMarked", "WR"),
    teLive: mk("teLive", "TE", "Out"),
  };

  it("flags a slot left with a bye, an out player, a marked-out player or no one; skips started games", () => {
    const status = buildLeagueLineupStatus(input(
      players,
      {
        rosterPositions: ["QB", "RB", "WR", "TE", "K"],
        starters: ["qbBye", "rbOut", "wrMarked", "teLive", "0"],
        playerIds: ["qbBye", "rbOut", "wrMarked", "teLive"],
        isByeFn: (id) => id === "qbBye",
        isExcludedFn: (id) => id === "wrMarked",
        // teLive's game has kicked off — past fixing.
        isLockedFn: (id) => id === "teLive",
      },
      { scores: { qbBye: 18, rbOut: 12, wrMarked: 9, teLive: 3 } }
    ), NOW);
    expect(status.emptySlots).toEqual([
      { slot: "QB", playerId: "qbBye", reason: "bye" },
      { slot: "RB", playerId: "rbOut", reason: "out" },
      { slot: "WR", playerId: "wrMarked", reason: "out" },
      { slot: "K", playerId: null, reason: "none" },
    ]);
  });

  it("doesn't flag a slot a healthy bench player can take (that's a swap)", () => {
    const status = buildLeagueLineupStatus(input(
      { ...players, rb2: mk("rb2", "RB") },
      { rosterPositions: ["RB"], starters: ["rbOut"], playerIds: ["rbOut", "rb2"] },
      { scores: { rbOut: 12, rb2: 6 } }
    ), NOW);
    expect(status.emptySlots).toEqual([]);
    expect(status.swaps.map((s) => s.inId)).toEqual(["rb2"]);
  });
});

describe("buildLeagueLineupStatus — late-game risks with no backup", () => {
  const players = {
    wrQ: mk("wrQ", "WR", "Questionable"),
    wrEarly: mk("wrEarly", "WR"),
    wrLate: mk("wrLate", "WR"),
  };
  const kickoffs = { wrQ: SUN_LATE, wrEarly: SUN_EARLY, wrLate: SUN_LATE };

  it("lists the risky starter with his inactive call and the last earlier-game swap", () => {
    const status = buildLeagueLineupStatus(input(
      players,
      { rosterPositions: ["WR"], starters: ["wrQ"], playerIds: ["wrQ", "wrEarly"] },
      { scores: { wrQ: 15, wrEarly: 8 }, kickoffs, risky: ["wrQ"] }
    ), NOW);
    expect(status.pivotRiskCount).toBe(1);
    expect(status.pivotRisks).toEqual([
      { slot: "WR", playerId: "wrQ", kickoffAt: SUN_LATE, decisionAt: SUN_LATE - INACTIVES_LEAD_MS, swapBy: SUN_EARLY },
    ]);
  });

  it("leaves him off when a later-game bench player can still go in", () => {
    const status = buildLeagueLineupStatus(input(
      players,
      { rosterPositions: ["WR"], starters: ["wrQ"], playerIds: ["wrQ", "wrEarly", "wrLate"] },
      { scores: { wrQ: 15, wrEarly: 8, wrLate: 6 }, kickoffs, risky: ["wrQ"] }
    ), NOW);
    expect(status.pivotRiskCount).toBe(0);
    expect(status.pivotRisks).toEqual([]);
  });
});
