// ============================================================
// The offseason mock rookie draft's lists (the cron and the Simulator) — pure.
// ============================================================
// Stage 8 of the 2026-11-27 positional value plan (the user's H-5 call: "the
// same split as the live draft"). The weekly cron's mock rookie draft
// (projectRookiesByRoster) used to give every team the best available off a
// Google Sheet's names. Now:
//   - a team a registered user owns picks down that user's board in this
//     league's order, the live draft's (OVR re-sorted by each position's
//     multiplier against the user's usual format, priced on their own Pick
//     Values: draftBoardLeagueRows), then past it into the market;
//   - every other team takes the market's best available (rookiePool.ts),
//     the market plus any board prospect it doesn't list, as in the live
//     draft.
// Like the live draft, the board stays in OVR order when the league's order
// can't be read (no NFL seasons, no pick values for the class, too few scored
// places among the priced picks).
//
// Until FantasyCalc values a rookie (it lists none of a class for months),
// his strength is the user's pick value at his place among the class's QB /
// RB / WR / TE on the consensus big board: 44th = the 4.08 pick's value
// (the user's call, 2026-11-28). His FantasyCalc value replaces it as soon
// as he has one (consensusPlaceholder; projectRookiesByRoster's
// unvaluedRookieValue). The browser's Simulator and the cron price him alike,
// and the Simulator splits as the cron does (the user's call, 2026-11-28).
// ============================================================

import { leagueFormat } from "./leagueFormat";
import { homeFormat, leagueValue, usualFormatLeagues, valueFormatOf } from "./positionalValue";
import { curveValueAt, draftBoardLeagueRows, pickValueCurve, type PickCurve } from "./leagueBoard";
import { draftBoardRookies, unionRookies, type DraftBoardProspect } from "./draftBoard";
import { nflDraftOver } from "./draftClass";
import { normalizeRookieName } from "./formatting";
import { consensusRankOf } from "../scouting/consensusBoard";
import type { SeasonLine } from "./nflSeasonLines";
import type { RookieBoardPlayer, SleeperLeague, SleeperRoster } from "../types";

/** What the cron reads for one registered user. */
export interface OwnerBoard {
  /** The class's QB / RB / WR / TE prospects in board (OVR) order: sortDraftBoard. */
  prospects: readonly DraftBoardProspect[];
  /** FantasyCalc's pick values with the user's own laid over them (applyPickValueOverrides), as the app merges them. */
  pickValues: Record<string, number>;
  /** Every league of the user's this season: the usual format is read from their dynasty ones. */
  leagues: readonly SleeperLeague[];
}

/**
 * The user's board in `league`'s order (the live draft's), or in OVR order
 * when that can't be read. `lines` null = the NFL seasons didn't load.
 */
export function ownerBoardRows(
  board: OwnerBoard,
  league: SleeperLeague,
  lines: readonly SeasonLine[] | null,
  classYear: number,
  now: Date,
): readonly DraftBoardProspect[] {
  if (!lines || !board.prospects.length) return board.prospects;
  const home = homeFormat(usualFormatLeagues(board.leagues.map(leagueFormat)));
  const curve = pickValueCurve(board.pickValues, classYear);
  if (!home || !curve) return board.prospects;
  const value = leagueValue(lines, valueFormatOf(leagueFormat(league)), home);
  return draftBoardLeagueRows(board.prospects, value.mult, curve, nflDraftOver(classYear, now))?.rows ?? board.prospects;
}

/** The registered user (by `userIdBySleeperId`) who owns `roster`: its owner first, then its co-owners. */
export function rosterOwnerUserId(
  roster: Pick<SleeperRoster, "owner_id" | "co_owners">,
  userIdBySleeperId: ReadonlyMap<string, string>,
): string | null {
  for (const id of [roster.owner_id, ...(roster.co_owners ?? [])]) {
    const uid = id != null ? userIdBySleeperId.get(String(id)) : undefined;
    if (uid) return uid;
  }
  return null;
}

/**
 * One league's lists for the mock draft: each owner team's own list (their
 * board in this league's order as the live draft's rookies, draftBoardRookies,
 * then the market past it) and the pool every other team picks from (the
 * market, then every owner's board prospects it doesn't list). `fcById` is
 * FantasyCalc's value by Sleeper id, for a linked prospect the market doesn't
 * list.
 */
export function leagueRookieLists(
  market: readonly RookieBoardPlayer[],
  owners: readonly { rosterId: number; rows: readonly DraftBoardProspect[] }[],
  fcById?: (sleeperId: string) => number | undefined,
): { pool: RookieBoardPlayer[]; ownPickLists: Map<number, RookieBoardPlayer[]> } {
  const ownPickLists = new Map<number, RookieBoardPlayer[]>();
  let pool: RookieBoardPlayer[] = [...market];
  for (const o of owners) {
    const boardRookies = draftBoardRookies(o.rows, market, fcById);
    ownPickLists.set(o.rosterId, unionRookies(boardRookies, market));
    pool = unionRookies(pool, boardRookies);
  }
  return { pool, ownPickLists };
}

/**
 * Each prospect's place among the class's QB / RB / WR / TE on the consensus
 * big board (1 = the first one on it), by prospect id: his rank on the last
 * upload for his class (consensusRankOf), counted among the board's skill
 * prospects. One not on it (NC, or never checked) has no place.
 */
export function consensusPlaces(prospects: readonly DraftBoardProspect[]): Map<string, number> {
  const ranked = prospects
    .map((p) => ({ id: p.id, rank: consensusRankOf(p) }))
    .filter((x): x is { id: string; rank: number } => x.rank != null)
    .sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id));
  return new Map(ranked.map((x, i) => [x.id, i + 1]));
}

/**
 * A rookie's stand-in value until FantasyCalc values him: the pick value at
 * his consensus place on `curve` (the user's Pick Values for the class over
 * FantasyCalc's), found by his Sleeper id once linked, else by name; 0 for a
 * rookie not on the board or not on the consensus board, or with no curve.
 */
export function consensusPlaceholder(
  prospects: readonly DraftBoardProspect[],
  curve: PickCurve | null,
): (r: Pick<RookieBoardPlayer, "player_id" | "name">) => number {
  if (!curve || !prospects.length) return () => 0;
  const places = consensusPlaces(prospects);
  const byId = new Map<string, number>();
  const byName = new Map<string, number>();
  for (const p of prospects) {
    const place = places.get(p.id);
    if (place == null) continue;
    const value = curveValueAt(curve, place);
    if (p.sleeper_id && !byId.has(p.sleeper_id)) byId.set(p.sleeper_id, value);
    const key = normalizeRookieName(p.name);
    if (key && !byName.has(key)) byName.set(key, value);
  }
  return (r) => (r.player_id ? byId.get(String(r.player_id)) : undefined) ?? byName.get(normalizeRookieName(r.name)) ?? 0;
}
