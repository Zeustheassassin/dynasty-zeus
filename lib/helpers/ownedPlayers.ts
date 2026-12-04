import { hasTeamGameStarted } from "./index";
import type { LeagueRef } from "../../components/AlertsPage/alertsPageHelpers";
import { isReserveEligible } from "../../components/AlertsPage/alertsPageHelpers";
import type { SleeperLeagueSettings, SleeperPlayer, SleeperRoster, TeamGameState } from "../types";

// The user's players across every league, and the injury report built from them. Moved whole out of useAppState
// (follow-up F8, 2026-12-04); the hook memoizes both.

export interface OwnedPlayerEntry { player_id: string; player?: SleeperPlayer; leagues: LeagueRef[]; shareCount: number; }
export interface AllLeagueDataEntry { leagueId?: string; leagueName?: string; roster: SleeperRoster | null; settings?: SleeperLeagueSettings | null; }
export interface InjuryReportPlayer { player: SleeperPlayer; playerId: string; leagues: LeagueRef[]; startingLeagues: LeagueRef[]; irLeagues: LeagueRef[]; irEligibleLeagues: LeagueRef[]; }

/** Every player on one of the user's rosters, with the leagues he is in, highest value first. */
export function buildOwnedPlayers(allLeagueData: AllLeagueDataEntry[], players: Record<string, SleeperPlayer>): OwnedPlayerEntry[] {
  const map = new Map<string, OwnedPlayerEntry>();
  allLeagueData.forEach((entry: AllLeagueDataEntry) => {
    (entry?.roster?.players || []).forEach((playerId: string) => {
      const player = players[playerId];
      if (!player?.full_name) return;
      const existing = map.get(String(playerId)) || {
        player_id: String(playerId),
        leagues: [],
        shareCount: 0,
      };
      existing.player = player;
      existing.shareCount += 1;
      // Dedupe by league id, not name — two distinct leagues can share a
      // display name, and deduping by name would silently merge them.
      const leagueId = entry?.leagueId;
      if (leagueId && entry?.leagueName && !existing.leagues.some((l) => l.id === leagueId)) {
        existing.leagues.push({ id: leagueId, name: entry.leagueName });
      }
      map.set(String(playerId), existing);
    });
  });
  return [...map.values()].sort((a, b) => {
    const aValue = Number(players[a.player_id]?.value || 0);
    const bValue = Number(players[b.player_id]?.value || 0);
    return bValue - aValue;
  });
}

/** Injury report: all owned players, sorted worst status first. */
export function buildInjuryReport(
  allLeagueData: AllLeagueDataEntry[],
  dashboardOwnedPlayers: OwnedPlayerEntry[],
  players: Record<string, SleeperPlayer>,
  scheduleByTeam: Record<string, TeamGameState>,
): InjuryReportPlayer[] {
  // Build starting lineup map: playerId -> leagues (id+name) where they're a starter.
  // Deduped by league id — two distinct leagues can share a display name, and
  // deduping by name would silently merge one league's starter status onto another.
  const startingMap = new Map<string, LeagueRef[]>();
  const irMap = new Map<string, LeagueRef[]>();
  // IR-badge denominator: leagues already counted in irMap, plus leagues
  // where the player isn't on IR yet but could be added right now (status
  // allowed by that league's reserve_allow_* settings AND that league's
  // reserve isn't already full AND his game this week hasn't kicked off —
  // Sleeper locks him at kickoff until the week turns over). Taxi-squad
  // slots are never IR-eligible.
  const irEligibleMap = new Map<string, LeagueRef[]>();
  allLeagueData.forEach((entry) => {
    const leagueId = entry?.leagueId;
    const reserveIds = entry?.roster?.reserve || [];
    const reserveSet = new Set(reserveIds);
    const taxiSet = new Set(entry?.roster?.taxi || []);
    const reserveSlots = entry?.settings?.reserve_slots ?? 0;
    const reserveFull = reserveIds.length >= reserveSlots;
    (entry?.roster?.starters || []).forEach((playerId: string) => {
      if (!playerId || playerId === "0") return;
      const existing = startingMap.get(String(playerId)) || [];
      if (leagueId && entry?.leagueName && !existing.some((l) => l.id === leagueId)) {
        existing.push({ id: leagueId, name: entry.leagueName });
      }
      startingMap.set(String(playerId), existing);
    });
    (entry?.roster?.players || []).forEach((playerId: string) => {
      if (!playerId || playerId === "0" || taxiSet.has(playerId)) return;
      const onReserve = reserveSet.has(playerId);
      if (onReserve) {
        const existing = irMap.get(String(playerId)) || [];
        if (leagueId && entry?.leagueName && !existing.some((l) => l.id === leagueId)) {
          existing.push({ id: leagueId, name: entry.leagueName });
        }
        irMap.set(String(playerId), existing);
      }
      const playerData = players[playerId];
      const eligible = onReserve || (
        !reserveFull && !!playerData
        && isReserveEligible(playerData, entry?.settings)
        && !hasTeamGameStarted(playerData.team, scheduleByTeam)
      );
      if (eligible) {
        const existing = irEligibleMap.get(String(playerId)) || [];
        if (leagueId && entry?.leagueName && !existing.some((l) => l.id === leagueId)) {
          existing.push({ id: leagueId, name: entry.leagueName });
        }
        irEligibleMap.set(String(playerId), existing);
      }
    });
  });

  const seen = new Set<string>();
  const result: Array<{ player: SleeperPlayer; playerId: string; leagues: LeagueRef[]; startingLeagues: LeagueRef[]; irLeagues: LeagueRef[]; irEligibleLeagues: LeagueRef[] }> = [];

  dashboardOwnedPlayers.forEach((entry) => {
    if (seen.has(entry.player_id)) return;
    const player = players[entry.player_id];
    if (!player?.full_name || !["QB", "RB", "WR", "TE"].includes(player.position)) return;
    seen.add(entry.player_id);
    result.push({
      player,
      playerId: entry.player_id,
      leagues: entry.leagues || [],
      startingLeagues: startingMap.get(entry.player_id) || [],
      irLeagues: irMap.get(entry.player_id) || [],
      irEligibleLeagues: irEligibleMap.get(entry.player_id) || [],
    });
  });

  const severityOrder = (p: SleeperPlayer) => {
    const s = (p.injury_status || p.status || "").toLowerCase();
    if (/ir|pup/.test(s)) return 0;
    if (/out|suspended|inactive/.test(s)) return 1;
    if (/doubtful/.test(s)) return 2;
    if (/questionable/.test(s)) return 3;
    return 4;
  };

  return result.sort((a, b) => severityOrder(a.player) - severityOrder(b.player));
}
