"use client";
import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "../../lib/supabaseclient";
import { getLeagueChainIndex } from "../../hooks/useLeagueChain";
import { chainLeagueIds, rehomeLeagueRows } from "../../lib/leagueChain";
import { logger } from "../../lib/logger";
import { simulateLeague, buildRostersWithTrade, type PoolPlayer } from "../../lib/helpers/simulation";
import { getSimRunWait, type SimRunWait } from "../../lib/helpers/simRunReadiness";
import { getLocalStorageItem, setLocalStorageItem } from "@/lib/hooks/useLocalStorage";
import { CURRENT_YEAR } from "../../lib/helpers/season";
import { ROOKIE_YEAR } from "../../hooks/useRookieBoardState";
import type { PlayerUsage } from "../../hooks/usePlayerStats";
import type { ProjectionLoadedFor } from "../../hooks/useProjections";
import type { ScoredWeeklyProjections } from "../../lib/helpers/weeklyProjections";
import { DEFAULT_SCORING } from "../../lib/helpers/scoring";
import type { SimModel } from "../../lib/projections/simModel";
import type {
  SleeperLeague, SleeperRoster, SleeperPlayer, SleeperMatchup, SleeperNFLState,
  CommittedSimsByLeague, CachedSimRow, SimRow, SimulationTeamRow, LeagueSimulation,
  ProjectionRow, StandingRow, SimRunProgress, TeamGameState,
} from "../../lib/types";

const log = logger("useSimulatorState");

/** How long Run All Sims waits for one league's inputs before skipping it (its previous odds
 *  stay). Generous: a cold league needs ~18 Sleeper calls through the browser queue (3/s), and
 *  a Sleeper 429 can pause that queue for up to a minute. */
export const SIM_RUN_LEAGUE_TIMEOUT_MS = 90_000;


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
  projectionLoadedFor: ProjectionLoadedFor | null;
  loadingProjections: boolean;
  loadingRedraft: boolean;
  redraftSettledNumQbs: number | null;
  playerStats: Record<string, PlayerUsage> | null;
  leagueWeeklyMatchups: Record<string, { week: number; matchups: SleeperMatchup[] }[]>;
  standings: StandingRow[];
  users: Record<string, string>;
  leagueAdjustedFcValues: Record<string, number>;
  leagueAdjustedRedraftValues: Record<string, number>;
  projectedRookiesByRoster: Map<number, PoolPlayer[]>;
  /** Sleeper's remaining-week projections scored for the selected league (simulateLeague). */
  weeklyProjections: ScoredWeeklyProjections | null;
  /** The remaining-week projections load has settled (or there are none to load). */
  weeklyProjectionsSettled: boolean;
  /** This week's NFL scoreboard, only when the loaded one is for the current week (simulateLeague). */
  currentWeekGames: Record<string, TeamGameState> | null;
  /** Week the loaded scoreboard belongs to (useNflSchedule; 0 until one settles). */
  scheduleWeek: number;
  /** When each league's current-week matchups (live scores) were last fetched. */
  liveWeekMatchupsFetchedAt: Record<string, number>;
  /** The user's board for the offseason mock rookie draft has settled for the selected league (or isn't needed). */
  rookieBoardReady: boolean;
  /** The projection model when the lineup tools use it (stage 13, useSimModel); null: the consensus. */
  simModel?: SimModel | null;
  /** Offseason, with the model wanted: next season's points per game for the selected league (stage 15). */
  offseasonLines?: ReadonlyMap<string, number> | null;
  /** The model is wanted and still loading (Run All Sims waits). */
  simModelLoading?: boolean;
  supabaseUser: User | null;
  leagues: SleeperLeague[];
  loadRoster: (league: SleeperLeague) => Promise<void>;
}

