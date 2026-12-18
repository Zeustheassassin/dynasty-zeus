import { describe, it, expect } from "vitest";
import {
  buildActionQueue,
  compareActionItems,
  dotCountsByLeague,
  DOT_KINDS,
  getActionState,
  getAttentionLeagues,
  getStepIndex,
  groupActionsByLeague,
  sleeperLeagueUrl,
  splitActionsByState,
  TODO_SECTION_OF,
  TODO_SECTIONS,
  type ActionItem,
  type ActionQueueInput,
} from "@/lib/helpers/actionQueue";
import type { ModelJump } from "@/lib/projections/modelJumps";
import { INACTIVES_LEAD_MS } from "@/lib/helpers/lineupAvailability";
import { noGameLineupStatus } from "@/lib/helpers/lineupStatus";
import type {
  LeagueLineupStatus,
  LeagueOverviewEntry,
  SleeperLeague,
  SleeperLeagueSettings,
  SleeperPlayer,
  SleeperRoster,
} from "@/lib/types";

// To-Do hub action list (Stage 1, 10/14): lineup items straight off LeagueLineupStatus, roster/IR
// items off Roster Overview's counts (getRosterSlotSummary), Done marks re-checked only against
// data newer than the click.

const ME = "me";
// Week of Thu 2026-10-15 (US Eastern): TNF, Sunday early and SNF kickoffs.
const THU = Date.parse("2026-10-16T00:15:00Z");
const SUN_EARLY = Date.parse("2026-10-18T17:00:00Z");
const SUN_LATE = Date.parse("2026-10-19T00:20:00Z");

const mk = (id: string, position: string, injury_status: string | null = null): SleeperPlayer =>
  ({ player_id: id, full_name: `Player ${id}`, position, team: "KC", injury_status, status: "Active" } as SleeperPlayer);

const PLAYERS: Record<string, SleeperPlayer> = {
  p1: mk("p1", "RB"),
  p2: mk("p2", "WR"),
  p3: mk("p3", "WR", "Questionable"),
  pBye: mk("pBye", "QB"),
  irA: mk("irA", "RB", "IR"),
  stale: mk("stale", "TE"),
  tx: mk("tx", "WR", "IR"),
  outB: mk("outB", "RB", "Out"),
};

function league(id: string, name: string, s: Partial<SleeperLeagueSettings>, rosterPositions = ["RB", "FLEX", "BN"]): SleeperLeague {
  return {
    league_id: id, name, season: "2026", roster_positions: rosterPositions,
    settings: { reserve_allow_out: 1, taxi_slots: 2, ...s } as SleeperLeagueSettings, scoring_settings: {},
  } as SleeperLeague;
}
function roster(players: string[], reserve: string[] = [], taxi: string[] = []): SleeperRoster {
  return { roster_id: 1, owner_id: ME, players, starters: [], reserve, taxi, settings: {} } as unknown as SleeperRoster;
}
function entry(l: SleeperLeague, r: SleeperRoster, rostersAsOf?: number): LeagueOverviewEntry {
  return { league: l, rosters: [r, { ...r, owner_id: "other", roster_id: 2 }], picks: [], userMap: {}, rostersAsOf };
}
function status(over: Partial<LeagueLineupStatus>): LeagueLineupStatus {
  return {
    isOptimal: false, swapCount: 0, delta: 0, pivotRiskCount: 0, earlyLocks: [],
    swaps: [], fillSwaps: [], pivotRisks: [], emptySlots: [], flexMoves: [], asOf: 100, ...over,
  };
}

// Alpha: over the limit by one (4 active of 3), one stale IR player, one IR-eligible with an open slot.
const A = league("A", "Alpha", { reserve_slots: 2 });
// Bravo: IR full, so its Out player can't move there.
const B = league("B", "Bravo", { reserve_slots: 1 });
// Charlie: no lineup status (offseason-style) but an IR-eligible player.
const C = league("C", "Charlie", { reserve_slots: 1 });

const OVERVIEW: Record<string, LeagueOverviewEntry> = {
  A: entry(A, roster(["p1", "p2", "p3", "irA", "stale", "tx"], ["stale"], ["tx"]), 200),
  B: entry(B, roster(["outB", "pBye", "stale"], ["stale"]), 300),
  C: entry(C, roster(["irA"])),
};

