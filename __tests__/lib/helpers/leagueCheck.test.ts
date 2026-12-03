// League check (site revamp R12): a league read from Sleeper's public record is graded like the user's own leagues,
// what stands out is said in words, and the stay-or-leave rows never read a team's odds or hand out a verdict.
import { describe, it, expect } from "vitest";
import {
  buildLeagueCheck, ownTradesLine, parseLeagueCheckInput, rankAmong, sleeperIdTime, sortStayOrLeave, stayOrLeaveRows, weighLine,
  LEAGUE_CHECK_RULES, type LeagueCheckFacts, type StayOrLeaveInput,
} from "@/lib/helpers/leagueCheck";
import { buildOwnerBook, type OwnerLeagueInput, type OwnerTrade } from "@/lib/helpers/owners/ownerBook";
import { GRADE_MODEL } from "@/lib/helpers/owners/grades";
import type { SleeperLeague, TradeAttempt } from "@/lib/types";

const DAY = 86_400_000;
// Late December: the user's offers count toward "answered" from 2026-12-01 on.
const NOW = Date.UTC(2026, 11, 20);
const TEAMS = 12;

const LEAGUE = {
  league_id: "1100000000000000000", name: "Checked", season: "2026", status: "in_season", avatar: null, total_rosters: TEAMS,
  roster_positions: ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "SUPER_FLEX", ...Array(14).fill("BN")],
  settings: { taxi_slots: 4, best_ball: 0, type: 2, playoff_week_start: 15 }, scoring_settings: { rec: 1, bonus_rec_te: 0.5 }, previous_league_id: "1000000000000000000",
} as unknown as SleeperLeague;

const trade = (daysAgo: number, rosters: number[], leagueId = LEAGUE.league_id): OwnerTrade => ({ leagueId, at: NOW - daysAgo * DAY, rosters, adds: {}, drops: {}, picks: [], creator: null });

/** `count` two-team trades spread evenly over the last `days` days, rotating through the teams. */
const tradesOver = (count: number, days: number, leagueId = LEAGUE.league_id): OwnerTrade[] =>
  Array.from({ length: count }, (_, i) => trade(1 + Math.floor((i * (days - 2)) / Math.max(1, count)), [1 + (i % TEAMS), 1 + ((i + 5) % TEAMS)], leagueId));

function facts(over: Partial<LeagueCheckFacts> = {}): LeagueCheckFacts {
  const rosters = Array.from({ length: TEAMS }, (_, i) => ({ rosterId: i + 1, ownerId: `o${i + 1}`, coOwners: [] as string[] }));
  return {
    league: LEAGUE,
    seasons: [{ leagueId: LEAGUE.league_id, season: "2026" }, { leagueId: "1000000000000000000", season: "2025" }],
    olderSeasons: false,
    rosters,
    users: rosters.map((r, i) => ({ userId: r.ownerId, name: `Owner ${i + 1}`, avatar: null, commissioner: i === 0 })),
    previousOwners: Object.fromEntries(rosters.map((r) => [String(r.rosterId), r.ownerId])),
    startupEnd: 0,
    recordFrom: NOW - 600 * DAY,
    trades: [], adds: [], lineupWeeks: [], lineupSeason: null, missing: [], readAt: NOW,
    ...over,
  };
}

describe("sleeperIdTime", () => {
  it("reads when a league was made from its id", () => {
    // A league renewed for 2026 in January 2026.
    const at = sleeperIdTime("1319651454482399232");
    expect(new Date(at!).toISOString().slice(0, 7)).toBe("2026-01");
    // A later id is a later moment.
    expect(sleeperIdTime("1319651454499172352")!).toBeGreaterThan(at!);
  });
  it("answers null for anything that isn't an id", () => {
    expect(sleeperIdTime("abc")).toBeNull();
    expect(sleeperIdTime("12345")).toBeNull();
    expect(sleeperIdTime(null)).toBeNull();
  });
});

