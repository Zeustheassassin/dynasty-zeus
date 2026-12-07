"use client";
import React, { createContext, useContext, useMemo } from "react";
import type {
  RosterDirectionProfile,
  LeagueSimulation,
  DynamicPickValue,
  DirectionLaneChoices,
} from "./types";
import type { LeagueDirections } from "./helpers/direction/leagueDirection";
import type { DirectionLane } from "./helpers/direction/teamDirection";
import type { LeagueValues } from "./helpers/scoringValue";

interface ValuesContextValue {
  leagueAdjustedFcValues: Record<string, number>;
  /**
   * Raw FantasyCalc dynasty values, straight off /api/fc-values with no league
   * scoring multipliers applied. Use this wherever a value must NOT change when
   * the user switches leagues — e.g. the Draft History boards, which grade past
   * picks across every league at once. Empty in read-only spy mode.
   */
  rawFcValues: Record<string, number>;
  /** Raw FantasyCalc redraft values, no league's scoring applied (the all-leagues board puts each league's on its own
   *  scoring). Empty until the redraft values load, and in read-only spy mode. */
  rawRedraftValues: Record<string, number>;
  leagueAdjustedRedraftValues: Record<string, number>;
  /**
   * Every league's own values, league id → its dynasty and redraft maps (lib/helpers/scoringValue.ts
   * everyLeagueValues over the League Overview's leagues). What shows or reads many leagues side by side reads each
   * league here (the All leagues table, every league's Direction, the owner book's trade results); the two maps
   * above are the league on screen's. Empty until the overview loads, and in read-only spy mode.
   */
  valuesByLeague: Readonly<Record<string, LeagueValues>>;
  /** Pick values every consumer should use: FantasyCalc with the user's own values laid over it. */
  pickFcValues: Record<string, number>;
  /** FantasyCalc's pick values alone — the defaults the Pick Values editor shows. */
  marketPickFcValues: Record<string, number>;
  /** The user's own pick values by key ("2027-1.01", "2028-1"); empty when none are set. */
  pickValueOverrides: Record<string, number>;
  savePickValueOverrides: (next: Record<string, number>) => void;
  selectedLeagueDirection: RosterDirectionProfile | null;
  selectedLeagueDirectionAdjusted: RosterDirectionProfile | null;
  selectedLeagueSimulation: LeagueSimulation | null;
  selectedLeagueDynamicPickValues: Record<string, DynamicPickValue>;
  /** The rebuilt Direction for every team in the selected league, and every future pick's projected slot (Finder
   *  rework stage 20). Null until its inputs are in. */
  selectedLeagueDirections: LeagueDirections | null;
  /** The user's own call on a league's direction (the "I disagree" tap), and its setter (null lane = clear). */
  directionLanes: DirectionLaneChoices;
  setDirectionLane: (leagueId: string, lane: DirectionLane | null) => void;
  /** The leagues the user marked Leaving on the Management screen: there only the season in play counts
   *  (lib/helpers/direction/teamDirection.ts applyLeaving). */
  leavingLeagues: ReadonlySet<string>;
  /** The NFL week (0 outside the regular season) and season Direction is read for, in every league. */
  directionClock: { week: number; season: number };
  /** On-demand "what if" trade preview — re-runs the simulator with a hypothetical roster
   * swap applied. Callers invoke this only when the user asks (e.g. a Preview button), never
   * automatically, since it re-runs the full Monte Carlo simulation on the main thread. */
  previewTradeSimulation: (
    myRosterId: number,
    opponentRosterId: number,
    giveIds: string[],
    receiveIds: string[],
  ) => LeagueSimulation | null;
}

const ValuesContext = createContext<ValuesContextValue>({
  leagueAdjustedFcValues: {},
  rawFcValues: {},
  rawRedraftValues: {},
  leagueAdjustedRedraftValues: {},
  valuesByLeague: {},
  pickFcValues: {},
  marketPickFcValues: {},
  pickValueOverrides: {},
  savePickValueOverrides: () => {},
  selectedLeagueDirection: null,
  selectedLeagueDirectionAdjusted: null,
  selectedLeagueSimulation: null,
  selectedLeagueDynamicPickValues: {},
  selectedLeagueDirections: null,
  directionLanes: {},
  setDirectionLane: () => {},
  leavingLeagues: new Set<string>(),
  directionClock: { week: 0, season: new Date().getUTCFullYear() },
  previewTradeSimulation: () => null,
});

export function ValuesProvider({
  children,
  leagueAdjustedFcValues,
  rawFcValues,
  rawRedraftValues,
  leagueAdjustedRedraftValues,
  valuesByLeague,
  pickFcValues,
  marketPickFcValues,
  pickValueOverrides,
  savePickValueOverrides,
  selectedLeagueDirection,
  selectedLeagueDirectionAdjusted,
  selectedLeagueSimulation,
  selectedLeagueDynamicPickValues,
  selectedLeagueDirections,
  directionLanes,
  setDirectionLane,
  leavingLeagues,
  directionClock,
  previewTradeSimulation,
}: ValuesContextValue & { children: React.ReactNode }) {
  // The rest-spread previously rebuilt the value object on every render; memoise
  // on the individual fields so the ~18 useValues() consumers only re-render when
  // a value they read actually changes.
  const value = useMemo<ValuesContextValue>(
    () => ({
      leagueAdjustedFcValues,
      rawFcValues,
      rawRedraftValues,
      leagueAdjustedRedraftValues,
      valuesByLeague,
      pickFcValues,
      marketPickFcValues,
      pickValueOverrides,
      savePickValueOverrides,
      selectedLeagueDirection,
      selectedLeagueDirectionAdjusted,
      selectedLeagueSimulation,
      selectedLeagueDynamicPickValues,
      selectedLeagueDirections,
      directionLanes,
      setDirectionLane,
      leavingLeagues,
      directionClock,
      previewTradeSimulation,
    }),
    [
      leagueAdjustedFcValues,
      rawFcValues,
      rawRedraftValues,
      leagueAdjustedRedraftValues,
      valuesByLeague,
      pickFcValues,
      marketPickFcValues,
      pickValueOverrides,
      savePickValueOverrides,
      selectedLeagueDirection,
      selectedLeagueDirectionAdjusted,
      selectedLeagueSimulation,
      selectedLeagueDynamicPickValues,
      selectedLeagueDirections,
      directionLanes,
      setDirectionLane,
      leavingLeagues,
      directionClock,
      previewTradeSimulation,
    ],
  );
  return <ValuesContext.Provider value={value}>{children}</ValuesContext.Provider>;
}

export function useValues(): ValuesContextValue {
  return useContext(ValuesContext);
}
