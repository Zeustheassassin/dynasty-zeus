import { describe, expect, it } from "vitest";
import {
  draftClockActions, draftNightAlerts, leagueDraftNight, pickIsUsed, pickRead, pickShare, shareCall, shareText, slotCandidates, targetsText,
  MIN_BOARD_RANKED, type BoardRow, type LeagueDraftNight,
} from "@/lib/helpers/draftNight/draftNight";
import { DRAFT_NIGHT_MODEL } from "@/lib/helpers/draftNight/slotWorth";
import { draftStamp } from "@/lib/helpers/generator/allLeagues";
import { myDraftRow, type ListedDraft } from "@/lib/helpers/myDrafts";
import { normalizeRookieName } from "@/lib/helpers/formatting";
import type { RookieBoardPlayer, SleeperDraftPick, SleeperRoster, SleeperTradedPick } from "@/lib/types";

// Draft night (Finder rework stage 29): one read per rookie draft the user is in. The class here is 24 players the
// market has in order; the user's board has the market's 9th player 4th and is the market's order otherwise.

const roster = (roster_id: number, owner_id: string) => ({ roster_id, owner_id, co_owners: null }) as Pick<SleeperRoster, "roster_id" | "owner_id" | "co_owners">;
// Slot 1 = roster 3 (amy), slot 2 = roster 1 (me), slot 3 = roster 4 (cal), slot 4 = roster 2 (bob).
const ROSTERS = [roster(1, "me"), roster(2, "bob"), roster(3, "amy"), roster(4, "cal")];
const ORDER = { amy: 1, me: 2, cal: 3, bob: 4 };
const USERS = { me: "Me", bob: "Bob", amy: "Amy", cal: "Cal" };

const draft = (over: Partial<ListedDraft> = {}): ListedDraft =>
  ({
    draft_id: "d1", league_id: "L1", season: "2027", season_type: "regular", status: "drafting", type: "linear",
    sport: "nfl", created: 0, updated: 0, start_time: 1_000, last_picked: 5_000, last_message_id: null,
    metadata: { name: "Rookie Draft" }, draft_order: ORDER,
    settings: { teams: 4, rounds: 3, pick_timer: 8 * 3600 },
    ...over,
  }) as ListedDraft;

// Names that stay apart once normalized (digits are dropped from a name).
const FIRST = ["Abe", "Ben", "Cal", "Dan", "Eli", "Fox", "Gus", "Hal", "Ike", "Jon", "Kip", "Lou", "Max", "Ned", "Oz", "Pat", "Quin", "Rex", "Sam", "Tom", "Uri", "Van", "Wes", "Zed"];
const nameOf = (marketPlace: number): string => `${FIRST[marketPlace - 1]} Rookie`;

const made = (pick_no: number, roster_id: number, marketPlace: number): SleeperDraftPick =>
  ({
    pick_id: `x${pick_no}`, draft_id: "d1", player_id: `m${marketPlace}`, picked_by: "", roster_id, round: Math.ceil(pick_no / 4),
    draft_slot: 0, pick_no, is_keeper: null, metadata: { first_name: FIRST[marketPlace - 1], last_name: "Rookie" },
  }) as SleeperDraftPick;

const MARKET: RookieBoardPlayer[] = Array.from({ length: 24 }, (_, i) => ({
  player_id: `m${i + 1}`, name: nameOf(i + 1), position: i % 3 === 0 ? "RB" : "WR", team: "", adp: i + 1, fcValue: 5000 - 150 * i,
}));
/** The market's 9th player is 4th on the board; the market's 4th to 8th move down one. */
const boardPlaceOf = (m: number) => (m === 9 ? 4 : m >= 4 && m < 9 ? m + 1 : m);
const BOARD: BoardRow[] = MARKET
  .map((r, i) => ({ name: r.name, position: r.position, sleeper_id: r.player_id, overall_rank: boardPlaceOf(i + 1) }))
  .sort((a, b) => a.overall_rank! - b.overall_rank!);
const valueAt = (place: number): number => 6000 * Math.pow(0.9, place - 1);

function night(d: ListedDraft, picks: SleeperDraftPick[] = [], tradedPicks: SleeperTradedPick[] = [], over: Partial<Parameters<typeof leagueDraftNight>[0]> = {}): LeagueDraftNight {
  const row = myDraftRow({ draft: d, leagueName: "Alpha", userId: "me", rosters: ROSTERS, userMap: USERS, tradedPicks, picks });
  return leagueDraftNight({ draft: d, row, rosters: ROSTERS, tradedPicks, picks, board: BOARD, classYear: 2027, market: MARKET, valueAt, ...over });
}

