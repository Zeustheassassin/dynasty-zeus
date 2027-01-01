// ============================================================
// Declared / Returning and all-star invites from the public trackers — pure, client-safe.
// ============================================================
// The 2026-12-12 follow-up to stage W2 (the user's ask: "if a player declares
// or accepts a Senior Bowl / Shrine Bowl invite ... we really should be paying
// attention to who is actually declared"). Three public lists, read on the
// server (lib/server/declarationLists.ts, /api/scouting/declarations):
//   pfn           PFN's 2027 NFL Draft Declarations tracker: Declared,
//                 Returning and All-Star Invite (Senior Bowl, Shrine Bowl),
//                 each with the day and the announcement it links to. Read
//                 from the player records the page carries in its Next.js
//                 payload (the table is drawn from them).
//   draftanomics  Draftanomics' declarations tracker: Declared and Returning
//                 (an opt-out from a bowl is not a status here), from the
//                 same kind of payload.
//   seniorbowl    The Senior Bowl's own Accepted Invites table: name, school,
//                 position, no day.
//   shrine        The Shrine Bowl's own Player Acceptances table (shrinersbowl.com).
//   hula          The Hula Bowl's athletes page for the year (/2027-athletes).
//   american      The American Bowl's roster page, once its site has one.
//   hbcu          The HBCU Legacy Bowl's players (the data its Players page
//                 draws), each with the year of the game he plays in.
// Only QB / RB / WR / TE (and ATH, which can be one of them) are kept.
//
// A game's site keeps last year's roster up until it posts this year's (the
// user, 12/16: "some of it still might be the 2026 roster"), so a roster is
// read only when the page itself says it is this draft's: a heading with the
// year (Shrine Bowl, American Bowl), the year in the page's address (Hula
// Bowl), or each player's year (HBCU Legacy Bowl). Anything else is "no
// roster for this year yet" (pending), never an older year's players.
//
// A player on two lists is one ListPlayer (the same name and position, the
// same school or one list without a school). When the lists disagree on
// Declared against Returning nothing is filled: the user decides.
//
// Matching (planLists) is the portal's (collegeStatus.ts planPortal): his
// name, his position and his school is sure and fills by itself; a near name
// at his school and position, or his name elsewhere, waits for This is him /
// Not him. A status set by hand is never changed; a portal transfer is never
// changed (a list's Declared against it is shown). The all-star invite is
// kept beside the status. A player who declared or took an invite and is on
// none of the user's lists is offered to be added (newPlayers), never added
// by itself: the user keeps some names off his lists on purpose.
// ============================================================

import { nameKey, pairWhyKeys, type PairWhy } from "./draftNameCheck";
import { schoolKey } from "./fortyFill";
import { lookupConference } from "./schoolConferences";
import {
  ALL_STAR_LABEL, ALL_STAR_RANK, DAY_RE, LIST_SOURCE_LABEL, PASTED_SOURCE, SKILL, WHY_RANK,
  deaccent, firstNamesRelated, httpUrl, readCollegeStatus, sameSchool, sameStatus, saved, schoolId, sameSchoolId, shownAllStar, shownStatus, squash,
  type AllStarGame, type AllStarInvite, type CollegeStatus, type ListSource, type SiteListSource, type StatusProspect, type StatusWrite,
} from "./collegeStatus";
import { pastedInviteKey, type PastedInvite } from "./allStarGames";

export type ListStatus = "declared" | "returning";

/** One player as one list gives him. */
export interface ListRow {
  source: ListSource;
  name: string;
  /** QB, RB, WR, TE or ATH. */
  position: string;
  school: string | null;
  status: ListStatus | null;
  allStar: AllStarGame | null;
  /** The day announced, YYYY-MM-DD; null = not given. */
  on: string | null;
  /** The announcement the list links to. */
  link: string | null;
  /** The list's own words ("Declaring after junior season"). */
  note: string | null;
}

/** How one list's read went. */
export interface ListSourceRead {
  source: SiteListSource;
  url: string;
  ok: boolean;
  /** Its QB / RB / WR / TE / ATH rows. */
  rows: number;
  error: string | null;
  /** Read fine, but no roster for this draft is posted yet (an all-star game's site): why, in a few words. */
  pending?: string | null;
  /** An all-star game's site: every player on this year's roster, any position. */
  players?: number;
  /** When the copy served was read from the site (its Date header), ISO; null = unknown. */
  readAt: string | null;
}

/** POST /api/scouting/declarations' answer. */
export interface DeclarationsResponse {
  cycle: number;
  rows: ListRow[];
  sources: ListSourceRead[];
}

export const LIST_URL: Record<SiteListSource, string> = {
  pfn: "https://www.profootballnetwork.com/nfl-draft-hq/draft-declarations",
  draftanomics: "https://draftanomics.com/declarations",
  seniorbowl: "https://www.seniorbowl.com/accepted-invites/",
  shrine: "https://shrinersbowl.com/roster/",
  hula: "https://www.hulabowl.com/",
  american: "https://theamericanbowl.com/",
  hbcu: "https://www.hbculegacybowl.com/players",
};

const LIST_POSITIONS: ReadonlySet<string> = new Set(["QB", "RB", "WR", "TE", "ATH"]);
const POSITION_ALIAS: Record<string, string> = { HB: "RB", TB: "RB" };
const listPosition = (v: unknown): string | null => {
  const p = typeof v === "string" ? v.trim().toUpperCase() : "";
  const pos = POSITION_ALIAS[p] ?? p;
  return LIST_POSITIONS.has(pos) ? pos : null;
};
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const day = (v: unknown): string | null => { const d = str(v)?.slice(0, 10) ?? null; return d && DAY_RE.test(d) ? d : null; };

// ── Reading the pages ───────────────────────────────────────

