import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  KICKER_AGREEMENT, KICKER_TRADES_LEG, clearStartupPicksMemo, kickerAgreement, kickerHolders, leagueStartupPicks,
  readLeagueStartup, seasonRookieDraft, sleeperCarriesPicks, startupsToRead, type StartupFetchers,
} from "@/lib/helpers/kickerPicks";
import { readStartup, type StartupReadInput } from "@/lib/helpers/startupClass";
import type { SleeperDraft, SleeperDraftPick, SleeperRoster, SleeperTradedPick } from "@/lib/types";
import fixture from "../../fixtures/startup-kickers-2026-12-10.json";

// Startup draft plan S3 (2026-12-10): kicker picks as real picks. Who holds each one (the user, 12/10: "If a kicker
// is traded during the startup assume that the pick follows him") and when Sleeper's own rookie picks take over.

type Row = [number, number, number, string, string];
interface FixtureStartup { label: string; draft: StartupReadInput["draft"]; league: StartupReadInput["league"]; picks: Row[]; holdersAtConversion: number[] }
const KICKER_STARTUPS = fixture.kickerStartups as unknown as FixtureStartup[];

const asPicks = (rows: readonly Row[]): SleeperDraftPick[] =>
  rows.map(([pick_no, round, roster_id, position, years_exp], i) => ({
    pick_no, round, roster_id, player_id: `p${i + 1}`, metadata: { position, years_exp, first_name: position, last_name: String(pick_no) },
  })) as unknown as SleeperDraftPick[];

const FEB = Date.UTC(2027, 1, 10), JUNE = Date.UTC(2027, 5, 10);
const NO_K = { roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "SUPER_FLEX", "BN"], settings: { draft_rounds: 4 } };
const rostersOf = (n: number, players: Record<number, string[]> = {}): SleeperRoster[] =>
  Array.from({ length: n }, (_, i) => ({ roster_id: i + 1, owner_id: `u${i + 1}`, players: players[i + 1] ?? [] })) as unknown as SleeperRoster[];
const draft = (over: Partial<SleeperDraft> & { rounds: number; teams?: number }): SleeperDraft => ({
  draft_id: over.draft_id ?? `d${over.rounds}`, season: "2027", status: "complete", type: "snake", start_time: FEB,
  ...over, settings: { rounds: over.rounds, teams: over.teams ?? 4 },
}) as unknown as SleeperDraft;
/** A four-team startup's picks: kickers (position K) taken by `takers` in order, after `vets` veterans. */
const startupPicks = (takers: number[], vets = 8): SleeperDraftPick[] => asPicks([
  ...Array.from({ length: vets }, (_, i): Row => [i + 1, Math.floor(i / 4) + 1, (i % 4) + 1, "RB", "3"]),
  ...takers.map((rid, i): Row => [vets + i + 1, Math.floor((vets + i) / 4) + 1, rid, "K", "5"]),
]);
const kickerId = (n: number, vets = 8) => `p${vets + n}`;

describe("kickerHolders", () => {
  const read = readStartup({ draft: draft({ rounds: 25 }), league: NO_K, picks: startupPicks([3, 3, 1, 2, 4]) });

  it("the team that took the kicker holds the pick, also once it has dropped him", () => {
    const held = kickerHolders(read.kickers, rostersOf(4));
    expect(held.map((k) => [k.slot, k.holder, k.held])).toEqual([
      ["1.01", 3, "taken"], ["1.02", 3, "taken"], ["1.03", 1, "taken"], ["1.04", 2, "taken"], ["2.01", 4, "taken"],
    ]);
  });

  it("the pick follows a kicker to the roster that has him", () => {
    const held = kickerHolders(read.kickers, rostersOf(4, { 2: [kickerId(1)], 3: [kickerId(2)] }));
    expect(held[0]).toMatchObject({ slot: "1.01", holder: 2, held: "rostered", takenBy: 3 });
    expect(held[1]).toMatchObject({ slot: "1.02", holder: 3, held: "taken" });
  });

  it("a kicker traded and then dropped: the last team a trade sent him to", () => {
    const trades = [
      { type: "trade", status: "complete", status_updated: 200, adds: { [kickerId(1)]: 4 } },
      { type: "trade", status: "complete", status_updated: 100, adds: { [kickerId(1)]: 2 } },
      { type: "trade", status: "failed", status_updated: 300, adds: { [kickerId(1)]: 1 } },
      // A waiver add is not a trade: the pick doesn't follow it.
      { type: "free_agent", status: "complete", status_updated: 400, adds: { [kickerId(3)]: 2 } },
    ] as never[];
    const held = kickerHolders(read.kickers, rostersOf(4), trades);
    expect(held[0]).toMatchObject({ holder: 4, held: "traded" });
    expect(held[2]).toMatchObject({ holder: 1, held: "taken" });
    // The roster that has him now still wins over an older trade.
    expect(kickerHolders(read.kickers, rostersOf(4, { 1: [kickerId(1)] }), trades)[0]).toMatchObject({ holder: 1, held: "rostered" });
  });

  it("a kicker past the rookie draft's last pick stands for nothing", () => {
    const many = readStartup({ draft: draft({ rounds: 25 }), league: NO_K, picks: startupPicks(Array.from({ length: 18 }, (_, i) => (i % 4) + 1)) });
    expect(many.kickers).toHaveLength(18);
    expect(kickerHolders(many.kickers, rostersOf(4))).toHaveLength(16);
  });
});

