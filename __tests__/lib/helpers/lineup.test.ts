import { describe, it, expect } from "vitest";
import type { LineupCoachRow, SleeperPlayer } from "@/lib/types";
import {
  FLEX_SLOT_POSITIONS,
  isFlexSlot,
  lineupSlotLabel,
  pickLineupSlots,
  seatLineup,
  getLineupSettings,
  getLineupSlotEligiblePositions,
  rebalanceLineupForKickoffWindows,
  computeSuggestedLineup,
  getEarlyLockStake,
  getFlexSlotMoves,
} from "@/lib/helpers/lineup";

// ── Constants ────────────────────────────────────────────────────────────────

describe("FLEX_SLOT_POSITIONS", () => {
  it("lists every flex type, narrowest first", () => {
    expect(FLEX_SLOT_POSITIONS).toEqual({
      REC_FLEX: ["WR", "TE"],
      WRRB_FLEX: ["RB", "WR"],
      FLEX: ["RB", "WR", "TE"],
      SUPER_FLEX: ["QB", "RB", "WR", "TE"],
    });
    expect(Object.keys(FLEX_SLOT_POSITIONS)).toEqual(["REC_FLEX", "WRRB_FLEX", "FLEX", "SUPER_FLEX"]);
  });

  it("isFlexSlot is true only for the four flex types", () => {
    ["FLEX", "REC_FLEX", "WRRB_FLEX", "SUPER_FLEX"].forEach((slot) => expect(isFlexSlot(slot)).toBe(true));
    ["QB", "RB", "WR", "TE", "K", "DEF", "BN", "IDP_FLEX", "constructor"].forEach((slot) => expect(isFlexSlot(slot)).toBe(false));
  });

  it("labels W/T, W/R and SFLEX; other slots as named", () => {
    expect(lineupSlotLabel("REC_FLEX")).toBe("W/T");
    expect(lineupSlotLabel("WRRB_FLEX")).toBe("W/R");
    expect(lineupSlotLabel("SUPER_FLEX")).toBe("SFLEX");
    expect(lineupSlotLabel("FLEX")).toBe("FLEX");
    expect(lineupSlotLabel("TE")).toBe("TE");
  });
});

// ── getLineupSettings ────────────────────────────────────────────────────────

describe("getLineupSettings", () => {
  it("returns empty string for null league", () => {
    expect(getLineupSettings(null)).toBe("");
  });

  it("returns empty string for undefined league", () => {
    expect(getLineupSettings(undefined)).toBe("");
  });

  it("returns empty string for league with no roster_positions", () => {
    expect(getLineupSettings({})).toBe("");
  });

  it("excludes BN, IR, and TAXI slots", () => {
    const league = { roster_positions: ["QB", "BN", "IR", "TAXI", "RB"] };
    expect(getLineupSettings(league)).toBe("QB 1 • RB 1");
  });

  it("formats a standard superflex lineup", () => {
    const league = {
      roster_positions: ["QB", "RB", "RB", "WR", "WR", "WR", "TE", "FLEX", "SUPER_FLEX", "BN", "BN", "BN"],
    };
    expect(getLineupSettings(league)).toBe("QB 1 • RB 2 • WR 3 • TE 1 • FLEX 1 • SFLEX 1");
  });

  it("abbreviates SUPER_FLEX as SFLEX", () => {
    const league = { roster_positions: ["SUPER_FLEX"] };
    expect(getLineupSettings(league)).toBe("SFLEX 1");
  });

  it("counts multiple slots of the same position", () => {
    const league = { roster_positions: ["RB", "RB", "RB"] };
    expect(getLineupSettings(league)).toBe("RB 3");
  });

  it("includes W/R and W/T slots", () => {
    const league = { roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "REC_FLEX", "WRRB_FLEX", "SUPER_FLEX"] };
    expect(getLineupSettings(league)).toBe("QB 1 • RB 1 • WR 1 • TE 1 • FLEX 1 • W/R 1 • W/T 1 • SFLEX 1");
  });
});

// ── getLineupSlotEligiblePositions ───────────────────────────────────────────

describe("getLineupSlotEligiblePositions", () => {
  it("returns RB/WR/TE for FLEX and all four for SUPER_FLEX", () => {
    expect(getLineupSlotEligiblePositions("FLEX")).toEqual(["RB", "WR", "TE"]);
    expect(getLineupSlotEligiblePositions("SUPER_FLEX")).toEqual(["QB", "RB", "WR", "TE"]);
  });

  it("returns WR/TE for W/T (REC_FLEX) and RB/WR for W/R (WRRB_FLEX)", () => {
    expect(getLineupSlotEligiblePositions("REC_FLEX")).toEqual(["WR", "TE"]);
    expect(getLineupSlotEligiblePositions("WRRB_FLEX")).toEqual(["RB", "WR"]);
  });

  it("returns a single-element array for a positional slot", () => {
    expect(getLineupSlotEligiblePositions("QB")).toEqual(["QB"]);
    expect(getLineupSlotEligiblePositions("RB")).toEqual(["RB"]);
    expect(getLineupSlotEligiblePositions("WR")).toEqual(["WR"]);
    expect(getLineupSlotEligiblePositions("TE")).toEqual(["TE"]);
  });
});

// ── pickLineupSlots / seatLineup ─────────────────────────────────────────────

