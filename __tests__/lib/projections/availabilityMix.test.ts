// Tests for projecting over who might sit (prediction model stage 9): base + chance-weighted flips.

import { describe, it, expect } from "vitest";
import { projectWithAvailability, type AvailabilityGame } from "@/lib/projections/availabilityMix";
import type { PlayerProjection, TeamGameToProject } from "@/lib/projections/playerLayer";

/** A stand-in player layer: 10 targets split evenly over whoever suits up (each player's line = his share). */
function evenSplit(games: TeamGameToProject[]): PlayerProjection[] {
  return games.flatMap((g) => g.players.map((p): PlayerProjection => {
    const tgt = 10 / g.players.length;
    return {
      id: p.id, pos: p.pos, stats: { rec_tgt: tgt }, teamTargets: 10,
      shares: { tgt: tgt / 10, carry: 0, db: 0, recTd: tgt / 10, rushTd: 0 },
      gameId: g.gameId, season: g.season, week: g.week, team: g.team, tier: p.tier, rates: [],
    };
  }));
}

const game = (ids: string[]): TeamGameToProject => ({
  gameId: "G", season: 2026, week: 13, team: "KC", players: ids.map((id) => ({ id, pos: "WR" as const, tier: 1 as const })),
});

describe("projectWithAvailability", () => {
  it("is the base when nobody is uncertain", () => {
    let calls = 0;
    const out = projectWithAvailability((g) => { calls++; return evenSplit(g); }, [{ game: game(["A", "B"]), flips: [] }]);
    expect(calls).toBe(1);
    expect(out.lines.map((l) => [l.id, l.stats.rec_tgt])).toEqual([["A", 5], ["B", 5]]);
    expect(out.effects.size).toBe(0);
  });

  it("mixes a teammate's line over one uncertain player (exact: base + chance × the change)", () => {
    // C plays 70%: in the base; his flip (30%) sits him. A / B get 10/3 with him, 5 without.
    const g: AvailabilityGame = { game: game(["A", "B", "C"]), flips: [{ id: "C", chance: 0.3, drop: ["C"], add: [] }] };
    const out = projectWithAvailability(evenSplit, [g]);
    const a = out.lines.find((l) => l.id === "A")!;
    expect(a.stats.rec_tgt).toBeCloseTo(0.7 * (10 / 3) + 0.3 * 5, 10);
    expect(a.shares.tgt).toBeCloseTo(0.7 * (1 / 3) + 0.3 * 0.5, 10);
    // C's own line is given he plays: his flip doesn't move it.
    expect(out.lines.find((l) => l.id === "C")!.stats.rec_tgt).toBeCloseTo(10 / 3, 10);
    expect(out.effects.get("G|KC|A")!.moved).toEqual([expect.objectContaining({ id: "C", chance: 0.3, sits: true })]);
  });

  it("gives a player who suits up only in a flip that flip's line (a likely-out player, a QB's backup)", () => {
    // D plays 30%: out of the base; his flip plays him.
    const g: AvailabilityGame = { game: game(["A", "B"]), flips: [{ id: "D", chance: 0.3, drop: [], add: [{ id: "D", pos: "WR", tier: 2 }] }] };
    const out = projectWithAvailability(evenSplit, [g]);
    expect(out.lines.find((l) => l.id === "D")!.stats.rec_tgt).toBeCloseTo(10 / 3, 10);
    expect(out.lines.find((l) => l.id === "A")!.stats.rec_tgt).toBeCloseTo(0.7 * 5 + 0.3 * (10 / 3), 10);
    expect(out.effects.get("G|KC|A")!.moved[0].sits).toBe(false);
  });

  it("runs one pass per flip round across every offense", () => {
    let calls = 0;
    const games: AvailabilityGame[] = [
      { game: game(["A", "B", "C"]), flips: [{ id: "C", chance: 0.3, drop: ["C"], add: [] }, { id: "B", chance: 0.2, drop: ["B"], add: [] }] },
      { game: { ...game(["X", "Y"]), team: "LV" }, flips: [{ id: "Y", chance: 0.5, drop: ["Y"], add: [] }] },
    ];
    const out = projectWithAvailability((g) => { calls++; return evenSplit(g); }, games);
    expect(calls).toBe(3);
    // A: base 10/3; without C 5 (30%), without B 5 (20%) → 10/3 + 0.5 × (5 − 10/3).
    expect(out.lines.find((l) => l.id === "A")!.stats.rec_tgt).toBeCloseTo(10 / 3 + 0.5 * (5 - 10 / 3), 10);
    expect(out.lines.find((l) => l.id === "X")!.stats.rec_tgt).toBeCloseTo(0.5 * 5 + 0.5 * 10, 10);
  });
});
