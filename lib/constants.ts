// ============================================================
// DynastyZeus — centralized external API URLs and app-wide
// configuration constants.
//
// All external base URLs and TTL values live here so that a
// provider change or timeout tweak is a one-line edit.
// ============================================================

// ── Sleeper ──────────────────────────────────────────────────
export const SLEEPER_BASE_URL = "https://api.sleeper.app/v1";

/** Sleeper projections (ADP / weekly) live at the host root, NOT under /v1. */
export const SLEEPER_PROJECTIONS_BASE = "https://api.sleeper.app/projections/nfl";

// ── FantasyCalc ───────────────────────────────────────────────
export const FANTASYCALC_BASE_URL = "https://api.fantasycalc.com";

// ── FantasyPros ───────────────────────────────────────────────
export const FANTASYPROS_BASE_URL = "https://www.fantasypros.com";

// ── numberFire (FanDuel Research GraphQL) ─────────────────────
export const NUMBERFIRE_GQL_URL = "https://fdresearch-api.fanduel.com/graphql";

// ── ESPN Fantasy (public, unauthenticated leaguedefaults endpoint) ─────
export const ESPN_FANTASY_BASE_URL = "https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons";

// ── ESPN Scoreboard (public, unauthenticated live game status) ────────
export const ESPN_SCOREBOARD_BASE_URL = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard";

/** ESPN public NFL injury report (Out / Doubtful / Questionable / IR / Active per player). */
export const ESPN_INJURIES_URL = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/injuries";

/** ESPN public core API for the NFL — per-athlete injury records (type, side, return date, news). */
export const ESPN_CORE_NFL_URL = "https://sports.core.api.espn.com/v2/sports/football/leagues/nfl";

// ── Google Sheets (crowdsourced rookie board) ─────────────────
// This URL is a published CSV export — safe to store in code (not a secret).
// If the sheet is re-published or moved, update here only.
export const ROOKIE_BOARD_SHEET_URL =
  "https://docs.google.com/spreadsheets/d/e/2PACX-1vROmAn0k3A92okpYE7UeelIy0vYUMY0NFAGHrI52V68Zm8ff9aruDXB1E6u0hRNr2EHgr54_D7gMBti/pub?output=csv";

// ── Cache TTLs (milliseconds) ─────────────────────────────────
/** FantasyCalc dynasty values — updated at most once per day */
export const FC_VALUES_TTL_MS = 24 * 60 * 60 * 1000;

/** Upstream timeout for a FantasyCalc values fetch (ms) — it normally answers in under a second */
export const FC_FETCH_TIMEOUT_MS = 8_000;

/** A FantasyCalc payload with fewer valued entries than this is treated as an upstream failure
 *  (real payloads carry 200-450) so a truncated / error body is never cached or served as data */
export const FC_MIN_VALID_ENTRIES = 50;

/** Client-side TTL for the shared FantasyCalc values store (lib/fcValuesStore.ts). The server
 *  already caches for 24h (FC_VALUES_TTL_MS) — this only coalesces the burst of near-simultaneous
 *  requests a single page load produces across hooks that all want the same (numQbs, isDynasty)
 *  key, not to track upstream freshness. */
export const FC_VALUES_CLIENT_TTL_MS = 10 * 60_000;

/** Timeout for the client fetching /api/fc-values (lib/fcValuesStore.ts). */
export const FC_VALUES_CLIENT_TIMEOUT_MS = 10_000;

/** The browser keeps Sleeper's player map (injury designations included) for up to a day; past
 *  this age it is re-pulled from /api/players in the background, both on load and while the app
 *  stays open. The CDN copy behind that route is at most ~6 min old (PLAYERS_CDN_* below), so
 *  Roster Overview's IR-Eligible / IR Stale and the injury report trail Sleeper by ~20 min at worst
 *  without a manual refresh. */
export const PLAYERS_BACKGROUND_REFRESH_MS = 15 * 60 * 1000;

/** Roster Overview's Refresh skips every roster cache and re-pulls Sleeper's whole player map
 *  (?fresh=1). A second click inside this gap just re-reads what the first one fetched, so a few
 *  impatient clicks can't turn into repeated 50-league bypass bursts. */