describe("the class as the slot read takes it", () => {
  it("lists every player not drafted here, the board's at their board worth and the rest at the market's", () => {
    const board = BOARD.filter((p) => p.overall_rank! <= 12);
    const all = slotCandidates({ board, market: MARKET, drafted: new Set(["m1", `name:${normalizeRookieName(nameOf(3))}`]), valueAt });
    expect(all.find((c) => c.key === "m1")).toBeUndefined();
    expect(all.find((c) => c.key === "m3")).toBeUndefined();
    expect(all.find((c) => c.key === "m9")).toMatchObject({ boardPlace: 4, marketPlace: 9, worth: valueAt(4), marketWorth: valueAt(9) });
    // Off the board: the market's read, neither a premium nor a discount.
    expect(all.find((c) => c.key === "m20")).toMatchObject({ boardPlace: null, marketPlace: 20, worth: valueAt(20), marketWorth: valueAt(20) });
    expect(all).toHaveLength(22);
  });

  it("matches a prospect with no Sleeper id by name, and puts one the market doesn't list past its last player", () => {
    const board: BoardRow[] = [
      { name: nameOf(4), position: "WR", sleeper_id: null, overall_rank: 1 },
      { name: "Nobody Lists Him", position: "TE", sleeper_id: null, overall_rank: 2 },
      { name: "Unranked Guy", position: "WR", sleeper_id: null, overall_rank: null },
    ];
    const all = slotCandidates({ board, market: MARKET, drafted: new Set(), valueAt });
    expect(all.find((c) => c.name === nameOf(4) && c.boardPlace === 1)?.marketPlace).toBe(4);
    expect(all.find((c) => c.name === "Nobody Lists Him")).toMatchObject({ boardPlace: 2, marketPlace: 25 });
    expect(all.find((c) => c.name === "Unranked Guy")).toBeUndefined();
    // The market's 4th player is listed once, as the board's.
    expect(all.filter((c) => c.marketPlace === 4)).toHaveLength(1);
  });
});

describe("one draft, read for the user", () => {
  it("reads every pick left once the order is set, and the user's next pick", () => {
    const n = night(draft({ status: "pre_draft" }));
    expect(n.row.group).toBe("pre");
    expect(n.reads.size).toBe(12);
    expect(n.pickNos.get("1|1")).toBe(2);
    expect(n.pickNos.get("2|3")).toBe(5);
    expect(n.next?.pickNo).toBe(2);
    // The user's 4th (the market's 9th) should be there at the 6th pick: it reads over what the market's list brings
    // (a little, this far ahead: the user's own pick before it may already have taken a player they like).
    const sixth = n.reads.get(6)!;
    expect(sixth.mine).toBe(true);
    expect(sixth.raw).toBeGreaterThan(0);
    expect(pickShare(n, { season: 2027, round: 2, rosterId: 1 })).toBe(sixth.share);
    expect(pickRead(n, { season: 2027, round: 2, rosterId: 1 })?.targets.length).toBeGreaterThan(0);
  });

  it("follows a pick to the roster that holds it, by the roster it came from", () => {
    // Bob's first (the 4th pick) was traded to me.
    const n = night(draft({ status: "pre_draft" }), [], [{ season: "2027", round: 1, roster_id: 2, owner_id: 1, previous_owner_id: 2 }]);
    expect(n.pickNos.get("1|2")).toBe(4);
    expect(n.reads.get(4)!.mine).toBe(true);
    expect(n.row.mine.map((p) => p.pickNo)).toEqual([2, 4, 6, 10]);
  });

  it("reads nothing for another class, a thin board, no market list, no pick values, or an order not set", () => {
    const d = draft({ status: "pre_draft" });
    expect(night(d, [], [], { classYear: 2028 }).reads.size).toBe(0);
    expect(night(d, [], [], { board: BOARD.slice(0, MIN_BOARD_RANKED - 1) }).reads.size).toBe(0);
    expect(night(d, [], [], { market: [] }).reads.size).toBe(0);
    expect(night(d, [], [], { valueAt: null }).reads.size).toBe(0);
    const unset = night(draft({ status: "pre_draft", draft_order: null }));
    expect(unset.reads.size).toBe(0);
    expect(unset.pickNos.size).toBe(0);
    // Another season's pick is never this draft's.
    expect(pickShare(night(d), { season: 2028, round: 1, rosterId: 1 })).toBe(0);
    expect(pickShare(null, { season: 2027, round: 1, rosterId: 1 })).toBe(0);
  });

  it("during the draft reads only the picks left, and knows the ones already made", () => {
    const picks = [made(1, 3, 1), made(2, 1, 2), made(3, 4, 3)];
    const n = night(draft(), picks);
    expect(n.row.group).toBe("drafting");
    expect([...n.reads.keys()][0]).toBe(4);
    expect(pickIsUsed(n, { season: 2027, round: 1, rosterId: 1 })).toBe(true);
    expect(pickIsUsed(n, { season: 2027, round: 2, rosterId: 1 })).toBe(false);
    expect(pickIsUsed(n, { season: 2028, round: 1, rosterId: 1 })).toBe(false);
    expect(pickRead(n, { season: 2027, round: 1, rosterId: 1 })).toBeNull();
    // Before a draft starts nothing is used.
    expect(pickIsUsed(night(draft({ status: "pre_draft" })), { season: 2027, round: 1, rosterId: 1 })).toBe(false);
    expect(pickIsUsed(null, { season: 2027, round: 1, rosterId: 1 })).toBe(false);
  });

  it("is on the clock when the pick up is the user's, with everyone left there", () => {
    const n = night(draft(), [made(1, 3, 1)]);
    expect(n.row.group).toBe("clock");
    const up = n.reads.get(2)!;
    expect(up.ahead).toBe(0);
    expect(up.targets[0]).toMatchObject({ key: "m2", there: 1 });
  });

  it("stamps a draft under way by its picks made, for a kept board", () => {
    expect(draftStamp(night(draft({ status: "pre_draft" })))).toBeNull();
    expect(draftStamp(null)).toBeNull();
    expect(draftStamp(night(draft(), [made(1, 3, 1)]))).toBe("d1:1");
    expect(draftStamp(night(draft(), [made(1, 3, 1), made(2, 1, 2)]))).toBe("d1:2");
  });
});

