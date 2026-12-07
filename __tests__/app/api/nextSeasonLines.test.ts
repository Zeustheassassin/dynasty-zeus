import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// GET /api/next-season-lines: the model's newest next-season save without a login, for the public roster page
// (league values alignment V3). A thin shell over readNextSeasonSave, the server sims' reader, with the service role.

const h = vi.hoisted(() => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, remaining: 29 })),
  getSupabaseAdmin: vi.fn(),
  readNextSeasonSave: vi.fn(),
}));
vi.mock("@/lib/rateLimit", () => ({ checkRateLimit: h.checkRateLimit }));
vi.mock("@/lib/supabaseAdmin", () => ({ getSupabaseAdmin: h.getSupabaseAdmin }));
vi.mock("@/lib/projections/nextSeasonSave", () => ({ readNextSeasonSave: h.readNextSeasonSave }));

import { GET } from "@/app/api/next-season-lines/route";
import { hubSeason } from "@/lib/projections/hubRows";

const req = () => new NextRequest("http://localhost/api/next-season-lines");
const db = { from: vi.fn() };
const save = {
  season: 2026, week: 13, takenAt: "2026-12-07T12:50:13.038+00:00",
  rows: [{ gsis: "00-1", sleeperId: "4046", name: "A Quarterback", pos: "QB", team: "KC", age: 31, games: 16.2, st: { pass_yd: 262 }, base: { pass_yd: 255 }, baseGames: 12, why: [] }],
};

beforeEach(() => {
  vi.clearAllMocks();
  h.checkRateLimit.mockResolvedValue({ allowed: true, remaining: 29 });
  h.getSupabaseAdmin.mockReturnValue(db);
  h.readNextSeasonSave.mockResolvedValue(save);
});

describe("GET /api/next-season-lines", () => {
  it("sends the newest save as the server sims read it, cached 15 minutes at the CDN and never served stale", async () => {
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(save);
    expect(res.headers.get("Cache-Control")).toBe("public, s-maxage=900");
    expect(h.readNextSeasonSave).toHaveBeenCalledWith(db, hubSeason(new Date()));
  });

  it("answers 503, uncached, where the server has no database key (local dev, previews)", async () => {
    h.getSupabaseAdmin.mockReturnValue(null);
    const res = await GET(req());
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("NEXT_LINES_NOT_CONFIGURED");
    expect(res.headers.get("Cache-Control")).toBeNull();
    expect(h.readNextSeasonSave).not.toHaveBeenCalled();
  });

  it("answers 404 when nothing is saved yet, and for a save with no rows", async () => {
    h.readNextSeasonSave.mockResolvedValue(null);
    expect((await GET(req())).status).toBe(404);
    h.readNextSeasonSave.mockResolvedValue({ ...save, rows: [] });
    const res = await GET(req());
    expect(res.status).toBe(404);
    expect(res.headers.get("Cache-Control")).toBeNull();
  });

  it("answers 502 when the save can't be read", async () => {
    h.readNextSeasonSave.mockRejectedValue(new Error("projection_outlook_runs read failed: timeout"));
    const res = await GET(req());
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/couldn't be read: projection_outlook_runs read failed/);
  });

  it("returns the rate limiter's response when the caller is over the limit", async () => {
    const limited = new Response("slow down", { status: 429 });
    h.checkRateLimit.mockResolvedValue({ allowed: false, response: limited } as never);
    const res = await GET(req());
    expect(res.status).toBe(429);
    expect(h.readNextSeasonSave).not.toHaveBeenCalled();
  });
});