export const ROSTER_OVERVIEW_FRESH_GAP_MS = 60_000;

/** Sleeper weekly stats — completed weeks never change; 7-day TTL is conservative */
export const SLEEPER_STATS_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Sleeper's per-week projections (/api/projections/sleeper-week) — re-read hourly so injury news
 *  (a player ruled out, a return date moving) reaches the season simulator the same day. The
 *  browser keeps its copy for the same hour. */
export const SLEEPER_WEEKLY_PROJECTIONS_TTL_MS = 60 * 60 * 1000;

/** How old a league's current-week matchups (live scores) can get before a Season Simulator visit
 *  re-fetches them — the sim counts games already played this week at their real points. Run All
 *  Sims always re-fetches them for each league it saves. */
export const LIVE_WEEK_MATCHUPS_MAX_AGE_MS = 5 * 60 * 1000;

// ── Cache TTLs (seconds, for Next.js revalidate) ──────────────
/** Sleeper NFL state — refreshed every hour */
export const NFL_STATE_REVALIDATE_S = 3600;

/** Sleeper player map — refreshed every 24 hours */
export const PLAYERS_REVALIDATE_S = 86400;

/** /api/players CDN window. Sleeper's raw map is too big for the Data Cache, so this header is the
 *  only cache: a copy is served fresh for 5 min, then stale for at most 1 more while it revalidates
 *  (was an hour, which left sparse traffic always a visit behind). Sleeper asks for /players/nfl
 *  at most daily; this holds it to ~1 call per 5-6 min site-wide while anyone is active. */
export const PLAYERS_CDN_MAX_AGE_S = 300;
export const PLAYERS_CDN_STALE_S = 60;

/** /api/players/rookies CDN window (the Sleeper link, migration 110): Sleeper adds a class's rookies
 *  over weeks, so an hour-old list is fine; Scouting → Sleeper Links → Re-check reads it fresh. */
export const ROOKIES_CDN_MAX_AGE_S = 3600;
export const ROOKIES_CDN_STALE_S = 600;

// ── Sleeper proxy revalidate windows (seconds) ────────────────
// Server-side Next.js Data Cache TTLs for `/api/sleeper/*` routes.
// Client-side TTLs (used with cachedFetch) live in lib/sleeperApi.ts
// alongside the call sites in Stage M3.
/** username → user_id mapping rarely changes */
export const SLEEPER_USER_REVALIDATE_S = 3600;
/** league list updates at draft / season change */
export const SLEEPER_USER_LEAGUES_REVALIDATE_S = 1800;
/** rosters change on trades / waivers / IR moves — 5m (browser: 3m) keeps Roster Overview and the
 *  injury report close behind Sleeper; Refresh bypasses both */
export const SLEEPER_LEAGUE_ROSTERS_REVALIDATE_S = 300;
/** The browser's TTL on those rosters (lib/sleeperApi.ts). */
export const SLEEPER_LEAGUE_ROSTERS_CLIENT_TTL_MS = 180_000;
/** Oldest a cached roster can be on screen: the browser copy (3m) of a server copy (5m). A To-Do
 *  item marked Done is re-checked only against rosters fetched at least this long after the click,
 *  or by a Refresh that skipped both caches. The server copy is stale-while-revalidate, so the first
 *  read after a long quiet spell can be older still; the re-check flag says to Refresh. */
export const ROSTER_DATA_MAX_AGE_MS = SLEEPER_LEAGUE_ROSTERS_CLIENT_TTL_MS + SLEEPER_LEAGUE_ROSTERS_REVALIDATE_S * 1000;
/** matchups update live during games — keep short for in-game freshness */
export const SLEEPER_LEAGUE_MATCHUPS_REVALIDATE_S = 300;
/** transactions for a given week — 15m is fine in offseason; consider lowering during regular-season game days */
export const SLEEPER_LEAGUE_TRANSACTIONS_REVALIDATE_S = 900;
/** Lookback for /api/sleeper/league/[leagueId]/trades — the "past 30 days" every recent-trade view
 *  (Trade Log, leaguemate + cross-league trade intel) counts over. */
