import { describe, it, expect } from "vitest";
import {
  bestAvailable, clockText, draftedKeys, draftKind, draftPickOrder, draftSlotFor, draftStage, draftTradesSource,
  isListedDraft, isStartupDraft, myDraftRow, sleeperDraftUrl, slotRosters, sortMyDrafts, type ListedDraft, type MyDraftRow,
} from "@/lib/helpers/myDrafts";
import type { SleeperDraftPick, SleeperRoster, SleeperTradedPick } from "@/lib/types";
import startupFixture from "../../fixtures/startup-drafts-2026-12-09.json";

// All My Drafts (stage 5 of the 2026-11-27 positional value plan): the pick
// order, who holds each pick after trades, who's on the clock, the user's
// picks left, and the list's order.

const roster = (roster_id: number, owner_id: string, co_owners: string[] | null = null) =>
  ({ roster_id, owner_id, co_owners }) as Pick<SleeperRoster, "roster_id" | "owner_id" | "co_owners">;
// Roster ids deliberately differ from draft slots: slot 1 = roster 3, slot 2 = roster 1 (me), ...
const ROSTERS = [roster(1, "me"), roster(2, "bob"), roster(3, "amy"), roster(4, "cal")];
const ORDER = { amy: 1, me: 2, cal: 3, bob: 4 };
const USERS = { me: "Me", bob: "Bob", amy: "Amy", cal: "Cal" };

const draft = (over: Partial<ListedDraft> = {}): ListedDraft =>
  ({
    draft_id: "d1", league_id: "L1", season: "2027", season_type: "regular", status: "drafting", type: "linear",
    sport: "nfl", created: 0, updated: 0, start_time: 1_000, last_picked: 0, last_message_id: null,
    metadata: { name: "Rookie Draft" }, draft_order: ORDER,
    settings: { teams: 4, rounds: 3, pick_timer: 8 * 3600 },
    ...over,
  }) as ListedDraft;

const pick = (pick_no: number, roster_id: number, name: string, player_id = `p${pick_no}`): SleeperDraftPick =>
  ({
    pick_id: `x${pick_no}`, draft_id: "d1", player_id, picked_by: "", roster_id, round: Math.ceil(pick_no / 4),
    draft_slot: 0, pick_no, is_keeper: null,
    metadata: { first_name: name.split(" ")[0], last_name: name.split(" ").slice(1).join(" ") },
  }) as SleeperDraftPick;

const traded = (round: number, roster_id: number, owner_id: number, season = "2027"): SleeperTradedPick =>
  ({ season, round, roster_id, owner_id, previous_owner_id: roster_id });

const row = (d: ListedDraft, picks: SleeperDraftPick[] = [], tradedPicks: SleeperTradedPick[] = []): MyDraftRow =>
  myDraftRow({ draft: d, leagueName: "Alpha", userId: "me", rosters: ROSTERS, userMap: USERS, tradedPicks, picks });

describe("draftSlotFor", () => {
  it("linear: every round in the same order", () => {
    expect([1, 2, 3].map((r) => draftSlotFor(r, 1, 12, { type: "linear" }))).toEqual([1, 1, 1]);
  });
  it("snake: every other round reversed", () => {
    expect([1, 2, 3, 4].map((r) => draftSlotFor(r, 1, 12, { type: "snake" }))).toEqual([1, 12, 1, 12]);
  });
  it("snake with a third-round reversal: round 3 runs like round 2, then it alternates again", () => {
    const d = { type: "snake", settings: { reversal_round: 3 } };
    expect([1, 2, 3, 4, 5].map((r) => draftSlotFor(r, 1, 12, d))).toEqual([1, 12, 12, 1, 12]);
  });
});

describe("slotRosters", () => {
  it("reads slot_to_roster_id when the draft carries it", () => {
    expect([...slotRosters({ slot_to_roster_id: { "1": 3, "2": 1 }, draft_order: ORDER }, ROSTERS, 4)]).toEqual([[1, 3], [2, 1]]);
  });
  it("else draft_order's users through their rosters (co-owners count)", () => {
    const rosters = [roster(1, "me"), roster(2, "bob"), roster(3, "amy"), roster(4, "x", ["dee"])];
    const m = slotRosters({ draft_order: { amy: 1, me: 2, dee: 3, bob: 4 } }, rosters, 4);
    expect([...m].sort((a, b) => a[0] - b[0])).toEqual([[1, 3], [2, 1], [3, 4], [4, 2]]);
  });
  it("one ownerless team left over takes the one slot left over", () => {
    const m = slotRosters({ draft_order: { amy: 1, me: 2, bob: 3 } }, [...ROSTERS.slice(0, 3), roster(4, "")], 4);
    expect(m.get(4)).toBe(4);
    expect(m.get(3)).toBe(2);
  });
  it("two left over stay unknown (no guessing)", () => {
    const m = slotRosters({ draft_order: { amy: 1, me: 2 } }, [...ROSTERS.slice(0, 3), roster(4, "")], 4);
    expect([m.has(3), m.has(4)]).toEqual([false, false]);
  });
  it("is empty before the order is set", () => {
    expect(slotRosters({ draft_order: null, slot_to_roster_id: null }, ROSTERS, 4).size).toBe(0);
  });
});

