import { describe, it, expect } from "vitest";
import { alignmentOf, pffPlayerKey, pffRoleIndex, pffTeamKey, type PffRoleRow } from "@/lib/projections/pffRoles";

const row = (over: Partial<PffRoleRow> & Pick<PffRoleRow, "gsis" | "report" | "position" | "stats">): PffRoleRow =>
  ({ season: 2025, week: 3, team: "KC", ...over });

describe("alignmentOf", () => {
  it("reads PFF's spot for the game", () => {
    expect(["SLWR", "SRWR", "LWR", "RWR", "TE-L", "TE-R", "TE", "HB", "FB", "QB", "LT", null].map(alignmentOf))
      .toEqual(["slot", "slot", "wide", "wide", "inline", "inline", "inline", "backfield", "backfield", null, null, null]);
  });
});

describe("pffRoleIndex", () => {
  const rows: PffRoleRow[] = [
    // The center was on for every play: the team's pass / run plays.
    row({ gsis: "C1", report: "offense", position: "C", stats: { snap_counts_total_pass: 40, snap_counts_total_run: 25 } }),
    row({ gsis: null, report: "offense", position: "LG", stats: { snap_counts_total_pass: 38, snap_counts_total_run: 25 } }),
    row({ gsis: "W1", report: "offense", position: "LWR", stats: { snap_counts_pass_route: 36, snap_counts_total_pass: 38, snap_counts_total_run: 12 } }),
    row({ gsis: "W1", report: "receiving", position: "LWR", stats: { slot_snaps: 10, wide_snaps: 28, targets: 9 } }),
    row({ gsis: "W2", report: "offense", position: "SRWR", stats: { snap_counts_pass_route: 20, snap_counts_total_pass: 22 } }),
    row({ gsis: "T1", report: "offense", position: "TE-R", stats: { snap_counts_pass_route: 15, snap_counts_total_pass: 30, snap_counts_total_run: 24 } }),
    // Other reports and other teams' rows don't mix in.
    row({ gsis: "D1", report: "defense", position: "LCB", stats: { snap_counts_total_pass: 70 } }),
    row({ gsis: "X", team: "LV", report: "offense", position: "C", stats: { snap_counts_total_pass: 31, snap_counts_total_run: 30 } }),
  ];
  const idx = pffRoleIndex(rows);

  it("takes the team's plays from the player on the field for the most", () => {
    expect(idx.teams.get(pffTeamKey(2025, 3, "KC"))).toEqual({ pass: 40, run: 25 });
    expect(idx.teams.get(pffTeamKey(2025, 3, "LV"))).toEqual({ pass: 31, run: 30 });
  });

  it("keeps each player's routes and snaps, his alignment counts when targeted and his spot otherwise", () => {
    expect(idx.players.get(pffPlayerKey(2025, 3, "W1"))).toMatchObject({ routes: 36, passSnaps: 38, runSnaps: 12, slot: 10, wide: 28, inline: 0 });
    expect(idx.players.get(pffPlayerKey(2025, 3, "W2"))).toMatchObject({ routes: 20, slot: 1, wide: 0, inline: 0, pffPos: "SRWR" });
    expect(idx.players.get(pffPlayerKey(2025, 3, "T1"))).toMatchObject({ routes: 15, inline: 1 });
    expect(idx.players.has(pffPlayerKey(2025, 3, "D1"))).toBe(false);
  });
});
