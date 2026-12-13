// Practice draft plan P4 (2026-12-12): the rest of the app follows a practice draft, and a practice never reaches what
// is saved, sent or pushed. The practices here are played by the real engines (practiceDraft.ts, practiceRookie.ts),
// then handed to each writer's own gate: saved startups, saved rookie drafts, the push, the kept alerts, the offer log.

import { describe, it, expect } from "vitest";
import {
  practiceListedDraft, practiceRun, practiceSession, practiceSetup, practiceStart, practiceTake, practiceMovePick,
  type PracticePlayer, type PracticePool, type PracticeSession, type PracticeState,
} from "@/lib/helpers/practiceDraft";
import {
  rookiePracticePlan, rookiePracticePool, rookiePracticeRun, rookiePracticeSession, rookiePracticeSetup, rookiePracticeStart,
  rookiePracticeMarket, rookiePracticeMovePick, type RookiePracticeSession, type RookiePracticeState,
} from "@/lib/helpers/practiceRookie";
import {
  PRACTICE_FOLLOW_MS, isLoggableAttempt, isPracticeAlertId, keepableAlerts, practicesToFollow, rookiePracticeWatchDraft,
  watchedRookiePractice, watchedStartupPractice,
} from "@/lib/helpers/practiceWatch";
import { draftPickOrder, isPracticeDraftId, myDraftRow, type ListedDraft } from "@/lib/helpers/myDrafts";
import { startupsToSave } from "@/lib/helpers/startupSnapshot";
import { draftsToSave } from "@/lib/helpers/autoSnapshots";
import { draftClockPushes } from "@/lib/helpers/draftClockPush";
import { draftClockActions, draftNightAlerts, leagueDraftNight } from "@/lib/helpers/draftNight/draftNight";
import type { AlertsCenterItem, RookieBoardPlayer, SleeperRoster, TradeAttempt } from "@/lib/types";

const TEAMS = 4;
const ROSTERS = Array.from({ length: TEAMS }, (_, i) => ({ roster_id: i + 1, owner_id: i === 1 ? "me" : `u${i + 1}`, co_owners: null })) as SleeperRoster[];
const USERS = { me: "Me", u1: "Ann", u3: "Cy", u4: "Di" };
const T0 = Date.UTC(2026, 11, 12, 20);

// ── A startup practice (16 rounds, 4 teams; his roster 2 in column 2) ──
const POS = ["QB", "RB", "WR", "TE"];
const player = (i: number): PracticePlayer => ({ key: `p${i}`, playerId: `p${i}`, name: `Player Number${i}`, pos: POS[(i - 1) % 4], team: "KC", age: 23, usual: i });
const POOL: PracticePool = { players: Array.from({ length: 120 }, (_, i) => player(i + 1)), kickers: [] };
const startupState = (): PracticeState => practiceStart(practiceSetup({
  seed: 11, leagueId: "L1", season: "2027", teams: TEAMS, rounds: 16, kind: "rookies", slots: { QB: 2, RB: 2, WR: 2, TE: 1 },
  rosterIds: [1, 2, 3, 4], myRosterId: 2, seat: 2, startedAt: T0,
}));
/** The room picks 1.01, he is on the clock at 1.02. */
const onTheClock = (): PracticeState => practiceRun(startupState(), POOL, { to: "mine" });
const startupSession = (state: PracticeState, touchedAt = T0): PracticeSession => practiceSession(state, POOL, touchedAt);

// ── A rookie practice (3 rounds, 4 teams, linear; his roster 2) ──
const rookie = (i: number): RookieBoardPlayer =>
  ({ player_id: `r${i}`, name: `Rookie ${String.fromCharCode(64 + i)}`, position: POS[i % 4], team: "", adp: i, fcValue: 5000 - i * 10 });
