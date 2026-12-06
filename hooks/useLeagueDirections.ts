"use client";
// ============================================================
// useLeagueDirections — the rebuilt Direction for the screens that show the
// user's team in every league at once: the Dashboard's tiles and League
// Overview (stage 20 of the 2026-11-30 Trade Finder rework plan). The selected
// league's own read is built in useAppState from the same pieces.
// ============================================================
//   useDirectionOutlook   the model's rest-of-season and next-season saves,
//                         always read (the user, 11/30: the model right away,
//                         no Consensus | Model toggle). `ready` is false while
//                         they load, so a screen never shows the market
//                         stand-in for a second and then the model's read.
//   useSharedOdds         every league's newest saved week of odds for all
//                         its teams (league_simulation_history: the weekly
//                         sims on the server and any Simulator Save)
//   useMyLeagueDirections each league's read from the newer of the user's
//                         own saved run (league_simulations) and the shared
//                         week (neither = lineup strength alone), the user's
//                         own lane call laid over their team. Market values are the selected league's
//                         scoring-adjusted ones for every league, as these
//                         two screens always read them.
// ============================================================
import { useEffect, useMemo, useState } from "react";
import { useModelOutlook } from "./useOutlook";
import { supabase } from "../lib/supabaseclient";
import { selectAll } from "../lib/supabasePages";
import { logger } from "../lib/logger";
import { hubSeason } from "../lib/projections/hubRows";
import { usePlayers } from "../lib/PlayersContext";
import { useValues } from "../lib/ValuesContext";
import { activeDirectionLane } from "../lib/helpers/dispositions";
import { appLeagueDirections, newestSim, oddsFromSaved, type DirectionOutlook, type SimOdds } from "../lib/helpers/direction/appDirections";
import { applyLaneOverride, applyLeaving, type TeamDirection } from "../lib/helpers/direction/teamDirection";
import type { CachedSimRow, CommittedSimsByLeague, DirectionLaneChoices, LeagueOverviewEntry, SleeperPlayer } from "../lib/types";

const log = logger("hooks/useLeagueDirections");

// ── The shared weekly odds (league_simulation_history) ───────
// Every league's newest saved week for all its teams: written by the server's sims and by any Simulator Save. One
// read for all the user's leagues, kept SHARED_ODDS_CACHE_MS, shared by the Dashboard, League Overview and the
// selected league's read.

interface HistoryRow { league_id: string; roster_id: number; week: number; playoff_odds: number; title_odds: number; avg_finish: number; computed_at: string }

export const SHARED_ODDS_CACHE_MS = 10 * 60 * 1000;
const sharedCache = new Map<string, { at: number; promise: Promise<Record<string, SimOdds>> }>();
/** Forget the cached reads (tests). */
export const clearSharedOddsCache = () => sharedCache.clear();

/** Each league's newest week among the rows, as odds for every roster in it. */
export function sharedOddsFromRows(rows: readonly HistoryRow[]): Record<string, SimOdds> {
  const newest = new Map<string, number>();
  for (const r of rows) newest.set(r.league_id, Math.max(newest.get(r.league_id) ?? -1, Number(r.week)));
  const out: Record<string, SimOdds> = {};
  for (const r of rows) {
    if (Number(r.week) !== newest.get(r.league_id)) continue;
    const sim = (out[r.league_id] ??= { at: 0, odds: new Map(), avgFinish: new Map() });
    const id = Number(r.roster_id);
    sim.odds.set(id, { playoff: Number(r.playoff_odds) || 0, title: Number(r.title_odds) || 0 });
    if (Number(r.avg_finish) > 0) sim.avgFinish!.set(id, Number(r.avg_finish));
    sim.at = Math.max(sim.at ?? 0, Date.parse(r.computed_at) || 0);
  }
  return out;
}

export function loadSharedOdds(leagueIds: readonly string[], season: number, week: number): Promise<Record<string, SimOdds>> {
  const ids = [...new Set(leagueIds)].sort();
  if (ids.length === 0) return Promise.resolve({});
  const key = `${season}|${week}|${ids.join(",")}`;
  const hit = sharedCache.get(key);
  if (hit && Date.now() - hit.at < SHARED_ODDS_CACHE_MS) return hit.promise;
  // This week's rows and the week before's (a league the cron hasn't reached yet this week keeps last week's).
  const promise = selectAll<HistoryRow>((from, to) => supabase.from("league_simulation_history")
    .select("league_id,roster_id,week,playoff_odds,title_odds,avg_finish,computed_at")
    .in("league_id", ids).eq("season", String(season)).gte("week", Math.max(0, week - 1))
    .order("league_id").order("week").order("roster_id").range(from, to)).then(sharedOddsFromRows);
  sharedCache.set(key, { at: Date.now(), promise });
  promise.catch(() => { if (sharedCache.get(key)?.promise === promise) sharedCache.delete(key); });
  return promise;
}

/** The shared odds for these leagues (null while the read is out; {} when it failed: saved and live runs still count). */
export function useSharedOdds(leagueIds: readonly string[], season: number, week: number): Record<string, SimOdds> | null {
  const key = useMemo(() => `${season}|${week}|${[...new Set(leagueIds)].sort().join(",")}`, [leagueIds, season, week]);
  const [loaded, setLoaded] = useState<{ key: string; value: Record<string, SimOdds> } | null>(null);
  useEffect(() => {
    let cancelled = false;
    const [s, w, list] = key.split("|");
    loadSharedOdds(list ? list.split(",") : [], Number(s), Number(w))
      .then((value) => { if (!cancelled) setLoaded({ key, value }); })
      .catch((err) => {
        if (cancelled) return;
        log.warn("shared odds read failed", { err: String(err) });
        setLoaded({ key, value: {} });
      });
    return () => { cancelled = true; };
  }, [key]);
  return loaded?.key === key ? loaded.value : null;
}

