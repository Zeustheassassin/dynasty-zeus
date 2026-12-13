// ============================================================
// The public declaration lists (SERVER-ONLY)
// ============================================================
// PFN's and Draftanomics' declaration trackers and the Senior Bowl's accepted
// invites, read as pages and held in Next's Data Cache for six hours, so the
// sites see a few reads a day however often Scouting opens. `fresh` (the
// tab's Re-check now) reads past the cache. The reading and the matching live
// in lib/scouting/declarationLists.ts.
//
// A page that can't be read, or reads as no rows (a redesign, or a page for
// another year), is reported for that list alone; the others still serve, and
// the statuses already saved stay as they are.
// ============================================================

import {
  LIST_URL, parseDraftanomics, parsePfn, parseSeniorBowl,
  type DeclarationsResponse, type ListRow, type ListSourceRead,
} from "../scouting/declarationLists";
import { LIST_SOURCES, type ListSource } from "../scouting/collegeStatus";

/** Six hours: declarations come a few a day in December and January. */
export const DECLARATION_REVALIDATE_S = 6 * 3600;
const FETCH_TIMEOUT_MS = 15_000;
const USER_AGENT = "Mozilla/5.0 (compatible; draft-declarations-reader/1.0; reads public declaration lists a few times a day)";

const PARSE: Record<ListSource, (html: string, cycle: number) => ListRow[]> = {
  pfn: parsePfn,
  draftanomics: parseDraftanomics,
  seniorbowl: parseSeniorBowl,
};

async function readOne(source: ListSource, cycle: number, fresh: boolean, fetchFn: typeof fetch): Promise<{ read: ListSourceRead; rows: ListRow[] }> {
  const url = LIST_URL[source];
  const fail = (error: string, readAt: string | null = null) => ({ read: { source, url, ok: false, rows: 0, error, readAt }, rows: [] });
  try {
    const res = await fetchFn(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "text/html" },
      ...(fresh ? { cache: "no-store" as const } : { next: { revalidate: DECLARATION_REVALIDATE_S } }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    const date = res.headers.get("date");
    const readAt = date && Number.isFinite(Date.parse(date)) ? new Date(date).toISOString() : null;
    if (!res.ok) return fail(`the site answered ${res.status}`, readAt);
    const rows = PARSE[source](await res.text(), cycle);
    if (rows.length === 0) return fail(`no ${cycle} players read from the page (it may have changed, or not list ${cycle} yet)`, readAt);
    return { read: { source, url, ok: true, rows: rows.length, error: null, readAt }, rows };
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
}

/** Every list's QB / RB / WR / TE / ATH rows for the `cycle` draft, each list's read reported apart. */
export async function readDeclarationLists(cycle: number, opts: { fresh?: boolean } = {}, fetchFn: typeof fetch = fetch): Promise<DeclarationsResponse> {
  const all = await Promise.all(LIST_SOURCES.map((s) => readOne(s, cycle, opts.fresh === true, fetchFn)));
  return { cycle, rows: all.flatMap((a) => a.rows), sources: all.map((a) => a.read) };
}
