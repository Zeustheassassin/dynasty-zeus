import type { SleeperPlayer } from "../../lib/types";

// The Calculator's Position Health panel. The old verdict math that lived here (EVEN_NET_THRESHOLD, the drop cost,
// the star discount) went in stage 26 of the 2026-11-30 Trade Finder rework plan: the verdict is the engine's read
// (lib/helpers/generator/offerCheck.ts), which prices the best piece and a cut player itself.

export function computePosTotals(
  playerIds: string[],
  players: Record<string, SleeperPlayer>,
  calcVal: (id: string) => number,
): Record<string, number> {
  const t: Record<string, number> = { QB: 0, RB: 0, WR: 0, TE: 0 };
  playerIds.forEach((id) => {
    const p = players[id];
    if (p && ["QB", "RB", "WR", "TE"].includes(p.position)) {
      t[p.position] = (t[p.position] || 0) + calcVal(id);
    }
  });
  return t;
}

export function computeLeagueRank(
  allTeamsPos: Record<string, number>[],
  pos: string,
  total: number,
  rosterCount: number,
): number {
  const sorted = allTeamsPos.map((teamPos) => teamPos[pos] || 0).sort((a, b) => b - a);
  let rank = 1;
  for (const val of sorted) {
    if (total >= val) break;
    rank++;
  }
  return Math.min(rank, rosterCount);
}