describe("pickLineupSlots", () => {
  type C = { id: string; pos: string };
  const pos = (c: C) => c.pos;
  const ids = (slots: string[], cands: C[]) =>
    pickLineupSlots(slots, cands, pos).map((i) => (i >= 0 ? cands[i].id : null));
  const chosenIds = (slots: string[], cands: C[]) =>
    new Set(pickLineupSlots(slots, cands, pos).filter((i) => i >= 0).map((i) => cands[i].id));

  it("fills W/T and W/R together where narrowest-first can't (one WR, one RB, no TE)", () => {
    // Narrowest-first by roster order would put the WR in W/R and leave W/T empty.
    const cands = [{ id: "wr", pos: "WR" }, { id: "rb", pos: "RB" }];
    expect(ids(["WRRB_FLEX", "REC_FLEX"], cands)).toEqual(["rb", "wr"]);
  });

  it("fills W/R and W/T the other way round too (one WR, one TE, no RB)", () => {
    const cands = [{ id: "wr", pos: "WR" }, { id: "te", pos: "TE" }];
    expect(chosenIds(["REC_FLEX", "WRRB_FLEX"], cands)).toEqual(new Set(["wr", "te"]));
  });

  it("keeps the best players: a worse player never takes a better one's place", () => {
    const cands = [
      { id: "wr1", pos: "WR" }, { id: "te1", pos: "TE" }, { id: "rb1", pos: "RB" },
      { id: "wr2", pos: "WR" }, { id: "rb2", pos: "RB" },
    ];
    // Slots: WR, TE, W/T, W/R. Best four that fit: wr1 (WR), te1 (TE), wr2 (W/T), rb1 (W/R).
    expect(chosenIds(["WR", "TE", "REC_FLEX", "WRRB_FLEX"], cands)).toEqual(new Set(["wr1", "te1", "rb1", "wr2"]));
  });

  it("leaves slots no one fits empty and skips players who fit nowhere", () => {
    const cands = [{ id: "k", pos: "K" }, { id: "qb", pos: "QB" }];
    expect(ids(["QB", "TE"], cands)).toEqual(["qb", null]);
  });

  it("puts a QB in SUPER_FLEX only after the RB/WR/TE flex needs are met", () => {
    const cands = [
      { id: "qb1", pos: "QB" }, { id: "rb1", pos: "RB" }, { id: "qb2", pos: "QB" }, { id: "rb2", pos: "RB" },
    ];
    // SUPER_FLEX listed before FLEX: the old roster-order fill put rb2 in SF and left FLEX empty-handed.
    expect(chosenIds(["QB", "RB", "SUPER_FLEX", "FLEX"], cands)).toEqual(new Set(["qb1", "rb1", "qb2", "rb2"]));
  });
});

describe("seatLineup", () => {
  type C = { id: string; pos: string };
  const pos = (c: C) => c.pos;
  it("puts each position's best in its own slot and the rest in the flexes", () => {
    const chosen = [{ id: "rb1", pos: "RB" }, { id: "wr1", pos: "WR" }, { id: "rb2", pos: "RB" }, { id: "te1", pos: "TE" }];
    const seated = seatLineup(["FLEX", "RB", "WR", "TE"], chosen, pos).map((c) => c?.id ?? null);
    expect(seated).toEqual(["rb2", "rb1", "wr1", "te1"]);
  });

  it("seats W/T and W/R so everyone fits", () => {
    const chosen = [{ id: "wr", pos: "WR" }, { id: "rb", pos: "RB" }];
    expect(seatLineup(["WRRB_FLEX", "REC_FLEX"], chosen, pos).map((c) => c?.id ?? null)).toEqual(["rb", "wr"]);
  });
});

// ── rebalanceLineupForKickoffWindows ─────────────────────────────────────────

// Build a minimal LineupCoachRow for testing
const makeRow = (
  slot: string,
  position: string | null,
  kickoffAt: number | null,
  id = "p1"
): LineupCoachRow => ({
  slot,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  player: position ? ({ player_id: id, position } as any) : null,
  score: 0,
  kickoffAt,
});