const LINEUP: Record<string, LeagueLineupStatus | null> = {
  A: status({
    swapCount: 1, delta: 4,
    swaps: [{ slot: "FLEX", inId: "p1", outId: "p2", delta: 4, lockAt: THU }],
    earlyLocks: [{ day: "Thu", stake: 4, moves: ["Player p1"] }],
    pivotRiskCount: 1,
    pivotRisks: [{ slot: "WR", playerId: "p3", kickoffAt: SUN_LATE, decisionAt: SUN_LATE - INACTIVES_LEAD_MS, swapBy: SUN_EARLY }],
    emptySlots: [{ slot: "K", playerId: null, reason: "none" }, { slot: "K", playerId: null, reason: "none" }],
  }),
  // Under the dot's 0.5 floor: the swap isn't listed, but the bye slot is.
  B: status({
    swapCount: 1, delta: 0.3,
    swaps: [{ slot: "RB", inId: "outB", outId: null, delta: 0.3, lockAt: SUN_EARLY }],
    emptySlots: [{ slot: "SUPER_FLEX", playerId: "pBye", reason: "bye" }],
    asOf: 300,
  }),
  C: null,
};

const INPUT: ActionQueueInput = {
  leagues: [A, B, C], leagueOverviewData: OVERVIEW, lineupStatus: LINEUP, userId: ME, players: PLAYERS,
};
const byKey = (items: ActionItem[]) => new Map(items.map((i) => [i.key, i]));

describe("buildActionQueue — the pickup (stage 17: the model's breakouts)", () => {
  const PICK_PLAYERS: Record<string, SleeperPlayer> = { ...PLAYERS, fa: mk("fa", "WR"), fa2: mk("fa2", "TE"), gone: mk("gone", "WR") };
  const jump = (id: string, to: number, direction: "up" | "down" = "up"): ModelJump =>
    ({ sleeperId: id, name: id, pos: "WR", team: "KC", direction, from: 6, to, delta: to - 6, week: 13, baseWeeks: [9, 10, 11] });
  const JUMPS = new Map([["fa", jump("fa", 12)], ["fa2", jump("fa2", 15)], ["p1", jump("p1", 20)], ["gone", jump("gone", 18, "down")]]);
  const run = (odds: Record<string, number | null>) =>
    buildActionQueue({ ...INPUT, players: PICK_PLAYERS, pickups: { jumps: JUMPS, playoffOdds: odds } }).filter((i) => i.kind === "pickup");

  it("one per league: the best free agent breaking out (biggest line), never a rostered one or a fall", () => {
    const items = run({ A: 40, B: null, C: 12 });
    // p1 (the biggest line) is on Alpha's roster only.
    expect(items.map((i) => i.key)).toEqual(["pickup:A:fa2", "pickup:B:p1", "pickup:C:p1"]);
    const a = items[0];
    expect(a).toMatchObject({ playerIds: ["fa2"], title: "Add Player fa2", appTab: "ROSTERS", deadline: null, asOf: 200 });
    expect(a.detail).toContain("6.0 → 15.0 a game since weeks 9–11");
    expect(a.detail).toContain("your lowest: ");
  });
  it("not where the playoff odds are under 5% (a tank lane: reverse Max PF sets the draft order)", () => {
    expect(run({ A: 4, B: 0, C: 5 }).map((i) => i.leagueId)).toEqual(["C"]);
  });
  it("sorts after every other move in its league; none without jumps", () => {
    const all = buildActionQueue({ ...INPUT, players: PICK_PLAYERS, pickups: { jumps: JUMPS, playoffOdds: {} } });
    const alpha = all.filter((i) => i.leagueId === "A");
    expect(alpha[alpha.length - 1].kind).toBe("pickup");
    expect(buildActionQueue({ ...INPUT, players: PICK_PLAYERS }).some((i) => i.kind === "pickup")).toBe(false);
  });
  it("R15b: a team building or selling only adds a young player; a liked young player is never named the lowest", () => {
    const players = { ...PICK_PLAYERS, fa: { ...PICK_PLAYERS.fa, years_exp: 1, age: 23 } };
    const items = buildActionQueue({
      ...INPUT, players, pickups: { jumps: JUMPS, playoffOdds: {} }, waiverFocus: { A: "youth", B: "production" },
    }).filter((i) => i.kind === "pickup");
    // Alpha skips fa2 (no age on file, so not young) for fa; Bravo is pushing and keeps the biggest line.
    expect(items.map((i) => i.key)).toEqual(["pickup:A:fa", "pickup:B:p1", "pickup:C:p1"]);
    const lowest = (keep?: Set<string>) =>
      buildActionQueue({ ...INPUT, players, pickups: { jumps: JUMPS, playoffOdds: {} }, keepIds: keep })
        .find((i) => i.key === "pickup:A:fa2")?.detail.split("your lowest: ")[1];
    const before = lowest();
    expect(before).toBeTruthy();
    const heldId = Object.entries(players).find(([, p]) => `${p.full_name}` === before)?.[0];
    expect(heldId).toBeTruthy();
    expect(lowest(new Set([heldId!]))).not.toBe(before);
  });
});