describe("when Sleeper carries the picks, on the user's real kicker startups", () => {
  // A 12-team rookie draft, slot N = roster N. Before the commissioner's edit every team holds its own picks; after
  // it each pick sits on the roster that held it at the conversion (the fixture's holdersAtConversion).
  const rookieDraft = (s: FixtureStartup, status = "pre_draft") => ({
    draft_id: "rookie", season: s.draft.season, status, type: "linear", settings: { rounds: 4, teams: 12 },
    slot_to_roster_id: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [String(i + 1), i + 1])),
  }) as unknown as SleeperDraft;
  const converted = (s: FixtureStartup, movedEvery = 0): SleeperTradedPick[] => s.holdersAtConversion.map((holder, i) => ({
    season: String(s.draft.season), round: Math.floor(i / 12) + 1, roster_id: (i % 12) + 1, previous_owner_id: (i % 12) + 1,
    // `movedEvery`: a later trade moved every Nth pick to another roster.
    owner_id: movedEvery && i % movedEvery === 0 ? (holder % 12) + 1 : holder,
  }));
  const heldOf = (s: FixtureStartup) => kickerHolders(readStartup({ draft: s.draft, league: s.league, picks: asPicks(s.picks) }).kickers, rostersOf(12));

  it.each(KICKER_STARTUPS.map((s) => [s.label, s] as const))("%s: each team on its own picks is far under the line, the kicker picks put in is all of them", (_l, s) => {
    const held = heldOf(s);
    expect(held).toHaveLength(48);
    const before = kickerAgreement(held, rookieDraft(s), rostersOf(12), []);
    expect(before).toBeLessThan(KICKER_AGREEMENT / 2);
    expect(kickerAgreement(held, rookieDraft(s), rostersOf(12), converted(s))).toBe(1);
    const startup = { status: "complete" };
    expect(sleeperCarriesPicks({ startup, rookieDraft: rookieDraft(s), held, rosters: rostersOf(12), tradedPicks: [] })).toBe(false);
    expect(sleeperCarriesPicks({ startup, rookieDraft: rookieDraft(s), held, rosters: rostersOf(12), tradedPicks: converted(s) })).toBe(true);
    // Four picks in ten traded since (the most on the three at their rookie drafts): still Sleeper's.
    expect(kickerAgreement(held, rookieDraft(s), rostersOf(12), converted(s, 3))).toBeGreaterThan(0.6);
    expect(sleeperCarriesPicks({ startup, rookieDraft: rookieDraft(s), held, rosters: rostersOf(12), tradedPicks: converted(s, 3) })).toBe(true);
  });

  it("no rookie draft, no order, or a startup still going: the kickers; a rookie draft under way: Sleeper's", () => {
    const s = KICKER_STARTUPS[0];
    const held = heldOf(s), rosters = rostersOf(12);
    expect(sleeperCarriesPicks({ startup: { status: "complete" }, rookieDraft: null, held, rosters, tradedPicks: [] })).toBe(false);
    const noOrder = { ...rookieDraft(s), slot_to_roster_id: null, draft_order: null } as unknown as SleeperDraft;
    expect(kickerAgreement(held, noOrder, rosters, converted(s))).toBe(0);
    expect(sleeperCarriesPicks({ startup: { status: "complete" }, rookieDraft: noOrder, held, rosters, tradedPicks: converted(s) })).toBe(false);
    expect(sleeperCarriesPicks({ startup: { status: "drafting" }, rookieDraft: rookieDraft(s), held, rosters, tradedPicks: converted(s) })).toBe(false);
    expect(sleeperCarriesPicks({ startup: { status: "complete" }, rookieDraft: rookieDraft(s, "drafting"), held, rosters, tradedPicks: [] })).toBe(true);
    expect(sleeperCarriesPicks({ startup: { status: "complete" }, rookieDraft: rookieDraft(s, "complete"), held, rosters, tradedPicks: [] })).toBe(true);
    // A startup that took no kicker has nothing to stand in for Sleeper's picks.
    expect(sleeperCarriesPicks({ startup: { status: "complete" }, rookieDraft: rookieDraft(s), held: [], rosters, tradedPicks: [] })).toBe(true);
  });
});