describe("parseLeagueCheckInput", () => {
  it("takes a league id, a Sleeper link or a username", () => {
    expect(parseLeagueCheckInput(" 1100000000000000000 ")).toEqual({ kind: "league", leagueId: "1100000000000000000" });
    expect(parseLeagueCheckInput("https://sleeper.com/leagues/1100000000000000000/matchup")).toEqual({ kind: "league", leagueId: "1100000000000000000" });
    expect(parseLeagueCheckInput("sleeper.app/league/1100000000000000000")).toEqual({ kind: "league", leagueId: "1100000000000000000" });
    expect(parseLeagueCheckInput("@some_owner")).toEqual({ kind: "user", username: "some_owner" });
    // A short number is a username, not a league.
    expect(parseLeagueCheckInput("12345")).toEqual({ kind: "user", username: "12345" });
  });
  it("says why nothing can be done with the rest", () => {
    expect(parseLeagueCheckInput("   ").kind).toBe("bad");
    expect(parseLeagueCheckInput("two words").kind).toBe("bad");
  });
});

describe("buildLeagueCheck", () => {
  it("grades the league with the app's own cutlines: a busy league an A, a dead one an F", () => {
    const perTeam = (cutline: number) => Math.ceil((cutline * TEAMS) / 2);
    const busy = buildLeagueCheck(facts({ trades: tradesOver(perTeam(GRADE_MODEL.league.trades.a) * 3, 600) }));
    const dead = buildLeagueCheck(facts({ trades: tradesOver(2, 600) }));
    expect(busy.activity?.activity.overall.read?.parts.find((p) => p.key === "trades")?.grade).toBe("A");
    expect(dead.activity?.grade).toBe("F");
    expect(busy.signs.some((s) => s.tone === "good" && s.text.startsWith("Active"))).toBe(true);
    expect(dead.signs.some((s) => s.tone === "bad" && s.text.startsWith("Inactive: grade F"))).toBe(true);
  });

  it("counts the record from where it begins, not from the league's first trade", () => {
    // One trade a month ago in a league whose record goes back 600 days: next to no activity.
    const quiet = buildLeagueCheck(facts({ trades: [trade(30, [1, 2])] }));
    const rate = quiet.activity?.activity.overall.tradesYear ?? 99;
    expect(rate).toBeLessThan(0.5);
    // Read as if the record began with that trade, the same league would look busy.
    const lg: OwnerLeagueInput = { leagueId: LEAGUE.league_id, name: "x", startupEnd: 0, names: {}, rosters: Array.from({ length: TEAMS }, (_, i) => ({ rosterId: i + 1, ownerId: `o${i + 1}`, players: [] })) };
    const fromFirstTrade = buildOwnerBook({ leagues: [lg], trades: [trade(31, [1, 2]), trade(1, [3, 4])], now: NOW, players: {}, values: {} });
    const withRecord = buildOwnerBook({ leagues: [lg], trades: [trade(31, [1, 2]), trade(1, [3, 4])], now: NOW, players: {}, values: {}, recordFrom: NOW - 600 * DAY });
    expect(withRecord.league(LEAGUE.league_id)!.tradesPerTeamYear!).toBeLessThan(fromFirstTrade.league(LEAGUE.league_id)!.tradesPerTeamYear! / 3);
  });

  it("starts a new league's record at the end of its startup draft", () => {
    const read = buildLeagueCheck(facts({ startupEnd: NOW - 100 * DAY, trades: [trade(200, [1, 2]), trade(50, [1, 2])] }));
    expect(read.activity?.activity.overall.trades).toBe(1);
    expect(read.activity?.activity.overall.from).toBe(NOW - 100 * DAY);
  });

  it("counts open teams and teams with a new owner; a co-owner taking over isn't a new owner", () => {
    const f = facts();
    f.rosters[11].ownerId = null;                              // an open team
    f.previousOwners = { ...f.previousOwners!, "1": "gone", "2": "gone2", "3": "gone3", "4": "gone4", "5": "co", "6": "gone6" };
    f.rosters[4].coOwners = ["co"];                            // last season's owner is still on the team
    const read = buildLeagueCheck(f);
    expect(read.openTeams).toBe(1);
    expect(read.changedHands).toBe(5);
    expect(read.teams.find((t) => t.rosterId === 5)?.changed).toBe(false);
    expect(read.teams.find((t) => t.rosterId === 12)).toMatchObject({ name: "No owner", grade: null, changed: null });
    expect(read.signs.map((s) => s.text)).toEqual(expect.arrayContaining(["1 of 12 teams has no owner.", "5 of 12 teams changed owners since last season."]));
    expect(read.signs.some((s) => s.text.startsWith("Every owner is back"))).toBe(false);
    // Four of twelve is an ordinary year in the user's leagues: counted, not called out.
    const four = facts();
    four.previousOwners = { ...four.previousOwners!, "1": "gone", "2": "gone2", "3": "gone3", "4": "gone4" };
    const ordinary = buildLeagueCheck(four);
    expect(ordinary.changedHands).toBe(4);
    expect(ordinary.signs.some((s) => s.text.includes("changed owners"))).toBe(false);
  });

  it("leaves turnover unsaid when there is no season before to compare", () => {
    const read = buildLeagueCheck(facts({ previousOwners: null, seasons: [{ leagueId: LEAGUE.league_id, season: "2026" }] }));
    expect(read.changedHands).toBeNull();
    expect(read.teams.every((t) => t.changed === null)).toBe(true);
    expect(read.signs.some((s) => s.text.includes("changed owners"))).toBe(false);
    expect(read.signs.some((s) => s.tone === "note" && s.text.startsWith("First season (2026)"))).toBe(true);
  });

  it("says when every owner is back, and how long the league has run", () => {
    const read = buildLeagueCheck(facts({ seasons: [{ leagueId: "c", season: "2026" }, { leagueId: "b", season: "2025" }, { leagueId: "a", season: "2024" }] }));
    expect(read.seasons).toBe(3);
    expect(read.firstSeason).toBe("2024");
    expect(read.signs.map((s) => s.text)).toEqual(expect.arrayContaining(["Every owner is back from last season.", "Running since 2024: season 3 of this league."]));
  });

  it("flags a one-quarterback league and a league that isn't dynasty", () => {
    const oneQb = { ...LEAGUE, roster_positions: ["QB", "RB", "WR", "TE", "FLEX", ...Array(20).fill("BN")] } as SleeperLeague;
    expect(buildLeagueCheck(facts({ league: oneQb })).signs.some((s) => s.tone === "bad" && s.text.startsWith("One quarterback"))).toBe(true);
    const redraft = { ...LEAGUE, roster_positions: ["QB", "RB", "WR", "SUPER_FLEX", "BN"], settings: { taxi_slots: 0, best_ball: 0, type: 0 } } as unknown as SleeperLeague;
    const read = buildLeagueCheck(facts({ league: redraft }));
    expect(read.dynasty).toBe(false);
    expect(read.signs[0]).toMatchObject({ tone: "bad" });
    expect(read.signs[0].text).toMatch(/^Not a dynasty league/);
  });

  it("counts owners graded F on this league, and says so at three", () => {
    // Teams 1 to 6 trade and pick up players all year; 7 to 12 do nothing.
    const trades = Array.from({ length: 60 }, (_, i) => trade(5 + i * 9, [1 + (i % 6), 1 + ((i + 1) % 6)]));
    const adds = Array.from({ length: 300 }, (_, i) => ({ leagueId: LEAGUE.league_id, at: NOW - (3 + i * 1.9) * DAY, rosterId: 1 + (i % 6) }));
    const read = buildLeagueCheck(facts({ trades, adds }));
    expect(read.failingOwners).toBe(6);
    expect(read.signs.some((s) => s.text.startsWith("6 owners grade F"))).toBe(true);
    expect(LEAGUE_CHECK_RULES.failingOwners).toBe(3);
  });

  it("carries what Sleeper didn't send and the commissioner's name", () => {
    const read = buildLeagueCheck(facts({ missing: ["2 weeks of 2025 trades and pickups"] }));
    expect(read.missing).toEqual(["2 weeks of 2025 trades and pickups"]);
    expect(read.commissioners).toEqual(["Owner 1"]);
    expect(read.teams[0].commissioner).toBe(true);
  });
});