export const RECENT_TRADE_WINDOW_DAYS = 30;
/** Alerts Hub Trades tab: the newest this many trades from the last RECENT_TRADE_WINDOW_DAYS. Read as
 *  its own window so in-season waiver volume can't push trades off it (hooks/leagueTransactionsFetch.ts). */
export const ALERTS_HUB_TRADE_LIMIT = 100;
/** Alerts Hub Waivers tab + drop alerts: the newest this many non-trade moves. */
export const ALERTS_HUB_MOVE_LIMIT = 200;
/** traded picks (past + future) */
export const SLEEPER_LEAGUE_TRADED_PICKS_REVALIDATE_S = 1800;
/** drafts associated with a league */
export const SLEEPER_LEAGUE_DRAFTS_REVALIDATE_S = 3600;
/** picks made in a draft — live drafts bypass both caches (?bypass=1) */
export const SLEEPER_DRAFT_PICKS_REVALIDATE_S = 60;
/** every draft a user is in for a season (All My Drafts) — its 2-minute check bypasses this */
export const SLEEPER_USER_DRAFTS_REVALIDATE_S = 60;
/** league users (display names) — rarely change */
export const SLEEPER_LEAGUE_USERS_REVALIDATE_S = 1800;
/** single-league info (settings, previous_league_id) — only changes at season rollover */
export const SLEEPER_LEAGUE_INFO_REVALIDATE_S = 3600;

/** FantasyPros projections — refreshed every hour */
export const FANTASYPROS_REVALIDATE_S = 3600;

/** NFL live scoreboard (kickoff/live/final per game) — changes constantly during games */
export const NFL_SCOREBOARD_REVALIDATE_S = 30;

/** Live per-player stat lines for the Gameday per-stat pace model */
export const NFL_LIVE_STATS_REVALIDATE_S = 30;

/** Crowdsourced rookie board sheet — refreshed every 6 hours */
export const ROOKIE_BOARD_REVALIDATE_S = 21600;

// ── Year / season config ──────────────────────────────────────
/** How many past years of payment tracking to include (0 = current year only, auto-advances each Jan 1) */
export const PAYMENT_YEARS_PAST = 0;

/** How many future years of payment tracking to include (ahead of current year) */
export const PAYMENT_YEARS_FUTURE = 3;

/**
 * Highest `paid_<year>` column currently provisioned in the database.
 * Migration 002 added paid_2030 – paid_2033 on top of paid_2026 – paid_2029
 * from migration 001/006; migration 036 added paid_2034 – paid_2037.
 *
 * CEILING REMINDER — when `currentYear + PAYMENT_YEARS_FUTURE` exceeds this
 * value, add a NEW migration (next free number after 036) adding
 * paid_<next>..paid_<next+3> on BOTH league_management and
 * commissioner_payments (mirror migration 036, bump the years) AND bump this
 * constant. The app logs a console.warn whenever the window touches or passes
 * the ceiling. Use `ADD COLUMN IF NOT EXISTS … BOOLEAN NOT NULL DEFAULT false`
 * so the migration is additive and idempotent.
 *
 * Current ceiling: 2037 → safe through calendar year 2034. Provision the next
 * batch before Jan 1 2035.
 */
export const MAX_PROVISIONED_PAYMENT_YEAR = 2037;

let _paymentCeilingWarned = false;

/**
 * Returns the full range of payment years shown in ManagementHub.
 * Rolling window: [currentYear - PAST, ..., currentYear + FUTURE]
 * This drives both the UI column generation and the DB upsert payload.
 */
