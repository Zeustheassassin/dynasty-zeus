import { describe, it, expect } from "vitest";
import { finalProjections, type SnapshotMeta, type SnapshotRow } from "@/lib/projections/snapshotFinals";

const meta = (id: string, kind: SnapshotMeta["kind"], takenAt: string, sources: Record<string, number>, label = `${kind}:${takenAt}`): SnapshotMeta =>
  ({ id, kind, label, taken_at: takenAt, sources });
const r = (snapshot_id: string, sleeper_id: string, team: string, rec: number, source = "sleeper"): SnapshotRow =>
  ({ snapshot_id, source, sleeper_id, name: sleeper_id, position: "WR", team, fpts: null, stats: { rec } });

// Thursday game (KC) Dec 3 01:15 UTC; Sunday early game (BUF) Dec 6 18:00 UTC.
const KICKOFF: Record<string, number> = { KC: Date.parse("2026-12-04T01:15:00Z"), BUF: Date.parse("2026-12-06T18:00:00Z") };
const kickoffFor = (team: string | null) => (team ? KICKOFF[team] ?? null : null);

describe("finalProjections", () => {
  const snapshots = [
    meta("tue", "routine", "2026-12-01T12:40:00Z", { sleeper: 3 }),
    meta("thu", "pre_kickoff", "2026-12-04T00:40:00Z", { sleeper: 2 }),
    meta("sun", "routine", "2026-12-06T12:40:00Z", { sleeper: 2, espn: 2 }),
    meta("bf", "backfill", "2026-12-09T12:40:00Z", { sleeper: 3 }, "backfill:sleeper"),
  ];
  const rows = [
    r("tue", "kc1", "KC", 1), r("tue", "buf1", "BUF", 1), r("tue", "buf2", "BUF", 1),
    r("thu", "kc1", "KC", 2), r("thu", "buf1", "BUF", 2), // buf2 already dropped by Thursday
    r("sun", "kc1", "KC", 3), r("sun", "buf1", "BUF", 3), r("sun", "buf1", "BUF", 9, "espn"), r("sun", "kc1", "KC", 8, "espn"),
    r("bf", "kc1", "KC", 4), r("bf", "buf1", "BUF", 4), r("bf", "buf2", "BUF", 4),
  ];

  it("takes each player's last save before his own kickoff", () => {
    const { bySource } = finalProjections(snapshots, rows, kickoffFor);
    const sleeper = bySource.get("sleeper")!;
    expect(sleeper.get("kc1")).toMatchObject({ from: "live", takenAt: "2026-12-04T00:40:00Z" });
    expect(sleeper.get("kc1")!.row.stats.rec).toBe(2); // not Sunday's, after his game
    expect(sleeper.get("buf1")!.row.stats.rec).toBe(3);
  });

  it("a player missing from that last save was dropped (no projection), even if the backfill has him", () => {
    // Sunday's save has sleeper rows; buf2 isn't in it.
    const { bySource, counts } = finalProjections(snapshots, rows, kickoffFor);
    expect(bySource.get("sleeper")!.has("buf2")).toBe(false);
    expect(counts.sleeper).toEqual({ live: 2, backfill: 0, dropped: 1 });
  });

  it("falls back to the source's backfill when no save of it came before his kickoff", () => {
    const { bySource, counts } = finalProjections([snapshots[3]], rows.filter((x) => x.snapshot_id === "bf"), kickoffFor);
    expect(bySource.get("sleeper")!.get("buf2")).toMatchObject({ from: "backfill" });
    expect(counts.sleeper).toEqual({ live: 0, backfill: 3, dropped: 0 });
  });

  it("each source on its own saves", () => {
    const { bySource } = finalProjections(snapshots, rows, kickoffFor);
    expect(bySource.get("espn")!.get("buf1")!.row.stats.rec).toBe(9);
    expect(bySource.get("espn")!.has("kc1")).toBe(false); // ESPN's only save came after KC played, no backfill
  });
});
