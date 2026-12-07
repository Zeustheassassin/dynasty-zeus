import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// The public /player/{token} page's read (migration 135): one row through
// get_shared_prospect with the anon key, never a user or prospect id.

const h = vi.hoisted(() => ({ createClient: vi.fn(), rpc: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: h.createClient }));

const TOKEN = "0123456789abcdef0123456789abcdef";

async function load() {
  vi.resetModules();
  return import("@/lib/server/sharedPlayer");
}

beforeEach(() => {
  vi.clearAllMocks();
  h.createClient.mockImplementation(() => ({ rpc: h.rpc }));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://test.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("loadSharedPlayer", () => {
  it("reads the token's page with the anon key and checks the report", async () => {
    h.rpc.mockResolvedValue({
      data: [{ updated_at: "2026-12-07T18:00:00Z", report: { name: "Jeremiah Smith", pos: "WR", routes: 208, open: 155, routeRows: [], coverage: [] } }],
      error: null,
    });
    const { loadSharedPlayer } = await load();
    const r = await loadSharedPlayer(TOKEN);
    expect(h.createClient).toHaveBeenCalledWith("https://test.supabase.co", "anon-key", expect.anything());
    expect(h.rpc).toHaveBeenCalledWith("get_shared_prospect", { p_token: TOKEN });
    expect(r.status).toBe("ready");
    if (r.status !== "ready") return;
    expect(r.player.report).toMatchObject({ name: "Jeremiah Smith", routes: 208, open: 155 });
    expect(r.player.report.pos === "WR" && r.player.report.routeRows).toHaveLength(11);
    expect(r.player.updatedAt).toBe("2026-12-07T18:00:00Z");
  });

  it("a malformed token never reaches the database", async () => {
    const { loadSharedPlayer } = await load();
    expect(await loadSharedPlayer("../../etc")).toEqual({ status: "missing" });
    expect(await loadSharedPlayer(TOKEN.toUpperCase())).toEqual({ status: "missing" });
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it("an unknown token, a row that isn't a report, or migration 135 not applied reads as not found; anything else as an error", async () => {
    const { loadSharedPlayer } = await load();
    h.rpc.mockResolvedValueOnce({ data: [], error: null });
    expect(await loadSharedPlayer(TOKEN)).toEqual({ status: "missing" });
    const { loadSharedPlayer: second } = await load();
    h.rpc.mockResolvedValueOnce({ data: [{ updated_at: "2026-12-07T18:00:00Z", report: { routes: 3 } }], error: null });
    expect(await second(TOKEN)).toEqual({ status: "missing" });
    const { loadSharedPlayer: third } = await load();
    h.rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
    expect(await third(TOKEN)).toEqual({ status: "missing" });
    const { loadSharedPlayer: fourth } = await load();
    h.rpc.mockResolvedValueOnce({ data: null, error: { code: "57014", message: "timeout" } });
    expect(await fourth(TOKEN)).toEqual({ status: "error" });
  });

  it("is an error, not a crash, when the Supabase env is missing", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    const { loadSharedPlayer } = await load();
    expect(await loadSharedPlayer(TOKEN)).toEqual({ status: "error" });
    expect(h.rpc).not.toHaveBeenCalled();
  });
});
