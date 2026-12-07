// Tests for the shared read of the projection model's saves (hooks/useOutlook.ts loadOutlook). Found in Finder rework
// stage 21's browser check: the tables are readable by signed-in users only, the first read ran before sign-in and
// came back empty, and that empty answer was kept for half an hour, leaving Direction on the market stand-in.

import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({ signedIn: false, reads: 0, fail: false }));

vi.mock("@/lib/supabaseclient", () => {
  const query = (table: string) => {
    const b = {
      select: () => b, in: () => b, eq: () => b, order: () => b, limit: () => b, range: () => b,
      then: (resolve: (v: { data: unknown[] | null; error: { message: string } | null }) => unknown) => {
        db.reads++;
        if (db.fail) return Promise.resolve(resolve({ data: null, error: { message: "boom" } }));
        if (!db.signedIn) return Promise.resolve(resolve({ data: [], error: null }));
        const data = table === "projection_outlook_runs"
          ? [{ season: 2026, week: 13, taken_at: "2026-12-01T01:50:11Z", info: {} }]
          : [{ gsis_id: "g1", sleeper_id: "1", name: "A", position: "WR", team: "KC", data: {} }];
        return Promise.resolve(resolve({ data, error: null }));
      },
    };
    return b;
  };
  return { supabase: { from: (table: string) => query(table) } };
});

import { clearOutlookCache, loadOutlook } from "@/hooks/useOutlook";

beforeEach(() => { db.signedIn = false; db.reads = 0; db.fail = false; clearOutlookCache(); });

describe("loadOutlook", () => {
  it("does not keep a read that found no save: the next one asks again", async () => {
    const before = await loadOutlook(2026, "next");
    expect(before.run).toBeNull();
    db.signedIn = true;
    const after = await loadOutlook(2026, "next");
    expect(after.run?.week).toBe(13);
    expect(after.rows).toHaveLength(1);
  });
  it("keeps a read that found one", async () => {
    db.signedIn = true;
    await loadOutlook(2026, "next");
    const reads = db.reads;
    const again = await loadOutlook(2026, "next");
    expect(again.run?.week).toBe(13);
    expect(db.reads).toBe(reads);
  });
  it("does not keep a failed read", async () => {
    db.fail = true;
    await expect(loadOutlook(2026, "ros")).rejects.toThrow("boom");
    db.fail = false;
    db.signedIn = true;
    expect((await loadOutlook(2026, "ros")).run?.week).toBe(13);
  });
});

// League values alignment V2 (2026-12-07): every screen that prices leagues from the next-season lines gets the same
// array for the same read, so what is worked out once per set of lines is worked out once, not once a screen.
describe("sharedNextRows", () => {
  it("hands every caller the same lines for the same read, and new ones for a new read", async () => {
    const { sharedNextRows } = await import("@/hooks/useOutlook");
    db.signedIn = true;
    const read = await loadOutlook(2026, "next");
    const first = sharedNextRows(read.rows);
    expect(first).toHaveLength(1);
    expect(sharedNextRows((await loadOutlook(2026, "next")).rows)).toBe(first);
    clearOutlookCache();
    const again = await loadOutlook(2026, "next");
    expect(again.rows).not.toBe(read.rows);
    expect(sharedNextRows(again.rows)).not.toBe(first);
  });
});
