// League check's server read (site revamp R12): one league's public record from Sleeper. Both seasons' trades and
// pickups come back under the league asked for, the record starts the day the older league was made, a leg Sleeper
// didn't answer is named, and lineups come from the newest season with finished weeks.
import { describe, it, expect, vi } from "vitest";
import { readLeagueCheckFacts, transactionLegs, MAX_SEASONS_WALKED } from "@/lib/server/leagueCheck";
import { sleeperIdTime } from "@/lib/helpers/leagueCheck";

const NOW = "1319651454482399232";   // made January 2026
const LAST = "1182891644373245952";  // made January 2025
const OLDER = "1048598016568991744";
const STATE = { season: "2026", season_type: "regular", week: 13, leg: 13 };

const league = (id: string, season: string, previous: string | null, over: Record<string, unknown> = {}) => ({
  league_id: id, name: "Checked", season, status: "in_season", avatar: null, total_rosters: 2, previous_league_id: previous,
  roster_positions: ["QB", "RB", "BN", "BN"], settings: { playoff_week_start: 15, taxi_slots: 2 }, scoring_settings: {}, ...over,
});
const tx = (id: string, type: string, over: Record<string, unknown> = {}) => ({
  transaction_id: id, type, status: "complete", created: 1_760_000_000_000, status_updated: 1_760_000_500_000,
  roster_ids: [1, 2], adds: { p1: 1 }, drops: { p2: 2 }, draft_picks: [], creator: "o1", ...over,
});

interface Fake {
  state?: unknown;
  leagues?: Record<string, unknown>;
  /** `${leagueId}/${leg}` → that leg's transactions (a leg not listed is empty; null = Sleeper failed). */
  legs?: Record<string, unknown[] | null>;
  rosters?: Record<string, unknown>;
  drafts?: Record<string, unknown>;
  stats?: (season: string, week: number) => unknown;
  directory?: unknown;
}

function fakeSleeper(fake: Fake = {}) {
  const calls: string[] = [];
  const leagues: Record<string, unknown> = fake.leagues ?? { [NOW]: league(NOW, "2026", LAST), [LAST]: league(LAST, "2025", null) };
  const paced = vi.fn(async (url: string) => {
    calls.push(url.replace("https://api.sleeper.app/v1", ""));
    if (url.endsWith("/state/nfl")) return "state" in fake ? fake.state : STATE;
    if (url.endsWith("/players/nfl")) return "directory" in fake ? fake.directory : { q1: { position: "QB" }, q2: { position: "QB" }, r1: { position: "RB" } };
    const stats = url.match(/stats\/nfl\/regular\/(\d+)\/(\d+)$/);
    if (stats) return fake.stats ? fake.stats(stats[1], Number(stats[2])) : { q1: { gp: 1, off_snp: 60 }, q2: { gp: 1, off_snp: 60 }, r1: { gp: 1, off_snp: 40 } };
    const m = url.match(/league\/(\d+)(?:\/(\w+)(?:\/(\d+))?)?$/);
    if (!m) return null;
    const [, id, part, n] = m;
    if (!part) return leagues[id] ?? null;
    if (part === "rosters") return (fake.rosters && id in fake.rosters) ? fake.rosters[id] : [{ roster_id: 1, owner_id: "o1", co_owners: null, taxi: [] }, { roster_id: 2, owner_id: id === NOW ? "o2" : "gone", co_owners: ["co"], taxi: [] }];
    if (part === "users") return [{ user_id: "o1", display_name: "One", avatar: "av", is_owner: true }, { user_id: "o2", username: "two", display_name: "", avatar: null }];
    if (part === "drafts") return fake.drafts?.[id] ?? [];
    if (part === "transactions") { const key = `${id}/${n}`; return fake.legs && key in fake.legs ? fake.legs[key] : []; }
    if (part === "matchups") return [{ roster_id: 1, starters: ["q1", "r1"], players: ["q1", "r1"] }, { roster_id: 2, starters: ["q2", "0"], players: ["q2", "r1"] }];
    return null;
  });
  return { paced: paced as unknown as <T>(url: string) => Promise<T | null>, calls };
}

const read = async (fake: Fake = {}, leagueId = NOW) => {
  const sleeper = fakeSleeper(fake);
  const facts = await readLeagueCheckFacts({ leagueId, paced: sleeper.paced, now: Date.UTC(2026, 11, 3) });
  return { facts, calls: sleeper.calls };
};
const ok = async (fake: Fake = {}, leagueId = NOW) => {
  const { facts, calls } = await read(fake, leagueId);
  if ("failure" in facts) throw new Error(`failed: ${facts.failure}`);
  return { facts, calls };
};

