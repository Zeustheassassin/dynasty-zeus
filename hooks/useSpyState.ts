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
import { getFcValuesRaw } from "../lib/fcValuesStore";
import { fetchLeagueCore } from "./leagueCoreFetch";
import { fetchLeagueStartup } from "./leagueStartupFetch";
import { seasonRookieDraft } from "../lib/helpers/kickerPicks";
import {
  CURRENT_YEAR, buildLeaguePickPool, sortOwnerPicks,
  getRosterDirectionProfile, getLeagueNumQbs,
  getAdjustedDirectionBucket, getBucketColor, fetchFantasyCalcValues, extendPickRounds,
  isDynastyLeague, getCurrentNflWeek, DEFAULT_SCORING,
} from "../lib/helpers";
import { leagueValues } from "../lib/helpers/scoringValue";
import { hubSeason } from "../lib/projections/hubRows";
import type { NextSeasonRow } from "../lib/projections/outlook";
import { loadOutlook, sharedNextRows } from "./useOutlook";
import { topFreeAgents } from "../lib/helpers/freeAgents";
import { simulateLeague } from "../lib/helpers/simulation";
import { buildStandingRows } from "../lib/helpers/standings";
import { projectRookiesByRoster } from "../lib/helpers/rookieProjection";
import { getRegularSeasonWeeks, scoreWeeklyProjections, simProjectionWeeks } from "../lib/helpers/weeklyProjections";
import type { BracketMatch } from "../lib/helpers/money/payouts";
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

// The market's values for one QB format, as the app reads them for the user's own leagues: the /api/fc-values proxy
// (lib/fcValuesStore.ts, shared and cached in the tab), dynasty and redraft.
//
// Until 2026-12-07 (league values alignment V1) a scouted league was priced from FantasyCalc's own league-scoped
// values (/values/current?leagueId=…, already bent to the league's settings) and those were then scaled by the flat
// per-position multipliers: a second adjustment on top of FantasyCalc's, from a different base than the League
// page's. Measured that day on three of the user's leagues: 411 to 418 of the 420 players both maps price read a
// different market value on the league-scoped map. A scouted league now starts from the same map as the app and is
// priced by the same leagueValues (lib/helpers/scoringValue.ts), so scouting a league the user is in shows the
// numbers the League page shows.
export interface SpyMarket {
  dynasty: Record<string, number>;
  redraft: Record<string, number>;
}
const NO_MARKET: SpyMarket = { dynasty: {}, redraft: {} };

function fcMap(data: unknown[]): Record<string, number> {
  const vals: Record<string, number> = {};
  (data as { player?: { sleeperId?: string }; value: number }[]).forEach((entry) => {
    const sleeperId = entry.player?.sleeperId;
    if (sleeperId) vals[String(sleeperId)] = entry.value;
  });
  return vals;
}

/** The market map a league is priced from: its QB format's. */
export const qbFormat = (league: SleeperLeague): 1 | 2 => (getLeagueNumQbs(league) === 2 ? 2 : 1);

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
  /** Sleeper's bracket once the league is in its playoffs (the sim plays it from where it stands); null before. */
  winnersBracket: BracketMatch[] | null;
}

