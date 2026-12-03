// ============================================================
// League check: one league's public record, read from Sleeper — SERVER-ONLY
// (site revamp R12).
// ============================================================
// Everything the grade needs for a league the account may not be in, so none
// of it is in the account's cached record:
//
//   the league, its rosters, users and drafts                       4 calls
//   its earlier seasons (previous_league_id, walked back)        up to 6
//   last season's rosters and drafts (who owned each team then)     2
//   every transaction of this season and last               up to 36
//   one season of lineups: matchups and who played, by week  up to 34
//   the player directory (positions) and the NFL state              2
//
// About 85 calls, every one behind the caller's pacer and the app-wide Sleeper
// budget. Nothing is stored: the browser keeps the answer for the visit.
//
// Trades and pickups are counted from the day the older league read was
// created (its id says when: lib/helpers/leagueCheck.ts sleeperIdTime), which
// is the day its season's transactions began. A leg of transactions Sleeper
// didn't answer is named in `missing`, so a low grade from a half-read record
// isn't shown as the league's.
// ============================================================
import { logger } from "@/lib/logger";
import { SLEEPER_BASE_URL } from "@/lib/constants";
import { isValidNflState } from "@/lib/helpers/season";
import { previousLeagueIdOf } from "@/lib/leagueChain";
import { finishedLineupWeeks } from "@/lib/helpers/owners/lineupMarks";
import { ownerAddsFromRows, ownerTradesFromRows, type OwnerMoveRow } from "@/lib/helpers/owners/ownerMoves";
import { sleeperIdTime, type LeagueCheckFacts } from "@/lib/helpers/leagueCheck";
import type { OwnerLineupWeek } from "@/lib/helpers/owners/ownerBook";
import { loadPositionOf, readLineupWeeks, weekStatsReader, type LineupPacedFetch } from "@/lib/server/lineupWeeks";
import type { SleeperDraft, SleeperLeague, SleeperNFLState, SleeperRoster, SleeperTransaction, SleeperUser } from "@/lib/types";

const log = logger("lib/server/leagueCheck");

/** Seasons walked back to say how long a league has run. */
export const MAX_SEASONS_WALKED = 6;
/** Sleeper files a season's transactions under legs 1 to 18 (the offseason under leg 1). */
const LAST_LEG = 18;
/** A startup draft has more rounds than any rookie draft (hooks/useOwnerBook.ts overviewLeagues). */
const STARTUP_ROUNDS_OVER = 6;
/** Lineup weeks read at once (each is a matchups call and a shared stats call, all paced). */
const WEEK_CONCURRENCY = 4;

export type LeagueCheckFailure = "not-found" | "sleeper-down";

interface SeasonLeague { leagueId: string; season: string; previous: string | null }

/** The legs of `league`'s season that can hold a transaction yet. */
export function transactionLegs(league: Pick<SleeperLeague, "season">, nflState: Pick<SleeperNFLState, "season" | "season_type" | "week" | "leg">): number[] {
  // Mid-season: nothing is filed under a leg that hasn't come (one ahead, in case Sleeper has moved on).
  const current = String(league.season) === String(nflState.season) && nflState.season_type === "regular";
  const through = current ? Math.min(LAST_LEG, Math.max(1, Number(nflState.leg ?? nflState.week ?? 1)) + 1) : LAST_LEG;
  return Array.from({ length: through }, (_, i) => i + 1);
}

