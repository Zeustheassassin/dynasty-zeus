"use client";
// ============================================================
// useSpyState — read-only "User Scout" data layer
// ============================================================
// Loads ANY Sleeper user's leagues + per-league rosters/picks/values
// and reproduces the connected-user derivations (direction, standings,
// season sim) WITHOUT any side effects on the logged-in account:
//   - never calls connectSleeper / setLocalStorageItem('sleeperUser')
//   - never upserts user_sleeper_links or any Supabase table
//   - never triggers the league-transactions cron
//   - never writes the committedSimRows_v2 cache
// Everything is fetched through lib/sleeperApi read-only proxies and
// FantasyCalc, and held in local React state only. See
// [project_spy_username_switching] in memory for why this matters.
// ============================================================
import { useState, useRef, useCallback, useEffect, useMemo } from "react";
import { getLocalStorageItem, setLocalStorageItem } from "../lib/hooks/useLocalStorage";
import { logger } from "../lib/logger";
import { sleeperApi } from "../lib/sleeperApi";
import { loadLiveLeagues } from "../lib/leagueChain";
import { cachedFetch } from "../lib/clientFetch";
import { FANTASYCALC_BASE_URL, FC_VALUES_CLIENT_TTL_MS, FC_FETCH_TIMEOUT_MS } from "../lib/constants";
import { getFcValuesRaw } from "../lib/fcValuesStore";
import { fetchLeagueCore } from "./leagueCoreFetch";
import {
  CURRENT_YEAR, buildLeaguePickPool, sortOwnerPicks,
  computeScoringMultipliers, getRosterDirectionProfile,
  getAdjustedDirectionBucket, getBucketColor, fetchFantasyCalcValues,
  isDynastyLeague, getCurrentNflWeek, DEFAULT_SCORING,
} from "../lib/helpers";
import { simulateLeague } from "../lib/helpers/simulation";
import { buildStandingRows } from "../lib/helpers/standings";
import { projectRookiesByRoster } from "../lib/helpers/rookieProjection";
import { getRegularSeasonWeeks, remainingRegularSeasonWeeks, scoreWeeklyProjections } from "../lib/helpers/weeklyProjections";
import { useLeagueOverview } from "./useLeagueOverview";
import { useWeeklyProjections } from "./useWeeklyProjections";
import type { PlayerUsage } from "./usePlayerStats";
import type { SimModel } from "../lib/projections/simModel";
import type {
  SleeperUser, SleeperLeague, SleeperRoster, SleeperPlayer, SleeperNFLState,
  SleeperDraft, AugmentedPick, StandingRow,
  RosterDirectionProfile, LeagueSimulation, RookieBoardPlayer, ProjectionRow,
} from "../lib/types";

const log = logger("hooks/useSpyState");

// FantasyCalc dynasty values for a single league (league-scoped, identity-
// independent). Mirrors useCalcValues.loadCalcValues but returns the map so
// the run-all loop can fetch per-league values without shared state. Routed
// through clientFetch's cachedFetch (Sept 22 code-review Tier 4 finding #12)
// rather than a raw fetch() — gets bounded retry-with-backoff on 429/5xx plus
// a short localStorage cache, same TTL as the global FC values client store
// (FC_VALUES_CLIENT_TTL_MS), so re-selecting a league in the same session
// doesn't re-hit FantasyCalc. timeoutMs keeps the original per-attempt abort
// (FC_FETCH_TIMEOUT_MS) the raw fetch() had — a caught error still resolves
// to {} below, but without it a stalled connection (accepted, never resolves)
// would hang selectSpyLeague's Promise.all / runAllSpySims' sequential loop
// forever instead of failing after ~8s. retries:2 (not the cachedFetch default
// of 3) caps the worst case at ~2*8s+backoff instead of ~3*8s+backoff — still
// retries once on a transient 429/5xx, but runAllSpySims' sequential per-league
// loop doesn't compound a full 3-attempt timeout into every league during an
// actual FantasyCalc outage (both code-review catches, same session).
async function fetchLeagueCalcValues(leagueId: string): Promise<Record<string, number>> {
  try {
    const data = await cachedFetch<{ player?: { sleeperId?: string }; value: number }[]>(
      `${FANTASYCALC_BASE_URL}/values/current?leagueId=${leagueId}&site=sleeper`,
      {
        ttlMs: FC_VALUES_CLIENT_TTL_MS, cacheKey: `fc-league-values:${leagueId}`,
        timeoutMs: FC_FETCH_TIMEOUT_MS, retries: 2,
      }
    );
    const vals: Record<string, number> = {};
    data.forEach((entry) => {
      const sleeperId = entry.player?.sleeperId;
      if (sleeperId) vals[String(sleeperId)] = entry.value;
    });
    return vals;
  } catch (err) {
    log.error("fetchLeagueCalcValues failed", { leagueId, err: String(err) });
    return {};
  }
}

