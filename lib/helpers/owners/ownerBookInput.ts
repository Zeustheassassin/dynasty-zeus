// ============================================================
// What the owner book is built from, apart from the reads: the League
// Overview's leagues as its input, how far back its trades go, and a traded
// pick's value today. Pure, with no hook or client import, so a script can
// build the book the app builds (scripts/model/league-values-check.ts).
// Moved out of hooks/useOwnerBook.ts on 2026-12-07 (league values alignment
// V2); the hook file still exports them.
// ============================================================
import type { LeagueOverviewEntry } from "../../types";
import { sleeperIdTime } from "../leagueCheck";
import { getStoredPickValue } from "../picks";
import { pickMarketAt } from "../valueEngine/appEngine";
import { GRADE_MODEL } from "./grades";
import { seasonStart, type OwnerLeagueInput, type OwnerTradePick } from "./ownerBook";
import { OWNER_MODEL } from "./ownerModel";

const DAY = 86_400_000;

/** Moves from far enough back for the grade's overall window (and so this season's habits and the 180-day appetite read). */
export function ownerTradesSince(now: number): number {
  return Math.min(seasonStart(now), now - (OWNER_MODEL.lookbackDays + 10) * DAY, now - GRADE_MODEL.overallDays * DAY);
}

/** A traded pick's market value today. A pick already used (its season is no longer priced) reads as the same
 *  round of the nearest class that is, at its slot's place in the round (lib/helpers/owners/tradeResults.ts). */
export function pickValueToday(pickValues: Record<string, number>, pick: OwnerTradePick, teams: number): number {
  const slot = typeof pick.slot === "string" && pick.slot.includes(".") ? pick.slot : undefined;
  const direct = getStoredPickValue(pickValues, { season: pick.season, round: pick.round, slot });
  if (direct > 0) return direct;
  const place = slot ? Number(slot.split(".")[1]) : NaN;
  for (let ahead = 1; ahead <= 3; ahead++) {
    const season = String(Number(pick.season) + ahead);
    const v = pickMarketAt(pickValues, { season, round: pick.round }, Number.isFinite(place) && place > 0 ? place : null, teams);
    if (v > 0) return v;
  }
  return 0;
}

/** The League Overview's leagues as the book's input. */
export function overviewLeagues(data: Record<string, LeagueOverviewEntry>): OwnerLeagueInput[] {
  return Object.values(data).map(({ league, rosters, userMap, drafts }) => {
    let startupEnd = 0;
    for (const d of drafts ?? []) {
      const rounds = Number(d.settings?.rounds ?? d.rounds ?? 0);
      if (rounds > 6) startupEnd = Math.max(startupEnd, Number(d.last_picked ?? d.start_time ?? 0));
    }
    return {
      leagueId: String(league.league_id),
      name: league.name,
      rosters: rosters.map((r) => ({
        rosterId: Number(r.roster_id), ownerId: r.owner_id ?? null, coOwners: r.co_owners ?? null, players: (r.players ?? []).map(String),
      })),
      names: userMap ?? {},
      startupEnd,
      // The league year: a renewed league gets a new id the day it is rolled over, and the id says when.
      yearStart: sleeperIdTime(String(league.league_id)) ?? 0,
    };
  });
}
