import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import * as C from "@/lib/constants";

// Characterization of the /api/sleeper/* proxy routes (10, then user-drafts 2026-11-28), written BEFORE they are collapsed
// into a shared helper (audit Batch 6). Pins per-route: param validation, upstream URL,
// revalidate window, ?bypass behavior, and 502 shape. The rate limit is one shared Sleeper
// bucket for every route since 10/10 (Sleeper call-budget Stage 3), and Sleeper's own 429
// comes back as a 429 with a Retry-After instead of a 502. Since Stage 4 the routes cache through
// unstable_cache (fetchSleeperJson) rather than fetch's own revalidate, so the global Sleeper budget
// counts only calls that reach Sleeper — each one takes an interactive slot.

const h = vi.hoisted(() => ({ checkRateLimit: vi.fn() }));
vi.mock("@/lib/rateLimit", () => ({ checkRateLimit: h.checkRateLimit }));

// unstable_cache needs Next's incremental cache, which only exists inside a running server. Stand
// in with a pass-through that records each cached call's key and revalidate window.
const nc = vi.hoisted(() => ({ cached: [] as { key: string[]; revalidate: number }[] }));
vi.mock("next/cache", () => ({
  unstable_cache: (fn: () => Promise<unknown>, key: string[], opts: { revalidate: number }) => () => {
    nc.cached.push({ key, revalidate: opts.revalidate });
    return fn();
  },
}));
const budget = vi.hoisted(() => ({ slots: [] as string[] }));
vi.mock("@/lib/server/sleeperBudget", () => ({
  waitForSleeperSlot: async (priority: string) => { budget.slots.push(priority); },
}));

const B = C.SLEEPER_BASE_URL;
const BAD_ID = ["abc", "12a", "", "1".repeat(31), "1/2", "..%2f"];

interface Spec {
  name: string;
  // ctx is `never` so every route's own params shape is assignable; the call site casts.
  load: () => Promise<{ GET: (req: NextRequest, ctx: never) => Promise<NextResponse> }>;
  params: Record<string, string>;
  upstream: string;
  revalidate: number;
  bypass: boolean;
  errorBody: unknown;
  badParams: Record<string, string>[];
}