// Core per-league read-only fetch + derivations (no values, no sim). Mirrors
// the data-shaping half of useAppState.loadRoster, resolving the focal roster
// by the TARGET user_id rather than the connected user.
interface SpyLeagueCore {
  rosters: SleeperRoster[];
  users: Record<string, string>;
  allPicks: AugmentedPick[];
  picks: AugmentedPick[];
  standings: StandingRow[];
  myRoster: SleeperRoster | null;
  draftSettings: SleeperDraft | null;
  freeAgents: SleeperPlayer[];
}

async function loadSpyLeagueCore(
  league: SleeperLeague,
  targetUserId: string,
  players: Record<string, SleeperPlayer>
): Promise<SpyLeagueCore> {
  const { rosters, tradedPicks, drafts, userMap: users } = await fetchLeagueCore(
    league.league_id,
    { aliasRosterId: true } // RosterSelect.tsx's users[r.roster_id] || users[r.owner_id] lookup relies on this
  );

  const myRoster = rosters.find((r) => r.owner_id === targetUserId) ?? null;

  const rosteredIds = new Set<string>();
  rosters.forEach((r) => (r.players || []).forEach((p: string) => rosteredIds.add(p)));
  const freeAgents = Object.values(players || {})
    .filter((p) => p && !rosteredIds.has(String(p.player_id)))
    .sort((a, b) => (b.value || 0) - (a.value || 0))
    .slice(0, 20);

  // Pick pool: shared with useAppState.loadRoster/useLeagueOverview via buildLeaguePickPool —
  // see __tests__/hooks/pickWindowCopies.test.ts for the pinned per-caller behavior.
  const tempPicks = buildLeaguePickPool(rosters, tradedPicks, drafts, "perLeague", league.season);
  const currentDraft = drafts.find((d) => d.season === CURRENT_YEAR) ?? null;

  const picks = myRoster ? sortOwnerPicks(tempPicks, myRoster.roster_id) : [];

  const standings: StandingRow[] = buildStandingRows(rosters);

  return { rosters, users, allPicks: tempPicks, picks, standings, myRoster, draftSettings: currentDraft, freeAgents };
}

// The full prop bundle a drilled-into spy league feeds to AppProviders + tabs.
export interface SpyLeagueBundle {
  league: SleeperLeague;
  rosters: SleeperRoster[];
  users: Record<string, string>;
  allPicks: AugmentedPick[];
  picks: AugmentedPick[];
  standings: StandingRow[];
  myRoster: SleeperRoster | null;
  freeAgents: SleeperPlayer[];
  leagueAdjustedFcValues: Record<string, number>;
  leagueAdjustedRedraftValues: Record<string, number>;
  selectedLeagueDirection: RosterDirectionProfile | null;
  selectedLeagueDirectionAdjusted: RosterDirectionProfile | null;
  selectedLeagueSimulation: LeagueSimulation | null;
}

interface UseSpyStateArgs {
  players: Record<string, SleeperPlayer>;
  nflState: SleeperNFLState | null;
  projectionData: ProjectionRow[];
  projectionWeek: number;
  playerStats: Record<string, PlayerUsage> | null;
  rookies: RookieBoardPlayer[];
  /** The projection model when the lineup tools use it (stage 13, A7: the scouted leagues' sims run off it too),
   *  scored with each league's own scoring. Null: the consensus. */
  simModel?: SimModel | null;
}