const MARKET = Array.from({ length: 30 }, (_, i) => rookie(i + 1));
const rookieState = (moved: Record<string, number> = {}): RookiePracticeState => {
  const picks = [1, 2, 3].flatMap((round) => ROSTERS.map((r) => ({
    season: "2027", round, roster_id: r.roster_id, owner_id: moved[`${round}|${r.roster_id}`] ?? r.roster_id,
  })));
  const plan = rookiePracticePlan({ picks, rosters: ROSTERS, myRosterId: 2, boardClass: 2027 });
  if (!plan.ok) throw new Error(plan.why);
  return rookiePracticeStart(rookiePracticeSetup(plan.plan, { seed: 5, leagueId: "L1", startedAt: T0 }));
};
const rookieSession = (state: RookiePracticeState, touchedAt = T0): RookiePracticeSession =>
  rookiePracticeSession(state, rookiePracticePool(MARKET), touchedAt);

const rowOf = (w: ReturnType<typeof watchedStartupPractice>) => myDraftRow({
  draft: w.draft, leagueName: "Alpha", userId: "me", rosters: ROSTERS, userMap: USERS, tradedPicks: w.tradedPicks, picks: w.picks, kind: w.kind,
});

describe("a practice as the watch reads a draft", () => {
  it("a startup practice: Sleeper's shape with a practice id, his pick on the clock, no pick clock", () => {
    const w = watchedStartupPractice(startupSession(onTheClock()), "me");
    expect(isPracticeDraftId(w.draft.draft_id)).toBe(true);
    expect(w.kind).toBe("startup");
    expect(w.picks).toHaveLength(1);
    const row = rowOf(w);
    expect(row.practice).toBe(true);
    expect(row.kind).toBe("startup");
    expect(row.group).toBe("clock");
    expect(row.current?.slot).toBe("1.02");
    expect(row.currentTeam).toBe("You");
    // A practice waits on him: no "on the clock 3d" from the day it was begun.
    expect(row.onClockSince).toBeNull();
  });

  it("a practice startup of six rounds or fewer is still a startup", () => {
    const short = practiceStart(practiceSetup({
      seed: 1, leagueId: "L1", season: "2027", teams: TEAMS, rounds: 5, kind: "rookies", slots: { QB: 1, RB: 1, WR: 1, TE: 1 }, rosterIds: [1, 2, 3, 4], myRosterId: 2,
    }));
    expect(rowOf(watchedStartupPractice(startupSession(short), "me")).kind).toBe("startup");
  });

  it("a session kept before P4 has no touchedAt: its start stands in", () => {
    const s = practiceSession(onTheClock(), POOL);
    expect(s.touchedAt).toBeUndefined();
    expect(watchedStartupPractice(s, "me").touchedAt).toBe(T0);
  });

  it("a rookie practice: the order is put back as Sleeper's columns and pick trades, and reads the same", () => {
    // 1|4 → 2: his roster holds Di's 1st; 2|1 → 3 also traded before; then 3.03 moved by hand to him.
    const moved = rookiePracticeMovePick(rookieState({ "1|4": 2, "2|1": 3 }), 11, 2);
    if (!moved.ok) throw new Error(moved.why);
    const { draft, tradedPicks } = rookiePracticeWatchDraft(moved.state);
    const read = draftPickOrder(draft, ROSTERS, tradedPicks);
    expect(read.map((p) => p.ownerRosterId)).toEqual(moved.state.setup.order.map((o) => o.rosterId));
    const w = watchedRookiePractice(rookieSession(moved.state), "me");
    expect(w.kind).toBe("rookie");
    expect(w.market.length).toBeGreaterThan(0);
    expect(w.market.map((m) => m.player_id)).toEqual(rookiePracticeMarket(rookiePracticePool(MARKET)).map((m) => m.player_id));
    const row = myDraftRow({ draft: w.draft, leagueName: "Alpha", userId: "me", rosters: ROSTERS, userMap: USERS, tradedPicks: w.tradedPicks, picks: w.picks });
    expect(row.mine.map((p) => p.slot)).toEqual(moved.state.setup.order.filter((o) => o.rosterId === 2).map((o) => o.slot));
  });

  it("a rookie practice of kicker picks, where round 1's holders repeat, still gives every pick to its holder", () => {
    const kickers = [1, 2].flatMap((round) => [3, 3, 4, 2].map((owner, i) => ({
      season: "2027", round, roster_id: owner, owner_id: owner, slot: `${round}.${String(i + 1).padStart(2, "0")}`, kicker: { player_id: `k${round}${i}`, name: "K" },
    })));
    const plan = rookiePracticePlan({ picks: kickers as never, rosters: ROSTERS, myRosterId: 2, boardClass: 2027 });
    if (!plan.ok) throw new Error(plan.why);
    const state = rookiePracticeStart(rookiePracticeSetup(plan.plan, { seed: 5, leagueId: "L1", startedAt: T0 }));
    const { draft, tradedPicks } = rookiePracticeWatchDraft(state);
    expect(new Set(Object.values(draft.slot_to_roster_id ?? {})).size).toBe(TEAMS);
    expect(draftPickOrder(draft, ROSTERS, tradedPicks).map((p) => p.ownerRosterId)).toEqual(state.setup.order.map((o) => o.rosterId));
  });
});