describe("draftPickOrder", () => {
  it("gives each pick its slot label, column and holder, traded picks applied for the draft's season only", () => {
    const order = draftPickOrder(draft(), ROSTERS, [traded(2, 3, 1), traded(1, 1, 2, "2028")]);
    expect(order).toHaveLength(12);
    expect(order.slice(0, 4).map((p) => [p.slot, p.originalRosterId, p.ownerRosterId])).toEqual([
      ["1.01", 3, 3], ["1.02", 1, 1], ["1.03", 4, 4], ["1.04", 2, 2],
    ]);
    // Amy's (roster 3) 2nd went to me (roster 1); the 2028 trade doesn't touch 2027.
    expect(order[4]).toMatchObject({ pickNo: 5, slot: "2.01", draftSlot: 1, originalRosterId: 3, ownerRosterId: 1 });
  });
  it("snake drafts reverse the even rounds", () => {
    const order = draftPickOrder(draft({ type: "snake" }), ROSTERS, []);
    expect(order.slice(4, 8).map((p) => p.originalRosterId)).toEqual([2, 4, 1, 3]);
  });
});

describe("myDraftRow", () => {
  it("on the clock: my pick is next, with how long it's been since the last pick", () => {
    const r = row(draft({ last_picked: 50_000 }), [pick(1, 3, "Amy Pick")]);
    expect(r).toMatchObject({
      group: "clock", made: 1, total: 12, currentTeam: "You", onClockSince: 50_000, pickTimerS: 28_800, myNextIn: 0, orderKnown: true,
    });
    expect(r.current?.slot).toBe("1.02");
    expect(r.mine.map((p) => p.slot)).toEqual(["1.02", "2.02", "3.02"]);
  });

  it("drafting: someone else is up, my next pick counts a traded-in pick", () => {
    const r = row(draft({ last_picked: 9 }), [pick(1, 3, "A B"), pick(2, 1, "C D"), pick(3, 4, "E F")], [traded(2, 3, 1)]);
    expect(r.group).toBe("drafting");
    expect(r.currentTeam).toBe("Bob");
    expect(r.mine.map((p) => p.slot)).toEqual(["2.01", "2.02", "3.02"]);
    expect(r.myNextIn).toBe(1);
  });

  it("the first pick's clock starts at the draft's start", () => {
    expect(row(draft({ last_picked: 0 })).onClockSince).toBe(1_000);
  });

  it("paused: who's up, no running clock", () => {
    const r = row(draft({ status: "paused" }), [pick(1, 3, "A B")]);
    expect(r).toMatchObject({ group: "drafting", currentTeam: "You", onClockSince: null, myNextIn: 0 });
  });

  it("before the draft with the order set: who picks first and my slots", () => {
    const r = row(draft({ status: "pre_draft", start_time: 5_000 }));
    expect(r).toMatchObject({ group: "pre", currentTeam: "Amy", startTime: 5_000, myNextIn: 1 });
    expect(r.mine.map((p) => p.slot)).toEqual(["1.02", "2.02", "3.02"]);
  });

  it("before the order is set: no slots, but my picks per round from the traded picks", () => {
    const r = row(draft({ status: "pre_draft", draft_order: null }), [], [traded(1, 3, 1), traded(3, 1, 2)]);
    expect(r).toMatchObject({ group: "pre", current: null, currentTeam: null, orderKnown: false, mine: [], myNextIn: null });
    expect(r.myRoundCounts).toEqual([2, 1, 0]);
  });

  it("done: no current pick and nothing of mine left", () => {
    const picks = Array.from({ length: 12 }, (_, i) => pick(i + 1, 1, `P ${i}`));
    const r = row(draft({ status: "complete" }), picks);
    expect(r).toMatchObject({ group: "done", made: 12, current: null, mine: [], myNextIn: null });
  });

  it("without the rosters, draft_order and slot_to_roster_id still find my slot", () => {
    const r = myDraftRow({
      draft: draft({ slot_to_roster_id: { "1": 3, "2": 1, "3": 4, "4": 2 } }), leagueName: "Alpha", userId: "me",
      rosters: [], userMap: {}, tradedPicks: [], picks: [pick(1, 3, "A B")],
    });
    expect(r).toMatchObject({ group: "clock", currentTeam: "You" });
  });

  it("an auction has no pick order", () => {
    expect(row(draft({ type: "auction" }))).toMatchObject({ auction: true, current: null, mine: [] });
  });

  it("drafted keys: id, the pick's own name, and the player map's name", () => {
    const keys = draftedKeys([pick(1, 3, "Nick Singleton", "777")], (id) => (id === "777" ? "Nicholas Singleton" : undefined));
    expect([...keys].sort()).toEqual(["777", "name:nicholassingleton", "name:nicksingleton"].sort());
  });
});