export interface DirectionOutlookState {
  outlook: DirectionOutlook | null;
  /** The saves have been read (or the read failed: the market stand-in is used). */
  ready: boolean;
}

/** `enabled` false = not signed in yet: the saves are readable by signed-in users only, so nothing is read (and the
 *  screens wait) until it turns true. */
export function useDirectionOutlook(week: number, enabled = true): DirectionOutlookState {
  const season = useMemo(() => hubSeason(), []);
  const read = useModelOutlook(season, week > 0, enabled);
  return useMemo((): DirectionOutlookState => {
    if (read.status === "loading" || read.status === "off") return { outlook: null, ready: false };
    if (read.status === "error" || read.next.length === 0) return { outlook: null, ready: true };
    return { outlook: { ros: read.ros, next: read.next, nextFiledSeason: read.nextRun?.season ?? null }, ready: true };
  }, [read]);
}

export interface MyLeagueDirections {
  /** League id → the user's team there. */
  byLeague: Record<string, TeamDirection>;
  ready: boolean;
}

/** The user's team in every league (pure: the hook below and useAppState's To-Do rules read it). Each league's read
 *  from the newer of the user's own saved run and the shared week (neither = lineup strength alone), the user's own
 *  lane call laid over their team. */
export function myDirectionsByLeague(input: {
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  myRosterIdByLeague: Record<string, number>;
  committedSimsByLeague: CommittedSimsByLeague;
  leagueSimCache: Record<string, Record<number, CachedSimRow>>;
  shared: Record<string, SimOdds>;
  outlook: DirectionOutlook | null;
  week: number;
  season: number;
  players: Record<string, SleeperPlayer>;
  pickFcValues: Record<string, number>;
  leagueAdjustedFcValues: Record<string, number>;
  leagueAdjustedRedraftValues: Record<string, number>;
  directionLanes: DirectionLaneChoices;
  /** The leagues the user marked Leaving: only the season in play counts there (applyLeaving). */
  leavingLeagues?: ReadonlySet<string>;
}): Record<string, TeamDirection> {
  const { leagueOverviewData, myRosterIdByLeague, committedSimsByLeague, leagueSimCache, shared, outlook, week, season, players,
    pickFcValues, leagueAdjustedFcValues, leagueAdjustedRedraftValues, directionLanes, leavingLeagues } = input;
  const out: Record<string, TeamDirection> = {};
  for (const [leagueId, entry] of Object.entries(leagueOverviewData)) {
    const rosterId = myRosterIdByLeague[leagueId];
    if (rosterId == null || !entry.rosters.length) continue;
    const directions = appLeagueDirections({
      league: entry.league, rosters: entry.rosters, picks: entry.picks, players, outlook, week, season,
      sim: newestSim(entry.rosters.map((r) => Number(r.roster_id)), oddsFromSaved(leagueSimCache[leagueId], committedSimsByLeague[leagueId]), shared[leagueId]),
      dynastyValue: (id) => leagueAdjustedFcValues[id] ?? players[id]?.value ?? 0,
      redraftValues: leagueAdjustedRedraftValues, pickValues: pickFcValues,
    });
    const mine = directions?.teams.get(Number(rosterId));
    if (!mine) continue;
    const choice = activeDirectionLane(directionLanes[leagueId]);
    const laned = choice ? applyLaneOverride(mine, choice.lane, choice.until) : mine;
    out[leagueId] = leavingLeagues?.has(leagueId) ? applyLeaving(laned) : laned;
  }
  return out;
}

export function useMyLeagueDirections(input: {
  leagueOverviewData: Record<string, LeagueOverviewEntry>;
  /** League id → the user's roster id. */
  myRosterIdByLeague: Record<string, number>;
  committedSimsByLeague: CommittedSimsByLeague;
  leagueSimCache: Record<string, Record<number, CachedSimRow>>;
}): MyLeagueDirections {
  const { leagueOverviewData, myRosterIdByLeague, committedSimsByLeague, leagueSimCache } = input;
  const players = usePlayers();
  const { pickFcValues, leagueAdjustedFcValues, leagueAdjustedRedraftValues, directionLanes, leavingLeagues, directionClock } = useValues();
  const { week, season } = directionClock;
  const { outlook, ready: outlookReady } = useDirectionOutlook(week);
  const leagueIds = useMemo(() => Object.keys(leagueOverviewData), [leagueOverviewData]);
  const shared = useSharedOdds(leagueIds, season, week);
  const ready = outlookReady && shared != null;

  const byLeague = useMemo(
    () => (ready && shared ? myDirectionsByLeague({
      leagueOverviewData, myRosterIdByLeague, committedSimsByLeague, leagueSimCache, shared, outlook, week, season, players,
      pickFcValues, leagueAdjustedFcValues, leagueAdjustedRedraftValues, directionLanes, leavingLeagues,
    }) : {}),
    [ready, shared, outlook, leagueOverviewData, myRosterIdByLeague, committedSimsByLeague, leagueSimCache, week, season, players, pickFcValues, leagueAdjustedFcValues, leagueAdjustedRedraftValues, directionLanes, leavingLeagues]
  );

  return { byLeague, ready };
}
