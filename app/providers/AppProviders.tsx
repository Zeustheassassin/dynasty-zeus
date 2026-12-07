"use client";
import React from "react";
import { AuthProvider } from "../../lib/AuthContext";
import { PlayersProvider } from "../../lib/PlayersContext";
import { LeagueProvider } from "../../lib/LeagueContext";
import { ValuesProvider } from "../../lib/ValuesContext";
import { RosterProvider } from "../../lib/RosterContext";
import { DraftNightProvider } from "../../lib/DraftNightContext";
import { AppSettingsContext } from "../../lib/AppSettingsContext";
import type { UseAppSettings } from "../../hooks/useAppSettings";
import type { DraftNightState } from "../../hooks/useDraftNight";
import type { User as SupabaseUser } from "@supabase/auth-js";
import type {
  SleeperPlayer, SleeperLeague, SleeperRoster,
  RosterDirectionProfile, LeagueSimulation, DynamicPickValue, DirectionLaneChoices,
} from "../../lib/types";
import type { LeagueDirections } from "../../lib/helpers/direction/leagueDirection";
import type { DirectionLane } from "../../lib/helpers/direction/teamDirection";
import type { LeagueValues } from "../../lib/helpers/scoringValue";

interface AppProvidersProps {
  supabaseUser: SupabaseUser | null;
  players: Record<string, SleeperPlayer>;
  selectedLeague: SleeperLeague | null;
  rosters: SleeperRoster[];
  users: Record<string, string>;
  leagueAdjustedFcValues: Record<string, number>;
  /** Raw FantasyCalc dynasty values (no league scoring multipliers). Optional for the
   *  same reason as previewTradeSimulation below — read-only spy mode never mounts the
   *  Draft Hub, the only consumer, and has no un-adjusted value map of its own. */
  rawFcValues?: Record<string, number>;
  /** Raw FantasyCalc redraft values (no league scoring): the all-leagues trade board. Optional, as rawFcValues. */
  rawRedraftValues?: Record<string, number>;
  leagueAdjustedRedraftValues: Record<string, number>;
  /** Every league's own values (ValuesContext's valuesByLeague). Optional: read-only spy mode shows one league. */
  valuesByLeague?: Readonly<Record<string, LeagueValues>>;
  pickFcValues: Record<string, number>;
  /** FantasyCalc's pick values and the user's own (Draft Hub → Pick Values). Optional for the
   *  same reason as rawFcValues — read-only spy mode never mounts the Draft Hub. */
  marketPickFcValues?: Record<string, number>;
  pickValueOverrides?: Record<string, number>;
  savePickValueOverrides?: (next: Record<string, number>) => void;
  selectedLeagueDirection: RosterDirectionProfile | null;
  selectedLeagueDirectionAdjusted: RosterDirectionProfile | null;
  selectedLeagueSimulation: LeagueSimulation | null;
  selectedLeagueDynamicPickValues: Record<string, DynamicPickValue>;
  /** The rebuilt Direction for the selected league (every team), the user's own lane calls and their setter.
   *  Optional: read-only spy mode has no lane calls. */
  selectedLeagueDirections?: LeagueDirections | null;
  directionLanes?: DirectionLaneChoices;
  setDirectionLane?: (leagueId: string, lane: DirectionLane | null) => void;
  /** The leagues the user marked Leaving (optional: read-only spy mode has none). */
  leavingLeagues?: ReadonlySet<string>;
  /** The NFL week (0 outside the regular season) and season Direction is read for. */
  directionClock: { week: number; season: number };
  myRoster: SleeperRoster | null;
  /** Every rookie draft the user is in, read for draft night (hooks/useDraftNight.ts). Optional: read-only spy mode
   *  has none. */
  draftNight?: DraftNightState;
  /** On-demand "what if" trade preview — re-runs the simulator with a hypothetical roster
   * swap applied. Optional so read-only views (e.g. UserScoutHub's spy mode, which never
   * mounts Trade Hub) don't need to supply it. */
  /** The Settings page's choices (site revamp R17). Optional: read-only spy mode reads the defaults. */
  appSettings?: UseAppSettings;
  previewTradeSimulation?: (
    myRosterId: number,
    opponentRosterId: number,
    giveIds: string[],
    receiveIds: string[],
  ) => LeagueSimulation | null;
  children: React.ReactNode;
}

// Stable defaults so read-only spy mode doesn't hand ValuesProvider a new object every render.
const NO_OVERRIDES: Record<string, number> = {};
const NO_LANES: DirectionLaneChoices = {};
const NO_LEAVING: ReadonlySet<string> = new Set<string>();
const noop = () => {};
const NO_VALUES: Record<string, number> = {};
const NO_LEAGUE_VALUES: Readonly<Record<string, LeagueValues>> = {};

export function AppProviders({
  supabaseUser,
  players,
  selectedLeague,
  rosters,
  users,
  leagueAdjustedFcValues,
  rawFcValues = {},
  rawRedraftValues = NO_VALUES,
  leagueAdjustedRedraftValues,
  valuesByLeague = NO_LEAGUE_VALUES,
  pickFcValues,
  marketPickFcValues = pickFcValues,
  pickValueOverrides = NO_OVERRIDES,
  savePickValueOverrides = noop,
  selectedLeagueDirection,
  selectedLeagueDirectionAdjusted,
  selectedLeagueSimulation,
  selectedLeagueDynamicPickValues,
  selectedLeagueDirections = null,
  directionLanes = NO_LANES,
  setDirectionLane = noop,
  leavingLeagues = NO_LEAVING,
  directionClock,
  myRoster,
  draftNight,
  previewTradeSimulation = () => null,
  appSettings,
  children,
}: AppProvidersProps) {
  const inner = (
    <AuthProvider supabaseUser={supabaseUser}>
    <PlayersProvider players={players}>
    <LeagueProvider selectedLeague={selectedLeague} rosters={rosters} users={users}>
    <ValuesProvider
      leagueAdjustedFcValues={leagueAdjustedFcValues}
      rawFcValues={rawFcValues}
      rawRedraftValues={rawRedraftValues}
      leagueAdjustedRedraftValues={leagueAdjustedRedraftValues}
      valuesByLeague={valuesByLeague}
      pickFcValues={pickFcValues}
      marketPickFcValues={marketPickFcValues}
      pickValueOverrides={pickValueOverrides}
      savePickValueOverrides={savePickValueOverrides}
      selectedLeagueDirection={selectedLeagueDirection}
      selectedLeagueDirectionAdjusted={selectedLeagueDirectionAdjusted}
      selectedLeagueSimulation={selectedLeagueSimulation}
      selectedLeagueDynamicPickValues={selectedLeagueDynamicPickValues}
      selectedLeagueDirections={selectedLeagueDirections}
      directionLanes={directionLanes}
      setDirectionLane={setDirectionLane}
      leavingLeagues={leavingLeagues}
      directionClock={directionClock}
      previewTradeSimulation={previewTradeSimulation}
    >
    <RosterProvider myRoster={myRoster}>
    <DraftNightProvider value={draftNight}>
      {children}
    </DraftNightProvider>
    </RosterProvider>
    </ValuesProvider>
    </LeagueProvider>
    </PlayersProvider>
    </AuthProvider>
  );
  return appSettings ? <AppSettingsContext.Provider value={appSettings}>{inner}</AppSettingsContext.Provider> : inner;
}
