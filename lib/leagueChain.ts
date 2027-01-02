// ============================================================
// The league chain: one lasting id per league across seasons (site revamp R4).
// ============================================================
// Sleeper gives a renewed dynasty league a new league_id every season and
// points it at last season's with previous_league_id. Everything the app
// stores per league is keyed to the id of the season it was saved in, so
// without this a renewal would leave paid years, payments, bylaws, LeagueSafe
// links, asks, discards, the direction call and the trade history behind
// under last season's id.
//
// Nothing is moved at renewal. A league's seasons are one chain:
//   chain id   the league_id of the chain's first season, kept in the shared
//              league_chain table (migration 125) and never changed
//   members    every season's league_id, newest first
// and every per-league read goes through the chain:
//   rehomeLeagueRows   rows saved under any season's id come back under the
//                      id of the league the user is in now (oldest season
//                      first when asked, so the newest row wins a map built
//                      from them)
//   chainLeagueIds     every season's id, for a read or delete of one league
// Writes go under the current id as they always have. Rule for new tables:
// store the chain id (LeagueChainEntry.chainId), never the season's id.
//
// Also here: which seasons hold the user's live leagues (liveLeagueSeasons)
// and the one list made from them (mergeSeasonLeagues). Pure; the browser
// (hooks/useLeagueChain.ts) and the server (lib/server/leagueChain.ts, the
// crons) share it.
// ============================================================
import type { SleeperLeague } from "./types";
import { fantasySeasonOverAt, leagueLastWeek } from "./helpers/generator/holds";

const SLEEPER_ID = /^\d{1,20}$/;

/** One league-season's place in its chain, as the server resolved it. */
export interface LeagueChainFact {
  leagueId: string;
  /** The league_id of the chain's first season. */
  chainId: string;
  season: string;
  /** Null for a chain's first season (or when Sleeper no longer knows the season before). */
  previousLeagueId: string | null;
}

export type LeagueChainFacts = Record<string, LeagueChainFact>;

/** Sleeper sends "0", "" or nothing for a league with no season before it. */
export function previousLeagueIdOf(value: unknown): string | null {
  const id = typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
  return id && id !== "0" && SLEEPER_ID.test(id) ? id : null;
}

// ── Which seasons are live ───────────────────────────────────

/** First month (0-indexed) in which last season's leagues that never renewed stop being listed: September. */
export const UNRENEWED_LEAGUES_END_MONTH = 8;

/**
 * The seasons that hold the user's live leagues on a date. From January to the end of August that
 * is the calendar year's season plus the one before it: a league renews any time from January on,
 * and one that hasn't yet still lives under last season's id. From September the new season is
 * under way and only its leagues count.
 */
export function liveLeagueSeasons(now: Date = new Date()): { season: string; previous: string | null } {
  const year = now.getFullYear();
  return { season: String(year), previous: now.getMonth() < UNRENEWED_LEAGUES_END_MONTH ? String(year - 1) : null };
}

/**
 * One list from two seasons: every league of the newer season, then each league of the older one
 * that no newer league renewed from.
 *
 * Sleeper numbers a user's leagues (display_order) within one season's list. While leagues of both
 * seasons are listed together, the list keeps last season's order: a renewed league takes the
 * place of the league it renewed from, and a league new this season goes after them. Once every
 * league is of the newer season, the newer season's own order stands.
 */
export function mergeSeasonLeagues<T extends Pick<SleeperLeague, "league_id" | "previous_league_id" | "display_order">>(
  newer: readonly T[],
  older: readonly T[],
): T[] {
  const renewedFrom = new Set<string>();
  const seen = new Set<string>();
  const out: T[] = [];
  for (const league of newer) {
    if (!league || seen.has(league.league_id)) continue;
    seen.add(league.league_id);
    out.push(league);
    const previous = previousLeagueIdOf(league.previous_league_id);
    if (previous) renewedFrom.add(previous);
  }
  const fromNewer = out.length;
  for (const league of older) {
    if (!league || seen.has(league.league_id) || renewedFrom.has(league.league_id)) continue;
    seen.add(league.league_id);
    out.push(league);
  }
  if (fromNewer === 0 || out.length === fromNewer) return out;

  const olderOrder = new Map<string, number>();
  older.forEach((league, i) => { if (league) olderOrder.set(league.league_id, league.display_order ?? i); });
  const after = Math.max(-1, ...olderOrder.values()) + 1;
  return out.map((league, i) => {
    if (i >= fromNewer) return league;
    const previous = previousLeagueIdOf(league.previous_league_id);
    const inherited = previous ? olderOrder.get(previous) : undefined;
    return { ...league, display_order: inherited ?? after + (league.display_order ?? i) };
  });
}