export function useSpyState({
  players, nflState, projectionData, projectionWeek, playerStats, rookies, simModel = null,
}: UseSpyStateArgs) {
  const [username, setUsername] = useState("");
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState("");
  const [targetUser, setTargetUser] = useState<SleeperUser | null>(null);
  const [targetLeagues, setTargetLeagues] = useState<SleeperLeague[]>([]);

  // Global value maps (league-independent) — loaded once.
  const [pickFcValues, setPickFcValues] = useState<Record<string, number>>({});
  const [redraftValues, setRedraftValues] = useState<Record<string, number>>({});
  // Shares the same persisted seed as the main Season Simulator (simSalt_v1) so
  // odds are stable across reloads and agree with every other simulateLeague call
  // site — see useSimulatorState.ts for the original fix this mirrors.
  const [simSalt] = useState<number>(() => {
    const stored = getLocalStorageItem<number | null>("simSalt_v1", null);
    if (stored != null) return stored;
    const fresh = Math.floor(Math.random() * 1_000_000);
    setLocalStorageItem("simSalt_v1", fresh);
    return fresh;
  });

  const { leagueOverviewData, loadingLeagueOverview, leagueOverviewLoaded, loadLeagueOverview } =
    useLeagueOverview(targetLeagues, targetUser);

  // Sleeper's remaining-week projections (byes, injury return dates) through the latest regular-season
  // week any of the target's leagues plays — the same shared store as the user's own sims.
  const spyProjectionWeeks = useMemo(() => {
    const lastRegularWeek = targetLeagues.reduce(
      (max, l) => Math.max(max, getRegularSeasonWeeks(l)), 0);
    return remainingRegularSeasonWeeks(getCurrentNflWeek(nflState), lastRegularWeek);
  }, [targetLeagues, nflState]);
  const { weeklyProjections: rawWeeklyProjections } =
    useWeeklyProjections(nflState?.season ?? null, spyProjectionWeeks);

  // Drill-down league
  const [selectedSpyLeague, setSelectedSpyLeague] = useState<SleeperLeague | null>(null);
  const [loadingLeague, setLoadingLeague] = useState(false);
  const [spyLeagueBundle, setSpyLeagueBundle] = useState<SpyLeagueBundle | null>(null);

  // Multi-league sims (Run All Sims) — target's playoff% per league, in memory only.
  const [spyPlayoffByLeague, setSpyPlayoffByLeague] = useState<Record<string, number>>({});
  // Every team's odds in each league simulated so far (Direction reads the whole league, not one team).
  const [spyOddsByLeague, setSpyOddsByLeague] = useState<Record<string, Record<number, { playoff: number; title: number }>>>({});
  const keepLeagueOdds = useCallback((leagueId: string, sim: LeagueSimulation | null) => {
    if (!sim) return;
    const odds: Record<number, { playoff: number; title: number }> = {};
    for (const row of sim.rows) odds[Number(row.rosterId)] = { playoff: Number(row.playoffOdds) || 0, title: Number(row.titleOdds) || 0 };
    setSpyOddsByLeague((prev) => ({ ...prev, [leagueId]: odds }));
  }, []);
  const [simProgress, setSimProgress] = useState<{ done: number; total: number } | null>(null);
  const [simRunning, setSimRunning] = useState(false);

  const cancelRef = useRef(false);
  useEffect(() => () => { cancelRef.current = true; }, []);

  // Load global pick + redraft values once on mount.
  useEffect(() => {
    let cancelled = false;
    fetchFantasyCalcValues(2)
      .then(({ pickValues }) => { if (!cancelled) setPickFcValues(pickValues); })
      .catch((err) => log.error("pick values load failed", { err: String(err) }));
    getFcValuesRaw(2, false)
      .then((data) => {
        if (cancelled) return;
        const vals: Record<string, number> = {};
        (data as { player?: { sleeperId?: string }; value: number }[]).forEach((e) => {
          const sid = e.player?.sleeperId;
          if (sid) vals[String(sid)] = e.value;
        });
        setRedraftValues(vals);
      })
      .catch((err) => log.error("redraft values load failed", { err: String(err) }));
    return () => { cancelled = true; };
  }, []);

  // Guards against a stale lookup's result landing after a newer lookup (or a
  // Clear) has already moved on — without it, a slow in-flight lookup's
  // .then callbacks fire unconditionally and silently repopulate the UI with
  // the very data the user just tried to clear. Mirrors useLeagueOverview's
  // overviewSeq pattern; reset() also bumps this to invalidate any in-flight
  // lookup when the user hits Clear.
  const lookupSeq = useRef(0);

  const lookup = useCallback(async (rawName: string) => {
    const name = rawName.trim();
    if (!name) return;
    const seq = ++lookupSeq.current;
    setLookupLoading(true);
    setLookupError("");
    setSelectedSpyLeague(null);
    setSpyLeagueBundle(null);
    setSpyPlayoffByLeague({});
    setSpyOddsByLeague({});
    setSimProgress(null);
    try {
      const resolved = await sleeperApi.getUserByUsername(name);
      if (seq !== lookupSeq.current) return; // a newer lookup or a Clear happened — discard
      if (!resolved?.user_id) {
        setTargetUser(null);
        setTargetLeagues([]);
        setLookupError(`No Sleeper user found for "${name}".`);
        return;
      }
      const leaguesData = await loadLiveLeagues((season) => sleeperApi.getUserLeagues(resolved.user_id, season));
      if (seq !== lookupSeq.current) return; // discard — same as above
      const dynasty = (Array.isArray(leaguesData) ? leaguesData : []).filter(isDynastyLeague);
      setTargetUser(resolved);
      setTargetLeagues(dynasty);
      if (!dynasty.length) {
        setLookupError(`${resolved.display_name || name} has no dynasty leagues for ${CURRENT_YEAR}.`);
      }
    } catch (err) {
      if (seq !== lookupSeq.current) return; // don't surface an error for an abandoned lookup
      log.error("spy lookup failed", { err: String(err) });
      setLookupError("Lookup failed — try again.");
    } finally {
      if (seq === lookupSeq.current) setLookupLoading(false);
    }
  }, []);

  // Auto-load the multi-league overview once leagues resolve.
  useEffect(() => {
    if (targetLeagues.length && targetUser) loadLeagueOverview();
  }, [targetLeagues, targetUser, loadLeagueOverview]);

  // Compute league-adjusted value maps + direction + sim for a league, given
  // its core data and league-scoped FantasyCalc dynasty values.
  const buildBundle = useCallback((
    league: SleeperLeague,
    core: SpyLeagueCore,
    calcFcValues: Record<string, number>,
  ): SpyLeagueBundle => {
    const scoring = league.scoring_settings;
    const applyMult = (src: Record<string, number>): Record<string, number> => {
      if (!scoring || Object.keys(src).length === 0) return src;
      const multipliers = computeScoringMultipliers(scoring);
      const adjusted: Record<string, number> = {};
      for (const [id, value] of Object.entries(src)) {
        const pos = players[id]?.position ?? "";
        adjusted[id] = Math.round(value * (multipliers[pos] ?? 1));
      }
      return adjusted;
    };
    const leagueAdjustedFcValues = applyMult(calcFcValues);
    const leagueAdjustedRedraftValues = applyMult(redraftValues);

    const myRosterId = core.myRoster?.roster_id;
    let selectedLeagueDirection: RosterDirectionProfile | null = null;
    if (myRosterId != null && Object.keys(leagueAdjustedFcValues).length && Object.keys(leagueAdjustedRedraftValues).length) {
      selectedLeagueDirection = getRosterDirectionProfile({
        rosterId: myRosterId,
        rosters: core.rosters,
        ownedPicks: core.allPicks,
        players,
        pickValues: pickFcValues,
        redraftValues: leagueAdjustedRedraftValues,
        dynastyValueForPlayer: (id: string) => leagueAdjustedFcValues[id] ?? players[id]?.value ?? 0,
      });
    }

    const projectedRookies = projectRookiesByRoster({
      selectedLeague: league,
      nflState,
      draftSettings: core.draftSettings,
      rosters: core.rosters,
      rookies,
      allPicks: core.allPicks,
      leagueAdjustedFcValues,
    });

    const selectedLeagueSimulation = simulateLeague({
      selectedLeague: league,
      rosters: core.rosters,
      players,
      nflState,
      projectionData,
      projectionWeek,
      playerStats,
      leagueWeeklyMatchups: {},
      standings: core.standings,
      users: core.users,
      leagueAdjustedFcValues,
      leagueAdjustedRedraftValues,
      projectedRookiesByRoster: projectedRookies,
      weeklyProjections: scoreWeeklyProjections(rawWeeklyProjections, scoring ?? DEFAULT_SCORING),
      // No weekly matchups here, so no live-week scores to count either.
      currentWeekGames: null,
      simSalt,
      model: simModel ? simModel.forLeague(scoring ?? DEFAULT_SCORING) : null,
    });

    let selectedLeagueDirectionAdjusted: RosterDirectionProfile | null = null;
    if (selectedLeagueDirection && myRosterId != null) {
      const simRow = selectedLeagueSimulation?.rowByRosterId.get(Number(myRosterId));
      const hasSim = !!simRow;
      const playoffOdds = Number(simRow?.playoffOdds ?? 0);
      const adjustedBucket = getAdjustedDirectionBucket(selectedLeagueDirection.bucket, selectedLeagueDirection, playoffOdds, hasSim);
      // Extra runtime fields (playoffOdds/hasSimData) mirror useAppState's
      // adjusted profile; cast past the excess-property check like it does.
      selectedLeagueDirectionAdjusted = {
        ...selectedLeagueDirection,
        bucket: adjustedBucket,
        bucketColor: getBucketColor(adjustedBucket),
        rawBucket: selectedLeagueDirection.bucket,
        playoffOdds,
        hasSimData: hasSim,
      } as RosterDirectionProfile;
    }

    return {
      league,
      rosters: core.rosters,
      users: core.users,
      allPicks: core.allPicks,
      picks: core.picks,
      standings: core.standings,
      myRoster: core.myRoster,
      freeAgents: core.freeAgents,
      leagueAdjustedFcValues,
      leagueAdjustedRedraftValues,
      selectedLeagueDirection,
      selectedLeagueDirectionAdjusted,
      selectedLeagueSimulation,
    };
  }, [players, redraftValues, pickFcValues, nflState, rookies, projectionData, projectionWeek, playerStats, rawWeeklyProjections, simSalt, simModel]);

  const selectSpyLeague = useCallback(async (league: SleeperLeague) => {
    if (!targetUser) return;
    setSelectedSpyLeague(league);
    setLoadingLeague(true);
    setSpyLeagueBundle(null);
    try {
      const [core, calcFcValues] = await Promise.all([
        loadSpyLeagueCore(league, targetUser.user_id, players),
        fetchLeagueCalcValues(league.league_id),
      ]);
      const bundle = buildBundle(league, core, calcFcValues);
      setSpyLeagueBundle(bundle);
      // Cache the target's playoff% for the overview table too.
      const myRosterId = core.myRoster?.roster_id;
      const odds = myRosterId != null ? bundle.selectedLeagueSimulation?.rowByRosterId.get(Number(myRosterId))?.playoffOdds : undefined;
      if (odds != null) setSpyPlayoffByLeague((prev) => ({ ...prev, [league.league_id]: odds }));
      keepLeagueOdds(league.league_id, bundle.selectedLeagueSimulation);
    } catch (err) {
      log.error("selectSpyLeague failed", { err: String(err) });
    } finally {
      setLoadingLeague(false);
    }
  }, [targetUser, players, buildBundle, keepLeagueOdds]);

  const clearSelectedLeague = useCallback(() => {
    setSelectedSpyLeague(null);
    setSpyLeagueBundle(null);
  }, []);

  // Run All Sims — sequential, read-only, persist-nothing. Computes the
  // target's playoff% for every league. Heavy (per-league FantasyCalc fetch +
  // full Monte-Carlo sim); only fires on explicit button press.
  const runAllSpySims = useCallback(async () => {
    if (!targetUser || !targetLeagues.length || simRunning) return;
    setSimRunning(true);
    setSimProgress({ done: 0, total: targetLeagues.length });
    try {
      for (const league of targetLeagues) {
        if (cancelRef.current) break;
        try {
          const [core, calcFcValues] = await Promise.all([
            loadSpyLeagueCore(league, targetUser.user_id, players),
            fetchLeagueCalcValues(league.league_id),
          ]);
          if (core.myRoster) {
            const bundle = buildBundle(league, core, calcFcValues);
            const odds = bundle.selectedLeagueSimulation?.rowByRosterId.get(Number(core.myRoster.roster_id))?.playoffOdds;
            if (odds != null) setSpyPlayoffByLeague((prev) => ({ ...prev, [league.league_id]: odds }));
            keepLeagueOdds(league.league_id, bundle.selectedLeagueSimulation);
          }
        } catch (err) {
          log.warn("run-all sim league failed", { league: league.league_id, err: String(err) });
        }
        setSimProgress((prev) => (prev ? { ...prev, done: prev.done + 1 } : null));
      }
    } finally {
      setSimRunning(false);
    }
  }, [targetUser, targetLeagues, simRunning, players, buildBundle, keepLeagueOdds]);

  const reset = useCallback(() => {
    lookupSeq.current++; // invalidate any lookup still in flight
    setUsername("");
    setLookupError("");
    setTargetUser(null);
    setTargetLeagues([]);
    setSelectedSpyLeague(null);
    setSpyLeagueBundle(null);
    setSpyPlayoffByLeague({});
    setSpyOddsByLeague({});
    setSimProgress(null);
  }, []);

  return {
    username, setUsername,
    lookupLoading, lookupError,
    targetUser, targetLeagues,
    lookup, reset,
    // global values
    pickFcValues, redraftValues,
    // overview
    leagueOverviewData, loadingLeagueOverview, leagueOverviewLoaded, loadLeagueOverview,
    spyPlayoffByLeague, spyOddsByLeague, simProgress, simRunning, runAllSpySims,
    // drill-down
    selectedSpyLeague, selectSpyLeague, clearSelectedLeague, loadingLeague, spyLeagueBundle,
  };
}

