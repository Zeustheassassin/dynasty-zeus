"use client";
// ============================================================
// useDraftNight — every rookie draft the user is in, read for draft night
// (stage 29 of the 2026-11-30 Trade Finder rework plan). One watch for the
// whole app: the banner on every screen, the To-Do items, the Alerts, the
// Finder's draft strip and its slot premium, and All My Drafts all read it.
//
// Sleeper: hooks/useMyDrafts.ts (the watch itself is run by the caller, so
// the user's board can load as soon as a draft is open): one call every 2
// minutes while a draft is under way plus each draft with a new pick, one
// every 15 minutes while none is, nothing in Weeks 1–17.
//
// The user's board in each league's order is the Rookie Big Board's "Order
// for" order (lib/helpers/leagueBoard.ts), OVR until that can be read. The
// market's order is one list for every league (the selected league's, as the
// Live Draft Board builds it).
//
// Startups (startup draft plan S1, 2026-12-09) are in the rows, the clock
// and the Alerts, so being on the clock in one is flagged like a rookie
// draft. They are never in `byLeague`: that is the league's rookie draft,
// which the Finder's slot premium and "pick already used" read by round and
// roster, and a startup's round 1 isn't the rookie 1st.
//
// Practice drafts (practice draft plan P4, 2026-12-12): every practice kept on
// this device that he moved within a day (lib/helpers/practiceWatch.ts) is
// read the same way, also in Weeks 1-17 when the watch itself is off, and
// kept apart: `practices` and `practiceClock` hold them, and `followed` is
// `byLeague` with a league's rookie practice in place of its rookie draft
// (the Finder's strip and slot premium read that). `rows`, `byLeague`,
// `nights`, `clock` and `live` stay Sleeper's alone: the site's phase, the
// kept alerts, the saved drafts and the re-reads of a league during its draft
// never see a practice.
// ============================================================
import { useMemo } from "react";
import type { LeagueOverviewEntry, RookieBoardPlayer, SleeperLeague, SleeperPlayer } from "../lib/types";
import { tierScore, type DraftBoardProspect } from "../lib/helpers/draftBoard";
import { nflDraftOver } from "../lib/helpers/draftClass";
import { leagueDraftNight, type LeagueDraftNight } from "../lib/helpers/draftNight/draftNight";
import { curveValueAt, leagueBoardRows, pickValueCurve } from "../lib/helpers/leagueBoard";
import { draftStage, isStartupDraft, myDraftRow, sortMyDrafts, type MyDraftRow } from "../lib/helpers/myDrafts";
import { practicesToFollow, type WatchedPractice } from "../lib/helpers/practiceWatch";
import { useLeaguePositionalValues } from "./useLeaguePositionalValues";
import type { UseMyDraftsReturn } from "./useMyDrafts";

export interface DraftNightState {
  /** The watch behind it (All My Drafts shows its check time, errors and Refresh). */
  watch: UseMyDraftsReturn;
  /** Every draft's row, in the list's order (on the clock first). */
  rows: MyDraftRow[];
  /** Each league's rookie draft, read (a startup is never here). */
  byLeague: ReadonlyMap<string, LeagueDraftNight>;
  /** Every draft's read, rookie drafts and startups (a startup's has no slot reads): the Alerts read these. */
  nights: LeagueDraftNight[];
  /** The drafts the user is on the clock in, rookie drafts and startups, longest wait first. */
  clock: LeagueDraftNight[];
  /** Drafts under way (drafting or paused). */
  live: number;
  /** Each league's order of the board could be read (false: OVR order). */
  inLeagueOrder: (leagueId: string) => boolean;
  /** P4: the practice drafts the app follows, read as drafts (each row's `practice` is true), on the clock first. */
  practices: LeagueDraftNight[];
  /** P4: the practices he is on the clock in. */
  practiceClock: LeagueDraftNight[];
  /** P4: each league's rookie draft as the Finder reads it: `byLeague`, with a followed rookie practice in its place. */
  followed: ReadonlyMap<string, LeagueDraftNight>;
}

const NO_WATCH: UseMyDraftsReturn = { check: null, error: null, refreshing: false, refresh: () => {} };
export const NO_DRAFT_NIGHT: DraftNightState = {
  watch: NO_WATCH, rows: [], byLeague: new Map(), nights: [], clock: [], live: 0, inLeagueOrder: () => false,
  practices: [], practiceClock: [], followed: new Map(),
};

export interface DraftNightArgs {
  watch: UseMyDraftsReturn;
  userId: string | null;
  leagues: readonly SleeperLeague[];
  leagueOverviewData: Readonly<Record<string, LeagueOverviewEntry>>;
  /** The user's draft board (Scouting prospects in OVR order). */
  prospects: readonly DraftBoardProspect[];
  /** The market's order of the class. */
  market: readonly RookieBoardPlayer[];
  /** The pick value map (the user's Pick Values over FantasyCalc's). */
  pickValues: Record<string, number>;
  /** The player map (a drafted player's name, for prospects the board holds by name). */
  players: Readonly<Record<string, SleeperPlayer>>;
  /** P4: every practice kept on this device (hooks/useKeptPractices.ts), and the clock they are judged by. */
  practices?: readonly WatchedPractice[];
  practiceNow?: number;
}

const NO_PRACTICES: readonly WatchedPractice[] = [];

