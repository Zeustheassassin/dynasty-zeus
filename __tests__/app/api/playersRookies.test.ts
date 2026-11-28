import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

// /api/players/rookies (the Sleeper link, migration 110): Sleeper's rookies out of its ~15 MB
// player map, CDN-cached for an hour; ?fresh=1 (Sleeper Links → Re-check) is never cached.

vi.mock("@/lib/rateLimit", () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, remaining: 9 })),
}));
vi.mock("@/lib/server/sleeperBudget", () => ({ waitForSleeperSlot: vi.fn(async () => undefined) }));

const year = new Date().getUTCFullYear();
const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({
    "100": { player_id: "100", full_name: "Old Vet", position: "WR", years_exp: 9, metadata: { rookie_year: String(year - 9) } },
    "200": { player_id: "200", full_name: "New Rookie", position: "RB", fantasy_positions: ["RB"], college: "Texas", years_exp: 0, metadata: { rookie_year: String(year) }, injury_notes: "x" },
  })));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

async function get(qs = "") {
  const { GET } = await import("@/app/api/players/rookies/route");
  return GET(new NextRequest(`http://localhost/api/players/rookies${qs}`));
}

describe("GET /api/players/rookies", () => {
  it("returns the slim rookie list, CDN-cacheable for an hour, reading Sleeper uncached", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, s-maxage=3600, stale-while-revalidate=600");
    const body = await res.json();
    expect(body.since).toBe(year - 1);
    expect(typeof body.fetchedAt).toBe("string");
    expect(body.rookies).toEqual([expect.objectContaining({ player_id: "200", name: "New Rookie", college: "Texas", rookie_year: year })]);
    expect(body.rookies[0].injury_notes).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith("https://api.sleeper.app/v1/players/nfl", { cache: "no-store" });
  });

  it("?fresh=1 is never cached", async () => {
    const res = await get("?fresh=1");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("answers 502 with an empty list when Sleeper fails", async () => {
    fetchMock.mockImplementation(async () => new Response("down", { status: 503 }));
    const res = await get();
    expect(res.status).toBe(502);
    expect((await res.json()).rookies).toEqual([]);
    fetchMock.mockImplementation(async () => { throw new Error("network"); });
    expect((await get()).status).toBe(502);
  });
});