describe("leagueStartupPicks", () => {
  const takers = [3, 3, 1, 2, 4, 4, 2, 1];
  const base = (drafts: SleeperDraft[], picks: SleeperDraftPick[], over: Partial<Parameters<typeof leagueStartupPicks>[0]> = {}) =>
    leagueStartupPicks({ league: NO_K, drafts, rosters: rostersOf(4), tradedPicks: [], picksByDraft: { d25: picks }, now: FEB, ...over });

  it("a kicker startup under way: the season's picks are the kickers taken so far", () => {
    const out = base([draft({ rounds: 25, status: "drafting" })], startupPicks(takers.slice(0, 5)));
    expect(out.spent).toEqual([]);
    expect(out.kickerSeasons).toEqual(["2027"]);
    expect(out.live).toMatchObject({ season: "2027", draftId: "d25", teams: 4, rounds: 4 });
    expect(out.live!.picks.map((k) => `${k.slot}:${k.holder}`)).toEqual(["1.01:3", "1.02:3", "1.03:1", "1.04:2", "2.01:4"]);
  });

  it("before the first pick the timing says kickers and the season has no pick yet", () => {
    const out = base([draft({ rounds: 25, status: "pre_draft" })], []);
    expect(out).toMatchObject({ spent: [], kickerSeasons: ["2027"], wantsTrades: false });
    expect(out.live).toMatchObject({ season: "2027", picks: [] });
  });

  it("a startup that takes the rookies spends the season, before it is finished too", () => {
    for (const status of ["pre_draft", "drafting", "complete"]) {
      const out = base([draft({ rounds: 25, status, start_time: JUNE })], []);
      expect(out).toMatchObject({ spent: ["2027"], kickerSeasons: [], live: null });
    }
  });

  it("finished, the rookie draft made but each team still on its own picks: still the kickers", () => {
    const rookie = draft({ rounds: 4, status: "pre_draft", type: "linear", draft_id: "r", slot_to_roster_id: { 1: 1, 2: 2, 3: 3, 4: 4 } } as never);
    const out = base([rookie, draft({ rounds: 25 })], startupPicks(takers));
    expect(out.live?.picks).toHaveLength(8);
  });

  it("the commissioner put the kicker picks in: Sleeper's own picks, and the season stays", () => {
    const rookie = draft({ rounds: 4, status: "pre_draft", type: "linear", draft_id: "r", slot_to_roster_id: { 1: 1, 2: 2, 3: 3, 4: 4 } } as never);
    const tradedPicks = takers.map((holder, i) => ({ season: "2027", round: Math.floor(i / 4) + 1, roster_id: (i % 4) + 1, owner_id: holder })) as SleeperTradedPick[];
    const out = base([rookie, draft({ rounds: 25 })], startupPicks(takers), { tradedPicks });
    expect(out).toMatchObject({ spent: [], kickerSeasons: ["2027"], live: null, wantsTrades: false });
  });

  it("the user's call wins: a startup read as kickers set to rookies, and the other way", () => {
    const d = draft({ rounds: 25 });
    expect(base([d], startupPicks(takers), { calls: { d25: "rookies" } })).toMatchObject({ spent: ["2027"], live: null });
    const june = draft({ rounds: 25, start_time: JUNE });
    expect(base([june], [], { calls: { d25: "kickers" } })).toMatchObject({ spent: [], kickerSeasons: ["2027"] });
  });

  it("asks for the trades only while a kicker that stands for a pick is on no roster", () => {
    const d = [draft({ rounds: 25 })];
    const allRostered = rostersOf(4, { 3: [kickerId(1), kickerId(2)], 1: [kickerId(3), kickerId(8)], 2: [kickerId(4), kickerId(7)], 4: [kickerId(5), kickerId(6)] });
    expect(base(d, startupPicks(takers), { rosters: allRostered }).wantsTrades).toBe(false);
    expect(base(d, startupPicks(takers)).wantsTrades).toBe(true);
    expect(base(d, startupPicks(takers), { trades: [] }).wantsTrades).toBe(false);
  });

  it("a season whose rookie draft is finished is not read at all", () => {
    const done = draft({ rounds: 4, draft_id: "r" });
    expect(startupsToRead([done, draft({ rounds: 25 })])).toEqual([]);
    expect(base([done, draft({ rounds: 25 })], startupPicks(takers))).toEqual({ spent: [], kickerSeasons: [], live: null, wantsTrades: false });
  });
});