describe("sortMyDrafts", () => {
  const base = row(draft());
  const r = (over: Partial<MyDraftRow>): MyDraftRow => ({ ...base, ...over });
  it("on the clock (longest wait first), drafting by how soon I pick, not started by start time, then done", () => {
    const rows = [
      r({ draftId: "done", leagueId: "a", group: "done" }),
      r({ draftId: "pre-late", leagueId: "b", group: "pre", startTime: 9_000 }),
      r({ draftId: "pre-none", leagueId: "c", group: "pre", startTime: null }),
      r({ draftId: "pre-soon", leagueId: "d", group: "pre", startTime: 2_000 }),
      r({ draftId: "drafting-none", leagueId: "e", group: "drafting", myNextIn: null }),
      r({ draftId: "drafting-3", leagueId: "f", group: "drafting", myNextIn: 3 }),
      r({ draftId: "paused-1", leagueId: "g", group: "drafting", status: "paused", myNextIn: 1 }),
      r({ draftId: "drafting-1", leagueId: "h", group: "drafting", myNextIn: 1 }),
      r({ draftId: "clock-new", leagueId: "i", group: "clock", onClockSince: 5_000 }),
      r({ draftId: "clock-old", leagueId: "j", group: "clock", onClockSince: 1_000 }),
    ];
    expect(sortMyDrafts(rows, () => 0).map((x) => x.draftId)).toEqual([
      "clock-old", "clock-new", "drafting-1", "paused-1", "drafting-3", "drafting-none", "pre-soon", "pre-late", "pre-none", "done",
    ]);
  });
  it("ties keep the app's league order", () => {
    const rows = [r({ draftId: "x", leagueId: "L2", group: "done" }), r({ draftId: "y", leagueId: "L1", group: "done" })];
    expect(sortMyDrafts(rows, (id) => (id === "L1" ? 0 : 1)).map((x) => x.draftId)).toEqual(["y", "x"]);
  });
});

describe("small pieces", () => {
  it("isListedDraft: the app's leagues, rookie drafts and startups; a draft with no round count stays out", () => {
    const ids = new Set(["L1"]);
    expect(isListedDraft(draft(), ids)).toBe(true);
    expect(isListedDraft(draft({ league_id: "L9" }), ids)).toBe(false);
    expect(isListedDraft(draft({ settings: { teams: 12, rounds: 25 } }), ids)).toBe(true);
    expect(isListedDraft(draft({ settings: { teams: 12 } }), ids)).toBe(false);
  });
  it("draftKind: over 6 rounds is a startup, read from its trades of its own", () => {
    expect(draftKind(draft({ settings: { teams: 12, rounds: 6 } }))).toBe("rookie");
    expect(draftKind(draft({ settings: { teams: 12, rounds: 7 } }))).toBe("startup");
    expect(draftKind(draft({ settings: { teams: 12, rounds: 30 } }))).toBe("startup");
    expect(isStartupDraft(draft({ settings: { teams: 12, rounds: 30 } }))).toBe(true);
    expect(draftTradesSource(draft())).toBe("league");
    expect(draftTradesSource(draft({ settings: { teams: 12, rounds: 30 } }))).toBe("draft");
    expect(row(draft()).kind).toBe("rookie");
    expect(row(draft({ settings: { teams: 4, rounds: 25 } })).kind).toBe("startup");
  });
  it("draftStage groups Sleeper's statuses", () => {
    expect(["pre_draft", "drafting", "paused", "complete", undefined].map(draftStage)).toEqual(["pre", "live", "live", "done", "pre"]);
  });
  it("clockText", () => {
    expect([30_000, 45 * 60_000, 3 * 3600_000 + 10 * 60_000, 2 * 3600_000, 52 * 3600_000, 48 * 3600_000].map(clockText))
      .toEqual(["<1m", "45m", "3h 10m", "2h", "2d 4h", "2d"]);
  });
  it("bestAvailable skips the drafted by id or name", () => {
    const board = [{ name: "Jeremiah Smith" }, { name: "T.J. Moore", player_id: "9" }, { name: "Arch Manning" }, { name: "Ryan Wingo" }];
    const drafted = new Set(["name:jeremiahsmith", "9"]);
    expect(bestAvailable(board, drafted, 3).map((p) => p.name)).toEqual(["Arch Manning", "Ryan Wingo"]);
  });
  it("bestAvailable reads a board prospect's linked Sleeper id (migration 110)", () => {
    const board = [{ name: "Trebor Pena", sleeper_id: "13356" }, { name: "Arch Manning", sleeper_id: null }];
    expect(bestAvailable(board, new Set(["13356"]), 3).map((p) => p.name)).toEqual(["Arch Manning"]);
  });
  it("sleeperDraftUrl", () => {
    expect(sleeperDraftUrl("123")).toBe("https://sleeper.com/draft/nfl/123");
  });
});

