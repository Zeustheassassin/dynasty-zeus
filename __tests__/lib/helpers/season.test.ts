import { describe, it, expect } from "vitest";
import {
  BASE_YEAR,
  CLASS_YEARS,
  CURRENT_YEAR,
  YEARS,
  ROUNDS,
  calendarSeasonYear,
  currentFilmYear,
  getCurrentNflWeek,
  getSeasonYear,
  isValidNflState,
  newerNflState,
  recentTransactionLegs,
  isDraftBoardDormant,
  isSeasonUnderway,
  FANTASY_CHAMPIONSHIP_WEEK,
  classYearOptionsWith,
} from "@/lib/helpers/season";

// ── calendarSeasonYear ───────────────────────────────────────────────────────
// The NFL season year rolls over in ~March, NOT on Jan 1: Jan/Feb belong to the
// just-completed season.

describe("calendarSeasonYear", () => {
  it("treats January as the prior season year", () => {
    expect(calendarSeasonYear(new Date(2027, 0, 15))).toBe(2026);
  });

  it("treats February as the prior season year", () => {
    expect(calendarSeasonYear(new Date(2027, 1, 28))).toBe(2026);
  });

  it("advances to the new season year in March", () => {
    expect(calendarSeasonYear(new Date(2027, 2, 1))).toBe(2027);
  });

  it("stays on the season year for the rest of the calendar year", () => {
    expect(calendarSeasonYear(new Date(2027, 6, 4))).toBe(2027);
    expect(calendarSeasonYear(new Date(2027, 11, 31))).toBe(2027);
  });
});

// ── CURRENT_YEAR ─────────────────────────────────────────────────────────────

describe("CURRENT_YEAR", () => {
  it("is a string", () => {
    expect(typeof CURRENT_YEAR).toBe("string");
  });

  it("is the NFL season year (calendarSeasonYear), not the raw calendar year", () => {
    expect(CURRENT_YEAR).toBe(String(calendarSeasonYear()));
  });

  it("is a 4-digit year string", () => {
    expect(CURRENT_YEAR).toMatch(/^\d{4}$/);
  });
});

// ── getSeasonYear ────────────────────────────────────────────────────────────
// Prefers Sleeper's authoritative /state/nfl season; falls back to CURRENT_YEAR.

describe("getSeasonYear", () => {
  it("prefers a valid 4-digit nflState.season", () => {
    expect(getSeasonYear({ season: "2025" })).toBe("2025");
  });

  it("falls back to CURRENT_YEAR when nflState is null/undefined", () => {
    expect(getSeasonYear(null)).toBe(CURRENT_YEAR);
    expect(getSeasonYear(undefined)).toBe(CURRENT_YEAR);
  });

  it("falls back to CURRENT_YEAR when season is missing or malformed", () => {
    expect(getSeasonYear({})).toBe(CURRENT_YEAR);
    expect(getSeasonYear({ season: "" })).toBe(CURRENT_YEAR);
    expect(getSeasonYear({ season: "off" })).toBe(CURRENT_YEAR);
    expect(getSeasonYear({ season: null })).toBe(CURRENT_YEAR);
  });
});

// ── isValidNflState ──────────────────────────────────────────────────────────
// Catches a truthy-but-malformed /state/nfl body, not just null — the class of bug a bare
// `!nflState` check misses (code-review catch, Sept 22).

describe("isValidNflState", () => {
  it("accepts a well-formed state", () => {
    expect(isValidNflState({ season_type: "regular", week: 5, season: "2026" })).toBe(true);
  });

  it("rejects null/undefined", () => {
    expect(isValidNflState(null)).toBe(false);
    expect(isValidNflState(undefined)).toBe(false);
  });

  it("rejects a truthy-but-empty object — the exact shape a malformed 200 response could return", () => {
    expect(isValidNflState({})).toBe(false);
  });

  it("rejects a non-object", () => {
    expect(isValidNflState("regular")).toBe(false);
    expect(isValidNflState(42)).toBe(false);
  });

  it("rejects a missing or non-numeric week", () => {
    expect(isValidNflState({ season_type: "regular", season: "2026" })).toBe(false);
    expect(isValidNflState({ season_type: "regular", week: "5", season: "2026" })).toBe(false);
  });

  it("rejects a missing or malformed season", () => {
    expect(isValidNflState({ season_type: "regular", week: 5 })).toBe(false);
    expect(isValidNflState({ season_type: "regular", week: 5, season: "off" })).toBe(false);
  });
});

