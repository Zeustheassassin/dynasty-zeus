// ============================================================
// Sleeper API client
// ============================================================
// Single chokepoint for every Sleeper HTTP call.
//
// Routes through `/api/sleeper/*` proxies (server-side Next.js
// Data Cache via `next: { revalidate }`) and adds a per-browser
// localStorage TTL cache via `cachedFetch`. Repeat hub switches
// inside the TTL window never hit the network.
//
// All functions are async and return typed results. `get*`
// functions throw on non-OK responses; `getOrNull*` swallow errors
// and return null / [] so callers can short-circuit cleanly.
//
// Every network request (never a cache hit) waits its turn in ONE
// browser-wide queue, `sleeperRequestQueue` — at most
// SLEEPER_BROWSER_MAX_IN_FLIGHT open, SLEEPER_BROWSER_BURST back to
// back, then SLEEPER_BROWSER_PER_SEC a second — and a 429 pauses the
// whole queue for its Retry-After. So the League Overview poll,
// Roster Overview's Refresh, Leaguemates and Draft History share
// one budget instead of racing each other into the server's per-IP
// Sleeper bucket (SLEEPER_PROXY_RPM_PER_IP).
//
// Live drafts: pass `bypassCache: true` to `getDraftPicks` so an
// in-progress draft never serves stale picks from localStorage.
//
// Usage:
//   import { sleeperApi } from "@/lib/sleeperApi";
//   const user = await sleeperApi.getUserByUsername("john_doe");
// ============================================================

import { cachedFetch, fetchJson } from "./clientFetch";
import { createRequestQueue } from "./requestQueue";
import {
  SLEEPER_BASE_URL,
  SLEEPER_PROJECTIONS_BASE,
  SLEEPER_BROWSER_MAX_IN_FLIGHT,
  SLEEPER_BROWSER_BURST,
  SLEEPER_BROWSER_PER_SEC,
  SLEEPER_LEAGUE_ROSTERS_CLIENT_TTL_MS,
} from "./constants";
import { logger } from "./logger";
import { ROOKIE_ADP_QUERY } from "./helpers/rookiePool";

const log = logger("lib/sleeperApi");

/** The one queue every Sleeper request from this tab goes through. Exported for tests and for
 *  poking at `stats()` from the console; callers go through `sleeperApi`, never this directly. */
export const sleeperRequestQueue = createRequestQueue({
  maxInFlight: SLEEPER_BROWSER_MAX_IN_FLIGHT,
  burst: SLEEPER_BROWSER_BURST,
  refillPerSec: SLEEPER_BROWSER_PER_SEC,
});
import type {
  SleeperUser,
  SleeperLeague,
  SleeperRoster,
  SleeperMatchup,
  SleeperTransaction,
  SleeperDraft,
  SleeperDraftPick,
  SleeperTradedPick,
} from "./types";

import type { BracketMatch } from "./helpers/money/payouts";

// Proxy base — all routes mounted under app/api/sleeper/**
const PROXY_BASE = "/api/sleeper";

// ── Client-side TTLs (ms) ────────────────────────────────────
// These pair with the server-side `SLEEPER_*_REVALIDATE_S`
// constants in lib/constants.ts. The client TTL should always
// be ≤ the server revalidate window to avoid serving data the
// server has already discarded.
const TTL = {
  user:               3_600_000, //  60m  (server: 3600s)
  userLeagues:          600_000, //  10m  (server: 1800s)
  leagueRosters: SLEEPER_LEAGUE_ROSTERS_CLIENT_TTL_MS, // 3m (server: 300s)
  leagueMatchups:        60_000, //   1m  (server:  300s)
  leagueTransactions:   480_000, //   8m  (server:  900s)
  leagueTradedPicks:    600_000, //  10m  (server: 1800s)
  leagueDrafts:       1_800_000, //  30m  (server: 3600s)
  draftPicks:            30_000, //  30s  (server:   60s)
  draftTradedPicks:      30_000, //  30s  (server:   60s)
  leagueUsers:          600_000, //  10m  (server: 1800s)
  leagueInfo:         1_800_000, //  30m  (server: 3600s)
} as const;

// ---------------------------------------------------------------------------
// Internal helpers — wrap cachedFetch with the existing throw / null-on-error
// contracts so callers don't need to change error-handling shape.
// ---------------------------------------------------------------------------
async function cachedGet<T>(url: string, ttlMs: number, bypass?: boolean): Promise<T> {
  // When bypassing, append ?bypass=1 so the server proxy uses cache: 'no-store',
  // but keep the unsuffixed URL as the cacheKey so the fresh result populates
  // the same localStorage slot a non-bypass call would read from.
  const fetchUrl = bypass ? appendBypassParam(url) : url;
  return cachedFetch<T>(fetchUrl, { ttlMs, bypass, cacheKey: url, queue: sleeperRequestQueue });
}