/** A Next.js page's flight payload: its self.__next_f.push([1, "..."]) strings, decoded and joined. */
export function nextPayload(html: string): string {
  const out: string[] = [];
  const re = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    try { out.push(JSON.parse(m[1]) as string); } catch { /* a chunk that isn't a plain string */ }
  }
  return out.join("");
}

/** Every JSON object in `s` that starts with `marker` (e.g. '{"id":"'), parsed; the ones that don't parse are skipped. */
export function jsonObjectsAt(s: string, marker: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (let i = s.indexOf(marker); i >= 0; i = s.indexOf(marker, i + 1)) {
    let depth = 0, inStr = false, end = -1;
    for (let j = i; j < s.length; j++) {
      const c = s[j];
      if (inStr) {
        if (c === "\\") j++;
        else if (c === "\"") inStr = false;
      } else if (c === "\"") inStr = true;
      else if (c === "{") depth++;
      else if (c === "}") { depth--; if (depth === 0) { end = j; break; } }
    }
    if (end < 0) break;
    try {
      const o = JSON.parse(s.slice(i, end + 1)) as unknown;
      if (o && typeof o === "object" && !Array.isArray(o)) out.push(o as Record<string, unknown>);
    } catch { /* not JSON */ }
  }
  return out;
}

/** "Accepted Shrine Bowl Invite" → shrine. The high-school All-American Bowl is no American Bowl. */
export function allStarGameOf(text: string | null): AllStarGame {
  if (!text) return "other";
  if (/shrine|east[- ]west/i.test(text)) return "shrine";
  if (/hbcu|legacy bowl/i.test(text)) return "hbcu";
  if (/hula/i.test(text)) return "hula";
  if (/(?<!all[- ])american bowl/i.test(text)) return "american";
  if (/senior|sr\.? bowl/i.test(text)) return "senior";
  return "other";
}

/** The page is the one for `cycle`'s draft. */
const isCyclePage = (html: string, cycle: number, re: RegExp) => re.test(html) && html.includes(String(cycle));

/** PFN's declarations tracker. Empty when the page isn't the `cycle` draft's. */
export function parsePfn(html: string, cycle: number): ListRow[] {
  if (!isCyclePage(html, cycle, new RegExp(`${cycle} NFL Draft Declarations`, "i"))) return [];
  const byId = new Map<string, ListRow>();
  for (const o of jsonObjectsAt(nextPayload(html), "{\"id\":\"")) {
    const name = str(o.name), position = listPosition(o.position), st = str(o.status);
    if (!name || !position || (st !== "declared" && st !== "returning" && st !== "allstar")) continue;
    const note = str(o.reason);
    byId.set(String(o.id), {
      source: "pfn", name, position, school: str(o.school),
      status: st === "allstar" ? null : st, allStar: st === "allstar" ? allStarGameOf(note) : null,
      on: day(o.date), link: httpUrl(o.link), note,
    });
  }
  return [...byId.values()];
}

/** Draftanomics' declarations tracker: a player's latest Declared or Returning. */
export function parseDraftanomics(html: string, cycle: number): ListRow[] {
  if (!isCyclePage(html, cycle, new RegExp(`${cycle} NFL Draft Declarations`, "i"))) return [];
  const byId = new Map<string, ListRow>();
  for (const o of jsonObjectsAt(nextPayload(html), "{\"player_id\":\"")) {
    const id = String(o.player_id);
    const year = /^UPCOMING_(\d{4})_/.exec(id)?.[1];
    if (year && Number(year) !== cycle) continue;
    const name = str(o.name), position = listPosition(o.position);
    if (!name || !position || !Array.isArray(o.statuses)) continue;
    let best: ListRow | null = null;
    for (const raw of o.statuses as unknown[]) {
      if (!raw || typeof raw !== "object") continue;
      const s = raw as Record<string, unknown>;
      if (s.status !== "declared" && s.status !== "returning") continue;
      const sources = Array.isArray(s.sources) ? s.sources as Record<string, unknown>[] : [];
      const row: ListRow = {
        source: "draftanomics", name, position, school: str(o.school), status: s.status, allStar: null,
        on: day(s.announced_at), link: httpUrl(sources[0]?.url), note: str(s.sentence) ?? str(s.label),
      };
      if (!best || (row.on ?? "") >= (best.on ?? "")) best = row;
    }
    if (best) byId.set(id, best);
  }
  return [...byId.values()];
}

const ENTITIES: Record<string, string> = { amp: "&", quot: "\"", apos: "'", lt: "<", gt: ">", nbsp: " " };
const decode = (s: string) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
  .replace(/&([a-z]+);/gi, (m, n: string) => ENTITIES[n.toLowerCase()] ?? m);
