// ============================================================
// Measured size (stage 5 of the 2026-11-26 scouting plan, migration 108)
// ============================================================
// A measured height and weight replace the prospect's listed ones (PFF's or
// typed) and say where they were measured. Two ways in, both on the Prospect
// Data sheet's Measured sizes panel, both reviewed before anything saves:
//   - the combine, read from nflverse's combine.csv (the file Fill 40s reads;
//     POST /api/scouting/combine-sizes), heights in whole inches;
//   - a pasted list for the Senior Bowl, Shrine Bowl, a pro day or another
//     all-star game, with the source and the day picked: any list with a name,
//     a height (6003, 6'0 3/8", 6-0 3/8, 72.375) and a weight per line.
// Precedence (the plan): the combine, then the most recent other measurement,
// then PFF / listed. A measurement that loses is listed as kept, never saved.
// What he was listed at before the first measurement is kept in listed_height
// / listed_weight to show the change; "Back to listed" (Edit Bio) restores it.
// Fill from PFF leaves a measured size alone (pffBio.ts).
//
// A pasted list from the combine or a pro day can carry his 40 too
// (2026-12-23; the user, on the prospects the combine file has no 40 for:
// "is it possible to auto fill theres in other ways or do i need to hand
// search for all those prodays"). No free pro-day data file exists, so the
// paste is the way in: one page's results fill height, weight and 40 for
// everyone on it. The 40 is its own line in the review (`pastedFortyChanges`),
// saved to forty_time / forty_source, the line's weight as his weigh-in there.
// Where it is read from: a tab-separated header row with a 40 column (a table
// copied from a web page) gives the column, so a shuttle is never taken for a
// 40 he didn't run; with no header, the first time from 4.10 to 5.99 on the
// line. A combine 40 on file is never replaced by a pro day's.
//
// The round trip for numbers nobody publishes as a file (the same day; the
// user: "give me a list of all the prospects in a specific class who are
// missing officiall Height Weight and 40 Data So i can take that list and
// paste it into a browser for other AI platforms to scrape the web for
// official results that i can then paste into the app ... i have a way to say
// this is official information so the app doesnt just think its something i
// wrote in as a filler"). `missingOfficial` lists who has no measured size or
// no timed 40, `missingOfficialText` words it as a request whose answer comes
// back one line a player in the order the paste reads, and a pasted line can
// name its own source and day ("combine", "pro day", 2026-03-12), which beat
// the panel's. "Official" is what the app already keeps: a size with a
// size_source (the chip after the weight) and a forty_time with its source. A
// height or weight typed into the bio is listed; a projected 40 is shown only.
//
// height / weight keep holding the numbers every score reads (frame flags,
// the light-inside flag, role-fit size floors, Speed Score without a
// weigh-in), so those follow a measurement with no change of their own. A
// height keeps the eighths it was measured to; parseHeightInches reads it to
// the nearest inch.
//
// Matching. The combine: by name at his position in his class
// (fortyFill.ts matchFortyRows), a different school unticked, then by name and
// school at another skill position (matchCombineSizes). A pasted list:
// across every QB / RB / WR / TE in the classes shown, by his whole name in
// the line (else the line starting with it, punctuation dropped); a line that
// names a different position, or a measurement day outside his class's draft
// cycle, comes in unticked.
// Pure.
// ============================================================

import { normalizeRookieName } from "../helpers/formatting";
import type { FortySource, SizeSource } from "../types";
import { csvFields, isFortyPos, matchFortyRows, schoolKey, type FortyMatch, type FortyPos } from "./fortyFill";
import { FORTY_MIN } from "./speedFloor";

export const SIZE_SOURCES: readonly { key: SizeSource; label: string; short: string; at: string }[] = [
  { key: "combine",     label: "Combine",       short: "C",  at: "at the combine" },
  { key: "senior_bowl", label: "Senior Bowl",   short: "SB", at: "at the Senior Bowl" },
  { key: "shrine_bowl", label: "Shrine Bowl",   short: "SH", at: "at the Shrine Bowl" },
  { key: "pro_day",     label: "Pro day",       short: "PD", at: "at his pro day" },
  { key: "all_star",    label: "All-star game", short: "AS", at: "at an all-star game" },
];

/**
 * The sources a pasted list can be: the combine last, for a player its data
 * spells differently ("De'Zhaun-Ryan Stribling"); the rest of the combine
 * comes from nflverse.
 */
export const PASTE_SOURCES = [...SIZE_SOURCES.filter((s) => s.key !== "combine"), SIZE_SOURCES[0]];

export const sizeSourceInfo = (s: SizeSource | null | undefined) => SIZE_SOURCES.find((x) => x.key === s) ?? null;

/** Plausible measured heights and weights; anything outside is read as not a size. */
export const HEIGHT_MIN_IN = 60;
export const HEIGHT_MAX_IN = 84;
export const WEIGHT_MIN = 150;
export const WEIGHT_MAX = 400;

// ── Heights ─────────────────────────────────────────────────────────────────

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** Eighths of an inch → 6'0 3/8" (6'0" on a whole inch). */
export function measuredHeightText(eighths: number): string {
  const e = Math.round(eighths);
  const inches = Math.floor(e / 8);
  const frac = e % 8;
  const at = `${Math.floor(inches / 12)}'${inches % 12}`;
  if (frac === 0) return `${at}"`;
  const g = gcd(frac, 8);
  return `${at} ${frac / g}/${8 / g}"`;
}

const inRange = (eighths: number) => eighths >= HEIGHT_MIN_IN * 8 && eighths <= HEIGHT_MAX_IN * 8;

