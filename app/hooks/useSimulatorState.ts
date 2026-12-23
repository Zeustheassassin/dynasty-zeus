"use client";
import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "../../lib/supabaseclient";
import { selectAllSettled } from "../../lib/supabasePages";
import { getLeagueChainIndex } from "../../hooks/useLeagueChain";
import { chainLeagueIds, rehomeLeagueRows } from "../../lib/leagueChain";
import { logger } from "../../lib/logger";
import { simulateLeague, buildRostersWithTrade, type PoolPlayer } from "../../lib/helpers/simulation";
import { committedFromSaved, mergeSavedSims, savedSimsByLeague } from "../../lib/helpers/savedSims";
import { useVisibilityPolling } from "./useVisibilityPolling";
import { getLocalStorageItem, setLocalStorageItem } from "@/lib/hooks/useLocalStorage";
import { CURRENT_YEAR } from "../../lib/helpers/season";
import { ROOKIE_YEAR } from "../../hooks/useRookieBoardState";
import type { PlayerUsage } from "../../hooks/usePlayerStats";
import type { ScoredWeeklyProjections } from "../../lib/helpers/weeklyProjections";
import { DEFAULT_SCORING } from "../../lib/helpers/scoring";
import type { SimModel } from "../../lib/projections/simModel";
import type { BracketMatch } from "../../lib/helpers/money/payouts";
import type {
  SleeperLeague, SleeperRoster, SleeperPlayer, SleeperMatchup, SleeperNFLState,
  CommittedSimsByLeague, CachedSimRow, SimRow, SimulationTeamRow, LeagueSimulation,
  ProjectionRow, StandingRow, SimRunState, SimRunAnswer, TeamGameState,
} from "../../lib/types";

const log = logger("useSimulatorState");

/** Leagues per Re-run call to the server: small enough that the progress line moves every ~15 seconds. */
const RERUN_BATCH = 6;
/** How often the app asks the server for the leagues that are due (and on opening, once per this long). */
export const CATCH_UP_EVERY_MS = 30 * 60_000;
/** Calls one catch-up makes at most (each runs what fits in the server's time; the rest wait for the next call). */
const CATCH_UP_ROUNDS = 3;
const CATCH_UP_KEY = "dz:simCatchUp";
/** How often the account's saved odds are read again while the app is visible (one small read). */
const SAVED_SIMS_REREAD_MS = 5 * 60_000;

function getSessionItem(key: string): string | null {
  try { return typeof window === "undefined" ? null : window.sessionStorage.getItem(key); } catch { return null; }
}
function setSessionItem(key: string, value: string): void {
  try { if (typeof window !== "undefined") window.sessionStorage.setItem(key, value); } catch { /* private mode */ }
}


/** Seasons per trade measurement. How much a measured gain varies between runs (2026-11-04): ±0.12
 *  title-odds and ±0.87 playoff-odds points at 250 seasons, ±0.08 and ±0.57 at 500. Each run blocks
 *  the page while it goes (about 0.45s at 500 on real leagues), and the Finder makes 20 or 30 in a
 *  row, so this stays near the low end: title odds, the noisier-looking one, hardly change. */
const TRADE_IMPACT_SEASONS = 300;

export interface SimulatorCtx {
  selectedLeague: SleeperLeague | null;
  rosters: SleeperRoster[];
  players: Record<string, SleeperPlayer>;
  nflState: SleeperNFLState | null;
  projectionData: ProjectionRow[];
  projectionWeek: number;
  playerStats: Record<string, PlayerUsage> | null;
  leagueWeeklyMatchups: Record<string, { week: number; matchups: SleeperMatchup[] }[]>;
  standings: StandingRow[];
  users: Record<string, string>;
  leagueAdjustedFcValues: Record<string, number>;
  leagueAdjustedRedraftValues: Record<string, number>;
  projectedRookiesByRoster: Map<number, PoolPlayer[]>;
  /** Sleeper's remaining-week projections scored for the selected league (simulateLeague). */
  weeklyProjections: ScoredWeeklyProjections | null;
  /** This week's NFL scoreboard, only when the loaded one is for the current week (simulateLeague). */
  currentWeekGames: Record<string, TeamGameState> | null;
  /** The projection model when the lineup tools use it (stage 13, useSimModel); null: the consensus. */
  simModel?: SimModel | null;
  /** Offseason, with the model wanted: next season's points per game for the selected league (stage 15). */
  offseasonLines?: ReadonlyMap<string, number> | null;
  /** The selected league's Sleeper bracket once it is in its playoffs (simulateLeague's winnersBracket); null before. */
  winnersBracket?: readonly BracketMatch[] | null;
  supabaseUser: User | null;
  leagues: SleeperLeague[];
}