describe("rankAmong", () => {
  it("places a score among the user's leagues", () => {
    expect(rankAmong(3.1, [4.4, 3.5, 2.2, 1.0])).toEqual({ rank: 3, of: 5 });
    expect(rankAmong(5, [4.4, 3.5])).toEqual({ rank: 1, of: 3 });
    expect(rankAmong(null, [1, 2])).toBeNull();
    expect(rankAmong(2, [])).toBeNull();
  });
});

// ── Stay or leave ────────────────────────────────────────────

const own = (id: string, name: string, season = "2026") => ({ league_id: id, name, season, total_rosters: 4 } as unknown as SleeperLeague);
const rosters4 = (mine = "me") => [
  { roster_id: 1, owner_id: mine, co_owners: null }, { roster_id: 2, owner_id: "a", co_owners: null },
  { roster_id: 3, owner_id: "b", co_owners: null }, { roster_id: 4, owner_id: "c", co_owners: null },
];
const bookLeague = (id: string): OwnerLeagueInput => ({
  leagueId: id, name: id, startupEnd: 0, names: { me: "Me", a: "A", b: "B", c: "C" },
  rosters: rosters4().map((r) => ({ rosterId: r.roster_id, ownerId: r.owner_id, players: [] })),
});
const offer = (leagueId: string, rosterId: number, status: TradeAttempt["status"], daysAgo = 1): TradeAttempt => ({
  id: `${leagueId}-${rosterId}-${status}-${daysAgo}-${Math.random()}`, user_id: "u", league_id: leagueId, partner_roster_id: rosterId, partner_name: "x",
  give_players: [], give_picks: [], receive_players: [], receive_picks: [], source: "FINDER", initiated_by: "ME", status,
  counter_details: null, attempted_at: new Date(NOW - daysAgo * DAY).toISOString(), resolved_at: null,
} as TradeAttempt);

