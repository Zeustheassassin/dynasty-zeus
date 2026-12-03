import { describe, it, expect, vi, beforeEach } from "vitest";

// The league chain's server side (site revamp R4, migration 125): a league met for the first time is
// walked back to its first season (league_chain, then Draft History's sleeper_league_seasons, then
// Sleeper) and saved; a renewed league is one new row on a chain already saved; a walk cut short
// saves nothing.

interface ChainRow { league_id: string; chain_id: string; season: string; previous_league_id: string | null }
const store = vi.hoisted(() => ({
  chain: new Map<string, { league_id: string; chain_id: string; season: string; previous_league_id: string | null }>(),
  seasons: new Map<string, { league_id: string; season: string; previous_league_id: string | null }>(),
  admin: true,
  upserts: 0,
}));

vi.mock("@/lib/supabaseAdmin", () => ({
  getSupabaseAdmin: () => (store.admin ? {
    from: (table: string) => ({
      select: () => ({
        in: async (column: string, ids: string[]) => {
          const rows = table === "league_chain" ? [...store.chain.values()] : [...store.seasons.values()];
          return { data: rows.filter((r) => ids.includes(String((r as unknown as Record<string, unknown>)[column]))), error: null };
        },
      }),
      upsert: async (rows: ChainRow[], opts: { ignoreDuplicates?: boolean }) => {
        store.upserts++;
        for (const row of rows) if (!(opts.ignoreDuplicates && store.chain.has(row.league_id))) store.chain.set(row.league_id, row);
        return { error: null };
      },
    }),
  } : null),
}));

import { resolveLeagueChains, type LeagueLinkFetcher } from "@/lib/server/leagueChain";

/** Sleeper as a table: league id -> [season, previous]; "FAIL" = the request fails; absent = unknown league. */
function sleeper(leagues: Record<string, [string, string | null] | "FAIL">): { fetchLink: LeagueLinkFetcher; calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    fetchLink: async (id) => {
      calls.push(id);
      const hit = leagues[id];
      if (hit === "FAIL") return undefined;
      if (!hit) return null;
      return { season: hit[0], previousLeagueId: hit[1] };
    },
  };
}

const byId = <T extends { leagueId: string }>(facts: T[]): Record<string, T> => Object.fromEntries(facts.map((f) => [f.leagueId, f]));

beforeEach(() => {
  store.chain.clear();
  store.seasons.clear();
  store.admin = true;
  store.upserts = 0;
});