describe("transactionLegs", () => {
  it("reads only the legs that have come in the season under way, every leg otherwise", () => {
    expect(transactionLegs({ season: "2026" }, STATE as never)).toEqual(Array.from({ length: 14 }, (_, i) => i + 1));
    expect(transactionLegs({ season: "2025" }, STATE as never)).toHaveLength(18);
    expect(transactionLegs({ season: "2026" }, { ...STATE, season_type: "post", week: 2, leg: 2 } as never)).toHaveLength(18);
    expect(transactionLegs({ season: "2027" }, { ...STATE, season_type: "off" } as never)).toHaveLength(18);
    expect(transactionLegs({ season: "2026" }, { ...STATE, week: 18, leg: 18 } as never)).toHaveLength(18);
  });
});

describe("readLeagueCheckFacts", () => {
  it("says the league isn't there when Sleeper is up and has nothing for the id", async () => {
    const { facts, calls } = await read({ leagues: {} });
    expect(facts).toEqual({ failure: "not-found" });
    // Nothing else was asked for.
    expect(calls.filter((c) => c.includes("transactions"))).toEqual([]);
  });

  it("says Sleeper is down when the NFL state doesn't come back, or the rosters don't", async () => {
    expect((await read({ state: null })).facts).toEqual({ failure: "sleeper-down" });
    expect((await read({ rosters: { [NOW]: null } })).facts).toEqual({ failure: "sleeper-down" });
  });

  it("files both seasons' trades and pickups under the league asked for", async () => {
    const { facts, calls } = await ok({
      legs: {
        [`${NOW}/3`]: [tx("t1", "trade"), tx("w1", "waiver"), tx("f1", "free_agent", { adds: { p9: 2 } }), tx("x1", "waiver_failed"), tx("c1", "commissioner")],
        [`${LAST}/18`]: [tx("t0", "trade", { status_updated: 1_740_000_000_000 }), tx("bad", "trade", { status: "failed" })],
      },
    });
    expect(facts.trades.map((t) => t.leagueId)).toEqual([NOW, NOW]);
    expect(facts.trades.map((t) => t.at)).toEqual([1_740_000_000_000, 1_760_000_500_000]);
    expect(facts.trades[1]).toMatchObject({ rosters: [1, 2], creator: "o1" });
    expect(facts.adds).toEqual([{ leagueId: NOW, at: 1_760_000_500_000, rosterId: 1 }, { leagueId: NOW, at: 1_760_000_500_000, rosterId: 2 }]);
    // This season: legs 1 to 14 (week 13 and one ahead). Last season: all 18.
    expect(calls.filter((c) => c.startsWith(`/league/${NOW}/transactions/`))).toHaveLength(14);
    expect(calls.filter((c) => c.startsWith(`/league/${LAST}/transactions/`))).toHaveLength(18);
    expect(facts.missing).toEqual([]);
  });

  it("starts the record the day the older league was made", async () => {
    const { facts } = await ok();
    expect(facts.recordFrom).toBe(sleeperIdTime(LAST));
    expect(new Date(facts.recordFrom).toISOString().slice(0, 7)).toBe("2025-01");
    // A league with no season before: its own first day.
    const first = await ok({ leagues: { [NOW]: league(NOW, "2026", null) } });
    expect(first.facts.recordFrom).toBe(sleeperIdTime(NOW));
    expect(first.facts.previousOwners).toBeNull();
    expect(first.facts.seasons).toEqual([{ leagueId: NOW, season: "2026" }]);
    expect(first.calls.some((c) => c.includes(LAST))).toBe(false);
  });

  it("names the legs Sleeper didn't answer instead of counting them as quiet weeks", async () => {
    const { facts } = await ok({ legs: { [`${NOW}/2`]: null, [`${LAST}/5`]: null, [`${LAST}/6`]: null } });
    expect(facts.missing).toEqual(["1 week of 2026 trades and pickups", "2 weeks of 2025 trades and pickups"]);
  });

  it("gives who owned each team a season ago, the owners' names and the commissioner", async () => {
    const { facts } = await ok();
    expect(facts.previousOwners).toEqual({ 1: "o1", 2: "gone" });
    expect(facts.rosters).toEqual([{ rosterId: 1, ownerId: "o1", coOwners: [] }, { rosterId: 2, ownerId: "o2", coOwners: ["co"] }]);
    expect(facts.users).toEqual([
      { userId: "o1", name: "One", avatar: "av", commissioner: true },
      { userId: "o2", name: "two", avatar: null, commissioner: false },
    ]);
    // Last season's owners unreadable: said, and turnover left unknown.
    const gap = await ok({ rosters: { [LAST]: null } });
    expect(gap.facts.previousOwners).toBeNull();
    expect(gap.facts.missing).toContain("last season's owners");
  });

  it("walks the league's seasons back, and stops at the cap", async () => {
    const three = await ok({ leagues: { [NOW]: league(NOW, "2026", LAST), [LAST]: league(LAST, "2025", OLDER), [OLDER]: league(OLDER, "2024", null) } });
    expect(three.facts.seasons.map((s) => s.season)).toEqual(["2026", "2025", "2024"]);
    expect(three.facts.olderSeasons).toBe(false);
    // Only this season and the one before are read for trades.
    expect(three.calls.some((c) => c.startsWith(`/league/${OLDER}/transactions`))).toBe(false);

    const ids = Array.from({ length: 10 }, (_, i) => String(BigInt(NOW) - BigInt(i) * BigInt("100000000000000000")));
    const chain = Object.fromEntries(ids.map((id, i) => [id, league(id, String(2026 - i), ids[i + 1] ?? null)]));
    const long = await ok({ leagues: chain });
    expect(long.facts.seasons).toHaveLength(MAX_SEASONS_WALKED);
    expect(long.facts.olderSeasons).toBe(true);
  });

  it("takes the chain to start where Sleeper no longer has the season before", async () => {
    const { facts } = await ok({ leagues: { [NOW]: league(NOW, "2026", LAST) } });
    expect(facts.seasons).toEqual([{ leagueId: NOW, season: "2026" }]);
    expect(facts.olderSeasons).toBe(false);
  });

  it("finds the startup draft in either season read", async () => {
    const { facts } = await ok({ drafts: { [LAST]: [{ settings: { rounds: 28 }, last_picked: 1_741_000_000_000 }], [NOW]: [{ settings: { rounds: 4 }, last_picked: 1_780_000_000_000 }] } });
    expect(facts.startupEnd).toBe(1_741_000_000_000);
  });

  it("reads this season's finished weeks of lineups", async () => {
    const { facts, calls } = await ok();
    expect(facts.lineupSeason).toBe("2026");
    // Week 13 is under way: weeks 1 to 12 are over.
    expect(facts.lineupWeeks.map((w) => w.week)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    expect(facts.lineupWeeks.every((w) => w.leagueId === NOW && w.season === "2026")).toBe(true);
    // Team 2 left a slot empty with a running back who played on the bench.
    expect(facts.lineupWeeks[0].marks).toEqual([{ r: 1, o: "o1", s: 2, d: 0, u: 0 }, { r: 2, o: "o2", s: 2, d: 1, u: 1 }]);
    expect(calls.filter((c) => c.includes("/matchups/"))).toHaveLength(12);
    expect(calls.filter((c) => c === "/players/nfl")).toHaveLength(1);
  });

  it("falls back to last season's lineups when the league has renewed for a season not yet played", async () => {
    const NEXT = "1400000000000000000";
    const { facts, calls } = await ok({
      state: { season: "2026", season_type: "post", week: 3, leg: 3 },
      leagues: { [NEXT]: league(NEXT, "2027", NOW), [NOW]: league(NOW, "2026", LAST), [LAST]: league(LAST, "2025", null) },
      rosters: { [NEXT]: [{ roster_id: 1, owner_id: "o1", co_owners: null, taxi: [] }, { roster_id: 2, owner_id: "new", co_owners: null, taxi: [] }] },
    }, NEXT);
    expect(facts.lineupSeason).toBe("2026");
    expect(facts.lineupWeeks).toHaveLength(14);
    // Filed under the league asked for, with the owner each team had that season.
    expect(facts.lineupWeeks[0]).toMatchObject({ leagueId: NEXT, season: "2026" });
    expect(facts.lineupWeeks[0].marks[1].o).toBe("o2");
    expect(calls.some((c) => c.startsWith(`/league/${NOW}/matchups/`))).toBe(true);
    expect(calls.some((c) => c.startsWith(`/league/${NEXT}/matchups/`))).toBe(false);
  });

  it("leaves out a week with no stats and says so; with no player list, says the lineups are missing", async () => {
    const some = await ok({ stats: (_season, week) => (week === 4 ? null : { q1: { gp: 1 }, q2: { gp: 1 }, r1: { gp: 1, off_snp: 30 } }) });
    expect(some.facts.lineupWeeks.map((w) => w.week)).not.toContain(4);
    expect(some.facts.missing).toEqual(["1 week of 2026 lineups"]);
    const none = await ok({ directory: null });
    expect(none.facts.lineupWeeks).toEqual([]);
    expect(none.facts.missing).toEqual(["the lineups (Sleeper's player list didn't load)"]);
  });

  it("reads no lineups before any week is over", async () => {
    const { facts, calls } = await ok({ state: { season: "2026", season_type: "regular", week: 1, leg: 1 }, leagues: { [NOW]: league(NOW, "2026", null) } });
    expect(facts.lineupSeason).toBeNull();
    expect(calls.some((c) => c.includes("/matchups/") || c === "/players/nfl")).toBe(false);
  });
});
