// ============================================================
// Saved startups (startup draft plan S8, 2026-12-10). Pure.
// ============================================================
// The plan's S8: "After the draft: report, saved startups, grade blend against
// each side a season on". A startup leaves Sleeper's list of the user's drafts
// when the season rolls, and the board it was drafted on (the model's values,
// FantasyCalc's, the blend) moves every day. So each startup is saved on its
// own (hooks/useAutoStartupSnapshots.ts → startup_snapshots, migration 137):
//
//   the board   once, the first time the app sees the startup under way or
//               finished: every row with the numbers it had that day
//               (startupReport.ts ReportRow). It is never rewritten, so the
//               report and the grade a season on read the numbers the draft
//               was made on, not the day it ended (a slow startup runs for
//               weeks).
//   the picks   with the board, and once more when the startup is finished.
//
// The saved copy also carries what a later read can't get back: the league's
// lineup and scoring that day (the season's points are scored in them), the
// team names, which rosters were the user's.
// ============================================================

import type { SleeperDraftPick, SleeperRoster } from "../types";
import { draftRounds, draftStage, isPracticeDraftId, isStartupDraft, type DraftSlotPick, type ListedDraft } from "./myDrafts";
import type { StartupBoardRow } from "./startupBoard";
import type { StartupClass, StartupRead } from "./startupClass";
import { reportPicksFromDraft, type ReportPickInput, type ReportRow, type StartupReportInput } from "./startupReport";

export const STARTUP_SNAPSHOT_VERSION = 1;

/** "live": the board and the picks so far (the startup was still going). "done": the picks are final. */
export type StartupSnapshotStatus = "live" | "done";

export interface StartupSnapshotData {
  v: typeof STARTUP_SNAPSHOT_VERSION;
  draftId: string;
  leagueId: string;
  leagueName: string;
  season: string;
  teams: number;
  rounds: number | null;
  /** What the startup took (startupClass.ts). */
  kind: StartupClass;
  draftType: string | null;
  reversalRound: number | null;
  startTime: number | null;
  status: StartupSnapshotStatus;
  /** When the board was saved, and when the picks became final (null: still going when last saved). */
  boardAt: string;
  finishedAt: string | null;
  /** The league's lineup and scoring that day. */
  rosterPositions: string[];
  scoring: Record<string, number>;
  teamNames: { rosterId: number; name: string }[];
  myRosterIds: number[];
  /** How much of a veteran's blend was the model's. */
  modelShare: number;
  sources: {
    /** The model's next-season save behind the model's values. */
    modelRunAt: string | null;
    modeled: number;
    /** How the league's market values were priced (scoringValue.ts LeagueValues.source). */
    values: string | null;
    adpKey: string | null;
    adpCount: number;
  };
  /** The board as it stood: every row worth anything, best blend first. */
  rows: ReportRow[];
  picks: ReportPickInput[];
}

/** A row of startup_snapshots as the list reads it; `snapshot` only when the row is opened. */
export interface StartupSnapshotRow {
  id: string;
  draft_id: string;
  league_id: string;
  season: string;
  league_name: string;
  status: StartupSnapshotStatus;
  board_at: string;
  finished_at: string | null;
  snapshot?: StartupSnapshotData;
}

const whole = (v: number | null | undefined): number => Math.round(Number(v) || 0);

/** A board row as it is saved: the numbers the report and the grade read, nothing of the live draft. */
export function savedRow(r: StartupBoardRow): ReportRow {
  return {
    key: r.key, kind: r.kind, playerId: r.playerId, name: r.name, pos: r.pos, team: r.team,
    age: r.age != null ? Math.round(r.age * 10) / 10 : null,
    market: whole(r.market), model: r.model != null ? whole(r.model) : null, own: r.own != null ? whole(r.own) : null,
    blend: whole(r.blend), basis: r.basis, adp: r.adp != null ? Math.round(r.adp * 10) / 10 : null,
    rank: r.rank, tier: r.tier,
    ...(r.pick ? { pick: { n: r.pick.n, slot: r.pick.slot } } : {}),
  };
}

export interface StartupSnapshotInput {
  draft: ListedDraft;
  league: { league_id: string; name?: string | null; roster_positions?: readonly string[] | null; scoring_settings?: Record<string, number> | null };
  read: Pick<StartupRead, "kind" | "teams" | "kickers">;
  /** The board's rows (startupBoard.ts), best blend first. */
  rows: readonly StartupBoardRow[];
  modelShare: number;
  sources: StartupSnapshotData["sources"];
  picks: readonly Pick<SleeperDraftPick, "pick_no" | "round" | "player_id" | "roster_id" | "metadata">[];
  /** Who holds each pick (draftPickOrder); null when the order can't be read. */
  order: readonly DraftSlotPick[] | null;
  rosters: readonly Pick<SleeperRoster, "roster_id" | "owner_id">[];
  /** Owner user id → team name. */
  userMap: Readonly<Record<string, string>>;
  myRosterIds: readonly number[];
  now: Date;
}

/** The kickers that stand for rookie picks: none unless the startup takes kickers. */
const kickersOf = (read: Pick<StartupRead, "kind" | "kickers">) => (read.kind === "kickers" ? read.kickers : []);

/** When a finished draft ended: its last pick's time, else now. */
const finishedAtOf = (draft: Pick<ListedDraft, "last_picked">, now: Date): string => {
  const last = Number(draft.last_picked);
  return new Date(last > 0 && last <= now.getTime() ? last : now.getTime()).toISOString();
};