const cellText = (s: string) => decode(s.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

/** "SATEGNA III" → "Sategna III", "COLEMAN-WILLIAMS" → "Coleman-Williams". */
export function titleCaseName(s: string): string {
  return s.trim().split(/\s+/).map((w) => {
    if (/^(ii|iii|iv|v|vi)$/i.test(w)) return w.toUpperCase();
    if (/^(jr|sr)\.?$/i.test(w)) return `${w[0].toUpperCase()}${w.slice(1).toLowerCase().replace(/\.?$/, ".")}`;
    return w.toLowerCase().replace(/(^|[-'’])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase());
  }).join(" ");
}

/** The Senior Bowl's Accepted Invites table. Empty when the page isn't the `cycle` game's. */
export function parseSeniorBowl(html: string, cycle: number): ListRow[] {
  if (!new RegExp(`${cycle}\\s+Accepted Invites`, "i").test(html)) return [];
  const start = html.search(/id=["']playersTable["']/);
  if (start < 0) return [];
  const end = html.indexOf("</table>", start);
  const table = html.slice(start, end < 0 ? undefined : end);
  const out: ListRow[] = [];
  const seen = new Set<string>();
  for (const tr of table.split(/<tr[\s>]/i).slice(1)) {
    const cells = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => cellText(m[1]));
    if (cells.length < 4) continue;
    const position = listPosition(cells[cells.length - 1]);
    const [school, first, last] = cells;
    if (!position || !first || !last) continue;
    const name = titleCaseName(`${first} ${last}`);
    const k = `${squash(name)}|${position}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ source: "seniorbowl", name, position, school: school || null, status: null, allStar: "senior", on: null, link: LIST_URL.seniorbowl, note: "Accepted Senior Bowl invite" });
  }
  return out;
}

// ── The other all-star games' own sites ─────────────────────

/** What a game's site gave: its QB / RB / WR / TE / ATH rows, all its players this year, and why none yet. */
export interface AllStarRead {
  rows: ListRow[];
  /** Every player on this year's roster, any position. */
  players: number;
  /** No roster for this draft posted yet (not an error): why. */
  pending: string | null;
}
const pendingRead = (why: string): AllStarRead => ({ rows: [], players: 0, pending: why });

const ROSTER_WORD = /roster|athlete|invite|accept|player|participant/i;
const ROSTER_PATH = /roster|athlete|invite|accept|player|participant/i;
/** Pages that list players but aren't this game's roster. */
const NOT_ROSTER_PATH = /watch-?list|histor|past|alumni|all-century|hall-of-fame|nfl-draft|udfa|selection|registration|award/i;

/**
 * The page says it is the `cycle` game's roster: a heading (h1–h4) with the year and a roster word ("2027 Team
 * Rosters", "2027 Accepted Invites"). A heading that names the year alone (the game's date) isn't enough.
 */
export function saysCycleRoster(html: string, cycle: number): boolean {
  for (const m of html.matchAll(/<h([1-4])[^>]*>([\s\S]*?)<\/h\1>/gi)) {
    const t = cellText(m[2]);
    if (new RegExp(`\\b${cycle}\\b`).test(t) && ROSTER_WORD.test(t)) return true;
  }
  return false;
}

/** A sitemap's pages. */
export const sitemapPages = (xml: string): string[] => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => decode(m[1]));

/**
 * The roster page for `cycle` among a site's pages: a roster-like address (not a watch list, past rosters, or
 * the like). One whose address has `cycle` wins; one with another year in it is last year's (or older) and is
 * skipped; one with no year is offered with `yearInPath` false, to be read only if its heading says `cycle`.
 */
export function rosterPageOf(pages: readonly string[], cycle: number): { url: string; yearInPath: boolean } | null {
  let plain: string | null = null;
  for (const url of pages) {
    let path: string;
    try { path = decodeURIComponent(new URL(url).pathname); } catch { continue; }
    if (!ROSTER_PATH.test(path) || NOT_ROSTER_PATH.test(path)) continue;
    const years: string[] = path.match(/\b20\d\d\b/g) ?? [];
    if (years.includes(String(cycle))) return { url, yearInPath: true };
    if (years.length === 0 && plain == null) plain = url;
  }
  return plain ? { url: plain, yearInPath: false } : null;
}

const HEADER_NAME = /^(player|name|player name|full name|athlete)$/i;
const HEADER_FIRST = /^first( name)?$/i;
const HEADER_LAST = /^last( name)?$/i;
const HEADER_POS = /^(pos|pos\.|position)$/i;
const HEADER_SCHOOL = /^(college|school|university|team|college\/university)$/i;
/** "KEVIN" → "Kevin"; a name already in its own case stays. */
const ownCase = (s: string) => (s === s.toUpperCase() ? titleCaseName(s) : s.trim());

/**
 * Every player in the page's tables that have a position column and a name (or first and last name) column,
 * found by their header row, as `game` invites. `players` counts every position.
 */
export function rosterTableRows(html: string, source: ListSource, game: AllStarGame, link: string): { rows: ListRow[]; players: number } {
  const rows: ListRow[] = [];
  const seen = new Set<string>();
  let players = 0;
  for (const tm of html.matchAll(/<table[\s>][\s\S]*?<\/table>/gi)) {
    const trs = tm[0].split(/<tr[\s>]/i).slice(1).map((tr) => [...tr.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) => cellText(m[1])));
    const head = trs.findIndex((cells) => cells.some((c) => HEADER_POS.test(c)));
    if (head < 0) continue;
    const h = trs[head];
    const col = (re: RegExp) => h.findIndex((c) => re.test(c));
    const pos = col(HEADER_POS), nm = col(HEADER_NAME), first = col(HEADER_FIRST), last = col(HEADER_LAST), school = col(HEADER_SCHOOL);
    if (nm < 0 && (first < 0 || last < 0)) continue;
    for (const cells of trs.slice(head + 1)) {
      if (cells.length < h.length) continue;
      const name = ownCase(nm >= 0 ? cells[nm] : `${cells[first]} ${cells[last]}`).replace(/\s+/g, " ");
      if (!squash(name)) continue;
      players++;
      const position = listPosition(cells[pos]);
      if (!position) continue;
      const k = `${squash(name)}|${position}`;
      if (seen.has(k)) continue;
      seen.add(k);
      rows.push({
        source, name, position, school: school >= 0 ? cells[school] || null : null, status: null, allStar: game, on: null,
        link, note: `Accepted ${ALL_STAR_LABEL[game]} invite`,
      });
    }
  }
  return { rows, players };
}

/** The Shrine Bowl's roster page: its Player Acceptances table, while the page's heading says `cycle`. */
export function parseShrineBowl(html: string, cycle: number): AllStarRead {
  if (!saysCycleRoster(html, cycle)) return pendingRead(`the roster page doesn't show ${cycle} yet`);
  const { rows, players } = rosterTableRows(html, "shrine", "shrine", LIST_URL.shrine);
  return { rows, players, pending: players === 0 ? `no ${cycle} acceptances posted yet` : null };
}

/**
 * A roster page found on a game's site (rosterPageOf): read when its address or a heading says `cycle`, else
 * taken for last year's. `null` = it says `cycle` but no player could be read from it (pictures, or a layout
 * this doesn't know): an error to show, with the page to look at.
 */
export function parseAllStarPage(html: string, cycle: number, source: ListSource, game: AllStarGame, url: string, yearInPath: boolean): AllStarRead | null {
  if (!yearInPath && !saysCycleRoster(html, cycle)) return pendingRead(`its roster page doesn't say ${cycle}, so it may be last year's`);
  const { rows, players } = rosterTableRows(html, source, game, url);
  return players === 0 ? null : { rows, players, pending: null };
}

/** The HBCU Legacy Bowl's player records (its site's own data), this year's only. */
export const HBCU_DATA_URL = (cycle: number) =>
  "https://0txu2qow.apicdn.sanity.io/v2023-05-03/data/query/production?query="
  + encodeURIComponent("*[_type == \"player\" && year == $year]{first_name, name, position, school_name, year, _createdAt}")
  + `&${encodeURIComponent("$year")}=${encodeURIComponent(JSON.stringify(String(cycle)))}`;

/** The HBCU Legacy Bowl's records: `name` is his last name; `year` is the game's (the draft's). */
export function parseHbcu(json: unknown, cycle: number): AllStarRead {
  const result = json && typeof json === "object" ? (json as { result?: unknown }).result : null;
  if (!Array.isArray(result)) return pendingRead("its player data didn't read");
  const rows: ListRow[] = [];
  const seen = new Set<string>();
  let players = 0;
  for (const raw of result) {
    if (!raw || typeof raw !== "object") continue;
    const o = raw as Record<string, unknown>;
    if (String(o.year ?? "").trim() !== String(cycle)) continue;
    const name = ownCase(`${str(o.first_name) ?? ""} ${str(o.name) ?? ""}`).replace(/\s+/g, " ").trim();
    if (!squash(name)) continue;
    players++;
    const position = listPosition(o.position);
    if (!position) continue;
    const k = `${squash(name)}|${position}`;
    if (seen.has(k)) continue;
    seen.add(k);
    rows.push({
      source: "hbcu", name, position, school: str(o.school_name), status: null, allStar: "hbcu", on: day(o._createdAt),
      link: LIST_URL.hbcu, note: "Selected for the HBCU Legacy Bowl",
    });
  }
  return { rows, players, pending: players === 0 ? `no ${cycle} players named on the site yet` : null };
}

// ── One player across the lists ─────────────────────────────

export interface ListPlayer {
  /** "list:" + name | school | position, squashed: one a player. */
  key: string;
  name: string;
  position: string;
  school: string | null;
  /** What the lists say; null when none says Declared or Returning, or when they disagree (`conflict`). */
  status: ListStatus | null;
  conflict: boolean;
  /** The earliest day a list gives for the status. */
  statusOn: string | null;
  statusSrc: ListSource[];
  /** The announcement of the status (PFN's first). */
  link: string | null;
  allStar: AllStarGame | null;
  allStarOn: string | null;
  allStarSrc: ListSource[];
  rows: ListRow[];
}

const SOURCE_ORDER: Record<ListSource, number> = { pfn: 0, draftanomics: 1, seniorbowl: 2, shrine: 3, american: 4, hula: 5, hbcu: 6, pasted: 7 };
const minDay = (days: (string | null)[]) => days.filter((d): d is string => d != null).sort()[0] ?? null;
const uniqSources = (rows: ListRow[]) => [...new Set(rows.map((r) => r.source))].sort((a, b) => SOURCE_ORDER[a] - SOURCE_ORDER[b]);

export const listPlayerKey = (name: string, school: string | null, position: string) =>
  `list:${squash(name)}|${school ? schoolKey(deaccent(school)) : ""}|${position.toLowerCase()}`;

/** The lists' rows as players: the same name and position, and the same school (or one without), are one. */
export function mergeListRows(rows: readonly ListRow[]): ListPlayer[] {
  const groups = new Map<string, ListRow[][]>();
  for (const r of [...rows].sort((a, b) => SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source])) {
    const k = `${squash(r.name)}|${r.position}`;
    if (!squash(r.name)) continue;
    const clusters = groups.get(k) ?? [];
    const home = clusters.find((c) => c.some((x) => !x.school || !r.school || sameSchool(x.school, r.school)));
    if (home) home.push(r); else clusters.push([r]);
    groups.set(k, clusters);
  }
  const out: ListPlayer[] = [];
  for (const clusters of groups.values()) {
    for (const c of clusters) {
      const first = c.find((r) => r.school) ?? c[0];
      const said = c.filter((r) => r.status);
      const kinds = new Set(said.map((r) => r.status));
      const conflict = kinds.size > 1;
      const status = kinds.size === 1 ? [...kinds][0] : null;
      // In two games: the more important one is his for the record (ALL_STAR_RANK), with its own day and lists.
      const invited = c.filter((r) => r.allStar);
      const game = invited.map((r) => r.allStar!).sort((a, b) => ALL_STAR_RANK[a] - ALL_STAR_RANK[b])[0] ?? null;
      const stars = invited.filter((r) => r.allStar === game);
      out.push({
        key: listPlayerKey(first.name, first.school, first.position),
        name: first.name, position: first.position, school: first.school,
        status, conflict,
        statusOn: status ? minDay(said.map((r) => r.on)) : null,
        statusSrc: uniqSources(said),
        link: said.find((r) => r.link)?.link ?? null,
        allStar: game, allStarOn: game ? minDay(stars.map((r) => r.on)) : null, allStarSrc: uniqSources(stars),
        rows: c,
      });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** What a player's line on the lists says: "Declared Dec 12 (PFN, Draftanomics) · Senior Bowl". */
export function listPlayerText(pl: ListPlayer): string {
  const st = pl.conflict
    ? `the lists disagree (${pl.rows.filter((r) => r.status).map((r) => `${LIST_SOURCE_LABEL[r.source]}: ${r.status === "declared" ? "Declared" : "Returning"}`).join(", ")})`
    : pl.status ? `${pl.status === "declared" ? "Declared" : "Returning"}${pl.statusOn ? ` ${shortDay(pl.statusOn)}` : ""} (${pl.statusSrc.map((s) => LIST_SOURCE_LABEL[s]).join(", ")})` : null;
  const star = pl.allStar ? `${ALL_STAR_LABEL[pl.allStar]} invite${pl.allStarOn ? ` ${shortDay(pl.allStarOn)}` : ""}` : null;
  return [`${pl.name} ${pl.position}`, pl.school ?? "no school", st, star].filter(Boolean).join(" · ");
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const shortDay = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;

// ── Matching the lists to the prospects ─────────────────────

export interface ListCandidate {
  player: ListPlayer;
  why: PairWhy;
  /** His school (or a transfer's new school) is the list's. */
  sameSchool: boolean;
  samePosition: boolean;
  sure: boolean;
}

/**
 * filled = his status or invite is the lists'; pick = the user decides who he is; differs = his status (set by
 * hand, or a portal transfer) and the lists' disagree; conflict = the lists disagree with each other about him.
 */
export type ListState = "filled" | "pick" | "differs" | "conflict";

export interface ListMatchRow {
  prospect: StatusProspect;
  state: ListState;
  player: ListPlayer | null;
  candidates: ListCandidate[];
}

export interface ListPlan {
  cycle: number;
  rows: ListMatchRow[];
  writes: StatusWrite[];
  counts: Record<ListState, number>;
  /** Players who declared or took an all-star invite and answer to nobody on the lists: offered to be added. */
  newPlayers: ListPlayer[];
  /** QB / RB / WR / TE / ATH players on the lists. */
  listed: number;
}

/** The status a list player gives. */
export function listStatus(pl: ListPlayer, cycle: number): CollegeStatus | null {
  if (!pl.status || pl.conflict) return null;
  return {
    status: pl.status, cycle, on: pl.statusOn, by: "list", key: pl.key,
    ...(pl.statusSrc.length ? { src: pl.statusSrc } : {}), ...(pl.link ? { link: pl.link } : {}),
  };
}

/** The all-star invite a list player gives. */
export function listAllStar(pl: ListPlayer, cycle: number): AllStarInvite | null {
  return pl.allStar ? { game: pl.allStar, cycle, key: pl.key, on: pl.allStarOn, ...(pl.allStarSrc.length ? { src: pl.allStarSrc } : {}) } : null;
}

const sameAllStar = (a: AllStarInvite | null | undefined, b: AllStarInvite | null | undefined) =>
  (a ?? null) === (b ?? null) || (!!a && !!b && a.game === b.game && a.cycle === b.cycle && a.key === b.key && a.on === b.on
    && (a.src ?? []).join() === (b.src ?? []).join());

/**
 * The invite to keep when the lists give `next` and `stored` is saved: the lists', unless the saved one is this
 * draft's and a more important game (a Senior Bowl invite isn't replaced by a Hula Bowl one because the Senior
 * Bowl's page didn't read this time, or because only a pasted list names him).
 */
export function invitePick(stored: AllStarInvite | null | undefined, next: AllStarInvite | null, cycle: number): AllStarInvite | null {
  if (!next) return stored ?? null;
  const pastedOnly = !!next.src?.length && next.src.every((s) => s === PASTED_SOURCE);
  return pastedOnly && stored && stored.cycle === cycle && ALL_STAR_RANK[stored.game] < ALL_STAR_RANK[next.game] ? stored : next;
}

// ── Invites the user pasted ─────────────────────────────────
// What he has seen announced before a game's site lists it (allStarGames.ts). One player a line, the fields
// split by commas, tabs or " - ": name, position, school, game ("Kaleb Webb, WR, Maryland, American Bowl + Hula
// Bowl"). A line marked unconfirmed is left out, and a position other than QB / RB / WR / TE; a line with no
// position is kept as ATH (matched by name, asked about, never added by itself).

export interface PastedInvitesRead {
  invites: PastedInvite[];
  /** Players read (one in two games is one). */
  players: number;
  /** Lines not taken, and why. */
  left: { line: string; why: string }[];
}

const ANY_POSITION = /^(QB|RB|HB|TB|FB|WR|TE|ATH|OL|OT|OG|IOL|T|G|C|DL|DT|DE|NT|EDGE|ED|LB|ILB|OLB|MLB|CB|DB|S|FS|SS|SAF|K|PK|P|LS)$/i;
/** A position written inside the name field ("WR Kaleb Webb"): two letters or more, in capitals, so an initial isn't one. */
const NAME_POSITION = /^(QB|RB|HB|TB|FB|WR|TE|ATH|OL|OT|OG|IOL|DL|DT|DE|NT|EDGE|LB|ILB|OLB|MLB|CB|DB|FS|SS|PK|LS)$/;
const NAME_SUFFIX = /^(jr|sr|ii|iii|iv|v)\.?$/i;
const UNSURE = /unconfirmed|not confirmed|unverified|rumou?r|\?/i;
const GAME_WORDS: readonly [AllStarGame, RegExp][] = [
  ["senior", /senior bowl|sr\.? bowl/i],
  ["shrine", /shrine|east[- ]west/i],
  ["american", /(?<!all[- ])american bowl/i],
  ["hula", /hula/i],
  ["hbcu", /hbcu|legacy bowl/i],
];
/** The games a piece of text names, the most important first; a bowl or all-star game it doesn't know is "other". */
export function allStarGamesIn(text: string): AllStarGame[] {
  const found = GAME_WORDS.filter(([, re]) => re.test(text)).map(([g]) => g);
  if (found.length) return found.sort((a, b) => ALL_STAR_RANK[a] - ALL_STAR_RANK[b]);
  return /\bbowl\b|all[- ]star|showcase/i.test(text) ? ["other"] : [];
}

/**
 * A pasted list of invites for the `cycle` draft. `fallback`: the game for a line that names none (null = such a
 * line is left out).
 */
export function parsePastedInvites(text: string, cycle: number, fallback: AllStarGame | null = null): PastedInvitesRead {
  const invites: PastedInvite[] = [];
  const left: PastedInvitesRead["left"] = [];
  const seen = new Set<string>();
  const who = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (UNSURE.test(line)) { left.push({ line, why: "marked unconfirmed" }); continue; }
    const fields = line.replace(/^\s*(\d+[.)]?|[-•*])\s+/, "").split(/\t|,|;|\s[-–—|]\s/).map((f) => f.trim()).filter(Boolean);
    let nameField = fields.shift() ?? "";
    while (fields[0] && NAME_SUFFIX.test(fields[0])) nameField += ` ${fields.shift()}`;
    const words = nameField.split(/\s+/).filter(Boolean);
    let pos: string | null = null;
    if (words.length > 2 && NAME_POSITION.test(words[0])) pos = words.shift()!;
    else if (words.length > 2 && NAME_POSITION.test(words[words.length - 1].replace(/[()]/g, ""))) pos = words.pop()!.replace(/[()]/g, "");
    let school: string | null = null;
    const games: AllStarGame[] = [];
    for (const f of fields) {
      if (pos == null && ANY_POSITION.test(f)) { pos = f; continue; }
      const g = allStarGamesIn(f);
      if (g.length) { games.push(...g); continue; }
      if (school == null && /[a-z]{2}/i.test(f)) school = f;
    }
    const name = ownCase(words.join(" ")).replace(/\s+/g, " ");
    if (squash(name).length < 4) { left.push({ line, why: "no name read" }); continue; }
    const position = pos == null ? "ATH" : listPosition(pos);
    if (!position) { left.push({ line, why: `${pos!.toUpperCase()} isn't QB / RB / WR / TE` }); continue; }
    const of = games.length ? [...new Set(games)] : fallback ? [fallback] : [];
    if (!of.length) { left.push({ line, why: "no game on the line" }); continue; }
    who.add(`${squash(name)}|${position}|${school ? schoolKey(deaccent(school)) : ""}`);
    for (const game of of) {
      const invite: PastedInvite = { cycle, name, position, school, game };
      const k = pastedInviteKey(invite);
      if (seen.has(k)) continue;
      seen.add(k);
      invites.push(invite);
    }
  }
  return { invites, players: who.size, left };
}

/** The pasted invites of `cycle` as one more list's rows. */
export function pastedRows(invites: readonly PastedInvite[], cycle: number): ListRow[] {
  return invites.filter((i) => i.cycle === cycle).map((i) => ({
    source: PASTED_SOURCE, name: i.name, position: i.position, school: i.school, status: null, allStar: i.game, on: null, link: null,
    note: `Accepted ${ALL_STAR_LABEL[i.game]} invite`,
  }));
}

/** The pasted invites without the ones that are `pl`'s (his pasted rows). */
export function withoutPastedPlayer(invites: readonly PastedInvite[], pl: ListPlayer, cycle: number): PastedInvite[] {
  const his = new Set(pl.rows.filter((r) => r.source === PASTED_SOURCE && r.allStar)
    .map((r) => pastedInviteKey({ cycle, name: r.name, position: r.position, school: r.school, game: r.allStar! })));
  return invites.filter((i) => !his.has(pastedInviteKey(i)));
}

/**
 * Taking a pasted player off: the prospects whose invite came from him (with the pasted list among its sources)
 * lose it; one a site's roster also names is filled again from the site at the next match.
 */
export function pastedRemovalWrites(prospects: readonly StatusProspect[], pl: ListPlayer): StatusWrite[] {
  const out: StatusWrite[] = [];
  for (const p of prospects) {
    const stored = readCollegeStatus(p.college_status);
    if (stored.allstar?.key !== pl.key || !stored.allstar.src?.includes(PASTED_SOURCE)) continue;
    out.push({ id: p.id, college_status: saved(stored.status ?? null, stored.not ?? [], null) });
  }
  return out;
}

/**
 * The lists against the user's undrafted QB / RB / WR / TE: who is on them, who needs a look, what to save, and
 * who isn't on his lists at all. `skipped`: list players the user said not to add.
 */
/** The Due now mark a "Don't add" is kept as (scouting_due_marks, item decl_skip): its cycle field, 64 characters at most. */
export const DECL_SKIP_ITEM = "decl_skip";
export const skipMarkCycle = (cycle: number, playerKey: string) => `${cycle}:${playerKey}`.slice(0, 64);

export function planLists(prospects: readonly StatusProspect[], players: readonly ListPlayer[], cycle: number, skipped: ReadonlySet<string> = new Set()): ListPlan {
  const byKey = new Map(players.map((pl) => [pl.key, pl]));
  const byName = new Map<string, ListPlayer[]>();
  const bySchool = new Map<string, ListPlayer[]>();
  const ids = new Map<ListPlayer, { school: ReturnType<typeof schoolId>; squash: string }>();
  const add = (m: Map<string, ListPlayer[]>, k: string, pl: ListPlayer) => { const l = m.get(k); if (l) l.push(pl); else m.set(k, [pl]); };
  for (const pl of players) {
    const id = { school: schoolId(pl.school), squash: squash(pl.name) };
    ids.set(pl, id);
    add(byName, id.squash, pl);
    if (id.school?.exact) add(bySchool, `e:${id.school.exact}`, pl);
    if (id.school?.key) add(bySchool, `k:${id.school.key}`, pl);
  }

  const pool = prospects.filter((p) => SKILL.has(p.position) && p.draft_round == null);
  const posFits = (pl: ListPlayer, p: StatusProspect) => pl.position === p.position || pl.position === "ATH";

  const candidatesOf = (p: StatusProspect, withNot: boolean): ListCandidate[] => {
    const stored = readCollegeStatus(p.college_status);
    const not = withNot ? new Set(stored.not ?? []) : new Set<string>();
    // His school, and a transfer's new one: either counts as his.
    const schools = [schoolId(p.school), stored.status?.status === "transferred" ? schoolId(stored.status.to) : null].filter((s) => s != null);
    const name = squash(p.name);
    const near = [
      ...(byName.get(name) ?? []),
      ...schools.flatMap((s) => [...(s.exact ? bySchool.get(`e:${s.exact}`) ?? [] : []), ...(s.key ? bySchool.get(`k:${s.key}`) ?? [] : [])]),
    ];
    const pk = nameKey(deaccent(p.name), p.position, p.school);
    const seen = new Set<ListPlayer>();
    const out: ListCandidate[] = [];
    for (const pl of near) {
      if (seen.has(pl) || not.has(pl.key)) continue;
      seen.add(pl);
      const id = ids.get(pl)!;
      const school = schools.some((s) => sameSchoolId(s, id.school));
      const samePosition = pl.position === p.position;
      let why: PairWhy | null;
      if (name && name === id.squash) why = "same_name";
      else {
        // A near name only at his school and position (a teammate who shares a last name isn't him).
        if (!school || !posFits(pl, p)) continue;
        const rk = nameKey(deaccent(pl.name), pl.position === "ATH" ? p.position : pl.position, p.school);
        why = pairWhyKeys(rk, pk);
        if (why !== "spelling" && why !== "nickname") continue;
        if (why === "nickname" && !firstNamesRelated(pk.first, rk.first)) continue;
      }
      if (!school && !posFits(pl, p)) continue;
      out.push({ player: pl, why, sameSchool: school, samePosition, sure: why === "same_name" && samePosition && school });
    }
    return out.sort((a, b) => Number(b.sure) - Number(a.sure) || WHY_RANK[a.why] - WHY_RANK[b.why]
      || Number(b.sameSchool) - Number(a.sameSchool) || Number(b.samePosition) - Number(a.samePosition) || a.player.name.localeCompare(b.player.name));
  };

  const cands = new Map(pool.map((p) => [p.id, candidatesOf(p, true)]));
  const claims = new Map<ListPlayer, number>();
  for (const list of cands.values()) for (const c of list) if (c.sure) claims.set(c.player, (claims.get(c.player) ?? 0) + 1);
  const sureOf = (p: StatusProspect): ListPlayer | null => {
    const sure = cands.get(p.id)!.filter((c) => c.sure);
    return sure.length === 1 && claims.get(sure[0].player) === 1 ? sure[0].player : null;
  };

  const rows: ListMatchRow[] = [];
  const writes: StatusWrite[] = [];
  for (const p of pool) {
    const stored = readCollegeStatus(p.college_status);
    const not = stored.not ?? [];
    const cur = stored.status && stored.status.cycle === cycle ? stored.status : null;
    const curStar = stored.allstar && stored.allstar.cycle === cycle ? stored.allstar : null;
    // The player his status or invite came from (one he picked needn't be sure), else his sure one.
    const own = (cur?.by === "list" && cur.key ? byKey.get(cur.key) : null)
      ?? (curStar ? byKey.get(curStar.key) : null)
      ?? sureOf(p);

    let status: CollegeStatus | null = stored.status ?? null;
    let row: ListMatchRow | null = null;
    if (own) {
      const next = listStatus(own, cycle);
      if (cur?.by === "user" || cur?.by === "portal") {
        // Never changed. Shown when the lists say otherwise (a transfer is returning: no disagreement), until
        // he says Keep mine.
        const agrees = !next || next.status === cur.status || (cur.status === "transferred" && next.status === "returning");
        if (!agrees && !not.includes(own.key)) row = { prospect: p, state: "differs", player: own, candidates: [] };
        else row = { prospect: p, state: "filled", player: own, candidates: [] };
      } else if (own.conflict) {
        row = { prospect: p, state: "conflict", player: own, candidates: [] };
      } else if (next) {
        status = next;
        row = { prospect: p, state: "filled", player: own, candidates: [] };
      }
    }
    const allstar = invitePick(stored.allstar, own ? listAllStar(own, cycle) : null, cycle);
    if (own?.allStar && !row) row = { prospect: p, state: "filled", player: own, candidates: [] };
    if (!own) {
      const list = cands.get(p.id)!;
      if (list.length && !(cur?.by === "list")) row = { prospect: p, state: "pick", player: null, candidates: list };
    }
    const statusChanged = (status ?? null) !== (stored.status ?? null) && !(status && stored.status && sameStatus(status, stored.status));
    if (statusChanged || !sameAllStar(allstar, stored.allstar)) writes.push({ id: p.id, college_status: saved(status, not, allstar) });
    if (row) rows.push(row);
  }

  // Nobody on his lists: not a candidate (of any kind, Not him aside) of any prospect, nor a near name of his
  // position at another school.
  const taken = new Set<ListPlayer>();
  for (const p of pool) for (const c of candidatesOf(p, false)) taken.add(c.player);
  const lastFirst = new Map<string, StatusProspect[]>();
  for (const p of pool) { const k = nameKey(deaccent(p.name), p.position, p.school); add2(lastFirst, `${k.last}|${p.position}`, p); }
  const newPlayers = players.filter((pl) => {
    if (taken.has(pl) || skipped.has(skipMarkCycle(cycle, pl.key)) || pl.position === "ATH") return false;
    if (!(pl.status === "declared" || pl.allStar)) return false;
    const k = nameKey(deaccent(pl.name), pl.position, pl.school);
    return !(lastFirst.get(`${k.last}|${pl.position}`) ?? []).some((p) => firstNamesRelated(nameKey(deaccent(p.name), p.position, p.school).first, k.first));
  });

  const counts: Record<ListState, number> = { filled: 0, pick: 0, differs: 0, conflict: 0 };
  for (const r of rows) counts[r.state]++;
  return { cycle, rows, writes, counts, newPlayers, listed: players.length };
}
function add2<T>(m: Map<string, T[]>, k: string, v: T) { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); }

// ── The user's calls ────────────────────────────────────────

/** "This is him": the player's status (unless his is set by hand or a portal transfer) and invite. */
export function pickListWrite(p: Pick<StatusProspect, "id" | "college_status">, pl: ListPlayer, cycle: number): StatusWrite {
  const stored = readCollegeStatus(p.college_status);
  const cur = stored.status && stored.status.cycle === cycle ? stored.status : null;
  const keep = cur && (cur.by === "user" || cur.by === "portal");
  const status = keep ? stored.status! : listStatus(pl, cycle) ?? stored.status ?? null;
  const allstar = invitePick(stored.allstar, listAllStar(pl, cycle), cycle);
  return { id: p.id, college_status: saved(status, (stored.not ?? []).filter((k) => k !== pl.key), allstar) };
}

/** "Keep mine": his status stays and the lists' disagreement isn't shown again; an invite from that player stays. */
export function keepMineListWrite(p: Pick<StatusProspect, "id" | "college_status">, pl: ListPlayer): StatusWrite {
  const stored = readCollegeStatus(p.college_status);
  return { id: p.id, college_status: saved(stored.status ?? null, [...new Set([...(stored.not ?? []), pl.key])], stored.allstar ?? null) };
}

/** "Take the lists'": the lists' status in place of his own. */
export function takeListWrite(p: Pick<StatusProspect, "id" | "college_status">, pl: ListPlayer, cycle: number): StatusWrite {
  const stored = readCollegeStatus(p.college_status);
  return { id: p.id, college_status: saved(listStatus(pl, cycle) ?? stored.status ?? null, stored.not ?? [], invitePick(stored.allstar, listAllStar(pl, cycle), cycle)) };
}

// ── Adding the ones not on his lists ────────────────────────

/** The fields a new prospect gets from a list player: this draft's class, and a senior's last year when he took an invite. */
export function newProspectFields(pl: ListPlayer, cycle: number): {
  name: string; position: string; school: string; conference: string; draft_class_year: number; eligible_thru_year: number | null;
} {
  return {
    name: pl.name, position: pl.position, school: pl.school ?? "", conference: (pl.school ? lookupConference(pl.school) : null) ?? "",
    draft_class_year: cycle, eligible_thru_year: pl.allStar ? cycle : null,
  };
}

// ── In the draft: what to chart first ───────────────────────

/**
 * In this draft, back in college for another season, or not known yet. In the draft: Declared, an all-star
 * invite, or a senior whose eligibility ends with this draft (Eligible Thru this year or before: "basically
 * auto declared", the user, 12/12). Back: Returning or Transferred, which wins over a senior's year (a fifth
 * year or a waiver).
 */
export type DraftFocus = "in_draft" | "back" | null;
export type InDraftWhy = "declared" | "allstar" | "senior";

export function inDraftWhy(p: Pick<StatusProspect, "college_status" | "draft_round" | "eligible_thru_year">, cycle: number): InDraftWhy | null {
  if (p.draft_round != null) return null;
  const s = shownStatus(p, cycle);
  if (s?.status === "returning" || s?.status === "transferred") return null;
  if (s?.status === "declared") return "declared";
  if (shownAllStar(p, cycle)) return "allstar";
  return p.eligible_thru_year != null && p.eligible_thru_year <= cycle ? "senior" : null;
}

export function draftFocus(p: Pick<StatusProspect, "college_status" | "draft_round" | "eligible_thru_year">, cycle: number): DraftFocus {
  if (p.draft_round != null) return null;
  if (inDraftWhy(p, cycle)) return "in_draft";
  const s = shownStatus(p, cycle);
  return s?.status === "returning" || s?.status === "transferred" ? "back" : null;
}

/**
 * The Prospects lists' Draft sort: in the draft first, then those with no word yet, and back in college
 * (Returning, Transferred) last; each band by position rank, unranked last. It sorted by the sheet's Focus Tag
 * inside the middle band until 2027-01-01, when the user had the tags taken out of the app.
 */
export function draftFocusSortValue(p: { personal_rank: number | null }, focus: DraftFocus): number {
  const band = focus === "in_draft" ? 0 : focus === "back" ? 2 : 1;
  return band * 100_000 + (p.personal_rank ?? 99_999);
}

/** Whether he is in this draft (and undrafted): what the Draft column and Chart Next put first. */
export const inDraft = (p: Pick<StatusProspect, "college_status" | "draft_round" | "eligible_thru_year">, cycle: number) => draftFocus(p, cycle) === "in_draft";

export const IN_DRAFT_WHY: Record<InDraftWhy, string> = {
  declared: "Declared for the draft",
  allstar: "Accepted an all-star game invite",
  senior: "A senior: his eligibility ends with this draft",
};