describe("buildActionQueue — a tanking league (site revamp R15a: To-Do follows Direction)", () => {
  const PICK_PLAYERS: Record<string, SleeperPlayer> = { ...PLAYERS, fa: mk("fa", "WR") };
  const JUMPS = new Map<string, ModelJump>([["fa", { sleeperId: "fa", name: "fa", pos: "WR", team: "KC", direction: "up", from: 6, to: 12, delta: 6, week: 13, baseWeeks: [9, 10, 11] }]]);
  // Alpha: the coach's full run has a points-only swap and a flex move; the fill-only run has one fill for an Out
  // starter worth 6 and one for a bye starter worth 2.
  const FILLS = [
    { slot: "RB", inId: "p2", outId: "outB", delta: 6, lockAt: SUN_EARLY },
    { slot: "QB", inId: "stale", outId: "pBye", delta: 2, lockAt: SUN_EARLY },
  ];
  const TANK_LINEUP: Record<string, LeagueLineupStatus | null> = {
    ...LINEUP,
    A: {
      ...LINEUP.A!,
      delta: 12,
      swaps: [{ slot: "FLEX", inId: "p1", outId: "p2", delta: 4, lockAt: THU }, ...FILLS],
      fillSwaps: FILLS,
      flexMoves: [{ playerId: "p1", fromSlot: "FLEX", toSlot: "RB", swapWithId: null, lockAt: THU, day: "Thu" }],
    },
  };
  const run = (tanking: string[], tankSwapMinGain?: number) => buildActionQueue({
    ...INPUT, players: PICK_PLAYERS, lineupStatus: TANK_LINEUP, pickups: { jumps: JUMPS, playoffOdds: {} },
    tanking: new Set(tanking), tankSwapMinGain,
  }).filter((i) => i.leagueId === "A");

  it("lists only the fills (a player who plays in for one who won't), worth the setting (3 pts by default)", () => {
    const keys = run(["A"]).map((i) => i.key);
    expect(keys.filter((k) => k.startsWith("lineup:") || k.startsWith("flexMove:"))).toEqual(["lineup:A:p2:outB"]);
    expect(run(["A"], 2).filter((i) => i.kind === "lineup").map((i) => i.key).sort()).toEqual(["lineup:A:p2:outB", "lineup:A:stale:pBye"]);
    expect(run(["A"], 8).some((i) => i.kind === "lineup")).toBe(false);
  });
  it("no pickup, no late risk, no slot to fill by an add (the one-startable-RB tank is on purpose)", () => {
    const kinds = new Set(run(["A"]).map((i) => i.kind));
    for (const k of ["pickup", "pivotRisk", "emptySlot"] as const) expect(kinds.has(k)).toBe(false);
  });
  it("keeps IR and roster-limit moves (about the roster, not points)", () => {
    const kinds = new Set(run(["A"]).map((i) => i.kind));
    for (const k of ["overLimit", "irStale", "irEligible"] as const) expect(kinds.has(k)).toBe(true);
  });
  it("a league played to win keeps everything, small swaps included", () => {
    const kinds = run([]).map((i) => i.kind);
    expect(kinds.filter((k) => k === "lineup")).toHaveLength(4);
    for (const k of ["pickup", "pivotRisk", "emptySlot"] as const) expect(kinds).toContain(k);
  });
  it("the sidebar dot follows: a tanking league with only small swaps isn't lit", () => {
    const quiet: Record<string, LeagueLineupStatus | null> = {
      A: { ...TANK_LINEUP.A!, fillSwaps: [FILLS[1]], emptySlots: [] },
    };
    const items = buildActionQueue({ ...INPUT, leagues: [A], lineupStatus: quiet, tanking: new Set(["A"]) });
    expect(dotCountsByLeague(items, {}, 0).get("A") ?? 0).toBe(0);
  });
});

