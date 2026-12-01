// Tests for the model jumps (prediction model stage 17): which saves are read, and what counts as a jump.

import { describe, it, expect } from "vitest";
import { baseWeeksLabel, computeModelJumps, jumpRunsToRead, type JumpRowInput, type JumpRun } from "@/lib/projections/modelJumps";

const run = (id: string, week: number, kind: string, at: string): JumpRun => ({ id, week, kind, taken_at: at });
const RUNS: JumpRun[] = [
  run("r9", 9, "retro", "2026-11-30T17:50:00Z"),
  run("l9", 9, "routine", "2026-11-04T12:50:00Z"),
  run("r10", 10, "retro", "2026-11-30T17:51:00Z"),
  run("l11", 11, "routine", "2026-11-18T12:50:00Z"),
  run("l12", 12, "routine", "2026-11-25T12:50:00Z"),
  run("l13a", 13, "routine", "2026-12-01T12:50:00Z"),
  run("l13b", 13, "pre_kickoff", "2026-12-03T23:50:00Z"),
  run("l13c", 13, "calls", "2026-12-04T15:50:00Z"),
];

describe("jumpRunsToRead", () => {
  it("reads the next week's first and newest save, and per base week its retro save (else its last live one)", () => {
    const plan = jumpRunsToRead(RUNS)!;
    expect(plan.week).toBe(13);
    expect(plan.live.map((r) => r.id)).toEqual(["l13a", "l13c"]);
    expect(plan.base.map((r) => r.id)).toEqual(["r9", "r10", "l11"]);
  });
  it("is null with no live save or no base week", () => {
    expect(jumpRunsToRead([run("r9", 9, "retro", "2026-11-30T17:50:00Z")])).toBeNull();
    expect(jumpRunsToRead([run("l2", 2, "routine", "2026-09-15T12:50:00Z")])).toBeNull();
  });
});

describe("computeModelJumps", () => {
  const plan = jumpRunsToRead(RUNS)!;
  const row = (run_id: string, id: string, fpts: number | null, position = "WR"): JumpRowInput =>
    ({ run_id, sleeper_id: id, name: `P${id}`, position, team: "KC", fpts });
  const rows: JumpRowInput[] = [
    // Up: 8 → 15 (newest save wins over the first).
    row("r9", "up", 8), row("r10", "up", 8), row("l11", "up", 8), row("l13a", "up", 12), row("l13c", "up", 15),
    // Down: 15 → 9.
    row("r9", "down", 15), row("r10", "down", 15), row("l13a", "down", 9),
    // Too small: 10 → 12.5.
    row("r9", "small", 10), row("r10", "small", 10), row("l13a", "small", 12.5),
    // Up to a line under the floor: 3 → 7.
    row("r9", "low", 3), row("r10", "low", 3), row("l13a", "low", 7),
    // One base week only.
    row("l11", "thin", 2), row("l13a", "thin", 15),
    // A 0 line this week (out by a call) is skipped, not a fall.
    row("r9", "zero", 15), row("r10", "zero", 15), row("l13c", "zero", 0),
    // K isn't a model position.
    row("r9", "k", 2, "K"), row("r10", "k", 2, "K"), row("l13a", "k", 12, "K"),
  ];

  it("finds the ups and downs past every bar, biggest change first", () => {
    const jumps = computeModelJumps(plan, rows);
    expect(jumps.map((j) => [j.sleeperId, j.direction])).toEqual([["up", "up"], ["down", "down"]]);
    const up = jumps[0];
    expect(up).toMatchObject({ from: 8, to: 15, delta: 7, week: 13, baseWeeks: [9, 10, 11] });
  });
  it("labels the base weeks", () => {
    expect(baseWeeksLabel([9, 10, 11])).toBe("weeks 9–11");
    expect(baseWeeksLabel([10])).toBe("week 10");
  });
});