async function cachedGetOrNull<T>(url: string, ttlMs: number, bypass?: boolean): Promise<T | null> {
  const fetchUrl = bypass ? appendBypassParam(url) : url;
  try {
    return await cachedFetch<T>(fetchUrl, { ttlMs, bypass, cacheKey: url, queue: sleeperRequestQueue });
  } catch (err) {
    // Callers of the getOrNull* functions treat this as "nothing yet" (empty array / null),
    // not an error — but that made a 429 or a genuine outage invisible (Sept 21 audit finding
    // #5). Logging here doesn't change the return contract, just makes failures observable.
    log.warn("request failed — returning null", { url, err: String(err) });
    return null;
  }
}

function appendBypassParam(url: string): string {
  return url.includes('?') ? `${url}&bypass=1` : `${url}?bypass=1`;
}

// ===========================================================================
// USER endpoints
// ===========================================================================

/** Fetch a Sleeper user by username. */
async function getUserByUsername(username: string): Promise<SleeperUser> {
  return cachedGet<SleeperUser>(
    `${PROXY_BASE}/user/${encodeURIComponent(username)}`,
    TTL.user,
  );
}

/** Fetch a Sleeper user by user_id. Sleeper accepts either username or user_id at the same path. */
async function getUserById(userId: string): Promise<SleeperUser | null> {
  return cachedGetOrNull<SleeperUser>(
    `${PROXY_BASE}/user/${encodeURIComponent(userId)}`,
    TTL.user,
  );
}

// ===========================================================================
// LEAGUE endpoints
// ===========================================================================

/** Fetch all leagues for a user in a given NFL season year. */
async function getUserLeagues(userId: string, year: string): Promise<SleeperLeague[]> {
  return cachedGet<SleeperLeague[]>(
    `${PROXY_BASE}/user-leagues/${encodeURIComponent(userId)}/${encodeURIComponent(year)}`,
    TTL.userLeagues,
  );
}

// ===========================================================================
// ROSTER endpoints
// ===========================================================================

/** Fetch all rosters in a league. Pass `bypass: true` to skip both client and server caches. */
async function getLeagueRosters(leagueId: string, bypass?: boolean): Promise<SleeperRoster[]> {
  return cachedGet<SleeperRoster[]>(
    `${PROXY_BASE}/league/${encodeURIComponent(leagueId)}/rosters`,
    TTL.leagueRosters,
    bypass,
  );
}

/** Fetch the league user list (display names, avatars, metadata). Returns [] on any error. */
async function getLeagueUsers(leagueId: string, bypass?: boolean): Promise<SleeperUser[]> {
  const result = await cachedGetOrNull<SleeperUser[]>(
    `${PROXY_BASE}/league/${encodeURIComponent(leagueId)}/users`,
    TTL.leagueUsers,
    bypass,
  );
  return result ?? [];
}

/**
 * Fetch the single-league info object (settings, previous_league_id, etc.).
 * Returns null on upstream error or unknown league_id — callers walking the
 * previous_league_id chain rely on null to terminate the loop.
 */
async function getLeagueInfo(leagueId: string): Promise<SleeperLeague | null> {
  return cachedGetOrNull<SleeperLeague>(
    `${PROXY_BASE}/league/${encodeURIComponent(leagueId)}`,
    TTL.leagueInfo,
  );
}

/**
 * A bracket read. It always goes to Sleeper itself (the proxy's `?bypass=1`), never to the server's saved copy
 * (2026-12-23). That copy is handed out as it is and refreshed afterwards, so the first read after a quiet stretch got
 * the bracket as it stood at the read before: opened on a Wednesday, the app had Sunday's bracket, round one not
 * settled and the next round's teams not written in, and a team that had won its first game read as in no game. A
 * bracket changes a few times a season at moments that matter, so it isn't worth a saved copy; this browser's own
 * copy (TTL.leagueInfo) still keeps hub switches off the network. `fresh` skips that one too.
 */
async function bracketGetOrNull(url: string, fresh?: boolean): Promise<BracketMatch[] | null> {
  try {
    return await cachedFetch<BracketMatch[]>(appendBypassParam(url), {
      ttlMs: TTL.leagueInfo, bypass: fresh, cacheKey: url, queue: sleeperRequestQueue,
    });
  } catch (err) {
    log.warn("request failed — returning null", { url, err: String(err) });
    return null;
  }
}

/**
 * Fetch a league's playoff bracket (each match's winner, loser and the final place it decided). Null on any error.
 * Read for a finished season's final standings (lib/helpers/money/payouts.ts) and, in a league's playoffs, for where
 * every team stands (lib/helpers/playoffBracket.ts). `fresh`: not this browser's copy either.
 */
