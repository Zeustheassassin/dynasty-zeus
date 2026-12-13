"use client";
// ============================================================
// The selected league's startup, read once for every screen that shows it
// (startup draft plan S7, 2026-12-10): the Startup Board (S5, S6) and the
// Trade Calculator's startup picks (S7). Before S7 this lived in
// components/draftHub/StartupBoardTab.tsx.
//
// Which startup: the league's startup among the drafts the app's one watch
// already reads (lib/DraftNightContext.tsx → hooks/useMyDrafts.ts). While it
// is drafting or paused its picks and its own traded picks are read every 30
// seconds (hooks/useLiveStartupDraft.ts). On top of that: what it takes
// (startupClass.ts), the pool and the blend (useStartupPool), the board
// (startupBoard.ts), who holds each pick (myDrafts.ts draftPickOrder) and what
// each pick still to make is worth (startupPicks.ts). With `forecast` (the
// Startup Board, S9): who the room is likely to take before the user's next
// picks, and so who on his board can wait (startupRoom.ts).
//
// `underWayOnly` (the Calculator): nothing past the watch's own list is read
// unless the league has a startup that isn't finished.
//
// `practice` (practice draft plan P2, 2026-12-12): a practice startup kept in
// the browser (lib/helpers/practiceDraft.ts) stands in for the draft, its
// picks and its pick trades, in Sleeper's shape, so everything below reads it
// as it reads a real startup. Nothing is read from Sleeper for it, and its
// draft id starts with `practice-`.
//
// The room's board (2026-12-12): the other teams are read on Sleeper's ADP
// with FantasyCalc, or with the ADP switched off on FantasyCalc alone moved by
// position (AppSettings.startupRoomBoard, lib/helpers/startupMarketBoard.ts).
// One pick for the pick values, the forecast and the Calculator; a practice
// keeps the board it was begun or last set on.
// ============================================================
import { useCallback, useMemo } from "react";
import { useAppSettingsContext } from "../lib/AppSettingsContext";
import { useAuth } from "../lib/AuthContext";
import { useDraftNightState } from "../lib/DraftNightContext";
import { useLeague } from "../lib/LeagueContext";
import { usePlayers } from "../lib/PlayersContext";
import { useChartRead } from "./useChartRead";
import { chartRulesNow, chartTeamAndDepth } from "../lib/depthChartPlaces";
import { practiceListedDraft, practiceSleeperPicks, practiceTradedPicks, type PracticeSession } from "../lib/helpers/practiceDraft";
import { draftedKeys, draftPickOrder, draftRounds, draftStage, myDraftRow, type DraftSlotPick, type DraftStage, type ListedDraft, type MyDraftRow } from "../lib/helpers/myDrafts";
import { getCurrentNflWeek } from "../lib/helpers/season";
import { leagueStartupDraft, startupBoard, type StartupBoard } from "../lib/helpers/startupBoard";
import { readStartup, type StartupClass, type StartupRead } from "../lib/helpers/startupClass";
import {
  ageOnDay, emptyAdviceTeam, qbAgeDay, qbRoomDeadline, startupAdvice, type AdviceBack, type AdviceRow, type AdviceTeam, type StartupAdvice,
} from "../lib/helpers/startupAdvice";
import { kickerRoom, kickerRoomHistory, type KickerRoom } from "../lib/helpers/startupLive";
import { roomModelFor, type RoomBoard } from "../lib/helpers/startupMarketBoard";
import { plainPickOrder, roomOrder, startupPickModel, type StartupPickModel } from "../lib/helpers/startupPicks";
import { ROOM_POSITIONS, roomSlots, roomTeamsFromPicks, startupForecast, type RoomTeam, type StartupForecast } from "../lib/helpers/startupRoom";
import type { StartupPool } from "../lib/helpers/startupPool";
import type { SleeperDraftPick, SleeperLeague, SleeperNFLState, SleeperTradedPick, SleeperUser } from "../lib/types";
import { useDraftBoardClass } from "./useDraftBoardClass";
import { useKickerStartupHistory, type KickerStartupHistory } from "./useKickerStartupHistory";
import { useLiveStartupDraft, type UseLiveStartupDraftReturn } from "./useLiveStartupDraft";
import { useNow } from "./useNow";
import { useStartupPool, type StartupPoolSources } from "./useStartupPool";

const NO_PICKS: readonly SleeperDraftPick[] = [];
/** A startup's rounds when neither a draft nor the league's roster says. */
const DEFAULT_ROUNDS = 25;