/** One season's completed transactions as the owner book's rows, filed under `asLeagueId`. `failed` = legs unread. */
async function seasonMoves(leagueId: string, asLeagueId: string, legs: readonly number[], paced: LineupPacedFetch): Promise<{ rows: OwnerMoveRow[]; failed: number; first: number | null }> {
  const lists = await Promise.all(legs.map((leg) => paced<SleeperTransaction[]>(`${SLEEPER_BASE_URL}/league/${leagueId}/transactions/${leg}`)));
  const rows: OwnerMoveRow[] = [];
  let failed = 0;
  let first: number | null = null;
  for (const list of lists) {
    if (!Array.isArray(list)) { failed++; continue; }
    for (const tx of list) {
      if (!tx || tx.status !== "complete") continue;
      const created = Number(tx.created) || 0;
      if (created > 0) first = first == null ? created : Math.min(first, created);
      if (tx.type !== "trade" && tx.type !== "waiver" && tx.type !== "free_agent") continue;
      rows.push({
        transaction_id: String(tx.transaction_id), league_id: asLeagueId, created,
        updated: Number(tx.status_updated) || null,
        rosters: Array.isArray(tx.roster_ids) ? tx.roster_ids.map(Number) : [],
        adds: tx.adds ?? null, drops: tx.drops ?? null,
        picks: Array.isArray(tx.draft_picks) ? tx.draft_picks.map((p) => ({
          season: String(p.season), round: Number(p.round), roster_id: Number(p.roster_id), owner_id: Number(p.owner_id), previous_owner_id: Number(p.previous_owner_id),
        })) : [],
        creator: tx.creator ? String(tx.creator) : null, status: tx.status, type: tx.type,
      });
    }
  }
  return { rows, failed, first };
}

const startupEndOf = (drafts: readonly SleeperDraft[] | null): number => {
  let end = 0;
  for (const d of drafts ?? []) {
    const rounds = Number(d.settings?.rounds ?? d.rounds ?? 0);
    if (rounds > STARTUP_ROUNDS_OVER) end = Math.max(end, Number(d.last_picked ?? d.start_time ?? 0));
  }
  return end;
};

