import { describe, expect, it } from "vitest";
import {
  AUTO_BOARD_MIN_RANKED, autoBoardName, autoDraftName, boardSnapshotDue, draftsToSave, isDraftSaved,
  leagueDraftSnapshotData, savedDraftKeys, uniqueName,
} from "../../../lib/helpers/autoSnapshots";
import type { ListedDraft } from "../../../lib/helpers/myDrafts";
import type { SleeperDraftPick } from "../../../lib/types";

const draft = (over: Partial<ListedDraft> = {}): ListedDraft => ({
  draft_id: "d1", league_id: "L1", season: "2026", status: "complete", type: "linear",
  settings: { teams: 4, rounds: 2 }, draft_order: { u1: 1, u2: 2, u3: 3, u4: 4 },
  ...over,
} as ListedDraft);

const pick = (pick_no: number, player_id: string, picked_by: string, round = Math.ceil(pick_no / 4)): SleeperDraftPick =>
  ({ pick_no, player_id, picked_by, round, metadata: { first_name: "P", last_name: player_id, position: "WR", team: "KC" } } as unknown as SleeperDraftPick);

const sameChain = (id: string) => (id === "OLD" ? "L1" : id);

describe("saved draft keys", () => {
  it("knows a draft by its id and by its league chain and season", () => {
    const keys = savedDraftKeys([
      { name: "a", leagueId: "OLD", season: "2025", draftId: null },
      { name: "b", leagueId: "L2", season: "2026", draftId: "d9" },
    ], sameChain);
    expect(isDraftSaved(draft({ league_id: "L1", season: "2025", draft_id: "x" }), keys, sameChain)).toBe(true);
    expect(isDraftSaved(draft({ draft_id: "d9", league_id: "L3" }), keys, sameChain)).toBe(true);
    expect(isDraftSaved(draft({ league_id: "L1", season: "2026" }), keys, sameChain)).toBe(false);
  });

  it("saves only finished drafts with picks read, not saved and not tried", () => {
    const drafts = [
      draft({ draft_id: "done" }),
      draft({ draft_id: "live", status: "drafting" }),
      draft({ draft_id: "empty", league_id: "L5" }),
      draft({ draft_id: "tried", league_id: "L6" }),
      draft({ draft_id: "saved", league_id: "L7" }),
      // A finished startup is not a rookie draft (startup draft plan S1: the watch lists startups too).
      draft({ draft_id: "startup", league_id: "L8", settings: { teams: 12, rounds: 30 } }),
    ];
    const picks = (id: string) => (id === "empty" ? 0 : 3);
    const out = draftsToSave(drafts, picks, new Set(["draft:saved"]), new Set(["tried"]), sameChain);
    expect(out.map((d) => d.draft_id)).toEqual(["done"]);
  });
});

describe("names", () => {
  it("numbers a name that is taken", () => {
    expect(uniqueName("A", new Set())).toBe("A");
    expect(uniqueName("A", new Set(["A", "A (2)"]))).toBe("A (3)");
    expect(autoDraftName("Dynasty Bros", "2027")).toBe("Dynasty Bros 2027 rookie draft");
    expect(autoBoardName(2027, "before")).toBe("2027 board, before the NFL draft");
  });
});

describe("leagueDraftSnapshotData", () => {
  it("lays the picks out as the Live Draft Board's Save Snapshot does, with the draft id", () => {
    const data = leagueDraftSnapshotData({
      draft: draft(),
      picks: [pick(5, "p5", "u2"), pick(1, "p1", "u1")],
      rosters: [],
      userMap: { u1: "Alpha", u2: "Bravo" },
      leagueName: "League One",
      poolRankOf: (id) => (id === "p1" ? 3 : 0),
      playerOf: (id) => (id === "p1" ? { full_name: "Player One", position: "RB", team: "DAL" } : undefined),
    });
    expect(data.draftId).toBe("d1");
    expect(data.auto).toBe(true);
    expect(data.numTeams).toBe(4);
    expect(data.numRounds).toBe(2);
    expect(data.headers.map((h) => h.username)).toEqual(["Alpha", "Bravo", "Team 3", "Team 4"]);
    expect(data.picks.map((p) => p.slot)).toEqual(["1.01", "2.01"]);
    expect(data.picks[0]).toMatchObject({ name: "Player One", position: "RB", team: "DAL", drafterName: "Alpha", poolRank: 3 });
    expect(data.picks[1]).toMatchObject({ name: "P p5", position: "WR", drafterName: "Bravo", poolRank: 0 });
  });

  it("falls back to slot_to_roster_id and the rosters' owners for the columns", () => {
    const data = leagueDraftSnapshotData({
      draft: draft({ draft_order: null, slot_to_roster_id: { "1": 7, "2": 8 } }),
      picks: [],
      rosters: [{ roster_id: 7, owner_id: "u7" }, { roster_id: 8, owner_id: "u8" }],
      userMap: { u7: "Seven" },
      leagueName: "L",
      poolRankOf: () => 0,
      playerOf: () => undefined,
    });
    expect(data.headers.slice(0, 2)).toEqual([
      { slot: 1, userId: "u7", username: "Seven" },
      { slot: 2, userId: "u8", username: "Team 2" },
    ]);
  });
});

describe("boardSnapshotDue", () => {
  const base = {
    classYear: 2027, ranked: AUTO_BOARD_MIN_RANKED, dormant: false, nflDraftOver: false,
    classDrafts: [], savedAt: new Map<string, string>(), now: new Date(2027, 3, 10, 12),
  };

  it("saves the board before the NFL draft, once a day", () => {
    expect(boardSnapshotDue(base)).toEqual({ name: "2027 board, before the NFL draft", phase: "before" });
    const today = new Map([["2027 board, before the NFL draft", new Date(2027, 3, 10, 8).toISOString()]]);
    expect(boardSnapshotDue({ ...base, savedAt: today })).toBeNull();
    const yesterday = new Map([["2027 board, before the NFL draft", new Date(2027, 3, 9, 8).toISOString()]]);
    expect(boardSnapshotDue({ ...base, savedAt: yesterday })?.phase).toBe("before");
  });

  it("never in Weeks 1–17, without a class, or with too few ranked", () => {
    expect(boardSnapshotDue({ ...base, dormant: true })).toBeNull();
    expect(boardSnapshotDue({ ...base, classYear: null })).toBeNull();
    expect(boardSnapshotDue({ ...base, ranked: AUTO_BOARD_MIN_RANKED - 1 })).toBeNull();
  });

  it("after the NFL draft until every rookie draft of the class is done", () => {
    const after = { ...base, nflDraftOver: true };
    expect(boardSnapshotDue(after)?.name).toBe("2027 board, after the NFL draft");
    expect(boardSnapshotDue({ ...after, classDrafts: [{ status: "complete" }, { status: "drafting" }] })?.phase).toBe("after");
    expect(boardSnapshotDue({ ...after, classDrafts: [{ status: "complete" }, { status: "complete" }] })).toBeNull();
  });
});