export function useDraftNight({
  watch, userId, leagues, leagueOverviewData, prospects, market, pickValues, players, practices = NO_PRACTICES, practiceNow = 0,
}: DraftNightArgs): DraftNightState {
  const check = watch.check;
  // The practices followed: moved within a day, and not set aside by the league's real draft.
  const followedPractices = useMemo(
    () => practicesToFollow(practices, check?.drafts ?? [], practiceNow),
    [practices, check, practiceNow],
  );
  const open = !!check?.drafts.some((d) => draftStage(d.status) !== "done") || followedPractices.some((p) => p.kind === "rookie");
  const pv = useLeaguePositionalValues(leagues as SleeperLeague[], open && prospects.length > 0);

  const classYear = prospects.length ? prospects[0].draft_class_year : null;
  const curve = useMemo(() => (classYear != null ? pickValueCurve(pickValues, classYear) : null), [pickValues, classYear]);
  const plus = useMemo(() => classYear != null && nflDraftOver(classYear, new Date()), [classYear]);

  return useMemo<DraftNightState>(() => {
    if (!userId) return { ...NO_DRAFT_NIGHT, watch };
    const index = new Map(leagues.map((l, i) => [l.league_id, i]));
    const valueAt = curve ? (place: number) => curveValueAt(curve, place) : null;
    const byLeague = new Map<string, LeagueDraftNight>();
    const startups = new Map<string, LeagueDraftNight>();
    const ordered = new Set<string>();
    const rows: MyDraftRow[] = [];
    const boardFor = (leagueId: string, open: boolean) => {
      const value = pv.values?.byLeague.get(leagueId);
      const lb = open && value && curve ? leagueBoardRows(prospects, (p) => tierScore(p, plus), value.mult, curve) : null;
      if (lb) ordered.add(leagueId);
      return lb ? lb.rows : prospects;
    };
    for (const d of check?.drafts ?? []) {
      const ov = leagueOverviewData[d.league_id];
      const entry = check?.entries.get(d.draft_id);
      const rosters = ov?.rosters ?? [];
      const startup = isStartupDraft(d);
      // A startup's trades are the draft's own: the league's list is a rookie draft's (draftTradesSource).
      const tradedPicks = entry?.tradedPicks ?? (startup ? [] : ov?.tradedPicks ?? []);
      const picks = entry?.picks ?? [];
      const row = myDraftRow({
        draft: d,
        leagueName: leagues.find((l) => l.league_id === d.league_id)?.name ?? ov?.league.name ?? "League",
        userId, rosters, userMap: ov?.userMap ?? {}, tradedPicks, picks,
        fullNameOf: (id) => players[id]?.full_name,
      });
      rows.push(row);
      if (startup) {
        // No slot reads (the board is a rookie class): the pick order alone, for the clock and the Alerts.
        startups.set(row.draftId, leagueDraftNight({ draft: d, row, rosters, tradedPicks, picks, board: [], classYear: null, market: [], valueAt: null }));
        continue;
      }
      const night = leagueDraftNight({
        draft: d, row, rosters, tradedPicks, picks,
        board: boardFor(String(d.league_id), row.group !== "done"), classYear, market, valueAt,
      });
      // A league with two drafts in a season (a rookie draft and a devy or supplemental one): the one not done wins.
      const prev = byLeague.get(row.leagueId);
      if (!prev || prev.row.group === "done") byLeague.set(row.leagueId, night);
    }
    const sorted = sortMyDrafts(rows, (id) => index.get(id) ?? Number.MAX_SAFE_INTEGER);
    const nightOf = (r: MyDraftRow) => (r.kind === "startup" ? startups.get(r.draftId) : byLeague.get(r.leagueId));
    const clock = sorted.filter((r) => r.group === "clock").map(nightOf).filter((n): n is LeagueDraftNight => !!n && n.row.group === "clock");

    // P4: the practices, read as drafts the same way, each on its own (never in the lists above).
    const practiceNights: LeagueDraftNight[] = [];
    for (const p of followedPractices) {
      const ov = leagueOverviewData[p.leagueId];
      const rosters = ov?.rosters ?? [];
      const row = myDraftRow({
        draft: p.draft,
        leagueName: leagues.find((l) => l.league_id === p.leagueId)?.name ?? ov?.league.name ?? "League",
        userId, rosters, userMap: ov?.userMap ?? {}, tradedPicks: p.tradedPicks, picks: p.picks,
        fullNameOf: (id) => players[id]?.full_name, kind: p.kind,
      });
      practiceNights.push(p.kind === "startup"
        ? leagueDraftNight({ draft: p.draft, row, rosters, tradedPicks: p.tradedPicks, picks: p.picks, board: [], classYear: null, market: [], valueAt: null })
        : leagueDraftNight({
          draft: p.draft, row, rosters, tradedPicks: p.tradedPicks, picks: p.picks,
          board: boardFor(p.leagueId, true), classYear, market: p.market.length ? p.market : market, valueAt,
        }));
    }
    const practiceOrder = new Map(sortMyDrafts(practiceNights.map((n) => n.row), (id) => index.get(id) ?? Number.MAX_SAFE_INTEGER).map((r, i) => [r.draftId, i]));
    practiceNights.sort((a, b) => (practiceOrder.get(a.row.draftId) ?? 0) - (practiceOrder.get(b.row.draftId) ?? 0));
    const followed = new Map(byLeague);
    for (const n of practiceNights) if (n.row.kind === "rookie") followed.set(n.leagueId, n);
    return {
      watch, rows: sorted, byLeague, nights: [...byLeague.values(), ...startups.values()], clock,
      live: sorted.filter((r) => r.group === "clock" || r.group === "drafting").length,
      inLeagueOrder: (leagueId) => ordered.has(leagueId),
      practices: practiceNights,
      practiceClock: practiceNights.filter((n) => n.row.group === "clock"),
      followed,
    };
  }, [watch, check, userId, leagues, leagueOverviewData, players, pv.values, curve, prospects, plus, classYear, market, followedPractices]);
}
