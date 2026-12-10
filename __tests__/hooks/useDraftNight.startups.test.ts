// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import type { LeagueOverviewEntry, SleeperDraftPick, SleeperLeague, SleeperRoster, SleeperTradedPick } from "@/lib/types";
import type { ListedDraft } from "@/lib/helpers/myDrafts";
import type { MyDraftEntry } from "@/hooks/useMyDrafts";
import { pickIsUsed, pickShare } from "@/lib/helpers/draftNight/draftNight";

// Startup draft plan S1 (2026-12-09): draft night lists a startup (rows, the clock, the Alerts) but never puts it in
// `byLeague`, the league's rookie draft that the Trade Finder reads by round and roster: a startup's round 1 isn't
// the rookie 1st.

vi.mock("@/hooks/useLeaguePositionalValues", () => ({ useLeaguePositionalValues: () => ({ values: null }) }));

import { useDraftNight } from "@/hooks/useDraftNight";

const roster = (roster_id: number, owner_id: string) => ({ roster_id, owner_id, co_owners: null }) as SleeperRoster;
const ROSTERS = [roster(1, "me"), roster(2, "bob"), roster(3, "amy"), roster(4, "cal")];
const LEAGUE = { league_id: "L1", name: "Alpha", season: "2027" } as SleeperLeague;
// The league's traded picks: its rookie draft's.
const LEAGUE_TRADES: SleeperTradedPick[] = [{ season: "2027", round: 1, roster_id: 1, owner_id: 2, previous_owner_id: 1 }];
const OVERVIEW = { L1: { league: LEAGUE, picks: [], rosters: ROSTERS, userMap: { me: "Me", bob: "Bob" }, tradedPicks: LEAGUE_TRADES } as LeagueOverviewEntry };

const draft = (id: string, over: Partial<ListedDraft> = {}): ListedDraft =>
  ({
    draft_id: id, league_id: "L1", season: "2027", status: "drafting", type: "linear", start_time: 1_000, last_picked: 2_000,
    draft_order: { amy: 1, me: 2, cal: 3, bob: 4 }, settings: { teams: 4, rounds: 4 }, metadata: {}, ...over,
  }) as ListedDraft;
const made = (pick_no: number, roster_id: number) => ({ pick_no, roster_id, player_id: `p${pick_no}` }) as SleeperDraftPick;
const entry = (picks: SleeperDraftPick[], tradedPicks: SleeperTradedPick[] = []): MyDraftEntry =>
  ({ key: "k", picks, tradedPicks, fetchedAt: 0 });

const run = (drafts: ListedDraft[], entries: Record<string, MyDraftEntry>) => renderHook(() => useDraftNight({
  watch: { check: { drafts, entries: new Map(Object.entries(entries)), failed: [], read: 0, checkedAt: 10_000 }, error: null, refreshing: false, refresh: () => {} },
  userId: "me", leagues: [LEAGUE], leagueOverviewData: OVERVIEW, prospects: [], market: [], pickValues: {}, players: {},
})).result.current;

describe("draft night with a startup", () => {
  it("a startup on the clock: in the rows, the clock and the nights, never the league's read", () => {
    // Pick 1 made by Amy: the user's 1.02 is up.
    const state = run([draft("dS", { settings: { teams: 4, rounds: 25 } })], { dS: entry([made(1, 3)]) });
    expect(state.rows.map((r) => [r.draftId, r.kind, r.group])).toEqual([["dS", "startup", "clock"]]);
    expect(state.clock.map((n) => n.row.draftId)).toEqual(["dS"]);
    expect(state.nights.map((n) => n.row.draftId)).toEqual(["dS"]);
    expect(state.live).toBe(1);
    expect(state.byLeague.get("L1")).toBeUndefined();
  });

  it("a startup and the league's rookie draft at once: the league's read is the rookie draft's", () => {
    const state = run(
      [draft("dS", { settings: { teams: 4, rounds: 25 } }), draft("dR", { status: "pre_draft", last_picked: 0 })],
      { dS: entry(Array.from({ length: 8 }, (_, i) => made(i + 1, 1))), dR: entry([], LEAGUE_TRADES) },
    );
    const night = state.byLeague.get("L1")!;
    expect(night.row.draftId).toBe("dR");
    expect(night.row.kind).toBe("rookie");
    expect(state.nights.map((n) => n.row.draftId).sort()).toEqual(["dR", "dS"]);
    // Eight startup picks made: nothing marks a rookie pick used, and no slot premium comes from the startup.
    expect(pickIsUsed(night, { season: 2027, round: 1, rosterId: 3 })).toBe(false);
    expect(pickShare(night, { season: 2027, round: 1, rosterId: 3 })).toBe(0);
  });

  it("a startup's trades never fall back to the league's list (a rookie draft's)", () => {
    // Read failed for the startup (no entry): the league's round-1 trade must not hand the user's 1.02 to Bob.
    const state = run([draft("dS", { settings: { teams: 4, rounds: 25 } })], {});
    const row = state.rows[0];
    expect(row.current?.slot).toBe("1.01");
    expect(row.mine[0].slot).toBe("1.02");
  });
});