/** n/d of an inch in eighths, or null when it isn't a fraction under one. */
function fractionEighths(n: string | undefined, d: string | undefined): number | null {
  if (n == null || d == null) return 0;
  const num = Number(n);
  const den = Number(d);
  if (!(den > 0) || !(num >= 0) || num >= den) return null;
  return Math.round((num / den) * 8);
}

interface HeightHit { eighths: number; index: number; length: number }

// 6'0 3/8", 6’0”, 6-0 3/8, 6 ft 0 in. Not after a digit (a broad jump's 10'4").
const FT_IN = /(?<![\d.])([4-7])\s*(?:'|’|′|-|ft\.?)\s*(\d{1,2})(?!\d)(?:\s+(\d{1,2})\s*\/\s*(\d{1,2}))?\s*(?:"|”|″|''|in\.?)?/g;
// Scouts' code: feet, two digits of inches, eighths (6003 = 6'0 3/8").
const SCOUT = /(?<![\d./])([4-7])(\d{2})([0-7])(?![\d./])/g;
// Inches: 72.375, or 72 3/8.
const INCHES = /(?<![\d./])([5-8]\d)(?:\.(\d{1,4})|\s+(\d{1,2})\s*\/\s*(\d{1,2}))(?![\d./])/g;

function heightHits(line: string, re: RegExp, read: (m: RegExpExecArray) => number | null): HeightHit[] {
  const out: HeightHit[] = [];
  for (const m of line.matchAll(re)) {
    const e = read(m as RegExpExecArray);
    if (e != null && inRange(e)) out.push({ eighths: e, index: m.index ?? 0, length: m[0].length });
  }
  return out;
}

function findHeight(line: string): HeightHit | null {
  const ftIn = heightHits(line, FT_IN, (m) => {
    const inch = Number(m[2]);
    const f = fractionEighths(m[3], m[4]);
    return inch > 11 || f == null ? null : (Number(m[1]) * 12 + inch) * 8 + f;
  });
  if (ftIn.length) return ftIn[0];
  const scout = heightHits(line, SCOUT, (m) => {
    const inch = Number(m[2]);
    return inch > 11 ? null : (Number(m[1]) * 12 + inch) * 8 + Number(m[3]);
  });
  if (scout.length) return scout[0];
  const inches = heightHits(line, INCHES, (m) => {
    if (m[2] != null) return Math.round(Number(`${m[1]}.${m[2]}`) * 8);
    const f = fractionEighths(m[3], m[4]);
    return f == null ? null : Number(m[1]) * 8 + f;
  });
  return inches[0] ?? null;
}

/**
 * Height text → eighths of an inch, for a measured or a listed height
 * ("6'0 3/8\"", "6-2", "6003", "72.375"); null when unreadable. The whole text
 * must be the height.
 */
export function parseMeasuredHeight(text: string | null | undefined): number | null {
  const s = (text ?? "").trim();
  if (!s) return null;
  const hit = findHeight(s);
  return hit && hit.index === 0 && s.slice(hit.length).trim() === "" ? hit.eighths : null;
}

// A weight: 150–399, a whole number, maybe "lbs". Not part of another number.
const WEIGHT = /(?<![\d./'’-])(1[5-9]\d|[23]\d\d)(?:\s*(?:lbs?|pounds)\.?)?(?![\d./])/gi;

export interface LineSize {
  /** Eighths of an inch; null when the line has no height. */
  heightEighths: number | null;
  weight: number | null;
}

/** The first height and the first weight in one pasted line; null when it has neither. */
export function lineSize(line: string): LineSize | null {
  const h = findHeight(line);
  const rest = h ? line.slice(0, h.index) + " ".repeat(h.length) + line.slice(h.index + h.length) : line;
  let weight: number | null = null;
  for (const m of rest.matchAll(WEIGHT)) {
    const w = Number(m[1]);
    if (w >= WEIGHT_MIN && w <= WEIGHT_MAX) { weight = w; break; }
  }
  if (!h && weight == null) return null;
  return { heightEighths: h?.eighths ?? null, weight };
}

// ── A 40 in a pasted list ───────────────────────────────────────────────────

/** Where a 40 is run: a list from one of these can carry it. The all-star games don't time one. */
export const fortySourceOf = (s: SizeSource): FortySource | null => (s === "combine" ? "combine" : s === "pro_day" ? "pro_day" : null);

/** The slowest time read as a 40 in a pasted line: over it is a 3-cone (6.5 and up). */
export const PASTED_FORTY_MAX = 5.99;

// A time standing alone: 4.45, 4.5. Not inside a height in inches (72.375), a fraction or a date.
const TIME = /(?<![\d.'’/-])([45]\.\d{1,2})(?![\d./'’"”])/g;

const asForty = (raw: string | undefined): number | null => {
  const s = (raw ?? "").trim().replace(/\s*(s|sec|secs|seconds)\.?$/i, "");
  if (!/^[45]\.\d{1,2}$/.test(s)) return null;
  const v = Math.round(Number(s) * 100) / 100;
  return v >= FORTY_MIN && v <= PASTED_FORTY_MAX ? v : null;
};

/** The first time from 4.10 to 5.99 in a pasted line, or null. In a results line the 40 comes before the shuttle. */
export function lineForty(line: string): number | null {
  for (const m of line.matchAll(TIME)) {
    const v = asForty(m[1]);
    if (v != null) return v;
  }
  return null;
}

const HEADER_CELL = /^(name|player|pos|position|school|college|ht|height|wt|weight|hand|arm|wing|wingspan|bench|vert|vertical|broad|shuttle|3[- ]?cone|cone)\b/i;
const FORTY_CELL = /^(40|forty)(?![\d.])/i;

/**
 * A pasted table's header row (tab-separated, as a table copied from a web
 * page comes): the cells in it, and which are a 40 (not its 10- or 20-yard
 * split). Null when the paste has no such row.
 */
function pastedHeader(lines: readonly string[]): { cells: number; forty: number[] } | null {
  for (const raw of lines) {
    const cells = raw.split("\t").map((c) => c.trim());
    if (cells.length < 3) continue;
    const forty = cells.flatMap((c, i) => (FORTY_CELL.test(c) && !/split/i.test(c) ? [i] : []));
    if (forty.length === 0 && cells.filter((c) => HEADER_CELL.test(c)).length < 2) continue;
    // A row of numbers is a player's, not a header.
    if (lineSize(raw) || cells.some((c) => asForty(c) != null)) continue;
    return { cells: cells.length, forty };
  }
  return null;
}

// ── A pasted line's own source and day ──────────────────────────────────────

const LINK = /https?:\/\/\S+/gi;
const ISO_DAY = /(?<![\d-])(20\d{2})-(\d{1,2})-(\d{1,2})(?![\d-])/;
const US_DAY = /(?<![\d/])(\d{1,2})\/(\d{1,2})\/(20\d{2})(?![\d/])/;
const LINE_SOURCES: readonly [RegExp, SizeSource][] = [
  [/\bpro[\s-]?day\b/i, "pro_day"],
  [/\bsenior bowl\b/i, "senior_bowl"],
  [/\bshrine\b/i, "shrine_bowl"],
  // The other all-star games (the user, 2026-12-23: "allow mesurements from allstar games. like the Shrine Bowl
  // Senior Bowl Hula Bowl Etc"): one source, "All-star game".
  [/\b(hula bowl|american bowl|hbcu legacy bowl|legacy bowl|collegiate bowl|tropical bowl|all[\s-]?star)\b/i, "all_star"],
  [/\bcombine\b/i, "combine"],
];

const pad2 = (n: number) => String(n).padStart(2, "0");

/**
 * What a pasted line says about itself, and the line with that taken out (so
 * a date or a link's digits are never read as a size): its links dropped, the
 * day it names (2026-03-12 or 3/12/2026), and the sources it names.
 */
export function lineSelf(line: string): { text: string; day: string | null; sources: SizeSource[] } {
  let text = line.replace(LINK, " ");
  let day: string | null = null;
  const iso = ISO_DAY.exec(text), us = iso ? null : US_DAY.exec(text);
  const [y, m, d] = iso ? [Number(iso[1]), Number(iso[2]), Number(iso[3])] : us ? [Number(us[3]), Number(us[1]), Number(us[2])] : [0, 0, 0];
  const hit = iso ?? us;
  if (hit && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
    day = `${y}-${pad2(m)}-${pad2(d)}`;
    text = text.slice(0, hit.index) + " ".repeat(hit[0].length) + text.slice(hit.index + hit[0].length);
  }
  return { text, day, sources: [...new Set(LINE_SOURCES.flatMap(([re, key]) => (re.test(text) ? [key] : [])))] };
}

// ── A pasted list ───────────────────────────────────────────────────────────

/** "Jadan Baugh Jr." → " jadan baugh ": lower case, suffixes and punctuation out, words padded for whole-word search. */
function wordsOf(s: string): string {
  return ` ${s.toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, " ").replace(/[^a-z]+/g, " ").trim()} `;
}

// Position tokens a list may carry; the skill ones map to the board's positions.
// Upper case and standing alone, so an initial ("C.J.", "S.") or a name ("De'Von") isn't one.
const POSITION_TOKEN = /(?<![\w.'’])(QB|RB|HB|FB|WR|TE|OT|OG|OL|IOL|C|DT|DE|DL|EDGE|LB|ILB|OLB|CB|DB|S|FS|SS|K|P|LS|ATH)(?![\w.'’])/;
const SKILL_TOKENS = ["QB", "RB", "HB", "FB", "WR", "TE"];
const SAME_POSITION: Record<string, readonly string[]> = {
  QB: ["QB"], RB: ["RB", "HB", "FB"], WR: ["WR"], TE: ["TE"],
};

/** The position the line names, if any (upper case). */
function linePosition(line: string): string | null {
  return POSITION_TOKEN.exec(line)?.[1] ?? null;
}

/**
 * The line's first few words run together, one more each time ("1. C.J.
 * Allen LB" → cj, cjallen, cjallenlb …), for a name spelled with different
 * punctuation. Whole words only, so "Will Lee" never fits "Will Leeson".
 */
function leadKeys(line: string): Set<string> {
  const keys = new Set<string>();
  let acc = "";
  for (const tok of line.split(/\s+/).slice(0, 6)) {
    acc += normalizeRookieName(tok);
    if (acc) keys.add(acc);
  }
  return keys;
}

/**
 * About when each event is held, month and day of the draft year, in the
 * order they come: the other all-star games, the Shrine Bowl, the Senior Bowl,
 * then pro days (the combine sits between and is never dated).
 */
const USUAL_DAY: Record<Exclude<SizeSource, "combine">, string> = {
  all_star: "01-15", shrine_bowl: "01-25", senior_bowl: "01-31", pro_day: "03-15",
};

const USUAL_HELD: Record<keyof typeof USUAL_DAY, string> = {
  all_star: "the all-star games are", shrine_bowl: "the Shrine Bowl is", senior_bowl: "the Senior Bowl is", pro_day: "pro days are",
};

/**
 * The day a measurement with no date of its own is saved under: about when
 * its event is held, in his class's draft year (every measurement but the
 * combine's needs a day, and the later one outranks the earlier). Null for the
 * combine, or with no class on him. The user, 2026-12-23, on an answer whose
 * lines were pro days at a dozen schools, three of them undated: "it still
 * wants me to pick like senior day or something on the source but the sources
 * all over the place".
 */
export function usualDay(source: SizeSource, classYear: number | null | undefined): string | null {
  return source === "combine" || classYear == null ? null : `${classYear}-${USUAL_DAY[source]}`;
}

/** The draft a measurement on this day belongs to: January–April is that spring's draft, May on the next one. */
export function draftYearOf(measuredOn: string): number | null {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(measuredOn);
  if (!m) return null;
  return Number(m[2]) >= 5 ? Number(m[1]) + 1 : Number(m[1]);
}

export interface SizeProspect {
  id: string;
  name: string;
  position: string;
  school: string | null;
  draft_class_year: number | null;
  height: string | null;
  weight: number | null;
  size_source?: SizeSource | null;
  size_measured_on?: string | null;
  listed_height?: string | null;
  listed_weight?: number | null;
  /** His 40 on file (migration 099), for a pasted list that carries one. Numeric columns can arrive as strings. */
  forty_time?: number | string | null;
  forty_source?: FortySource | null;
  forty_weight?: number | string | null;
}

/** One prospect's measurement from a source, ready for sizeChanges. */
export interface SizeMatch {
  measurement: Measurement;
  /** Set when it comes in unticked: what to check first. */
  note?: string;
  /** Said on the review line without unticking it (the combine spells his name differently). */
  remark?: string;
  /** His 40 on the pasted line, when the source is one a 40 is run at: ready for pastedFortyChanges. */
  forty?: number;
  /** Set when his 40 is on another line than his size (measured at the Senior Bowl, ran at his pro day): where it was run. */
  fortyFrom?: { source: SizeSource; measuredOn: string | null; weight: number | null };
  /** The pasted line it came from. */
  line?: string;
}

export interface Measurement {
  source: SizeSource;
  /** YYYY-MM-DD; null for the combine. */
  measuredOn: string | null;
  heightEighths: number | null;
  weight: number | null;
}

export interface PastedList {
  matches: Map<string, SizeMatch>;
  /** Lines with a size that named no one in the pool: a QB / RB / WR / TE's, or one with no position. */
  unmatched: string[];
  /** Lines that fit two prospects equally. */
  ambiguous: string[];
  /** Prospects named on more than one line from the same source: left out. */
  repeated: { id: string; name: string }[];
  /** Lines read as a size or a 40 (the rest of the paste is headers and blanks). */
  sized: number;
  /** Lines with no date, for a prospect with no class to take the usual one from: left out. */
  undated: string[];
}

/**
 * Each prospect's line in a pasted list. A line counts when it has a height
 * or a weight, or a 40 when the source is the combine or a pro day (from the
 * header's 40 column when the paste has a header row and the line has as many
 * cells; with no header, the first time on the line). A line that names its
 * own source ("combine", "pro day") or day is read as that, over `source` and
 * `measuredOn`; one that names two sources comes in unticked. `source` and
 * `measuredOn` describe one event, for the lines that don't say: a line with
 * no day takes `measuredOn` only when its source is `source`, else (and
 * always when `measuredOn` is null) about when its event is held in his
 * class's draft year (`usualDay`), said on the review line without unticking
 * it. Links are dropped before anything is read. It goes to the one prospect whose whole name is in it (the
 * longest name when two fit, as "Will Lee" and "Will Lee Smith"), else whose
 * name it starts with once punctuation is dropped ("C.J. Allen" for CJ
 * Allen). A prospect on two lines from the same source gets neither; on
 * lines from different sources (his size from the Senior Bowl, his 40 from
 * his pro day) he gets the size the precedence picks (the combine's, else the
 * latest day's, a line with a height first) and the 40 from the line that has one (`fortyFrom`).
 */
export function matchPastedList(
  text: string, pool: readonly SizeProspect[], source: SizeSource, measuredOn: string | null,
): PastedList {
  const names = pool.map((p) => ({ p, words: wordsOf(p.name), squashed: normalizeRookieName(p.name) }))
    .filter((n) => n.words.trim() !== "" && n.squashed !== "");
  const byProspect = new Map<string, { line: string; size: LineSize | null; forty: number | null; source: SizeSource; day: string | null; assumed: boolean; twoSources: boolean }[]>();
  const unmatched: string[] = [];
  const ambiguous: string[] = [];
  const undated: string[] = [];
  let sized = 0;
  const raws = text.split(/\r?\n/);
  const header = pastedHeader(raws);
  for (const raw of raws) {
    const shown = raw.trim();
    if (!shown) continue;
    const self = lineSelf(shown);
    const line = self.text.trim();
    const lineSource = self.sources.length === 1 ? self.sources[0] : source;
    const size = lineSize(line);
    let forty: number | null = null;
    if (fortySourceOf(lineSource) != null) {
      const cells = raw.split("\t");
      // Under a header the 40 is its column's (the faster of two runs); a line that doesn't fit the header is read as plain text.
      if (header && cells.length === header.cells) {
        const times = header.forty.flatMap((i) => { const v = asForty(cells[i]); return v == null ? [] : [v]; });
        forty = times.length ? Math.min(...times) : null;
      } else if (!header || header.forty.length > 0) forty = lineForty(line);
    }
    if (!size && forty == null) continue;
    sized++;
    const pos = linePosition(line);
    const lw = wordsOf(line);
    let fits = names.filter((n) => lw.includes(n.words));
    if (fits.length === 0) {
      const keys = leadKeys(line);
      fits = names.filter((n) => keys.has(n.squashed));
    }
    if (fits.length > 1) {
      const longest = Math.max(...fits.map((n) => n.words.length));
      fits = fits.filter((n) => n.words.length === longest);
    }
    if (fits.length === 0) {
      // A lineman or a defender isn't on the board; only a skill player's line is worth a look.
      if (!pos || SKILL_TOKENS.includes(pos)) unmatched.push(shown);
      continue;
    }
    if (fits.length > 1) { ambiguous.push(shown); continue; }
    const id = fits[0].p.id;
    // His day: the line's own; else the panel's when the line is from the panel's event; else about when its event is held.
    const given = self.day ?? (lineSource === source && measuredOn ? measuredOn : null);
    const day = lineSource === "combine" ? null : given ?? usualDay(lineSource, fits[0].p.draft_class_year);
    if (lineSource !== "combine" && day == null) { undated.push(shown); continue; }
    byProspect.set(id, [...(byProspect.get(id) ?? []), {
      line: shown, size, forty, source: lineSource, day, assumed: lineSource !== "combine" && given == null, twoSources: self.sources.length > 1,
    }]);
  }
  const matches = new Map<string, SizeMatch>();
  const repeated: PastedList["repeated"] = [];
  for (const p of pool) {
    const hits = byProspect.get(p.id);
    if (!hits) continue;
    let sizeHit = hits[0], fortyHit = hits[0];
    if (hits.length > 1) {
      if (new Set(hits.map((h) => h.source)).size !== hits.length) { repeated.push({ id: p.id, name: p.name }); continue; }
      // One line an event: the size the precedence picks (the combine's, else the latest day's; a line with a height
      // before one with only a weight, whose weight still goes beside the 40 as his weigh-in), and the 40 from the
      // line that has one (the combine's first).
      const sized = hits.filter((h) => h.size);
      const tall = (h: typeof sizeHit) => (h.size?.heightEighths != null ? 1 : 0);
      sizeHit = sized.find((h) => h.source === "combine") ?? [...sized].sort((a, b) => tall(b) - tall(a) || (b.day ?? "").localeCompare(a.day ?? ""))[0] ?? hits[0];
      const timed = hits.filter((h) => h.forty != null);
      fortyHit = timed.find((h) => h.source === "combine") ?? timed[0] ?? sizeHit;
    }
    // The combine is undated (it outranks the rest whenever it was), so its day is neither saved nor checked.
    const dayOf = (h: typeof sizeHit) => h.day;
    const notesOf = (h: typeof sizeHit) => {
      const pos = linePosition(lineSelf(h.line).text);
      const cycle = h.day == null ? null : draftYearOf(h.day);
      return [
        pos && SAME_POSITION[p.position] && !SAME_POSITION[p.position].includes(pos) && pos !== "ATH"
          ? `the list has him at ${pos}` : null,
        cycle != null && p.draft_class_year != null && p.draft_class_year !== cycle
          ? `he's in your ${p.draft_class_year} class; a ${h.day} measurement is for the ${cycle} draft` : null,
        h.twoSources ? "the line names two sources: check which the numbers are from" : null,
      ].filter((x): x is string => x != null);
    };
    const notes = [...new Set([...notesOf(sizeHit), ...(fortyHit === sizeHit ? [] : notesOf(fortyHit))])];
    // A day the line didn't give is said, and doesn't untick it.
    const assumedOf = (h: typeof sizeHit) => (h.assumed && h.day
      ? `no date on the line: saved as ${dayText(h.day)}, about when ${USUAL_HELD[h.source as keyof typeof USUAL_HELD]} held` : null);
    const remarks = [...new Set([assumedOf(sizeHit), fortyHit === sizeHit ? null : assumedOf(fortyHit)].filter((x): x is string => x != null))];
    const forty = fortyHit.forty;
    matches.set(p.id, {
      measurement: { source: sizeHit.source, measuredOn: dayOf(sizeHit), heightEighths: sizeHit.size?.heightEighths ?? null, weight: sizeHit.size?.weight ?? null },
      line: fortyHit === sizeHit ? sizeHit.line : `${sizeHit.line}\n${fortyHit.line}`,
      ...(notes.length ? { note: notes.join("; ") } : {}),
      ...(remarks.length ? { remark: remarks.join("; ") } : {}),
      ...(forty != null ? { forty } : {}),
      ...(forty != null && fortyHit !== sizeHit ? { fortyFrom: { source: fortyHit.source, measuredOn: dayOf(fortyHit), weight: fortyHit.size?.weight ?? null } } : {}),
    });
  }
  return { matches, unmatched, ambiguous, repeated, sized, undated };
}

// ── The combine (nflverse combine.csv) ──────────────────────────────────────

export interface CombineSizeRow {
  name: string;
  school: string | null;
  position: FortyPos;
  heightEighths: number | null;
  weight: number | null;
}

/** POST /api/scouting/combine-sizes's answer for one draft year. */
export interface CombineSizesResponse {
  year: number;
  /** Every QB / RB / WR / TE measured that year; null when that year's combine isn't in the file yet. */
  rows: CombineSizeRow[] | null;
}

/**
 * nflverse's combine.csv for one draft year: every QB / RB / WR / TE with a
 * height or a weight (ht "6-2", wt 228), whether or not he ran. `inYear`
 * counts every player of that year, so 0 means its combine isn't in yet.
 */
export function parseCombineSizes(csv: string, year: number): { rows: CombineSizeRow[]; inYear: number } {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim() !== "");
  const head = csvFields(lines[0] ?? "");
  const col = (k: string) => head.indexOf(k);
  const [iSeason, iName, iPos, iSchool, iHt, iWt] = ["season", "player_name", "pos", "school", "ht", "wt"].map(col);
  if ([iSeason, iName, iPos, iHt, iWt].some((i) => i < 0)) throw new Error("combine.csv: missing a season / player_name / pos / ht / wt column");
  const rows: CombineSizeRow[] = [];
  let inYear = 0;
  for (const line of lines.slice(1)) {
    const f = csvFields(line);
    if (Number(f[iSeason]) !== year) continue;
    inYear++;
    const pos = (f[iPos] ?? "").trim().toUpperCase();
    if (!isFortyPos(pos)) continue;
    const heightEighths = parseMeasuredHeight(f[iHt]);
    const w = Number((f[iWt] ?? "").trim());
    const weight = Number.isInteger(w) && w >= WEIGHT_MIN && w <= WEIGHT_MAX ? w : null;
    if (heightEighths == null && weight == null) continue;
    rows.push({
      name: f[iName].trim(), school: iSchool >= 0 ? f[iSchool].trim() || null : null,
      position: pos, heightEighths, weight,
    });
  }
  return { rows, inYear };
}

/**
 * One class's combine rows → measurements: by name at his position
 * (matchFortyRows, a different school unticked; a near name from his school
 * and position too, ticked, with the combine's spelling), then, for the rest, by name
 * at any skill position when the school agrees too (the combine had Eli
 * Heidenreich at RB, the board at WR; a size doesn't depend on it).
 */
export function matchCombineSizes(
  cls: readonly SizeProspect[], rows: readonly CombineSizeRow[], year: number,
): Map<string, SizeMatch> {
  const found = new Map(matchFortyRows<CombineSizeRow>(cls, rows, year, { nearNames: true }));
  const used = new Set([...found.values()].map((m) => m.row));
  const byName = new Map<string, CombineSizeRow[]>();
  for (const r of rows) {
    const k = normalizeRookieName(r.name);
    byName.set(k, [...(byName.get(k) ?? []), r]);
  }
  for (const p of cls) {
    if (found.has(p.id) || p.draft_class_year !== year || !isFortyPos(p.position) || !p.school) continue;
    const cands = (byName.get(normalizeRookieName(p.name)) ?? [])
      .filter((r) => !used.has(r) && r.school && schoolKey(r.school) === schoolKey(p.school!));
    if (cands.length !== 1) continue;
    found.set(p.id, { row: cands[0], schoolDiffers: false });
    used.add(cands[0]);
  }
  return combineMatches(found);
}

/** matchFortyRows' combine matches → measurements, a different school unticked. */
export function combineMatches(found: ReadonlyMap<string, FortyMatch<CombineSizeRow>>): Map<string, SizeMatch> {
  const out = new Map<string, SizeMatch>();
  for (const [id, { row, schoolDiffers, spelledAs }] of found) {
    out.set(id, {
      measurement: { source: "combine", measuredOn: null, heightEighths: row.heightEighths, weight: row.weight },
      ...(schoolDiffers ? { note: `the combine lists him at ${row.school}` } : {}),
      ...(spelledAs ? { remark: `the combine spells him ${spelledAs}` } : {}),
    });
  }
  return out;
}

// ── What saving would change ────────────────────────────────────────────────

const dayText = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
};

/** "the Senior Bowl, Jan 27, 2027" / "the combine". */
function measuredText(source: SizeSource, on: string | null | undefined): string {
  const info = sizeSourceInfo(source);
  return `${info?.label ?? source}${on ? `, ${dayText(on)}` : ""}`;
}

/** Why this measurement can't replace the one on file, or null when it can. */
export function keptBecause(current: SizeProspect, m: Measurement): string | null {
  const cur = current.size_source ?? null;
  if (cur == null || m.source === "combine") return null;
  if (cur === "combine") return "his combine numbers are on file, and the combine outranks the rest";
  const curOn = current.size_measured_on ?? "";
  if (m.measuredOn != null && m.measuredOn < curOn) return `a later measurement is on file (${measuredText(cur, curOn)})`;
  return null;
}

/** A pasted 40: the time, where it was run, and the line's weight as his weigh-in there. */
export type PastedFortyPatch = { forty_time: number; forty_source: FortySource; forty_weight?: number | null };

export type SizePatch = {
  height?: string;
  weight?: number;
  size_source: SizeSource;
  size_measured_on: string | null;
  listed_height?: string | null;
  listed_weight?: number | null;
};

export interface SizeChange {
  /** `${prospectId}|size`, or `${prospectId}|forty` for a pasted 40. */
  key: string;
  prospectId: string;
  name: string;
  position: string;
  source: SizeSource;
  measuredOn: string | null;
  /** On file now: 6'1" 212 (listed). */
  from: string;
  /** After saving: 6'0 3/8" 205. */
  to: string;
  patch: SizePatch | PastedFortyPatch;
  on: boolean;
  note?: string;
}

export interface SizeKept { id: string; name: string; why: string }

const sizeText = (height: string | null | undefined, weight: number | null | undefined) =>
  `${(height ?? "").trim() || "no height"} ${weight ?? "no weight"}`;

/** "6'1" 212 (listed)" / "6'0" 205 (Senior Bowl, Jan 27, 2027)". */
export function onFileText(p: SizeProspect): string {
  const src = p.size_source ?? null;
  return `${sizeText(p.height, p.weight)} (${src ? measuredText(src, p.size_measured_on) : "listed"})`;
}

/**
 * Every prospect a measurement would change, in pool order, and the ones it
 * can't (an outranking measurement on file). A measurement with the numbers
 * and the mark already on file is left out; one with the numbers but not the
 * mark (a listed 6'0" 205 measured at 6'0" 205) is a change, since it stops
 * PFF overwriting them. A field the measurement doesn't have stays as it is.
 */
export function sizeChanges(
  pool: readonly SizeProspect[], matches: ReadonlyMap<string, SizeMatch>,
): { changes: SizeChange[]; kept: SizeKept[] } {
  const changes: SizeChange[] = [];
  const kept: SizeKept[] = [];
  for (const p of pool) {
    const m = matches.get(p.id);
    if (!m) continue;
    const meas = m.measurement;
    // A line with only a 40 on it measures no size.
    if (meas.heightEighths == null && meas.weight == null) continue;
    const why = keptBecause(p, meas);
    if (why) { kept.push({ id: p.id, name: p.name, why }); continue; }
    const height = meas.heightEighths != null ? measuredHeightText(meas.heightEighths) : null;
    const sameHeight = meas.heightEighths == null || parseMeasuredHeight(p.height) === meas.heightEighths;
    const sameWeight = meas.weight == null || p.weight === meas.weight;
    const sameMark = p.size_source === meas.source && (p.size_measured_on ?? null) === meas.measuredOn;
    if (sameHeight && sameWeight && sameMark) continue;
    const patch: SizePatch = {
      ...(height != null && !sameHeight ? { height } : {}),
      ...(meas.weight != null && !sameWeight ? { weight: meas.weight } : {}),
      size_source: meas.source,
      size_measured_on: meas.measuredOn,
      // The first measurement keeps what he was listed at.
      ...(p.size_source == null ? { listed_height: (p.height ?? "").trim() || null, listed_weight: p.weight ?? null } : {}),
    };
    const notes = [
      m.note ?? null,
      m.remark ?? null,
      meas.heightEighths == null ? "no height in it: his stays" : null,
      meas.weight == null ? "no weight in it: his stays" : null,
    ].filter((x): x is string => x != null);
    changes.push({
      key: `${p.id}|size`, prospectId: p.id, name: p.name, position: p.position,
      source: meas.source, measuredOn: meas.measuredOn,
      from: onFileText(p),
      to: sizeText(patch.height ?? p.height, patch.weight ?? p.weight),
      patch, on: m.note == null,
      ...(notes.length ? { note: notes.join("; ") } : {}),
    });
  }
  return { changes, kept };
}

const numOf = (v: number | string | null | undefined): number | null => (v == null || v === "" ? null : Number(v));
const fortyText = (time: number, source: FortySource, weighIn: number | null) =>
  `${time.toFixed(2)}${source === "pro_day" ? " pro day" : " combine"}${weighIn != null ? ` at ${weighIn} lb` : ""}`;

/**
 * The 40s a pasted list would save, in pool order, and the ones it can't.
 * The rules Fill 40s keeps: a blank is filled, ticked; the combine's time
 * replaces a pro day's, ticked; a pro day never replaces the combine's (kept);
 * a time that differs from one you have from the same place comes in unticked.
 * The line's weight is saved as his weigh-in there. A line the size side would
 * untick (another position, another draft cycle) is unticked here too.
 */
export function pastedFortyChanges(
  pool: readonly SizeProspect[], matches: ReadonlyMap<string, SizeMatch>,
): { changes: SizeChange[]; kept: SizeKept[] } {
  const changes: SizeChange[] = [];
  const kept: SizeKept[] = [];
  for (const p of pool) {
    const m = matches.get(p.id);
    // Where he ran it: its own line when his size came from another event.
    const ran = m ? m.fortyFrom ?? m.measurement : null;
    const source = ran ? fortySourceOf(ran.source) : null;
    if (!m || !ran || m.forty == null || !source) continue;
    const cur = numOf(p.forty_time);
    const curSource: FortySource | null = cur == null ? null : p.forty_source ?? "combine";
    const curWeighIn = numOf(p.forty_weight);
    const weighIn = ran.weight;
    if (cur != null && curSource === "combine" && source === "pro_day") {
      kept.push({ id: p.id, name: p.name, why: `his combine 40 is on file (${cur.toFixed(2)}), and the combine's laser time outranks a hand-timed pro day` });
      continue;
    }
    const sameRun = cur === m.forty && curSource === source;
    if (sameRun && (weighIn == null || curWeighIn === weighIn)) continue;
    const differs = cur != null && curSource === source && cur !== m.forty;
    const notes = [
      m.note ?? null,
      differs ? `differs from the ${source === "pro_day" ? "pro day" : "combine"} time you have` : null,
      m.remark ?? null,
    ].filter((x): x is string => x != null);
    changes.push({
      key: `${p.id}|forty`, prospectId: p.id, name: p.name, position: p.position,
      source: ran.source, measuredOn: ran.measuredOn,
      from: `40 ${cur == null || curSource == null ? "blank" : fortyText(cur, curSource, curWeighIn)}`,
      to: fortyText(m.forty, source, weighIn),
      // A weigh-in from another run doesn't stay beside this time.
      patch: { forty_time: m.forty, forty_source: source, ...(weighIn != null ? { forty_weight: weighIn } : sameRun ? {} : { forty_weight: null }) },
      on: m.note == null && !differs,
      ...(notes.length ? { note: notes.join("; ") } : {}),
    });
  }
  return { changes, kept };
}

// ── Who is missing official numbers ─────────────────────────────────────────

export interface MissingOfficial {
  id: string;
  name: string;
  position: string;
  school: string | null;
  year: number | null;
  /** No measured size on file (his height and weight are listed ones). */
  size: boolean;
  /** No timed 40 on file (a projected one is not a timed one). */
  forty: boolean;
}

const POSITION_ORDER = ["QB", "RB", "WR", "TE"];

/** Every prospect in the pool with no measured size or no timed 40, by class, position and name. */
export function missingOfficial(pool: readonly SizeProspect[]): MissingOfficial[] {
  return pool
    .map((p): MissingOfficial => ({
      id: p.id, name: p.name, position: p.position, school: p.school, year: p.draft_class_year,
      size: p.size_source == null, forty: numOf(p.forty_time) == null,
    }))
    .filter((m) => m.size || m.forty)
    .sort((a, b) => (a.year ?? 0) - (b.year ?? 0)
      || POSITION_ORDER.indexOf(a.position) - POSITION_ORDER.indexOf(b.position) || a.name.localeCompare(b.name));
}

/**
 * The list as a request to paste into a search or AI tool: what to find (a
 * size from the combine, a pro day or an all-star game; a 40 from the combine
 * or a pro day), that nothing is to be estimated, one line an event in the
 * format this file's paste reads (name, position, school, height, weight, 40,
 * source, date, link), then one line a player with what he is missing.
 */
export function missingOfficialText(rows: readonly MissingOfficial[]): string {
  const years = [...new Set(rows.flatMap((r) => (r.year != null ? [r.year] : [])))].sort((a, b) => a - b);
  const classes = years.length === 0 ? "" : years.length === 1 ? `${years[0]} ` : `${years[0]} to ${years[years.length - 1]} `;
  const head = [
    `Find the official measurements for these ${classes}NFL draft prospects: height and weight as measured at the NFL combine, at the player's pro day or at an all-star game `
      + "(Senior Bowl, Shrine Bowl, Hula Bowl, American Bowl, HBCU Legacy Bowl and the like), and the 40-yard dash as timed at the combine or at his pro day.",
    "Rules:",
    "- Only measured numbers, each with a link to where you found it. Never a school roster's listed height or weight, never a projected or estimated 40.",
    "- If you can't find a number, leave it blank. Do not guess.",
    "- Height and weight: the combine's if he was measured there; otherwise the most recent of his pro day and his all-star game.",
    "- 40: the combine's if he ran there; otherwise his pro day's. The all-star games don't time a 40: leave it blank on an all-star line.",
    "- One line per player per event, with only that event's numbers on it. If his height and weight come from one event and his 40 from another, give two lines.",
    "- Nothing else on a line, in this exact order, separated by commas:",
    "Name, Position, School, Height, Weight, 40, Source, Date, Link",
    "- Height as feet, inches and eighths, like 6'1 3/8\". Weight in pounds. 40 in seconds, like 4.45. Source is one of: combine, pro day, Senior Bowl, Shrine Bowl, Hula Bowl, "
      + "or the name of the all-star game. Date as YYYY-MM-DD (the day he was measured; blank for the combine).",
    "",
    "Players, and what each is missing:",
  ];
  const lines = rows.map((r) => {
    const needs = r.size && r.forty ? "height, weight, 40" : r.size ? "height, weight" : "40";
    return `${[r.name, r.position, r.school ?? ""].filter(Boolean).join(", ")}${years.length > 1 && r.year != null ? ` (${r.year} class)` : ""}: ${needs}`;
  });
  return [...head, ...lines].join("\n");
}

// ── On file ─────────────────────────────────────────────────────────────────

/** His listed numbers back and the measurement off (Edit Bio → Back to listed). */
export function backToListedPatch(p: SizeProspect): {
  height: string; weight: number | null; size_source: null; size_measured_on: null; listed_height: null; listed_weight: null;
} {
  return {
    height: p.listed_height ?? "", weight: p.listed_weight ?? null,
    size_source: null, size_measured_on: null, listed_height: null, listed_weight: null,
  };
}

/** The chip after a measured size ("SB"), or null when it's listed. */
export function measuredShort(p: Pick<SizeProspect, "size_source">): string | null {
  return sizeSourceInfo(p.size_source)?.short ?? null;
}

/** The report page's fact after his size: "measured at the Senior Bowl (listed 6'1" 212)", or null when listed. */
export function measuredFact(p: Pick<SizeProspect, "size_source" | "listed_height" | "listed_weight">): string | null {
  const info = sizeSourceInfo(p.size_source);
  if (!info) return null;
  const listed = (p.listed_height ?? "").trim() || p.listed_weight != null ? ` (listed ${sizeText(p.listed_height, p.listed_weight)})` : "";
  return `measured ${info.at}${listed}`;
}

/** "Measured: Senior Bowl, Jan 27, 2027. Listed 6'1" 212.", or null when listed. */
export function measuredTitle(p: Pick<SizeProspect, "size_source" | "size_measured_on" | "listed_height" | "listed_weight">): string | null {
  const src = p.size_source ?? null;
  if (!src) return null;
  const listed = (p.listed_height ?? "").trim() || p.listed_weight != null
    ? ` Listed ${sizeText(p.listed_height, p.listed_weight)}.` : "";
  return `Measured: ${measuredText(src, p.size_measured_on)}.${listed}`;
}
