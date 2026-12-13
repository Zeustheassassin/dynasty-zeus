import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

// /api/players: Sleeper's raw map exceeds the Data Cache item limit, so the route relies on a
// CDN Cache-Control header. `?fresh=1` (manual injury refresh) must bypass every cache layer.

vi.mock("@/lib/rateLimit", () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, remaining: 9 })),
}));

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) =>
    url.includes("/players/nfl")
      ? new Response(JSON.stringify({ "1": { player_id: "1", full_name: "A B", position: "WR", injury_status: "Out", extra: "x" } }))
      : new Response(JSON.stringify({ season: "2026", week: 3 }))
  );
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

async function get(qs = "") {
  const { GET } = await import("@/app/api/players/route");
  return GET(new NextRequest(`http://localhost/api/players${qs}`));
}

describe("GET /api/players", () => {
  it("normal requests are CDN-cacheable and use fetch revalidation", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toContain("s-maxage=300");
    // Sleeper call-budget Stage 1 (10/10): the CDN may serve a stale copy for at most a minute while
    // it revalidates — it was an hour, which kept sparse traffic always a visit behind on injuries.
    expect(res.headers.get("Cache-Control")).toContain("stale-while-revalidate=60");
    expect(res.headers.get("Cache-Control")).not.toContain("stale-while-revalidate=3600");
    const body = await res.json();
    expect(body.players["1"].injury_status).toBe("Out");
    expect(body.players["1"].extra).toBeUndefined();
    for (const [, opts] of fetchMock.mock.calls) {
      expect(opts.next?.revalidate).toBeGreaterThan(0);
      expect(opts.cache).toBeUndefined();
    }
  });

  it("keeps Sleeper's injury_status, injury_body_part and injury_notes (IR eligibility + injury report)", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.includes("/players/nfl")
        ? new Response(JSON.stringify({
            "1": { player_id: "1", full_name: "A B", position: "WR", status: "Injured Reserve",
                   injury_status: "IR", injury_body_part: "Knee", injury_notes: "ACL" },
          }))
        : new Response(JSON.stringify({ season: "2026", week: 3 }))
    );
    for (const qs of ["", "?fresh=1"]) {
      const body = await (await get(qs)).json();
      expect(body.players["1"]).toMatchObject({
        status: "Injured Reserve", injury_status: "IR", injury_body_part: "Knee", injury_notes: "ACL",
      });
    }
  });

  it("carries Sleeper's depth chart order, and only for players on the chart; of the spots, only the slot (SWR)", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.includes("/players/nfl")
        ? new Response(JSON.stringify({
            "1": { player_id: "1", full_name: "A B", position: "QB", depth_chart_order: 1, depth_chart_position: "QB" },
            "2": { player_id: "2", full_name: "C D", position: "QB", depth_chart_order: null },
            "3": { player_id: "3", full_name: "E F", position: "QB" },
            "4": { player_id: "4", full_name: "G H", position: "WR", depth_chart_order: 3, depth_chart_position: "SWR" },
            "5": { player_id: "5", full_name: "I J", position: "WR", depth_chart_order: 1, depth_chart_position: "LWR" },
          }))
        : new Response(JSON.stringify({ season: "2026", week: 3 }))
    );
    const body = await (await get()).json();
    expect(body.players["1"].depth_chart_order).toBe(1);
    expect(body.players["1"].depth_chart_position).toBeUndefined();
    expect("depth_chart_order" in body.players["2"]).toBe(false);
    expect("depth_chart_order" in body.players["3"]).toBe(false);
    // Only the slot spot is kept (the depth chart builder's Slot place); LWR / RWR / QB stay out of the payload.
    expect(body.players["4"].depth_chart_position).toBe("SWR");
    expect(body.players["5"].depth_chart_position).toBeUndefined();
  });

  it("serves Travis Hunter (DB, [DB, WR]) as a WR, keeping Sleeper's DB; a fullback stays FB", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.includes("/players/nfl")
        ? new Response(JSON.stringify({
            "12530": { player_id: "12530", full_name: "Travis Hunter", position: "DB", fantasy_positions: ["DB", "WR"], team: "JAX" },
            "9": { player_id: "9", full_name: "Full Back", position: "FB", fantasy_positions: ["RB"] },
          }))
        : new Response(JSON.stringify({ season: "2026", week: 6 }))
    );
    const body = await (await get()).json();
    expect(body.players["12530"]).toMatchObject({ position: "WR", sleeper_position: "DB", fantasy_positions: ["DB", "WR"] });
    expect(body.players["9"].position).toBe("FB");
    expect(body.players["9"].sleeper_position).toBeUndefined();
  });

  it("?fresh=1 is never cached and bypasses the fetch cache", async () => {
    const res = await get("?fresh=1");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    for (const [, opts] of fetchMock.mock.calls) {
      expect(opts.cache).toBe("no-store");
      expect(opts.next).toBeUndefined();
    }
  });

  it("upstream failure returns 502 without a cacheable header", async () => {
    fetchMock.mockImplementation(async () => new Response("no", { status: 500 }));
    const res = await get();
    expect(res.status).toBe(502);
    expect(res.headers.get("Cache-Control") ?? "").not.toContain("s-maxage");
  });
});