export function getPaymentYears(): number[] {
  const current = new Date().getFullYear();
  const years: number[] = [];
  for (let y = current - PAYMENT_YEARS_PAST; y <= current + PAYMENT_YEARS_FUTURE; y++) {
    years.push(y);
  }
  const highestNeeded = current + PAYMENT_YEARS_FUTURE;
  if (highestNeeded >= MAX_PROVISIONED_PAYMENT_YEAR && !_paymentCeilingWarned) {
    _paymentCeilingWarned = true;
    const overflow = highestNeeded > MAX_PROVISIONED_PAYMENT_YEAR;
    console.warn(
      `[dynastyzeus] Payment-year window reached the provisioned ceiling.\n` +
      `  highest column the app will write to: paid_${highestNeeded}\n` +
      `  highest column provisioned in DB:     paid_${MAX_PROVISIONED_PAYMENT_YEAR}\n` +
      (overflow
        ? `  STATUS: OVERFLOW — writes to paid_${highestNeeded} will fail. Add the next payment-year migration NOW.\n`
        : `  STATUS: At ceiling — add a new migration before Jan 1 ${current + 1} to add paid_${MAX_PROVISIONED_PAYMENT_YEAR + 1}..paid_${MAX_PROVISIONED_PAYMENT_YEAR + 4}.\n`) +
      `  See supabase/migrations/036_extend_payment_years_2034_2037.sql for the template (additive ADD COLUMN IF NOT EXISTS) and bump MAX_PROVISIONED_PAYMENT_YEAR in lib/constants.ts.`
    );
  }
  return years;
}

/**
 * Valid year range for rookie draft compilation.
 * Anchored 10 years back; extends 6 years into the future so it
 * never needs updating as long as the code stays maintained.
 */
export function getCompilationYearRange(): { min: number; max: number } {
  const current = new Date().getFullYear();
  return { min: current - 10, max: current + 6 };
}

// ── Positions ─────────────────────────────────────────────────
/** Skill positions shown in the rookie board and projection tables */
export const SKILL_POSITIONS = ["QB", "RB", "WR", "TE"] as const;

// ── Compile-consensus networking ──────────────────────────────
/** Max parallel league expansions during consensus compilation */
export const COMPILE_CONCURRENCY = 15;

/** Max parallel pick fetches (lower to avoid Sleeper rate limits) */
export const COMPILE_PICKS_CONCURRENCY = 8;

/**
 * Trade Finder's cross-league intel (useCrossLeagueMateIntel) profiles every OTHER roster
 * owner in the league, and for each owner fans out across every OTHER dynasty league that
 * owner is in — uncapped, this was owners x leagues x ~5 calls (hundreds at once against a
 * 60/min/route limiter; Sept 21 audit finding #5). Only this many owners are computed per
 * effect pass; the rest stay "missing" and are picked up on the next pass.
 *
 * Raised from 4 (Sept 22 code-review 50-league-scalability finding, Tier 3 #10, folded into
 * Batch 4): this only controls how many owners' cheap getUserLeagues calls fire per pass — the
 * real Sleeper-call burst stays capped by CROSS_LEAGUE_INTEL_LEAGUE_CONCURRENCY below
 * regardless of this number, so raising it doesn't raise the peak burst, just how many owners a
 * normal-sized league (typically <=12 OTHER owners) can finish in a single pass instead of 3
 * sequential ones. Since the queue below is keyed by unique league, a wider owner batch now also
 * makes the dedup MORE effective (more owners sharing the same leagues in one pass), rather than
 * lengthening the queue proportionally the way the old (owner, league) pair queue did.
 */
export const CROSS_LEAGUE_INTEL_OWNER_BATCH = 12;

/**
 * GLOBAL cap (across every owner in the current batch, not per-owner) on how many "other
 * dynasty league" fetches run concurrently. Each one costs 3 Sleeper calls (rosters, recent
 * trades, drafts — 5 before the 2026-10-07 recent-trades route replaced 3 per-leg transaction
 * calls), so this bounds the real burst size the browser fires at once — live
 * testing against a 36-league account with OWNER_BATCH=4 and a naive PER-OWNER cap of 3 still
 * produced 60 concurrent calls (4 owners x 3 leagues x 5 calls) and tripped 429s; capping the
 * flattened queue globally instead keeps the worst-case burst at this number x 3.
 *
 * Sept 22 deferred follow-up #1: that queue now holds UNIQUE LEAGUES, not (owner, league)
 * pairs. The unit this number counts therefore changed, but what it bounds did NOT — a queue
 * item still costs the same Sleeper calls either way, so the peak burst is the same 2 x 3 = 6.
 * The dedup shortens the queue by however much the batch's owners share OTHER leagues with each
 * other, which makes the same cap drain faster; it deliberately does not widen it. Raise this only on
 * real 429 evidence, exactly as before.
 */