describe("readLeagueStartup", () => {
  beforeEach(() => clearStartupPicksMemo());
  const input = (drafts: SleeperDraft[], rosters = rostersOf(4)) => ({ leagueId: "L1", league: NO_K, drafts, rosters, tradedPicks: [], now: FEB });
  const fetchers = (picks: SleeperDraftPick[] | null, trades: unknown[] | null = []) => ({
    draftPicks: vi.fn(async () => picks),
    transactions: vi.fn(async () => trades),
  }) as unknown as StartupFetchers & { draftPicks: ReturnType<typeof vi.fn>; transactions: ReturnType<typeof vi.fn> };

  it("a league with no startup to read makes no call", async () => {
    const f = fetchers([]);
    expect(await readLeagueStartup(input([draft({ rounds: 4, status: "pre_draft" })]), f)).toBeNull();
    expect(await readLeagueStartup(input([draft({ rounds: 4, draft_id: "r" }), draft({ rounds: 25 })]), f)).toBeNull();
    expect(f.draftPicks).not.toHaveBeenCalled();
    expect(f.transactions).not.toHaveBeenCalled();
  });

  it("a finished startup's picks are read once; one under way, every time", async () => {
    const f = fetchers(startupPicks([3, 3, 1, 2]), []);
    const done = input([draft({ rounds: 25 })]);
    await readLeagueStartup(done, f);
    await readLeagueStartup(done, f);
    expect(f.draftPicks).toHaveBeenCalledTimes(1);
    expect(f.draftPicks).toHaveBeenCalledWith("d25", false);
    const live = input([draft({ rounds: 25, status: "drafting", draft_id: "live" })]);
    await readLeagueStartup(live, f);
    await readLeagueStartup(live, f);
    expect(f.draftPicks).toHaveBeenCalledTimes(3);
    expect(f.draftPicks).toHaveBeenLastCalledWith("live", true);
  });

  it("a startup not started costs nothing", async () => {
    const f = fetchers([]);
    const out = await readLeagueStartup(input([draft({ rounds: 25, status: "pre_draft" })]), f);
    expect(out?.live).toMatchObject({ season: "2027", picks: [] });
    expect(f.draftPicks).not.toHaveBeenCalled();
  });

  it("reads the offseason's trades while a kicker is on no roster, and follows him", async () => {
    const f = fetchers(startupPicks([3, 3, 1, 2]), [{ type: "trade", status: "complete", status_updated: 5, adds: { [kickerId(2)]: 4 } }]);
    const out = await readLeagueStartup(input([draft({ rounds: 25 })]), f);
    expect(f.transactions).toHaveBeenCalledWith("L1", KICKER_TRADES_LEG);
    expect(out?.live?.picks.map((k) => k.holder)).toEqual([3, 4, 1, 2]);
    expect(out?.wantsTrades).toBe(false);
    // Every kicker on a roster: no trades read.
    clearStartupPicksMemo();
    const g = fetchers(startupPicks([3, 3, 1, 2]), []);
    await readLeagueStartup(input([draft({ rounds: 25 })], rostersOf(4, { 3: [kickerId(1), kickerId(2)], 1: [kickerId(3)], 2: [kickerId(4)] })), g);
    expect(g.transactions).not.toHaveBeenCalled();
  });

  it("trades that can't be read leave the kickers with the teams that took them", async () => {
    const f = fetchers(startupPicks([3, 3, 1, 2]), null);
    const out = await readLeagueStartup(input([draft({ rounds: 25 })]), f);
    expect(out?.live?.picks.map((k) => k.holder)).toEqual([3, 3, 1, 2]);
    expect(out?.wantsTrades).toBe(true);
  });

  it("throws when a startup's picks can't be read: never 'no kicker taken'", async () => {
    await expect(readLeagueStartup(input([draft({ rounds: 25 })]), fetchers(null))).rejects.toThrow(/unreadable/);
  });
});

describe("seasonRookieDraft", () => {
  const startup = draft({ rounds: 25 }), rookie = draft({ rounds: 4, draft_id: "r", status: "pre_draft" });
  it("the rookie-sized draft, wherever Sleeper lists it", () => {
    expect(seasonRookieDraft([startup, rookie], "2027")).toBe(rookie);
    expect(seasonRookieDraft([rookie, startup], "2027")).toBe(rookie);
  });
  it("a startup that took the rookies was the rookie draft; a kicker startup's isn't made yet", () => {
    expect(seasonRookieDraft([startup], "2027")).toBe(startup);
    expect(seasonRookieDraft([startup], "2027", { kickerSeasons: [] })).toBe(startup);
    expect(seasonRookieDraft([startup], "2027", { kickerSeasons: ["2027"] })).toBeNull();
    expect(seasonRookieDraft([startup], "2028")).toBeNull();
  });
});