describe("the words", () => {
  it("says what a pick is worth next to its price", () => {
    expect(shareText(0.32)).toBe("worth 32% more to you than its price");
    expect(shareText(-0.18)).toBe("worth 18% less to you than its price");
    expect(shareText(0)).toBe("worth about its price to you");
  });

  it("names the user's likeliest picks and what to do with the pick", () => {
    // Four picks in, the market's 9th (the user's 4th) is the best player left on the user's board.
    const n = night(draft(), [made(1, 3, 1), made(2, 1, 2), made(3, 4, 3), made(4, 2, 4)]);
    const sixth = n.reads.get(6)!;
    expect(sixth.targets[0].key).toBe("m9");
    expect(targetsText(sixth, 1)).toMatch(/^[A-Z][a-z]+ Rookie \d+%$/);
    expect(shareCall(sixth)).toBe("Your guy should be there");
    expect(shareCall({ ...sixth, share: -DRAFT_NIGHT_MODEL.floor })).toBe("Trade-down spot");
    expect(shareCall({ ...sixth, share: 0 })).toBeNull();
    expect(shareCall(null)).toBeNull();
  });
});

describe("To-Do and Alerts", () => {
  const NOW = 5_000 + 3 * 3_600_000;

  it("lists a To-Do item for each draft the user is on the clock in, and none otherwise", () => {
    const clock = night(draft(), [made(1, 3, 1)]);
    const waiting = night(draft({ draft_id: "d2", league_id: "L2" }), [made(1, 3, 1), made(2, 1, 2)]);
    const items = draftClockActions([clock, waiting], NOW);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ key: "draftClock:d1:2", kind: "draftClock", leagueId: "L1", title: "You're on the clock: pick 1.02", deadline: null });
    expect(items[0].detail).toContain("on the clock 3h");
    expect(items[0].detail).toContain(nameOf(2));
  });

  it("alerts once for the clock, and for a pick coming up that reads over or under its price", () => {
    const clock = night(draft(), [made(1, 3, 1)]);
    const alerts = draftNightAlerts([clock], NOW);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ id: "draft-clock-d1-2", severity: "high", leagueId: "L1" });
    // Four picks made: the user's next (the 6th) is one pick away, and the market's 9th should still be there.
    const soon = night(draft(), [made(1, 3, 1), made(2, 1, 2), made(3, 4, 3), made(4, 2, 4)]);
    expect(soon.row.myNextIn).toBe(1);
    expect(soon.next!.share).toBeGreaterThan(0);
    const coming = draftNightAlerts([soon], NOW);
    expect(coming).toHaveLength(1);
    expect(coming[0].id).toBe("draft-slot-d1-6-over");
    expect(coming[0].detail).toContain("In 1 pick.");
    // Too far off, or nothing to say: no alert.
    expect(draftNightAlerts([soon], NOW, 0)).toHaveLength(0);
    expect(draftNightAlerts([night(draft({ status: "pre_draft" }))], NOW)).toHaveLength(0);
  });

  it("a startup on the clock: the To-Do item and the alert say so, with no slot read (startup draft plan S1)", () => {
    const startup = draft({ settings: { teams: 4, rounds: 25, pick_timer: 8 * 3600 } });
    const n = night(startup, [made(1, 3, 1)], [], { board: [], classYear: null, market: [], valueAt: null });
    expect(n.row.kind).toBe("startup");
    expect(n.reads.size).toBe(0);
    const items = draftClockActions([n], NOW);
    expect(items[0].title).toBe("You're on the clock: pick 1.02");
    expect(items[0].detail).toBe("Startup draft · on the clock 3h");
    const alerts = draftNightAlerts([n], NOW);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ id: "draft-clock-d1-2", detail: "Your startup draft is waiting on you." });
  });
});
