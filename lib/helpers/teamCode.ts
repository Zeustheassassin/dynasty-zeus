// NFL team codes in Sleeper's spelling. Shared by the projection sources
// (lib/projections/sourceRows.ts) and the nflverse parsers (lib/nflverse),
// which spell the Rams "LA". Pure, client-safe.

const TEAM_ALIASES: Record<string, string> = { JAC: "JAX", WSH: "WAS", LA: "LAR", OAK: "LV", SD: "LAC", STL: "LAR" };

/** A team code in Sleeper's spelling; null for none or a free agent. */
export const normalizeTeam = (team: string | null | undefined): string | null => {
  if (!team) return null;
  const upper = team.trim().toUpperCase();
  if (!upper || upper === "FA") return null;
  return TEAM_ALIASES[upper] ?? upper;
};
