// ============================================================
// Compensatory picks: OverTheCap's table for one draft (SERVER-ONLY). One
// POST to its admin-ajax endpoint (the page loads its tables the same way),
// read inside the contract situation's cache, so at most as often as that
// refreshes. The parsing: lib/nflCompPicks.ts.
// ============================================================

import { parseCompPicks, type CompPick } from "../nflCompPicks";

const URL = "https://overthecap.com/wp-admin/admin-ajax.php";
const FETCH_TIMEOUT_MS = 15_000;

/** The draft's comp picks as OverTheCap projects them; [] when it lists none for that year. Throws on a failed read. */
export async function fetchCompPicks(year: number, fetchFn: typeof fetch = fetch): Promise<CompPick[]> {
  const res = await fetchFn(URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", Accept: "text/html" },
    body: new URLSearchParams({ action: "get_compensatory_picks", season: String(year) }).toString(),
    cache: "no-store",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`OverTheCap answered ${res.status} for the ${year} compensatory picks`);
  return parseCompPicks(await res.text());
}