// ── YEARS ────────────────────────────────────────────────────────────────────

// ── newerNflState ────────────────────────────────────────────────────────────
// User, 11/25: the To-Do read old data on a Wednesday. /api/players and /api/nfl-state cache
// Sleeper's state separately for up to an hour; an older copy must never move the app back a week.
describe("newerNflState", () => {
  const state = (week: number, season_type = "regular", season = "2026") => ({ week, season_type, season });

  it("takes this week over last week, and keeps this week when last week's copy arrives after", () => {
    expect(newerNflState(state(11), state(12))).toEqual(state(12));
    const current = state(12);
    expect(newerNflState(current, state(11))).toBe(current);
  });

  it("takes the same week again (a fresh copy of the same state)", () => {
    const incoming = state(12);
    expect(newerNflState(state(12), incoming)).toBe(incoming);
  });

  it("keeps what it has when the fetch failed (null, an error body)", () => {
    const current = state(12);
    expect(newerNflState(current, null)).toBe(current);
    expect(newerNflState(current, { error: "Upstream Sleeper request failed" })).toBe(current);
    expect(newerNflState(null, null)).toBeNull();
  });

  it("takes the first valid state", () => {
    expect(newerNflState(null, state(1))).toEqual(state(1));
  });

  it("takes a new phase or season even at a lower week, never an earlier season", () => {
    expect(newerNflState(state(3, "pre"), state(1, "regular"))).toEqual(state(1, "regular"));
    expect(newerNflState(state(18), state(1, "post"))).toEqual(state(1, "post"));
    expect(newerNflState(state(0, "off", "2026"), state(1, "pre", "2027"))).toEqual(state(1, "pre", "2027"));
    const current = state(1, "pre", "2027");
    expect(newerNflState(current, state(18, "regular", "2026"))).toBe(current);
  });
});

describe("YEARS", () => {
  it("contains exactly 3 elements", () => {
    expect(YEARS).toHaveLength(3);
  });

  it("starts with the current NFL season year", () => {
    expect(YEARS[0]).toBe(CURRENT_YEAR);
  });

  it("is a consecutive three-year window from the season year", () => {
    const base = Number(CURRENT_YEAR);
    expect(YEARS).toEqual([String(base), String(base + 1), String(base + 2)]);
  });

  it("contains only 4-digit year strings", () => {
    YEARS.forEach((y) => expect(y).toMatch(/^\d{4}$/));
  });
});

// ── BASE_YEAR ────────────────────────────────────────────────────────────────
// The raw calendar year (anchors rookie/class/film windows), independent of the
// NFL-season rollover.

describe("BASE_YEAR", () => {
  it("is the raw calendar year", () => {
    expect(BASE_YEAR).toBe(new Date().getFullYear());
  });
});

// ── CLASS_YEARS ──────────────────────────────────────────────────────────────
// The draft-year dropdowns run through the last draft a freshman enrolling this
// fall could stay in school for: five seasons, so BASE_YEAR + 5 (2026 → 2031).

describe("CLASS_YEARS", () => {
  it("runs from this year through five years out", () => {
    expect(CLASS_YEARS).toEqual([0, 1, 2, 3, 4, 5].map((i) => BASE_YEAR + i));
  });

  it("keeps an out-of-window year when editing, in order", () => {
    expect(classYearOptionsWith(BASE_YEAR - 1)).toEqual([BASE_YEAR - 1, ...CLASS_YEARS]);
    expect(classYearOptionsWith(BASE_YEAR + 2)).toBe(CLASS_YEARS);
    expect(classYearOptionsWith(null)).toBe(CLASS_YEARS);
  });
});

// ── ROUNDS ───────────────────────────────────────────────────────────────────

