"use client";
import { useEffect, useMemo } from "react";
import { getLeagueNumQbs } from "../../lib/helpers";
import { effectiveLeagueOpen } from "../../lib/leaguePage";
import type { useCalcValues } from "../../hooks/useCalcValues";
import type { useLeagueOverview } from "../../hooks/useLeagueOverview";
import type { EVERY_EXTRA_SOURCE, useProjections } from "../../hooks/useProjections";
import type { useSleeperUser } from "../../hooks/useSleeperUser";
import type { useTradeAttempts } from "../../hooks/useTradeAttempts";
import type { SleeperLeague } from "../../lib/types";
import type { useActivityState } from "./useActivityState";
import type { useAuthState } from "./useAuthState";
import type { useGamedayDashboard } from "./useGamedayDashboard";
import type { useHubRouting } from "./useHubRouting";
import type { useNflSchedule } from "./useNflSchedule";
import type { useNflState } from "./useNflState";
import { useVisibilityPolling } from "./useVisibilityPolling";

/**
 * What each screen needs loaded when it opens, and the polls that keep it fresh while it stays open: FantasyCalc and
 * redraft values, every league's rosters, this week's scoreboard and projections, the league's offer log and
 * activity, the Gameday board. The effects are in the order they have always run. Moved whole out of useAppState
 * (follow-up F8, 2026-12-04).
 */
