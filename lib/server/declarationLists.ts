// ============================================================
// The public declaration lists (SERVER-ONLY)
// ============================================================
// PFN's and Draftanomics' declaration trackers, and the all-star games' own
// rosters (Senior Bowl, Shrine Bowl, Hula Bowl, American Bowl, HBCU Legacy
// Bowl), read and held in Next's Data Cache for six hours, so the sites see a
// few reads a day however often Scouting opens. `fresh` (the tab's Re-check
// now) reads past the cache. The reading and the matching live in
// lib/scouting/declarationLists.ts.
//
// A page that can't be read, or reads as no rows (a redesign, or a page for
// another year), is reported for that list alone; the others still serve, and
// the statuses already saved stay as they are. An all-star game with no roster
// for this draft yet is "pending", not an error: its site may still show last
// year's, which is never read as this year's.
// ============================================================

import {
  HBCU_DATA_URL, LIST_URL, parseAllStarPage, parseDraftanomics, parseHbcu, parsePfn, parseSeniorBowl, parseShrineBowl, rosterPageOf, sitemapPages,
  type AllStarRead, type DeclarationsResponse, type ListRow, type ListSourceRead,
} from "../scouting/declarationLists";
import { LIST_SOURCES, type AllStarGame, type SiteListSource } from "../scouting/collegeStatus";

/** Six hours: declarations come a few a day in December and January. */
export const DECLARATION_REVALIDATE_S = 6 * 3600;
const FETCH_TIMEOUT_MS = 15_000;
const USER_AGENT = "Mozilla/5.0 (compatible; draft-declarations-reader/1.0; reads public declaration lists a few times a day)";

interface Got { status: number; ok: boolean; text: string; readAt: string | null }
type Get = (url: string, accept?: string) => Promise<Got>;

/** What one source's reader gives: its rows, or why none yet; `url` = the page shown for it when not the usual. */
interface SourceRead { rows: ListRow[]; readAt: string | null; pending?: string | null; players?: number; url?: string }

class ReadError extends Error {
  constructor(message: string, readonly readAt: string | null = null) { super(message); }
}

const htmlList = (url: string, parse: (html: string, cycle: number) => ListRow[]) => async (get: Get, cycle: number): Promise<SourceRead> => {
  const r = await get(url);
  if (!r.ok) throw new ReadError(`the site answered ${r.status}`, r.readAt);
  return { rows: parse(r.text, cycle), readAt: r.readAt };
};

const fromAllStar = (a: AllStarRead, readAt: string | null, url?: string): SourceRead =>
  ({ rows: a.rows, readAt, pending: a.pending, players: a.players, ...(url ? { url } : {}) });

/**
 * A game whose site has no fixed roster page: its sitemap's roster page for `cycle` (rosterPageOf), read when its
 * address or heading says `cycle`. No such page yet is pending.
 */
const sitemapGame = (source: SiteListSource, game: AllStarGame, sitemap: string) => async (get: Get, cycle: number): Promise<SourceRead> => {
  const sm = await get(sitemap, "application/xml,text/xml");
  if (!sm.ok) throw new ReadError(`its site map answered ${sm.status}`, sm.readAt);
  const page = rosterPageOf(sitemapPages(sm.text), cycle);
  if (!page) return { rows: [], readAt: sm.readAt, pending: `no ${cycle} roster page on the site yet` };
  const r = await get(page.url);
  if (!r.ok) throw new ReadError(`its roster page (${page.url}) answered ${r.status}`, r.readAt);
  const a = parseAllStarPage(r.text, cycle, source, game, page.url, page.yearInPath);
  if (!a) throw new ReadError(`a ${cycle} roster page is up (${page.url}) but no names could be read from it`, r.readAt);
  return fromAllStar(a, r.readAt, page.url);
};

const READ: Record<SiteListSource, (get: Get, cycle: number) => Promise<SourceRead>> = {
  pfn: htmlList(LIST_URL.pfn, parsePfn),
  draftanomics: htmlList(LIST_URL.draftanomics, parseDraftanomics),
  seniorbowl: htmlList(LIST_URL.seniorbowl, parseSeniorBowl),
  shrine: async (get, cycle) => {
    const r = await get(LIST_URL.shrine);
    if (!r.ok) throw new ReadError(`the site answered ${r.status}`, r.readAt);
    return fromAllStar(parseShrineBowl(r.text, cycle), r.readAt);
  },
  hula: sitemapGame("hula", "hula", "https://www.hulabowl.com/sitemap.xml"),
  american: sitemapGame("american", "american", "https://theamericanbowl.com/sitemap.website.xml"),
  hbcu: async (get, cycle) => {
    const r = await get(HBCU_DATA_URL(cycle), "application/json");
    if (!r.ok) throw new ReadError(`its player data answered ${r.status}`, r.readAt);
    let json: unknown;
    try { json = JSON.parse(r.text); } catch { throw new ReadError("its player data isn't JSON any more", r.readAt); }
    return fromAllStar(parseHbcu(json, cycle), r.readAt);
  },
};

async function readOne(source: SiteListSource, cycle: number, get: Get): Promise<{ read: ListSourceRead; rows: ListRow[] }> {
  const url = LIST_URL[source];
  const fail = (error: string, readAt: string | null = null) => ({ read: { source, url, ok: false, rows: 0, error, readAt }, rows: [] });
  try {
    const r = await READ[source](get, cycle);
    const shown = r.url ?? url;
    // An all-star game: no roster yet, or a roster with no QB / RB / WR / TE on it, is no error.
    if (r.rows.length === 0 && !r.pending && !r.players) return fail(`no ${cycle} players read from the page (it may have changed, or not list ${cycle} yet)`, r.readAt);
    return {
      read: {
        source, url: shown, ok: true, rows: r.rows.length, error: null, readAt: r.readAt,
        ...(r.pending ? { pending: r.pending } : {}), ...(r.players != null ? { players: r.players } : {}),
      },
      rows: r.rows,
    };
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e), e instanceof ReadError ? e.readAt : null);
  }
}

/** Every list's QB / RB / WR / TE / ATH rows for the `cycle` draft, each list's read reported apart. */
export async function readDeclarationLists(cycle: number, opts: { fresh?: boolean } = {}, fetchFn: typeof fetch = fetch): Promise<DeclarationsResponse> {
  const fresh = opts.fresh === true;
  const get: Get = async (url, accept = "text/html") => {
    const res = await fetchFn(url, {
      headers: { "User-Agent": USER_AGENT, Accept: accept },
      ...(fresh ? { cache: "no-store" as const } : { next: { revalidate: DECLARATION_REVALIDATE_S } }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    const date = res.headers.get("date");
    const readAt = date && Number.isFinite(Date.parse(date)) ? new Date(date).toISOString() : null;
    return { status: res.status, ok: res.ok, text: res.ok ? await res.text() : "", readAt };
  };
  const all = await Promise.all(LIST_SOURCES.map((s) => readOne(s, cycle, get)));
  return { cycle, rows: all.flatMap((a) => a.rows), sources: all.map((a) => a.read) };
}