export interface SimulatorResult {
  selectedLeagueSimulation: LeagueSimulation | null;
  committedSimsByLeague: CommittedSimsByLeague;
  leagueSimCache: Record<string, Record<number, CachedSimRow>>;
  /** The Re-run on the server going on, or the last one (null before the first). */
  simRun: SimRunState | null;
  /** When the last catch-up call came back (null before the first). */
  lastCatchUpAt: number | null;
  simSalt: number;
  readyLeagueId: string | null;
  setReadyLeagueId: React.Dispatch<React.SetStateAction<string | null>>;
  myDraftSlotPicks: Record<string, string>;
  setMyDraftSlotPicks: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  draftSlotEditing: string | null;
  setDraftSlotEditing: React.Dispatch<React.SetStateAction<string | null>>;
  draftSlotSearchQuery: string;
  setDraftSlotSearchQuery: React.Dispatch<React.SetStateAction<string>>;
  saveSimulationToSupabase: (leagueId: string, simRows: SimulationTeamRow[]) => void;
  /** Re-runs every league's sim on the server now. */
  handleRunAllSims: () => void;
  /** Re-runs one league's sim on the server now (the League page's Re-run, the Trade Finder's Update league). */
  runSimForLeague: (leagueId: string) => void;
  /** Reads the account's saved odds again. */
  reloadSavedSims: () => Promise<void>;
  previewTradeSimulation: (
    myRosterId: number,
    opponentRosterId: number,
    giveIds: string[],
    receiveIds: string[],
  ) => LeagueSimulation | null;
}

