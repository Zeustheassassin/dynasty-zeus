// Which third of the charted pool a value falls in, for the route charts' colours
// (the Charts tab's radars and the shared player page, lib/scouting/sharedPlayerBuild.ts).
// Pure, so the shared page's builder reads the same rule without a component.

export type RadarTier = "top" | "mid" | "bot" | "none";

/** Under this many comparables a value has no tier (grey), not a misleading one. */
export const RADAR_MIN_DIST_SIZE = 5;

/** `value` against `dist`, the same number for every charted prospect with enough of a sample (his own included). */
export function computeRadarTier(value: number, dist: number[]): RadarTier {
  if (dist.length < RADAR_MIN_DIST_SIZE) return "none";
  const sorted = [...dist].sort((a, b) => a - b);
  const n = sorted.length;
  const lo = sorted[Math.floor(n / 3)];
  const hi = sorted[Math.floor((n * 2) / 3)];
  if (value >= hi) return "top";
  if (value >= lo) return "mid";
  return "bot";
}
