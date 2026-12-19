// Tests for the simulation-history odds-snapshot cron GET handler.
//
// Full end-to-end coverage of the simulation pipeline (players, FC value
// caches, projections, matchups, rookie board, simulateLeague) would need
// to mock a very large surface — this file focuses on the same
// high-value, cheap-to-verify boundary the league-transactions cron test
// covers: the timing-safe auth guard, env-misconfiguration guards, the
// user_sleeper_links DB-error guard, and the zero-work early return
// (which happens before any FC-cache/simulation work runs), plus how the run
// behaves when FantasyCalc values are (un)available. getFcValues is mocked —
// its own behavior is covered in __tests__/lib/server/fcValues.test.ts.
//
// The route reads process.env at request time and imports CURRENT_YEAR /
// SLEEPER_BASE_URL at module scope, so we set env BEFORE importing and use
// vi.resetModules() per test (mirrors league-transactions.test.ts).

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const SECRET = "super-secret-cron-token";

interface FakeState {
  links: { rows: unknown[] | null; error: { message: string } | null };
  createClientCalls: number;
  historyUpserts: number;
  historyUpsertBatchSizes: number[];
  /** Registered users' boards (prospects) and pick values (pick_value_overrides), offseason only. */
  prospects: { rows: unknown[]; error: { message: string } | null };
  overrides: unknown;
  /** Each filtered read: table plus its .eq / .in filters. */
  reads: { table: string; filters: unknown[][] }[];
  /** The accounts' saved odds (league_simulations: user_id, league_id, computed_at) the due check reads. */
  savedSims: unknown[];
  /** Cached transactions (league_transactions_cache: league_id, payload) the trade check reads. */
  cachedTrades: unknown[];
  /** league_simulations upserts: the rows of each. */
  accountUpserts: { user_id: string; league_id: string }[][];
  /** The projection model's next-season save (projection_outlook_runs + _rows): every run prices its leagues from it,
   *  and the offseason sims read the players' strengths from it; null = none. */
  nextSave: { run: unknown; rows: unknown[] } | null;
  /** Set: the read of the save's runs fails with this message. */
  nextSaveError?: string;
  /** The accounts' settings rows (user_settings: user_id, settings): each account's Consensus | Model pick. */
  userSettings: unknown[];
}

let fake: FakeState;

/** A filtered read (.eq / .in, then awaited or .maybeSingle()), recorded in fake.reads. */
function filteredRead(table: string, result: () => { data: unknown; error: unknown }) {
  const read = { table, filters: [] as unknown[][] };
  fake.reads.push(read);
  const q = {
    eq: (...args: unknown[]) => { read.filters.push(["eq", ...args]); return q; },
    in: (...args: unknown[]) => { read.filters.push(["in", ...args]); return q; },
    gte: (...args: unknown[]) => { read.filters.push(["gte", ...args]); return q; },
    limit: (...args: unknown[]) => { read.filters.push(["limit", ...args]); return q; },
    order: (...args: unknown[]) => { read.filters.push(["order", ...args]); return q; },
    range: (...args: unknown[]) => { read.filters.push(["range", ...args]); return q; },
    maybeSingle: () => Promise.resolve(result()),
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(result()).then(ok, bad),
  };
  return q;
}

function makeQueryBuilder(table: string) {
  return {
    select: (_cols: string) => {
      if (table === "user_sleeper_links") {
        // Real rows always carry the app account; a fixture that leaves it out gets one per Sleeper account.
        const rows = fake.links.rows?.map((r) => {
          const row = r as { user_id?: string; sleeper_user_id?: string };
          return row.user_id ? row : { ...row, user_id: `u-${row.sleeper_user_id}` };
        }) ?? null;
        return Promise.resolve({ data: rows, error: fake.links.error });
      }
      if (table === "league_simulations") return filteredRead(table, () => ({ data: fake.savedSims, error: null }));
      if (table === "user_settings") return filteredRead(table, () => ({ data: fake.userSettings, error: null }));
      if (table === "league_transactions_cache") return filteredRead(table, () => ({ data: fake.cachedTrades, error: null }));
      if (table === "projection_outlook_runs") return filteredRead(table, () => (fake.nextSaveError
        ? { data: null, error: { message: fake.nextSaveError } }
        : { data: fake.nextSave ? [fake.nextSave.run] : [], error: null }));
      if (table === "projection_outlook_rows") return filteredRead(table, () => ({ data: fake.nextSave?.rows ?? [], error: null }));
      if (table === "prospects") return filteredRead(table, () => ({ data: fake.prospects.rows, error: fake.prospects.error }));
      if (table === "pick_value_overrides") return filteredRead(table, () => ({ data: fake.overrides, error: null }));
      // Only user_sleeper_links is read with this client — FantasyCalc values come from the mocked loader.
      return Promise.resolve({ data: [], error: null });
    },
    upsert: (batch: unknown[], _opts: unknown) => {
      if (table === "league_simulations") {
        fake.accountUpserts.push(batch as { user_id: string; league_id: string }[]);
        return Promise.resolve({ error: null });
      }
      fake.historyUpserts++;
      fake.historyUpsertBatchSizes.push(batch.length);
      return { select: (_cols: string) => Promise.resolve({ data: batch.map(() => ({ id: 1 })), error: null }) };
    },
  };
}

const h = vi.hoisted(() => ({ getFcValues: vi.fn(), simulateLeague: vi.fn(), getSeasonLines: vi.fn(), pickSimModel: vi.fn() }));
vi.mock("@/lib/server/fcValues", () => ({ getFcValues: h.getFcValues }));
// Stage 13: the run's projection model (lib/projections/simModelData.ts), read once; the consensus unless a test says.
vi.mock("@/lib/projections/simModelData", () => ({ pickSimModel: h.pickSimModel }));
vi.mock("@/lib/server/nflSeasonLines", () => ({ getSeasonLines: h.getSeasonLines }));
vi.mock("@/lib/helpers/simulation", () => ({ simulateLeague: h.simulateLeague }));
const fcOk = { data: [], source: "cache", fetchedAt: "2026-09-21T09:00:00.000Z" };

// A real SIM_HISTORY_CRON_RPM pacer would add ~120ms per Sleeper call to every
// test (and the time-budget test freezes Date.now, which the real pacer reads).
// The stub counts calls so a test can assert every Sleeper request is paced.
const pacer = vi.hoisted(() => ({ rpm: [] as number[], calls: 0 }));
vi.mock("../../../../lib/sleeperServer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../lib/sleeperServer")>();
  return {
    ...actual,
    createPacer: (rpm: number) => {
      pacer.rpm.push(rpm);
      return async () => { pacer.calls++; };
    },
  };
});

// The global Sleeper budget (call-budget Stage 4) lives in Supabase. The stub records each call's
// priority and deadline; `failWhen` makes a wait give up as one would past its deadline.
// SleeperBudgetTimeoutError stays the real class.
const budget = vi.hoisted(() => ({
  waits: [] as { priority: string; deadlineAt?: number }[],
  failWhen: null as null | (() => boolean),
}));
vi.mock("@/lib/server/sleeperBudget", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/sleeperBudget")>();
  return {
    ...actual,
    waitForSleeperSlot: async (priority: string, opts: { deadlineAt?: number } = {}) => {
      budget.waits.push({ priority, deadlineAt: opts.deadlineAt });
      if (budget.failWhen?.()) throw new actual.SleeperBudgetTimeoutError();
    },
  };
});

vi.mock("@supabase/supabase-js", () => ({
  createClient: (_url: string, _key: string, _opts: unknown) => {
    fake.createClientCalls++;
    return {
      from: (table: string) => makeQueryBuilder(table),
    };
  },
}));

let fetchRoutes: Array<{ match: (u: string) => boolean; body: unknown }>;

function jsonResponse(body: unknown) {
  return { status: 200, ok: true, json: async () => body };
}

function installFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL) => {
      const u = String(url);
      const r = fetchRoutes.find((route) => route.match(u));
      // Sleeper's player list: a run with none stops (lib/server/simRun.ts), so every test gets one unless it routes its own.
      if (!r && u.endsWith("/players/nfl")) return jsonResponse({ p0: { player_id: "p0", full_name: "Someone", position: "WR" } });
      return jsonResponse(r ? r.body : []);
    })
  );
}

