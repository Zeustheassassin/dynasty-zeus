"use client";
import { useEffect, useMemo, useRef } from "react";
import { supabase } from "../../lib/supabaseclient";
import { logger } from "../../lib/logger";
import {
  getCrossLeaguePreferenceFit, getCrossLeagueTradeBehaviorFit, getLeagueMateMotivation, getRosterDirectionProfile,
  getTradePartnerFit, getTradePartnerFitLabel,
} from "../../lib/helpers";
import type { LeagueDirections } from "../../lib/helpers/direction/leagueDirection";
import type { useLeagueMateIntel } from "../../hooks/useLeagueMateIntel";
import type { AugmentedPick, LeagueMateView, RosterDirectionProfile, SleeperLeague, SleeperPlayer, SleeperRoster } from "../../lib/types";
import type { useAuthState } from "./useAuthState";

// The log tag useAppState has always used, kept so the log lines read the same after the split (follow-up F8).
const log = logger("app/page");

/**
 * The other owners in the selected league as trade partners: each one's direction, build, recent trading and fit
 * with the user's team, saved to the account a few seconds after it settles. Until this season's are worked out,
 * the saved copy stands in. Moved whole out of useAppState (follow-up F8, 2026-12-04).
 */
export function useLeagueMateProfiles({
  supabaseUser, userId, selectedLeague, rosters, users, allPicks, players,
  pickFcValues, directionRedraftValues, leagueAdjustedFcValues,
  leagueMateTradeIntel, selectedLeagueDirections, leagueMateProfileCache,
}: {
  supabaseUser: ReturnType<typeof useAuthState>["supabaseUser"];
  /** The Sleeper user id (the memo follows the id, not the user object). */
  userId: string | undefined;
  selectedLeague: SleeperLeague | null;
  rosters: SleeperRoster[];
  /** Owner names by roster id and by owner id. */
  users: Record<string, string>;
  allPicks: AugmentedPick[];
  players: Record<string, SleeperPlayer>;
  pickFcValues: Record<string, number>;
  directionRedraftValues: Record<string, number>;
  leagueAdjustedFcValues: Record<string, number>;
  leagueMateTradeIntel: ReturnType<typeof useLeagueMateIntel>["leagueMateTradeIntel"];
  selectedLeagueDirections: LeagueDirections | null;
  /** The saved profiles by league (loaded by useAppState). */
  leagueMateProfileCache: Record<string, LeagueMateView[]>;
}) {
  // Last leaguemate_profiles payload written per user+league (signature) so unchanged
  // profiles aren't re-upserted every time the memo recomputes.
  const leagueMateWriteSigRef = useRef<Record<string, string>>({});

  const selectedLeagueMateProfiles = useMemo((): LeagueMateView[] => {
    if (!selectedLeague || !rosters.length || !userId) return [];

    const dynastyValueForPlayer = (id: string) => leagueAdjustedFcValues[id] ?? players[id]?.value ?? 0;
    const myRoster = rosters.find((r) => r.owner_id === userId);
    if (!myRoster) return [];

    const myProfile = getRosterDirectionProfile({
      rosterId: myRoster.roster_id,
      rosters,
      ownedPicks: allPicks,
      players,
      pickValues: pickFcValues,
      redraftValues: directionRedraftValues,
      dynastyValueForPlayer,
    });

    return rosters
      .filter((r) => r.owner_id && r.owner_id !== userId)
      .map((r) => {
        const directionProfile = getRosterDirectionProfile({
          rosterId: r.roster_id,
          rosters,
          ownedPicks: allPicks,
          players,
          pickValues: pickFcValues,
          redraftValues: directionRedraftValues,
          dynastyValueForPlayer,
        });
        if (!directionProfile) return null;
        // What the screens show for this team (the old pipeline keeps reading the bucket beside it).
        const mateProfile: RosterDirectionProfile = { ...directionProfile, direction: selectedLeagueDirections?.teams.get(Number(r.roster_id)) };

        const rosterPlayers = (r.players || [])
          .map((id: string) => {
            const player = players[id];
            return player
              ? {
                  ...player,
                  dynValue: dynastyValueForPlayer(id),
                }
              : null;
          })
          .filter((p): p is SleeperPlayer & { dynValue: number } => p !== null)
          .filter((player) => ["QB", "RB", "WR", "TE"].includes(player.position));

        const posValueTotals = ["QB", "RB", "WR", "TE"].map((pos) => ({
          pos,
          total: rosterPlayers
            .filter((player) => player.position === pos)
            .reduce((sum: number, player) => sum + (player.dynValue || 0), 0),
        })).sort((a, b) => b.total - a.total);

        const tradeIntel = leagueMateTradeIntel[String(r.roster_id)] || {
          tradeCount30d: 0,
          bought: { QB: 0, RB: 0, WR: 0, TE: 0 },
          picksIn: 0,
          picksOut: 0,
          lastTradeAt: null,
        };
        const recentBuy = Object.entries(tradeIntel.bought || {}) as Array<[string, number]>;
        const recentBuyTop = [...recentBuy]
          .sort((a, b) => b[1] - a[1])[0];
        const fit = getTradePartnerFit({
          myProfile,
          oppProfile: directionProfile,
          tradeCount30d: tradeIntel.tradeCount30d,
        });
        // Each owner's habits in his other leagues were fetched live from Sleeper for the old Trade Finder only
        // (hundreds of calls each time it opened). The stage-25 Finder doesn't read them, so the fetch is gone and
        // these fields keep their empty defaults.
        const ownerCrossLeagueIntel = null as import("../../lib/types").CrossLeagueIntel | null;
        const crossLeaguePreferenceFit = getCrossLeaguePreferenceFit({
          myProfile,
          crossLeagueIntel: ownerCrossLeagueIntel,
        });
        const crossLeagueTradeFit = getCrossLeagueTradeBehaviorFit({
          myProfile,
          crossLeagueIntel: ownerCrossLeagueIntel,
        });
        const totalFitScore = fit.fitScore + crossLeaguePreferenceFit.fitScore + crossLeagueTradeFit.fitScore;
        const combinedFitReasons = [
          ...fit.fitReasons,
          ...crossLeaguePreferenceFit.fitReasons,
          ...crossLeagueTradeFit.fitReasons,
        ].slice(0, 4);

        return {
          rosterId: r.roster_id,
          ownerId: r.owner_id,
          ownerName: users[r.owner_id] || `Team ${r.roster_id}`,
          directionProfile: mateProfile,
          tradeCount30d: tradeIntel.tradeCount30d || 0,
          picksIn30d: tradeIntel.picksIn || 0,
          picksOut30d: tradeIntel.picksOut || 0,
          lastTradeAt: tradeIntel.lastTradeAt,
          recentBuyLabel: recentBuyTop && recentBuyTop[1] > 0 ? `Recently bought ${recentBuyTop[0]}` : "No strong recent buy signal",
          buildBiasLabel: posValueTotals[0]?.total > 0 ? `${posValueTotals[0].pos}-heavy build` : "Balanced build",
          strongestPos: posValueTotals[0]?.pos || "-",
          secondPos: posValueTotals[1]?.pos || "-",
          motivation: getLeagueMateMotivation(directionProfile, tradeIntel.tradeCount30d || 0),
          fitScore: totalFitScore,
          fitLabel: getTradePartnerFitLabel(totalFitScore),
          fitReasons: combinedFitReasons,
          baseFitReasons: fit.fitReasons,
          crossLeagueFitReasons: [...crossLeaguePreferenceFit.fitReasons, ...crossLeagueTradeFit.fitReasons],
          crossLeagueSummary: ownerCrossLeagueIntel?.crossLeagueSummary || "Cross-league tendencies still loading.",
          crossLeagueTradeSummary: ownerCrossLeagueIntel?.crossLeagueTradeSummary || "Cross-league trade behavior still loading.",
          preferenceLabel: ownerCrossLeagueIntel?.preferenceLabel || "League-specific read only",
          tradePreferenceLabel: ownerCrossLeagueIntel?.tradePreferenceLabel || "Trade behavior still loading",
          preferredPositions: ownerCrossLeagueIntel?.preferredPositions || [],
          tradePreferredPositions: ownerCrossLeagueIntel?.tradePreferredPositions || [],
          repeatedPlayers: ownerCrossLeagueIntel?.repeatedPlayers || [],
          ownedPlayerCounts: ownerCrossLeagueIntel?.ownedPlayerCounts || {},
          acquiredPlayers: ownerCrossLeagueIntel?.acquiredPlayers || [],
          totalDynastyLeagues: ownerCrossLeagueIntel?.totalDynastyLeagues || 0,
          averageAgeAllLeagues: ownerCrossLeagueIntel?.averageAgeAllLeagues || 0,
          crossLeagueTradeCount30d: ownerCrossLeagueIntel?.crossLeagueTradeCount30d || 0,
        };
      })
      .filter((v) => v !== null)
      .sort((a, b) => {
        if (!a || !b) return 0;
        if (b.fitScore !== a.fitScore) return b.fitScore - a.fitScore;
        if (b.tradeCount30d !== a.tradeCount30d) return b.tradeCount30d - a.tradeCount30d;
        return a.ownerName.localeCompare(b.ownerName);
      }) as LeagueMateView[];
  }, [selectedLeague, rosters, userId, allPicks, players, pickFcValues, directionRedraftValues, leagueAdjustedFcValues, leagueMateTradeIntel, users, selectedLeagueDirections]);
  // Read by id so the memo follows the league id, as its dependency list says.
  const selectedLeagueId = selectedLeague?.league_id;
  const selectedLeagueMateProfilesView = useMemo(
    () =>
      selectedLeagueMateProfiles.length > 0
        ? selectedLeagueMateProfiles
        : (selectedLeagueId ? leagueMateProfileCache[selectedLeagueId] ?? [] : []),
    [selectedLeagueMateProfiles, selectedLeagueId, leagueMateProfileCache]
  );


  useEffect(() => {
    if (!supabaseUser || !selectedLeague?.league_id || selectedLeagueMateProfiles.length === 0) return;
    const userId = supabaseUser.id;
    const leagueId = selectedLeague.league_id;
    const sigKey = `${userId}:${leagueId}`;
    // Profiles recompute whenever any upstream input (sim, direction, rosters) settles, often in
    // bursts. Debounce so only the settled value is written, and skip if it's unchanged.
    const timer = setTimeout(() => {
      const sig = JSON.stringify(selectedLeagueMateProfiles);
      if (leagueMateWriteSigRef.current[sigKey] === sig) return;
      leagueMateWriteSigRef.current[sigKey] = sig;
      supabase.from("leaguemate_profiles").upsert(
        {
          user_id: userId,
          league_id: leagueId,
          profiles: selectedLeagueMateProfiles,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,league_id" }
      ).then(
        ({ error }) => {
          if (!error) return;
          delete leagueMateWriteSigRef.current[sigKey]; // let the next change retry
          log.error("leaguemate_profiles upsert failed", { err: error.message });
        },
        (err: unknown) => {
          delete leagueMateWriteSigRef.current[sigKey];
          log.error("leaguemate_profiles upsert failed", { err: String(err) });
        }
      );
    }, 5000);
    return () => clearTimeout(timer);
  }, [supabaseUser, selectedLeague?.league_id, selectedLeagueMateProfiles]);

  return { selectedLeagueMateProfilesView };
}