export const CROSS_LEAGUE_INTEL_LEAGUE_CONCURRENCY = 2;

/**
 * League Overview (useLeagueOverview) loads every one of the current user's OWN leagues at
 * once, and each league costs 4 concurrent Sleeper calls (rosters, traded picks, drafts,
 * users) — the same unbounded-fan-out shape that caused Batch 5's cross-league-intel 429s
 * (Sept 22 code-review P1 finding #3), just with no per-owner fan-out on top of it. Capping
 * the outer per-league loop keeps the worst-case burst at this number x 4.
 */
export const LEAGUE_OVERVIEW_CONCURRENCY = 3;

/**
 * Gameday Dashboard (useGamedayDashboard) loads rosters + users + matchups for every one of
 * the current user's leagues at once — 3 concurrent Sleeper calls per league — and the live
 * refresh loop re-runs that same fan-out every poll tick during a live slate. Same unbounded
 * shape as LEAGUE_OVERVIEW_CONCURRENCY above (Sept 22 code-review 50-league-scalability
 * finding, Tier 1 #1-2); capping the outer per-league loop keeps the worst-case burst at this
 * number x 3.
 */
export const GAMEDAY_DASHBOARD_CONCURRENCY = 3;

/**
 * OverviewTab's manual "Refresh Rosters" button (handleRefreshAllRosters /
 * refreshAllLeagueRosters) force-bypasses cache for every one of the current user's leagues at
 * once — 4 concurrent Sleeper calls per league, all guaranteed real requests since bypass:true
 * rules out a cache hit. Same unbounded shape as LEAGUE_OVERVIEW_CONCURRENCY above (Sept 22
 * code-review 50-league-scalability finding, Tier 1 #3); capping the outer per-league loop
 * keeps the worst-case burst at this number x 4.
 */
export const OVERVIEW_REFRESH_ROSTERS_CONCURRENCY = 3;

/**
 * Shared cap for the three "look up one target user" fan-outs — Trade Hub (useUserTrades, 4
 * Sleeper calls/league: rosters, recent trades, drafts, users), Shares/Exposure
 * (useUserExposure, 1 call/league: rosters), and Draft Scout (useDraftScout, 1-2 calls/league:
 * drafts, then draft picks if a rookie draft is found) — each previously fanned out across
 * every league the TARGET user (not the viewer) is in, uncapped. Since these scale with a
 * looked-up leaguemate's or opponent's league count rather than the viewer's own, even a
 * small-league viewer can trip this by looking up a whale (Sept 22 code-review 50-league-
 * scalability finding, Tier 1 #4). One shared constant since all three are single-shot,
 * user-triggered lookups (never run concurrently with each other) rather than a repeating
 * background fan-out; 3 keeps the worst case (useUserTrades, this number x 4) well short of the
 * burst sizes already proven safe elsewhere in this file.
 */
export const TARGET_USER_LEAGUE_CONCURRENCY = 3;

/**
 * Two jobs (Sept 22 code-review 50-league-scalability finding, Tier 1 #5, Batch 4): (1) a batch
 * pass where nobody makes progress never changes `crossLeagueMateIntel`, which is the load
 * effect's only dependency that advances it to a new attempt — without an explicit retry timer,
 * those owners would be silently dropped for the rest of the session instead of retried once
 * Sleeper recovers; (2) throttles how soon a still-incomplete owner (one with a persistently
 * failing league) can be re-selected into a batch, so their one bad league doesn't get hammered
 * on every render triggered by OTHER owners' progress.
 */
export const CROSS_LEAGUE_INTEL_RETRY_COOLDOWN_MS = 60_000;

/**
 * Hard ceiling on distinct connected Sleeper users expanded to per compile
 * run. Without this, a caller's own real network (or a fabricated
 * sleeperUserId, prior to the ownership check) can drive the Step 2
 * expansion to thousands of (user, year) pairs — an unbounded sequential
 * crawl against Sleeper's IP-level rate limit. Users beyond the cap are
 * simply not expanded; the compile still runs on the rest.
 */