export function useSimulatorState(ctx: SimulatorCtx): SimulatorResult {
  const {
    selectedLeague, rosters, players, nflState,
    projectionData, projectionWeek, playerStats,
    leagueWeeklyMatchups, standings, users,
    leagueAdjustedFcValues, leagueAdjustedRedraftValues,
    projectedRookiesByRoster, weeklyProjections, currentWeekGames,
    simModel = null, offseasonLines = null, winnersBracket = null,
    supabaseUser, leagues,
  } = ctx;

  // The model scored with the selected league's scoring (cached per scoring inside SimModel).
  const leagueModel = useMemo(
    () => (simModel && selectedLeague ? simModel.forLeague(selectedLeague.scoring_settings ?? DEFAULT_SCORING) : null),
    [simModel, selectedLeague]
  );

  const [leagueSimCache, setLeagueSimCache] = useState<Record<string, Record<number, CachedSimRow>>>({});
  const [readyLeagueId, setReadyLeagueId] = useState<string | null>(null);
  // Persisted so odds/wins/etc. stay stable across reloads and navigation — every reader
  // of simulateLeague (the live Season Simulator tab, the Trade Calculator/Finder preview,
  // Dashboard tiles) shares this one seed, and a fresh Math.random() draw on every mount
  // used to make them silently disagree with each other and with what the user remembered
  // seeing a moment earlier, with no trade or roster change involved. The saved odds come from the
  // server's runs (their own seed each run); this seed is the live Simulator's and the previews'.
  const [simSalt] = useState<number>(() => {
    const stored = getLocalStorageItem<number | null>("simSalt_v1", null);
    if (stored != null) return stored;
    const fresh = Math.floor(Math.random() * 1_000_000);
    setLocalStorageItem("simSalt_v1", fresh);
    return fresh;
  });
  const [committedSimsByLeague, setCommittedSimsByLeague] = useState<CommittedSimsByLeague>(() =>
    getLocalStorageItem<CommittedSimsByLeague>("committedSimRows_v2", {})
  );
  const [myDraftSlotPicks, setMyDraftSlotPicks] = useState<Record<string, string>>({});
  const [draftSlotEditing, setDraftSlotEditing] = useState<string | null>(null);
  const [draftSlotSearchQuery, setDraftSlotSearchQuery] = useState("");
  // Always reflects the current league — read in save effect via ref so league switches don't trigger saves with stale picks
  const draftLeagueRef = useRef(selectedLeague?.league_id);
  // Tracks the last value loaded from (or saved to) Supabase, keyed by league_id. Save effect
  // skips when current state matches the synced value — this prevents legacy localStorage data
  // from being re-uploaded to Supabase on every page load (which kept undoing user resets).
  const lastSyncedDraftPicksRef = useRef<string>("");
  // Sync ref inside an effect (not during render) — must be declared before load/save effects
  // so React runs it first and the save effect always sees the current league ID.
  useEffect(() => {
    draftLeagueRef.current = selectedLeague?.league_id;
  }, [selectedLeague?.league_id]);

  // Load saved draft slot picks — localStorage paint instantly, then Supabase is the source of truth.
  // The Supabase result always overwrites local state and localStorage, even when empty, so a reset
  // on one device propagates correctly. lastSyncedDraftPicksRef is set to the loaded value so the
  // save effect can tell user-edits apart from system-loads.
  useEffect(() => {
    if (!selectedLeague?.league_id) return;
    let cancelled = false;
    const lsKey = `draftPicks_${selectedLeague.league_id}_${ROOKIE_YEAR}`;
    const saved = getLocalStorageItem<Record<string, string> | null>(lsKey, null) ?? {};
    lastSyncedDraftPicksRef.current = JSON.stringify(saved);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading external localStorage source for this league; async Supabase overwrites below
    setMyDraftSlotPicks(saved);
    if (!supabaseUser) return;
    supabase
      .from("draft_board_picks")
      .select("league_id,pick_slot,player_id")
      .eq("user_id", supabaseUser.id)
      // Every season of the league (the league chain): a board planned in January sits under last season's id
      // once the league renews. The newest season's pick for a slot wins.
      .in("league_id", chainLeagueIds(getLeagueChainIndex(), selectedLeague.league_id))
      .eq("season", ROOKIE_YEAR)
      .then(({ data }) => {
        if (cancelled) return;
        const picks: Record<string, string> = {};
        rehomeLeagueRows((data ?? []) as { league_id: string; pick_slot: string; player_id: string }[], getLeagueChainIndex(), { oldestFirst: true })
          .forEach((row) => { picks[row.pick_slot] = row.player_id; });
        lastSyncedDraftPicksRef.current = JSON.stringify(picks);
        setMyDraftSlotPicks(picks);
        setLocalStorageItem(lsKey, picks);
      });
    return () => { cancelled = true; };
  }, [supabaseUser, selectedLeague?.league_id]);

  // Save draft slot picks — localStorage + Supabase, only on actual user edits.
  // - Uses draftLeagueRef (not selectedLeague in deps) so a league switch doesn't trigger a save
  //   with the outgoing league's picks written under the incoming league's ID.
  // - Skips when current state equals lastSyncedDraftPicksRef — that means the change came from a
  //   load (LS or Supabase), not a user edit. This stops legacy localStorage data from being
  //   re-uploaded to Supabase on every page open, which was undoing user resets.
  // - Diffs against the synced state to detect removed slots and deletes their Supabase rows,
  //   so cleanup (e.g. placeholder dropped because the slot was actually drafted) persists.
  useEffect(() => {
    const leagueId = draftLeagueRef.current;
    if (!leagueId) return;
    const currentJson = JSON.stringify(myDraftSlotPicks);
    if (currentJson === lastSyncedDraftPicksRef.current) return;
    const lsKey = `draftPicks_${leagueId}_${ROOKIE_YEAR}`;
    setLocalStorageItem(lsKey, myDraftSlotPicks);
    const previousPicks = JSON.parse(lastSyncedDraftPicksRef.current || "{}") as Record<string, string>;
    const removedSlots = Object.keys(previousPicks).filter((slot) => !(slot in myDraftSlotPicks));
    lastSyncedDraftPicksRef.current = currentJson;
    if (!supabaseUser) return;
    if (removedSlots.length > 0) {
      supabase
        .from("draft_board_picks")
        .delete()
        .eq("user_id", supabaseUser.id)
        .in("league_id", chainLeagueIds(getLeagueChainIndex(), leagueId))
        .eq("season", ROOKIE_YEAR)
        .in("pick_slot", removedSlots)
        .then(() => {}, (err: unknown) => log.error("draft_board_picks delete failed", { err: String(err) }));
    }
    if (Object.keys(myDraftSlotPicks).length > 0) {
      const rows = Object.entries(myDraftSlotPicks).map(([pick_slot, player_id]) => ({
        user_id: supabaseUser.id,
        league_id: leagueId,
        season: ROOKIE_YEAR,
        pick_slot,
        player_id,
        updated_at: new Date().toISOString(),
      }));
      supabase
        .from("draft_board_picks")
        .upsert(rows, { onConflict: "user_id,league_id,season,pick_slot" })
        .then(() => {}, (err: unknown) => log.error("draft_board_picks upsert failed", { err: String(err) }));
    }
  }, [supabaseUser, myDraftSlotPicks]);

  const selectedLeagueSimulation = useMemo(
    (): LeagueSimulation | null =>
      simulateLeague({
        selectedLeague,
        rosters,
        players,
        nflState,
        projectionData,
        projectionWeek,
        playerStats,
        leagueWeeklyMatchups,
        standings,
        users,
        leagueAdjustedFcValues,
        leagueAdjustedRedraftValues,
        projectedRookiesByRoster,
        weeklyProjections,
        currentWeekGames,
        simSalt,
        model: leagueModel,
        offseasonLines,
        winnersBracket,
      }),
    [
      selectedLeague,
      rosters,
      nflState,
      projectionData,
      projectionWeek,
      players,
      playerStats,
      leagueAdjustedRedraftValues,
      leagueAdjustedFcValues,
      leagueWeeklyMatchups,
      standings,
      users,
      simSalt,
      projectedRookiesByRoster,
      weeklyProjections,
      currentWeekGames,
      leagueModel,
      offseasonLines,
      winnersBracket,
    ]
  );

  // On-demand "what if" preview: re-runs the same engine against a hypothetical roster swap
  // without touching any state — the caller (Trade Calculator/Finder) decides when to invoke
  // this, so it never runs on every keystroke while a trade is being built. It measures a trade
  // (see TradeImpactMeasure): compare it only against its own no-trade run ([] give, [] receive),
  // never against the Simulator's forecast, whose luck is different.
  const previewTradeSimulation = useCallback(
    (myRosterId: number, opponentRosterId: number, giveIds: string[], receiveIds: string[]): LeagueSimulation | null => {
      // In season, wait for the league's weekly scores (the Trade Hub loads them): anything measured
      // before they arrive is on a generated schedule, and gets thrown away when they do.
      if (nflState?.season_type === "regular" && selectedLeague && !leagueWeeklyMatchups[selectedLeague.league_id]) return null;
      return simulateLeague({
        selectedLeague,
        rosters: buildRostersWithTrade(rosters, myRosterId, opponentRosterId, giveIds, receiveIds),
        players,
        nflState,
        projectionData,
        projectionWeek,
        playerStats,
        leagueWeeklyMatchups,
        standings,
        users,
        leagueAdjustedFcValues,
        leagueAdjustedRedraftValues,
        projectedRookiesByRoster,
        weeklyProjections,
        currentWeekGames,
        simSalt,
        impact: { trials: TRADE_IMPACT_SEASONS, historyRosters: rosters },
        model: leagueModel,
        offseasonLines,
        winnersBracket,
      });
    },
    [
      selectedLeague, rosters, players, nflState, projectionData, projectionWeek, playerStats,
      leagueWeeklyMatchups, standings, users, leagueAdjustedFcValues, leagueAdjustedRedraftValues,
      projectedRookiesByRoster, weeklyProjections, currentWeekGames, simSalt, leagueModel, offseasonLines, winnersBracket,
    ]
  );

  const saveSimulationToSupabase = useCallback((leagueId: string, simRows: SimulationTeamRow[]) => {
    const now = new Date().toISOString();
    const newEntries = Object.fromEntries(
      simRows.map((row) => [row.rosterId, {
        league_id: leagueId,
        roster_id: row.rosterId,
        playoff_odds: row.playoffOdds ?? 0,
        title_odds: row.titleOdds ?? 0,
        expected_wins: row.expectedWins ?? 0,
        avg_finish: row.avgFinish ?? 0,
        finish_range: row.finishRange ?? "",
        one_oh_one_odds: row.oneOhOneOdds ?? 0,
        computed_at: now,
      }])
    );
    setLeagueSimCache((prev) => ({ ...prev, [leagueId]: newEntries }));
    const frozenRows: Record<number, SimRow> = Object.fromEntries(
      simRows.map((row) => [row.rosterId, {
        rosterId: row.rosterId,
        wins: row.actualWins ?? 0,
        losses: row.actualLosses ?? 0,
        ties: 0,
        pointsFor: row.pointsFor ?? 0,
        playoffOdds: row.playoffOdds ?? 0,
        oneOhOneOdds: row.oneOhOneOdds ?? 0,
        savedAt: Date.parse(now),
      }])
    );
    setCommittedSimsByLeague((prev) => {
      const next = { ...prev, [leagueId]: frozenRows };
      setLocalStorageItem("committedSimRows_v2", next);
      return next;
    });
    if (supabaseUser) {
      const rows = simRows.map((row) => ({
        user_id: supabaseUser.id,
        league_id: leagueId,
        roster_id: row.rosterId,
        playoff_odds: row.playoffOdds ?? 0,
        title_odds: row.titleOdds ?? 0,
        expected_wins: row.expectedWins ?? 0,
        avg_finish: row.avgFinish ?? 0,
        finish_range: row.finishRange ?? "",
        one_oh_one_odds: row.oneOhOneOdds ?? 0,
        computed_at: now,
      }));
      supabase
        .from("league_simulations")
        .upsert(rows, { onConflict: "user_id,league_id,roster_id" })
        .then(() => {}, (err: unknown) => log.error("league_simulations upsert failed", { err: String(err) }));

      // Also feed the shared week-by-week history (migration 044, the odds chart). Same currentWeek formula as
      // lib/helpers/simulation.ts and the server's sims, so a Save and a server run in the same week land on the
      // same row (the later one stays).
      const isRegularSeason = nflState?.season_type === "regular" && Number(nflState?.week || 0) > 0;
      const week = isRegularSeason ? Number(nflState!.week) : 0;
      const season = nflState?.season ?? CURRENT_YEAR;
      supabase.auth.getSession().then(({ data: { session } }) => {
        if (!session) return;
        fetch("/api/simulation-history", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            accessToken: session.access_token,
            leagueId,
            season,
            week,
            rows: simRows.map((row) => ({
              rosterId: row.rosterId,
              playoffOdds: row.playoffOdds ?? 0,
              titleOdds: row.titleOdds ?? 0,
              expectedWins: row.expectedWins ?? 0,
              avgFinish: row.avgFinish ?? 0,
              finishRange: row.finishRange ?? "",
            })),
          }),
        }).then(() => {}, (err: unknown) => log.error("simulation-history save failed", { err: String(err) }));
      });
    }
  }, [supabaseUser, nflState]);

  // ── The sims on the server (site revamp R6) ──
  // The saved odds every screen reads come from the server's sim (lib/server/simRun.ts): the hourly cron runs every
  // league that is due on its own (daily in season, weekly otherwise, and after a trade), and this hook asks for a
  // catch-up when the app opens and every 30 minutes while it is open (trades made since the league's last run are
  // checked on Sleeper then). The Re-run buttons ask for leagues now. The browser no longer steps through the
  // leagues itself, so the working league never changes under the user while sims run.
  const supabaseUserRef = useRef(supabaseUser);
  useEffect(() => { supabaseUserRef.current = supabaseUser; }, [supabaseUser]);

  /** Reads the account's saved odds again; a league whose saved run is newer than this device's copy replaces it
   *  (the odds and the device's committed rows both), so a run made on the server or another device shows here. */
  const reloadSavedSims = useCallback(async () => {
    const user = supabaseUserRef.current;
    if (!user) return;
    // A page at a time: one row a team a league (580 for 36 leagues on 2026-12-23), and one request stops at 1,000.
    const { data, error } = await selectAllSettled((from, to) => supabase
      .from("league_simulations")
      .select("league_id,roster_id,playoff_odds,title_odds,expected_wins,avg_finish,finish_range,one_oh_one_odds,computed_at")
      .eq("user_id", user.id)
      .order("league_id")
      .order("roster_id")
      .range(from, to));
    if (error) { log.error("league_simulations load failed", { err: error.message }); return; }
    const byLeague = savedSimsByLeague((data ?? []) as CachedSimRow[]);
    setLeagueSimCache((prev) => mergeSavedSims(prev, byLeague));
    setCommittedSimsByLeague((prev) => {
      const next = committedFromSaved(prev, byLeague);
      if (next !== prev) setLocalStorageItem("committedSimRows_v2", next);
      return next;
    });
  }, []);

  // The account's saved odds on sign-in (keeps in-memory values that are newer), then again every few minutes while
  // the app is visible: the cron's runs land while the app is open, and a catch-up cut off by a reload keeps running
  // on the server and saves there without this page hearing back.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async read of an external store; state is set after the await
    if (supabaseUser) void reloadSavedSims();
  }, [supabaseUser, reloadSavedSims]);
  useVisibilityPolling(() => reloadSavedSims(), supabaseUser ? SAVED_SIMS_REREAD_MS : null);

  const [simRun, setSimRun] = useState<SimRunState | null>(null);
  const simRunRef = useRef<SimRunState | null>(null);
  useEffect(() => { simRunRef.current = simRun; }, [simRun]);
  const [lastCatchUpAt, setLastCatchUpAt] = useState<number | null>(null);

  /** One call to POST /api/sims/run. Null when the call failed (signed out, the route down, a slow-down answer). */
  const callSimRun = useCallback(async (body: { leagueIds?: string[]; force?: boolean }): Promise<SimRunAnswer | null> => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return null;
    try {
      const res = await fetch("/api/sims/run", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        log.warn("sims run refused", { status: res.status });
        return null;
      }
      return (await res.json()) as SimRunAnswer;
    } catch (err) {
      log.warn("sims run failed", { err: String(err) });
      return null;
    }
  }, []);

  /** Re-runs the given leagues on the server now, a few at a time so the progress line moves; the saved odds are
   *  read again after each batch. Ignored while another run is going. */
  const rerunSims = useCallback(async (leagueIds: string[], kind: SimRunState["kind"]) => {
    if (!leagueIds.length || simRunRef.current?.running) return;
    const state: SimRunState = { kind, running: true, done: 0, total: leagueIds.length, failed: [], leagueIds, startedAt: Date.now() };
    simRunRef.current = state;
    setSimRun(state);
    const failed: string[] = [];
    let done = 0;
    for (let i = 0; i < leagueIds.length; i += RERUN_BATCH) {
      const batch = leagueIds.slice(i, i + RERUN_BATCH);
      const answer = await callSimRun({ leagueIds: batch, force: true });
      if (!answer) failed.push(...batch);
      else failed.push(...answer.failed, ...answer.notStarted, ...batch.filter((id) => !answer.simulated.includes(id) && !answer.failed.includes(id) && !answer.notStarted.includes(id)));
      done += batch.length;
      if (answer?.simulated.length) await reloadSavedSims();
      setSimRun((prev) => (prev ? { ...prev, done, failed: [...failed] } : prev));
    }
    setSimRun((prev) => (prev ? { ...prev, running: false, finishedAt: Date.now() } : prev));
  }, [callSimRun, reloadSavedSims]);

  /** Every league, re-run now (the League Overview's Re-run all). */
  const handleRunAllSims = useCallback(() => {
    void rerunSims(leagues.map((l) => l.league_id), "all");
  }, [leagues, rerunSims]);

  /** One league, re-run now (the League page's Re-run, the Trade Finder's Update league). */
  const runSimForLeague = useCallback((leagueId: string) => {
    void rerunSims([leagueId], "league");
  }, [rerunSims]);

  // The catch-up: whatever is due across the account's leagues. Once a visit when the app opens (a reload inside
  // CATCH_UP_EVERY_MS doesn't ask again), then every CATCH_UP_EVERY_MS while the app is visible.
  const catchUp = useCallback(async () => {
    if (!supabaseUserRef.current || simRunRef.current?.running) return;
    const last = Number(getSessionItem(CATCH_UP_KEY) ?? 0);
    if (Date.now() - last < CATCH_UP_EVERY_MS - 60_000) return;
    setSessionItem(CATCH_UP_KEY, String(Date.now()));
    for (let round = 0; round < CATCH_UP_ROUNDS; round++) {
      const answer = await callSimRun({});
      if (!answer) return;
      if (answer.simulated.length) await reloadSavedSims();
      setLastCatchUpAt(Date.now());
      // Leagues the server ran out of time for: ask again for them.
      if (!answer.notStarted.length) return;
    }
  }, [callSimRun, reloadSavedSims]);
  const hasLeagues = leagues.length > 0;
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a call to the server; state is set after it answers
    if (supabaseUser && hasLeagues) void catchUp();
  }, [supabaseUser, hasLeagues, catchUp]);
  useVisibilityPolling(() => catchUp(), supabaseUser && hasLeagues ? CATCH_UP_EVERY_MS : null);

  return {
    selectedLeagueSimulation,
    committedSimsByLeague,
    leagueSimCache,
    simRun,
    lastCatchUpAt,
    simSalt,
    readyLeagueId,
    setReadyLeagueId,
    myDraftSlotPicks,
    setMyDraftSlotPicks,
    draftSlotEditing,
    setDraftSlotEditing,
    draftSlotSearchQuery,
    setDraftSlotSearchQuery,
    saveSimulationToSupabase,
    handleRunAllSims,
    runSimForLeague,
    reloadSavedSims,
    previewTradeSimulation,
  };
}
