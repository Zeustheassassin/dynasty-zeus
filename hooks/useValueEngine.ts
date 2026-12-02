"use client";
// ============================================================
// useValueEngine — the selected league's value engine (stage 21 of the
// 2026-11-30 Trade Finder rework plan): every player and pick as an asset,
// every team's lineup with availability, and any two-team trade read from
// both sides (lib/helpers/valueEngine/). Built from the same pieces as the
// league's Direction (useAppState `selectedLeagueDirections`), which it reads.
// Null while the league, its Direction or the model's saves are still coming.
// ============================================================
import { useMemo } from "react";
import { useLeague } from "../lib/LeagueContext";
import { usePlayers } from "../lib/PlayersContext";
import { useValues } from "../lib/ValuesContext";
import { appValueEngine } from "../lib/helpers/valueEngine/appEngine";
import type { ValueEngine } from "../lib/helpers/valueEngine/engine";
import type { AugmentedPick, FcTrendEntry } from "../lib/types";
import { useDraftCapital } from "./useDraftCapital";
import { useDirectionOutlook } from "./useLeagueDirections";

export function useValueEngine(allPicks: readonly AugmentedPick[], trend?: readonly FcTrendEntry[] | null): ValueEngine | null {
  const players = usePlayers();
  const { selectedLeague, rosters } = useLeague();
  const { leagueAdjustedFcValues, leagueAdjustedRedraftValues, pickFcValues, selectedLeagueDirections, directionClock } = useValues();
  const { outlook, ready } = useDirectionOutlook(directionClock.week);
  // Where the last classes were drafted: what makes a young player a cornerstone to the trade generator.
  const { picks: draftPicks, ready: capitalReady } = useDraftCapital(directionClock.season);
  const trend30 = useMemo(() => {
    if (!trend || trend.length === 0) return null;
    const out: Record<string, number> = {};
    for (const t of trend) out[t.sleeperId] = t.trend30Day;
    return out;
  }, [trend]);
  return useMemo(() => {
    if (!selectedLeague || !selectedLeagueDirections || !ready || !capitalReady || rosters.length < 2) return null;
    // Direction is for the league on screen: a league switch shows the old rosters for a moment.
    const ids = new Set(rosters.map((r) => Number(r.roster_id)));
    if (selectedLeagueDirections.teams.size !== ids.size || [...selectedLeagueDirections.teams.keys()].some((id) => !ids.has(id))) return null;
    return appValueEngine({
      league: selectedLeague, rosters, picks: allPicks, players, outlook,
      week: directionClock.week, season: directionClock.season, directions: selectedLeagueDirections,
      dynastyValue: (id: string) => leagueAdjustedFcValues[id] ?? players[id]?.value ?? 0,
      redraftValues: leagueAdjustedRedraftValues, pickValues: pickFcValues, trend30,
      playoffWeekStart: selectedLeague.settings?.playoff_week_start,
      draftPicks,
    });
  }, [selectedLeague, rosters, allPicks, players, outlook, ready, capitalReady, draftPicks, directionClock, selectedLeagueDirections, leagueAdjustedFcValues, leagueAdjustedRedraftValues, pickFcValues, trend30]);
}