// Startup draft plan S1 (2026-12-09): two of the user's real kicker startups, each followed by a 4-round rookie draft
// in the same season. The draft's own traded picks put every pick on the roster that made it; the league's (the
// rookie draft's trades) put many on the wrong team, worse than reading no trades.
describe("startups: who holds each pick, on real drafts", () => {
  type Fx = {
    draft: ListedDraft;
    picks: [number, number][];
    draftTradedPicks: [number, number, number][];
    leagueTradedPicks: [number, number, number][];
  };
  const fx = startupFixture as unknown as Record<"startup" | "startup3rr", Fx>;
  const tp = (season: string, list: [number, number, number][]): SleeperTradedPick[] =>
    list.map(([round, roster_id, owner_id]) => ({ season, round, roster_id, owner_id, previous_owner_id: roster_id }));
  const rostersOf = (n: number) => Array.from({ length: n }, (_, i) => roster(i + 1, `u${i + 1}`));
  const right = (f: Fx, trades: SleeperTradedPick[]) => {
    const made = new Map(f.picks);
    const order = draftPickOrder(f.draft, rostersOf(12), trades);
    return { n: order.length, right: order.filter((p) => made.get(p.pickNo) === p.ownerRosterId).length };
  };

  for (const [name, key, rounds, wrongWithLeague] of [
    ["a 30-round snake", "startup", 30, 106],
    ["a 33-round snake with a third-round reversal", "startup3rr", 33, 108],
  ] as const) {
    it(`${name}: the draft's own traded picks place all ${rounds * 12}`, () => {
      const f = fx[key];
      expect(isStartupDraft(f.draft)).toBe(true);
      expect(f.picks).toHaveLength(rounds * 12);
      expect(right(f, tp(String(f.draft.season), f.draftTradedPicks))).toEqual({ n: rounds * 12, right: rounds * 12 });
    });
    it(`${name}: the league's traded picks (its rookie draft's) misplace ${wrongWithLeague}`, () => {
      const f = fx[key];
      const r = right(f, tp(String(f.draft.season), f.leagueTradedPicks));
      expect(r.n - r.right).toBe(wrongWithLeague);
      // Worse than no trades at all.
      expect(r.right).toBeLessThan(right(f, []).right);
    });
  }

  it("the user's row on a startup: the next pick and how many are left, with the draft's own trades", () => {
    const f = fx.startup3rr;
    const made = f.picks.slice(0, 100);
    const r = myDraftRow({
      draft: { ...f.draft, status: "drafting" }, leagueName: "Startup", userId: "u5", rosters: rostersOf(12), userMap: {},
      tradedPicks: tp(String(f.draft.season), f.draftTradedPicks),
      picks: made.map(([pick_no, roster_id]) => ({ pick_no, roster_id, player_id: `p${pick_no}` }) as SleeperDraftPick),
    });
    const mineLeft = f.picks.filter(([no, rid]) => no > 100 && rid === 5).map(([no]) => no);
    expect(r.kind).toBe("startup");
    expect(r.current?.pickNo).toBe(101);
    expect(r.mine.map((p) => p.pickNo)).toEqual(mineLeft);
    expect(r.total).toBe(396);
  });
});