describe("buildActionQueue — lineup items", () => {
  it("lists no lineup item for a league whose playoff week has no game that counts (12/18: a bye, out, or done)", () => {
    const LINEUP_KINDS = new Set(["lineup", "emptySlot", "pivotRisk", "flexMove", "earlyLock"]);
    const before = buildActionQueue(INPUT).filter((i) => i.leagueId === "A" && LINEUP_KINDS.has(i.kind));
    expect(before.length).toBeGreaterThan(0);
    const items = buildActionQueue({ ...INPUT, lineupStatus: { ...LINEUP, A: noGameLineupStatus("bye", null) } });
    expect(items.filter((i) => i.leagueId === "A" && LINEUP_KINDS.has(i.kind))).toEqual([]);
    // The other leagues' items are as they were.
    expect(items.filter((i) => i.leagueId !== "A")).toEqual(buildActionQueue(INPUT).filter((i) => i.leagueId !== "A"));
  });

  it("lists a swap with its lock time, T badge and Starters landing", () => {
    const item = byKey(buildActionQueue(INPUT)).get("lineup:A:p1:p2");
    expect(item).toMatchObject({
      kind: "lineup", leagueId: "A", leagueName: "Alpha", playerIds: ["p1", "p2"],
      title: "Start Player p1 over Player p2", detail: "FLEX · +4.0 pts",
      deadline: THU, deadlineLabel: "Locks", expiresAt: THU, earlyLockDay: "Thu", appTab: "STARTERS", asOf: 100,
    });
  });

  it("hides lineup changes under the dot's 0.5-point floor", () => {
    const keys = buildActionQueue(INPUT).map((i) => i.key);
    expect(keys.some((k) => k.startsWith("lineup:B"))).toBe(false);
  });

  it("lists a Thursday starter in FLEX as a move to his position, with no points needed", () => {
    // User, 11/12: Cam Skattebo plays Thursday in FLEX → "Change Cam Skattebo to a RB spot".
    const flexOnly = {
      ...LINEUP,
      B: status({
        isOptimal: true, asOf: 300,
        flexMoves: [{ playerId: "outB", fromSlot: "FLEX", toSlot: "RB", swapWithId: "p1", lockAt: THU, day: "Thu" as const }],
      }),
    };
    const item = byKey(buildActionQueue({ ...INPUT, lineupStatus: flexOnly })).get("flexMove:B:outB:RB");
    expect(item).toMatchObject({
      kind: "lineup", leagueId: "B", playerIds: ["outB", "p1"],
      title: "Move Player outB from FLEX to RB",
      detail: "Plays Thursday · swap him with Player p1 so FLEX holds a later game",
      deadline: THU, deadlineLabel: "Locks", expiresAt: THU, earlyLockDay: "Thu", appTab: "STARTERS", asOf: 300,
    });
  });

  it("words a flex move with no one-tap partner as keeping the flex open", () => {
    const flexOnly = {
      ...LINEUP,
      B: status({
        isOptimal: true,
        flexMoves: [{ playerId: "outB", fromSlot: "SUPER_FLEX", toSlot: "QB", swapWithId: null, lockAt: THU, day: "Thu" as const }],
      }),
    };
    const item = byKey(buildActionQueue({ ...INPUT, lineupStatus: flexOnly })).get("flexMove:B:outB:QB");
    expect(item).toMatchObject({
      playerIds: ["outB"], title: "Move Player outB from SFLEX to QB", detail: "Plays Thursday · keep SFLEX for a later game",
    });
  });

  it("badges a Wednesday game's swap and flex move W (user, 11/25: GB @ LAR the night before Thanksgiving)", () => {
    const WED = Date.parse("2026-11-26T01:00:00Z"); // Wed Nov 25, 8:00 PM EST
    const wed = {
      ...LINEUP,
      A: status({
        swapCount: 1, delta: 4,
        swaps: [{ slot: "FLEX", inId: "p1", outId: "p2", delta: 4, lockAt: WED }],
        earlyLocks: [{ day: "Wed" as const, stake: 4, moves: ["Player p1"] }],
      }),
      B: status({
        isOptimal: true, asOf: 300,
        flexMoves: [{ playerId: "outB", fromSlot: "FLEX", toSlot: "RB", swapWithId: null, lockAt: WED, day: "Wed" as const }],
      }),
    };
    const items = byKey(buildActionQueue({ ...INPUT, lineupStatus: wed }));
    expect(items.get("lineup:A:p1:p2")).toMatchObject({ deadline: WED, earlyLockDay: "Wed" });
    expect(items.get("flexMove:B:outB:RB")).toMatchObject({
      detail: "Plays Wednesday · keep FLEX for a later game", deadline: WED, earlyLockDay: "Wed",
    });
  });

  it("badges T/F/S only when the League Overview flags that day", () => {
    const quiet = { ...LINEUP, A: { ...LINEUP.A!, earlyLocks: [{ day: "Thu" as const, stake: 0.3, moves: [] }] } };
    const item = byKey(buildActionQueue({ ...INPUT, lineupStatus: quiet })).get("lineup:A:p1:p2");
    expect(item?.earlyLockDay).toBeNull();
    expect(item?.deadline).toBe(THU);
  });

  it("times a no-backup risk by the last earlier-game swap, else by inactives", () => {
    const item = byKey(buildActionQueue(INPUT)).get("pivotRisk:A:p3");
    expect(item).toMatchObject({
      kind: "pivotRisk", playerIds: ["p3"], deadline: SUN_EARLY, deadlineLabel: "Swap by",
      expiresAt: SUN_LATE - INACTIVES_LEAD_MS, appTab: "STARTERS",
    });
    expect(item?.detail).toContain("Questionable");

    const noSwap = { ...LINEUP, A: { ...LINEUP.A!, pivotRisks: [{ ...LINEUP.A!.pivotRisks[0], swapBy: null }] } };
    const late = byKey(buildActionQueue({ ...INPUT, lineupStatus: noSwap })).get("pivotRisk:A:p3");
    expect(late).toMatchObject({ deadline: SUN_LATE - INACTIVES_LEAD_MS, deadlineLabel: "Inactives" });
  });

  it("lists slots only a pickup can fill, with distinct keys for repeated slots", () => {
    const items = buildActionQueue(INPUT).filter((i) => i.kind === "emptySlot");
    expect(items.map((i) => [i.key, i.title])).toEqual([
      ["emptySlot:A:K:none:0", "No one to start at K"],
      ["emptySlot:A:K:none:1", "No one to start at K"],
      ["emptySlot:B:SUPER_FLEX:pBye:0", "Player pBye is on bye at SFLEX"],
    ]);
    expect(items.every((i) => i.deadline === null && i.appTab === "STARTERS")).toBe(true);
  });
});