describe("rebalanceLineupForKickoffWindows", () => {
  it("returns the original lineup unchanged when hasKickoffData is false", () => {
    const lineup = [makeRow("RB", "RB", 1000), makeRow("FLEX", "RB", 800, "p2")];
    const result = rebalanceLineupForKickoffWindows(lineup, false);
    expect(result).toBe(lineup);
  });

  it("swaps RB into locked slot when FLEX RB has an earlier kickoff", () => {
    // Locked RB slot at 14:00, FLEX RB at 13:00 → FLEX moves to locked
    const locked = makeRow("RB", "RB", 1400, "late");
    const flex   = makeRow("FLEX", "RB", 1300, "early");
    const result = rebalanceLineupForKickoffWindows([locked, flex], true);

    expect(result[0].slot).toBe("RB");
    expect(result[0].player?.player_id).toBe("early");
    expect(result[1].slot).toBe("FLEX");
    expect(result[1].player?.player_id).toBe("late");
  });

  it("swaps a WR into the WR slot from W/T when the W/T WR plays earlier", () => {
    const locked = makeRow("WR", "WR", 1400, "late");
    const flex   = makeRow("REC_FLEX", "WR", 1300, "early");
    const result = rebalanceLineupForKickoffWindows([locked, flex], true);
    expect(result[0].player?.player_id).toBe("early");
    expect(result[1].slot).toBe("REC_FLEX");
    expect(result[1].player?.player_id).toBe("late");
  });

  it("never moves an RB into W/T (WR/TE only)", () => {
    const locked = makeRow("RB", "RB", 1400, "late");
    const flex   = makeRow("REC_FLEX", "RB", 1300, "early");
    const result = rebalanceLineupForKickoffWindows([locked, flex], true);
    expect(result[0].player?.player_id).toBe("late");
    expect(result[1].player?.player_id).toBe("early");
  });

  it("does not swap when locked slot has an earlier kickoff", () => {
    const locked = makeRow("RB", "RB", 1300, "early");
    const flex   = makeRow("FLEX", "RB", 1400, "late");
    const result = rebalanceLineupForKickoffWindows([locked, flex], true);

    expect(result[0].player?.player_id).toBe("early");
    expect(result[1].player?.player_id).toBe("late");
  });

  it("does not swap when kickoffs are equal", () => {
    const locked = makeRow("RB", "RB", 1300, "a");
    const flex   = makeRow("FLEX", "RB", 1300, "b");
    const result = rebalanceLineupForKickoffWindows([locked, flex], true);

    expect(result[0].player?.player_id).toBe("a");
    expect(result[1].player?.player_id).toBe("b");
  });

  it("does not swap FLEX player into wrong positional slot (WR in RB slot)", () => {
    const locked = makeRow("RB", "RB", 1400, "rb");
    const flex   = makeRow("FLEX", "WR", 1300, "wr");
    const result = rebalanceLineupForKickoffWindows([locked, flex], true);

    // WR is not eligible for the RB locked slot
    expect(result[0].player?.player_id).toBe("rb");
    expect(result[1].player?.player_id).toBe("wr");
  });

  it("swaps QB into SUPER_FLEX from locked QB slot", () => {
    // SUPER_FLEX has an RB, locked QB has a later kickoff than a QB in SUPER_FLEX
    // Actually: try to move an earlier-kicking QB (in SUPER_FLEX) into the locked QB slot
    const lockedQB  = makeRow("QB", "QB", 1400, "lateQB");
    const superFlex = makeRow("SUPER_FLEX", "QB", 1300, "earlyQB");
    const result    = rebalanceLineupForKickoffWindows([lockedQB, superFlex], true);

    expect(result[0].slot).toBe("QB");
    expect(result[0].player?.player_id).toBe("earlyQB");
    expect(result[1].slot).toBe("SUPER_FLEX");
    expect(result[1].player?.player_id).toBe("lateQB");
  });

  it("treats null kickoffAt as last priority (MAX_SAFE_INTEGER)", () => {
    // Locked RB has null kickoffAt → treated as very late → FLEX RB with real kickoff should swap in
    const locked = makeRow("RB", "RB", null, "nullKickoff");
    const flex   = makeRow("FLEX", "RB", 1300, "realKickoff");
    const result = rebalanceLineupForKickoffWindows([locked, flex], true);

    expect(result[0].player?.player_id).toBe("realKickoff");
    expect(result[1].player?.player_id).toBe("nullKickoff");
  });

  it("returns a new array (does not mutate the input)", () => {
    const lineup = [makeRow("RB", "RB", 1400, "a"), makeRow("FLEX", "RB", 1300, "b")];
    const result = rebalanceLineupForKickoffWindows(lineup, true);
    expect(result).not.toBe(lineup);
  });

  it("with 2 locked RB slots and 2 FLEX RBs, assigns the earliest FLEX kickoff to each locked slot without duplicating or dropping a player", () => {
    // Regression test: flexIndexes used to be computed once before the
    // lockedIndexes loop, so every locked slot re-selected the SAME
    // earliest-kickoff FLEX candidate instead of the next-best one —
    // duplicating that player into two slots and silently dropping another.
    const rb1  = makeRow("RB", "RB", 1300, "rb1-late-ish");   // 1:00pm
    const rb2  = makeRow("RB", "RB", 1600, "rb2-latest");     // 4:00pm
    const flex1 = makeRow("FLEX", "RB", 900,  "flex1-earliest");  // 9:00am
    const flex2 = makeRow("FLEX", "RB", 1000, "flex2-early");     // 10:00am

    const result = rebalanceLineupForKickoffWindows([rb1, rb2, flex1, flex2], true);

    // Every original player must still appear exactly once.
    const ids = result.map((r) => r.player?.player_id).sort();
    expect(ids).toEqual(["flex1-earliest", "flex2-early", "rb1-late-ish", "rb2-latest"].sort());

    const bySlot = (slot: string) => result.filter((r) => r.slot === slot).map((r) => r.player?.player_id);
    // The earliest FLEX RB (flex1) fills the first locked RB slot...
    expect(bySlot("RB")).toContain("flex1-earliest");
    // ...and the next-earliest (flex2) fills the SECOND locked RB slot,
    // not a repeat of flex1.
    expect(bySlot("RB")).toContain("flex2-early");
    expect(bySlot("RB")).not.toContain("rb1-late-ish");
    expect(bySlot("RB")).not.toContain("rb2-latest");
    // The two bumped locked players land in the vacated FLEX slots.
    expect(bySlot("FLEX").sort()).toEqual(["rb1-late-ish", "rb2-latest"].sort());
  });
});

// ── computeSuggestedLineup ───────────────────────────────────────────────────

const mkPlayer = (id: string, position: string): SleeperPlayer =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ({ player_id: id, position, full_name: id } as any);

