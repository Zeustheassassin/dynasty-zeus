// ============================================================
// Everything else reads the user's depth chart (stage D5 of the 2026-12-13
// offseason depth chart plan): the player card's "Your 2027 chart: Z at DAL",
// the injury alert's next man up and the startup advice's handcuffs.
// Pure, client-safe. The chart itself: lib/depthChartBuilder.ts (D2); the
// shared read: hooks/useChartRead.ts.
//
// His chart decides only where he has set something: a room he ordered, or a
// room a player leaves or arrives in (a move, or a Goes call on the Contracts
// tab). A room he never touched keeps reading Sleeper's chart exactly as
// before, so nothing changes for an account with no chart.
//
// When: the card shows his chart all year (it says which season). Next man up
// and handcuffs are about who plays: in weeks 1–17 of the regular season that
// is this week's game, so they keep Sleeper's chart; outside them (the NFL's
// playoffs, the offseason, the preseason) the season to come is the one that
// matters, and that is the season his chart is for (chartSeason).
// ============================================================

import { getCurrentNflWeek, FANTASY_CHAMPIONSHIP_WEEK } from "./helpers/season";
import { startersAt, UNAVAILABLE } from "./helpers/depthChart";
import { overrideFor, type ContractOverrides, type ContractSituationResponse } from "./contractSituation";
import {
  buildLadders, placeLabel, placeStarts, teamAbbr,
  type ChartPlayer, type DepthChartDoc, type RoomLadder,
} from "./depthChartBuilder";
import { nflTeamId } from "./nflDraft";
import { ROOM_POSITIONS, type RoomPos } from "./nflRooms";
import type { SleeperPlayer } from "./types";

/** The players the chart reads, from Sleeper's map, the contract read (snap share, the stays / goes calls) and
 *  values (the last tie-break). The calls count only when they are for the chart's season (the builder's header). */