export async function readLeagueCheckFacts(input: { leagueId: string; paced: LineupPacedFetch; now?: number }): Promise<LeagueCheckFacts | { failure: LeagueCheckFailure }> {
  const { leagueId, paced } = input;
  const readAt = input.now ?? Date.now();
  const base = `${SLEEPER_BASE_URL}/league`;
  const [league, nflState] = await Promise.all([
    paced<SleeperLeague>(`${base}/${leagueId}`),
    paced<SleeperNFLState>(`${SLEEPER_BASE_URL}/state/nfl`),
  ]);
  if (!isValidNflState(nflState)) return { failure: "sleeper-down" };
  // Sleeper answers an id it doesn't know with nothing; the NFL state came back, so Sleeper itself is up.
  if (!league || typeof league !== "object" || String(league.league_id ?? "") !== leagueId) return { failure: "not-found" };

  // ── The league's seasons, newest first ──
  const seasons: SeasonLeague[] = [{ leagueId, season: String(league.season), previous: previousLeagueIdOf(league.previous_league_id) }];
  let olderSeasons = false;
  /** Last season's league as Sleeper has it (its slots and playoff start), kept from the walk. */
  let lastLeague: SleeperLeague | null = null;
  const walk = (async () => {
    let previous = seasons[0].previous;
    while (previous) {
      if (seasons.length >= MAX_SEASONS_WALKED || seasons.some((s) => s.leagueId === previous)) { olderSeasons = true; return; }
      const info = await paced<SleeperLeague>(`${base}/${previous}`);
      // Sleeper no longer has the season before: the chain is taken to start where it was last seen.
      if (!info || typeof info.season !== "string") return;
      if (seasons.length === 1) lastLeague = info;
      seasons.push({ leagueId: previous, season: info.season, previous: previousLeagueIdOf(info.previous_league_id) });
      previous = seasons[seasons.length - 1].previous;
    }
  })();

  const missing: string[] = [];
  const lastId = seasons[0].previous;
  const [rosters, users, drafts, lastRosters, lastDrafts] = await Promise.all([
    paced<SleeperRoster[]>(`${base}/${leagueId}/rosters`),
    paced<SleeperUser[]>(`${base}/${leagueId}/users`),
    paced<SleeperDraft[]>(`${base}/${leagueId}/drafts`),
    lastId ? paced<SleeperRoster[]>(`${base}/${lastId}/rosters`) : Promise.resolve(null),
    lastId ? paced<SleeperDraft[]>(`${base}/${lastId}/drafts`) : Promise.resolve(null),
  ]);
  if (!Array.isArray(rosters) || !rosters.length) return { failure: "sleeper-down" };
  if (!Array.isArray(users)) missing.push("the owners' names");
  await walk;
  const last = seasons[1] ?? null;
  const hasLastRosters = Array.isArray(lastRosters) && lastRosters.length > 0;
  if (last && !hasLastRosters) missing.push("last season's owners");

  // ── Trades and pickups: this season's league and last season's, under this league's id ──
  const [now, before] = await Promise.all([
    seasonMoves(leagueId, leagueId, transactionLegs(league, nflState), paced),
    last ? seasonMoves(last.leagueId, leagueId, transactionLegs({ season: last.season }, nflState), paced) : Promise.resolve(null),
  ]);
  if (now.failed) missing.push(`${now.failed} week${now.failed === 1 ? "" : "s"} of ${league.season} trades and pickups`);
  if (before?.failed) missing.push(`${before.failed} week${before.failed === 1 ? "" : "s"} of ${last?.season} trades and pickups`);
  const rows = [...(before?.rows ?? []), ...now.rows];

  const startupEnd = Math.max(startupEndOf(Array.isArray(drafts) ? drafts : null), startupEndOf(Array.isArray(lastDrafts) ? lastDrafts : null));
  // The record begins the day the oldest league read was created. An id that can't be read as a time (it always
  // can; a guard) falls back to that league's first transaction.
  const oldest = last ?? seasons[0];
  const recordFrom = sleeperIdTime(oldest.leagueId) ?? (last ? before?.first : now.first) ?? readAt;

  // ── Lineups: the newest season with finished weeks ──
  const lineupWeeks: OwnerLineupWeek[] = [];
  let lineupSeason: string | null = null;
  let source: { league: Pick<SleeperLeague, "league_id" | "season" | "roster_positions" | "settings">; rosters: SleeperRoster[] } = { league, rosters };
  let weeks = finishedLineupWeeks(league, nflState);
  // None finished yet (a league renewed for a season not yet played): last season's, whose slots and playoff
  // start are in its own league object.
  const seasonBefore = lastLeague as SleeperLeague | null;
  if (!weeks.length && seasonBefore && hasLastRosters) {
    source = { league: seasonBefore, rosters: lastRosters as SleeperRoster[] };
    weeks = finishedLineupWeeks(seasonBefore, nflState);
  }
  if (weeks.length) {
    const positionOf = await loadPositionOf(paced);
    if (!positionOf) {
      missing.push("the lineups (Sleeper's player list didn't load)");
    } else {
      const read = await readLineupWeeks({
        league: source.league, weeks, rosters: source.rosters, paced, weekStats: weekStatsReader(paced), positionOf, concurrency: WEEK_CONCURRENCY,
      });
      lineupSeason = String(source.league.season);
      for (const w of read.weeks) lineupWeeks.push({ leagueId, season: lineupSeason, week: w.week, marks: w.marks });
      if (read.unread) missing.push(`${read.unread} week${read.unread === 1 ? "" : "s"} of ${lineupSeason} lineups`);
    }
  }
  if (missing.length) log.warn("league check read with gaps", { leagueId, missing });

  const userList = Array.isArray(users) ? users : [];
  return {
    league,
    seasons: seasons.map(({ leagueId: id, season }) => ({ leagueId: id, season })),
    olderSeasons,
    rosters: rosters.map((r) => ({ rosterId: Number(r.roster_id), ownerId: r.owner_id ? String(r.owner_id) : null, coOwners: (r.co_owners ?? []).map(String) })),
    users: userList.map((u) => ({ userId: String(u.user_id), name: u.display_name || u.username || `Owner ${u.user_id}`, avatar: u.avatar ?? null, commissioner: u.is_owner === true })),
    previousOwners: hasLastRosters
      ? Object.fromEntries((lastRosters as SleeperRoster[]).map((r) => [String(r.roster_id), r.owner_id ? String(r.owner_id) : null]))
      : null,
    startupEnd,
    recordFrom,
    trades: ownerTradesFromRows(rows),
    // The players a pickup brought aren't read here (only needs are): leave them out of the answer.
    adds: ownerAddsFromRows(rows).map(({ leagueId: id, at, rosterId }) => ({ leagueId: id, at, rosterId })),
    lineupWeeks,
    lineupSeason,
    missing,
    readAt,
  };
}
