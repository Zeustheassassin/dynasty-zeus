// Tests for POST /api/projections/run (2026-12-04): the "Run the model now" button. The save itself
// (lib/server/projectionLiveRun.ts runLive) is mocked: it is the cron's code. What this file pins: only a signed-in
// caller gets a run, the run is asked for as a manual one for Sleeper's current week, and each of runLive's answers
// (saved, the week's save is fresh, nothing ahead, the schedule down) becomes the right reply.

import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  checkRateLimit: vi.fn(async (): Promise<{ allowed: boolean; response?: Response }> => ({ allowed: true })),
  requireUser: vi.fn(),
  admin: {} as object | null,
  state: { season_type: "regular", season: "2026", week: 13 } as { season_type: string; season: string; week: number } | null,
  runLive: vi.fn(),
  resetColumnChecks: vi.fn(),
}));

vi.mock("../../../lib/rateLimit", () => ({ checkRateLimit: h.checkRateLimit }));
vi.mock("../../../lib/server/requireUser", () => ({ requireUser: h.requireUser }));
vi.mock("../../../lib/supabaseAdmin", () => ({ getSupabaseAdmin: () => h.admin }));
vi.mock("../../../lib/server/projectionSources", () => ({ fetchSleeperState: async () => h.state, fetchSleeperPlayers: async () => ({}) }));
vi.mock("../../../lib/nflverse/ingest", () => ({ modelDataSeasons: () => ({ current: 2026, previous: 2025 }) }));
vi.mock("../../../lib/server/projectionLiveRun", () => ({
  runLive: h.runLive, prepareLiveModel: vi.fn(), resetColumnChecks: h.resetColumnChecks,
}));

const { POST } = await import("../../../app/api/projections/run/route");

const req = () => ({ headers: new Headers({ authorization: "Bearer tok" }) }) as unknown as import("next/server").NextRequest;
const saved = { week: 13, plan: { label: "manual:2026-12-04T22:10:00", kind: "manual", windowKickoffAt: null }, saved: true, rows: 374, teamGames: 26, ruledOut: 41, liveStatuses: 30 };

beforeEach(() => {
  h.checkRateLimit.mockResolvedValue({ allowed: true });
  h.requireUser.mockReset();
  h.requireUser.mockResolvedValue({ supabase: {}, user: { id: "u1" } });
  h.admin = {};
  h.state = { season_type: "regular", season: "2026", week: 13 };
  h.runLive.mockReset();
  h.runLive.mockResolvedValue(saved);
});

describe("POST /api/projections/run", () => {
  it("answers a caller who isn't signed in with requireUser's refusal, and runs nothing", async () => {
    h.requireUser.mockResolvedValue({ response: new Response(null, { status: 401 }) });
    expect((await POST(req())).status).toBe(401);
    expect(h.runLive).not.toHaveBeenCalled();
  });

  it("answers a rate-limited caller with the limiter's response", async () => {
    h.checkRateLimit.mockResolvedValue({ allowed: false, response: new Response(null, { status: 429 }) });
    expect((await POST(req())).status).toBe(429);
    expect(h.runLive).not.toHaveBeenCalled();
  });

  it("500 without the service role (the save writes the shared tables)", async () => {
    h.admin = null;
    expect((await POST(req())).status).toBe(500);
  });

  it("makes a manual save of Sleeper's current week and reports it", async () => {
    const res = await POST(req());
    expect(res.status).toBe(200);
    const [, season, week, , , options] = h.runLive.mock.calls[0];
    expect([season, week, options]).toEqual([2026, 13, { manual: true }]);
    expect(await res.json()).toMatchObject({ ok: true, week: 13, saved: true, rows: 374, teamGames: 26, liveStatuses: 30, kind: "manual" });
  });

  it("says so when the week's latest save is minutes old, when no game is left, and outside the season", async () => {
    h.runLive.mockResolvedValue({ week: 13, plan: { label: null, kind: null, windowKickoffAt: null }, fresh: "2026-12-04T22:09:00.000Z" });
    expect(await (await POST(req())).json()).toMatchObject({ saved: false, fresh: "2026-12-04T22:09:00.000Z" });
    h.runLive.mockResolvedValue({ week: 13, plan: { label: null, kind: null, windowKickoffAt: null }, skipped: "no games ahead this week" });
    expect(await (await POST(req())).json()).toMatchObject({ saved: false, skipped: "No games left to project this week." });
    h.state = { season_type: "off", season: "2026", week: 0 };
    h.runLive.mockClear();
    expect(await (await POST(req())).json()).toMatchObject({ saved: false });
    expect(h.runLive).not.toHaveBeenCalled();
  });

  it("502 when the schedule is down or the run throws", async () => {
    h.runLive.mockResolvedValue({ week: 13, error: "schedule unavailable" });
    expect((await POST(req())).status).toBe(502);
    h.runLive.mockRejectedValue(new Error("nfl_player_games read failed"));
    expect((await POST(req())).status).toBe(502);
  });
});