export function chartPlayersFrom(
  players: Record<string, SleeperPlayer>,
  situation: ContractSituationResponse | null | undefined,
  overrides: ContractOverrides | null | undefined,
  values: Record<string, number> | null | undefined,
  season: number,
): ChartPlayer[] {
  const callsApply = situation != null && situation.season === season;
  const out: ChartPlayer[] = [];
  for (const [id, p] of Object.entries(players)) {
    if (!p || !ROOM_POSITIONS.includes(p.position as RoomPos) || p.active === false) continue;
    const otcId = situation?.bySleeper[id];
    const sit = otcId != null ? situation?.players[otcId] : undefined;
    out.push({
      id, name: p.full_name || `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim() || id,
      pos: p.position as RoomPos, teamId: nflTeamId(p.team), order: p.depth_chart_order ?? null, spot: p.depth_chart_position ?? null,
      share: sit?.snapShare ?? null, value: values?.[id] ?? 0, exp: p.years_exp ?? null,
      call: callsApply && otcId != null ? overrideFor(overrides, otcId, season) : undefined,
    });
  }
  return out;
}

/** Has he set anything in this room: ordered it, or a player leaves it or arrives in it? (Otherwise it is Sleeper's.) */
export const roomIsSet = (room: RoomLadder): boolean =>
  room.edited || room.leaving.length > 0 || room.entries.some((e) => e.kind === "player" && e.arrivingFrom !== undefined);

/** A player's place on the chart. */
export interface ChartPlace {
  teamId: number;
  pos: RoomPos;
  /** His place in the room's list, from 0 (a draft add takes a place like a player). */
  index: number;
  /** QB1, RB2, X, Backup Slot, WR7, … */
  label: string;
  starts: boolean;
  /** The room is his (roomIsSet); false = Sleeper's order, shown on his chart because he hasn't touched it. */
  set: boolean;
  /** Arriving from (a team id, or null = a free agent); undefined = his own team's. */
  arrivingFrom?: number | null;
}

export interface ChartRead {
  season: number;
  ladders: Map<number, Record<RoomPos, RoomLadder>>;
  /** Sleeper id → place, for every player in a room. */
  places: Map<string, ChartPlace>;
  /** Sleeper id → leaving his team (to null = team unknown). */
  leaving: Map<string, { from: number; to: number | null }>;
}

export function readChart(doc: DepthChartDoc, players: readonly ChartPlayer[], season: number): ChartRead {
  const ladders = buildLadders(doc, players);
  const places = new Map<string, ChartPlace>();
  const leaving = new Map<string, { from: number; to: number | null }>();
  for (const [teamId, rooms] of ladders) {
    for (const pos of ROOM_POSITIONS) {
      const room = rooms[pos];
      const set = roomIsSet(room);
      room.entries.forEach((e, index) => {
        if (e.kind !== "player") return;
        places.set(e.player.id, {
          teamId, pos, index, label: placeLabel(pos, index), starts: placeStarts(pos, index), set,
          ...(e.arrivingFrom !== undefined ? { arrivingFrom: e.arrivingFrom } : {}),
        });
      });
      for (const l of room.leaving) leaving.set(l.player.id, { from: teamId, to: l.to });
    }
  }
  return { season, ladders, places, leaving };
}

/** Do next man up and handcuffs read his chart now? Outside weeks 1–17 of the regular season (header). False
 *  without an NFL state: Sleeper's chart, as before. */
export function chartRulesNow(nflState: { season_type?: string | null; week?: number | null } | null | undefined): boolean {
  if (!nflState?.season_type) return false;
  const week = getCurrentNflWeek(nflState);
  return !(week >= 1 && week <= FANTASY_CHAMPIONSHIP_WEEK);
}

/** Who moves up on his chart when a player goes out (lib/helpers/depthChart.ts nextManUp's rule, read down his
 *  ladder): when he starts, the healthy player who joins the starters (a starting receiver: his role's backup,
 *  X → Backup X, Z → Backup Z, Slot → Backup Slot, else the first healthy backup); when he is a backup, the first
 *  healthy player behind him. Draft adds are passed over (no player yet). Returns undefined when his chart says nothing
 *  about the room (he isn't in a room he set): read Sleeper's. Null = nobody (a player leaving to a team unknown is
 *  in no room next season, so his going out opens nothing). */
export function nextManUpOnChart(
  read: ChartRead,
  players: Record<string, SleeperPlayer>,
  injuredId: string,
): [string, SleeperPlayer] | null | undefined {
  const goes = read.leaving.get(injuredId);
  const place = read.places.get(injuredId);
  if (!place) return goes ? null : undefined;
  if (!place.set) return undefined;
  const room = read.ladders.get(place.teamId)?.[place.pos];
  if (!room) return undefined;
  const healthy: { id: string; index: number }[] = [];
  room.entries.forEach((e, index) => {
    if (e.kind !== "player" || e.player.id === injuredId) return;
    const p = players[e.player.id];
    if (!p || UNAVAILABLE.test(p.injury_status || p.status || "")) return;
    healthy.push({ id: e.player.id, index });
  });
  const spots = startersAt(place.pos);
  let pick: { id: string; index: number } | undefined;
  if (place.pos === "WR" && place.index < spots) {
    // Receivers are roles, not a ranking (the user, 12/13: "X, Z, Slot doesnt mean X gets the biggest share"): his
    // role's backup steps in (Z out: Backup Z), else the first healthy backup or depth receiver.
    pick = healthy.find((h) => h.index === place.index + spots) ?? healthy.find((h) => h.index >= spots);
  } else {
    const ahead = healthy.filter((h) => h.index < place.index).length;
    pick = ahead < spots ? healthy[spots - 1] : healthy.find((h) => h.index > place.index);
  }
  return pick ? [pick.id, players[pick.id]] : null;
}

/** His place for the handcuff read: the team (as an abbreviation) and the place from 1, from his chart where the
 *  room is his, else Sleeper's. */
export function chartTeamAndDepth(
  read: ChartRead | null,
  players: Record<string, SleeperPlayer>,
  id: string,
): { team: string | null; depth: number | null } {
  const p = players[id];
  const tid = nflTeamId(p?.team);
  const sleeper = { team: tid != null ? teamAbbr(tid) : p?.team ?? null, depth: p?.depth_chart_order ?? null };
  if (!read) return sleeper;
  const place = read.places.get(id);
  if (place?.set) return { team: teamAbbr(place.teamId), depth: place.index + 1 };
  if (read.leaving.has(id)) return { team: null, depth: null };
  return sleeper;
}

/** The card's line: "Z at DAL, a starter", "Leaving DAL, team unknown", … `sleeperOrder`: his place is Sleeper's,
 *  in a room he hasn't set. Null for a position the chart doesn't hold. */
export function chartLine(read: ChartRead, id: string, pos: string): { text: string; sleeperOrder: boolean } | null {
  if (!ROOM_POSITIONS.includes(pos as RoomPos)) return null;
  const place = read.places.get(id);
  const goes = read.leaving.get(id);
  if (place) {
    const from = place.arrivingFrom !== undefined ? ` (arriving from ${teamAbbr(place.arrivingFrom)})` : "";
    return { text: `${place.label} at ${teamAbbr(place.teamId)}${place.starts ? ", a starter" : ""}${from}`, sleeperOrder: !place.set };
  }
  if (goes) return { text: `Leaving ${teamAbbr(goes.from)}, team unknown`, sleeperOrder: false };
  return { text: "Not on a team (a free agent)", sleeperOrder: false };
}
