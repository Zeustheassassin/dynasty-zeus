import { describe, it, expect } from "vitest";
import type { LeagueOverviewEntry, SleeperDraft, SleeperLeague, SleeperRoster } from "@/lib/types";
import { buildLeaguePickPool } from "@/lib/helpers/picks";
import { buildStandingRows } from "@/lib/helpers/standings";
import { topFreeAgents } from "@/lib/helpers/freeAgents";
import { appLeagueDirections } from "@/lib/helpers/direction/appDirections";
import { getRosterCrunchCount } from "@/lib/helpers/rosterCrunch";
import { overviewLeagues } from "@/lib/helpers/owners/ownerBookInput";
import { myDraftRow, type ListedDraft } from "@/lib/helpers/myDrafts";

// Startup draft plan S1 (2026-12-09): a league before its startup has every roster empty (Sleeper sends players,
// starters, reserve and taxi as null). None of the user's 36 leagues was in that state on 12/09, so this pins the
// readers a league goes through on load against those rosters: nothing throws, and the empty teams read as empty.

const SF = ["QB", "RB", "RB", "WR", "WR", "WR", "TE", "FLEX", "FLEX", "SUPER_FLEX", "BN", "BN", "BN"];
const empty = (roster_id: number, owner_id: string | null): SleeperRoster =>
  ({
    roster_id, owner_id, co_owners: null, league_id: "L1", players: null, starters: null, reserve: null, taxi: null,
    settings: { wins: 0, losses: 0, ties: 0, fpts: 0, fpts_decimal: 0, fpts_against: 0, fpts_against_decimal: 0 },
  }) as unknown as SleeperRoster;
const ROSTERS = [empty(1, "me"), empty(2, "bob"), empty(3, null), ...Array.from({ length: 9 }, (_, i) => empty(i + 4, `u${i + 4}`))];
const LEAGUE = {
  league_id: "L1", name: "New Startup", season: "2027", status: "pre_draft", roster_positions: SF, total_rosters: 12,
  scoring_settings: { rec: 1, pass_td: 4 }, settings: { num_teams: 12, draft_rounds: 4, type: 2 },
} as unknown as SleeperLeague;
const STARTUP = {
  draft_id: "dS", league_id: "L1", season: "2027", status: "pre_draft", type: "snake", start_time: 0, last_picked: 0,
  draft_order: null, slot_to_roster_id: null, settings: { teams: 12, rounds: 30, reversal_round: 3 }, metadata: {},
} as unknown as SleeperDraft;
const PLAYERS = { p1: { position: "WR", age: 24, full_name: "Free Agent" } } as never;

describe("a league before its startup: every roster empty", () => {
  it("the pick pool: each team's own rookie picks, nothing from the startup", () => {
    const pool = buildLeaguePickPool(ROSTERS, [], [STARTUP], "perLeague", "2027", 4);
    expect(pool.length).toBeGreaterThan(0);
    expect(new Set(pool.map((p) => p.round)).size).toBeLessThanOrEqual(6);
    expect(buildLeaguePickPool(ROSTERS, [], [STARTUP], "overview", "2027", 4).length).toBeGreaterThan(0);
  });

  it("standings, free agents, the roster crunch and the owners' book read the empty teams", () => {
    expect(buildStandingRows(ROSTERS)).toHaveLength(12);
    expect(topFreeAgents(ROSTERS, PLAYERS, { p1: 3000 }).map((p) => (p as unknown as { full_name: string }).full_name)).toEqual(["Free Agent"]);
    const crunch = getRosterCrunchCount(LEAGUE as never, ROSTERS[0], ROSTERS, [], [STARTUP], {}, "2027");
    expect(crunch).toBeTruthy();
    const entry = { league: LEAGUE, picks: [], rosters: ROSTERS, userMap: {}, tradedPicks: [] } as LeagueOverviewEntry;
    const [lg] = overviewLeagues({ L1: entry });
    expect(lg.rosters.every((r) => r.players.length === 0)).toBe(true);
  });

  it("Direction reads twelve empty teams without throwing", () => {
    expect(() => appLeagueDirections({
      league: LEAGUE, rosters: ROSTERS, picks: [], players: PLAYERS, outlook: null, week: 0, season: 2027,
      dynastyValue: () => 0, redraftValues: {}, pickValues: {},
    })).not.toThrow();
  });

  it("All My Drafts: the startup before its order is set, the user's 30 picks", () => {
    const r = myDraftRow({ draft: STARTUP as ListedDraft, leagueName: "New Startup", userId: "me", rosters: ROSTERS, userMap: {}, tradedPicks: [], picks: [] });
    expect(r).toMatchObject({ kind: "startup", group: "pre", orderKnown: false, current: null, total: 360 });
    expect(r.myRoundCounts).toHaveLength(30);
    expect(r.myRoundCounts.every((n) => n === 1)).toBe(true);
  });
});