const FAIL = { error: "Upstream Sleeper request failed" };
const specs: Spec[] = [
  {
    name: "draft picks", params: { draftId: "999" },
    load: () => import("@/app/api/sleeper/draft/[draftId]/picks/route"),
    // ?bypass=1 since 2026-11-28: All My Drafts fetches a draft whose last pick moved straight from Sleeper.
    upstream: `${B}/draft/999/picks`, revalidate: C.SLEEPER_DRAFT_PICKS_REVALIDATE_S, bypass: true, errorBody: FAIL,
    badParams: BAD_ID.map((draftId) => ({ draftId })),
  },
  {
    // Startup draft plan S1 (2026-12-09): a startup's own trades during the draft.
    name: "draft traded picks", params: { draftId: "999" },
    load: () => import("@/app/api/sleeper/draft/[draftId]/traded-picks/route"),
    upstream: `${B}/draft/999/traded_picks`, revalidate: C.SLEEPER_DRAFT_TRADED_PICKS_REVALIDATE_S, bypass: true, errorBody: FAIL,
    badParams: BAD_ID.map((draftId) => ({ draftId })),
  },
  {
    name: "league drafts", params: { leagueId: "123" },
    load: () => import("@/app/api/sleeper/league/[leagueId]/drafts/route"),
    upstream: `${B}/league/123/drafts`, revalidate: C.SLEEPER_LEAGUE_DRAFTS_REVALIDATE_S, bypass: true, errorBody: FAIL,
    badParams: BAD_ID.map((leagueId) => ({ leagueId })),
  },
  {
    name: "league matchups", params: { leagueId: "123", week: "5" },
    load: () => import("@/app/api/sleeper/league/[leagueId]/matchups/[week]/route"),
    upstream: `${B}/league/123/matchups/5`, revalidate: C.SLEEPER_LEAGUE_MATCHUPS_REVALIDATE_S, bypass: true, errorBody: FAIL,
    badParams: [
      ...BAD_ID.map((leagueId) => ({ leagueId, week: "5" })),
      ...["0", "23", "1.5", "x", "-1"].map((week) => ({ leagueId: "123", week })),
    ],
  },
  {
    name: "league rosters", params: { leagueId: "123" },
    load: () => import("@/app/api/sleeper/league/[leagueId]/rosters/route"),
    upstream: `${B}/league/123/rosters`, revalidate: C.SLEEPER_LEAGUE_ROSTERS_REVALIDATE_S, bypass: true, errorBody: FAIL,
    badParams: BAD_ID.map((leagueId) => ({ leagueId })),
  },
  {
    name: "league info", params: { leagueId: "123" },
    load: () => import("@/app/api/sleeper/league/[leagueId]/route"),
    upstream: `${B}/league/123`, revalidate: C.SLEEPER_LEAGUE_INFO_REVALIDATE_S, bypass: false, errorBody: { error: "Upstream error" },
    badParams: BAD_ID.map((leagueId) => ({ leagueId })),
  },
  {
    name: "league traded picks", params: { leagueId: "123" },
    load: () => import("@/app/api/sleeper/league/[leagueId]/traded-picks/route"),
    upstream: `${B}/league/123/traded_picks`, revalidate: C.SLEEPER_LEAGUE_TRADED_PICKS_REVALIDATE_S, bypass: true, errorBody: FAIL,
    badParams: BAD_ID.map((leagueId) => ({ leagueId })),
  },
  {
    name: "league transactions", params: { leagueId: "123", week: "0" },
    load: () => import("@/app/api/sleeper/league/[leagueId]/transactions/[week]/route"),
    upstream: `${B}/league/123/transactions/0`, revalidate: C.SLEEPER_LEAGUE_TRANSACTIONS_REVALIDATE_S, bypass: true, errorBody: FAIL,
    // week 0 is valid here (offseason), unlike matchups
    badParams: [
      ...BAD_ID.map((leagueId) => ({ leagueId, week: "5" })),
      ...["23", "1.5", "x", "-1"].map((week) => ({ leagueId: "123", week })),
    ],
  },
  {
    name: "league users", params: { leagueId: "123" },
    load: () => import("@/app/api/sleeper/league/[leagueId]/users/route"),
    upstream: `${B}/league/123/users`, revalidate: C.SLEEPER_LEAGUE_USERS_REVALIDATE_S, bypass: true, errorBody: FAIL,
    badParams: BAD_ID.map((leagueId) => ({ leagueId })),
  },
  {
    name: "user leagues", params: { userId: "456", year: "2026" },
    load: () => import("@/app/api/sleeper/user-leagues/[userId]/[year]/route"),
    upstream: `${B}/user/456/leagues/nfl/2026`, revalidate: C.SLEEPER_USER_LEAGUES_REVALIDATE_S, bypass: false, errorBody: FAIL,
    badParams: [
      ...BAD_ID.map((userId) => ({ userId, year: "2026" })),
      ...["26", "20260", "abcd", ""].map((year) => ({ userId: "456", year })),
    ],
  },
  {
    // All My Drafts (2026-11-28): every draft the user is in for a season, in one call.
    name: "user drafts", params: { userId: "456", season: "2027" },
    load: () => import("@/app/api/sleeper/user-drafts/[userId]/[season]/route"),
    upstream: `${B}/user/456/drafts/nfl/2027`, revalidate: C.SLEEPER_USER_DRAFTS_REVALIDATE_S, bypass: true, errorBody: FAIL,
    badParams: [
      ...BAD_ID.map((userId) => ({ userId, season: "2027" })),
      ...["27", "20270", "abcd", ""].map((season) => ({ userId: "456", season })),
    ],
  },
  {
    name: "user by username", params: { username: "john_doe-1.x" },
    load: () => import("@/app/api/sleeper/user/[username]/route"),
    upstream: `${B}/user/john_doe-1.x`, revalidate: C.SLEEPER_USER_REVALIDATE_S, bypass: false, errorBody: { error: "Upstream error" },
    badParams: ["", "a b", "a/b", "x".repeat(51), "a?b"].map((username) => ({ username })),
  },
];