describe("ROUNDS", () => {
  it("is [1, 2, 3, 4]", () => {
    expect(ROUNDS).toEqual([1, 2, 3, 4]);
  });

  it("has 4 rounds", () => {
    expect(ROUNDS).toHaveLength(4);
  });
});

describe("getCurrentNflWeek", () => {
  // Sept 22 deferred follow-up #4: six places in app/hooks/useAppState.ts re-derived this gate
  // independently, so a change to the rule could land in some copies and not others. The rule
  // lives here now specifically so it can be tested -- useAppState.ts has no test harness.

  it("returns the live week during the regular season", () => {
    expect(getCurrentNflWeek({ season_type: "regular", week: 7 })).toBe(7);
  });

  it("returns 0 outside the regular season even when a week is present", () => {
    // Sleeper keeps reporting a week through the pre- and post-season; callers treat 0 as
    // "season mode" (season-long projections, no schedule load, week-scoped UI hidden).
    expect(getCurrentNflWeek({ season_type: "pre", week: 3 })).toBe(0);
    expect(getCurrentNflWeek({ season_type: "post", week: 20 })).toBe(0);
    expect(getCurrentNflWeek({ season_type: "off", week: 0 })).toBe(0);
  });

  it("returns 0 for a regular season reporting week 0", () => {
    expect(getCurrentNflWeek({ season_type: "regular", week: 0 })).toBe(0);
  });

  it("returns 0 for a missing, null or absent nflState", () => {
    expect(getCurrentNflWeek(null)).toBe(0);
    expect(getCurrentNflWeek(undefined)).toBe(0);
    expect(getCurrentNflWeek({})).toBe(0);
    expect(getCurrentNflWeek({ season_type: "regular" })).toBe(0);
    expect(getCurrentNflWeek({ season_type: "regular", week: null })).toBe(0);
  });

  it("returns 0 rather than NaN for an unparseable week", () => {
    // safeFetch/cachedFetch cast a 200 body with no runtime shape check, so a malformed week
    // can reach here. NaN would be falsy at every call site but would also leak into
    // loadProjections/loadSchedule as NaN; 0 is the value they all already handle.
    expect(getCurrentNflWeek({ season_type: "regular", week: "junk" } as never)).toBe(0);
    expect(getCurrentNflWeek({ season_type: "regular", week: NaN })).toBe(0);
  });

  it("treats a negative week as out of season", () => {
    expect(getCurrentNflWeek({ season_type: "regular", week: -1 })).toBe(0);
  });
});

// ── recentTransactionLegs ────────────────────────────────────────────────────
// Oct 7 2026: the Trade Log fetched only legs 1-2, so at leg 5 every trade from legs 3-5 (the
// last three weeks) was missing. The legs must reach back far enough for a 30-day window and
// one past the current leg.

