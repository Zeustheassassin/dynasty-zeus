// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, remaining: 9 })),
  requireUser: vi.fn(),
  loadPortalSeason: vi.fn(),
}));

vi.mock("@/lib/rateLimit", () => ({ checkRateLimit: h.checkRateLimit }));
vi.mock("@/lib/server/requireUser", () => ({ requireUser: h.requireUser }));
vi.mock("@/lib/cfd/client", () => ({ getCfdReader: () => null }));
vi.mock("@/lib/cfd/portal", () => ({ loadPortalSeason: h.loadPortalSeason }));

import { POST } from "@/app/api/scouting/portal/route";

const req = (body: unknown) => new NextRequest("http://localhost/api/scouting/portal", {
  method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer t" }, body: JSON.stringify(body),
});
const YEAR = new Date().getUTCFullYear();

beforeEach(() => {
  h.requireUser.mockResolvedValue({ user: { id: "u1" }, supabase: {} });
  h.loadPortalSeason.mockReset();
});

describe("POST /api/scouting/portal", () => {
  it("rejects a season outside last year to next year", async () => {
    for (const season of [YEAR - 2, YEAR + 2, `${YEAR}`, YEAR + 0.5, undefined]) {
      const res = await POST(req({ season }));
      expect(res.status).toBe(400);
    }
    expect(h.loadPortalSeason).not.toHaveBeenCalled();
  });

  it("returns the season's list, and passes a fresh read on only when asked", async () => {
    const answer = { season: YEAR + 1, rows: [], fetchedAt: null, fetched: false, remaining: null };
    h.loadPortalSeason.mockResolvedValue(answer);
    const res = await POST(req({ season: YEAR + 1 }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(answer);
    expect(h.loadPortalSeason).toHaveBeenLastCalledWith({}, null, YEAR + 1, { fresh: false });
    await POST(req({ season: YEAR, fresh: true }));
    expect(h.loadPortalSeason).toHaveBeenLastCalledWith({}, null, YEAR, { fresh: true });
    await POST(req({ season: YEAR, fresh: "yes" }));
    expect(h.loadPortalSeason).toHaveBeenLastCalledWith({}, null, YEAR, { fresh: false });
  });

  it("points at migration 140 when the table is missing", async () => {
    h.loadPortalSeason.mockRejectedValue(new Error("Could not find the table 'public.cfd_transfer_portal' in the schema cache"));
    const res = await POST(req({ season: YEAR }));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toMatch(/migration 140/);
  });

  it("says what failed otherwise", async () => {
    h.loadPortalSeason.mockRejectedValue(new Error("CFD 503"));
    const res = await POST(req({ season: YEAR }));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("CFD 503");
  });
});
