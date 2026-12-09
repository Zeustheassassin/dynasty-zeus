import { describe, it, expect } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { newestPickAt, readProjectionPicks, sourceGroups, type ProjectionPick } from "@/lib/server/projectionPicks";

// 2026-12-09, the user: "If its set to Model in one location i want it to be model in all locations". The Consensus |
// Model pick is the account's (user_settings), and the server's sims read it for the account's leagues.

type Row = { user_id: string; settings: unknown };
function fakeDb(rows: Row[], opts: { error?: string; throws?: boolean } = {}) {
  const asked: string[][] = [];
  const db = {
    from: (table: string) => ({
      select: () => ({
        in: (_col: string, ids: string[]) => {
          if (opts.throws) throw new Error("network");
          asked.push(ids);
          return Promise.resolve(table === "user_settings" && !opts.error
            ? { data: rows.filter((r) => ids.includes(r.user_id)), error: null }
            : { data: null, error: { message: opts.error ?? "no such table" } });
        },
      }),
    }),
  } as unknown as SupabaseClient;
  return { db, asked };
}

describe("readProjectionPicks", () => {
  const rows: Row[] = [
    { user_id: "u1", settings: { projectionSource: "model", projectionSourceAt: "2026-12-09T18:00:00.000Z" } },
    { user_id: "u2", settings: { tankSwapMinGain: 5 } },
    { user_id: "u3", settings: { projectionSource: "consensus" } },
    { user_id: "u4", settings: { projectionSource: "blend" } },
  ];

  it("reads each account's pick and when it changed; an account without one isn't in the answer", async () => {
    const { db } = fakeDb(rows);
    const picks = await readProjectionPicks(db, ["u1", "u2", "u3", "u4", "u5"]);
    expect([...picks.keys()].sort()).toEqual(["u1", "u3"]);
    expect(picks.get("u1")).toEqual({ source: "model", at: Date.parse("2026-12-09T18:00:00.000Z") });
    expect(picks.get("u3")).toEqual({ source: "consensus", at: null });
  });

  it("asks once per account, 100 a read", async () => {
    const { db, asked } = fakeDb(rows);
    await readProjectionPicks(db, [...Array.from({ length: 150 }, (_, i) => `a${i}`), "a0", "a1"]);
    expect(asked.map((ids) => ids.length)).toEqual([100, 50]);
  });

  it("a read that fails answers no picks at all: the run follows the switch rule", async () => {
    expect((await readProjectionPicks(fakeDb(rows, { error: "permission denied" }).db, ["u1"])).size).toBe(0);
    expect((await readProjectionPicks(fakeDb(rows, { throws: true }).db, ["u1"])).size).toBe(0);
  });
});

describe("newestPickAt", () => {
  const picks = new Map<string, ProjectionPick>([
    ["u1", { source: "model", at: 500 }], ["u2", { source: "consensus", at: 900 }], ["u3", { source: "model", at: null }],
  ]);
  it("the newest change among a league's accounts", () => {
    expect(newestPickAt(picks, ["u1", "u2"])).toBe(900);
    expect(newestPickAt(picks, ["u1", "u9"])).toBe(500);
    expect(newestPickAt(picks, ["u3", "u9"])).toBeNull();
    expect(newestPickAt(picks, [])).toBeNull();
  });
});

describe("sourceGroups", () => {
  const picks = new Map<string, ProjectionPick>([["m", { source: "model", at: 1 }], ["c", { source: "consensus", at: 1 }]]);

  it("one group when every account reads the same lines (its pick, else the rule's)", () => {
    expect(sourceGroups(["m"], picks, "consensus")).toEqual([{ source: "model", userIds: ["m"] }]);
    expect(sourceGroups(["x", "y"], picks, "consensus")).toEqual([{ source: "consensus", userIds: ["x", "y"] }]);
    expect(sourceGroups(["x", "c"], picks, "consensus")).toEqual([{ source: "consensus", userIds: ["x", "c"] }]);
    // The rule passed: an account that never picked reads the model, with the one that picked it.
    expect(sourceGroups(["x", "m"], picks, "model")).toEqual([{ source: "model", userIds: ["x", "m"] }]);
  });

  it("two groups when a league's accounts differ, the rule's lines first", () => {
    expect(sourceGroups(["m", "x"], picks, "consensus")).toEqual([
      { source: "consensus", userIds: ["x"] }, { source: "model", userIds: ["m"] },
    ]);
    expect(sourceGroups(["c", "x"], picks, "model")).toEqual([
      { source: "model", userIds: ["x"] }, { source: "consensus", userIds: ["c"] },
    ]);
  });

  it("a league with no account given (a measuring run) is one group on the rule's lines", () => {
    expect(sourceGroups([], picks, "consensus")).toEqual([{ source: "consensus", userIds: [] }]);
  });
});