describe("computeSuggestedLineup", () => {
  const players: Record<string, SleeperPlayer> = {
    qb1: mkPlayer("qb1", "QB"),
    rb1: mkPlayer("rb1", "RB"),
    rb2: mkPlayer("rb2", "RB"),
    wr1: mkPlayer("wr1", "WR"),
  };
  const scores: Record<string, number> = { qb1: 20, rb1: 10, rb2: 15, wr1: 8 };
  const scoreFn = (id: string) => scores[id] ?? 0;

  it("fills each slot with the best-scoring eligible player", () => {
    const result = computeSuggestedLineup({
      rosterPositions: ["QB", "RB", "FLEX"],
      starters: ["qb1", "rb1", "wr1"],
      playerIds: ["qb1", "rb1", "rb2", "wr1"],
      players,
      scoreFn,
      hasKickoffData: false,
    });
    // RB slot takes the better RB (rb2, 15 > rb1, 10); FLEX takes the next-best
    // eligible leftover (rb1, 10 > wr1, 8).
    expect(result.lineup.find((r) => r.slot === "RB")?.player?.player_id).toBe("rb2");
    expect(result.lineup.find((r) => r.slot === "FLEX")?.player?.player_id).toBe("rb1");
  });

  it("fills W/T and W/R slots (they were left empty before 11/29)", () => {
    const wtPlayers: Record<string, SleeperPlayer> = {
      wr1: mkPlayer("wr1", "WR"), wr2: mkPlayer("wr2", "WR"), te1: mkPlayer("te1", "TE"), rb1: mkPlayer("rb1", "RB"),
    };
    const wtScores: Record<string, number> = { wr1: 18, wr2: 12, te1: 9, rb1: 7 };
    const result = computeSuggestedLineup({
      rosterPositions: ["WR", "REC_FLEX", "WRRB_FLEX", "TE"],
      starters: ["wr1", "te1", "rb1", ""],
      playerIds: ["wr1", "wr2", "te1", "rb1"],
      players: wtPlayers,
      scoreFn: (id) => wtScores[id] ?? 0,
      hasKickoffData: false,
    });
    // WR wr1; TE te1 (its own slot); W/T and W/R share wr2 and rb1: wr2 in W/T, rb1 in W/R.
    expect(result.lineup.map((r) => r.player?.player_id ?? null)).toEqual(["wr1", "wr2", "rb1", "te1"]);
    expect(result.suggestedLineupScore).toBe(46);
  });

  it("reports zero swaps when current starters already match the suggestion", () => {
    // Best lineup here is qb1/rb2/rb1 (RB then FLEX) — set starters to match.
    const result = computeSuggestedLineup({
      rosterPositions: ["QB", "RB", "FLEX"],
      starters: ["qb1", "rb2", "rb1"],
      playerIds: ["qb1", "rb1", "rb2", "wr1"],
      players,
      scoreFn,
      hasKickoffData: false,
    });
    expect(result.swaps).toHaveLength(0);
    expect(result.currentLineupScore).toBe(result.suggestedLineupScore);
  });

  it("reports a swap when a bench player outscores a starter", () => {
    // rb1 (10) is starting at RB while rb2 (15) sits on the bench.
    const result = computeSuggestedLineup({
      rosterPositions: ["QB", "RB"],
      starters: ["qb1", "rb1"],
      playerIds: ["qb1", "rb1", "rb2"],
      players,
      scoreFn,
      hasKickoffData: false,
    });
    expect(result.swaps).toHaveLength(1);
    expect(result.swaps[0]).toMatchObject({ slot: "RB", delta: 5 });
    expect(result.swaps[0].suggested.player_id).toBe("rb2");
    expect(result.swaps[0].current?.player_id).toBe("rb1");
  });

  it("ranks fill order by rankScoreFn while displaying scoreFn's value", () => {
    // rankScoreFn flips the RB ranking (rb1 "ceiling" > rb2), but the score
    // shown for whoever gets picked must still come from scoreFn.
    const rankScoreFn = (id: string) => (id === "rb1" ? 99 : scoreFn(id));
    const result = computeSuggestedLineup({
      rosterPositions: ["RB"],
      starters: ["rb2"],
      playerIds: ["rb1", "rb2"],
      players,
      scoreFn,
      rankScoreFn,
      hasKickoffData: false,
    });
    const rbRow = result.lineup.find((r) => r.slot === "RB");
    expect(rbRow?.player?.player_id).toBe("rb1");
    expect(rbRow?.score).toBe(scores.rb1); // displayed score is scoreFn's, not rankScoreFn's
  });

  it("handles an empty roster without throwing", () => {
    const result = computeSuggestedLineup({
      rosterPositions: ["QB", "RB"],
      starters: [],
      playerIds: [],
      players: {},
      scoreFn: () => 0,
      hasKickoffData: false,
    });
    expect(result.lineup.every((r) => r.player === null)).toBe(true);
    expect(result.swaps).toHaveLength(0);
    expect(result.currentLineupScore).toBe(0);
    expect(result.suggestedLineupScore).toBe(0);
  });

  // A player's roster slot locks at their own kickoff (Sleeper rule) — a
  // bench player whose game has already started can no longer be added to
  // the lineup, so the coach must not suggest them even if they outscore
  // the current starter.
  it("never suggests a bench player whose game has already kicked off", () => {
    const now = 2_000;
    const kickoffAt: Record<string, number> = { rb1: 1_000, rb2: 1_000 }; // both already started
    const result = computeSuggestedLineup(
      {
        rosterPositions: ["QB", "RB"],
        starters: ["qb1", "rb1"],
        playerIds: ["qb1", "rb1", "rb2"],
        players,
        scoreFn,
        kickoffFn: (id) => kickoffAt[id] ?? null,
        hasKickoffData: true,
      },
      now
    );
    // rb2 (15) outscores rb1 (10) but has already kicked off and isn't
    // currently starting, so it must stay benched — no swap suggested.
    expect(result.swaps).toHaveLength(0);
    expect(result.lineup.find((r) => r.slot === "RB")?.player?.player_id).toBe("rb1");
  });

  it("still allows a bench player whose game has not started yet to be suggested", () => {
    const now = 2_000;
    const kickoffAt: Record<string, number> = { rb2: 3_000 }; // kicks off in the future
    const result = computeSuggestedLineup(
      {
        rosterPositions: ["QB", "RB"],
        starters: ["qb1", "rb1"],
        playerIds: ["qb1", "rb1", "rb2"],
        players,
        scoreFn,
        kickoffFn: (id) => kickoffAt[id] ?? null,
        hasKickoffData: true,
      },
      now
    );
    expect(result.swaps).toHaveLength(1);
    expect(result.swaps[0].suggested.player_id).toBe("rb2");
  });

  it("uses isLockedFn (real per-team game state) over the kickoff-timestamp heuristic when both are provided", () => {
    // No kickoff timestamp data at all (projection sources don't reliably
    // populate it — see lib/helpers/gameday.ts's resolveGameState comment),
    // but isLockedFn — backed by the real NFL scoreboard — says rb2 has
    // already played. The coach must still respect that and leave rb1 in place.
    const result = computeSuggestedLineup({
      rosterPositions: ["QB", "RB"],
      starters: ["qb1", "rb1"],
      playerIds: ["qb1", "rb1", "rb2"],
      players,
      scoreFn,
      hasKickoffData: false, // no kickoff timestamps available
      isLockedFn: (id) => id === "rb2",
    });
    expect(result.swaps).toHaveLength(0);
    expect(result.lineup.find((r) => r.slot === "RB")?.player?.player_id).toBe("rb1");
  });

  it("still allows a swap when isLockedFn says the candidate's game hasn't started", () => {
    const result = computeSuggestedLineup({
      rosterPositions: ["QB", "RB"],
      starters: ["qb1", "rb1"],
      playerIds: ["qb1", "rb1", "rb2"],
      players,
      scoreFn,
      hasKickoffData: false,
      isLockedFn: () => false,
    });
    expect(result.swaps).toHaveLength(1);
    expect(result.swaps[0].suggested.player_id).toBe("rb2");
  });

  it("keeps an already-started player in place when they're already the starter", () => {
    const now = 2_000;
    const kickoffAt: Record<string, number> = { rb1: 1_000 }; // already started, but already starting
    const result = computeSuggestedLineup(
      {
        rosterPositions: ["RB"],
        starters: ["rb1"],
        playerIds: ["rb1"],
        players,
        scoreFn,
        kickoffFn: (id) => kickoffAt[id] ?? null,
        hasKickoffData: true,
      },
      now
    );
    expect(result.lineup.find((r) => r.slot === "RB")?.player?.player_id).toBe("rb1");
    expect(result.swaps).toHaveLength(0);
  });

  // A starter whose own game has already started can't be benched even if a
  // bench player now projects higher — Sleeper doesn't allow moving anyone
  // out of a slot once their game is live, and the real-world result of
  // rb1's game can't be undone by a better rb2 projection.
  it("never benches a starter whose game has already started, even for a higher-scoring bench player", () => {
    const now = 2_000;
    const kickoffAt: Record<string, number> = { rb1: 1_000 }; // starter already played
    const result = computeSuggestedLineup(
      {
        rosterPositions: ["QB", "RB"],
        starters: ["qb1", "rb1"],
        playerIds: ["qb1", "rb1", "rb2"],
        players,
        scoreFn, // rb2 (15) outscores rb1 (10)
        kickoffFn: (id) => kickoffAt[id] ?? null,
        hasKickoffData: true,
      },
      now
    );
    expect(result.lineup.find((r) => r.slot === "RB")?.player?.player_id).toBe("rb1");
    expect(result.swaps).toHaveLength(0);
  });

  it("locks a starter to their exact current slot via isLockedFn, not just 'still a starter somewhere'", () => {
    // rb1 is locked in the RB slot; rb2 (bench, unlocked, higher score) must
    // not bump rb1 to FLEX or anywhere else — rb1 stays at RB, rb2 fills FLEX.
    const result = computeSuggestedLineup({
      rosterPositions: ["RB", "FLEX"],
      starters: ["rb1", ""],
      playerIds: ["rb1", "rb2"],
      players,
      scoreFn,
      hasKickoffData: false,
      isLockedFn: (id) => id === "rb1",
    });
    expect(result.lineup.find((r) => r.slot === "RB")?.player?.player_id).toBe("rb1");
    expect(result.lineup.find((r) => r.slot === "FLEX")?.player?.player_id).toBe("rb2");
  });

  // A locked player is only added to `used` when the fill loop reaches their
  // OWN pinned slot index — if an EARLIER slot in rosterPositions order is
  // also eligible for them, nothing stopped them from being picked there
  // too (isLockedOut deliberately exempts already-starting players), so
  // they could end up in two lineup rows at once and inflate
  // suggestedLineupScore without ever registering as a swap (they're
  // already a current starter either way).
  it("does not double-place a locked starter into an earlier-processed slot before their own pinned slot is reached", () => {
    // rb2 (score 15) is locked at RB (index 1). FLEX (index 0) is processed
    // first and, unfixed, would greedily pick rb2 over rb1 (score 10) since
    // nothing yet excludes him — leaving rb2 in both FLEX and RB, and rb1
    // benched despite being the only other eligible player.
    const result = computeSuggestedLineup({
      rosterPositions: ["FLEX", "RB"],
      starters: ["", "rb2"],
      playerIds: ["rb1", "rb2"],
      players,
      scoreFn,
      hasKickoffData: false,
      isLockedFn: (id) => id === "rb2",
    });
    expect(result.lineup.find((r) => r.slot === "RB")?.player?.player_id).toBe("rb2");
    expect(result.lineup.find((r) => r.slot === "FLEX")?.player?.player_id).toBe("rb1");
    const rb2Count = result.lineup.filter((r) => r.player?.player_id === "rb2").length;
    expect(rb2Count).toBe(1);
  });

  // Injury tags: Out / IR / Doubtful should never be recommended over a
  // healthy eligible player, even when a stale projection still ranks them
  // higher — the coach should suggest swapping them out.
  it("does not recommend a bench player tagged Out over a healthy lower-scoring starter", () => {
    const injuredPlayers: Record<string, SleeperPlayer> = {
      ...players,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      rb2: { ...players.rb2, injury_status: "Out" } as any,
    };
    const result = computeSuggestedLineup({
      rosterPositions: ["QB", "RB"],
      starters: ["qb1", "rb1"],
      playerIds: ["qb1", "rb1", "rb2"],
      players: injuredPlayers,
      scoreFn, // rb2 (15) would normally outscore rb1 (10)
      hasKickoffData: false,
    });
    expect(result.lineup.find((r) => r.slot === "RB")?.player?.player_id).toBe("rb1");
    expect(result.swaps).toHaveLength(0);
  });

  it.each(["IR", "Doubtful"])(
    "does not recommend a bench player tagged %s over a healthy lower-scoring starter",
    (tag) => {
      const injuredPlayers: Record<string, SleeperPlayer> = {
        ...players,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        rb2: { ...players.rb2, injury_status: tag } as any,
      };
      const result = computeSuggestedLineup({
        rosterPositions: ["QB", "RB"],
        starters: ["qb1", "rb1"],
        playerIds: ["qb1", "rb1", "rb2"],
        players: injuredPlayers,
        scoreFn,
        hasKickoffData: false,
      });
      expect(result.lineup.find((r) => r.slot === "RB")?.player?.player_id).toBe("rb1");
    }
  );

  it("still recommends a Questionable player (not gated) over a lower-scoring alternative", () => {
    const questionablePlayers: Record<string, SleeperPlayer> = {
      ...players,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      rb2: { ...players.rb2, injury_status: "Questionable" } as any,
    };
    const result = computeSuggestedLineup({
      rosterPositions: ["QB", "RB"],
      starters: ["qb1", "rb1"],
      playerIds: ["qb1", "rb1", "rb2"],
      players: questionablePlayers,
      scoreFn,
      hasKickoffData: false,
    });
    expect(result.lineup.find((r) => r.slot === "RB")?.player?.player_id).toBe("rb2");
    expect(result.swaps).toHaveLength(1);
  });

  it("falls back to an injury-tagged player rather than leaving a slot empty when no healthy alternative exists", () => {
    const injuredPlayers: Record<string, SleeperPlayer> = {
      ...players,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      rb1: { ...players.rb1, injury_status: "Out" } as any,
    };
    const result = computeSuggestedLineup({
      rosterPositions: ["RB"],
      starters: ["rb1"],
      playerIds: ["rb1"], // rb1 is the only RB-eligible player on the roster
      players: injuredPlayers,
      scoreFn,
      hasKickoffData: false,
    });
    expect(result.lineup.find((r) => r.slot === "RB")?.player?.player_id).toBe("rb1");
  });

  // isExcludedFn: the user's "Out this week" call or an ESPN "unlikely to
  // play" note — treated exactly like an Out tag.
  it("benches a starter that isExcludedFn rules out, even with no injury tag", () => {
    const result = computeSuggestedLineup({
      rosterPositions: ["QB", "RB"],
      starters: ["qb1", "rb2"],
      playerIds: ["qb1", "rb1", "rb2"],
      players,
      scoreFn, // rb2 (15) outscores rb1 (10) — only the exclusion moves him
      hasKickoffData: false,
      isExcludedFn: (id) => id === "rb2",
    });
    expect(result.lineup.find((r) => r.slot === "RB")?.player?.player_id).toBe("rb1");
    expect(result.swaps).toHaveLength(1);
    expect(result.swaps[0].current?.player_id).toBe("rb2");
  });

  it("counts an excluded starter as 0 so the swap reads as a gain, not a loss", () => {
    // rb2 still projects 15 (the projection doesn't zero out when the news
    // breaks), but he won't play — swapping in rb1 (10) is worth +10, not −5.
    const result = computeSuggestedLineup({
      rosterPositions: ["RB"],
      starters: ["rb2"],
      playerIds: ["rb1", "rb2"],
      players,
      scoreFn,
      hasKickoffData: false,
      isExcludedFn: (id) => id === "rb2",
    });
    expect(result.currentLineupScore).toBe(0);
    expect(result.suggestedLineupScore).toBe(10);
    expect(result.swaps[0].delta).toBe(10);
  });

  it("falls back to an excluded player rather than leaving a slot empty", () => {
    const result = computeSuggestedLineup({
      rosterPositions: ["RB"],
      starters: ["rb1"],
      playerIds: ["rb1"],
      players,
      scoreFn,
      hasKickoffData: false,
      isExcludedFn: () => true,
    });
    expect(result.lineup[0].player?.player_id).toBe("rb1");
  });

  it("never moves an excluded starter whose game has already started", () => {
    const result = computeSuggestedLineup({
      rosterPositions: ["RB"],
      starters: ["rb2"],
      playerIds: ["rb1", "rb2"],
      players,
      scoreFn,
      hasKickoffData: false,
      isLockedFn: (id) => id === "rb2",
      isExcludedFn: (id) => id === "rb2",
    });
    expect(result.lineup[0].player?.player_id).toBe("rb2");
    expect(result.swaps).toHaveLength(0);
  });

  // isByeFn: the player's team has no game this week.
  it("benches a starter on bye for a bench player who plays, counting the bye as 0", () => {
    // rb2's 15 stands in for a stale projection; on bye he scores nothing.
    const result = computeSuggestedLineup({
      rosterPositions: ["RB"],
      starters: ["rb2"],
      playerIds: ["rb1", "rb2"],
      players,
      scoreFn,
      hasKickoffData: false,
      isByeFn: (id) => id === "rb2",
    });
    expect(result.lineup[0].player?.player_id).toBe("rb1");
    expect(result.currentLineupScore).toBe(0);
    expect(result.swaps).toHaveLength(1);
    expect(result.swaps[0]).toMatchObject({ slot: "RB", delta: 10 });
    expect(result.swaps[0].current?.player_id).toBe("rb2");
  });

  it("starts a player with no projection over one on bye", () => {
    const result = computeSuggestedLineup({
      rosterPositions: ["FLEX"],
      starters: ["rb2"],
      playerIds: ["rb2", "te0"],
      players: { ...players, te0: mkPlayer("te0", "TE") }, // te0 has no score
      scoreFn,
      hasKickoffData: false,
      isByeFn: (id) => id === "rb2",
    });
    expect(result.lineup[0].player?.player_id).toBe("te0");
  });

  it("starts an injury-tagged player over one on bye, since he might still play", () => {
    const result = computeSuggestedLineup({
      rosterPositions: ["RB"],
      starters: ["rb2"],
      playerIds: ["rb1", "rb2"],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      players: { ...players, rb1: { ...players.rb1, injury_status: "Doubtful" } as any },
      scoreFn,
      hasKickoffData: false,
      isByeFn: (id) => id === "rb2",
    });
    expect(result.lineup[0].player?.player_id).toBe("rb1");
  });

  it("falls back to a player on bye rather than leaving a slot empty", () => {
    const result = computeSuggestedLineup({
      rosterPositions: ["RB"],
      starters: ["rb2"],
      playerIds: ["rb2"],
      players,
      scoreFn,
      hasKickoffData: false,
      isByeFn: () => true,
    });
    expect(result.lineup[0].player?.player_id).toBe("rb2");
    expect(result.swaps).toHaveLength(0);
  });
});