/** A startup as it is saved the first time it is seen: the board that day and the picks so far. */
export function buildStartupSnapshot(input: StartupSnapshotInput): StartupSnapshotData {
  const { draft, league, read, now } = input;
  const teams = read.teams || Number(draft.settings?.teams) || input.rosters.length || 0;
  const done = draftStage(draft.status) === "done";
  const reversal = Number(draft.settings?.reversal_round);
  return {
    v: STARTUP_SNAPSHOT_VERSION,
    draftId: String(draft.draft_id),
    leagueId: String(draft.league_id ?? league.league_id),
    leagueName: league.name || "League",
    season: String(draft.season),
    teams,
    rounds: draftRounds(draft),
    kind: read.kind,
    draftType: draft.type ? String(draft.type) : null,
    reversalRound: reversal > 0 ? reversal : null,
    startTime: Number(draft.start_time) || null,
    status: done ? "done" : "live",
    boardAt: now.toISOString(),
    finishedAt: done ? finishedAtOf(draft, now) : null,
    rosterPositions: [...(league.roster_positions ?? [])],
    scoring: { ...(league.scoring_settings ?? {}) },
    teamNames: input.rosters.map((r) => ({ rosterId: r.roster_id, name: (r.owner_id && input.userMap[String(r.owner_id)]) || `Team ${r.roster_id}` })),
    myRosterIds: [...input.myRosterIds],
    modelShare: input.modelShare,
    sources: input.sources,
    rows: input.rows.filter((r) => r.blend > 0 || r.market > 0).map(savedRow),
    picks: reportPicksFromDraft({ picks: input.picks, order: input.order, kickers: kickersOf(read), teams }),
  };
}

/** A saved startup with its final picks: the board, its date and everything else stay as first saved. */
export function withFinalPicks(
  saved: StartupSnapshotData,
  input: Pick<StartupSnapshotInput, "draft" | "read" | "picks" | "order" | "now">,
): StartupSnapshotData {
  return {
    ...saved,
    status: "done",
    finishedAt: finishedAtOf(input.draft, input.now),
    picks: reportPicksFromDraft({ picks: input.picks, order: input.order, kickers: kickersOf(input.read), teams: saved.teams }),
  };
}

export type StartupSaveAction = "board" | "finish";

/** What a startup's save answers to in the "tried this visit" list. */
export const startupSaveKey = (draftId: string, action: StartupSaveAction): string => `${draftId}|${action}`;

/**
 * A finished startup never saved is saved only this long after its last pick. Its board is saved the day it is first
 * seen, and the report and the grade read that board as the one it was drafted on: weeks later (the watch is off in
 * Weeks 1-17, and comes back listing startups finished months before) it is not, so those are left unsaved rather than
 * saved with a board from another time. A startup still under way has no limit: its board is of the draft's own days.
 */
export const STARTUP_SAVE_MAX_AGE_DAYS = 21;

/**
 * The startups to save now, in the order to save them: one never saved that is under way or finished gets its board
 * ("board"); one saved while under way that has since finished gets its final picks ("finish"). Only snake or linear
 * startups whose picks the watch has read, never one already tried this visit, and never a board for a startup that
 * finished more than STARTUP_SAVE_MAX_AGE_DAYS ago (or whose last pick has no time).
 */
export function startupsToSave(
  drafts: readonly ListedDraft[],
  pickCount: (draftId: string) => number,
  known: ReadonlyMap<string, StartupSnapshotStatus>,
  tried: ReadonlySet<string>,
  now: number,
): { draft: ListedDraft; action: StartupSaveAction }[] {
  const out: { draft: ListedDraft; action: StartupSaveAction }[] = [];
  for (const d of drafts) {
    // A practice startup (P4) lives in the browser only: never saved.
    if (!isStartupDraft(d) || isPracticeDraftId(d.draft_id) || String(d.type ?? "").toLowerCase() === "auction") continue;
    const stage = draftStage(d.status);
    const id = String(d.draft_id);
    if (stage === "pre" || !(pickCount(id) > 0)) continue;
    const saved = known.get(id);
    const action: StartupSaveAction | null = !saved ? "board" : saved === "live" && stage === "done" ? "finish" : null;
    if (!action || tried.has(startupSaveKey(id, action))) continue;
    if (action === "board" && stage === "done") {
      const last = Number(d.last_picked);
      if (!(last > 0) || now - last > STARTUP_SAVE_MAX_AGE_DAYS * 86_400_000) continue;
    }
    out.push({ draft: d, action });
  }
  // Final picks first (one small write each), then the boards, finished startups ahead of ones still going.
  const weight = (x: { draft: ListedDraft; action: StartupSaveAction }) => (x.action === "finish" ? 0 : draftStage(x.draft.status) === "done" ? 1 : 2);
  return out.sort((a, b) => weight(a) - weight(b));
}

/** Whether a stored value is a saved startup this version can read. */
export function isStartupSnapshot(x: unknown): x is StartupSnapshotData {
  const d = x as Partial<StartupSnapshotData> | null;
  return !!d && typeof d === "object" && d.v === STARTUP_SNAPSHOT_VERSION && Array.isArray(d.rows) && Array.isArray(d.picks)
    && Array.isArray(d.teamNames) && typeof d.draftId === "string";
}

/** A saved startup as the report reads it. */
export function snapshotReportInput(saved: StartupSnapshotData): StartupReportInput {
  return {
    rows: saved.rows, picks: saved.picks, teams: saved.teamNames, myRosterIds: new Set(saved.myRosterIds),
    rosterPositions: saved.rosterPositions, modelShare: saved.modelShare,
  };
}

export const startupSnapshotName = (saved: Pick<StartupSnapshotData, "leagueName" | "season">): string => `${saved.leagueName} ${saved.season} startup`;