export const COMPILE_MAX_CONNECTED_USERS = 500;

/**
 * Hard ceiling on distinct leagues scanned for rookie drafts per compile
 * run (Step 3). Same rationale as COMPILE_MAX_CONNECTED_USERS — bounds
 * total Sleeper request volume regardless of how large the underlying
 * network is.
 */
export const COMPILE_MAX_LEAGUES = 4000;

/**
 * Target request rate for the consensus compile, in requests per minute — EVERY Sleeper call it
 * makes (discovery, the player map, and each draft's picks) goes through one createPacer at this.
 *
 * Sleeper's published guidance is to stay under ~1000 calls/minute per IP, and every server job and
 * proxied browser request is assumed to share one IP. Bounded concurrency alone does not enforce a
 * rate (see createPacer in ./sleeperServer) — 15 concurrent calls at 150 ms each is 6000/min. Was 850
 * for discovery with the picks step unpaced (8 at a time, ~1,200-2,400/min); 450 for everything
 * from Stage 2 of the Sleeper call-budget plan (2026-10-10); 360 since Stage 4, the most the global
 * budget lets a background job make (SLEEPER_BUDGET_BACKGROUND_CAP per 10s window), and less while
 * people are using the app. A recent draft class is ~4,000 calls (~2,400 discovery + ~1,650 drafts'
 * picks), ~11 min at this pace — which is why the route's maxDuration is 800s (Vercel Pro) and the
 * compile panel sends one class per request. Browsing during a recent class's compile can push its
 * discovery past COMPILE_DISCOVERY_BUDGET_MS (partial coverage, and it says so) or its picks past
 * COMPILE_PICKS_DEADLINE_MS (the previous compile is kept).
 */
export const COMPILE_TARGET_RPM = 360;

/**
 * Request pace for the league-transactions cron (app/api/cron/league-transactions), in requests
 * per minute — every Sleeper call it makes goes through one createPacer at this rate.
 *
 * Sleeper's ceiling is ~1000/min per IP, and Vercel's egress IPs aren't fixed, so every server job
 * and every proxied browser request is assumed to share one budget. This cron runs every 2h in
 * season and used to fire ~1,130 unpaced calls a run (each user's leagues fetched separately, 4
 * transaction legs each, 42 in flight). Deduped across users and cut to 2 legs it's ~94 leagues x 5
 * calls = ~470 a run (~2.4 min at this pace; the once-a-day 4-leg sweep ~660, ~3.3 min), inside its
 * 270s budget while leaving the rest of the minute's budget for people using the app.
 */
export const LEAGUE_TX_CRON_RPM = 200;

/**
 * Request pace for the weekly simulation-history cron (app/api/cron/simulation-history), in
 * requests per minute. It re-reads every past week's matchups per league, so its volume peaks late
 * season: ~94 leagues x (4 core + 16 matchup calls) = ~1,880 at Week 17 — ~5.2 min at this pace.
 * It runs alone (Tue 09:00 UTC; the transactions cron's 08:00 run is done in ~2.5 min), so it can
 * take more of the minute than LEAGUE_TX_CRON_RPM. 500 in Stage 2; 360 since Stage 4, the most the
 * global budget gives a background job (SLEEPER_BUDGET_BACKGROUND_CAP per 10s window).
 */
export const SIM_HISTORY_CRON_RPM = 360;

/**
 * Wall-clock ceiling for the simulation-history cron to start NEW leagues, in ms. Its maxDuration is
 * 800s (Vercel Pro) since Stage 4 — at 360/min Week 17's ~1,880 calls take ~313s, past the 270s of
 * 300 it had — and this leaves 80s for leagues in flight to finish and write their rows. Room for
 * ~4,000 calls (~200 leagues late season) before late-season runs start reporting
 * leaguesSkippedTimeBudget.
 */
export const SIM_HISTORY_CRON_TIME_BUDGET_MS = 720_000;