describe("getEarlyLockStake", () => {
  // thu* play Thursday night (not started yet); sun* play Sunday.
  const players: Record<string, SleeperPlayer> = {
    thuRb: mkPlayer("thuRb", "RB"),
    thuWr: mkPlayer("thuWr", "WR"),
    sunRb: mkPlayer("sunRb", "RB"),
    sunWr: mkPlayer("sunWr", "WR"),
  };
  const scores: Record<string, number> = { thuRb: 15, thuWr: 12, sunRb: 9, sunWr: 5 };
  const scoreFn = (id: string) => scores[id] ?? 0;
  const isThursday = (id: string) => id.startsWith("thu");

  it("prices a benched Thursday player who should start", () => {
    const stake = getEarlyLockStake(
      { rosterPositions: ["RB"], starters: ["sunRb"], playerIds: ["sunRb", "thuRb"], players, scoreFn, hasKickoffData: false },
      isThursday
    );
    expect(stake.points).toBe(6); // thuRb 15 vs sunRb 9, lost once Thursday locks
    expect(stake.moves.map((p) => p.player_id)).toEqual(["thuRb"]);
  });

  it("prices an out Thursday starter at his replacement's full score, not his stale projection", () => {
    // Held in place he'd score 0 (he won't play), so leaving him in costs sunRb's 9.
    const stake = getEarlyLockStake(
      {
        rosterPositions: ["RB"], starters: ["thuRb"], playerIds: ["thuRb", "sunRb"], players, scoreFn,
        hasKickoffData: false, isExcludedFn: (id) => id === "thuRb",
      },
      isThursday
    );
    expect(stake.points).toBe(9);
    expect(stake.moves.map((p) => p.player_id)).toEqual(["thuRb"]);
  });

  it("flags a Thursday player who has to change slots to make room", () => {
    // Best: thuWr at WR, sunRb at FLEX (21). Held at FLEX, thuWr leaves WR to sunWr (17).
    const stake = getEarlyLockStake(
      {
        rosterPositions: ["WR", "FLEX"], starters: ["sunWr", "thuWr"], playerIds: ["sunWr", "thuWr", "sunRb"],
        players, scoreFn, hasKickoffData: false,
      },
      isThursday
    );
    expect(stake.points).toBe(4);
    expect(stake.moves.map((p) => p.player_id)).toEqual(["thuWr"]);
  });

  it("is 0 when the suggested change only touches Sunday players", () => {
    // sunRb should start over a 2-point RB, but the Thursday WR stays put either way.
    const stake = getEarlyLockStake(
      {
        rosterPositions: ["RB", "WR"], starters: ["rb1", "thuWr"], playerIds: ["rb1", "thuWr", "sunRb"],
        players: { ...players, rb1: mkPlayer("rb1", "RB") }, scoreFn: (id) => (id === "rb1" ? 2 : scoreFn(id)),
        hasKickoffData: false,
      },
      isThursday
    );
    expect(stake).toEqual({ points: 0, moves: [] });
  });

  it("is 0 with no Thursday player on the roster", () => {
    const stake = getEarlyLockStake(
      { rosterPositions: ["RB"], starters: ["sunRb"], playerIds: ["sunRb"], players, scoreFn, hasKickoffData: false },
      isThursday
    );
    expect(stake).toEqual({ points: 0, moves: [] });
  });
});

