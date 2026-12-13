// ============================================================
// The rest of the app follows a practice draft (practice draft plan P4, 2026-12-12). Pure.
// ============================================================
// A practice (P2 on the Startup Board, P3 on the Live Draft Board) is kept in
// the browser only. P4 hands it to the app's one draft watch
// (hooks/useDraftNight.ts) in the shape a Sleeper draft has, so the banner,
// To-Do's "On the clock", the Alerts feed, All My Drafts, the Finder's draft
// strip and slot premium, and the Calculator's startup picks read it as they
// read a real draft, each marked Practice.
//
// Which practices are followed (practicesToFollow): one not finished, moved
// within PRACTICE_FOLLOW_MS (a practice left alone a day drops out of the rest
// of the app and stays on its board), and not set aside by its real draft (a
// startup's under way; a rookie draft of the same class under way or done:
// the same rules as the boards').
//
// The guards (P4's other half): a practice never reaches what is saved or
// sent. Each writer refuses one at its own door, and a test holds each:
//   saved startups   startupsToSave (lib/helpers/startupSnapshot.ts)
//   saved drafts     draftsToSave (lib/helpers/autoSnapshots.ts)
//   push             draftClockPushes (lib/helpers/draftClockPush.ts); the
//                    cron reads Sleeper only, which never holds a practice
//   kept alerts      keepableAlerts here, in mergeDashboardAlerts and the
//                    alerts table's write (hooks/useAlerts.ts, useAlertFeed.ts)
//   the offer log    isLoggableAttempt here, in markTradeAttempted
//                    (hooks/useTradeAttempts.ts)
// ============================================================
import type { AlertsCenterItem, RookieBoardPlayer, SleeperDraftPick, SleeperTradedPick, TradeAttempt } from "../types";
import { draftPickOrder, draftStage, isPracticeDraftId, isStartupDraft, PRACTICE_PREFIX, type DraftKind, type ListedDraft } from "./myDrafts";
import { practiceListedDraft, practiceSleeperPicks, practiceTradedPicks, type PracticeSession } from "./practiceDraft";
import { rookiePracticeDraft, rookiePracticeMarket, rookiePracticeSleeperPicks, type RookiePracticeSession, type RookiePracticeSetup } from "./practiceRookie";

/** A practice left alone this long drops out of the rest of the app (it stays on its board). */
export const PRACTICE_FOLLOW_MS = 24 * 60 * 60 * 1000;

/** A kept practice as the watch reads a draft. */
export interface WatchedPractice {
  kind: DraftKind;
  leagueId: string;
  /** Sleeper's shape; its id starts with PRACTICE_PREFIX. */
  draft: ListedDraft;
  picks: SleeperDraftPick[];
  /** The draft's pick trades, as Sleeper lists them. */
  tradedPicks: SleeperTradedPick[];
  /** A rookie practice's market (the order it was begun on); empty for a startup. */
  market: RookieBoardPlayer[];
  /** When he last moved it. */
  touchedAt: number;
  /** Every pick is made (or the pool ran out). */
  done: boolean;
}

/** A startup practice as the watch reads it. */
export function watchedStartupPractice(session: PracticeSession, userId: string): WatchedPractice {
  const { state } = session;
  const draft = practiceListedDraft(state);
  return {
    kind: "startup", leagueId: state.setup.leagueId, draft,
    picks: practiceSleeperPicks(state, session.pool, userId), tradedPicks: practiceTradedPicks(state.setup), market: [],
    touchedAt: session.touchedAt ?? state.setup.startedAt, done: draftStage(draft.status) === "done",
  };
}

/**
 * A rookie practice's draft for the watch, and its pick trades. The Live Draft Board reads the practice's own order;
 * the watch reads a draft the way Sleeper gives one (board columns, then the pick trades by round and the roster whose
 * column it is), so the order is put back into that shape. Columns that repeat a roster (a league of kicker picks,
 * where round 1's holders can repeat) are replaced by one column per roster: any one-to-one columns give every pick
 * to its holder once the trades are laid over them.
 */
