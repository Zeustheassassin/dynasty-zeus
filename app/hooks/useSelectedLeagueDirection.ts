"use client";
import { useMemo } from "react";
import { getAdjustedDirectionBucket, getBucketColor, getRosterDirectionProfile } from "../../lib/helpers";
import { activeDirectionLane } from "../../lib/helpers/dispositions";
import { appLeagueDirections, newestSim, oddsFromSaved, oddsFromSimulation, type SimOdds } from "../../lib/helpers/direction/appDirections";
import type { LeagueDirections } from "../../lib/helpers/direction/leagueDirection";
import { applyLaneOverride, applyLeaving, legacyBucket } from "../../lib/helpers/direction/teamDirection";
import { useSharedOdds, type DirectionOutlookState } from "../../hooks/useLeagueDirections";
import type { useLeagueMateIntel } from "../../hooks/useLeagueMateIntel";
import type { AugmentedPick, RosterDirectionProfile, SleeperLeague, SleeperPlayer, SleeperRoster } from "../../lib/types";
import type { useNflState } from "./useNflState";
import type { usePlayerAnnotations } from "./usePlayerAnnotations";
import type { useSimulatorState } from "./useSimulatorState";

type Sims = ReturnType<typeof useSimulatorState>;

/**
 * The selected league's Direction: the user's own team (the old read and the rebuilt one laid over it), every
 * team's rebuilt read, and the league's odds as Direction reads them. Also the shared pieces the To-Do list reads
 * for every league (the model's outlook, the shared weekly odds). Moved whole out of useAppState (follow-up F8,
 * 2026-12-04).
 */
