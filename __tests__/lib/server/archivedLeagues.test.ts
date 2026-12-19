import { describe, it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readAccountArchivedLeagues, readArchivedLeagues } from "@/lib/server/archivedLeagues";

// The server's read of each account's leagues archived in Sleeper (12/19): the list the app saved to the account's
// settings row, so the crons and the per-account runs leave those leagues out.

vi.mock("@/lib/logger", () => ({ logger: () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn() }) }));

function fakeDb(rows: { user_id: string; settings: unknown }[], error: string | null = null) {
  const asked: string[][] = [];
  const db = {
    from: (table: string) => ({
      select: () => ({
        in: (_col: string, ids: string[]) => {
          asked.push(ids);
          return Promise.resolve(table === "user_settings" && !error
            ? { data: rows.filter((r) => ids.includes(r.user_id)), error: null }
            : { data: null, error: { message: error ?? "wrong table" } });
        },
      }),
    }),
  } as unknown as SupabaseClient;
  return { db, asked };
}

describe("readArchivedLeagues", () => {
  it("answers each account's archived leagues, and leaves out an account with none", async () => {
    const { db, asked } = fakeDb([
      { user_id: "u1", settings: { archivedLeagues: ["22", "11", "x"] } },
      { user_id: "u2", settings: { projectionSource: "model" } },
    ]);
    const out = await readArchivedLeagues(db, ["u1", "u2", "u3", "u1"]);
    expect([...out.keys()]).toEqual(["u1"]);
    expect([...out.get("u1")!].sort()).toEqual(["11", "22"]);
    // Each account asked about once.
    expect(asked).toEqual([["u1", "u2", "u3"]]);
  });

  it("a failed read leaves no league out: every league is followed as before", async () => {
    const { db } = fakeDb([{ user_id: "u1", settings: { archivedLeagues: ["11"] } }], "permission denied");
    expect((await readArchivedLeagues(db, ["u1"])).size).toBe(0);
    expect((await readAccountArchivedLeagues(db, "u1")).size).toBe(0);
  });

  it("reads one account's own", async () => {
    const { db } = fakeDb([{ user_id: "u1", settings: { archivedLeagues: ["11"] } }]);
    expect([...(await readAccountArchivedLeagues(db, "u1"))]).toEqual(["11"]);
    expect((await readAccountArchivedLeagues(db, "u9")).size).toBe(0);
  });
});
