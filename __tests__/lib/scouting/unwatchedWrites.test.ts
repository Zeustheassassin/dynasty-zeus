import { describe, it, expect, vi } from "vitest";
import { addGame, deleteGameIfUnwatched } from "../../../lib/scouting/unwatchedWrites";
import type { ScoutingGame } from "../../../lib/types";

// 2026-12-04, the user: delete a logged, unwatched game and add a game from the
// Unwatched page. Deleting a game deletes its plays, so the delete must re-check
// the server and refuse a game charted since the list loaded.

interface Fake {
  snap?: { data: { snaps_charted: number } | null; error: { message: string } | null };
  del?: { error: { message: string } | null };
  ins?: { data: unknown; error: { message: string } | null };
  user?: { id: string } | null;
}

function fakeClient(f: Fake) {
  const calls: { table: string; op: string; arg?: unknown }[] = [];
  const from = vi.fn((table: string) => ({
    select: (cols: string) => {
      calls.push({ table, op: "select", arg: cols });
      return { eq: () => ({ maybeSingle: async () => f.snap ?? { data: null, error: null } }) };
    },
    delete: () => {
      calls.push({ table, op: "delete" });
      return { eq: async (_c: string, id: string) => { calls.push({ table, op: "delete.eq", arg: id }); return f.del ?? { error: null }; } };
    },
    insert: (row: unknown) => {
      calls.push({ table, op: "insert", arg: row });
      return { select: () => ({ single: async () => f.ins ?? { data: { id: "new", ...(row as object) }, error: null } }) };
    },
  }));
  const auth = { getUser: async () => ({ data: { user: f.user === undefined ? { id: "u1" } : f.user } }) };
  return { client: { from, auth } as never, calls };
}

describe("deleteGameIfUnwatched", () => {
  it("deletes a game the server says has no plays", async () => {
    const { client, calls } = fakeClient({ snap: { data: { snaps_charted: 0 }, error: null } });
    expect(await deleteGameIfUnwatched(client, "g1")).toEqual({ ok: true, value: null });
    expect(calls.map((c) => `${c.table}:${c.op}`)).toEqual([
      "prospect_game_snap_stats:select", "scouting_games:delete", "scouting_games:delete.eq",
    ]);
    expect(calls[2].arg).toBe("g1");
  });

  it("deletes when the view has no row for it (no plays)", async () => {
    const { client } = fakeClient({ snap: { data: null, error: null } });
    expect((await deleteGameIfUnwatched(client, "g1")).ok).toBe(true);
  });

  it("refuses a game charted since the list loaded, without deleting", async () => {
    const { client, calls } = fakeClient({ snap: { data: { snaps_charted: 12 }, error: null } });
    const r = await deleteGameIfUnwatched(client, "g1");
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toContain("12 charted plays");
    expect(calls.some((c) => c.op === "delete")).toBe(false);
  });

  it("refuses when the play check fails, without deleting", async () => {
    const { client, calls } = fakeClient({ snap: { data: null, error: { message: "boom" } } });
    const r = await deleteGameIfUnwatched(client, "g1");
    expect(r).toEqual({ ok: false, error: "Couldn't check the game for plays, so it wasn't deleted.", detail: "boom" });
    expect(calls.some((c) => c.op === "delete")).toBe(false);
  });

  it("says so when the delete itself fails", async () => {
    const { client } = fakeClient({ snap: { data: { snaps_charted: 0 }, error: null }, del: { error: { message: "rls" } } });
    expect(await deleteGameIfUnwatched(client, "g1")).toEqual({ ok: false, error: "Couldn't delete the game — please try again.", detail: "rls" });
  });
});

describe("addGame", () => {
  const games = [{ prospect_id: "p1", season_year: 2026 }, { prospect_id: "p1", season_year: 2026 }] as ScoutingGame[];

  it("inserts his game in the next slot of that season, as the user", async () => {
    const { client, calls } = fakeClient({});
    const r = await addGame(client, "p1", { year: 2026, opponent: " Georgia ", type: "regular" }, games);
    expect(r.ok).toBe(true);
    expect(calls[0]).toEqual({
      table: "scouting_games", op: "insert",
      arg: { user_id: "u1", prospect_id: "p1", season_year: 2026, opponent: "Georgia", game_slot: 3, game_type: "regular" },
    });
  });

  it("refuses a blank opponent or no user, without inserting", async () => {
    const a = fakeClient({});
    expect(await addGame(a.client, "p1", { year: 2026, opponent: " ", type: "regular" }, games)).toEqual({ ok: false, error: "Type the opponent first." });
    const b = fakeClient({ user: null });
    expect(await addGame(b.client, "p1", { year: 2026, opponent: "LSU", type: "regular" }, games)).toEqual({ ok: false, error: "Not logged in." });
    expect([...a.calls, ...b.calls].some((c) => c.op === "insert")).toBe(false);
  });

  it("says so when the insert fails", async () => {
    const { client } = fakeClient({ ins: { data: null, error: { message: "nope" } } });
    expect(await addGame(client, "p1", { year: 2026, opponent: "LSU", type: "regular" }, games))
      .toEqual({ ok: false, error: "Couldn't add the game — please try again.", detail: "nope" });
  });
});