/**
 * The browser-wide Sleeper request queue (lib/sleeperApi.ts's `sleeperRequestQueue`, built on
 * lib/requestQueue.ts) every sleeperApi call goes through — one per open tab. Cache hits never
 * touch it. Sized so one tab can't trip the server's shared bucket below by itself: the most it can
 * send in any 60s is BURST + 60 x PER_SEC = 280 < SLEEPER_PROXY_RPM_PER_IP. A second tab (or two
 * people behind one NAT) can, and the 429 that comes back pauses the queue for its Retry-After.
 *
 * What the pace costs on a cold cache at ~50 leagues: the League Overview's ~200 calls land in ~35s
 * (the first 100 at once), Leaguemates' ~450 owner lookups in ~2 min, Draft History's ~550 calls in
 * ~2.5 min. Warm-cache reloads are mostly localStorage hits and stay instant.
 */
export const SLEEPER_BROWSER_MAX_IN_FLIGHT = 6;
export const SLEEPER_BROWSER_BURST = 100;
export const SLEEPER_BROWSER_PER_SEC = 3;

/**
 * One shared rate-limit bucket per client IP for every /api/sleeper/* route (lib/server/
 * sleeperProxy.ts and the trades route), replacing a separate 60/min bucket per route. Per route
 * was the wrong shape at ~50 leagues: one League Overview pass is ~50 calls on each of four routes,
 * so a Refresh plus a poll inside a minute 429'd each other on rosters while other routes sat idle.
 * In-process per warm lambda in production (no Upstash; see lib/rateLimit.ts), like every limit.
 */
export const SLEEPER_PROXY_RPM_PER_IP = 300;
export const SLEEPER_PROXY_RATE_LIMIT_KEY = "sleeper-proxy";

/**
 * Retry-After (seconds) the proxies send when Sleeper itself answers 429 without one. They pass
 * Sleeper's 429 through rather than turning it into a 502, so the browser queue backs off instead of
 * retrying at 200/400ms into a limit that covers the whole server IP.
 */
export const SLEEPER_UPSTREAM_RETRY_AFTER_S = 30;

/**
 * The global Sleeper call budget (lib/server/sleeperBudget.ts, Supabase migration 069): every
 * server-side call that actually reaches Sleeper — a proxy's Data Cache miss or background refresh,
 * the other Sleeper-backed routes, the transactions and simulation-history crons, the consensus
 * compile — counts in one 10-second window shared by every lambda.
 *
 * WINDOW_CAP calls a window = at most 700 in any 60s (a minute can touch 7 windows), 600 sustained,
 * under Sleeper's ~1000/min/IP. Someone waiting on a page may take a slot while the window is under
 * WINDOW_CAP; the background jobs only while it's under BACKGROUND_CAP, so they leave the last 40 of
 * every window to people using the app. The window length and the 6-row ring live in the SQL
 * function; only the caps are passed in.
 */
export const SLEEPER_BUDGET_WINDOW_MS = 10_000;
export const SLEEPER_BUDGET_WINDOW_CAP = 100;
export const SLEEPER_BUDGET_BACKGROUND_CAP = 60;

/**
 * How long a page's Sleeper call waits for room when the window is full: one window, so it almost
 * always gets a slot when the next one opens. Past this it goes anyway (logged as an overflow) — a
 * full window means a brief wait, never a failed request. The browser sets no timeout on proxied
 * calls, so the wait is safe; the tab's queue just holds its in-flight slots that long.
 */
export const SLEEPER_BUDGET_INTERACTIVE_MAX_WAIT_MS = 10_000;

/**
 * The shared counter is one Supabase RPC per Sleeper call. One that errors or takes longer than
 * RPC_TIMEOUT_MS marks Supabase down for this lambda instance for FALLBACK_COOLDOWN_MS, during which
 * the instance counts in its own in-process window (same caps, per instance) instead of paying the
 * timeout on every call. The jobs keep their own createPacer rate either way.
 */
export const SLEEPER_BUDGET_RPC_TIMEOUT_MS = 1_500;
export const SLEEPER_BUDGET_FALLBACK_COOLDOWN_MS = 30_000;

/**
 * Background jobs stop waiting for a slot this long after their own time budget runs out, so a
 * league still in flight gives up (and is reported as failed, not written half-empty) before Vercel
 * kills the function at maxDuration and drops every user's rows with it.
 */
export const SLEEPER_BUDGET_JOB_GRACE_MS = 10_000;