export interface UseLeagueStartupInput {
  /** The Sleeper user: his rosters in the startup, and his past startups (where rooms take each kicker). */
  user?: Pick<SleeperUser, "user_id"> | null;
  /** Every league the app lists (a rookie startup's board order is read against the usual format). */
  leagues: readonly SleeperLeague[];
  nflState: SleeperNFLState | null;
  /** With no draft to read: the kind the league is looked at as (the Startup Board's switch). */
  previewKind?: StartupClass | null;
  /** Read only when the league has a startup that isn't finished (the Calculator). */
  underWayOnly?: boolean;
  /** Also play the room's picks before the user's next two (the Startup Board): `forecast` in the result. */
  forecast?: boolean;
  /** A practice startup to read in place of the league's own (P2; the Startup Board only). */
  practice?: PracticeSession | null;
}

export interface LeagueStartup {
  /** Something is read for this league (always, unless `underWayOnly` and no startup is under way). */
  on: boolean;
  /** The startup read: the practice's while there is one, else the league's among the watch's drafts (null: none
   *  listed). */
  draft: ListedDraft | null;
  /** The league's own startup among the watch's drafts, practice or not (null: none listed). */
  realDraft: ListedDraft | null;
  /** The league's own startup's pick trades (the watch's or the 30-second read's), practice or not. */
  realTradedPicks: readonly SleeperTradedPick[] | undefined;
  /** A practice is what is read. */
  practice: boolean;
  stage: DraftStage | null;
  live: UseLiveStartupDraftReturn;
  picks: readonly SleeperDraftPick[];
  tradedPicks: readonly SleeperTradedPick[] | undefined;
  /** When the picks were last read. */
  checkedAt: number | null;
  /** The watch has checked the user's drafts at least once. */
  checked: boolean;
  /** Where the startup stands, from the freshest picks. */
  draftRow: MyDraftRow | null;
  myRosterIds: ReadonlySet<number>;
  season: string;
  teams: number;
  read: StartupRead | null;
  pool: StartupPool | null;
  status: "off" | "loading" | "ready";
  sources: StartupPoolSources | null;
  history: KickerStartupHistory;
  board: StartupBoard | null;
  /** Every pick of the startup with who holds it (null: no draft, or its trades or the rosters aren't read). */
  order: DraftSlotPick[] | null;
  /** What each pick still to make is worth (null: no pool yet, or the startup is done). Without an order every pick
   *  reads "if it were yours" and nobody holds any. */
  pickModel: StartupPickModel | null;
  /** Who goes before the user's next pick and the one after (S9). Null unless asked for (`forecast`), and while there
   *  is no order to read, the startup is done, or the user has no pick left. */
  forecast: StartupForecast | null;
  /** Which of his best to take now and which can wait, his needs against the room, his handcuffs (2026-12-13;
   *  startupAdvice.ts). Null without a forecast. */
  advice: StartupAdvice | null;
  /** A player's age on January 1 of the year the startup is drafted: his QB room's age line (Q1, 12/13). */
  qbAgeOn: (row: AdviceRow) => number | null;
  /** The past kicker startups the kicker room stands on, and how many of a weak class are left out of it. */
  kickerRoomOn: { used: number; leftOut: number };
  /** Where rooms usually take kicker N (the user's past kicker startups): what a practice's pool is built with. */
  kickerRoomOf: (n: number) => KickerRoom | null;
  /** The board the room is read on: the practice's own while one is read, else the account's setting. */
  roomBoard: RoomBoard;
  /** The pick where the room usually takes each row of the pool on that board (null: no pool yet). */
  usualOf: ReadonlyMap<string, number> | null;
}

