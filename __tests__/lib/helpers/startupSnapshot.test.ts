// Startup draft plan S8 (2026-12-10): saved startups. Each startup is saved on its own: its board once, the first
// time the app sees it under way or finished, and its picks again when it finishes. The board is never rewritten, so
// the report and the grade a season on read the numbers the draft was made on.
import { describe, it, expect } from "vitest";
import type { ListedDraft } from "@/lib/helpers/myDrafts";
import { startupBoard } from "@/lib/helpers/startupBoard";
import { readStartup } from "@/lib/helpers/startupClass";
import { buildStartupPool } from "@/lib/helpers/startupPool";
import { startupReport } from "@/lib/helpers/startupReport";
import {
  STARTUP_SAVE_MAX_AGE_DAYS, buildStartupSnapshot, isStartupSnapshot, snapshotReportInput, startupSaveKey, startupSnapshotName, startupsToSave, withFinalPicks,
  type StartupSnapshotInput, type StartupSnapshotStatus,
} from "@/lib/helpers/startupSnapshot";
import type { SleeperDraftPick } from "@/lib/types";

const NOW = new Date(Date.UTC(2027, 0, 20, 18, 0));
const draft = (over: Partial<ListedDraft> = {}): ListedDraft => ({
  draft_id: "S1", league_id: "L1", season: "2027", status: "drafting", type: "snake", start_time: Date.UTC(2027, 0, 12, 18, 0),
  last_picked: Date.UTC(2027, 0, 19, 12, 0), settings: { teams: 2, rounds: 10, reversal_round: 3 }, metadata: {}, ...over,
}) as ListedDraft;
const pick = (pick_no: number, roster_id: number, player_id: string, position: string): SleeperDraftPick =>
  ({ pick_no, roster_id, player_id, round: Math.ceil(pick_no / 2), metadata: { first_name: "F", last_name: player_id, position, team: "KC", years_exp: "3" } }) as SleeperDraftPick;
const LEAGUE = { league_id: "L1", name: "New Startup", roster_positions: ["QB", "RB", "WR", "BN"], scoring_settings: { rec: 1 }, settings: { draft_rounds: 2 } };
const PLAYERS = {
  a: { full_name: "Alpha Back", position: "RB", team: "KC", age: 24.26 },
  b: { full_name: "Bravo Wide", position: "WR", team: "SF", age: 26 },
  z: { full_name: "Zero Worth", position: "WR", team: null, age: 30 },
};
const PICKS = [pick(1, 2, "a", "RB"), pick(2, 1, "k1", "K")];

function snapshotInput(over: Partial<StartupSnapshotInput> = {}): StartupSnapshotInput {
  const d = over.draft ?? draft();
  const picks = over.picks ?? PICKS;
  const read = readStartup({ draft: d, picks: picks as SleeperDraftPick[], league: LEAGUE as never });
  const pool = buildStartupPool({
    kind: read.kind, players: PLAYERS, market: { a: 8000, b: 6000 }, model: new Map([["a", 10000.4], ["b", 8000], ["z", 0]]),
    adp: new Map([["a", 1.54]]),
    picks: { season: "2027", teams: 2, rounds: 2, taken: read.kickers.length, values: { "2027-1.01": 8000, "2027-1.02": 6000, "2027-2.01": 3000, "2027-2.02": 1000 } },
  });
  return {
    draft: d, league: LEAGUE, read, rows: startupBoard(pool).rows, modelShare: pool.modelShare,
    sources: { modelRunAt: "2027-01-10T12:50:00Z", modeled: 2, values: "player", adpKey: "adp_dynasty_2qb", adpCount: 1 },
    picks, order: null, rosters: [{ roster_id: 1, owner_id: "me" }, { roster_id: 2, owner_id: null }] as never,
    userMap: { me: "My Team" }, myRosterIds: [1], now: NOW, ...over,
  };
}

describe("buildStartupSnapshot", () => {
  it("keeps the board as it stood, the picks so far and what a later read can't get back", () => {
    const s = buildStartupSnapshot(snapshotInput());
    expect(s).toMatchObject({
      v: 1, draftId: "S1", leagueId: "L1", leagueName: "New Startup", season: "2027", teams: 2, rounds: 10, kind: "kickers",
      draftType: "snake", reversalRound: 3, status: "live", boardAt: NOW.toISOString(), finishedAt: null,
      rosterPositions: ["QB", "RB", "WR", "BN"], scoring: { rec: 1 }, myRosterIds: [1], modelShare: 0.5,
      teamNames: [{ rosterId: 1, name: "My Team" }, { rosterId: 2, name: "Team 2" }],
    });
    // Rows worth nothing on both sides are left out; numbers are whole, age and ADP to a tenth.
    expect(s.rows.map((r) => r.key)).toEqual(["a", "pick:1.01", "b", "pick:1.02", "pick:2.01", "pick:2.02"]);
    expect(s.rows[0]).toEqual({
      key: "a", kind: "player", playerId: "a", name: "Alpha Back", pos: "RB", team: "KC", age: 24.3, market: 8000, model: 10000, own: null,
      blend: 9000, basis: "both", adp: 1.5, rank: 1, tier: 1,
    });
    expect(s.rows[1]).toMatchObject({ key: "pick:1.01", kind: "pick", own: 8000, blend: 8000, pick: { n: 1, slot: "1.01" } });
    // The kicker is saved as the rookie pick he stands for.
    expect(s.picks.map((p) => [p.pickNo, p.rosterId, p.playerId, p.kicker])).toEqual([[1, 2, "a", null], [2, 1, "k1", { n: 1, slot: "1.01" }]]);
    expect(isStartupSnapshot(JSON.parse(JSON.stringify(s)))).toBe(true);
    expect(startupSnapshotName(s)).toBe("New Startup 2027 startup");
  });

  it("a startup first seen finished is saved as done, at its last pick's time", () => {
    const s = buildStartupSnapshot(snapshotInput({ draft: draft({ status: "complete" }) }));
    expect(s).toMatchObject({ status: "done", finishedAt: new Date(Date.UTC(2027, 0, 19, 12, 0)).toISOString() });
  });

  it("the saved copy makes the same report as the live one", () => {
    const s = buildStartupSnapshot(snapshotInput());
    const r = startupReport(snapshotReportInput(JSON.parse(JSON.stringify(s))));
    expect(r.mine).toMatchObject({ rosterId: 1, name: "My Team", blend: 8000, rookiePicks: ["1.01"] });
    expect(r.teams.find((t) => t.rosterId === 2)).toMatchObject({ blend: 9000 });
  });
});

