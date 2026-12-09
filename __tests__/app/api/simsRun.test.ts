// Tests for POST /api/sims/run (site revamp R6): the account's own season sims on the server. The engine
// (lib/server/simRun.ts) is mocked here; the cron's test covers it. What this file pins: the session guard (never a
// client-supplied user id), only the caller's own leagues ever run, the Re-run's forced leagues, the catch-up's
// due check (never run, run before the mark, traded in since its run, or the account's Consensus | Model pick
// changed since), and the account's pick handed to the engine.

import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";

const h = vi.hoisted(() => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true as const, remaining: 29 })),
  getUser: vi.fn(async (): Promise<{ data: { user: { id: string } | null } }> => ({ data: { user: { id: "u1" } } })),
  link: { sleeper_user_id: "s1" } as { sleeper_user_id: string } | null,
  runLeagueSims: vi.fn(),
  savedRunTimes: vi.fn(),
  liveTradeTimes: vi.fn(),
  leagues: [] as unknown[],
  nflState: { season_type: "regular", week: 13, season: "2026", leg: 13 } as unknown,
  /** The account's Consensus | Model pick (user_settings), as the route's reader hands it over. */
  picks: new Map<string, { source: "model" | "consensus"; at: number | null }>(),
  readProjectionPicks: vi.fn(),
}));

vi.mock("../../../lib/rateLimit", () => ({ checkRateLimit: h.checkRateLimit }));
vi.mock("../../../lib/supabaseAdmin", () => ({ getSupabaseAdmin: () => null }));
vi.mock("../../../lib/server/simRun", () => ({
  makePacedFetch: () => ({
    paced: async (url: string) => (url.includes("/state/nfl") ? h.nflState : url.includes("/leagues/nfl/") ? h.leagues : null),
    calls: () => 0,
  }),
  runLeagueSims: h.runLeagueSims,
  savedRunTimes: h.savedRunTimes,
  liveTradeTimes: h.liveTradeTimes,
}));
vi.mock("../../../lib/server/projectionPicks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/server/projectionPicks")>()),
  readProjectionPicks: h.readProjectionPicks,
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: { getUser: h.getUser },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: h.link, error: null }) }) }) }),
  }),
}));

const ORIG = { url: process.env.NEXT_PUBLIC_SUPABASE_URL, anon: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY };
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://x.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
afterAll(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = ORIG.url;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = ORIG.anon;
});

const { POST } = await import("../../../app/api/sims/run/route");

const dyn = (id: string) => ({ league_id: id, name: id, settings: { taxi_slots: 2, best_ball: 0 }, roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "SUPER_FLEX", "BN"] });
const req = (body: unknown, token: string | null = "tok") => {
  const headers = new Headers({ "content-type": "application/json" });
  if (token) headers.set("authorization", `Bearer ${token}`);
  return { headers, json: async () => body } as unknown as import("next/server").NextRequest;
};
const ranLeagues = () => (h.runLeagueSims.mock.calls.at(-1)?.[0] as { targets: { league: { league_id: string }; userIds: string[] }[] } | undefined)
  ?.targets.map((t) => t.league.league_id) ?? null;

beforeEach(() => {
  h.getUser.mockResolvedValue({ data: { user: { id: "u1" } } });
  h.link = { sleeper_user_id: "s1" };
  h.leagues = [dyn("L1"), dyn("L2"), dyn("L3")];
  h.runLeagueSims.mockReset();
  h.runLeagueSims.mockImplementation(async ({ targets }: { targets: { league: { league_id: string } }[] }) => ({
    simulated: targets.map((t) => t.league.league_id), skippedNoValues: [], failed: [], notStarted: [], projectionSource: "model",
  }));
  h.savedRunTimes.mockReset();
  h.liveTradeTimes.mockReset();
  h.liveTradeTimes.mockResolvedValue(new Map());
  h.nflState = { season_type: "regular", week: 13, season: "2026", leg: 13 };
  h.picks = new Map();
  h.readProjectionPicks.mockReset();
  h.readProjectionPicks.mockImplementation(async () => h.picks);
});