export function useScreenLoads({
  mainTab, tradeHubSection, dataHubTab, leagueHubTab, leagueOpen, playerCardId,
  supabaseUser, user, leagues, selectedLeague, nflState, currentNflWeek,
  loadCalcValues, loadRedraftValues, redraftValues, loadTradeAttempts, tradeAttemptsLeagueId,
  leagueOverviewLoaded, loadLeagueOverview, loadNflState, loadSchedule,
  projectionWeek, setProjectionWeek, projectionLoaded, setProjectionLoaded, projectionSources, loadProjections,
  setActivityTransactions, loadActivity, gamedayDashboardWeek, loadGamedayDashboard,
}: Pick<ReturnType<typeof useHubRouting>, "mainTab" | "tradeHubSection" | "dataHubTab" | "leagueHubTab" | "leagueOpen">
  & Pick<ReturnType<typeof useCalcValues>, "loadCalcValues" | "loadRedraftValues" | "redraftValues">
  & Pick<ReturnType<typeof useTradeAttempts>, "loadTradeAttempts" | "tradeAttemptsLeagueId">
  & Pick<ReturnType<typeof useLeagueOverview>, "leagueOverviewLoaded" | "loadLeagueOverview">
  & Pick<ReturnType<typeof useNflState>, "nflState" | "loadNflState">
  & Pick<ReturnType<typeof useNflSchedule>, "loadSchedule">
  & Pick<ReturnType<typeof useProjections>, "projectionWeek" | "setProjectionWeek" | "projectionLoaded" | "setProjectionLoaded" | "loadProjections">
  & Pick<ReturnType<typeof useActivityState>, "setActivityTransactions" | "loadActivity">
  & Pick<ReturnType<typeof useGamedayDashboard>, "gamedayDashboardWeek" | "loadGamedayDashboard">
  & {
    /** The player whose card is open, or null. */
    playerCardId: string | null;
    supabaseUser: ReturnType<typeof useAuthState>["supabaseUser"];
    user: ReturnType<typeof useSleeperUser>["user"];
    leagues: SleeperLeague[];
    selectedLeague: SleeperLeague | null;
    currentNflWeek: number;
    projectionSources: typeof EVERY_EXTRA_SOURCE;
  }) {
  // Keep redraft values matched to the selected league's QB format (superflex=2 vs
  // single-QB=1) so the redraft-rank half of the direction bucket is format-correct.
  // Superflex leagues resolve to numQbs=2 (unchanged); the load is guarded so this is
  // a no-op when the format hasn't changed.
  useEffect(() => {
    if (selectedLeague) loadRedraftValues(getLeagueNumQbs(selectedLeague));
  }, [selectedLeague, loadRedraftValues]);

  // Load league-specific FC values and redraft values as soon as Trade Hub is opened.
  // redraftValues powers the redraft-rank half of the direction bucket — if it's empty
  // when the direction memo fires it produces a garbage bucket (usually "Purgatory").
  // With "All leagues" chosen in the sidebar (no league selected) the Trade screen still opens on every league's board
  // (site revamp R9), so the values load at the Superflex default (getLeagueNumQbs' own default).
  useEffect(() => {
    if (mainTab === "TRADE_HUB") {
      loadCalcValues(getLeagueNumQbs(selectedLeague));
      loadRedraftValues(getLeagueNumQbs(selectedLeague));
    }
  }, [mainTab, selectedLeague?.league_id, selectedLeague, loadCalcValues, loadRedraftValues]);

  // Also reload if the user switches sub-tabs within Trade Hub (redundant but keeps the guard intact)
  useEffect(() => {
    if (tradeHubSection === "FIND" && selectedLeague?.league_id) {
      loadCalcValues(getLeagueNumQbs(selectedLeague));
    }
    // Auto-load the league's offer log on the Trade screen's two tabs that read it (the Finder's memory of what is
    // out, and History).
    if ((tradeHubSection === "HISTORY" || tradeHubSection === "FIND") && selectedLeague?.league_id && supabaseUser && tradeAttemptsLeagueId !== selectedLeague.league_id) {
      loadTradeAttempts(selectedLeague.league_id);
    }
  }, [tradeHubSection, selectedLeague?.league_id, selectedLeague, supabaseUser, tradeAttemptsLeagueId, loadCalcValues, loadTradeAttempts]);

  // Draft Hub needs FantasyCalc values too — Draft History's FC Value column reads
  // them for every board. This trigger was simply missing, so opening the Draft Hub
  // without having visited Trade Hub / League Hub first left
  // calcFcValues empty and every value cell rendering an em dash.
  //
  // Deliberately NOT gated on selectedLeague?.league_id, unlike the league-scoped
  // loads above: these boards are league-independent (the consensus network is
  // superflex dynasty by construction), and getLeagueNumQbs already defaults to
  // superflex when there is no league to read a format off. Passing the selected
  // league when there is one keeps this in step with the other hubs rather than
  // forcing a format change that would refetch on every hub switch.
  useEffect(() => {
    if (mainTab === "DRAFT") {
      loadCalcValues(getLeagueNumQbs(selectedLeague));
    }
  }, [mainTab, selectedLeague, loadCalcValues]);

  // Players (every tab but Projections) and the player card show FantasyCalc values: dynasty and redraft. Without a
  // trigger they read empty unless another screen had loaded them (My Players' Value column showed only dashes in
  // R10's browser check). League-independent like the Draft Hub's (getLeagueNumQbs defaults to superflex).
  const valuesWanted = (mainTab === "DATA_HUB" && dataHubTab !== "PROJECTIONS") || playerCardId != null;
  useEffect(() => {
    if (!valuesWanted) return;
    loadCalcValues(getLeagueNumQbs(selectedLeague));
    loadRedraftValues(selectedLeague ? getLeagueNumQbs(selectedLeague) : undefined);
  }, [valuesWanted, selectedLeague, loadCalcValues, loadRedraftValues]);

  // The one-league page (site revamp R5) loads what its open parts show: the parts are lib/leaguePage.ts's tokens.
  const onLeaguePage = mainTab === "LEAGUES" && leagueHubTab === "LEAGUE";
  const leagueOpenNow = useMemo(() => effectiveLeagueOpen(leagueOpen, nflState), [leagueOpen, nflState]);
  const leagueShows = (part: string) => onLeaguePage && leagueOpenNow.has(part);
  const showsStarters = leagueShows("starters");
  const showsSim = leagueShows("sim");
  const showsActivity = leagueShows("activity");

  useEffect(() => {
    // The League page reads every league's rosters too: the owner grades and an owner's other leagues come from them.
    if ((onLeaguePage || (mainTab === "LEAGUES" && leagueHubTab === "OVERVIEW")) && !leagueOverviewLoaded && leagues.length > 0) {
      loadLeagueOverview();
      loadNflState();
      loadRedraftValues();
    }
    // The To-Do hub is built from the same overview rosters (plus the lineup status below). So is the Management
    // screen's read of who owes: every league's rosters and traded picks (site revamp R11).
    if ((mainTab === "TODO" || mainTab === "MANAGEMENT_HUB") && !leagueOverviewLoaded && leagues.length > 0) {
      loadLeagueOverview();
      loadNflState();
    }
    // Also load overview when Alerts or Home opens: Alerts needs it for cross-league data, and Home's Needs doing is
    // the To-Do list and its league tiles read every team's direction (full per-league rosters).
    if ((mainTab === "ALERTS" || mainTab === "DASHBOARD") && !leagueOverviewLoaded && leagues.length > 0) {
      loadLeagueOverview();
      loadRedraftValues();
    }
    // leagueOverviewLoaded guards against duplicate calls; leagues.length triggers when leagues first load
  }, [mainTab, leagueHubTab, onLeaguePage, leagueOverviewLoaded, leagues.length, loadLeagueOverview, loadNflState, loadRedraftValues]);

  // Every league's own values (useAppState's valuesByLeague: each league's Direction on Home, To-Do and the All
  // leagues table) are priced from the market's dynasty and redraft values. None of those screens loaded the dynasty
  // map, so Direction there read the value on the player map, no league's scoring in it, unless another screen had
  // loaded it first (league values alignment V2, 2026-12-07). Loaded once the overview is in, wherever that is, so
  // the To-Do list reads the same on every screen; at the selected league's QB format (superflex with none
  // selected), as the other loads here.
  useEffect(() => {
    if (!leagueOverviewLoaded) return;
    loadCalcValues(getLeagueNumQbs(selectedLeague));
    loadRedraftValues(selectedLeague ? getLeagueNumQbs(selectedLeague) : undefined);
  }, [leagueOverviewLoaded, selectedLeague, loadCalcValues, loadRedraftValues]);

  // The Trade Hub's value engine reads the market's redraft prices (the selected league's, and every league's on the
  // Finder's All leagues view): load them when the hub opens, as the Dashboard does.
  useEffect(() => {
    if (mainTab === "TRADE_HUB" && Object.keys(redraftValues).length === 0) loadRedraftValues();
  }, [mainTab, redraftValues, loadRedraftValues]);

  // Keep leagueOverviewData (and the Overview status dots, Roster Overview's IR columns, and
  // allLeagueData's injury report / Dashboard grid derived from it) from sitting stale for the
  // whole session once it's first loaded. loadLeagueOverview re-fetches every league through
  // sleeperApi, which already caches rosters for 3m client-side (TTL.leagueRosters) — polling every
  // 2m just means the next poll after that 3m mark picks up a real refetch, bounding staleness to a
  // few minutes without hammering Sleeper on every tick. Manual "Refresh Rosters" on the Overview
  // tab and Roster Overview's Refresh still exist for an immediate force-refresh.
  // useVisibilityPolling pauses while the tab is hidden and never overlaps a still-running load.
  const showsLeagueOverviewData =
    (mainTab === "LEAGUES" && (leagueHubTab === "LEAGUE" || leagueHubTab === "OVERVIEW" || leagueHubTab === "ROSTER_OVERVIEW" || leagueHubTab === "ROSTER_CRUNCH")) ||
    mainTab === "TODO" ||
    mainTab === "ALERTS" ||
    mainTab === "DASHBOARD";
  useVisibilityPolling(
    () => loadLeagueOverview(),
    showsLeagueOverviewData && leagueOverviewLoaded ? 2 * 60 * 1000 : null
  );

  // The same views flag IR-eligible players (Roster Overview, the To-Do hub, the Alerts injury
  // report) and leave out anyone whose game this week has kicked off — Sleeper locks him until the
  // week turns over. That needs this week's scoreboard: loaded on entry (Overview and To-Do already
  // load it with their projections), then re-read silently every 2 minutes so a kickoff while the
  // page sits open drops him without a reload. The scoreboard is 30s server-cached ESPN, not Sleeper.
  useEffect(() => {
    if ((mainTab === "LEAGUES" && leagueHubTab === "ROSTER_OVERVIEW") || mainTab === "ALERTS") {
      loadSchedule(currentNflWeek);
    }
  }, [mainTab, leagueHubTab, currentNflWeek, loadSchedule]);
  useVisibilityPolling(
    () => loadSchedule(currentNflWeek, { bypass: true }),
    showsLeagueOverviewData && currentNflWeek > 0 ? 2 * 60 * 1000 : null
  );

  useEffect(() => {
    if (showsStarters) {
      loadNflState();
      if (selectedLeague?.league_id) loadCalcValues(getLeagueNumQbs(selectedLeague));
      // StartersTab scores in-season players from projectionData, which useProjections
      // clears (and marks !projectionLoaded) whenever the selected league's scoring
      // settings change — switching leagues while already on this tab left every score
      // reading 0 until some OTHER tab (Simulator, Gameday, Data Hub Projections)
      // happened to reload it. Mirrors the Simulator/Overview effect below.
      const startersProjectionWeek = currentNflWeek;
      if (projectionWeek !== startersProjectionWeek) {
        setProjectionWeek(startersProjectionWeek);
        setProjectionLoaded(false);
        loadProjections(startersProjectionWeek === 0 ? "season" : startersProjectionWeek, projectionSources);
      } else if (!projectionLoaded) {
        loadProjections(startersProjectionWeek === 0 ? "season" : startersProjectionWeek, projectionSources);
      }
      // Real per-team game state (Live/Final vs Upcoming) for the Lineup Coach's
      // lock-out rule — projection sources don't reliably populate per-player
      // kickoff timestamps (see Gameday Hub's own fix for the same gap), so this
      // is the only reliable signal for "has this player's game already started."
      // No-ops offseason (loadSchedule ignores a week of 0).
      loadSchedule(startersProjectionWeek);
    }
    // projectionWeek/projectionLoaded are in deps and set inside this effect; the conditional guards prevent loops
  }, [showsStarters, selectedLeague?.league_id, selectedLeague, currentNflWeek, projectionWeek, projectionLoaded, projectionSources, loadCalcValues, loadNflState, loadProjections, loadSchedule, setProjectionLoaded, setProjectionWeek]);

  // The Rosters and Opp Rosters tabs show league-adjusted values and per-position ranks, both read
  // from calcFcValues — but nothing loaded it here, so opening either tab first showed raw superflex
  // values (no TE premium / pass-TD scaling) and every rank as "—" until another hub happened to
  // load it (found 2026-11-08 comparing against the shared /roster page, which loads it itself).
  // The League page always (its owners, rosters and Direction read league-adjusted values).
  useEffect(() => {
    if (onLeaguePage && selectedLeague?.league_id) {
      loadCalcValues(getLeagueNumQbs(selectedLeague));
    }
  }, [onLeaguePage, selectedLeague?.league_id, selectedLeague, loadCalcValues]);

  // Roster Crunch (every league) prices each league from the market's values (lib/helpers/scoringValue.ts
  // leagueValues); until 2026-12-07 it read the value merged onto the player map, which is always there. League-
  // independent, like the Draft Hub's load above.
  useEffect(() => {
    if (mainTab === "LEAGUES" && leagueHubTab === "ROSTER_CRUNCH") {
      loadCalcValues(getLeagueNumQbs(selectedLeague));
    }
  }, [mainTab, leagueHubTab, selectedLeague, loadCalcValues]);

  useEffect(() => {
    if (showsActivity && selectedLeague?.league_id) {
      setActivityTransactions([]);
      loadActivity(selectedLeague.league_id);
    }
  }, [showsActivity, selectedLeague?.league_id, loadActivity, setActivityTransactions]);

  // The Simulator/Overview projections effect and the Season Simulator's weekly-matchups effect
  // sit below the useSimulatorState call (app/hooks/useSimDataLoads.ts).

  useEffect(() => {
    if (mainTab !== "GAMEDAY_HUB") return;
    loadNflState();
  }, [mainTab, loadNflState]);


  useEffect(() => {
    const currentWeek = currentNflWeek;

    if (mainTab !== "GAMEDAY_HUB" || !currentWeek) return;

    // Week-level data the Gameday board needs. Deliberately NOT gated on a selected
    // league: the board reads every league, and without the scoreboard and projections
    // it rendered every starter as "upcoming" with nothing left to score.
    if (projectionWeek !== currentWeek) {
      setProjectionWeek(currentWeek);
      setProjectionLoaded(false);
      loadProjections(currentWeek, projectionSources);
    } else if (!projectionLoaded) {
      loadProjections(currentWeek, projectionSources);
    }
    loadSchedule(currentWeek);
  }, [mainTab, currentNflWeek, projectionWeek, projectionLoaded, projectionSources, loadProjections, loadSchedule, setProjectionLoaded, setProjectionWeek]);

  useEffect(() => {
    if (mainTab !== "GAMEDAY_HUB") return;
    const currentWeek = currentNflWeek;
    if (!currentWeek || gamedayDashboardWeek === currentWeek) return;
    loadGamedayDashboard(leagues, user, currentWeek);
  }, [mainTab, currentNflWeek, gamedayDashboardWeek, loadGamedayDashboard, leagues, user]);

  return { onLeaguePage, showsSim };
}