/** The user's live leagues: both live seasons read through `fetchSeason` and merged. A season that
 *  comes back null (a failed read on the server) counts as empty; a throw is the caller's to catch. */
export async function loadLiveLeagues<T extends Pick<SleeperLeague, "league_id" | "previous_league_id" | "display_order">>(
  fetchSeason: (season: string) => Promise<readonly T[] | null | undefined>,
  now: Date = new Date(),
): Promise<T[]> {
  const { season, previous } = liveLeagueSeasons(now);
  const [newer, older] = await Promise.all([fetchSeason(season), previous ? fetchSeason(previous) : Promise.resolve([])]);
  return mergeSeasonLeagues(Array.isArray(newer) ? newer : [], Array.isArray(older) ? older : []);
}

/**
 * A league whose season is over and that hasn't been renewed for the calendar year's season yet.
 *
 * "Over" is the league's own fantasy season (the Tuesday after its last playoff week; week 17 when its settings
 * don't say), not the calendar: the last week is played in the first days of January, and until 2027-01-01 every
 * league read "Not renewed" from New Year's Day with its championship still to play (the user: "technically the
 * 2026 season is still active until the final game plays on Monday January 4th").
 */
export function isAwaitingRenewal(
  league: Pick<SleeperLeague, "season"> & { settings?: { playoff_week_start?: number | null; playoff_teams?: number | null } | null },
  now: Date = new Date(),
): boolean {
  const season = Number(league.season);
  if (!Number.isInteger(season) || season >= now.getFullYear() || now.getMonth() >= UNRENEWED_LEAGUES_END_MONTH) return false;
  return now.getTime() >= fantasySeasonOverAt(season, leagueLastWeek(league));
}

/** First month (0-indexed) in which a league that hasn't renewed and is marked Leaving leaves the list:
 *  March, when last season's leagues used to drop out all at once. */
export const LEAVING_LEAGUES_END_MONTH = 2;

/** Whether a not-yet-renewed league the user marked Leaving is out of the list on this date. */
export function leavesListWhenLeaving(now: Date = new Date()): boolean {
  return now.getMonth() >= LEAVING_LEAGUES_END_MONTH && now.getMonth() < UNRENEWED_LEAGUES_END_MONTH;
}

/**
 * The leagues that leave the list: a league whose season is over, that hasn't renewed, and that the
 * user has marked Leaving, from March on. (In January and February last season's leagues all still
 * show; one that renews with the user in it is a league of the new season and always shows.)
 */
export function leaguesLeftBehind<T extends Pick<SleeperLeague, "league_id" | "season">>(
  leagues: readonly T[],
  commitment: (leagueId: string) => string | null | undefined,
  now: Date = new Date(),
): T[] {
  if (!leavesListWhenLeaving(now)) return [];
  return leagues.filter((league) => isAwaitingRenewal(league, now) && commitment(league.league_id) === "leaving");
}

// ── The index ────────────────────────────────────────────────

export interface LeagueChainEntry {
  /** The league the user is in now. */
  leagueId: string;
  season: string;
  /** The lasting id. Null until the chain has been walked back to its first season. */
  chainId: string | null;
  /** Every season's league_id, newest first, this league's own first. */
  members: string[];
  /** The chain was walked back to its first season. False: older seasons may be missing. */
  complete: boolean;
}

export interface LeagueChainIndex {
  /** Changes whenever a mapping (or `settled`) changes. */
  key: string;
  /** Nothing is still being looked up. */
  settled: boolean;
  /** By the league the user is in now. */
  leagues: ReadonlyMap<string, LeagueChainEntry>;
  /** Any season's league_id → the league the user is in now. */
  currentOf: ReadonlyMap<string, string>;
  /** Any season's league_id → its age within its chain (0 = the first season known). */
  rank: ReadonlyMap<string, number>;
}

export const EMPTY_LEAGUE_CHAIN_INDEX: LeagueChainIndex = {
  key: "", settled: false, leagues: new Map(), currentOf: new Map(), rank: new Map(),
};

