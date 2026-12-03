// ============================================================
// LeagueSafe links — each league's LeagueSafe page per season, kept in the
// Management Hub (leaguesafe_links, migration 081) over the same four
// calendar years as the Paid columns (getPaymentYears).
//
// Sleeper gives a renewed dynasty league a new league_id every season, so a
// 2029 link saved in 2026 sits under the 2026 league_id. The Management Hub
// reads every season of a league through the league chain
// (lib/leagueChain.ts, hooks/useManagementState.ts), so the link shows under
// the league as it is now and nothing is copied forward.
// ============================================================

/** A pasted link, trimmed: "" clears the season, a bare "leaguesafe.com/…"
 *  gets https://, and anything that isn't an http(s) web address is null, so
 *  a javascript: link can never be saved or rendered as an href. */
export function normalizeLeagueSafeUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return "";
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (!parsed.hostname.includes(".")) return null;
  return parsed.href;
}

/** Seasons in `years` with no LeagueSafe link. */
export function getMissingLeagueSafeYears(links: Record<number, string> | undefined, years: number[]): number[] {
  return years.filter((year) => !links?.[year]);
}
