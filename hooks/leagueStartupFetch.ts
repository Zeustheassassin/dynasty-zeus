"use client";
// ============================================================
// A league's startups read in the browser (startup draft plan S3,
// 2026-12-10): what lib/helpers/kickerPicks.ts needs to say whether a
// season's rookie picks were taken inside the startup, or are its kickers'.
// ============================================================
// Used wherever a league's pick pool is built in the browser: the selected
// league (useAppState.loadRoster), every league (useLeagueOverview), a spied
// league (useSpyState) and the shared roster page. A league with no startup
// to read (nearly all of them) costs no call. One with a startup costs its
// picks, once when the startup is finished (kept for the page's life) and
// each load while it is under way, plus the league's offseason trades only
// while a kicker that stands for a pick is on no roster.
// ============================================================
import { sleeperApi } from "../lib/sleeperApi";
import { readLeagueStartup, type LeagueStartupPicks, type StartupFetchers } from "../lib/helpers/kickerPicks";
import type { StartupClass } from "../lib/helpers/startupClass";
import type { SleeperDraft, SleeperLeague, SleeperRoster, SleeperTradedPick } from "../lib/types";

const fetchers: StartupFetchers = {
  // Straight from Sleeper, and it throws: a failed read must not pass for "no kicker taken".
  draftPicks: (draftId) => sleeperApi.getDraftPicksFresh(draftId),
  transactions: (leagueId, leg) => sleeperApi.getLeagueTransactions(leagueId, leg),
};

/** Null when the league has no startup to read. Throws when a startup's picks can't be read. */
export function fetchLeagueStartup(
  league: Pick<SleeperLeague, "league_id" | "roster_positions" | "settings">,
  core: { rosters: SleeperRoster[]; tradedPicks: SleeperTradedPick[]; drafts: SleeperDraft[] },
  calls?: Readonly<Record<string, StartupClass>> | null,
): Promise<LeagueStartupPicks | null> {
  return readLeagueStartup({ leagueId: league.league_id, league, drafts: core.drafts, rosters: core.rosters, tradedPicks: core.tradedPicks, calls }, fetchers);
}