describe("getFlexSlotMoves", () => {
  // User, 11/12: a Thursday starter in FLEX should move to his position so the flex holds a later
  // game ("Change Cam Skattebo to a RB spot"). Kickoffs are plain numbers: Thu < Sun 1pm < SNF.
  const THU = 100;
  const SUN_EARLY = 200;
  const SUN_LATE = 300;
  const players: Record<string, SleeperPlayer> = {
    thuRb: mkPlayer("thuRb", "RB"),
    sunRb: mkPlayer("sunRb", "RB"),
    snfRb: mkPlayer("snfRb", "RB"),
    sunWr: mkPlayer("sunWr", "WR"),
    thuQb: mkPlayer("thuQb", "QB"),
    sunQb: mkPlayer("sunQb", "QB"),
  };
  const kickoffs: Record<string, number> = {
    thuRb: THU, sunRb: SUN_EARLY, snfRb: SUN_LATE, sunWr: SUN_EARLY, thuQb: THU, sunQb: SUN_EARLY,
  };
  const scores: Record<string, number> = { snfRb: 20, sunRb: 18, thuRb: 12, sunWr: 10, sunQb: 22, thuQb: 20 };
  const isThursday = (id: string) => kickoffs[id] === THU;
  const run = (rosterPositions: string[], starters: string[], playerIds = starters) =>
    computeSuggestedLineup({
      rosterPositions, starters, playerIds, players,
      scoreFn: (id) => scores[id] ?? 0,
      kickoffFn: (id) => kickoffs[id] ?? null,
      hasKickoffData: true,
      isLockedFn: () => false,
    });

  it("moves a Thursday RB out of FLEX into the RB slot, swapping with the later-game RB", () => {
    const result = run(["RB", "WR", "FLEX"], ["sunRb", "sunWr", "thuRb"]);
    expect(result.swaps).toEqual([]); // same starters, no points in it
    const moves = getFlexSlotMoves(result, isThursday);
    expect(moves.map((m) => ({ id: m.player.player_id, from: m.fromSlot, to: m.toSlot, with: m.swapWith?.player_id })))
      .toEqual([{ id: "thuRb", from: "FLEX", to: "RB", with: "sunRb" }]);
  });

  it("swaps with the latest-game RB so the flex ends up holding the last kickoff", () => {
    const result = run(["RB", "RB", "FLEX"], ["sunRb", "snfRb", "thuRb"]);
    const moves = getFlexSlotMoves(result, isThursday);
    expect(moves).toHaveLength(1);
    expect(moves[0].swapWith?.player_id).toBe("snfRb");
    expect(result.lineup.find((r) => r.slot === "FLEX")?.player?.player_id).toBe("snfRb");
  });

  it("moves a Thursday QB out of SUPER_FLEX into the QB slot", () => {
    const result = run(["QB", "SUPER_FLEX"], ["sunQb", "thuQb"]);
    const moves = getFlexSlotMoves(result, isThursday);
    expect(moves.map((m) => [m.player.player_id, m.fromSlot, m.toSlot, m.swapWith?.player_id]))
      .toEqual([["thuQb", "SUPER_FLEX", "QB", "sunQb"]]);
  });

  it("leaves him in FLEX when no positional slot he fits has a later game", () => {
    // Only a WR slot to trade with — a Thursday RB can't play it.
    const result = run(["WR", "FLEX"], ["sunWr", "thuRb"]);
    expect(getFlexSlotMoves(result, isThursday)).toEqual([]);
  });

  it("only flags the early games it's asked about", () => {
    // A Sunday 1pm RB in FLEX behind an SNF RB: the coach still reorders, but it isn't an early game.
    const result = run(["RB", "FLEX"], ["snfRb", "sunRb"]);
    expect(result.lineup.find((r) => r.slot === "FLEX")?.player?.player_id).toBe("snfRb");
    expect(getFlexSlotMoves(result, isThursday)).toEqual([]);
  });

  it("finds nothing without kickoff data (the coach can't tell who plays first)", () => {
    const result = computeSuggestedLineup({
      rosterPositions: ["RB", "FLEX"], starters: ["sunRb", "thuRb"], playerIds: ["sunRb", "thuRb"], players,
      scoreFn: (id) => scores[id] ?? 0, hasKickoffData: false,
    });
    expect(getFlexSlotMoves(result, isThursday)).toEqual([]);
  });

  it("leaves a player alone once his game has started (Sleeper has locked him)", () => {
    const result = computeSuggestedLineup({
      rosterPositions: ["RB", "FLEX"], starters: ["sunRb", "thuRb"], playerIds: ["sunRb", "thuRb"], players,
      scoreFn: (id) => scores[id] ?? 0, kickoffFn: (id) => kickoffs[id] ?? null, hasKickoffData: true,
      isLockedFn: (id) => id === "thuRb",
    });
    expect(result.lineup.find((r) => r.slot === "FLEX")?.player?.player_id).toBe("thuRb");
    expect(getFlexSlotMoves(result, isThursday)).toEqual([]);
  });
});