async function getLeagueWinnersBracket(leagueId: string, fresh?: boolean): Promise<BracketMatch[] | null> {
  return bracketGetOrNull(`${PROXY_BASE}/league/${encodeURIComponent(leagueId)}/winners-bracket`, fresh);
}

/** Fetch a league's losers bracket (the winners bracket's shape). Null on any error. Read only where it counts
 *  (AppSettings.losersBracketLeagues). `fresh`: not this browser's copy either. */
async function getLeagueLosersBracket(leagueId: string, fresh?: boolean): Promise<BracketMatch[] | null> {
  return bracketGetOrNull(`${PROXY_BASE}/league/${encodeURIComponent(leagueId)}/losers-bracket`, fresh);
}

// ===========================================================================
// MATCHUP endpoints
// ===========================================================================

/** Fetch all matchups for a given week (1-22). Pass `bypass: true` for live
 *  scoring — it skips both the browser TTL cache and the proxy's 5-minute server cache. */
async function getLeagueMatchups(leagueId: string, week: number, bypass?: boolean): Promise<SleeperMatchup[]> {
  return cachedGet<SleeperMatchup[]>(
    `${PROXY_BASE}/league/${encodeURIComponent(leagueId)}/matchups/${week}`,
    TTL.leagueMatchups,
    bypass,
  );
}

// ===========================================================================
// TRANSACTION endpoints
// ===========================================================================

/** Fetch transactions for a single week. Returns [] on any error. */
async function getLeagueTransactions(
  leagueId: string,
  week: number,
  bypass?: boolean,
): Promise<SleeperTransaction[]> {
  const result = await cachedGetOrNull<SleeperTransaction[]>(
    `${PROXY_BASE}/league/${encodeURIComponent(leagueId)}/transactions/${week}`,
    TTL.leagueTransactions,
    bypass,
  );
  return result ?? [];
}

/** Convenience: fetch multiple weeks of transactions in parallel. */
async function getLeagueTransactionsMultiWeek(
  leagueId: string,
  weeks: number[],
  bypass?: boolean,
): Promise<SleeperTransaction[]> {
  const results = await Promise.all(weeks.map((w) => getLeagueTransactions(leagueId, w, bypass)));
  return results.flat();
}

/** A league's completed trades from the last RECENT_TRADE_WINDOW_DAYS days, across every
 *  transaction leg that window reaches (the server picks the legs from /state/nfl) — one request
 *  per league instead of one per leg. Throws on failure rather than returning [], so a caller can
 *  tell a league that failed to load from one with no trades. */
async function getLeagueRecentTrades(leagueId: string, bypass?: boolean): Promise<SleeperTransaction[]> {
  return cachedGet<SleeperTransaction[]>(
    `${PROXY_BASE}/league/${encodeURIComponent(leagueId)}/trades`,
    TTL.leagueTransactions,
    bypass,
  );
}

// ===========================================================================
// TRADED PICKS endpoints
// ===========================================================================

/** Fetch all traded picks in a league (past + future). */
async function getLeagueTradedPicks(leagueId: string, bypass?: boolean): Promise<SleeperTradedPick[]> {
  const result = await cachedGetOrNull<SleeperTradedPick[]>(
    `${PROXY_BASE}/league/${encodeURIComponent(leagueId)}/traded-picks`,
    TTL.leagueTradedPicks,
    bypass,
  );
  return result ?? [];
}

// ===========================================================================
// DRAFT endpoints
// ===========================================================================

/** Fetch all drafts associated with a league. */
async function getLeagueDrafts(leagueId: string, bypass?: boolean): Promise<SleeperDraft[]> {
  const result = await cachedGetOrNull<SleeperDraft[]>(
    `${PROXY_BASE}/league/${encodeURIComponent(leagueId)}/drafts`,
    TTL.leagueDrafts,
    bypass,
  );
  return result ?? [];
}

/**
 * Fetch all picks made in a draft.
 * Pass `bypassCache: true` for an in-progress draft so picks always
 * come from Sleeper (the server's 60s copy is skipped too since 2026-11-28).
 */
async function getDraftPicks(
  draftId: string,
  bypassCache = false,
): Promise<SleeperDraftPick[]> {
  try {
    return await cachedGet<SleeperDraftPick[]>(
      `${PROXY_BASE}/draft/${encodeURIComponent(draftId)}/picks`,
      TTL.draftPicks,
      bypassCache,
    );
  } catch {
    return [];
  }
}

/**
 * Every draft a user is in for one season (All My Drafts), straight from Sleeper (`?bypass=1`):
 * status, last pick time, order and settings for each. Not kept in the browser: the tab asks every
 * 2 minutes and wants Sleeper's answer each time. Throws on failure, so a failed check can't read as
 * "no drafts".
 */