describe("recentTransactionLegs", () => {
  it("covers a 30-day window plus the next leg mid-season", () => {
    expect(recentTransactionLegs({ season_type: "regular", leg: 5, week: 5 }, 30)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(recentTransactionLegs({ season_type: "regular", leg: 10, week: 10 }, 30)).toEqual([5, 6, 7, 8, 9, 10, 11]);
  });

  it("reaches ceil(windowDays / 7) legs back", () => {
    expect(recentTransactionLegs({ season_type: "regular", leg: 10 }, 7)).toEqual([9, 10, 11]);
    expect(recentTransactionLegs({ season_type: "regular", leg: 10 }, 8)).toEqual([8, 9, 10, 11]);
  });

  it("never asks for leg 0 (always empty) or below", () => {
    expect(recentTransactionLegs({ season_type: "regular", leg: 1 }, 30)).toEqual([1, 2]);
    expect(recentTransactionLegs({ season_type: "regular", leg: 0, week: 0 }, 30)).toEqual([1, 2]);
  });

  it("falls back to week when leg is missing", () => {
    expect(recentTransactionLegs({ season_type: "regular", week: 8 }, 30)).toEqual([3, 4, 5, 6, 7, 8, 9]);
  });

  it("uses leg 1 outside the season, where Sleeper files every offseason trade", () => {
    expect(recentTransactionLegs({ season_type: "off", leg: 0, week: 0 }, 30)).toEqual([1, 2]);
    expect(recentTransactionLegs({ season_type: "pre", leg: 3, week: 3 }, 30)).toEqual([1, 2]);
    expect(recentTransactionLegs(null, 30)).toEqual([1, 2]);
  });

  it("follows the leg into the playoffs but stays inside the proxy's 0-22 range", () => {
    expect(recentTransactionLegs({ season_type: "post", leg: 19 }, 30)).toEqual([14, 15, 16, 17, 18, 19, 20]);
    expect(recentTransactionLegs({ season_type: "post", leg: 30 }, 30)).toEqual([16, 17, 18, 19, 20, 21, 22]);
  });
});

// ── isDraftBoardDormant ──────────────────────────────────────────────────────
// Weeks 1–17 the Live Draft Board is blank and makes no Sleeper calls (user 10/10).

describe("isDraftBoardDormant", () => {
  it("is on for regular-season weeks 1 through the fantasy championship week", () => {
    expect(FANTASY_CHAMPIONSHIP_WEEK).toBe(17);
    expect(isDraftBoardDormant({ season_type: "regular", week: 1 })).toBe(true);
    expect(isDraftBoardDormant({ season_type: "regular", week: 17 })).toBe(true);
  });

  it("is off from Week 18, in the playoffs, the preseason and the offseason, and without a state", () => {
    expect(isDraftBoardDormant({ season_type: "regular", week: 18 })).toBe(false);
    expect(isDraftBoardDormant({ season_type: "post", week: 1 })).toBe(false);
    expect(isDraftBoardDormant({ season_type: "pre", week: 3 })).toBe(false);
    expect(isDraftBoardDormant({ season_type: "off", week: 0 })).toBe(false);
    expect(isDraftBoardDormant({ season_type: "regular", week: 0 })).toBe(false);
    expect(isDraftBoardDormant(null)).toBe(false);
  });
});

// ── isSeasonUnderway ─────────────────────────────────────────────────────────
// When Draft History treats a league-season's draft list as settled.

describe("isSeasonUnderway", () => {
  const state = (season: string, season_type: string) => ({ season, season_type, week: season_type === "regular" ? 5 : 0 });

  it("is true for a past season and for this one from Week 1 on (regular season or playoffs)", () => {
    expect(isSeasonUnderway("2025", state("2026", "pre"))).toBe(true);
    expect(isSeasonUnderway("2026", state("2026", "regular"))).toBe(true);
    expect(isSeasonUnderway("2026", state("2026", "post"))).toBe(true);
  });

  it("is false for this season before Week 1, and for a later one", () => {
    expect(isSeasonUnderway("2026", state("2026", "pre"))).toBe(false);
    expect(isSeasonUnderway("2026", state("2026", "off"))).toBe(false);
    expect(isSeasonUnderway("2027", state("2026", "regular"))).toBe(false);
  });

  it("without a valid state, counts only seasons before the calendar season year", () => {
    expect(isSeasonUnderway(String(Number(CURRENT_YEAR) - 1), null)).toBe(true);
    expect(isSeasonUnderway(CURRENT_YEAR, null)).toBe(false);
    expect(isSeasonUnderway(CURRENT_YEAR, {})).toBe(false);
  });

  it("is false for a season that isn't a year", () => {
    expect(isSeasonUnderway("soon", state("2026", "regular"))).toBe(false);
  });
});

// ── currentFilmYear ──────────────────────────────────────────────────────────
// New Year's Day 2027: a new scouting game started on 2027, a season with no film until August.
describe("currentFilmYear", () => {
  it("is last year's season until August, then this year's", () => {
    expect(currentFilmYear(new Date(2026, 11, 31))).toBe(2026);
    expect(currentFilmYear(new Date(2027, 0, 1))).toBe(2026);
    expect(currentFilmYear(new Date(2027, 6, 31))).toBe(2026);
    expect(currentFilmYear(new Date(2027, 7, 1))).toBe(2027);
  });
});