/** Longest chain walked (a guard against a loop in bad data; Sleeper began in 2017). */
const MAX_CHAIN_LENGTH = 40;

/**
 * The chains of the user's current leagues. Each league's own previous_league_id gives the season
 * before it with no lookup at all; `facts` (the server's answers, kept on the device) give the
 * seasons before that and the chain id.
 */
export function buildLeagueChainIndex(
  leagues: readonly Pick<SleeperLeague, "league_id" | "previous_league_id" | "season">[],
  facts: LeagueChainFacts,
  settled: boolean,
): LeagueChainIndex {
  const entries = new Map<string, LeagueChainEntry>();
  const currentOf = new Map<string, string>();
  const rank = new Map<string, number>();
  for (const league of leagues) {
    const id = String(league.league_id);
    if (entries.has(id)) continue;
    const members = [id];
    let complete = false;
    // Sleeper's own link always gives the season before, whatever was saved: rows under that id are
    // found even if the server once took the chain to start here (Sleeper had lost the season before).
    const ownLink = previousLeagueIdOf(league.previous_league_id);
    let previous = ownLink ?? facts[id]?.previousLeagueId ?? null;
    let startsHere = !!ownLink && !!facts[id] && facts[id].previousLeagueId === null;
    while (members.length < MAX_CHAIN_LENGTH) {
      if (!previous) { complete = true; break; }
      if (members.includes(previous)) break;
      members.push(previous);
      const fact = facts[previous];
      if (!fact) { complete = startsHere; break; }
      startsHere = false;
      previous = fact.previousLeagueId;
    }
    const oldest = members[members.length - 1];
    const chainId = facts[id]?.chainId ?? (complete ? (facts[oldest]?.chainId ?? oldest) : null);
    entries.set(id, { leagueId: id, season: String(league.season ?? ""), chainId, members, complete });
    members.forEach((member, i) => {
      // A season's id belongs to one league only: the first league to claim it keeps it.
      if (currentOf.has(member)) return;
      currentOf.set(member, id);
      rank.set(member, members.length - 1 - i);
    });
  }
  const key = `${settled ? "s" : "p"}|` + [...entries.values()]
    .map((e) => `${e.members.join(">")}=${e.chainId ?? "?"}${e.complete ? "" : "~"}`).sort().join("|");
  return { key, settled, leagues: entries, currentOf, rank };
}

/** The league the user is in now for any season's league_id (the id itself when it isn't one of theirs). */
export function currentLeagueId(index: LeagueChainIndex, leagueId: string): string {
  return index.currentOf.get(leagueId) ?? leagueId;
}

/** Every season's league_id of the league `leagueId` belongs to, newest first (just the id when it isn't known). */
export function chainLeagueIds(index: LeagueChainIndex, leagueId: string): string[] {
  const current = index.currentOf.get(leagueId);
  return index.leagues.get(current ?? leagueId)?.members.slice() ?? [leagueId];
}

/**
 * Rows saved under any season's league_id, re-keyed to the league the user is in now. Rows of a
 * league that isn't one of the user's current ones pass through untouched. With `oldestFirst` the
 * rows are ordered oldest season first (their order otherwise kept), so a map built by writing each
 * row in turn ends with the newest season's.
 */
export function rehomeLeagueRows<T extends object>(
  rows: readonly T[],
  index: LeagueChainIndex,
  opts: { field?: keyof T & string; oldestFirst?: boolean } = {},
): T[] {
  const field = (opts.field ?? "league_id") as keyof T;
  const aged = rows.map((row, i) => {
    const stored = row[field] == null ? "" : String(row[field]);
    const current = stored ? index.currentOf.get(stored) : undefined;
    return {
      row: current && current !== stored ? { ...row, [field]: current } as T : row,
      age: stored ? index.rank.get(stored) ?? -1 : -1,
      i,
    };
  });
  if (opts.oldestFirst) aged.sort((a, b) => a.age - b.age || a.i - b.i);
  return aged.map((a) => a.row);
}

/** Leagues in the list that renewed from a season the app knows: the chain has more than one season. */
export function renewedLeagues(index: LeagueChainIndex): LeagueChainEntry[] {
  return [...index.leagues.values()].filter((e) => e.members.length > 1);
}