async function getUserDrafts(userId: string, season: string): Promise<SleeperDraft[]> {
  return fetchJson<SleeperDraft[]>(
    appendBypassParam(`${PROXY_BASE}/user-drafts/${encodeURIComponent(userId)}/${encodeURIComponent(season)}`),
    { queue: sleeperRequestQueue },
  );
}

/**
 * A draft's picks straight from Sleeper (`?bypass=1`), not kept in the browser: All My Drafts holds
 * them itself against the draft's last pick time and asks again only when that moves (36 drafts'
 * picks in localStorage would be ~700 KB of copies nobody reads). Throws on failure, unlike
 * getDraftPicks, so a failed fetch is retried instead of held as "no picks".
 */
async function getDraftPicksFresh(draftId: string): Promise<SleeperDraftPick[]> {
  return fetchJson<SleeperDraftPick[]>(
    appendBypassParam(`${PROXY_BASE}/draft/${encodeURIComponent(draftId)}/picks`),
    { queue: sleeperRequestQueue },
  );
}

/**
 * The picks traded within one draft (`/draft/{id}/traded_picks`): a startup draft's own trades. The league's traded
 * picks hold a season's rookie-draft trades, so in a league that has a startup and a rookie draft in the same season
 * they don't hold the startup's (startup draft plan S1, 2026-12-09: on three of the user's startups the league's list
 * placed 254 of 360 picks right, the draft's own 360 of 360). `bypass` for a draft under way. Throws on failure, so a
 * failed read is tried again rather than held as "no trades".
 */
async function getDraftTradedPicks(draftId: string, bypass?: boolean): Promise<SleeperTradedPick[]> {
  const result = await cachedGet<SleeperTradedPick[]>(
    `${PROXY_BASE}/draft/${encodeURIComponent(draftId)}/traded-picks`,
    TTL.draftTradedPicks,
    bypass,
  );
  return Array.isArray(result) ? result : [];
}

// ===========================================================================
// ADP — outlier (no /api/sleeper/* proxy)
// ===========================================================================
// getRookieBoardADP is not part of the Phase M proxy set: Sleeper's projections
// endpoint lives at a different host path and is hit on a separate cadence. It
// keeps the direct-to-Sleeper fetch and stays outside the browser cache layer.
// (The player map + NFL state are served by the shared `/api/players` proxy.)

// This bypasses the proxy + browser cache, so it is one of the flakiest call
// paths. fetchJson retries a transient blip (network error, 5xx) so a hub
// switch doesn't hard-fail, and still waits its turn in sleeperRequestQueue
// like every other Sleeper call. Retries only fire on failure — successful
// requests (the norm) cost nothing extra.
async function getOrNull<T>(url: string): Promise<T | null> {
  try {
    return await fetchJson<T>(url, { queue: sleeperRequestQueue });
  } catch {
    return null;
  }
}

/**
 * Fetch Sleeper's dynasty ADP list for a given season year: every player it
 * has a dynasty ADP for, veterans too. The rookie market pool keeps only the
 * class's rookies (lib/helpers/rookiePool.ts).
 */
async function getRookieBoardADP(year: string): Promise<Record<string, unknown>[]> {
  const url = `${SLEEPER_PROJECTIONS_BASE}/${encodeURIComponent(year)}${ROOKIE_ADP_QUERY}`;
  const result = await getOrNull<Record<string, unknown>[]>(url);
  return result ?? [];
}

/**
 * Sleeper's season totals for every player (`/stats/nfl/regular/{season}`: about 1.2 MB, Sleeper's own stat keys and
 * `gp`), straight from Sleeper like the ADP list above: read once for a saved startup's grade a season on
 * (startup draft plan S8). Empty when it can't be read.
 */
async function getSeasonStats(season: string): Promise<Record<string, Record<string, number | null> | null>> {
  const url = `${SLEEPER_BASE_URL}/stats/nfl/regular/${encodeURIComponent(season)}`;
  const result = await getOrNull<Record<string, Record<string, number | null> | null>>(url);
  return result && typeof result === "object" && !Array.isArray(result) ? result : {};
}

// ===========================================================================
// Exported API object
// ===========================================================================

export const sleeperApi = {
  getUserByUsername,
  getUserById,
  getUserLeagues,
  getLeagueRosters,
  getLeagueUsers,
  getLeagueInfo,
  getLeagueWinnersBracket,
  getLeagueLosersBracket,
  getLeagueMatchups,
  getLeagueTransactions,
  getLeagueTransactionsMultiWeek,
  getLeagueRecentTrades,
  getLeagueTradedPicks,
  getLeagueDrafts,
  getDraftPicks,
  getUserDrafts,
  getDraftPicksFresh,
  getDraftTradedPicks,
  getRookieBoardADP,
  getSeasonStats,
} as const;