describe("which practices the rest of the app follows", () => {
  const startupW = (touchedAt = T0) => watchedStartupPractice(startupSession(onTheClock(), touchedAt), "me");
  const rookieW = () => watchedRookiePractice(rookieSession(rookieState()), "me");
  const real = (over: Partial<ListedDraft>): ListedDraft =>
    ({ draft_id: "D1", league_id: "L1", season: "2027", status: "pre_draft", type: "snake", settings: { teams: 4, rounds: 25 }, ...over }) as ListedDraft;

  it("one moved within a day; a day left alone drops out", () => {
    expect(practicesToFollow([startupW()], [], T0 + PRACTICE_FOLLOW_MS - 1)).toHaveLength(1);
    expect(practicesToFollow([startupW()], [], T0 + PRACTICE_FOLLOW_MS)).toHaveLength(0);
  });

  it("a finished practice drops out", () => {
    const done = practiceRun(startupState(), POOL, { to: "end", seat: "room" });
    expect(practicesToFollow([watchedStartupPractice(startupSession(done), "me")], [], T0)).toHaveLength(0);
  });

  it("a startup practice is set aside while the league's startup is under way, not before it starts", () => {
    expect(practicesToFollow([startupW()], [real({ status: "drafting" })], T0)).toHaveLength(0);
    expect(practicesToFollow([startupW()], [real({ status: "pre_draft" })], T0)).toHaveLength(1);
    // Another league's startup, or the league's rookie draft, sets nothing aside.
    expect(practicesToFollow([startupW()], [real({ status: "drafting", league_id: "L2" })], T0)).toHaveLength(1);
  });

  it("a rookie practice is set aside once the league's rookie draft of its class has started or finished", () => {
    const rookieDraft = (over: Partial<ListedDraft>) => real({ settings: { teams: 4, rounds: 3 }, ...over });
    expect(practicesToFollow([rookieW()], [rookieDraft({ status: "pre_draft" })], T0)).toHaveLength(1);
    expect(practicesToFollow([rookieW()], [rookieDraft({ status: "drafting" })], T0)).toHaveLength(0);
    expect(practicesToFollow([rookieW()], [rookieDraft({ status: "complete" })], T0)).toHaveLength(0);
    // Last year's finished rookie draft is another class.
    expect(practicesToFollow([rookieW()], [rookieDraft({ status: "complete", season: "2026" })], T0)).toHaveLength(1);
  });
});