const fetchMock = vi.fn();
beforeEach(() => {
  h.checkRateLimit.mockReset();
  h.checkRateLimit.mockResolvedValue({ allowed: true, remaining: 59 });
  nc.cached = [];
  budget.slots = [];
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ ok: 1 })));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const call = (s: Spec, params: Record<string, string>, qs = "") =>
  s.load().then((m) => m.GET(new NextRequest(`http://localhost/api/sleeper/x${qs}`), { params: Promise.resolve(params) } as never));

describe.each(specs)("/api/sleeper proxy: $name", (s) => {
  it("proxies the upstream URL with the configured revalidate window and the shared Sleeper bucket", async () => {
    const res = await call(s, s.params);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toBe(s.upstream);
    // The Data Cache wrapper holds the revalidate window; the fetch inside it is uncached.
    expect(opts).toEqual({ cache: "no-store" });
    expect(nc.cached).toEqual([{ key: ["sleeper-json", s.upstream], revalidate: s.revalidate }]);
    expect(s.revalidate).toBeGreaterThan(0);
    // The call that reaches Sleeper takes one interactive slot in the global budget.
    expect(budget.slots).toEqual(["interactive"]);
    // Every route draws from ONE per-IP bucket (10/10) — a separate 60/min bucket per route let a
    // League Overview pass and a Refresh 429 each other on rosters while other routes sat idle.
    expect(h.checkRateLimit.mock.calls[0].slice(1)).toEqual([
      C.SLEEPER_PROXY_RPM_PER_IP, 60_000, C.SLEEPER_PROXY_RATE_LIMIT_KEY,
    ]);
  });

  it("returns the rate-limit response without fetching when limited", async () => {
    const limited = NextResponse.json({ error: "slow down" }, { status: 429 });
    h.checkRateLimit.mockResolvedValue({ allowed: false, response: limited });
    const res = await call(s, s.params);
    expect(res.status).toBe(429);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(budget.slots).toEqual([]);
  });

  it("rejects invalid params with 400 and never calls Sleeper", async () => {
    for (const bad of s.badParams) {
      const res = await call(s, bad);
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(budget.slots).toEqual([]);
  });

  it(s.bypass ? "?bypass=1 skips the Data Cache" : "ignores ?bypass (always uses the Data Cache)", async () => {
    await call(s, s.params, "?bypass=1");
    expect(fetchMock.mock.calls[0]).toEqual([s.upstream, { cache: "no-store" }]);
    expect(nc.cached).toEqual(s.bypass ? [] : [{ key: ["sleeper-json", s.upstream], revalidate: s.revalidate }]);
    expect(budget.slots).toEqual(["interactive"]);
  });

  it("maps upstream non-OK to 502 with the route's error body", async () => {
    fetchMock.mockImplementation(async () => new Response("nope", { status: 500 }));
    const res = await call(s, s.params);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual(s.errorBody);
  });

  it("passes Sleeper's own 429 through with its Retry-After, or a default when it sends none", async () => {
    fetchMock.mockImplementation(async () => new Response("slow", { status: 429, headers: { "Retry-After": "12" } }));
    let res = await call(s, s.params);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("12");

    for (const header of [undefined, "Wed, 21 Oct 2026 07:28:00 GMT", "soon"]) {
      fetchMock.mockImplementation(async () =>
        new Response("slow", { status: 429, headers: header ? { "Retry-After": header } : {} }));
      res = await call(s, s.params);
      expect(res.status, String(header)).toBe(429);
      expect(res.headers.get("Retry-After"), String(header)).toBe(String(C.SLEEPER_UPSTREAM_RETRY_AFTER_S));
    }
  });

  it("maps a thrown fetch to 502", async () => {
    fetchMock.mockRejectedValue(new Error("network down"));
    const res = await call(s, s.params);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual(s.errorBody);
  });
});
