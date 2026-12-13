// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import type { LeagueOverviewEntry, RookieBoardPlayer, SleeperLeague, SleeperRoster } from "@/lib/types";
import type { ListedDraft } from "@/lib/helpers/myDrafts";
import type { MyDraftsCheck } from "@/hooks/useMyDrafts";
import { pickIsUsed } from "@/lib/helpers/draftNight/draftNight";
import { practiceRun, practiceSession, practiceSetup, practiceStart, type PracticePool } from "@/lib/helpers/practiceDraft";
import {
  rookiePracticePlan, rookiePracticePool, rookiePracticeRun, rookiePracticeSession, rookiePracticeSetup, rookiePracticeStart,
} from "@/lib/helpers/practiceRookie";
import { PRACTICE_FOLLOW_MS, watchedRookiePractice, watchedStartupPractice, type WatchedPractice } from "@/lib/helpers/practiceWatch";

// Practice draft plan P4 (2026-12-12): the app's one draft watch follows the practices kept on this device, also with
// the watch itself off (Weeks 1-17), and keeps them apart: the site's phase (`live`), the kept alerts (`nights`), the
// saved drafts and the league re-reads never see one; the banner, To-Do and All My Drafts read `practices` /
// `practiceClock`, and the Trade Hub reads `followed`.

vi.mock("@/hooks/useLeaguePositionalValues", () => ({ useLeaguePositionalValues: () => ({ values: null }) }));

import { useDraftNight } from "@/hooks/useDraftNight";

const ROSTERS = [1, 2, 3, 4].map((id) => ({ roster_id: id, owner_id: id === 2 ? "me" : `u${id}`, co_owners: null }) as SleeperRoster);
const LEAGUE = { league_id: "L1", name: "Alpha", season: "2027" } as SleeperLeague;
const OVERVIEW = { L1: { league: LEAGUE, picks: [], rosters: ROSTERS, userMap: { me: "Me" }, tradedPicks: [] } as LeagueOverviewEntry };
const T0 = Date.UTC(2026, 11, 12, 20);

const POS = ["QB", "RB", "WR", "TE"];
const POOL: PracticePool = {
  players: Array.from({ length: 120 }, (_, i) => ({ key: `p${i + 1}`, playerId: `p${i + 1}`, name: `Player Number${i + 1}`, pos: POS[i % 4], team: "KC", age: 23, usual: i + 1 })),
  kickers: [],
};
/** A startup practice with him on the clock at 1.02. */
const startupPractice = (touchedAt = T0): WatchedPractice => {
  const state = practiceRun(practiceStart(practiceSetup({
    seed: 11, leagueId: "L1", season: "2027", teams: 4, rounds: 16, kind: "rookies", slots: { QB: 2, RB: 2, WR: 2, TE: 1 },
    rosterIds: [1, 2, 3, 4], myRosterId: 2, seat: 2, startedAt: T0,
  })), POOL, { to: "mine" });
  return watchedStartupPractice(practiceSession(state, POOL, touchedAt), "me");
};
const MARKET: RookieBoardPlayer[] = Array.from({ length: 30 }, (_, i) =>
  ({ player_id: `r${i + 1}`, name: `Rookie ${String.fromCharCode(65 + i)}`, position: POS[i % 4], team: "", adp: i + 1, fcValue: 5000 - i * 10 }));
/** A rookie practice of the 2027 class with the room's first pick made (1.01, Ann's). */
const rookiePractice = (): WatchedPractice => {
  const picks = [1, 2, 3].flatMap((round) => ROSTERS.map((r) => ({ season: "2027", round, roster_id: r.roster_id, owner_id: r.roster_id })));
  const plan = rookiePracticePlan({ picks, rosters: ROSTERS, myRosterId: 2, boardClass: 2027 });
  if (!plan.ok) throw new Error(plan.why);
  const pool = rookiePracticePool(MARKET);
  const state = rookiePracticeRun(rookiePracticeStart(rookiePracticeSetup(plan.plan, { seed: 5, leagueId: "L1", startedAt: T0 })), pool, { to: "one", seat: "user" });
  return watchedRookiePractice(rookiePracticeSession(state, pool, T0), "me");
};
const realRookieDraft = (status: string): ListedDraft => ({
  draft_id: "R1", league_id: "L1", season: "2027", status, type: "linear", start_time: 0, last_picked: 0,
  slot_to_roster_id: { 1: 1, 2: 2, 3: 3, 4: 4 }, settings: { teams: 4, rounds: 3 }, metadata: {},
}) as unknown as ListedDraft;

const run = (practices: WatchedPractice[], check: MyDraftsCheck | null, now = T0 + 60_000) => renderHook(() => useDraftNight({
  watch: { check, error: null, refreshing: false, refresh: () => {} },
  userId: "me", leagues: [LEAGUE], leagueOverviewData: OVERVIEW, prospects: [], market: [], pickValues: {}, players: {},
  practices, practiceNow: now,
})).result.current;
const checkOf = (drafts: ListedDraft[]): MyDraftsCheck => ({ drafts, entries: new Map(), failed: [], read: 0, checkedAt: T0 });

describe("draft night follows a practice", () => {
  it("with the watch off (Weeks 1-17): the practice is read, and nothing real is touched", () => {
    const state = run([startupPractice()], null);
    expect(state.practices.map((n) => [n.row.kind, n.row.group, n.row.practice])).toEqual([["startup", "clock", true]]);
    expect(state.practiceClock).toHaveLength(1);
    expect(state.practiceClock[0].row.current?.slot).toBe("1.02");
    // The site's phase, the kept alerts and the saved drafts read these: none of them sees the practice.
    expect(state.rows).toEqual([]);
    expect(state.clock).toEqual([]);
    expect(state.nights).toEqual([]);
    expect(state.live).toBe(0);
    expect(state.byLeague.size).toBe(0);
    // A startup is never the league's rookie draft, a practice one neither.
    expect(state.followed.size).toBe(0);
  });

  it("a rookie practice stands in for the league's rookie draft in `followed` only", () => {
    const state = run([rookiePractice()], checkOf([realRookieDraft("pre_draft")]));
    expect(state.byLeague.get("L1")?.row.draftId).toBe("R1");
    const followed = state.followed.get("L1")!;
    expect(followed.row.practice).toBe(true);
    expect(followed.row.kind).toBe("rookie");
    // 1.01 is made in the practice: the Trade Hub drops it from the picks it offers while the practice is followed.
    expect(pickIsUsed(followed, { season: 2027, round: 1, rosterId: 1 })).toBe(true);
    expect(pickIsUsed(state.byLeague.get("L1"), { season: 2027, round: 1, rosterId: 1 })).toBe(false);
  });

  it("a practice left alone a day, or set aside by its real draft under way, is not followed", () => {
    expect(run([startupPractice(T0)], null, T0 + PRACTICE_FOLLOW_MS).practices).toEqual([]);
    const state = run([rookiePractice()], checkOf([realRookieDraft("drafting")]));
    expect(state.practices).toEqual([]);
    expect(state.followed.get("L1")?.row.draftId).toBe("R1");
  });
});