describe("POST /api/sims/run", () => {
  it("401 without a token, and with a token that isn't a session", async () => {
    expect((await POST(req({}, null))).status).toBe(401);
    h.getUser.mockResolvedValue({ data: { user: null } });
    expect((await POST(req({}))).status).toBe(401);
    expect(h.runLeagueSims).not.toHaveBeenCalled();
  });

  it("403 when the account has no linked Sleeper account", async () => {
    h.link = null;
    expect((await POST(req({}))).status).toBe(403);
  });

  it("Re-run: runs the asked leagues the account is in, and only those, saved to the caller", async () => {
    // Sleeper league ids are digits; the route drops anything else.
    h.leagues = [dyn("111"), dyn("222"), dyn("333")];
    const res = await POST(req({ leagueIds: ["222", "999", "not-an-id"], force: true }));
    expect(res.status).toBe(200);
    expect(ranLeagues()).toEqual(["222"]);
    expect(h.runLeagueSims.mock.calls[0][0].targets[0].userIds).toEqual(["u1"]);
    expect(h.savedRunTimes).not.toHaveBeenCalled();
    expect(await res.json()).toMatchObject({ simulated: ["222"], due: 1, checked: 1 });
  });

  const catchUpAt = async (iso: string) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(iso));
    const now = Date.now();
    h.leagues = [dyn("L-fresh"), dyn("L-old"), dyn("L-never"), dyn("L-traded")];
    h.savedRunTimes.mockResolvedValue(new Map([["L-fresh", now], ["L-old", now - 3 * 86_400_000], ["L-traded", now - 60_000]]));
    h.liveTradeTimes.mockResolvedValue(new Map([["L-traded", now - 1_000], ["L-fresh", now - 86_400_000]]));
    try {
      return await (await POST(req({}))).json();
    } finally {
      vi.useRealTimers();
    }
  };

  it("catch-up: runs only what is due (never run, before the mark, traded in since)", async () => {
    const body = await catchUpAt("2026-12-02T15:00:00Z");
    expect(ranLeagues()).toEqual(["L-old", "L-never", "L-traded"]);
    expect(body).toMatchObject({ due: 3, checked: 4 });
  });

  it("catch-up: in the hour after the morning mark, leagues due only by the schedule are left to the cron", async () => {
    const body = await catchUpAt("2026-12-02T09:20:00Z");
    expect(ranLeagues()).toEqual(["L-never", "L-traded"]);
    expect(body).toMatchObject({ due: 2 });
  });

  it("catch-up with nothing due runs nothing", async () => {
    h.savedRunTimes.mockResolvedValue(new Map([["L1", Date.now()], ["L2", Date.now()], ["L3", Date.now()]]));
    const body = await (await POST(req({}))).json();
    expect(h.runLeagueSims).not.toHaveBeenCalled();
    expect(body).toEqual({ simulated: [], failed: [], notStarted: [], due: 0, checked: 3 });
  });

  // 2026-12-09: the Consensus | Model pick is the account's, and its saved odds are run on it.
  it("hands the account's pick to the engine and answers with the lines its leagues were run on", async () => {
    h.picks = new Map([["u1", { source: "consensus" as const, at: 1_000 }]]);
    h.leagues = [dyn("111")];
    const body = await (await POST(req({ leagueIds: ["111"], force: true }))).json();
    expect(h.readProjectionPicks.mock.calls[0][1]).toEqual(["u1"]);
    expect(h.runLeagueSims.mock.calls[0][0].picks).toBe(h.picks);
    // The engine's own answer is the switch rule's lines ("model" in this file); the account picked the consensus.
    expect(body.projectionSource).toBe("consensus");
  });

  it("catch-up: a league is due once the account changed its pick after the league's last run", async () => {
    // Mid-afternoon UTC: both leagues were run after the day's mark, so only the pick can make one due.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T15:00:00Z"));
    try {
      const now = Date.now();
      h.leagues = [dyn("L-before"), dyn("L-after")];
      h.picks = new Map([["u1", { source: "model" as const, at: now - 60_000 }]]);
      h.savedRunTimes.mockResolvedValue(new Map([["L-before", now - 120_000], ["L-after", now - 1_000]]));
      const body = await (await POST(req({}))).json();
      expect(ranLeagues()).toEqual(["L-before"]);
      expect(body).toMatchObject({ due: 1, checked: 2 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("outside the season the pick is not read (every run is the model's next-season save)", async () => {
    h.nflState = { season_type: "off", week: 0, season: "2026", leg: 0 };
    h.leagues = [dyn("111")];
    await POST(req({ leagueIds: ["111"], force: true }));
    expect(h.readProjectionPicks).not.toHaveBeenCalled();
    expect(h.runLeagueSims.mock.calls[0][0].picks.size).toBe(0);
  });

  it("400 for more leagues than one call runs", async () => {
    const ids = Array.from({ length: 41 }, (_, i) => `${1000 + i}`);
    expect((await POST(req({ leagueIds: ids, force: true }))).status).toBe(400);
  });
});