function stayInput(over: Partial<StayOrLeaveInput> & { trades?: OwnerTrade[]; attempts?: TradeAttempt[] } = {}): StayOrLeaveInput {
  const { trades = [], attempts = [], ...rest } = over;
  const leagues = [own("L1", "Busy"), own("L2", "Dead")];
  const book = buildOwnerBook({
    leagues: [bookLeague("L1"), bookLeague("L2")], trades, attempts, now: NOW, players: {}, values: {}, myOwnerId: "me", recordFrom: NOW - 300 * DAY,
  });
  return {
    leagues, book, rosters: () => rosters4(), previousOwners: { L1: { 1: "me", 2: "a", 3: "b", 4: "c" }, L2: { 1: "me", 2: "a", 3: "b", 4: "c" } },
    myOwnerId: "me", plan: () => "", runs: () => false, paidSeasons: () => [], awaitingRenewal: () => false, ...rest,
  };
}
/** Enough trades in L1 for an A: every team trading every other week. */
const busyTrades = (id = "L1") => Array.from({ length: 80 }, (_, i) => trade(2 + i * 3.6, [1 + (i % 4), 1 + ((i + 1) % 4)], id));

describe("stayOrLeaveRows", () => {
  it("lists a dead league's grade as something to weigh and an active league's as a reason to stay", () => {
    const rows = stayOrLeaveRows(stayInput({ trades: busyTrades() }));
    const [busy, dead] = rows;
    expect(busy.activity?.grade).toBe("A");
    expect(busy.concerns).toEqual([]);
    expect(busy.holds).toEqual(expect.arrayContaining(["Active league: grade A."]));
    expect(dead.activity?.grade).toBe("F");
    expect(dead.concerns.some((c) => c.startsWith("Inactive: grade F"))).toBe(true);
  });

  it("shows the user's own trades there as a fact, never as something to weigh", () => {
    // Measured 12/03: the three leagues where the user has made no trade are all ones they are keeping.
    const [busy, dead] = stayOrLeaveRows(stayInput({ trades: busyTrades() }));
    expect(dead.mine).toEqual({ trades: 0, from: NOW - 300 * DAY });
    expect(dead.concerns.some((c) => /trade/.test(c) && /you/i.test(c))).toBe(false);
    expect(dead.holds.some((h) => /trade/.test(h))).toBe(false);
    expect(ownTradesLine(dead.mine)).toMatch(/^no trades of your own here since [A-Z][a-z]+ 20[0-9]{2}$/);
    expect(busy.mine?.trades).toBeGreaterThan(0);
    expect(ownTradesLine(busy.mine)).toMatch(/^[0-9]+ trades of your own here since/);
    expect(ownTradesLine(null)).toBeNull();
    expect(busy.recentScore).toBeGreaterThan(dead.recentScore ?? 0);
  });

  it("counts the user's offers left unanswered, from four settled offers on", () => {
    const three = [offer("L2", 2, "NO_RESPONSE"), offer("L2", 3, "NO_RESPONSE"), offer("L2", 4, "NO_RESPONSE")];
    const [, few] = stayOrLeaveRows(stayInput({ attempts: three }));
    expect(few.offers).toEqual({ settled: 3, answered: 0 });
    expect(few.concerns.some((c) => c.includes("unanswered"))).toBe(false);
    const [, many] = stayOrLeaveRows(stayInput({ attempts: [...three, offer("L2", 2, "NO_RESPONSE", 2), offer("L2", 3, "DECLINED", 2)] }));
    expect(many.offers).toEqual({ settled: 5, answered: 1 });
    expect(many.concerns).toEqual(expect.arrayContaining(["4 of your 5 offers here went unanswered."]));
    // Half or more answered isn't a concern; an offer still open isn't settled.
    const [, fine] = stayOrLeaveRows(stayInput({ attempts: [offer("L2", 2, "DECLINED"), offer("L2", 3, "COUNTERED"), offer("L2", 4, "NO_RESPONSE"), offer("L2", 2, "NO_RESPONSE", 2), offer("L2", 3, "PENDING", 2)] }));
    expect(fine.offers).toEqual({ settled: 4, answered: 2 });
    expect(fine.concerns.some((c) => c.includes("unanswered"))).toBe(false);
  });

  it("counts open teams and new owners, never the user's own team", () => {
    const rosters = [{ roster_id: 1, owner_id: "me", co_owners: null }, { roster_id: 2, owner_id: "new1", co_owners: null }, { roster_id: 3, owner_id: "new2", co_owners: null }, { roster_id: 4, owner_id: null, co_owners: null }];
    const [row] = stayOrLeaveRows(stayInput({ rosters: () => rosters, previousOwners: { L1: { 1: "someone-else", 2: "a", 3: "b", 4: "c" }, L2: null } }));
    expect(row.openTeams).toBe(1);
    expect(row.changedHands).toBe(2);
    expect(row.concerns).toEqual(expect.arrayContaining(["1 of 4 teams has no owner.", "2 of 4 teams changed owners since last season."]));
  });

  it("leaves turnover unsaid until last season's owners are read", () => {
    const [row] = stayOrLeaveRows(stayInput({ previousOwners: {} }));
    expect(row.changedHands).toBeNull();
  });

  it("notes what pulls the other way: seasons paid ahead and a league the user runs", () => {
    const [row] = stayOrLeaveRows(stayInput({ runs: (id) => id === "L1", paidSeasons: () => [2025, 2026, 2027, 2028] }));
    expect(row.paidAhead).toEqual([2027, 2028]);
    expect(row.holds).toEqual(expect.arrayContaining(["You run it.", "Paid ahead: 2027, 2028."]));
  });

  it("never reads a team's odds and never says leave", () => {
    const rows = stayOrLeaveRows(stayInput({ trades: busyTrades(), plan: () => "leaving" }));
    const words = rows.flatMap((r) => [...r.concerns, ...r.holds]).join(" ").toLowerCase();
    expect(words).not.toMatch(/odds|playoff|leave\b|should/);
    expect(rows[0].plan).toBe("leaving");
    // The input has nowhere to put odds at all.
    expect(Object.keys(stayInput())).not.toContain("odds");
  });

  it("puts the most to weigh first, then the lowest grade", () => {
    const sorted = sortStayOrLeave(stayOrLeaveRows(stayInput({ trades: busyTrades() })));
    expect(sorted.map((r) => r.name)).toEqual(["Dead", "Busy"]);
    expect(weighLine(0)).toBe("Nothing stands out");
    expect(weighLine(1)).toBe("1 thing to weigh");
    expect(weighLine(3)).toBe("3 things to weigh");
  });

  it("still lists every league before the owner book has loaded", () => {
    const rows = stayOrLeaveRows({ ...stayInput(), book: null });
    expect(rows.map((r) => r.activity)).toEqual([null, null]);
    expect(rows.every((r) => r.concerns.length === 0 && r.score === null)).toBe(true);
  });
});