describe("buildActionQueue — roster items (Roster Overview's counts)", () => {
  it("flags over the limit, stale IR and IR-eligible with an open slot; never a taxi player", () => {
    const items = buildActionQueue(INPUT).filter((i) => i.leagueId === "A" && i.appTab === "ROSTERS");
    expect(items.map((i) => i.key).sort()).toEqual(["irEligible:A:irA", "irStale:A:stale", "overLimit:A"]);
    const map = byKey(items);
    expect(map.get("overLimit:A")).toMatchObject({ title: "Over the roster limit by 1", playerIds: [], asOf: 200 });
    expect(map.get("irStale:A:stale")?.detail).toContain("active roster full");
    expect(map.get("irEligible:A:irA")).toMatchObject({ title: "Move Player irA to IR", detail: "IR · 1 open IR slot" });
  });

  it("lists no IR-eligible move once the league's IR is full", () => {
    const keys = buildActionQueue(INPUT).filter((i) => i.leagueId === "B").map((i) => i.key);
    expect(keys).not.toContain("irEligible:B:outB");
    expect(keys).toContain("irStale:B:stale");
  });

  // User 10/15: Sleeper locks a player once his game kicks off — he can't go to IR until the week
  // turns over, so no "Move to IR" for him. Stale IR items are left as they are.
  it("lists no IR move for a player whose game has kicked off", () => {
    for (const state of ["Live", "Final"] as const) {
      const items = buildActionQueue({ ...INPUT, scheduleByTeam: { KC: { kickoffAt: SUN_EARLY, state } } });
      const keys = items.map((i) => i.key);
      expect(keys).not.toContain("irEligible:A:irA");
      expect(keys).not.toContain("irEligible:C:irA");
      expect(keys).toContain("irStale:A:stale");
    }
    const upcoming = buildActionQueue({ ...INPUT, scheduleByTeam: { KC: { kickoffAt: SUN_EARLY, state: "Upcoming" } } });
    expect(upcoming.map((i) => i.key)).toContain("irEligible:A:irA");
  });

  // User 10/16: Sleeper won't move him off IR either once his game starts — still listed, marked.
  it("keeps a stale IR move once his game has kicked off, marked locked and after the moves that can be made", () => {
    const started = buildActionQueue({ ...INPUT, scheduleByTeam: { KC: { kickoffAt: SUN_EARLY, state: "Live" } } });
    const stale = byKey(started).get("irStale:A:stale");
    expect(stale).toMatchObject({ kind: "irStale", title: "Move Player stale off IR", locked: true });
    // Locked sorts after a move that can be made now, even one of a later kind.
    const canDo = { ...stale!, key: "irEligible:A:x", kind: "irEligible" as const, title: "Move Player x to IR", locked: undefined };
    expect(compareActionItems(stale!, canDo)).toBeGreaterThan(0);
    expect(compareActionItems({ ...stale!, locked: undefined }, canDo)).toBeLessThan(0);

    const notYet = byKey(buildActionQueue({ ...INPUT, scheduleByTeam: { KC: { kickoffAt: SUN_EARLY, state: "Upcoming" } } }));
    expect(notYet.get("irStale:A:stale")?.locked).toBeUndefined();
  });

  it("still lists roster items with no lineup status (offseason)", () => {
    const items = buildActionQueue({ ...INPUT, lineupStatus: {} });
    expect(items.every((i) => i.appTab === "ROSTERS")).toBe(true);
    expect(items.map((i) => i.key)).toContain("irEligible:C:irA");
    expect(byKey(items).get("irEligible:C:irA")?.asOf).toBeNull();
  });

  it("skips leagues where I have no roster", () => {
    const items = buildActionQueue({ ...INPUT, userId: "nobody", lineupStatus: {} });
    expect(items).toEqual([]);
  });
});