async function loadSpyLeagueCore(
  league: SleeperLeague,
  targetUserId: string,
  currentWeek: number,
): Promise<SpyLeagueCore> {
  const { rosters, tradedPicks, drafts, userMap: users } = await fetchLeagueCore(
    league.league_id,
    { aliasRosterId: true } // RosterSelect.tsx's users[r.roster_id] || users[r.owner_id] lookup relies on this
  );

  const myRoster = rosters.find((r) => r.owner_id === targetUserId) ?? null;

  // Pick pool: shared with useAppState.loadRoster/useLeagueOverview via buildLeaguePickPool —
  // see __tests__/hooks/pickWindowCopies.test.ts for the pinned per-caller behavior.
  // The league's startups, as the app reads its own leagues (startup draft plan S3); unreadable = the picks as
  // Sleeper has them.
  const startup = await fetchLeagueStartup(league, { rosters, tradedPicks, drafts }).catch(() => null);
  const tempPicks = buildLeaguePickPool(rosters, tradedPicks, drafts, "perLeague", league.season, league.settings?.draft_rounds, startup);
  const currentDraft = seasonRookieDraft(drafts, CURRENT_YEAR, startup);

  const picks = myRoster ? sortOwnerPicks(tempPicks, myRoster.roster_id) : [];

  const standings: StandingRow[] = buildStandingRows(rosters);

  const winnersBracket = currentWeek > getRegularSeasonWeeks(league)
    ? await sleeperApi.getLeagueWinnersBracket(league.league_id)
    : null;

  return { rosters, users, allPicks: tempPicks, picks, standings, myRoster, draftSettings: currentDraft, winnersBracket };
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

  // Pick values (league-independent), loaded once.
  const [pickFcValues, setPickFcValues] = useState<Record<string, number>>({});
  // The market's dynasty and redraft values by QB format (1 or 2), read once each for the formats the target's
  // leagues use: awaited where a league's bundle is built, and kept as state for the overview table.
  const [market, setMarket] = useState<Partial<Record<1 | 2, SpyMarket>>>({});
  const marketLoads = useRef(new Map<1 | 2, Promise<SpyMarket>>());
  const loadMarket = useCallback((format: 1 | 2): Promise<SpyMarket> => {
    let load = marketLoads.current.get(format);
    if (!load) {
      load = Promise.all([getFcValuesRaw(format, true), getFcValuesRaw(format, false)])
        .then(([dynasty, redraft]) => ({ dynasty: fcMap(dynasty), redraft: fcMap(redraft) }));
      marketLoads.current.set(format, load);
      load.then(
        (loaded) => setMarket((prev) => ({ ...prev, [format]: loaded })),
        (err) => {
          // Not kept: the next league opened asks again.
          marketLoads.current.delete(format);
          log.error("market values load failed", { format, err: String(err) });
        },
      );
    }
    return load;
  }, []);
  // The model's next-season lines, which a league's values are priced from (leagueValues). One read for the hook
  // (useOutlook's cache is shared with the rest of the app); null when nothing is saved or the read fails, and a
  // league then reads the flat stand-in, as it does everywhere.
  const nextLinesLoad = useRef<Promise<readonly NextSeasonRow[] | null> | null>(null);
  const loadNextLines = useCallback((): Promise<readonly NextSeasonRow[] | null> => {
    nextLinesLoad.current ??= loadOutlook(hubSeason(), "next")
      .then((read) => {
        const rows = sharedNextRows(read.rows);
        if (rows.length === 0) nextLinesLoad.current = null;
        return rows.length ? rows : null;
      })
      .catch((err) => {
        nextLinesLoad.current = null;
        log.warn("next-season lines read failed: this league reads the flat stand-in", { err: String(err) });
        return null;
      });
    return nextLinesLoad.current;
  }, []);
  /** What a league's bundle is priced from, read before it is built (a failed market read leaves the values empty,
   *  as a failed FantasyCalc read always has here). */
  const loadPricing = useCallback(async (league: SleeperLeague) => {
    const [marketValues, next] = await Promise.all([loadMarket(qbFormat(league)).catch(() => NO_MARKET), loadNextLines()]);
    return { market: marketValues, next };
  }, [loadMarket, loadNextLines]);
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
  // week any of the target's leagues plays, and for their playoff rounds' weeks — the same shared
  // store as the user's own sims.
  const spyProjectionWeeks = useMemo(
    () => simProjectionWeeks(getCurrentNflWeek(nflState), targetLeagues), [targetLeagues, nflState]);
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

  // Load the pick values once on mount.
  useEffect(() => {
    let cancelled = false;
    fetchFantasyCalcValues(2)
      .then(({ pickValues }) => { if (!cancelled) setPickFcValues(extendPickRounds(pickValues)); })
      .catch((err) => log.error("pick values load failed", { err: String(err) }));
    return () => { cancelled = true; };
  }, []);

  // The market's values for every QB format the target's leagues use, for the overview table (a league's own bundle
  // asks for its format itself).
  useEffect(() => {
    for (const format of new Set(targetLeagues.map(qbFormat))) loadMarket(format).catch(() => {});
  }, [targetLeagues, loadMarket]);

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

  // Compute the league's value maps + direction + sim, given its core data, the market's values for its QB format
  // and the model's next-season lines (loadPricing).
  const buildBundle = useCallback((
    league: SleeperLeague,
    core: SpyLeagueCore,
    pricing: { market: SpyMarket; next: readonly NextSeasonRow[] | null },
  ): SpyLeagueBundle => {
    const scoring = league.scoring_settings;
    const priced = leagueValues({
      dynasty: pricing.market.dynasty, redraft: pricing.market.redraft, players, league, rosterCount: core.rosters.length, next: pricing.next,
    });
    const leagueAdjustedFcValues = priced.dynasty;
    const leagueAdjustedRedraftValues = priced.redraft;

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
      winnersBracket: core.winnersBracket,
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
      // The twenty the league's own values rate highest (chosen on the market's value until 2026-12-07).
      freeAgents: topFreeAgents(core.rosters, players, leagueAdjustedFcValues),
      leagueAdjustedFcValues,
      leagueAdjustedRedraftValues,
      selectedLeagueDirection,
      selectedLeagueDirectionAdjusted,
      selectedLeagueSimulation,
    };
  }, [players, pickFcValues, nflState, rookies, projectionData, projectionWeek, playerStats, rawWeeklyProjections, simSalt, simModel]);

  const selectSpyLeague = useCallback(async (league: SleeperLeague) => {
    if (!targetUser) return;
    setSelectedSpyLeague(league);
    setLoadingLeague(true);
    setSpyLeagueBundle(null);
    try {
      const [core, pricing] = await Promise.all([
        loadSpyLeagueCore(league, targetUser.user_id, getCurrentNflWeek(nflState)),
        loadPricing(league),
      ]);
      const bundle = buildBundle(league, core, pricing);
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
  }, [targetUser, nflState, buildBundle, loadPricing, keepLeagueOdds]);

  const clearSelectedLeague = useCallback(() => {
    setSelectedSpyLeague(null);
    setSpyLeagueBundle(null);
  }, []);

  // Run All Sims — sequential, read-only, persist-nothing. Computes the
  // target's playoff% for every league. Heavy (a full Monte-Carlo sim per
  // league); only fires on explicit button press.
  const runAllSpySims = useCallback(async () => {
    if (!targetUser || !targetLeagues.length || simRunning) return;
    setSimRunning(true);
    setSimProgress({ done: 0, total: targetLeagues.length });
    try {
      for (const league of targetLeagues) {
        if (cancelRef.current) break;
        try {
          const [core, pricing] = await Promise.all([
            loadSpyLeagueCore(league, targetUser.user_id, getCurrentNflWeek(nflState)),
            loadPricing(league),
          ]);
          if (core.myRoster) {
            const bundle = buildBundle(league, core, pricing);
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
  }, [targetUser, targetLeagues, nflState, simRunning, buildBundle, loadPricing, keepLeagueOdds]);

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
    pickFcValues, market,
    // overview
    leagueOverviewData, loadingLeagueOverview, leagueOverviewLoaded, loadLeagueOverview,
    spyPlayoffByLeague, spyOddsByLeague, simProgress, simRunning, runAllSpySims,
    // drill-down
    selectedSpyLeague, selectSpyLeague, clearSelectedLeague, loadingLeague, spyLeagueBundle,
  };
}