export function useSelectedLeagueDirection({
  userId, leagues, selectedLeague, readyLeagueId, rosters, allPicks, players,
  nflState, currentNflWeek, modelSeason,
  pickFcValues, leagueAdjustedFcValues, leagueAdjustedRedraftValues, directionRedraftValues, directionWinNowSource,
  selectedLeagueSimulation, leagueSimCache, committedSimsByLeague, leagueMateTradeIntel, directionLanes, leavingLeagues, directionOutlook,
}: {
  /** The Sleeper user id (the memos follow the id, not the user object). */
  userId: string | undefined;
  leagues: SleeperLeague[];
  selectedLeague: SleeperLeague | null;
  /** The league whose rosters and picks have all landed (loadRoster sets the league first, the rest after). */
  readyLeagueId: Sims["readyLeagueId"];
  rosters: SleeperRoster[];
  allPicks: AugmentedPick[];
  players: Record<string, SleeperPlayer>;
  nflState: ReturnType<typeof useNflState>["nflState"];
  currentNflWeek: number;
  modelSeason: number;
  pickFcValues: Record<string, number>;
  leagueAdjustedFcValues: Record<string, number>;
  leagueAdjustedRedraftValues: Record<string, number>;
  /** The redraft rank's values: the model's win-now values while it is the chosen source, else the market's. */
  directionRedraftValues: Record<string, number>;
  directionWinNowSource: "model-ros" | "model-next" | "market";
  selectedLeagueSimulation: Sims["selectedLeagueSimulation"];
  leagueSimCache: Sims["leagueSimCache"];
  committedSimsByLeague: Sims["committedSimsByLeague"];
  leagueMateTradeIntel: ReturnType<typeof useLeagueMateIntel>["leagueMateTradeIntel"];
  directionLanes: ReturnType<typeof usePlayerAnnotations>["directionLanes"];
  /** The leagues the user marked Leaving on the Management screen: only the season in play counts there. */
  leavingLeagues: ReadonlySet<string>;
  /** The model's two saves (useDirectionOutlook), read once in useAppState: the league's values are priced from the
   *  same lines (lib/helpers/scoringValue.ts) before Direction reads them. */
  directionOutlook: DirectionOutlookState;
}) {
  const selectedLeagueDirection = useMemo((): RosterDirectionProfile | null => {
    if (!selectedLeague || !rosters.length || !userId) return null;
    // Guard: loadRoster sets selectedLeague synchronously but rosters/allPicks update async.
    // Prevent direction recompute with mismatched state until all data has landed.
    if (readyLeagueId !== selectedLeague.league_id) return null;
    const myRosterId = rosters.find((r) => r.owner_id === userId)?.roster_id;
    if (!myRosterId) return null;

    // Guard: allPicks updates after rosters on league switch — if any picks exist but none
    // belong to the current league's rosters, data is mid-update; return null and wait.
    const leagueRosterIds = new Set(rosters.map((r) => Number(r.roster_id)));
    if (allPicks.length > 0 && !allPicks.some((p) => leagueRosterIds.has(Number(p.roster_id)))) return null;

    // Guard: both value maps must be loaded before profile is meaningful.
    // An empty map produces nonsense direction output — leagueAdjustedRedraftValues drives the
    // redraft-rank half of the bucket; leagueAdjustedFcValues drives the dynasty-rank half.
    if (!Object.keys(leagueAdjustedFcValues).length) return null;
    if (!Object.keys(leagueAdjustedRedraftValues).length) return null;

    const profile = getRosterDirectionProfile({
      rosterId: myRosterId,
      rosters,
      ownedPicks: allPicks,
      players,
      pickValues: pickFcValues,
      redraftValues: directionRedraftValues,
      dynastyValueForPlayer: (id: string) => leagueAdjustedFcValues[id] ?? players[id]?.value ?? 0,
    });
    // Where the redraft rank came from (stage 15), for the Direction panel.
    return profile ? { ...profile, winNowSource: directionWinNowSource } : null;
  }, [selectedLeague, readyLeagueId, rosters, allPicks, players, pickFcValues, leagueAdjustedRedraftValues, directionRedraftValues, directionWinNowSource, leagueAdjustedFcValues, userId]);

  // ── The rebuilt Direction (Finder rework stage 20) ───────────────────────
  // Every team in the selected league: the Simulator's odds (the newer of the user's saved run and the shared weekly
  // history when one covers every team, so the label doesn't move with a live re-roll; else the live run), the
  // model's lineup strength for three seasons, picks at their projected slots. The model's saves are always read (no Consensus | Model choice here). The user's own
  // lane call for the league is laid over their team.
  const directionSeason = Number(nflState?.season) || modelSeason;
  const directionClock = useMemo(() => ({ week: currentNflWeek, season: directionSeason }), [currentNflWeek, directionSeason]);
  const directionLeagueIds = useMemo(() => leagues.map((l) => l.league_id), [leagues]);
  const sharedOdds = useSharedOdds(directionLeagueIds, directionSeason, currentNflWeek);
  const selectedLeagueDirections = useMemo((): LeagueDirections | null => {
    const leagueId = selectedLeague?.league_id;
    if (!leagueId || !rosters.length || !directionOutlook.ready || !sharedOdds) return null;
    if (readyLeagueId !== leagueId) return null;
    const leagueRosterIds = new Set(rosters.map((r) => Number(r.roster_id)));
    if (allPicks.length > 0 && !allPicks.some((p) => leagueRosterIds.has(Number(p.roster_id)))) return null;
    if (!Object.keys(leagueAdjustedFcValues).length) return null;
    const covers = (ids: Iterable<number>) => { const have = new Set(ids); return rosters.every((r) => have.has(Number(r.roster_id))); };
    const live = selectedLeagueSimulation && covers(selectedLeagueSimulation.rowByRosterId.keys()) ? oddsFromSimulation(selectedLeagueSimulation) : null;
    const saved = newestSim(rosters.map((r) => Number(r.roster_id)), oddsFromSaved(leagueSimCache[leagueId], committedSimsByLeague[leagueId]), sharedOdds[leagueId]);
    const sim = saved ? { ...saved, simSlots: live?.simSlots } : live;
    const recentTrades = new Map(Object.entries(leagueMateTradeIntel).map(([rid, t]) => [Number(rid), { picksIn: t.picksIn || 0, picksOut: t.picksOut || 0 }]));
    const built = appLeagueDirections({
      league: selectedLeague, rosters, picks: allPicks, players, outlook: directionOutlook.outlook,
      week: currentNflWeek, season: directionSeason, sim,
      dynastyValue: (id: string) => leagueAdjustedFcValues[id] ?? players[id]?.value ?? 0,
      redraftValues: leagueAdjustedRedraftValues, pickValues: pickFcValues, recentTrades,
    });
    if (!built) return null;
    const myRosterId = rosters.find((r) => r.owner_id === userId)?.roster_id;
    const choice = activeDirectionLane(directionLanes[leagueId]);
    const mine = myRosterId != null ? built.teams.get(Number(myRosterId)) : undefined;
    if (mine) {
      const laned = choice ? applyLaneOverride(mine, choice.lane, choice.until) : mine;
      built.teams.set(Number(myRosterId), leavingLeagues.has(String(leagueId)) ? applyLeaving(laned) : laned);
    }
    return built;
  }, [selectedLeague, readyLeagueId, rosters, allPicks, players, directionOutlook, sharedOdds, currentNflWeek, directionSeason, leagueSimCache, committedSimsByLeague,
    selectedLeagueSimulation, leagueMateTradeIntel, leagueAdjustedFcValues, leagueAdjustedRedraftValues, pickFcValues, directionLanes, leavingLeagues, userId]);

  // The selected league's odds for every team, read the way Direction reads them (the newest saved run or shared
  // weekly history that covers every team, else the live run): the League page's Outlook and fact tiles.
  const selectedLeagueOdds = useMemo((): SimOdds | null => {
    const leagueId = selectedLeague?.league_id;
    if (!leagueId || !rosters.length || readyLeagueId !== leagueId) return null;
    const ids = rosters.map((r) => Number(r.roster_id));
    const live = selectedLeagueSimulation && ids.every((id) => selectedLeagueSimulation.rowByRosterId.has(id)) ? oddsFromSimulation(selectedLeagueSimulation) : null;
    return newestSim(ids, oddsFromSaved(leagueSimCache[leagueId], committedSimsByLeague[leagueId]), sharedOdds?.[leagueId]) ?? live;
  }, [selectedLeague?.league_id, rosters, readyLeagueId, selectedLeagueSimulation, leagueSimCache, committedSimsByLeague, sharedOdds]);

  // The old bucket adjusted by age and playoff odds: what the old Trade Finder read. Kept for the fields the old
  // pipeline still takes from it (ranks, position ranks, playoff odds) until it is replaced.
  const selectedLeagueDirectionOld = useMemo(() => {
    if (!selectedLeagueDirection || !selectedLeague?.league_id) return null;
    const myRosterId = rosters.find((r) => r.owner_id === userId)?.roster_id;
    if (!myRosterId) return null;

    // PRIORITY: use the committed (user-saved) sim — it's what the League Hub displays
    // and is stable across renders. The live sim recomputes with a random seed each session
    // and can diverge significantly (e.g. 1.7% committed → 40% live), causing wrong direction.
    const committedRows = committedSimsByLeague[selectedLeague.league_id];
    const committedMyRow = committedRows ? committedRows[Number(myRosterId)] : null;

    if (committedMyRow) {
      // We have a stable committed sim — use it unconditionally.
      const playoffOdds = Number(committedMyRow.playoffOdds ?? 50);
      const adjustedBucket = getAdjustedDirectionBucket(selectedLeagueDirection.bucket, selectedLeagueDirection, playoffOdds, true);
      return {
        ...selectedLeagueDirection,
        bucket: adjustedBucket,
        bucketColor: getBucketColor(adjustedBucket),
        rawBucket: selectedLeagueDirection.bucket,
        playoffOdds,
        hasSimData: true,
      };
    }

    // No committed sim yet — fall back to the live sim but guard carefully:
    // live sim recomputes every render and may not match the current league yet.
    if (!selectedLeagueSimulation) return null;

    const allCurrentIds = rosters.map((r) => Number(r.roster_id));
    const simMatchesLeague = allCurrentIds.every(
      (id) => selectedLeagueSimulation.rowByRosterId?.has(id)
    );
    if (!simMatchesLeague) return null;

    const mySimRow = selectedLeagueSimulation.rowByRosterId.get(Number(myRosterId));
    if (!mySimRow) return null;

    const playoffOdds = Number(mySimRow.playoffOdds);
    const adjustedBucket = getAdjustedDirectionBucket(selectedLeagueDirection.bucket, selectedLeagueDirection, playoffOdds, true);
    return {
      ...selectedLeagueDirection,
      bucket: adjustedBucket,
      bucketColor: getBucketColor(adjustedBucket),
      rawBucket: selectedLeagueDirection.bucket,
      playoffOdds,
      hasSimData: true,
    };
  }, [selectedLeague?.league_id, selectedLeagueDirection, selectedLeagueSimulation, committedSimsByLeague, rosters, userId]);

  // The authoritative direction for the user's team in the selected league: use this everywhere. `direction` is the
  // rebuilt read every screen shows; `bucket` follows it (legacyBucket) so the old Finder's gates build the board the
  // panel above it describes. Null while the sim, the rosters or the model's saves are still coming in.
  const selectedLeagueDirectionAdjusted = useMemo((): RosterDirectionProfile | null => {
    if (!selectedLeagueDirectionOld || !directionOutlook.ready || !sharedOdds) return null;
    const myRosterId = rosters.find((r) => r.owner_id === userId)?.roster_id;
    const mine = myRosterId != null ? selectedLeagueDirections?.teams.get(Number(myRosterId)) : undefined;
    if (!mine) return selectedLeagueDirectionOld;
    const bucket = legacyBucket(mine);
    return { ...selectedLeagueDirectionOld, direction: mine, bucket, bucketColor: getBucketColor(bucket) };
  }, [selectedLeagueDirectionOld, selectedLeagueDirections, directionOutlook.ready, sharedOdds, rosters, userId]);

  return {
    selectedLeagueDirection, selectedLeagueDirectionAdjusted, selectedLeagueDirections, selectedLeagueOdds,
    sharedOdds, directionSeason, directionClock,
  };
}