/**
 * Leaguemates tab (components/DataHub/leaguemateStats.ts): leagues whose rosters + users load at
 * once, then owners whose league lists load at once (one call each — ~450 owners at 50 leagues, all
 * fired together before 10/10). Small enough that the queue never holds more than a few of them, so
 * the overview poll or a Refresh doesn't wait behind the whole list.
 */
export const LEAGUEMATES_LEAGUE_CONCURRENCY = 3;
export const LEAGUEMATES_OWNER_CONCURRENCY = 4;

/**
 * Draft History (app/api/draft-history): leagues one request walks at once, and completed drafts'
 * picks it fetches at once. Each league walks its previous_league_id chain one Sleeper call at a time,
 * and only for a league-season that isn't saved yet or whose draft list isn't final (migration 070) —
 * so a warm load makes no Sleeper calls at all. (An unbounded nested Promise.all of ~550 browser calls
 * at 50 leagues before 10/10; 3 leagues at a time from the browser until the snapshots.)
 */
export const DRAFT_HISTORY_LEAGUE_CONCURRENCY = 3;

/** Seasons walked back through each current league's previous_league_id chain. */
export const DRAFT_HISTORY_PREVIOUS_SEASONS = 3;

/** Leagues per /api/draft-history request. ~70 KB of picks a league (4 seasons), so 20 keeps a
 *  response far under Vercel's 4.5 MB body cap; a warm load at 50 leagues is 3 requests. */
export const DRAFT_HISTORY_LEAGUES_PER_REQUEST = 20;

/** How long one /api/draft-history request keeps starting Sleeper calls. Leagues it didn't finish come
 *  back as `pending` and the browser asks again; whatever was saved is never fetched twice. */
export const DRAFT_HISTORY_FILL_BUDGET_MS = 25_000;

/** /api/draft-history requests a minute per IP — a cold load at 50 leagues is about one per 25s. */
export const DRAFT_HISTORY_RPM_PER_IP = 30;

/** Requests in a row that finish no league before the browser gives up and shows what it has. */
export const DRAFT_HISTORY_MAX_IDLE_ROUNDS = 3;

/**
 * Years the connected-user network is discovered across, independent of which
 * years are being compiled.
 *
 * These are NOT the same thing, and conflating them was a real bug: discovery
 * used to be scoped to the requested years, so compiling 2023 alone seeded from
 * the caller's 2023 league membership and found 22 connected users where
 * discovering across every year finds 524 — and compiling 2020 or 2021 alone
 * found *zero*, because the caller wasn't in a superflex dynasty league yet.
 * Who is in your network is a property of your whole Sleeper history; which
 * draft class to compile is a separate choice.
 */
export function getDiscoveryYears(): number[] {
  const current = new Date().getFullYear();
  const FIRST = 2020; // matches the compile panel's earliest selectable year
  return Array.from({ length: current - FIRST + 1 }, (_, i) => FIRST + i);
}

/**
 * Wall-clock budget for the discovery + draft-scan phases, in ms. Vercel kills
 * the route at maxDuration (800s); this leaves room for the picks fetch and the
 * Supabase writes that follow, and makes a partial run report honestly rather
 * than being cut off mid-write. A recent class's ~2,400 discovery calls take
 * ~400s at COMPILE_TARGET_RPM (360/min) with nobody else using the app.
 */
export const COMPILE_DISCOVERY_BUDGET_MS = 420_000;

/**
 * Last moment (ms from the compile's start) a new draft's picks fetch may begin. Leaves ~80s of the
 * 800s maxDuration for fetches in flight and the year's writes. A class whose picks fetch is cut off
 * here is NOT written — its previous compile stays — because a compile prunes every row the new run
 * didn't produce, and a half-fetched class would replace a good board with a thinner one.
 */
export const COMPILE_PICKS_DEADLINE_MS = 720_000;

/** Default request timeout for Sleeper API calls (ms) */
export const SLEEPER_REQUEST_TIMEOUT_MS = 15_000;

/** Extended timeout for the ~5 MB Sleeper players payload */
export const SLEEPER_PLAYERS_TIMEOUT_MS = 45_000;