describe("withFinalPicks", () => {
  it("writes the final picks and leaves the board and its date alone", () => {
    const live = buildStartupSnapshot(snapshotInput());
    const picks = [...PICKS, pick(3, 1, "b", "WR")];
    const done = draft({ status: "complete", last_picked: Date.UTC(2027, 1, 2, 9, 0) });
    const later = new Date(Date.UTC(2027, 1, 3, 8, 0));
    const out = withFinalPicks(live, { draft: done, read: readStartup({ draft: done, picks, league: LEAGUE as never }), picks, order: null, now: later });
    expect(out.status).toBe("done");
    expect(out.finishedAt).toBe(new Date(Date.UTC(2027, 1, 2, 9, 0)).toISOString());
    expect(out.picks).toHaveLength(3);
    expect(out.boardAt).toBe(live.boardAt);
    expect(out.rows).toBe(live.rows);
  });
});

describe("startupsToSave", () => {
  const rookie = draft({ draft_id: "R1", settings: { teams: 2, rounds: 4 } });
  const counts = (n: number) => () => n;
  const none = new Map<string, StartupSnapshotStatus>();
  const AT = NOW.getTime();
  const DAY = 86_400_000;

  it("a startup under way or finished that was never saved gets its board; a rookie draft never", () => {
    expect(startupsToSave([draft(), rookie], counts(5), none, new Set(), AT).map((x) => [x.draft.draft_id, x.action])).toEqual([["S1", "board"]]);
    expect(startupsToSave([draft({ status: "complete" })], counts(5), none, new Set(), AT)[0].action).toBe("board");
  });

  it("not before it starts, before its picks are read, or for an auction", () => {
    expect(startupsToSave([draft({ status: "pre_draft" })], counts(5), none, new Set(), AT)).toEqual([]);
    expect(startupsToSave([draft()], counts(0), none, new Set(), AT)).toEqual([]);
    expect(startupsToSave([draft({ type: "auction" })], counts(5), none, new Set(), AT)).toEqual([]);
  });

  it("one saved while under way gets its final picks once it finishes, and nothing after that", () => {
    const live = new Map<string, StartupSnapshotStatus>([["S1", "live"]]);
    expect(startupsToSave([draft()], counts(5), live, new Set(), AT)).toEqual([]);
    expect(startupsToSave([draft({ status: "complete" })], counts(5), live, new Set(), AT).map((x) => x.action)).toEqual(["finish"]);
    expect(startupsToSave([draft({ status: "complete" })], counts(5), new Map([["S1", "done" as const]]), new Set(), AT)).toEqual([]);
  });

  it("skips what was tried this visit, and takes final picks first, then finished boards, then ones still going", () => {
    expect(startupsToSave([draft()], counts(5), none, new Set([startupSaveKey("S1", "board")]), AT)).toEqual([]);
    const out = startupsToSave(
      [draft({ draft_id: "A" }), draft({ draft_id: "B", status: "complete" }), draft({ draft_id: "C", status: "complete" })],
      counts(5), new Map([["C", "live" as const]]), new Set(), AT,
    );
    expect(out.map((x) => [x.draft.draft_id, x.action])).toEqual([["C", "finish"], ["B", "board"], ["A", "board"]]);
  });

  it("a finished startup first seen weeks after its last pick is left unsaved: today's board isn't the one it was drafted on", () => {
    const last = Date.UTC(2027, 0, 19, 12, 0);
    const done = draft({ status: "complete", last_picked: last });
    expect(startupsToSave([done], counts(5), none, new Set(), last + STARTUP_SAVE_MAX_AGE_DAYS * DAY)).toHaveLength(1);
    expect(startupsToSave([done], counts(5), none, new Set(), last + STARTUP_SAVE_MAX_AGE_DAYS * DAY + 1)).toEqual([]);
    // No time on its last pick: its age can't be told.
    expect(startupsToSave([draft({ status: "complete", last_picked: undefined })], counts(5), none, new Set(), AT)).toEqual([]);
    // One still under way has no limit, and one saved under way still gets its final picks however late they are seen.
    expect(startupsToSave([draft({ last_picked: last })], counts(5), none, new Set(), last + 200 * DAY)).toHaveLength(1);
    expect(startupsToSave([done], counts(5), new Map([["S1", "live" as const]]), new Set(), last + 200 * DAY).map((x) => x.action)).toEqual(["finish"]);
  });
});

describe("isStartupSnapshot", () => {
  it("only a version this build reads", () => {
    expect(isStartupSnapshot(null)).toBe(false);
    expect(isStartupSnapshot({ v: 2, rows: [], picks: [], teamNames: [], draftId: "S1" })).toBe(false);
    expect(isStartupSnapshot({ v: 1, rows: [], picks: [], draftId: "S1" })).toBe(false);
    expect(isStartupSnapshot({ v: 1, rows: [], picks: [], teamNames: [], draftId: "S1" })).toBe(true);
  });
});
