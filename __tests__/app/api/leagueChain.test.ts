import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import * as C from "@/lib/constants";

// POST /api/league-chain (site revamp R4): the browser sends league ids only; what a league renewed
// from is read from Sleeper here. Sleeper's 404 means "no such league" (the chain starts after it);
// any other failure leaves the league unresolved with nothing saved.

const h = vi.hoisted(() => ({ checkRateLimit: vi.fn() }));
vi.mock("@/lib/rateLimit", () => ({ checkRateLimit: h.checkRateLimit }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => Promise<unknown>) => () => fn() }));
vi.mock("@/lib/server/sleeperBudget", () => ({ waitForSleeperSlot: async () => {} }));
// No service role here: every chain is walked through Sleeper and nothing is saved.
vi.mock("@/lib/supabaseAdmin", () => ({ getSupabaseAdmin: () => null }));

import { POST } from "@/app/api/league-chain/route";

type Answer = { season: string; previous_league_id: string | null } | number;
let sleeper: Record<string, Answer> = {};
let calls: string[] = [];

const post = (body: unknown) => POST(new NextRequest("http://localhost/api/league-chain", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));

beforeEach(() => {
  sleeper = {};
  calls = [];
  h.checkRateLimit.mockResolvedValue({ allowed: true });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const id = url.split("/league/")[1];
    calls.push(id);
    const answer = sleeper[id];
    if (typeof answer === "number") return { ok: false, status: answer, headers: new Headers(), json: async () => null };
    if (!answer) return { ok: false, status: 404, headers: new Headers(), json: async () => null };
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({ league_id: id, ...answer }) };
  }));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("POST /api/league-chain", () => {
  it("rejects a body that isn't a list of Sleeper league ids", async () => {
    expect((await post("{")).status).toBe(400);
    expect((await post({ leagueIds: [] })).status).toBe(400);
    expect((await post({ leagueIds: ["abc"] })).status).toBe(400);
    expect((await post({ leagueIds: Array.from({ length: C.LEAGUE_CHAIN_LEAGUES_PER_REQUEST + 1 }, (_, i) => String(1000 + i)) })).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("walks a league back to its first season through Sleeper (\"0\" = no season before)", async () => {
    sleeper = { 102: { season: "2026", previous_league_id: "101" }, 101: { season: "2025", previous_league_id: "0" } };
    const res = await post({ leagueIds: ["102"] });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.unresolved).toEqual([]);
    expect(body.facts).toEqual(expect.arrayContaining([
      { leagueId: "102", chainId: "101", season: "2026", previousLeagueId: "101" },
      { leagueId: "101", chainId: "101", season: "2025", previousLeagueId: null },
    ]));
  });

  it("starts the chain after a season Sleeper answers 404 for", async () => {
    sleeper = { 102: { season: "2026", previous_league_id: "101" } };
    const body = await (await post({ leagueIds: ["102"] })).json();
    expect(body).toEqual({ facts: [{ leagueId: "102", chainId: "102", season: "2026", previousLeagueId: null }], unresolved: [] });
  });

  it("leaves a league unresolved when Sleeper fails, and stops asking after a 429", async () => {
    sleeper = { 102: { season: "2026", previous_league_id: "101" }, 101: 500 };
    expect(await (await post({ leagueIds: ["102"] })).json()).toEqual({ facts: [], unresolved: ["102"] });

    sleeper = { 102: 429, 202: { season: "2026", previous_league_id: null }, 302: { season: "2026", previous_league_id: null }, 402: { season: "2026", previous_league_id: null }, 502: { season: "2026", previous_league_id: null }, 602: { season: "2026", previous_league_id: null } };
    const body = await (await post({ leagueIds: ["102", "202", "302", "402", "502", "602"] })).json();
    expect(body.unresolved).toContain("102");
    // Calls already under way finish; none is started after Sleeper said slow down.
    expect(body.unresolved.length).toBeGreaterThan(1);
  });

  it("answers the rate limiter's refusal", async () => {
    h.checkRateLimit.mockResolvedValue({ allowed: false, response: new Response(null, { status: 429 }) });
    expect((await post({ leagueIds: ["102"] })).status).toBe(429);
  });
});
