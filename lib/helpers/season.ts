// ============================================================
// Season / year / round constants.
// Single source of truth for two RELATED-BUT-DISTINCT year concepts:
//   • BASE_YEAR  — the raw CALENDAR year (rolls over Jan 1). Anchors the
//     rookie-draft class year (ROOKIE_YEAR) and the class-/film-year
//     dropdowns, which are forward-looking (the upcoming draft class), so
//     they track the calendar — NOT the NFL season.
//   • CURRENT_YEAR / YEARS — the NFL SEASON year. Unlike the calendar, the
//     NFL season year does NOT advance on Jan 1: January and February still
//     belong to the just-ended season (Super Bowl + the offseason run-up to
//     the new league year in ~March). Drives league lookups, pick-year
//     windows, and trade-finder pick classification. Where Sleeper's live
//     /state/nfl is available, prefer getSeasonYear(nflState) for the
//     authoritative value at the exact rollover edge.
// ============================================================

/** Current CALENDAR year as a number (e.g. 2026). Rolls over Jan 1. */
export const BASE_YEAR = new Date().getFullYear();

/** The NFL season year for a given date. Jan/Feb count as the PRIOR season
 *  year (the just-completed season), so the value rolls over in ~March rather
 *  than on Jan 1. Exported so it can be unit-tested with injected dates. */
export function calendarSeasonYear(d = new Date()): number {
  const y = d.getFullYear();
  // getMonth() is 0-indexed: Jan(0)/Feb(1) belong to the previous NFL season.
  return d.getMonth() <= 1 ? y - 1 : y;
}

/** The current NFL season year as a string (e.g. "2026"). See module header. */
export const CURRENT_YEAR = String(calendarSeasonYear());

/** Prefer Sleeper's authoritative season from /state/nfl when present; fall
 *  back to the calendar-derived CURRENT_YEAR (correct except possibly at the
 *  exact season-rollover edge, which only the live nflState can pin down). */
export function getSeasonYear(
  nflState?: { season?: string | null } | null,
): string {
  const s = nflState?.season;
  return s && /^\d{4}$/.test(String(s)) ? String(s) : CURRENT_YEAR;
}

/** True when a /state/nfl response has the shape callers actually read (season_type/week/season
 *  present and sane) — NOT just non-null. safeFetch()/cachedFetch() cast a 200 response's JSON
 *  body to SleeperNFLState with no runtime validation, so a Sleeper API change, a proxy error
 *  page served with a 200, or any other malformed-but-truthy body (e.g. `{}`) would otherwise
 *  pass a bare `!nflState` null-check and silently mis-derive currentWeek=0/isOffseason=true —
 *  the exact "guessing the current week" failure a null-check alone was meant to prevent (code-
 *  review catch on app/api/cron/simulation-history/route.ts's null-check-only guard). */
export function isValidNflState(
  nflState: unknown,
): nflState is { season_type: string; week: number; season: string } {
  if (!nflState || typeof nflState !== "object") return false;
  const s = nflState as Record<string, unknown>;
  return (
    typeof s.season_type === "string" && s.season_type.length > 0 &&
    typeof s.week === "number" && Number.isFinite(s.week) &&
    typeof s.season === "string" && /^\d{4}$/.test(s.season)
  );
}

/** The live NFL week, or 0 whenever that week shouldn't drive week-scoped data — i.e. outside
 *  the regular season, or on a missing/zero/unparseable week. Returning 0 rather than null is
 *  deliberate: every caller treats 0 as "season mode" (fetch season-long projections, skip the
 *  schedule load, hide week-scoped UI), so one falsy value covers pre-season, post-season and
 *  the off-season without each caller re-deciding.
 *
 *  Six places in useAppState.ts re-derived this independently before it was collapsed here, so
 *  a change to the gating rule could land in some copies and not others.
 *
 *  NOT the right source for stats lookups: those want `display_week` (the week whose actuals
 *  Sleeper is currently serving, which lags `week` mid-week) and need to tell the off-season
 *  apart from a week of 0 — see useAppState.ts's nflStatsWeek. */
export function getCurrentNflWeek(
  nflState?: { season_type?: string | null; week?: number | null } | null,
): number {
  const rawWeek = Number(nflState?.week || 0);
  return nflState?.season_type === "regular" && rawWeek > 0 ? rawWeek : 0;
}

/** The NFL state to keep when another arrives: `incoming`, unless it is malformed (a failed fetch
 *  answers null or an error body) or an older copy of the same season phase — an earlier season, or
 *  the same season and season type at a lower week. /api/players and /api/nfl-state each cache
 *  Sleeper's state for up to an hour, separately, so right after Sleeper's Wednesday week flip one can
 *  still say last week after the other said this week; taking it would put the Lineup Coach, the
 *  League Overview dots and the To-Do back on last week's (all final) games (user, 11/25: "it is
 *  reading old data"). A new phase (preseason → regular, regular → post) is always taken. */
export function newerNflState<T extends { season_type: string; week: number; season: string }>(
  current: T | null,
  incoming: unknown,
): T | null {
  if (!isValidNflState(incoming)) return current;
  if (!isValidNflState(current)) return incoming as T;
  if (Number(incoming.season) < Number(current.season)) return current;
  if (
    incoming.season === current.season &&
    incoming.season_type === current.season_type &&
    incoming.week < current.week
  ) return current;
  return incoming as T;
}

/** The fantasy championship week — Sleeper's default playoffs end in Week 17. */
export const FANTASY_CHAMPIONSHIP_WEEK = 17;