describe("ordering and views", () => {
  const items = buildActionQueue(INPUT);

  it("sorts earliest deadline first, untimed after", () => {
    const deadlines = items.map((i) => i.deadline);
    const timed = deadlines.filter((d): d is number => d != null);
    expect(timed).toEqual([...timed].sort((a, b) => a - b));
    expect(deadlines.indexOf(null)).toBe(timed.length);
    expect([...items].sort(compareActionItems)).toEqual(items);
  });

  it("By league: a Thursday lock leads; the rest follow the user's Sleeper order; Open in app follows the top item", () => {
    const groups = groupActionsByLeague(items, [C, B, A]);
    expect(groups.map((g) => g.league.name)).toEqual(["Alpha", "Charlie", "Bravo"]);
    expect(groups[0]).toMatchObject({ deadline: THU, appTab: "STARTERS" });
    expect(groups[1]).toMatchObject({ deadline: null, appTab: "ROSTERS" });
  });

});

// The To-Do screen's tabs and the sidebar dot (the user, 12/03).
describe("To-Do tabs and the sidebar dot", () => {
  const mk = (key: string, kind: ActionItem["kind"], leagueId: string, over: Partial<ActionItem> = {}): ActionItem => ({
    key, kind, leagueId, leagueName: leagueId, playerIds: [], title: key, detail: "", deadline: null, deadlineLabel: null,
    expiresAt: null, earlyLockDay: null, appTab: "ROSTERS", asOf: null, ...over,
  });

  it("puts every kind on the tab the user drew: an empty slot with Lineup, IR and the roster limit together", () => {
    expect(TODO_SECTION_OF).toEqual({
      draftClock: "ON_THE_CLOCK",
      lineup: "LINEUP", emptySlot: "LINEUP",
      pivotRisk: "LATE_RISK",
      irStale: "IR_ROSTER", irEligible: "IR_ROSTER", overLimit: "IR_ROSTER",
      offer: "TRADING", sellWindow: "TRADING",
      pickup: "PICKUPS",
      commDues: "COMMISSIONER", commLineup: "COMMISSIONER",
      myDues: "MONEY",
    });
    expect(TODO_SECTIONS).toEqual(["ON_THE_CLOCK", "LINEUP", "LATE_RISK", "IR_ROSTER", "TRADING", "PICKUPS", "COMMISSIONER", "MONEY"]);
  });

  it("lights the dot only for a lineup change, an empty slot or being on the clock", () => {
    expect([...DOT_KINDS].sort()).toEqual(["draftClock", "emptySlot", "lineup"]);
    const list = [
      mk("lineup", "lineup", "L"), mk("slot", "emptySlot", "S"), mk("late", "pivotRisk", "P"), mk("ir", "irStale", "I"),
      mk("limit", "overLimit", "I"), mk("pickup", "pickup", "U"), mk("shop", "sellWindow", "T"),
      mk("dues", "myDues", "M"), mk("comm", "commDues", "C"), mk("comm2", "commLineup", "C"),
    ];
    expect(Object.fromEntries(dotCountsByLeague(list, {}, 0))).toEqual({ L: 1, S: 1 });
  });

  it("counts every open lineup move in a league, and drops one once done or past its kickoff", () => {
    const list = [
      mk("a", "lineup", "L", { deadline: 100, expiresAt: 100 }),
      mk("b", "lineup", "L", { deadline: 200, expiresAt: 200 }),
      mk("c", "emptySlot", "L"),
    ];
    expect(dotCountsByLeague(list, {}, 0).get("L")).toBe(3);
    expect(dotCountsByLeague(list, { c: { at: 1 } }, 150).get("L")).toBe(1);
    expect(dotCountsByLeague(list, { b: { at: 1 }, c: { at: 1 } }, 150).has("L")).toBe(false);
    // A Done one whose data still has it after the click ("Still showing") keeps the dot lit.
    expect(dotCountsByLeague([mk("x", "lineup", "L", { asOf: 10 })], { x: { at: 5 } }, 0).get("L")).toBe(1);
  });

  it("a stepping run from one tab walks only that tab's leagues", () => {
    const list = [mk("a", "lineup", "A", { appTab: "STARTERS" }), mk("b", "irStale", "B")];
    const leagues = [{ league_id: "A", name: "A" }, { league_id: "B", name: "B" }] as SleeperLeague[];
    expect(getAttentionLeagues(list, {}, leagues, 0, ["irStale", "irEligible", "overLimit"])).toEqual([{ leagueId: "B", appTab: "ROSTERS" }]);
    expect(getAttentionLeagues(list, {}, leagues, 0).map((s) => s.leagueId)).toEqual(["A", "B"]);
  });
});