describe("a practice never reaches what is saved, sent or pushed", () => {
  it("saved startups: a practice startup under way or finished is never owed a save", () => {
    const live = practiceListedDraft(onTheClock());
    const done = practiceListedDraft(practiceRun(startupState(), POOL, { to: "end", seat: "room" }));
    const realOne = { ...live, draft_id: "REAL" } as ListedDraft;
    const owed = startupsToSave([live, done, realOne], () => 5, new Map(), new Set(), T0);
    expect(owed.map((x) => x.draft.draft_id)).toEqual(["REAL"]);
  });

  it("saved rookie drafts: a finished practice rookie draft is never saved", () => {
    const done = rookiePracticeRun(rookieState(), rookiePracticePool(MARKET), { to: "end", seat: "room" });
    const { draft } = rookiePracticeWatchDraft(done);
    expect(draft.status).toBe("complete");
    const realOne = { ...draft, draft_id: "REAL" } as ListedDraft;
    expect(draftsToSave([draft, realOne], () => 12, new Set(), new Set(), (id) => id).map((d) => d.draft_id)).toEqual(["REAL"]);
  });

  it("the push: on the clock in a practice sends nothing", () => {
    const row = rowOf(watchedStartupPractice(startupSession(onTheClock()), "me"));
    expect(row.group).toBe("clock");
    expect(draftClockPushes(row, T0)).toEqual([]);
    // The same row as a real draft's would be pushed.
    expect(draftClockPushes({ ...row, draftId: "REAL", practice: false }, T0)).toHaveLength(1);
  });

  it("the alerts: a practice's are said as practice and never kept; a real draft's are kept", () => {
    const w = watchedStartupPractice(startupSession(onTheClock()), "me");
    const row = rowOf(w);
    const night = leagueDraftNight({ draft: w.draft, row, rosters: ROSTERS, tradedPicks: w.tradedPicks, picks: w.picks, board: [], classYear: null, market: [], valueAt: null });
    const alerts = draftNightAlerts([night], T0);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].title).toMatch(/^Practice: on the clock in Alpha: pick 1\.02/);
    expect(isPracticeAlertId(alerts[0].id)).toBe(true);
    const realAlert = draftNightAlerts([{ ...night, row: { ...row, draftId: "REAL", practice: false } }], T0);
    expect(keepableAlerts([...alerts, ...realAlert] as AlertsCenterItem[]).map((a) => a.id)).toEqual(realAlert.map((a) => a.id));
    // Other alerts that mention a practice (an injury report's "practice") are kept.
    expect(isPracticeAlertId("practice-status-123")).toBe(false);
    // To-Do says it is a practice.
    expect(draftClockActions([night], T0)[0].title).toBe("Practice: you're on the clock: pick 1.02");
  });

  it("the offer log: never a trade of startup picks or anything naming a practice", () => {
    const pick = (key: string) => ({ key, label: key, value: 1 });
    const attempt = (give: string[], get: string[]) => ({ give_picks: give.map(pick), receive_picks: get.map(pick) }) as Pick<TradeAttempt, "give_picks" | "receive_picks">;
    expect(isLoggableAttempt(attempt(["2027-1-3"], ["2028-2-1"]))).toBe(true);
    expect(isLoggableAttempt(attempt(["startup:28"], []))).toBe(false);
    expect(isLoggableAttempt(attempt([], ["practice-L1-7:12"]))).toBe(false);
  });

  it("moving a pick in a practice changes the practice alone: a pure step, nothing else is called", () => {
    const s = onTheClock();
    const r = practiceMovePick(s, 3, 2);
    if (!r.ok) throw new Error(r.why);
    expect(s.setup.trades).toEqual([]);
    expect(r.state.setup.trades).toEqual([{ round: 1, rosterId: 3, ownerId: 2 }]);
    // His picks: 1.02 and now 1.03 too.
    const take = practiceTake(r.state, POOL, "p2");
    if (!take.ok) throw new Error(take.why);
    expect(rowOf(watchedStartupPractice(startupSession(take.state), "me")).group).toBe("clock");
  });
});
