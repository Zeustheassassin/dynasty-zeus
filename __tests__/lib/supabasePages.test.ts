import { describe, it, expect } from "vitest";
import { PAGE_ROWS, selectAll, selectAllSettled } from "@/lib/supabasePages";

// One request returns at most 1,000 rows (PostgREST), so every read of a list that can grow past that goes through
// these. A list read without them just stops at 1,000 with no error: the trade offer log and a year's consensus
// history were both past it on 2026-12-23.

/** A table of `total` rows answering one range at a time, and the ranges asked for. */
function table(total: number, failFrom?: number) {
  const ranges: Array<[number, number]> = [];
  const rows = Array.from({ length: total }, (_, i) => ({ id: i }));
  const page = (from: number, to: number) => {
    ranges.push([from, to]);
    if (failFrom != null && from >= failFrom) return Promise.resolve({ data: null, error: { message: "boom", code: "500" } });
    return Promise.resolve({ data: rows.slice(from, to + 1), error: null });
  };
  return { ranges, page };
}

describe("selectAllSettled", () => {
  it("a short list is one request", async () => {
    const t = table(668);
    const { data, error } = await selectAllSettled(t.page);
    expect(error).toBeNull();
    expect(data).toHaveLength(668);
    expect(t.ranges).toEqual([[0, PAGE_ROWS - 1]]);
  });

  it("reads every page of a list past 1,000 rows, in order", async () => {
    const t = table(2352);
    const { data } = await selectAllSettled(t.page);
    expect(data).toHaveLength(2352);
    expect(data?.map((r) => r.id)).toEqual(Array.from({ length: 2352 }, (_, i) => i));
    expect(t.ranges).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });

  it("a list of exactly 1,000 asks once more and ends on the empty page", async () => {
    const t = table(1000);
    const { data } = await selectAllSettled(t.page);
    expect(data).toHaveLength(1000);
    expect(t.ranges).toHaveLength(2);
  });

  it("a failed page answers its error and no rows, never half a list", async () => {
    const t = table(2500, 1000);
    const { data, error } = await selectAllSettled(t.page);
    expect(data).toBeNull();
    expect(error).toEqual({ message: "boom", code: "500" });
  });
});

describe("selectAll", () => {
  it("throws on a failed page", async () => {
    await expect(selectAll(table(2500, 1000).page)).rejects.toThrow("boom");
  });
});