export function rookiePracticeWatchDraft(state: RookiePracticeSession["state"]): { draft: ListedDraft; tradedPicks: SleeperTradedPick[] } {
  const { setup } = state;
  const base = rookiePracticeDraft(state) as ListedDraft;
  const columns = uniqueColumns(setup);
  const draft: ListedDraft = {
    ...base,
    slot_to_roster_id: Object.fromEntries(columns.map((rid, i) => [String(i + 1), rid])),
    type: setup.orderSource === "kickers" ? "linear" : setup.type,
  };
  const plain = draftPickOrder(draft, [], []);
  const tradedPicks: SleeperTradedPick[] = [];
  for (const o of setup.order) {
    const at = plain.find((p) => p.pickNo === o.pickNo);
    const from = at?.originalRosterId;
    if (from == null || from === o.rosterId) continue;
    tradedPicks.push({ season: setup.season, round: o.round, roster_id: from, previous_owner_id: from, owner_id: o.rosterId });
  }
  return { draft, tradedPicks };
}

function uniqueColumns(setup: RookiePracticeSetup): number[] {
  if (new Set(setup.columns).size === setup.columns.length) return [...setup.columns];
  const rosters = [...new Set([...setup.columns, ...setup.order.map((o) => o.rosterId)])].sort((a, b) => a - b).slice(0, setup.teams);
  // A team holding none of the picks still has a column (Sleeper's rosters are numbered from 1): the lowest numbers free.
  for (let id = 1; rosters.length < setup.teams; id++) if (!rosters.includes(id)) rosters.push(id);
  return rosters;
}

/** A rookie practice as the watch reads it. */
export function watchedRookiePractice(session: RookiePracticeSession, userId: string): WatchedPractice {
  const { state } = session;
  const { draft, tradedPicks } = rookiePracticeWatchDraft(state);
  return {
    kind: "rookie", leagueId: state.setup.leagueId, draft,
    picks: rookiePracticeSleeperPicks(state, session.pool, userId), tradedPicks, market: rookiePracticeMarket(session.pool),
    touchedAt: session.touchedAt ?? state.setup.startedAt, done: draftStage(draft.status) === "done",
  };
}

/**
 * The practices the rest of the app follows: not finished, moved within PRACTICE_FOLLOW_MS of `now`, and not set aside
 * by the league's real draft of the same kind (`real`: the watch's drafts, empty when it is off). A startup practice
 * is set aside while the league's startup is under way; a rookie practice while the league's rookie draft of its class
 * is under way or done.
 */
export function practicesToFollow(practices: readonly WatchedPractice[], real: readonly ListedDraft[], now: number): WatchedPractice[] {
  return practices.filter((p) => {
    if (p.done || !(now - p.touchedAt < PRACTICE_FOLLOW_MS)) return false;
    return !real.some((d) => {
      if (String(d.league_id) !== p.leagueId || isPracticeDraftId(d.draft_id)) return false;
      const stage = draftStage(d.status);
      if (p.kind === "startup") return isStartupDraft(d) && stage === "live";
      return !isStartupDraft(d) && String(d.season) === String(p.draft.season) && stage !== "pre";
    });
  });
}

// ── The guards ───────────────────────────────────────────────

/** An alert about a practice draft: draft night's on-the-clock and pick-read alerts carry the draft's id. */
export const isPracticeAlertId = (id: string | null | undefined): boolean =>
  new RegExp(`^draft-(clock|slot)-${PRACTICE_PREFIX}`).test(String(id ?? ""));

/** The alerts that may be kept (the feed's store and the alerts table): never one about a practice. */
export const keepableAlerts = <T extends Pick<AlertsCenterItem, "id">>(alerts: readonly T[]): T[] =>
  alerts.filter((a) => !isPracticeAlertId(a.id));

/** A startup pick in the Calculator ("startup:28"): its trades are never logged (the offer log reads rosters). */
const STARTUP_PIECE = "startup:";

/**
 * Whether an offer may go to the offer log: not one with a startup pick in it (a real startup's or a practice's: the
 * Calculator keeps those out already) nor one naming a practice draft. A pick moved in a practice is never an offer.
 */
export function isLoggableAttempt(attempt: Pick<TradeAttempt, "give_picks" | "receive_picks">): boolean {
  const keys = [...(attempt.give_picks ?? []), ...(attempt.receive_picks ?? [])].map((p) => String(p?.key ?? ""));
  return !keys.some((k) => k.startsWith(STARTUP_PIECE) || k.includes(PRACTICE_PREFIX));
}