/** Weeks 1–17 of the regular season. The Live Draft Board stays blank then and makes no Sleeper
 *  calls (user 10/10): every league's rookie draft is done, and the next class only matters once the
 *  fantasy season is over. False without an nflState — the caller decides what "not loaded" means. */
export function isDraftBoardDormant(
  nflState?: { season_type?: string | null; week?: number | null } | null,
): boolean {
  const week = getCurrentNflWeek(nflState);
  return week >= 1 && week <= FANTASY_CHAMPIONSHIP_WEEK;
}

/** Whether NFL season `season` has reached its regular season: a past season, or this one from Week 1
 *  on (regular season or playoffs). Draft History treats a league-season's draft list as settled from
 *  then on. Without a valid nflState only past seasons count, by the calendar season year. */
export function isSeasonUnderway(season: string, nflState: unknown): boolean {
  const s = Number(season);
  if (!Number.isInteger(s)) return false;
  const valid = isValidNflState(nflState);
  const current = Number(valid ? nflState.season : CURRENT_YEAR);
  if (s < current) return true;
  if (s > current) return false;
  return valid && (nflState.season_type === "regular" || nflState.season_type === "post");
}

/** The Sleeper transaction legs (`/league/{id}/transactions/{leg}`) that can hold a transaction
 *  from the last `windowDays` days. Sleeper files the WHOLE offseason and preseason under leg 1
 *  (verified 2026-10-07: every league's leg 1 ran from early January to Sept 15, and leg 0 was
 *  empty) and each regular-season leg after that spans about a week. So `windowDays` back from
 *  the very start of the current leg reaches ceil(windowDays / 7) legs earlier, and one leg past
 *  the current one covers a rollover the up-to-an-hour-cached /state/nfl hasn't caught up with.
 *  Outside the regular season and playoffs every trade lands in leg 1.
 *
 *  A fixed [1, 2] here used to miss every trade from leg 3 on, which hid every trade from the
 *  last two-plus weeks once the season reached week 3. */
export function recentTransactionLegs(
  nflState: { season_type?: string | null; leg?: number | null; week?: number | null } | null,
  windowDays: number,
): number[] {
  const inSeason = nflState?.season_type === "regular" || nflState?.season_type === "post";
  const raw = Number(nflState?.leg || nflState?.week || 1);
  // 21 keeps leg + 1 inside the transactions proxy's 0-22 week range.
  const current = inSeason && Number.isFinite(raw) ? Math.min(21, Math.max(1, Math.floor(raw))) : 1;
  const first = Math.max(1, current - Math.ceil(windowDays / 7));
  return Array.from({ length: current + 2 - first }, (_, i) => first + i);
}

/** Three-year NFL-season-year window starting from the current season year
 *  (e.g. ["2026","2027","2028"]). */
export const YEARS = Array.from({ length: 3 }, (_, i) => String(Number(CURRENT_YEAR) + i));

/** Standard four-round rookie draft round list. The board trims this to
 *  the league's actual round count at render time via draftSettings. */
export const ROUNDS = [1, 2, 3, 4];

/** Max rounds a draft can have to still count as a rookie (not startup) draft.
 *  Single source of truth — Draft Scout, Draft History, and the consensus
 *  compiler MUST all use this so a legal 6-round rookie draft is treated
 *  consistently everywhere (previously Draft Scout used 5 and silently
 *  dropped 6-round rookie drafts that History/Consensus accepted). */
export const ROOKIE_DRAFT_MAX_ROUNDS = 6;

/** Forward window for the draft-class-year dropdowns (projected draft year,
 *  eligible-thru year). [BASE_YEAR … BASE_YEAR+5]: the current class through
 *  the last draft a freshman enrolling this fall could stay in school for
 *  (five seasons, e.g. a 2026 freshman → the 2031 draft). */
export const CLASS_YEARS: number[] = Array.from({ length: 6 }, (_, i) => BASE_YEAR + i);

/** Trailing window for charting-board NFL film year selectors.
 *  [BASE_YEAR-3, BASE_YEAR-2, BASE_YEAR-1, BASE_YEAR] — you can chart
 *  current-year tape and recent prior seasons. Older film stays viewable
 *  on existing records because the year is stored on the row. */
export const FILM_YEARS: number[] = Array.from({ length: 4 }, (_, i) => BASE_YEAR - 3 + i);

/** The college season whose film is the newest there is: this year's from August, last year's before then (its
 *  bowls and playoff are played in January, and no new film exists until the next season kicks off). Exported so
 *  it can be tested with a date. */
export function currentFilmYear(d: Date = new Date()): number {
  return d.getMonth() >= 7 ? d.getFullYear() : d.getFullYear() - 1;
}

/** The year a new scouting game starts on. It was BASE_YEAR, so from January 1 to August every new game started
 *  on a season that had not been played (found 2027-01-01). */
export const FILM_YEAR: number = currentFilmYear();

/** Return a class-year option list that includes `existing` if it falls
 *  outside the standard forward window. Used by edit forms so a record
 *  saved with an out-of-window year (e.g. opening a 2025 prospect in 2032)
 *  still shows its original year as a selectable option. */
export function classYearOptionsWith(existing: number | null | undefined): number[] {
  if (existing == null || CLASS_YEARS.includes(existing)) return CLASS_YEARS;
  return [existing, ...CLASS_YEARS].sort((a, b) => a - b);
}