describe("By league order (the user, 10/14): moves due before Sunday's slate, then Sleeper order", () => {
  // Week of Thu 2026-10-15. Eastern times.
  const ET = (iso: string) => Date.parse(`${iso}-04:00`);
  const at = {
    thu: ET("2026-10-15T20:15"),
    sat: ET("2026-10-17T16:30"),
    london: ET("2026-10-18T09:30"),
    inactives1pm: ET("2026-10-18T11:30"),
    sun1pm: ET("2026-10-18T13:00"),
    mnf: ET("2026-10-19T20:15"),
  };
  const move = (leagueId: string, deadline: number | null): ActionItem => ({
    key: `k:${leagueId}`, kind: deadline == null ? "irEligible" : "lineup", leagueId, leagueName: leagueId,
    playerIds: [], title: leagueId, detail: "", deadline, deadlineLabel: deadline == null ? null : "Locks",
    expiresAt: deadline, earlyLockDay: null, appTab: deadline == null ? "ROSTERS" : "STARTERS", asOf: null,
  });
  // Sleeper order (display_order) runs opposite to the list Sleeper sent, to show it's what's read.
  const ids = ["mnf", "sun1pm", "inactives", "untimed", "london", "sat", "thu"];
  const sleeperLeagues = ids.map((id, i) => ({ league_id: id, name: `League ${id}`, display_order: ids.length - 1 - i }) as SleeperLeague);
  const moves = [
    move("thu", at.thu), move("sat", at.sat), move("london", at.london), move("inactives", at.inactives1pm),
    move("sun1pm", at.sun1pm), move("mnf", at.mnf), move("untimed", null),
  ];

  it("puts Thursday / Saturday / Sunday-morning moves first by deadline, then everything else in Sleeper order", () => {
    const order = groupActionsByLeague(moves, sleeperLeagues).map((g) => g.league.league_id);
    // Early: thu, sat, london (by deadline). Then Sleeper order (display_order): thu=0 sat=1 london=2
    // untimed=3 inactives=4 sun1pm=5 mnf=6 — a 1 p.m. inactive call and a MNF lock aren't early.
    expect(order).toEqual(["thu", "sat", "london", "untimed", "inactives", "sun1pm", "mnf"]);
  });

  it("orders early leagues with the same deadline by Sleeper order", () => {
    const twoThu = [move("sat", at.thu), move("thu", at.thu)];
    expect(groupActionsByLeague(twoThu, sleeperLeagues).map((g) => g.league.league_id)).toEqual(["thu", "sat"]);
  });

  it("falls back to list order when Sleeper sends no display_order", () => {
    const plain = ids.map((id) => ({ league_id: id, name: id }) as SleeperLeague);
    const late = [move("mnf", at.mnf), move("untimed", null), move("sun1pm", at.sun1pm)];
    expect(groupActionsByLeague(late, plain).map((g) => g.league.league_id)).toEqual(["mnf", "sun1pm", "untimed"]);
  });
});

describe("getActionState — Done marks", () => {
  const item = { asOf: 1_000 };
  it("is open with no mark", () => {
    expect(getActionState(item, undefined)).toBe("open");
  });
  it("stays hidden while the data predates the click", () => {
    expect(getActionState(item, { at: 1_001 })).toBe("done");
    expect(getActionState({ asOf: null }, { at: 0 })).toBe("done");
  });
  it("comes back flagged when data from after the click still has it", () => {
    expect(getActionState(item, { at: 1_000 })).toBe("stillShowing");
    expect(getActionState(item, { at: 500 })).toBe("stillShowing");
  });
  it("stays hidden for the week once marked again", () => {
    expect(getActionState(item, { at: 500, final: true })).toBe("done");
  });
});

describe("sleeperLeagueUrl", () => {
  it("is the league page the user verified on phone and desktop", () => {
    expect(sleeperLeagueUrl("1312563760086405120")).toBe("https://sleeper.com/leagues/1312563760086405120");
  });
});

// ── To-Do Stage 3: stepping through the leagues needing attention ─────────────