export interface SimulatorResult {
  selectedLeagueSimulation: LeagueSimulation | null;
  committedSimsByLeague: CommittedSimsByLeague;
  leagueSimCache: Record<string, Record<number, CachedSimRow>>;
  simQueue: string[];
  simProgress: SimRunProgress | null;
  /** What the league at the front of the queue is still waiting on (null when idle or saving). */
  simRunWait: SimRunWait | null;
  /** When the current (or last) run started; null before the first. */
  simRunStartedAt: number | null;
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
  handleRunAllSims: () => void;
  /** Re-run and save one league's sim (the Trade Finder's Update league button). */
  runSimForLeague: (leagueId: string) => void;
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
    projectionData, projectionWeek, projectionLoadedFor, loadingProjections,
    loadingRedraft, redraftSettledNumQbs, playerStats,
    leagueWeeklyMatchups, standings, users,
    leagueAdjustedFcValues, leagueAdjustedRedraftValues,
    projectedRookiesByRoster, weeklyProjections, weeklyProjectionsSettled,
    currentWeekGames, scheduleWeek, liveWeekMatchupsFetchedAt, rookieBoardReady,
    simModel = null, simModelLoading = false, offseasonLines = null,
    supabaseUser, leagues, loadRoster,
  } = ctx;

  // The model scored with the selected league's scoring (cached per scoring inside SimModel).
  const leagueModel = useMemo(
    () => (simModel && selectedLeague ? simModel.forLeague(selectedLeague.scoring_settings ?? DEFAULT_SCORING) : null),
    [simModel, selectedLeague]
  );

  const [leagueSimCache, setLeagueSimCache] = useState<Record<string, Record<number, CachedSimRow>>>({});
  const [readyLeagueId, setReadyLeagueId] = useState<string | null>(null);
  const [simQueue, setSimQueue] = useState<string[]>([]);
  const [simProgress, setSimProgress] = useState<SimRunProgress | null>(null);
  // When the current Run All Sims / Update league run started: a league's live-week scores must be
  // fetched after it, so points scored since the last fetch are in its saved odds.
  const [simRunStartedAt, setSimRunStartedAt] = useState<number | null>(null);
  // Persisted so odds/wins/etc. stay stable across reloads and navigation — every reader
  // of simulateLeague (the live Season Simulator tab, the Trade Calculator/Finder preview,
  // Dashboard tiles) shares this one seed, and a fresh Math.random() draw on every mount
  // used to make them silently disagree with each other and with what the user remembered
  // seeing a moment earlier, with no trade or roster change involved. Only handleRunAllSims
  // below is meant to intentionally re-roll it.
  const [simSalt, setSimSalt] = useState<number>(() => {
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

  // Load persisted sim results from Supabase on login; keep in-memory values if newer
  useEffect(() => {
    if (!supabaseUser) return;
    supabase
      .from("league_simulations")
      .select("league_id,roster_id,playoff_odds,title_odds,expected_wins,avg_finish,finish_range,one_oh_one_odds,computed_at")
      .eq("user_id", supabaseUser.id)
      .then(({ data }) => {
        if (!data?.length) return;
        const byLeague: Record<string, Record<number, CachedSimRow>> = {};
        data.forEach((row) => {
          if (!byLeague[row.league_id]) byLeague[row.league_id] = {};
          byLeague[row.league_id][Number(row.roster_id)] = row as CachedSimRow;
        });
        setLeagueSimCache(prev => {
          const merged: Record<string, Record<number, CachedSimRow>> = { ...byLeague };
          Object.entries(prev).forEach(([lid, rosterMap]) => {
            Object.entries(rosterMap as Record<string, CachedSimRow>).forEach(([rid, memRow]) => {
              const dbRow = merged[lid]?.[Number(rid)];
              const memTime = memRow?.computed_at ? new Date(memRow.computed_at).getTime() : 0;
              const dbTime = dbRow?.computed_at ? new Date(dbRow.computed_at).getTime() : 0;
              if (memTime > dbTime) {
                if (!merged[lid]) merged[lid] = {};
                merged[lid][Number(rid)] = memRow;
              }
            });
          });
          return merged;
        });
      });
  }, [supabaseUser]);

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
      });
    },
    [
      selectedLeague, rosters, players, nflState, projectionData, projectionWeek, playerStats,
      leagueWeeklyMatchups, standings, users, leagueAdjustedFcValues, leagueAdjustedRedraftValues,
      projectedRookiesByRoster, weeklyProjections, currentWeekGames, simSalt, leagueModel, offseasonLines,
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

      // Also feed the shared, non-personalized history table (migration 044) so
      // the odds-tracker chart/sparklines get real data from actual usage —
      // every registered user's "Run All Sims" click already computes this same
      // per-roster result far more often than the weekly cron runs. Same
      // currentWeek formula as lib/helpers/simulation.ts / the cron, so a manual
      // save and a cron run for the same week land on the same row.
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

  // What the league at the front of the Run All Sims queue is still waiting on. Every input
  // selectedLeagueSimulation reads must belong to that league before its odds are saved — see
  // lib/helpers/simRunReadiness.ts for what used to slip through when only the rosters were awaited.
  const playersLoaded = Object.keys(players).length > 0;
  const simRunWait = useMemo((): SimRunWait | null => {
    if (!simQueue.length) return null;
    return getSimRunWait({
      leagueId: simQueue[0],
      selectedLeague,
      readyLeagueId,
      playersLoaded,
      nflState,
      projectionWeek,
      loadingProjections,
      projectionLoadedFor,
      loadingRedraft,
      redraftSettledNumQbs,
      leagueWeeklyMatchups,
      weeklyProjectionsSettled,
      liveWeekMatchupsFetchedAt: liveWeekMatchupsFetchedAt[simQueue[0]] ?? null,
      simRunStartedAt,
      scheduleWeek,
      rookieBoardReady,
      modelReady: !simModelLoading,
    });
  }, [
    simQueue, selectedLeague, readyLeagueId, playersLoaded, nflState, projectionWeek,
    loadingProjections, projectionLoadedFor, loadingRedraft, redraftSettledNumQbs, leagueWeeklyMatchups,
    weeklyProjectionsSettled, liveWeekMatchupsFetchedAt, simRunStartedAt, scheduleWeek, rookieBoardReady, simModelLoading,
  ]);
  // Read by the skip timer's log line without restarting the timer on every change.
  const simRunWaitRef = useRef<SimRunWait | null>(null);
  useEffect(() => { simRunWaitRef.current = simRunWait; }, [simRunWait]);

  // Drops the front league and starts loading the next one.
  const advanceSimQueue = useCallback((queue: string[]) => {
    const remaining = queue.slice(1);
    setSimQueue(remaining);
    setSimProgress((prev) => prev ? { ...prev, done: prev.done + 1 } : null);
    if (remaining.length > 0) {
      const nextLeague = leagues.find((l) => l.league_id === remaining[0]);
      if (nextLeague) loadRoster(nextLeague);
    }
  }, [leagues, loadRoster]);

  // Queue state machine: once every input belongs to the front league, save its sim, advance
  // the queue, and start loading the next league.
  useEffect(() => {
    if (!simQueue.length || simRunWait) return;
    const leagueId = simQueue[0];
    if (selectedLeagueSimulation?.rows?.length) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- state machine: sim result must be committed synchronously before queue advances
      saveSimulationToSupabase(leagueId, selectedLeagueSimulation.rows);
    }
    advanceSimQueue(simQueue);
  }, [simQueue, simRunWait, selectedLeagueSimulation, saveSimulationToSupabase, advanceSimQueue]);

  // A league whose inputs never finish loading (a failed roster fetch, a projections error) used
  // to hold the queue forever. Skip it after SIM_RUN_LEAGUE_TIMEOUT_MS without saving — its
  // previous odds stay — and name it in the progress line. Restarts only when the front changes.
  useEffect(() => {
    if (!simQueue.length) return;
    const leagueId = simQueue[0];
    const timer = setTimeout(() => {
      log.warn("Run All Sims skipped a league whose inputs never finished loading", {
        leagueId, waitingOn: simRunWaitRef.current,
      });
      setSimProgress((prev) => prev ? { ...prev, skipped: [...prev.skipped, leagueId] } : null);
      advanceSimQueue(simQueue);
    }, SIM_RUN_LEAGUE_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [simQueue, advanceSimQueue]);

  const handleRunAllSims = useCallback(() => {
    if (!leagues.length) return;
    const leagueIds = leagues.map((l) => l.league_id);
    setSimProgress({ done: 0, total: leagueIds.length, skipped: [] });
    setReadyLeagueId(null);
    setSimRunStartedAt(Date.now());
    const newSalt = Math.floor(Math.random() * 1_000_000);
    setSimSalt(newSalt);
    setLocalStorageItem("simSalt_v1", newSalt);
    setSimQueue(leagueIds);
    const first = leagues.find((l) => l.league_id === leagueIds[0]);
    if (first) loadRoster(first);
  }, [leagues, loadRoster]);

  // One league through the same queue (waits until every sim input belongs to that league, then
  // saves its sim): the Trade Finder's Update league button. Keeps the current salt so the other
  // leagues' saved odds stay comparable, and clears the Run All Sims progress line so a finished
  // run's "36 / 36" can't tick past its total.
  const runSimForLeague = useCallback((leagueId: string) => {
    const league = leagues.find((l) => l.league_id === leagueId);
    if (!league || simQueue.length > 0) return;
    setSimProgress(null);
    setReadyLeagueId(null);
    setSimRunStartedAt(Date.now());
    setSimQueue([leagueId]);
    loadRoster(league);
  }, [leagues, loadRoster, simQueue.length]);

  return {
    selectedLeagueSimulation,
    committedSimsByLeague,
    leagueSimCache,
    simQueue,
    simProgress,
    simRunWait,
    simRunStartedAt,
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
    previewTradeSimulation,
  };
}