function route(match: (u: string) => boolean, body: unknown) {
  fetchRoutes.push({ match, body });
}

function makeReq(authHeader?: string) {
  const headers = new Headers();
  if (authHeader !== undefined) headers.set("authorization", authHeader);
  return { headers } as unknown as import("next/server").NextRequest;
}

async function loadGET() {
  vi.resetModules();
  const mod = await import("../../../../app/api/cron/simulation-history/route");
  return mod.GET;
}

const ORIG_ENV = {
  CRON_SECRET: process.env.CRON_SECRET,
  URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
};

beforeEach(() => {
  fake = {
    links: { rows: [], error: null }, createClientCalls: 0, historyUpserts: 0, historyUpsertBatchSizes: [],
    prospects: { rows: [], error: null }, overrides: null, reads: [], savedSims: [], cachedTrades: [], accountUpserts: [],
    userSettings: [],
    // One veteran's next-season line, so offseason runs have a save to read.
    nextSave: {
      run: { season: 2026, week: 18, taken_at: "2026-12-02T12:00:00.000Z" },
      rows: [{ gsis_id: "00-1", sleeper_id: "p0", name: "Someone", position: "WR", team: "KC", data: { games: 17, st: { rec: 5, rec_yd: 60 }, base: {}, baseGames: 0, why: [] } }],
    },
  };
  h.getFcValues.mockReset();
  h.getFcValues.mockResolvedValue(fcOk);
  h.simulateLeague.mockReset();
  h.getSeasonLines.mockReset();
  h.getSeasonLines.mockRejectedValue(new Error("nflverse not mocked"));
  h.pickSimModel.mockReset();
  h.pickSimModel.mockResolvedValue({ model: null, source: "consensus", reason: "switch rule: consensus" });
  fetchRoutes = [];
  installFetch();
  pacer.rpm = [];
  pacer.calls = 0;
  budget.waits = [];
  budget.failWhen = null;
  process.env.CRON_SECRET = SECRET;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://x.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service.role.key";
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  for (const [k, v] of [
    ["CRON_SECRET", ORIG_ENV.CRON_SECRET],
    ["NEXT_PUBLIC_SUPABASE_URL", ORIG_ENV.URL],
    ["SUPABASE_SERVICE_ROLE_KEY", ORIG_ENV.KEY],
  ] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe("GET auth + env guards", () => {
  it("returns 500 when CRON_SECRET is not configured", async () => {
    delete process.env.CRON_SECRET;
    const GET = await loadGET();
    const res = await GET(makeReq(`Bearer ${SECRET}`));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toMatch(/CRON_SECRET/);
  });

  it("returns 401 when the Authorization header is missing", async () => {
    const GET = await loadGET();
    const res = await GET(makeReq(undefined));
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("Unauthorized");
  });

  it("returns 401 for a wrong token of the SAME length (timing-safe compare)", async () => {
    const GET = await loadGET();
    const right = `Bearer ${SECRET}`;
    const wrong = "X".repeat(right.length);
    expect(wrong.length).toBe(right.length);
    const res = await GET(makeReq(wrong));
    expect(res.status).toBe(401);
  });

  it("returns 401 for a token of the WRONG length (length-guarded, no throw)", async () => {
    const GET = await loadGET();
    const res = await GET(makeReq("Bearer short"));
    expect(res.status).toBe(401);
  });

  it("returns 500 when Supabase env vars are absent (after auth passes)", async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const GET = await loadGET();
    const res = await GET(makeReq(`Bearer ${SECRET}`));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toMatch(/misconfiguration/i);
  });
});

describe("GET league discovery", () => {
  it("returns 500 when the user_sleeper_links read errors", async () => {
    fake.links = { rows: null, error: { message: "boom" } };
    const GET = await loadGET();
    const res = await GET(makeReq(`Bearer ${SECRET}`));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toMatch(/DB read failed/);
  });

  it("returns ok:true with zero work when there are no links", async () => {
    fake.links = { rows: [], error: null };
    const GET = await loadGET();
    const res = await GET(makeReq(`Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ ok: true, leaguesFound: 0, due: 0 });
  });

  it("returns ok:true with zero work when linked users have no dynasty leagues", async () => {
    fake.links = { rows: [{ sleeper_user_id: "sleeper-1" }], error: null };
    route(
      (u) => u.includes("/user/sleeper-1/leagues/"),
      [
        {
          league_id: "L-redraft",
          name: "Redraft",
          settings: { taxi_slots: 0, best_ball: 0 },
          roster_positions: ["QB", "RB", "WR", "TE", "FLEX"],
        },
      ]
    );
    const GET = await loadGET();
    const res = await GET(makeReq(`Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ ok: true, leaguesFound: 0, due: 0 });
  });

  it("dedupes a league shared by two registered users before simulating", async () => {
    // Both users belong to the same dynasty league. We don't chase the full
    // simulation pipeline here (rosters route returns [] → fetchLeagueCore
    // bails with null, so leaguesSimulated stays 0) — this only asserts the
    // dedup happened by checking the leagues/rosters endpoint was hit once
    // per unique league, not once per user.
    fake.links = {
      rows: [
        { sleeper_user_id: "sleeper-1" },
        { sleeper_user_id: "sleeper-2" },
      ],
      error: null,
    };
    const sharedLeague = {
      league_id: "L-shared",
      name: "Shared Dynasty",
      settings: { taxi_slots: 2, best_ball: 0 },
      roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "BN"],
    };
    route((u) => u.includes("/user/sleeper-1/leagues/"), [sharedLeague]);
    route((u) => u.includes("/user/sleeper-2/leagues/"), [sharedLeague]);
    route((u) => u.includes("/state/nfl"), { season_type: "regular", week: 5, season: "2026" });
    let rosterFetchCount = 0;
    route((u) => {
      if (u.includes("/league/L-shared/rosters")) {
        rosterFetchCount++;
        return true;
      }
      return false;
    }, []);

    const GET = await loadGET();
    const res = await GET(makeReq(`Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.leaguesFound).toBe(1);
    expect(rosterFetchCount).toBe(1);
  });
});

describe("GET Sleeper call budget", () => {
  // Sleeper call-budget Stage 2 (2026-10-10): concurrency caps alone bounded calls in flight, not
  // calls per minute. Every Sleeper request now waits on one pacer at SIM_HISTORY_CRON_RPM.
  it("paces every Sleeper request through one pacer at SIM_HISTORY_CRON_RPM", async () => {
    const { SIM_HISTORY_CRON_RPM } = await import("@/lib/constants");
    fake.links = { rows: [{ sleeper_user_id: "s1" }], error: null };
    route((u) => u.includes("/user/s1/leagues/"), [{
      league_id: "L1", name: "Dynasty", settings: { taxi_slots: 2, best_ball: 0 },
      roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "BN"],
    }]);
    route((u) => u.includes("/state/nfl"), { season_type: "regular", week: 5, season: "2026" });

    const GET = await loadGET();
    const body = await (await GET(makeReq(`Bearer ${SECRET}`))).json();

    const sleeperFetches = (globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls
      .map((c) => String(c[0]))
      .filter((u) => u.includes("sleeper"));
    // league list, players, state, projections, 4 stat weeks, the league's 4 core calls.
    expect(sleeperFetches.length).toBeGreaterThanOrEqual(11);
    expect(pacer.rpm).toEqual([SIM_HISTORY_CRON_RPM]);
    expect(pacer.calls).toBe(sleeperFetches.length);
    expect(body.sleeperCalls).toBe(sleeperFetches.length);
  });

  // Stage 4: each call also waits for a background slot in the global budget, and gives up at the
  // time budget plus the grace, before maxDuration.
  it("takes a background budget slot for every Sleeper request, with a deadline after the time budget", async () => {
    const { SIM_HISTORY_CRON_TIME_BUDGET_MS, SLEEPER_BUDGET_JOB_GRACE_MS } = await import("@/lib/constants");
    fake.links = { rows: [{ sleeper_user_id: "s1" }], error: null };
    route((u) => u.includes("/user/s1/leagues/"), [{
      league_id: "L1", name: "Dynasty", settings: { taxi_slots: 2, best_ball: 0 },
      roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "BN"],
    }]);
    route((u) => u.includes("/state/nfl"), { season_type: "regular", week: 5, season: "2026" });
    const now = 1_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      const GET = await loadGET();
      await GET(makeReq(`Bearer ${SECRET}`));
      const sleeperFetches = (globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls
        .map((c) => String(c[0]))
        .filter((u) => u.includes("sleeper"));
      const deadlineAt = now + SIM_HISTORY_CRON_TIME_BUDGET_MS + SLEEPER_BUDGET_JOB_GRACE_MS;
      expect(budget.waits).toEqual(Array(sleeperFetches.length).fill({ priority: "background", deadlineAt }));
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("writes no odds for a league whose calls give up on the budget, rather than simulating on missing weeks", async () => {
    fake.links = { rows: [{ sleeper_user_id: "s1" }], error: null };
    route((u) => u.includes("/user/s1/leagues/"), [{
      league_id: "L1", name: "Dynasty", settings: { taxi_slots: 2, best_ball: 0 },
      roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "BN"],
    }]);
    route((u) => u.includes("/state/nfl"), { season_type: "regular", week: 5, season: "2026" });
    // The league's core calls get slots; once its rosters are in, the weekly matchups give up.
    let rostersFetched = false;
    route((u) => (u.includes("/rosters") ? (rostersFetched = true) : false), [{ roster_id: 1, owner_id: "o1", settings: {} }]);
    budget.failWhen = () => rostersFetched;
    h.simulateLeague.mockReturnValue({
      rows: [{ rosterId: 1, playoffOdds: 0.5, titleOdds: 0.1, expectedWins: 5, avgFinish: 4, finishRange: "3-5" }],
    });

    const GET = await loadGET();
    const res = await GET(makeReq(`Bearer ${SECRET}`));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(rostersFetched).toBe(true);
    expect(h.simulateLeague).not.toHaveBeenCalled();
    expect(fake.historyUpserts).toBe(0);
    expect(body.leaguesSimulated).toBe(0);
  });
});

describe("GET NFL state availability", () => {
  // Sept 22 code-review Tier 2 #8: a failed /state/nfl fetch used to fall through to
  // currentWeek=0/isOffseason=true even during the regular season, silently mis-simulating
  // every league. It must now abort the whole run instead of guessing.
  it("aborts with 502 (nothing fetched, nothing written) when Sleeper's /state/nfl is unavailable", async () => {
    fake.links = { rows: [{ sleeper_user_id: "s1" }], error: null };
    route((u) => u.includes("/user/s1/leagues/"), [
      {
        league_id: "L-1",
        name: "Dynasty",
        settings: { taxi_slots: 2, best_ball: 0 },
        roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "BN"],
      },
    ]);
    route((u) => u.includes("/state/nfl"), null); // safeFetch returns null on a JSON body of null too
    let rosterFetchCount = 0;
    route((u) => {
      if (u.includes("/rosters")) { rosterFetchCount++; return true; }
      return false;
    }, []);

    const GET = await loadGET();
    const res = await GET(makeReq(`Bearer ${SECRET}`));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ ok: false, error: "NFL state unavailable" });
    expect(rosterFetchCount).toBe(0);
    expect(h.getFcValues).not.toHaveBeenCalled();
    expect(fake.historyUpserts).toBe(0);
  });
});

describe("GET FantasyCalc availability", () => {
  const league2qb = {
    league_id: "L-sf", name: "Superflex", settings: { taxi_slots: 2, best_ball: 0 },
    roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "SUPER_FLEX", "BN"],
  };
  const league1qb = {
    league_id: "L-1qb", name: "One QB", settings: { taxi_slots: 2, best_ball: 0 },
    roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "BN"],
  };
  let rosterFetches: string[];

  beforeEach(() => {
    rosterFetches = [];
  });

  function setup(leagues: unknown[], { inSeason }: { inSeason: boolean }) {
    fake.links = { rows: [{ sleeper_user_id: "s1" }], error: null };
    route((u) => u.includes("/user/s1/leagues/"), leagues);
    // A real /state/nfl response either way — isValidNflState rejects the fallback `[]` an
    // unmocked route would otherwise resolve to (code-review catch: these offseason cases used
    // to rely on that fallback's malformed shape as their route into isOffseason=true, which
    // is the exact "truthy but malformed" gap isValidNflState was added to close).
    route((u) => u.includes("/state/nfl"), inSeason
      ? { season_type: "regular", week: 5, season: "2026" }
      : { season_type: "off", week: 0, season: "2026" });
    route((u) => {
      if (u.includes("/rosters")) { rosterFetches.push(u); return true; }
      return false;
    }, []);
  }
  const asked = () =>
    h.getFcValues.mock.calls.map(([n, dynasty]) => `${n}:${dynasty ? "dynasty" : "redraft"}`).sort();
  const run = async () => (await loadGET())(makeReq(`Bearer ${SECRET}`));

  it("loads only the formats its leagues use — a superflex-only run never asks for 1QB", async () => {
    setup([league2qb], { inSeason: true });
    await run();
    expect(asked()).toEqual(["2:dynasty", "2:redraft"]);
  });

  it("a single-QB league asks for the 1QB formats", async () => {
    setup([league1qb], { inSeason: true });
    await run();
    expect(asked()).toEqual(["1:dynasty", "1:redraft"]);
  });

  it("in the offseason it also loads the superflex dynasty map the rookie board is ranked by", async () => {
    setup([league1qb], { inSeason: false });
    await run();
    expect(asked()).toEqual(["1:dynasty", "1:redraft", "2:dynasty"]);
  });

  it("aborts with 502 (nothing fetched, nothing written) when the offseason superflex values are unavailable", async () => {
    setup([league2qb], { inSeason: false });
    h.getFcValues.mockImplementation(async (n: number, dynasty: boolean) => (n === 2 && dynasty ? null : fcOk));
    const res = await run();
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ ok: false, error: "FantasyCalc values unavailable" });
    expect(rosterFetches).toEqual([]);
    expect(fake.historyUpserts).toBe(0);
  });

  it("skips every league — without spending Sleeper requests — and answers 502 when FantasyCalc is down in-season", async () => {
    setup([league2qb], { inSeason: true });
    h.getFcValues.mockResolvedValue(null);
    const res = await run();
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body).toMatchObject({ ok: false, leaguesFound: 1, leaguesSimulated: 0, leaguesSkipped: 1, rowsWritten: 0 });
    expect(rosterFetches).toEqual([]);
    expect(fake.historyUpserts).toBe(0);
  });

  it("skips a league whose REDRAFT map is missing even though the dynasty map loaded (the sim needs both)", async () => {
    setup([league2qb], { inSeason: true });
    h.getFcValues.mockImplementation(async (_n: number, dynasty: boolean) => (dynasty ? fcOk : null));
    const res = await run();
    expect(res.status).toBe(502);
    expect((await res.json()).leaguesSkipped).toBe(1);
    expect(rosterFetches).toEqual([]);
  });

  it("a partial outage skips only the affected league and does not fail the run", async () => {
    setup([league2qb, league1qb], { inSeason: true });
    h.getFcValues.mockImplementation(async (n: number) => (n === 2 ? fcOk : null));
    const res = await run();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, leaguesFound: 2, leaguesSkipped: 1 });
    // The 2QB league still ran (its rosters were requested); the 1QB league was skipped up front.
    expect(rosterFetches.filter((u) => u.includes("L-sf"))).toHaveLength(1);
    expect(rosterFetches.filter((u) => u.includes("L-1qb"))).toHaveLength(0);
  });
});

describe("GET incremental writes", () => {
  // Sept 22 code-review Tier 1 #6: allRows used to be accumulated across the WHOLE per-league
  // loop and upserted once at the very end. If Vercel hard-kills the function past maxDuration
  // mid-run, every already-simulated league's rows were lost, not just the unreached ones.
  //
  // That fix originally upserted once per CONCURRENCY-sized batch, because the hand-rolled
  // chunk loop's batch boundary was the only checkpoint available. The loop now runs on
  // withConcurrency's rolling pool, which has no batches, so each league's rows are written as
  // soon as THAT league finishes — the same intent, held strictly tighter: a hard-kill now
  // loses only the leagues actually in flight rather than up to a whole batch of five.
  it("upserts each league's rows as soon as that league finishes, not once at the end", async () => {
    // 6 leagues, one row each, so one upsert per league rather than one per batch of 5.
    const leagues = Array.from({ length: 6 }, (_, i) => ({
      league_id: `L${i + 1}`,
      name: `League ${i + 1}`,
      settings: { taxi_slots: 2, best_ball: 0 },
      roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "SUPER_FLEX", "BN"],
    }));
    fake.links = { rows: [{ sleeper_user_id: "s1" }], error: null };
    route((u) => u.includes("/user/s1/leagues/"), leagues);
    route((u) => u.includes("/state/nfl"), { season_type: "regular", week: 5, season: "2026" });
    route((u) => u.includes("/rosters"), [{ roster_id: 1, owner_id: "owner1", settings: {} }]);
    h.simulateLeague.mockReturnValue({
      rows: [{ rosterId: 1, playoffOdds: 0.5, titleOdds: 0.1, expectedWins: 5, avgFinish: 4, finishRange: "3-5" }],
    });

    const GET = await loadGET();
    const res = await GET(makeReq(`Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.leaguesSimulated).toBe(6);
    expect(fake.historyUpsertBatchSizes).toEqual([1, 1, 1, 1, 1, 1]);
    expect(body.rowsWritten).toBe(6);
  });
});

describe("GET weekly-matchup fetch concurrency", () => {
  // Code-review catch: simulateOneLeague's weekly-matchup fetch was an uncapped Promise.all
  // over every elapsed week of the season, nested inside the outer per-league CONCURRENCY=5
  // fan-out — late-season that's up to 5*16=80 concurrent Sleeper calls just for matchups. Now
  // capped per league by WEEKLY_MATCHUP_CONCURRENCY (route-internal, not exported) = 4.
  it("fetches at most 4 weekly-matchup requests at once for one league", async () => {
    const league = {
      league_id: "L-1", name: "Dynasty", settings: { taxi_slots: 2, best_ball: 0 },
      roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "SUPER_FLEX", "BN"],
    };
    fake.links = { rows: [{ sleeper_user_id: "s1" }], error: null };
    route((u) => u.includes("/user/s1/leagues/"), [league]);
    // week 6 -> every regular-season week (1..14, no playoff_week_start = Sleeper's default 15)
    // fetched for matchups since 10/30, played or not, so the weeks still to play use Sleeper's
    // real schedule instead of a generated round-robin.
    route((u) => u.includes("/state/nfl"), { season_type: "regular", week: 6, season: "2026" });
    route((u) => u.includes("/rosters"), [{ roster_id: 1, owner_id: "owner1", settings: {} }]);
    h.simulateLeague.mockReturnValue({
      rows: [{ rosterId: 1, playoffOdds: 0.5, titleOdds: 0.1, expectedWins: 5, avgFinish: 4, finishRange: "3-5" }],
    });

    let concurrentMatchupCalls = 0;
    let maxConcurrentMatchupCalls = 0;
    let totalMatchupCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        const u = String(url);
        if (u.includes("/matchups/")) {
          totalMatchupCalls++;
          concurrentMatchupCalls++;
          maxConcurrentMatchupCalls = Math.max(maxConcurrentMatchupCalls, concurrentMatchupCalls);
          // A small real delay keeps concurrent calls overlapping long enough for the peak
          // to be observable — without it each call could resolve before the next one is
          // dispatched, under-counting maxConcurrentMatchupCalls.
          await new Promise((resolve) => setTimeout(resolve, 5));
          concurrentMatchupCalls--;
          return jsonResponse([]);
        }
        const r = fetchRoutes.find((route) => route.match(u));
        if (!r && u.endsWith("/players/nfl")) return jsonResponse({ p0: { player_id: "p0", full_name: "Someone", position: "WR" } });
        return jsonResponse(r ? r.body : []);
      })
    );

    const GET = await loadGET();
    const res = await GET(makeReq(`Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    expect(totalMatchupCalls).toBe(14);
    expect(maxConcurrentMatchupCalls).toBe(4);
  });
});

describe("GET weekly availability projections", () => {
  // 10/30: simulateLeague reads Sleeper's projection for every regular-season week still to play
  // (byes, injury return dates). This week's reuses the projections already fetched for
  // projectionData; later weeks are fetched once per run and scored under each league's rules.
  it("passes the remaining weeks, scored for the league, to simulateLeague", async () => {
    const league = {
      league_id: "L-1", name: "Dynasty", settings: { taxi_slots: 2, best_ball: 0, playoff_week_start: 15 },
      roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "SUPER_FLEX", "BN"],
      scoring_settings: { rec: 1, rec_yd: 0.1, bonus_rec_te: 0.5 },
    };
    fake.links = { rows: [{ sleeper_user_id: "s1" }], error: null };
    route((u) => u.includes("/user/s1/leagues/"), [league]);
    route((u) => u.includes("/state/nfl"), { season_type: "regular", week: 13, season: "2026" });
    route((u) => u.includes("/rosters"), [{ roster_id: 1, owner_id: "owner1", settings: {} }]);
    route((u) => u.includes("/projections/nfl/2026/13"), [
      { player_id: "te1", player: { position: "TE" }, stats: { rec: 4, rec_yd: 50, pts_ppr: 9 } },
      { player_id: "wr1", player: { position: "WR" }, stats: { pts_ppr: 0 } }, // bye
    ]);
    route((u) => u.includes("/projections/nfl/2026/14"), [
      { player_id: "wr1", player: { position: "WR" }, stats: { rec: 6, rec_yd: 80, pts_ppr: 14 } },
    ]);
    h.simulateLeague.mockReturnValue({
      rows: [{ rosterId: 1, playoffOdds: 0.5, titleOdds: 0.1, expectedWins: 5, avgFinish: 4, finishRange: "3-5" }],
    });

    const GET = await loadGET();
    expect((await GET(makeReq(`Bearer ${SECRET}`))).status).toBe(200);
    const projectionCalls = (vi.mocked(fetch).mock.calls as unknown[][])
      .map(([u]) => String(u)).filter((u) => u.includes("/projections/nfl/2026/13"));
    expect(projectionCalls).toHaveLength(1); // fetched once, shared by projectionData and week 13
    expect(h.simulateLeague).toHaveBeenCalledWith(expect.objectContaining({
      weeklyProjections: { 13: { te1: 11 }, 14: { wr1: 14 } },
    }));
  });
});

describe("GET projection model (prediction model stage 13)", () => {
  const league = {
    league_id: "L-1", name: "Dynasty", settings: { taxi_slots: 2, best_ball: 0, playoff_week_start: 15 },
    roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "SUPER_FLEX", "BN"],
    scoring_settings: { rec: 1, rec_yd: 0.1, bonus_rec_te: 0.5 },
  };
  const setup = () => {
    fake.links = { rows: [{ sleeper_user_id: "s1" }], error: null };
    route((u) => u.includes("/user/s1/leagues/"), [league]);
    route((u) => u.includes("/state/nfl"), { season_type: "regular", week: 13, season: "2026" });
    route((u) => u.includes("/rosters"), [{ roster_id: 1, owner_id: "owner1", settings: {} }]);
    h.simulateLeague.mockReturnValue({
      rows: [{ rosterId: 1, playoffOdds: 0.5, titleOdds: 0.1, expectedWins: 5, avgFinish: 4, finishRange: "3-5" }],
    });
  };

  it("uses the model, scored with each league's scoring, once the switch rule passes, and says so", async () => {
    setup();
    const view = { week: 13 };
    const forLeague = vi.fn(() => view);
    h.pickSimModel.mockResolvedValue({ model: { forLeague }, source: "model", reason: "switch rule: model (900 players with a line)" });
    const res = await (await loadGET())(makeReq(`Bearer ${SECRET}`));
    const body = await res.json();
    expect(h.pickSimModel).toHaveBeenCalledTimes(1);
    expect(h.pickSimModel.mock.calls[0].slice(1, 3)).toEqual([2026, 13]);
    expect(forLeague).toHaveBeenCalledWith(league.scoring_settings);
    expect(h.simulateLeague).toHaveBeenCalledWith(expect.objectContaining({ model: view }));
    expect(body.projectionSource).toBe("model");
    expect(body.projectionSourceReason).toMatch(/switch rule: model/);
  });

  it("keeps the consensus when the rule doesn't pass, and when the model can't be read", async () => {
    setup();
    h.pickSimModel.mockResolvedValue({ model: null, source: "consensus", reason: "switch rule: consensus (0 full live weeks)" });
    let body = await (await (await loadGET())(makeReq(`Bearer ${SECRET}`))).json();
    expect(h.simulateLeague).toHaveBeenCalledWith(expect.objectContaining({ model: null }));
    expect(body.projectionSource).toBe("consensus");
    h.pickSimModel.mockRejectedValue(new Error("db down"));
    body = await (await (await loadGET())(makeReq(`Bearer ${SECRET}`))).json();
    expect(body.ok).toBe(true);
    expect(body.projectionSource).toBe("consensus");
    expect(body.projectionSourceReason).toBe("model read failed");
  });
});

// 2026-12-09, the user: "If its set to Model in one location i want it to be model in all locations ... I dont want
// some to read consensus and some to read Model". The Consensus | Model pick is the account's (user_settings), and
// the saved odds for an account's leagues are run on it; an account that never picked follows the switch rule.
describe("GET the accounts' Consensus | Model pick", () => {
  const league = {
    league_id: "L-1", name: "Dynasty", settings: { taxi_slots: 2, best_ball: 0, playoff_week_start: 15 },
    roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "SUPER_FLEX", "BN"],
    scoring_settings: { rec: 1, rec_yd: 0.1, bonus_rec_te: 0.5 },
  };
  const row = (rosterId: number, title: number) => ({ rosterId, playoffOdds: 50, titleOdds: title, expectedWins: 5, avgFinish: 4, finishRange: "3-5" });
  const picked = (userId: string, source: string, at = "2026-12-01T00:00:00.000Z") => ({ user_id: userId, settings: { projectionSource: source, projectionSourceAt: at } });
  const setup = (links: { user_id: string; sleeper_user_id: string }[], nflState: unknown = { season_type: "regular", week: 13, season: "2026" }, listed: unknown = league) => {
    fake.links = { rows: links, error: null };
    for (const l of links) route((u) => u.includes(`/user/${l.sleeper_user_id}/leagues/`), [listed]);
    route((u) => u.includes("/state/nfl"), nflState);
    route((u) => u.includes("/rosters"), [{ roster_id: 1, owner_id: "owner1", settings: {} }]);
    // The model's run reads 30% for the title, the consensus's 10%.
    h.simulateLeague.mockImplementation((args: { model: unknown }) => ({ rows: [row(1, args.model ? 30 : 10)] }));
  };
  const view = { week: 13 };
  const ruleSaysConsensus = () => {
    const forLeague = vi.fn(() => view);
    h.pickSimModel.mockResolvedValue({ model: null, picked: { forLeague }, source: "consensus", reason: "switch rule: consensus (1 full live week, behind at RB, TE)" });
    return forLeague;
  };

  it("runs an account's leagues on the model when it picked Model, while the rule still says consensus", async () => {
    setup([{ user_id: "u1", sleeper_user_id: "s1" }]);
    fake.userSettings = [picked("u1", "model")];
    const forLeague = ruleSaysConsensus();
    const body = await (await (await loadGET())(makeReq(`Bearer ${SECRET}`))).json();
    // The model is asked for although the rule doesn't pass.
    expect(h.pickSimModel.mock.calls[0][4]).toBe(true);
    expect(forLeague).toHaveBeenCalledWith(league.scoring_settings);
    expect(h.simulateLeague).toHaveBeenCalledTimes(1);
    expect(h.simulateLeague).toHaveBeenCalledWith(expect.objectContaining({ model: view }));
    expect(fake.accountUpserts).toHaveLength(1);
    expect(fake.accountUpserts[0][0]).toMatchObject({ user_id: "u1", league_id: "L-1", title_odds: 30 });
    expect(body.runsBySource).toEqual({ consensus: 0, model: 1 });
    // What an account that never picked is run on is still the rule's.
    expect(body.projectionSource).toBe("consensus");
  });

  it("an account that never picked follows the rule, and one that picked Consensus keeps it once the rule says model", async () => {
    setup([{ user_id: "u1", sleeper_user_id: "s1" }]);
    ruleSaysConsensus();
    let body = await (await (await loadGET())(makeReq(`Bearer ${SECRET}`))).json();
    expect(h.pickSimModel.mock.calls[0][4]).toBe(false);
    expect(h.simulateLeague).toHaveBeenLastCalledWith(expect.objectContaining({ model: null }));
    expect(body.runsBySource).toEqual({ consensus: 1, model: 0 });

    fake.userSettings = [picked("u1", "consensus")];
    const forLeague = vi.fn(() => view);
    h.pickSimModel.mockResolvedValue({ model: { forLeague }, picked: { forLeague }, source: "model", reason: "switch rule: model" });
    body = await (await (await loadGET())(makeReq(`Bearer ${SECRET}`))).json();
    expect(h.simulateLeague).toHaveBeenLastCalledWith(expect.objectContaining({ model: null }));
    expect(body.runsBySource).toEqual({ consensus: 1, model: 0 });
    expect(body.projectionSource).toBe("model");
  });

  it("a league whose accounts read different lines is run on each, and each account is saved its own odds", async () => {
    setup([{ user_id: "u1", sleeper_user_id: "s1" }, { user_id: "u2", sleeper_user_id: "s2" }]);
    fake.userSettings = [picked("u2", "model")];
    ruleSaysConsensus();
    const body = await (await (await loadGET())(makeReq(`Bearer ${SECRET}`))).json();
    expect(h.simulateLeague).toHaveBeenCalledTimes(2);
    const savedTo = Object.fromEntries(fake.accountUpserts.map((b) => [b[0].user_id, (b[0] as unknown as { title_odds: number }).title_odds]));
    expect(savedTo).toEqual({ u1: 10, u2: 30 });
    expect(body.leaguesSimulated).toBe(1);
    expect(body.runsBySource).toEqual({ consensus: 1, model: 1 });
    // The shared week-by-week history keeps one run's odds: the rule's lines when an account reads them.
    expect(fake.historyUpserts).toBe(1);
    // The league's Sleeper data is read once for both runs.
    const urls = (globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => String(c[0]));
    expect(urls.filter((u) => u.endsWith("/league/L-1/rosters"))).toHaveLength(1);
  });

  it("a league is due again once an account changed its pick after the league's last run", async () => {
    setup([{ user_id: "u1", sleeper_user_id: "s1" }]);
    ruleSaysConsensus();
    const now = Date.now();
    fake.savedSims = [{ user_id: "u1", league_id: "L-1", computed_at: new Date(now - 60_000).toISOString() }];
    // Picked before the last run: up to date.
    fake.userSettings = [picked("u1", "model", new Date(now - 120_000).toISOString())];
    let body = await (await (await loadGET())(makeReq(`Bearer ${SECRET}`))).json();
    expect(body).toMatchObject({ ok: true, due: 0 });
    expect(h.simulateLeague).not.toHaveBeenCalled();
    // Picked since: run again, on the pick.
    fake.userSettings = [picked("u1", "model", new Date(now - 1_000).toISOString())];
    body = await (await (await loadGET())(makeReq(`Bearer ${SECRET}`))).json();
    expect(body.dueBecause).toEqual({ never: 0, trade: 0, source: 1, schedule: 0 });
    expect(h.simulateLeague).toHaveBeenCalledWith(expect.objectContaining({ model: view }));
  });

  // 12/19: a league an account archived in Sleeper is one it has left; another account still in it is still run.
  it("doesn't run a league for the account that archived it in Sleeper, and still runs it for the others", async () => {
    // A real Sleeper id: the saved list keeps nothing else.
    setup([{ user_id: "u1", sleeper_user_id: "s1" }, { user_id: "u2", sleeper_user_id: "s2" }], undefined, { ...league, league_id: "901" });
    fake.userSettings = [{ user_id: "u1", settings: { archivedLeagues: ["901"] } }];
    ruleSaysConsensus();
    let body = await (await (await loadGET())(makeReq(`Bearer ${SECRET}`))).json();
    expect(body.leaguesSimulated).toBe(1);
    expect(fake.accountUpserts.flat().map((r) => r.user_id)).toEqual(["u2"]);

    // Archived by every account that is in it: not a target at all.
    fake.accountUpserts = [];
    h.simulateLeague.mockClear();
    fake.userSettings = [{ user_id: "u1", settings: { archivedLeagues: ["901"] } }, { user_id: "u2", settings: { archivedLeagues: ["901"] } }];
    body = await (await (await loadGET())(makeReq(`Bearer ${SECRET}`))).json();
    expect(body).toMatchObject({ ok: true, leaguesFound: 0, due: 0 });
    expect(h.simulateLeague).not.toHaveBeenCalled();
  });

  it("outside the season the pick is not read: every run is the model's next-season save", async () => {
    setup([{ user_id: "u1", sleeper_user_id: "s1" }], { season_type: "off", week: 0, season: "2026" });
    fake.userSettings = [picked("u1", "consensus", new Date().toISOString())];
    const body = await (await (await loadGET())(makeReq(`Bearer ${SECRET}`))).json();
    // (The settings row is still read for the leagues archived in Sleeper; the pick in it is not used.)
    expect(h.pickSimModel).not.toHaveBeenCalled();
    expect(body.projectionSource).toBe("model");
    expect(body.runsBySource).toEqual({ consensus: 0, model: 0 });
  });
});

describe("GET time budget", () => {
  // Sept 22 code-review P1 finding #4: this cron had no TIME_BUDGET_MS guard (unlike
  // league-transactions, fixed in the Sept 21 audit's Batch 7), so a growing unique-league
  // count across registered users risked Vercel killing the function mid-run past
  // maxDuration=300s with none of the graceful early-stop accounting the other cron has.
  const run = async () => (await loadGET())(makeReq(`Bearer ${SECRET}`));

  it("runs up to 800s (Vercel Pro) since the global budget holds it to 360 calls/min", async () => {
    vi.resetModules();
    const { maxDuration } = await import("../../../../app/api/cron/simulation-history/route");
    const { SIM_HISTORY_CRON_TIME_BUDGET_MS } = await import("@/lib/constants");
    expect(maxDuration).toBe(800);
    // The budget leaves in-flight leagues time to finish and write before the hard kill.
    expect(SIM_HISTORY_CRON_TIME_BUDGET_MS).toBeLessThanOrEqual(maxDuration * 1000 - 60_000);
  });

  it("stops starting new per-league simulations once the time budget is exceeded", async () => {
    // The mocked clock below jumps past TIME_BUDGET_MS on the first roster fetch. Every Sleeper
    // request now waits its turn on the pacer first (Stage 2, 10/10), so the pool's first wave —
    // one league per CONCURRENCY slot (5) — is handed out at t=0, before any request has fired,
    // exactly as in production. What the guard owes is that nothing starts AFTER the budget is
    // blown: the rolling pool re-checks before handing out each item, so leagues 6-12 never start.
    const leagues = Array.from({ length: 12 }, (_, i) => ({
      league_id: `L${i + 1}`,
      name: `League ${i + 1}`,
      settings: { taxi_slots: 2, best_ball: 0 },
      roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "SUPER_FLEX", "BN"],
    }));
    fake.links = { rows: [{ sleeper_user_id: "s1" }], error: null };
    route((u) => u.includes("/user/s1/leagues/"), leagues);
    route((u) => u.includes("/state/nfl"), { season_type: "regular", week: 5, season: "2026" });

    const { SIM_HISTORY_CRON_TIME_BUDGET_MS } = await import("@/lib/constants");
    const rosterFetches: string[] = [];
    let now = 1_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => now);
    route((u) => {
      if (u.includes("/rosters")) {
        rosterFetches.push(u);
        // Just past the wall-clock budget the route enforces.
        now += SIM_HISTORY_CRON_TIME_BUDGET_MS + 1_000;
        return true;
      }
      return false;
    }, []);

    try {
      const res = await run();
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.leaguesFound).toBe(12);
      // Only the first wave (one per concurrency slot) ever started.
      expect(rosterFetches).toHaveLength(5);
      expect(body.leaguesSkippedTimeBudget).toBe(7);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("reports zero leagues skipped for time when the whole run finishes under budget", async () => {
    const leagues = [{
      league_id: "L1", name: "League 1", settings: { taxi_slots: 2, best_ball: 0 },
      roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "SUPER_FLEX", "BN"],
    }];
    fake.links = { rows: [{ sleeper_user_id: "s1" }], error: null };
    route((u) => u.includes("/user/s1/leagues/"), leagues);
    route((u) => u.includes("/state/nfl"), { season_type: "regular", week: 5, season: "2026" });
    route((u) => u.includes("/rosters"), []);

    const res = await run();
    const body = await res.json();
    expect(body.leaguesSkippedTimeBudget).toBe(0);
  });
});

describe("GET offseason mock rookie draft (positional value stage 8)", () => {
  // Read at test time like the route's own (both from the clock).
  const yearsP = import("@/lib/helpers/season");
  const offLeague = {
    league_id: "L-off", name: "Offseason SF", total_rosters: 2,
    settings: { taxi_slots: 2, best_ball: 0, type: 2 },
    roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "SUPER_FLEX", "BN"],
    scoring_settings: { rec: 1, pass_td: 4 },
  };
  const fcRookie = (name: string, position: string, value: number) =>
    ({ value, player: { name, position, maybeYoe: 0, maybeTeam: null, maybeDraftInfo: null } });
  const prospect = (id: string, name: string, position: string, rank: number, classYear: number, consensus: number | null = null) => ({
    id, name, position, school: "State", draft_class_year: classYear, overall_rank: rank,
    draft_round: null, draft_pick: null, draft_team: null, board_scores: null, sleeper_id: null,
    consensus_rank: consensus, consensus_class: consensus == null ? null : classYear,
  });

  async function setup({ draftStatus = "pre_draft" }: { draftStatus?: string } = {}) {
    const { BASE_YEAR, CURRENT_YEAR } = await yearsP;
    // s1 is a registered user (user-1); s2 isn't.
    fake.links = { rows: [{ user_id: "user-1", sleeper_user_id: "s1" }], error: null };
    // Their board: a back they like more than the market does, then the market's top rookie.
    fake.prospects = {
      rows: [prospect("p1", "Board Guy", "RB", 1, BASE_YEAR), prospect("p2", "Market Star", "WR", 2, BASE_YEAR)],
      error: null,
    };
    // FantasyCalc lists the class before Sleeper does; Sleeper's ADP list (unrouted, so []) has none of it yet.
    h.getFcValues.mockResolvedValue({ ...fcOk, data: [fcRookie("Market Star", "WR", 6000), fcRookie("Board Guy", "RB", 3000)] });
    route((u) => u.includes("/user/s1/leagues/"), [offLeague]);
    route((u) => u.includes("/state/nfl"), { season_type: "off", week: 0, season: "2026" });
    route((u) => u.includes("/league/L-off/rosters"), [
      { roster_id: 1, owner_id: "s1", co_owners: null, players: [], settings: {} },
      { roster_id: 2, owner_id: "s2", co_owners: null, players: [], settings: {} },
    ]);
    route((u) => u.includes("/league/L-off/drafts"), [{
      draft_id: "d1", season: CURRENT_YEAR, status: draftStatus, type: "snake",
      draft_order: { s1: 1, s2: 2 }, settings: { rounds: 1, teams: 2 },
    }]);
    return { BASE_YEAR };
  }
  const run = async () => (await loadGET())(makeReq(`Bearer ${SECRET}`));
  const projected = () => {
    const m = h.simulateLeague.mock.calls[0][0].projectedRookiesByRoster as Map<number, { id: string }[]>;
    return [1, 2].map((rid) => (m.get(rid) ?? []).map((p) => p.id));
  };
  const fetched = () => (globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => String(c[0]));

  it("gives a registered user's team their board's next player and every other team the market's best available", async () => {
    const { BASE_YEAR } = await setup();
    const res = await run();
    expect(res.status).toBe(200);
    expect((await res.json()).ownBoardTeams).toBe(1);
    // 1.01 is theirs: Board Guy off their board; 1.02 takes the market's best, Market Star.
    expect(projected()).toEqual([["rookie_boardguy"], ["rookie_marketstar"]]);
    const board = fake.reads.filter((r) => r.table === "prospects");
    expect(board).toHaveLength(1);
    expect(board[0].filters).toEqual(expect.arrayContaining([
      ["eq", "user_id", "user-1"], ["eq", "draft_class_year", BASE_YEAR], ["in", "position", ["QB", "RB", "WR", "TE"]],
    ]));
    expect(fake.reads.filter((r) => r.table === "pick_value_overrides")).toHaveLength(1);
    // The league's order reads the NFL seasons, once per run (failing here, so OVR order).
    expect(h.getSeasonLines).toHaveBeenCalledTimes(1);
  });

  it("never reads a Google Sheet: the market is Sleeper's ADP list for the class plus FantasyCalc's class", async () => {
    const { BASE_YEAR } = await setup();
    await run();
    const urls = fetched();
    expect(urls.some((u) => u.includes("docs.google.com"))).toBe(false);
    expect(urls.filter((u) => u.includes("order_by=adp_dynasty_2qb"))).toEqual([expect.stringContaining(`/${BASE_YEAR}?`)]);
  });

  it("when the board can't be read their team takes the market's best available too", async () => {
    await setup();
    fake.prospects = { rows: [], error: { message: "boom" } };
    const res = await run();
    expect((await res.json()).ownBoardTeams).toBe(0);
    expect(projected()).toEqual([["rookie_marketstar"], ["rookie_boardguy"]]);
    expect(h.getSeasonLines).not.toHaveBeenCalled();
  });

  it("prices a rookie FantasyCalc hasn't valued at his consensus place's pick on the owner's Pick Values", async () => {
    const { BASE_YEAR } = await setup();
    // FantasyCalc lists none of the class yet; the consensus board has Market Star 1st, Board Guy 2nd.
    h.getFcValues.mockResolvedValue({ ...fcOk, data: [] });
    fake.prospects = {
      rows: [prospect("p1", "Board Guy", "RB", 1, BASE_YEAR, 30), prospect("p2", "Market Star", "WR", 2, BASE_YEAR, 5)],
      error: null,
    };
    fake.overrides = { overrides: { [`${BASE_YEAR}-1.01`]: 8500, [`${BASE_YEAR}-1.02`]: 6800 } };
    await run();
    const m = h.simulateLeague.mock.calls[0][0].projectedRookiesByRoster as Map<number, { id: string; score: number }[]>;
    // Their team still takes their board's first; the other team the market's best, now by consensus.
    expect(m.get(1)).toEqual([expect.objectContaining({ id: "rookie_boardguy", score: 6800 / 425 })]);
    expect(m.get(2)).toEqual([expect.objectContaining({ id: "rookie_marketstar", score: 8500 / 425 })]);
  });

  it("reads no board and no NFL season for a league whose rookie draft is done", async () => {
    await setup({ draftStatus: "complete" });
    await run();
    expect(fake.reads.filter((r) => r.table === "prospects" || r.table === "pick_value_overrides")).toEqual([]);
    expect(h.getSeasonLines).not.toHaveBeenCalled();
    expect(projected()).toEqual([[], []]);
  });
});

describe("GET which leagues are due (site revamp R6)", () => {
  // Hourly since R6: a league runs when its saved odds predate the day's mark (in season) or the week's (offseason),
  // or a trade completed after its last run; the odds are saved to every linked account in the league.
  const dyn = (id: string) => ({
    league_id: id, name: id, settings: { taxi_slots: 2, best_ball: 0 },
    roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "SUPER_FLEX", "BN"],
  });
  const saved = (userId: string, leagueId: string, at: number) => ({ user_id: userId, league_id: leagueId, computed_at: new Date(at).toISOString() });

  beforeEach(() => {
    route((u) => u.includes("/state/nfl"), { season_type: "regular", week: 5, season: "2026" });
    route((u) => u.includes("/rosters"), [{ roster_id: 1, owner_id: "owner1", settings: {} }]);
    h.simulateLeague.mockReturnValue({
      rows: [{ rosterId: 1, playoffOdds: 0.5, titleOdds: 0.1, expectedWins: 5, avgFinish: 4, finishRange: "3-5", oneOhOneOdds: 2 }],
    });
  });

  it("runs only the leagues due: never run, run before the mark, or traded in since", async () => {
    fake.links = { rows: [{ user_id: "u1", sleeper_user_id: "s1" }], error: null };
    route((u) => u.includes("/user/s1/leagues/"), [dyn("L-fresh"), dyn("L-old"), dyn("L-never"), dyn("L-traded")]);
    const now = Date.now();
    fake.savedSims = [
      saved("u1", "L-fresh", now), saved("u1", "L-old", now - 3 * 86_400_000), saved("u1", "L-traded", now - 60_000),
    ];
    fake.cachedTrades = [{ league_id: "L-traded", payload: { type: "trade", status: "complete", status_updated: now - 1_000 } }];

    const body = await (await (await loadGET())(makeReq(`Bearer ${SECRET}`))).json();
    expect(body.leaguesFound).toBe(4);
    expect(body.due).toBe(3);
    expect(body.dueBecause).toEqual({ never: 1, trade: 1, source: 0, schedule: 1 });
    expect(body.leaguesSimulated).toBe(3);
    expect(fake.accountUpserts.map((b) => b[0].league_id).sort()).toEqual(["L-never", "L-old", "L-traded"]);
  });

  it("does nothing (no player list, no projections) when every league is up to date", async () => {
    fake.links = { rows: [{ user_id: "u1", sleeper_user_id: "s1" }], error: null };
    route((u) => u.includes("/user/s1/leagues/"), [dyn("L1")]);
    fake.savedSims = [saved("u1", "L1", Date.now())];
    const body = await (await (await loadGET())(makeReq(`Bearer ${SECRET}`))).json();
    expect(body).toMatchObject({ ok: true, leaguesFound: 1, due: 0 });
    const urls = (globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.endsWith("/players/nfl"))).toBe(false);
    expect(h.simulateLeague).not.toHaveBeenCalled();
  });

  it("saves a shared league's odds to every linked account in it, and runs it when one of them lacks a run", async () => {
    fake.links = { rows: [{ user_id: "u1", sleeper_user_id: "s1" }, { user_id: "u2", sleeper_user_id: "s2" }], error: null };
    route((u) => u.includes("/user/s1/leagues/"), [dyn("L-shared")]);
    route((u) => u.includes("/user/s2/leagues/"), [dyn("L-shared")]);
    fake.savedSims = [saved("u1", "L-shared", Date.now())];
    const body = await (await (await loadGET())(makeReq(`Bearer ${SECRET}`))).json();
    expect(body.leaguesSimulated).toBe(1);
    expect(h.simulateLeague).toHaveBeenCalledTimes(1);
    expect(fake.accountUpserts.map((b) => b[0].user_id).sort()).toEqual(["u1", "u2"]);
    expect(fake.accountUpserts[0][0]).toMatchObject({ league_id: "L-shared", roster_id: 1, playoff_odds: 0.5, title_odds: 0.1, one_oh_one_odds: 2 });
  });
});

// League values alignment V1 (2026-12-07): a league's values are priced as the app prices the league on screen
// (leagueValues: player by player from the model's next-season save), where this run scaled the market by the flat
// per-position multipliers. The save is read all year for it; in season a run without one still runs.
describe("GET the league's values (league values alignment V1)", () => {
  const POS = ["QB", "RB", "WR", "TE"] as const;
  const COUNT = { QB: 30, RB: 50, WR: 60, TE: 26 };
  const st = (pos: (typeof POS)[number], i: number): Record<string, number> => (
    pos === "QB" ? { pass_att: 34 - i * 0.3, pass_cmp: 22 - i * 0.2, pass_yd: 255 - i * 4, pass_td: 1.8 - i * 0.03, pass_int: 0.6, rush_att: 3, rush_yd: 15 }
      : pos === "RB" ? { rush_att: 15 - i * 0.25, rush_yd: 62 - i * 1.1, rush_td: 0.45 - i * 0.007, rec: 2.6 - i * 0.03, rec_tgt: 3.4, rec_yd: 20 - i * 0.3 }
        : pos === "WR" ? { rec: 6 - i * 0.07, rec_tgt: 9, rec_yd: 82 - i * 1.0, rec_td: 0.5 - i * 0.006 }
          : { rec: 6.5 - i * 0.2, rec_tgt: 9, rec_yd: 62 - i * 1.5, rec_td: 0.3 - i * 0.006 });
  const pool = POS.flatMap((pos) => Array.from({ length: COUNT[pos] }, (_, i) => ({ id: `${pos}${i}`, pos, i })));
  const saveRows = pool.map((p) => ({
    gsis_id: `g-${p.id}`, sleeper_id: p.id, name: p.id, position: p.pos, team: "KC",
    data: { age: 25, games: 16, st: st(p.pos, p.i), base: st(p.pos, p.i), baseGames: 16, why: [] },
  }));
  const market = (scale: number) => pool.map((p) => ({ player: { sleeperId: p.id, position: p.pos }, value: Math.max(300, Math.round((9000 - (p.i + 1) * 170) * scale)) }));
  // 12 teams, half a point more a tight end's catch and 6 points a passing touchdown: the flat multipliers lift
  // every tight end and every quarterback by one number each.
  const league = {
    league_id: "L-1", name: "Dynasty", total_rosters: 12, settings: { taxi_slots: 2, best_ball: 0, playoff_week_start: 15 },
    roster_positions: ["QB", "RB", "RB", "WR", "WR", "WR", "TE", "FLEX", "FLEX", "SUPER_FLEX", "BN", "BN"],
    scoring_settings: { pass_yd: 0.04, pass_td: 6, pass_int: -1, rush_yd: 0.1, rush_td: 6, rec: 1, rec_yd: 0.1, rec_td: 6, fum_lost: -2, bonus_rec_te: 0.5 },
  };
  const setup = (seasonType: "regular" | "off" = "regular") => {
    fake.links = { rows: [{ user_id: "u1", sleeper_user_id: "s1" }], error: null };
    fake.nextSave = { run: { season: 2026, week: 14, taken_at: "2026-12-07T12:00:00.000Z" }, rows: saveRows };
    route((u) => u.includes("/user/s1/leagues/"), [league]);
    route((u) => u.includes("/state/nfl"), seasonType === "regular" ? { season_type: "regular", week: 13, season: "2026" } : { season_type: "off", week: 0, season: "2026" });
    route((u) => u.includes("/rosters"), [{ roster_id: 1, owner_id: "owner1", settings: {} }, { roster_id: 2, owner_id: "owner2", settings: {} }]);
    route((u) => u.endsWith("/players/nfl"), Object.fromEntries(pool.map((p) => [p.id, { player_id: p.id, full_name: p.id, position: p.pos, team: "KC", years_exp: 4 }])));
    h.getFcValues.mockImplementation(async (_numQbs: number, isDynasty: boolean) => ({ data: market(isDynasty ? 1 : 0.6), source: "cache", fetchedAt: "2026-12-07T09:00:00.000Z" }));
    h.simulateLeague.mockReturnValue({
      rows: [{ rosterId: 1, playoffOdds: 60, titleOdds: 10, expectedWins: 7, avgFinish: 4, finishRange: "3-5" }],
    });
  };
  const run = async () => {
    const res = await (await loadGET())(makeReq(`Bearer ${SECRET}`));
    const call = h.simulateLeague.mock.calls[0]?.[0] as { leagueAdjustedFcValues: Record<string, number>; leagueAdjustedRedraftValues: Record<string, number>; offseasonLines: unknown } | undefined;
    return { res, body: await res.json(), call };
  };
  /** What the app shows for this league: the same function, the same inputs. */
  const appValues = async (next: boolean) => {
    const { leagueValues } = await import("@/lib/helpers/scoringValue");
    const { nextRowsFromDb } = await import("@/lib/projections/outlook");
    const map = (scale: number) => Object.fromEntries(market(scale).map((e) => [e.player.sleeperId, e.value]));
    return leagueValues({
      dynasty: map(1), redraft: map(0.6), players: Object.fromEntries(pool.map((p) => [p.id, { position: p.pos }])),
      league, rosterCount: 2, next: next ? nextRowsFromDb(saveRows as never) : null,
    });
  };

  it("in season: reads the next-season save and prices the league player by player, as the app does", async () => {
    setup();
    const { body, call } = await run();
    expect(body.leaguesSimulated).toBe(1);
    expect(body.leaguesPricedFlat).toBe(0);
    expect(fake.reads.some((r) => r.table === "projection_outlook_runs")).toBe(true);
    const app = await appValues(true), flat = await appValues(false);
    expect(app.source).toBe("player");
    expect(flat.source).toBe("position");
    expect(call!.leagueAdjustedFcValues).toEqual(app.dynasty);
    expect(call!.leagueAdjustedRedraftValues).toEqual(app.redraft);
    // Not the flat multipliers: one number a position gives every tight end the same lift, the lines don't.
    expect(call!.leagueAdjustedFcValues).not.toEqual(flat.dynasty);
    const lifts = (values: Record<string, number>) => new Set(market(1).filter((e) => e.player.position === "TE" && e.value >= 2000)
      .map((e) => (values[e.player.sleeperId] / e.value).toFixed(2)));
    expect(lifts(flat.dynasty).size).toBe(1);
    expect(lifts(call!.leagueAdjustedFcValues).size).toBeGreaterThan(3);
    // The save prices the values in season; the players' strengths still come from the season's own projections.
    expect(call!.offseasonLines).toBeNull();
  });

  it("in season with no save: the run goes on, on the flat multipliers, and says how many leagues", async () => {
    setup();
    fake.nextSave = null;
    const { res, body, call } = await run();
    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.leaguesSimulated).toBe(1);
    expect(body.leaguesPricedFlat).toBe(1);
    expect(call!.leagueAdjustedFcValues).toEqual((await appValues(false)).dynasty);
    expect(fake.accountUpserts).toHaveLength(1);
  });

  it("in season with the save unreadable: the same, where outside the season the run stops", async () => {
    setup();
    fake.nextSaveError = "permission denied";
    const inSeason = await run();
    expect(inSeason.res.status).toBe(200);
    expect(inSeason.body.leaguesSimulated).toBe(1);
    expect(inSeason.body.leaguesPricedFlat).toBe(1);

    fetchRoutes = [];
    h.simulateLeague.mockClear();
    setup("off");
    fake.nextSaveError = "permission denied";
    const off = await run();
    expect(off.res.status).toBe(502);
    expect(off.body.error).toMatch(/next-season projections unreadable/);
    expect(h.simulateLeague).not.toHaveBeenCalled();
  });

  it("outside the season: the same save prices the values and gives the players' strengths", async () => {
    setup("off");
    const { body, call } = await run();
    expect(body.leaguesSimulated).toBe(1);
    expect(body.leaguesPricedFlat).toBe(0);
    expect(call!.leagueAdjustedFcValues).toEqual((await appValues(true)).dynasty);
    expect((call!.offseasonLines as Map<string, number>).get("QB0")).toBeGreaterThan(0);
  });
});

describe("GET offseason: the projection model's next-season save (R6)", () => {
  // The user (12/02): "Id almost rather not sim if i dont have real projections." Outside the regular season every
  // player's strength is the model's next-season line; with no save the run doesn't happen and odds stay as they were.
  const dyn = { league_id: "L1", name: "L1", settings: { taxi_slots: 2, best_ball: 0 }, roster_positions: ["QB", "RB", "WR", "TE", "FLEX", "SUPER_FLEX", "BN"] };
  beforeEach(() => {
    fake.links = { rows: [{ user_id: "u1", sleeper_user_id: "s1" }], error: null };
    route((u) => u.includes("/user/s1/leagues/"), [dyn]);
    route((u) => u.includes("/state/nfl"), { season_type: "off", week: 0, season: "2026" });
    route((u) => u.includes("/rosters"), [{ roster_id: 1, owner_id: "owner1", settings: {} }]);
    h.simulateLeague.mockReturnValue({ rows: [{ rosterId: 1, playoffOdds: 50, titleOdds: 8, expectedWins: 7, avgFinish: 5, finishRange: "3-8" }] });
  });

  it("scores each player from the save under the league's scoring and says so", async () => {
    const body = await (await (await loadGET())(makeReq(`Bearer ${SECRET}`))).json();
    expect(body.leaguesSimulated).toBe(1);
    expect(body.projectionSource).toBe("model");
    const lines = h.simulateLeague.mock.calls[0][0].offseasonLines as Map<string, number>;
    expect(lines.get("p0")).toBeGreaterThan(0);
  });

  it("runs nothing and saves nothing when there is no save", async () => {
    fake.nextSave = null;
    const res = await (await loadGET())(makeReq(`Bearer ${SECRET}`));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/no next-season projection save/);
    expect(h.simulateLeague).not.toHaveBeenCalled();
    expect(fake.accountUpserts).toEqual([]);
    expect(fake.historyUpserts).toBe(0);
  });
});