export function useLeagueStartup({ user, leagues, nflState, previewKind, underWayOnly, forecast: wantForecast, practice: session }: UseLeagueStartupInput): LeagueStartup {
  const { selectedLeague, rosters, users } = useLeague();
  const { supabaseUser } = useAuth();
  const players = usePlayers();
  const night = useDraftNightState();
  const { settings } = useAppSettingsContext();
  const { classYear } = useDraftBoardClass(nflState);

  const leagueId = selectedLeague?.league_id ?? null;
  const check = night.watch.check;
  const realDraft = useMemo(() => leagueStartupDraft(check?.drafts ?? [], leagueId), [check, leagueId]);
  const realStage = realDraft ? draftStage(realDraft.status) : null;
  // P2: a practice of this league stands in for its startup, never once the real one is under way (draft day wins).
  const practice = session && session.state.setup.leagueId === leagueId && realStage !== "live" ? session : null;
  const practiceDraft = useMemo(() => (practice ? practiceListedDraft(practice.state) : null), [practice]);
  const draft = practiceDraft ?? realDraft;
  const entry = realDraft ? check?.entries.get(realDraft.draft_id) : undefined;
  const stage = draft ? draftStage(draft.status) : null;
  const on = !!selectedLeague && (!underWayOnly || (!!draft && stage !== "done"));

  // S6: a startup under way is read every 30 seconds on its own; the watch's read (every 2 minutes) until then. Not
  // while a practice is read: the real startup isn't under way then (a practice is offered only before it starts).
  const live = useLiveStartupDraft(on && !practice ? realDraft?.draft_id ?? null : null, on && !practice && realStage === "live");
  const userId = user?.user_id ?? "";
  const practicePicks = useMemo(() => (practice ? practiceSleeperPicks(practice.state, practice.pool, userId) : null), [practice, userId]);
  const practiceTrades = useMemo(() => (practice ? practiceTradedPicks(practice.state.setup) : null), [practice]);
  const realTradedPicks = live.read?.tradedPicks ?? entry?.tradedPicks;
  const picks = practicePicks ?? live.read?.picks ?? entry?.picks ?? NO_PICKS;
  const tradedPicks = practiceTrades ?? realTradedPicks;
  const checkedAt = practice ? null : live.read?.readAt ?? check?.checkedAt ?? null;
  // Where the startup stands, from the freshest picks: worked out here when the rosters and the user are known, else
  // the watch's row.
  const watchRow = draft && !practice ? night.rows.find((r) => r.draftId === draft.draft_id) ?? null : null;
  const draftRow = useMemo((): MyDraftRow | null => {
    if (!draft || !user?.user_id || rosters.length === 0 || !tradedPicks) return watchRow;
    return myDraftRow({
      draft, leagueName: selectedLeague?.name ?? "", userId: user.user_id, rosters, userMap: users, tradedPicks, picks,
      fullNameOf: (id) => players[id]?.full_name,
    });
  }, [draft, user, rosters, users, tradedPicks, picks, players, selectedLeague, watchRow]);
  const myRosterIds = useMemo(() => new Set(draftRow?.myRosterIds ?? []), [draftRow]);

  const preview = !draft ? previewKind ?? null : null;
  // A practice takes what it was begun as; a real startup what the user called it, else what its picks say.
  const call = practice ? practice.state.setup.kind : draft ? settings.startupCalls[draft.draft_id] ?? null : null;

  // The startup's season: the draft's own; with none, the class the draft board is on (the next one to be drafted).
  const season = draft ? String(draft.season) : String(classYear);
  const teams = Number(draft?.settings?.teams) || Number(selectedLeague?.total_rosters) || rosters.length || 0;
  const read = useMemo((): StartupRead | null => {
    if (!selectedLeague) return null;
    if (draft) return readStartup({ draft, picks, league: selectedLeague, call, now: practice ? practice.state.setup.startedAt || undefined : check?.checkedAt ?? undefined });
    // No start time: the timing is read as of now (a startup held today).
    return readStartup({ draft: { season, start_time: 0, settings: { teams }, rounds: 0 }, picks: [], league: selectedLeague, call: preview });
  }, [selectedLeague, draft, picks, call, check, season, teams, preview, practice]);
  const drafted = useMemo(
    () => (draft && (practice || entry || live.read) ? draftedKeys(picks, (id) => players[id]?.full_name) : null),
    [draft, practice, entry, live.read, picks, players],
  );

  const { pool, status, sources } = useStartupPool({
    league: selectedLeague, leagues, rosterCount: rosters.length, season, read, drafted,
    supabaseUserId: supabaseUser?.id ?? null, nflState, currentNflWeek: getCurrentNflWeek(nflState),
    enabled: on,
  });
  // Where rooms usually take each kicker: the user's own past kicker startups (Sleeper's kicker ADP is of leagues that
  // start one).
  const history = useKickerStartupHistory(user?.user_id ?? null, Number(season), realDraft?.draft_id ?? null, on && read?.kind === "kickers");
  const roomTeams = read?.teams || teams;
  // A weak class's startups are left out (the user, 12/13: 2026 "was outlier as it was a weak draft class").
  const kickerHistory = useMemo(() => kickerRoomHistory(history.startups), [history.startups]);
  const kickerRoomOn = useMemo(() => ({ used: kickerHistory.length, leftOut: history.startups.length - kickerHistory.length }), [kickerHistory, history.startups]);
  const kickerRoomOf = useCallback((n: number) => kickerRoom(kickerHistory, n, roomTeams), [kickerHistory, roomTeams]);
  // The room's board: a practice drafts off the one it was set on (its pool is built on it), anything else off the
  // account's setting.
  const roomBoard: RoomBoard = practice ? practice.state.setup.board ?? "adp" : settings.startupRoomBoard;
  const usualOf = useMemo(() => (pool ? roomOrder(pool.rows, kickerRoomOf, undefined, roomBoard) : null), [pool, kickerRoomOf, roomBoard]);
  const board = useMemo(
    () => (pool ? startupBoard(pool, undefined, kickerRoomOf, roomBoard === "market" ? usualOf : null) : null),
    [pool, kickerRoomOf, roomBoard, usualOf],
  );

  // Who holds each pick, from the draft's own traded picks.
  const order = useMemo(() => {
    if (!draft || !tradedPicks || rosters.length === 0) return null;
    const made = draftPickOrder(draft, rosters, [...tradedPicks]);
    return made.length > 0 ? made : null;
  }, [draft, tradedPicks, rosters]);

  // S7: what each pick still to make is worth. Without an order (no draft yet, or its rosters aren't read) the picks
  // are numbered plainly: the league's roster size in rounds, nobody holding any.
  const rosterSize = selectedLeague?.roster_positions?.length ?? 0;
  const pickModel = useMemo((): StartupPickModel | null => {
    if (!pool || stage === "done" || !(roomTeams >= 2)) return null;
    const rounds = (draft ? draftRounds(draft) : null) ?? (rosterSize || DEFAULT_ROUNDS);
    const made = new Set(picks.filter((p) => p.player_id).map((p) => Number(p.pick_no)));
    return startupPickModel({
      rows: pool.rows, teams: roomTeams, order: order ?? plainPickOrder(roomTeams, rounds), made, myRosterIds, kickerRoomOf, board: roomBoard,
    });
  }, [pool, stage, roomTeams, draft, rosterSize, picks, order, myRosterIds, kickerRoomOf, roomBoard]);

  // S9: the picks between now and the user's pick after next, played on the room's board with each team's needs and
  // lean. The room drafts from its own board (Sleeper's ADP and the market, or the market alone moved by position),
  // never from the user's blend, and by the numbers fitted on that board.
  const rosterPositions = selectedLeague?.roster_positions;
  // What every team has taken so far (a kicker stands for a rookie pick only where the lineup starts none).
  const roomState = useMemo(() => {
    if (!wantForecast || !read) return null;
    const kickerPicks = read.kind === "kickers" && !read.kSlot;
    return roomTeamsFromPicks(picks.filter((p) => p.player_id).map((p) => ({
      pickNo: Number(p.pick_no), rosterId: Number(p.roster_id) || null,
      pos: String(p.metadata?.position ?? players[p.player_id]?.position ?? ""), age: players[p.player_id]?.age ?? null,
    })), kickerPicks);
  }, [wantForecast, read, picks, players]);
  const forecast = useMemo((): StartupForecast | null => {
    if (!wantForecast || !pool || !usualOf || !order || !read || !roomState || stage === "done" || myRosterIds.size === 0 || !(roomTeams >= 2)) return null;
    const left = pool.rows.filter((r) => !r.taken);
    const madeNos = new Set(picks.filter((p) => p.player_id).map((p) => Number(p.pick_no)));
    const state = roomState;
    return startupForecast({
      players: left.filter((r) => r.kind !== "pick").map((r) => ({ key: r.key, name: r.name, pos: r.pos, age: r.age, usual: usualOf.get(r.key) ?? pool.rows.length, blend: r.blend })),
      kickers: left.filter((r) => r.kind === "pick" && r.pick).map((r) => ({ key: r.key, name: r.name, n: r.pick!.n, usual: usualOf.get(r.key) ?? pool.rows.length, blend: r.blend })),
      picks: order.filter((o) => !madeNos.has(o.pickNo)).map((o) => ({ pickNo: o.pickNo, slot: o.slot, rosterId: o.ownerRosterId, mine: o.ownerRosterId != null && myRosterIds.has(o.ownerRosterId) })),
      teams: state.teams, teamCount: roomTeams, slots: roomSlots(rosterPositions), recent: state.recent, kickersTaken: state.kickersTaken,
      model: roomModelFor(roomBoard),
    });
  }, [wantForecast, pool, usualOf, order, read, roomState, stage, myRosterIds, roomTeams, picks, rosterPositions, roomBoard]);

  // His QB room (Q1, 12/13): ages on January 1 of the year the startup is drafted (its start, a practice's start, else
  // today; from September on, the coming January), from Sleeper's birthday, else the row's age.
  const now = useNow(3_600_000);
  const draftDay = Number(draft?.start_time) > 0 ? Number(draft!.start_time) : practice?.state.setup.startedAt || now;
  const ageDay = qbAgeDay(draftDay);
  const qbAgeOn = useCallback(
    (r: AdviceRow): number | null => (r.playerId ? ageOnDay(players[r.playerId]?.birth_date, ageDay) : null) ?? r.age ?? null,
    [players, ageDay],
  );

  // The handcuffs read the user's own depth chart outside weeks 1–17 (offseason depth chart plan D5): a startup then
  // drafts for the season to come, the one his chart is for. In season, Sleeper's chart (nothing of his loads).
  const chartRead = useChartRead(players, null, chartRulesNow(nflState));

  // 12/13: which of his best to take now and which can wait, read over his next few picks; his needs against what the
  // other teams hold; the handcuffs of his backs.
  const advice = useMemo((): StartupAdvice | null => {
    if (!forecast || !board || !order || !roomState) return null;
    const ids = new Set<number>(roomState.teams.keys());
    for (const o of order) { if (o.originalRosterId != null) ids.add(o.originalRosterId); if (o.ownerRosterId != null) ids.add(o.ownerRosterId); }
    const asTeam = (t: RoomTeam | undefined): AdviceTeam => {
      const out = emptyAdviceTeam();
      if (t) { ROOM_POSITIONS.forEach((pos, i) => { out.counts[pos] = t.counts[i]; }); out.kickers = t.kickers; }
      return out;
    };
    const mine = emptyAdviceTeam();
    const others: AdviceTeam[] = [];
    for (const id of ids) {
      const t = asTeam(roomState.teams.get(id));
      if (!myRosterIds.has(id)) { others.push(t); continue; }
      for (const pos of ROOM_POSITIONS) mine.counts[pos] += t.counts[pos];
      mine.kickers += t.kickers;
    }
    const blendOf = new Map(board.rows.map((r) => [r.key, r.blend]));
    const backs: AdviceBack[] = [];
    for (const p of picks) {
      if (!p.player_id || !myRosterIds.has(Number(p.roster_id))) continue;
      const info = players[p.player_id];
      if (String(p.metadata?.position ?? info?.position ?? "") !== "RB") continue;
      backs.push({
        playerId: String(p.player_id),
        name: [p.metadata?.first_name, p.metadata?.last_name].filter(Boolean).join(" ") || info?.full_name || String(p.player_id),
        ...(chartRead
          ? chartTeamAndDepth(chartRead, players, String(p.player_id))
          : { team: info?.team ?? p.metadata?.team ?? null, depth: info?.depth_chart_order ?? null }),
        value: blendOf.get(String(p.player_id)) ?? 0,
      });
    }
    const deadline = qbRoomDeadline(roomTeams);
    const madeNos = new Set(picks.filter((p) => p.player_id).map((p) => Number(p.pick_no)));
    const qbRoom = {
      held: picks.filter((p) => p.player_id && myRosterIds.has(Number(p.roster_id))).map((p) => String(p.player_id)), deadline,
      picksLeft: order.filter((o) => !madeNos.has(o.pickNo) && o.pickNo <= deadline && o.ownerRosterId != null && myRosterIds.has(o.ownerRosterId)).length,
      ageOn: qbAgeOn,
    };
    const onChart = chartRead
      ? { depthOf: (id: string) => chartTeamAndDepth(chartRead, players, id).depth, teamOf: (id: string) => chartTeamAndDepth(chartRead, players, id).team }
      : { depthOf: (id: string) => players[id]?.depth_chart_order ?? null };
    return startupAdvice({ rows: board.rows, forecast, mine, others, backs, ...onChart, qbRoom });
  }, [forecast, board, order, roomState, myRosterIds, picks, players, roomTeams, qbAgeOn, chartRead]);

  return {
    on, draft, realDraft, realTradedPicks, practice: !!practice, stage, live, picks, tradedPicks, checkedAt, checked: !!check, draftRow, myRosterIds,
    season, teams, read, pool, status, sources, history, board, order, pickModel, forecast, advice, kickerRoomOn, kickerRoomOf, roomBoard, usualOf,
    qbAgeOn,
  };
}