describe("splitActionsByState", () => {
  const base: Omit<ActionItem, "key" | "kind" | "expiresAt"> = {
    leagueId: "A", leagueName: "Alpha", playerIds: [], title: "t", detail: "d", deadline: null,
    deadlineLabel: null, earlyLockDay: null, appTab: "ROSTERS", asOf: 1_000,
  };
  const open: ActionItem = { ...base, key: "open", kind: "irEligible", expiresAt: null };
  const doneItem: ActionItem = { ...base, key: "done", kind: "irEligible", expiresAt: null };
  const flagged: ActionItem = { ...base, key: "flagged", kind: "irEligible", expiresAt: null };
  const expired: ActionItem = { ...base, key: "expired", kind: "lineup", expiresAt: 5_000 };

  it("shows open and flagged items, hides done ones, drops expired ones from both", () => {
    const { visible, hidden } = splitActionsByState(
      [open, doneItem, flagged, expired],
      { done: { at: 2_000 }, flagged: { at: 900 }, expired: { at: 2_000 } },
      5_000
    );
    expect(visible.map((v) => [v.item.key, v.state])).toEqual([["open", "open"], ["flagged", "stillShowing"]]);
    expect(hidden.map((i) => i.key)).toEqual(["done"]);
  });

  it("keeps a timed item until its moment passes", () => {
    expect(splitActionsByState([expired], {}, 4_999).visible.map((v) => v.item.key)).toEqual(["expired"]);
  });
});

describe("getAttentionLeagues — the To-Do hub's By league order", () => {
  const items = buildActionQueue(INPUT);

  it("lists every league with a move, in By league order, each with its Open in app tab", () => {
    const groups = groupActionsByLeague(items, [C, B, A]);
    expect(getAttentionLeagues(items, {}, [C, B, A], 0)).toEqual(
      groups.map((g) => ({ leagueId: g.league.league_id, appTab: g.appTab }))
    );
    expect(groups.map((g) => g.league.league_id)).toEqual(["A", "C", "B"]);
    expect(getAttentionLeagues(items, {}, [C, B, A], 0)[1]).toEqual({ leagueId: "C", appTab: "ROSTERS" });
  });

  it("drops a league once every move in it is marked done", () => {
    const done = Object.fromEntries(items.filter((i) => i.leagueId === "C").map((i) => [i.key, { at: Number.MAX_SAFE_INTEGER }]));
    expect(getAttentionLeagues(items, done, [A, B, C], 0).map((s) => s.leagueId)).toEqual(["A", "B"]);
  });

  it("keeps a league whose done move came back flagged", () => {
    const flagged = items.map((i) => (i.leagueId === "C" ? { ...i, asOf: 10 } : i));
    const done = Object.fromEntries(flagged.filter((i) => i.leagueId === "C").map((i) => [i.key, { at: 5 }]));
    expect(getAttentionLeagues(flagged, done, [A, B, C], 0).map((s) => s.leagueId)).toEqual(["A", "B", "C"]);
  });

  it("leaves out moves past their lock, like the hub", () => {
    const live = items.filter((i) => i.expiresAt == null || i.expiresAt > THU);
    expect(getAttentionLeagues(items, {}, [A, B, C], THU)).toEqual(getAttentionLeagues(live, {}, [A, B, C], 0));
  });
});

describe("getStepIndex", () => {
  const stops = ["L1", "L2", "L3"].map((leagueId) => ({ leagueId, appTab: "STARTERS" as const }));

  it("steps to the neighbour of the selected league, stopping at either end", () => {
    expect(getStepIndex({ stops, cursor: 1 }, "L2", 1)).toBe(2);
    expect(getStepIndex({ stops, cursor: 1 }, "L2", -1)).toBe(0);
    expect(getStepIndex({ stops, cursor: 2 }, "L3", 1)).toBeNull();
    expect(getStepIndex({ stops, cursor: 0 }, "L1", -1)).toBeNull();
  });

  it("goes by the selected league, not the cursor, when it's on the list", () => {
    expect(getStepIndex({ stops, cursor: 0 }, "L3", -1)).toBe(1);
  });

  it("off the list: Next continues after the last stop landed on, Prev goes back to it", () => {
    expect(getStepIndex({ stops, cursor: 1 }, "elsewhere", 1)).toBe(2);
    expect(getStepIndex({ stops, cursor: 1 }, "elsewhere", -1)).toBe(1);
    expect(getStepIndex({ stops, cursor: 1 }, null, 1)).toBe(2);
  });

  it("off the list before the first step: Next starts at the top, Prev goes nowhere", () => {
    expect(getStepIndex({ stops, cursor: -1 }, "elsewhere", 1)).toBe(0);
    expect(getStepIndex({ stops, cursor: -1 }, "elsewhere", -1)).toBeNull();
  });
});