describe("resolveLeagueChains", () => {
  it("walks a league met for the first time back to its first season and saves every season", async () => {
    const s = sleeper({ 102: ["2026", "101"], 101: ["2025", "100"], 100: ["2024", null] });
    const out = await resolveLeagueChains(["102"], s.fetchLink);
    expect(out.unresolved).toEqual([]);
    expect(byId(out.facts)).toEqual({
      102: { leagueId: "102", chainId: "100", season: "2026", previousLeagueId: "101" },
      101: { leagueId: "101", chainId: "100", season: "2025", previousLeagueId: "100" },
      100: { leagueId: "100", chainId: "100", season: "2024", previousLeagueId: null },
    });
    expect([...store.chain.keys()].sort()).toEqual(["100", "101", "102"]);
  });

  it("answers a saved league from the table with no Sleeper call", async () => {
    store.chain.set("101", { league_id: "101", chain_id: "100", season: "2025", previous_league_id: "100" });
    store.chain.set("100", { league_id: "100", chain_id: "100", season: "2024", previous_league_id: null });
    const s = sleeper({});
    const out = await resolveLeagueChains(["101"], s.fetchLink);
    expect(s.calls).toEqual([]);
    expect(out.facts.map((f) => f.leagueId).sort()).toEqual(["100", "101"]);
    expect(store.upserts).toBe(0);
  });

  it("adds a renewed league to the chain already saved with one Sleeper call", async () => {
    store.chain.set("101", { league_id: "101", chain_id: "100", season: "2026", previous_league_id: "100" });
    store.chain.set("100", { league_id: "100", chain_id: "100", season: "2025", previous_league_id: null });
    const s = sleeper({ 102: ["2027", "101"] });
    const out = await resolveLeagueChains(["102"], s.fetchLink);
    expect(s.calls).toEqual(["102"]);
    expect(byId(out.facts)[102]).toEqual({ leagueId: "102", chainId: "100", season: "2027", previousLeagueId: "101" });
    expect(out.facts).toHaveLength(3);
    expect(store.chain.get("102")?.chain_id).toBe("100");
  });

  it("reads Draft History's saved seasons before asking Sleeper", async () => {
    store.seasons.set("102", { league_id: "102", season: "2026", previous_league_id: "101" });
    store.seasons.set("101", { league_id: "101", season: "2025", previous_league_id: null });
    const s = sleeper({});
    const out = await resolveLeagueChains(["102"], s.fetchLink);
    expect(s.calls).toEqual([]);
    expect(byId(out.facts)[102].chainId).toBe("101");
  });

  it("saves nothing for a league whose walk was cut short, and says so", async () => {
    const s = sleeper({ 102: ["2026", "101"], 101: "FAIL", 201: ["2026", null] });
    const out = await resolveLeagueChains(["102", "201"], s.fetchLink);
    expect(out.unresolved).toEqual(["102"]);
    expect(out.facts.map((f) => f.leagueId)).toEqual(["201"]);
    expect([...store.chain.keys()]).toEqual(["201"]);
  });

  it("starts the chain at the season after one Sleeper no longer knows", async () => {
    const s = sleeper({ 102: ["2026", "101"] }); // 101 is unknown to Sleeper
    const out = await resolveLeagueChains(["102"], s.fetchLink);
    expect(out.unresolved).toEqual([]);
    expect(out.facts).toEqual([{ leagueId: "102", chainId: "102", season: "2026", previousLeagueId: null }]);
  });

  it("never re-points a league already saved", async () => {
    store.chain.set("102", { league_id: "102", chain_id: "102", season: "2026", previous_league_id: null });
    const s = sleeper({ 102: ["2026", "101"], 101: ["2025", null] });
    const out = await resolveLeagueChains(["102"], s.fetchLink);
    expect(out.facts).toEqual([{ leagueId: "102", chainId: "102", season: "2026", previousLeagueId: null }]);
    expect(s.calls).toEqual([]);
  });

  it("returns an unknown league as unresolved", async () => {
    const out = await resolveLeagueChains(["404404"], sleeper({}).fetchLink);
    expect(out).toEqual({ facts: [], unresolved: ["404404"] });
  });

  it("stops starting Sleeper calls once told to, leaving those leagues unresolved", async () => {
    const s = sleeper({ 101: ["2026", null], 201: ["2026", null] });
    const out = await resolveLeagueChains(["101", "201"], s.fetchLink, () => true);
    expect(s.calls).toEqual([]);
    expect(out.unresolved.sort()).toEqual(["101", "201"]);
    expect(store.chain.size).toBe(0);
  });

  it("gives the same answer with no service role (nothing read or saved)", async () => {
    store.admin = false;
    const s = sleeper({ 102: ["2026", "101"], 101: ["2025", null] });
    const out = await resolveLeagueChains(["102"], s.fetchLink);
    expect(byId(out.facts)[102].chainId).toBe("101");
    expect(out.facts).toHaveLength(2);
    expect(store.chain.size).toBe(0);
  });

  it("stops on a loop in bad data", async () => {
    const s = sleeper({ 102: ["2026", "101"], 101: ["2025", "102"] });
    const out = await resolveLeagueChains(["102"], s.fetchLink);
    expect(out.unresolved).toEqual(["102"]);
    expect(store.chain.size).toBe(0);
  });
});
