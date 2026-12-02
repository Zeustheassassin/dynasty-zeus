// ============================================================
// Offline: KeepTradeCut's daily Superflex value of every player and pick it
// has listed since 2020 (stage 27b of the 2026-11-30 Trade Finder rework
// plan; fit-price-timing.ts reads it for the seasons FantasyCalc doesn't keep).
// ============================================================
//   npx jiti scripts/model/fetch-keeptradecut-history.ts [--force] [--relist] [--limit N] [--archive-only] [--snapshots]
//
// Each player page on keeptradecut.com carries that player's whole value
// history in the page (`overallValue`: one {d: "yymmdd", v} a day since
// 2020-05-26). The script reads those pages one at a time, slowly, and keeps
// only the Superflex series and the facts a fit needs (position, birthday,
// draft year), in .model-data/keeptradecut/ (git-ignored, never the DB):
// index.json (the list and what became of each page) and <id>.json.
//
// What it does NOT read: the site's two bulk files (/dynasty-rankings/histories
// and /player-pool). Its robots.txt disallows them and they answer 403; player
// pages are allowed. A page answers only to its exact name, so the names come
// from two public lists: the site's ranking pages (today's 500) and the
// Internet Archive's index of every page name it has seen (retired players
// and the drafted classes' picks).
//
// A drafted class's pick pages are gone from the site. Their histories are
// read from the Internet Archive's last copy of each page. The site only put
// value histories on its pages from early 2025, so the 2021–2024 classes'
// copies carry none: --snapshots rebuilds their prices from the archive's
// dated copies of the trade calculator and rankings pages, each of which
// lists every pick's value that day (one copy near the 1st and the 16th of
// each month, saved to snapshots/<yyyymmdd>.json).
//
// Pace: one page every 4–5.5 seconds, one at a time. A 403 or 429 from the
// site stops the run at once (it is resumable: pages on disk are skipped
// unless --force). Public data, no key, no user data sent, a plain client name.
// ============================================================

import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const force = args.includes("--force");
const relist = args.includes("--relist");
const archiveOnly = args.includes("--archive-only");
const snapshotsOnly = args.includes("--snapshots");
const limitArg = args.indexOf("--limit");
const limit = limitArg >= 0 ? Number(args[limitArg + 1]) : Infinity;

const SITE = "https://keeptradecut.com";
const PAGE = "/dynasty-rankings/players/";
const ARCHIVE = "https://web.archive.org";
const UA = "price-history-reader/1.0 (personal research; one page every few seconds)";
const dir = path.join(process.cwd(), ".model-data", "keeptradecut");
const indexFile = path.join(dir, "index.json");
const RANKING_PAGES = 10;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pause = () => sleep(4_000 + Math.random() * 1_500);

class Blocked extends Error {}

interface Entry {
  id: number;
  /** Page names seen for this id, the one to try first at the front. */
  slugs: string[];
  /** On today's ranking pages. */
  current: boolean;
  /** What became of it: saved from the site, saved from the archive, or no page / no history anywhere. */
  status?: "live" | "archive" | "missing" | "empty";
}
interface Index { listedAt: string; entries: Entry[] }

export interface KtcFile {
  id: number;
  slug: string;
  name: string;
  pos: string;
  team: string | null;
  birthday: string | null;
  draftYear: number | null;
  seasonsExperience: number | null;
  pickRound: number | null;
  pickNum: number | null;
  source: "live" | "archive";
  /** The archive copy's timestamp (yyyymmddhhmmss) when the page came from there. */
  snapshot: string | null;
  fetchedAt: string;
  /** Superflex value by day: ["yymmdd", value]. */
  sf: Array<[string, number]>;
}

async function get(url: string, site: boolean): Promise<{ status: number; text: string }> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(90_000), headers: { "user-agent": UA, accept: "text/html,application/json" } });
      if (site && (res.status === 403 || res.status === 429)) throw new Blocked(`HTTP ${res.status} from the site for ${url}`);
      if (res.ok || res.status === 404) return { status: res.status, text: res.ok ? await res.text() : "" };
      if (attempt >= 3) return { status: res.status, text: "" };
    } catch (err) {
      if (err instanceof Blocked) throw err;
      if (attempt >= 3) return { status: 0, text: "" };
    }
    await sleep(15_000 * attempt);
  }
}

/** The JSON value that starts at `start` (an opening brace or bracket), found by matching brackets outside strings. */
function jsonAt(text: string, start: number): unknown {
  let depth = 0, inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") {
      depth--;
      if (depth === 0) return JSON.parse(text.slice(start, i + 1));
    }
  }
  return null;
}

/** The objects of a JSON array one at a time, so a page cut off mid-array still gives what came before the cut. */
function objectsAt(text: string, start: number): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  let i = start + 1;
  while (i < text.length) {
    while (i < text.length && text[i] !== "{" && text[i] !== "]") i++;
    if (text[i] !== "{") break;
    let depth = 0, inString = false, end = -1;
    for (let k = i; k < text.length; k++) {
      const c = text[k];
      if (inString) {
        if (c === "\\") k++;
        else if (c === '"') inString = false;
        continue;
      }
      if (c === '"') inString = true;
      else if (c === "{" || c === "[") depth++;
      else if (c === "}" || c === "]") {
        depth--;
        if (depth === 0) { end = k; break; }
      }
    }
    if (end < 0) break;
    try { out.push(JSON.parse(text.slice(i, end + 1)) as Record<string, unknown>); } catch { break; }
    i = end + 1;
  }
  return out;
}

export interface KtcSnapshot {
  /** The day the copy was taken, "yyyymmdd", and the archive's timestamp. */
  day: string;
  stamp: string;
  page: string;
  /** Superflex value of every pick listed that day: ["2023 Early 1st", 5862]. */
  picks: Array<[string, number]>;
}

/** The pages that list every pick's value. Most copies of the calculator were saved with a trade in the address
 *  (?var=…), so its copies are listed by prefix; the rankings page's sub-pages hold one position each and are left out. */
const SNAPSHOT_PAGES: ReadonlyArray<{ page: string; prefix: boolean }> = [{ page: "trade-calculator", prefix: true }, { page: "dynasty-rankings", prefix: false }];
/** The first and the last month a dated copy is needed for: before the site's own pick pages carry a history. */
const SNAPSHOT_FROM = [2020, 6], SNAPSHOT_TO = [2025, 6];
const SNAPSHOT_REACH = 7 * 86_400_000;
const MIN_PICKS = 24;

/** A dated copy near the 1st and the 16th of every month, from whichever page has one with the picks in it. */
async function saveSnapshots(): Promise<void> {
  const out = path.join(dir, "snapshots");
  fs.mkdirSync(out, { recursive: true });
  const stamps: Array<{ stamp: string; page: string; url: string; at: number }> = [];
  for (const { page, prefix } of SNAPSHOT_PAGES) {
    const cdx = await get(`${ARCHIVE}/cdx/search/cdx?url=keeptradecut.com/${page}${prefix ? "&matchType=prefix" : ""}&output=json&filter=statuscode:200&filter=mimetype:text/html&collapse=timestamp:8&fl=timestamp,original&from=${SNAPSHOT_FROM[0]}0101&to=${SNAPSHOT_TO[0]}1231&limit=6000`, false);
    await sleep(3_000);
    let rows: string[][] = [];
    try { rows = (JSON.parse(cdx.text || "[]") as string[][]).slice(1); } catch { rows = []; }
    for (const [stamp, url] of rows) stamps.push({ stamp, page, url, at: Date.UTC(Number(stamp.slice(0, 4)), Number(stamp.slice(4, 6)) - 1, Number(stamp.slice(6, 8))) });
    console.log(`${page}: ${rows.length} days with a copy`);
  }
  const triedFile = path.join(out, "tried.json");
  const tried = new Set<string>(fs.existsSync(triedFile) ? (JSON.parse(fs.readFileSync(triedFile, "utf8")) as string[]) : []);
  const have = () => fs.readdirSync(out).filter((n) => /^d{8}.json$/.test(n)).map((n) => Date.UTC(Number(n.slice(0, 4)), Number(n.slice(4, 6)) - 1, Number(n.slice(6, 8))));
  let saved = 0, asked = 0;
  for (let y = SNAPSHOT_FROM[0]; y <= SNAPSHOT_TO[0]; y++) for (let m = 0; m < 12; m++) for (const d of [1, 16]) {
    if (y === SNAPSHOT_FROM[0] && m + 1 < SNAPSHOT_FROM[1]) continue;
    if (y === SNAPSHOT_TO[0] && m + 1 > SNAPSHOT_TO[1]) continue;
    const knot = Date.UTC(y, m, d);
    if (have().some((at) => Math.abs(at - knot) <= 3 * 86_400_000)) continue;
    const near = stamps.filter((x) => Math.abs(x.at - knot) <= SNAPSHOT_REACH && !tried.has(x.stamp)).sort((a, b) => Math.abs(a.at - knot) - Math.abs(b.at - knot));
    for (const cand of near.slice(0, 4)) {
      const res = await get(`${ARCHIVE}/web/${cand.stamp}id_/${cand.url}`, false);
      asked++;
      tried.add(cand.stamp);
      await sleep(3_000);
      const at = res.text.indexOf("var playersArray = [");
      const picks: Array<[string, number]> = [];
      if (at >= 0) {
        for (const a of objectsAt(res.text, res.text.indexOf("[", at))) {
          const value = (a.superflexValues as { value?: number } | undefined)?.value;
          if (a.position === "RDP" && typeof a.playerName === "string" && typeof value === "number" && value > 0) picks.push([a.playerName, value]);
        }
      }
      if (picks.length < MIN_PICKS) continue;
      const day = cand.stamp.slice(0, 8);
      const file: KtcSnapshot = { day, stamp: cand.stamp, page: cand.page, picks };
      fs.writeFileSync(path.join(out, `${day}.json`), JSON.stringify(file));
      saved++;
      break;
    }
    fs.writeFileSync(triedFile, JSON.stringify([...tried]));
    if ((saved + 1) % 10 === 0) console.log(`${saved} dated copies saved (${asked} asked for), at ${y}-${String(m + 1).padStart(2, "0")}`);
  }
  console.log(`dated copies: ${saved} saved, ${asked} asked for → ${out}`);
}

function afterVar(html: string, name: string): unknown {
  const at = html.indexOf(`var ${name} = {`);
  if (at < 0) return null;
  try { return jsonAt(html, html.indexOf("{", at)); } catch { return null; }
}

/** A page's player facts and Superflex series: today's pages hold the series in a JSON block, older copies in a script variable. */
function parsePage(html: string): { player: Record<string, unknown>; sf: Array<[string, number]> } | null {
  const player = afterVar(html, "player") as Record<string, unknown> | null;
  if (!player) return null;
  let data: { overallValue?: Array<{ d: string; v: number }> } | null = null;
  const block = html.indexOf('id="pd-superflex"');
  if (block >= 0) {
    try { data = JSON.parse(html.slice(html.indexOf(">", block) + 1, html.indexOf("</script>", block))); } catch { data = null; }
  }
  if (!data) data = afterVar(html, "playerSuperflex") as typeof data;
  const sf: Array<[string, number]> = [];
  for (const row of data?.overallValue ?? []) if (/^\d{6}$/.test(String(row.d)) && Number.isFinite(row.v)) sf.push([String(row.d), Number(row.v)]);
  return { player, sf };
}

const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function toFile(entry: Entry, slug: string, parsed: NonNullable<ReturnType<typeof parsePage>>, source: "live" | "archive", snapshot: string | null): KtcFile {
  const p = parsed.player;
  return {
    id: entry.id, slug, name: text(p.playerName) ?? slug, pos: text(p.position) ?? "", team: text(p.team),
    birthday: text(p.birthday), draftYear: num(p.draftYear), seasonsExperience: num(p.seasonsExperience),
    pickRound: num(p.pickRound), pickNum: num(p.pickNum), source, snapshot, fetchedAt: new Date().toISOString(), sf: parsed.sf,
  };
}

const slugsIn = (html: string): string[] => [...new Set([...html.matchAll(/dynasty-rankings\/players\/([a-z0-9.%'-]+-\d+)/g)].map((m) => decodeURIComponent(m[1]).toLowerCase()))];
const idOf = (slug: string): number => Number(/-(\d+)$/.exec(slug)?.[1] ?? NaN);
const pickSeason = (slug: string): number | null => { const m = /^(20\d\d)-(early|mid|late)-(1st|2nd|3rd|4th)-\d+$/.exec(slug); return m ? Number(m[1]) : null; };

async function buildList(): Promise<Index> {
  const byId = new Map<number, Entry>();
  const add = (slug: string, current: boolean) => {
    const id = idOf(slug);
    if (!Number.isFinite(id)) return;
    const e = byId.get(id) ?? { id, slugs: [], current: false };
    if (current) { e.current = true; e.slugs = [slug, ...e.slugs.filter((s) => s !== slug)]; }
    else if (!e.slugs.includes(slug)) e.slugs.push(slug);
    byId.set(id, e);
  };
  // Every page name the Internet Archive has seen.
  const cdx = await get(`${ARCHIVE}/cdx/search/cdx?url=keeptradecut.com${PAGE}*&output=json&filter=statuscode:200&collapse=urlkey&fl=original&limit=8000`, false);
  if (!cdx.text) throw new Error(`the archive's list did not answer (HTTP ${cdx.status}); run again`);
  for (const [url] of (JSON.parse(cdx.text) as string[][]).slice(1)) {
    const slug = decodeURIComponent(url.split(PAGE)[1] ?? "").split(/[?#/]/)[0].toLowerCase();
    if (/-\d+$/.test(slug)) add(slug, false);
  }
  console.log(`${byId.size} pages named by the archive`);
  // Today's list, 50 a page.
  for (let page = 0; page < RANKING_PAGES; page++) {
    const res = await get(`${SITE}/dynasty-rankings?page=${page}&filters=QB|WR|RB|TE|RDP&format=2`, true);
    for (const slug of slugsIn(res.text)) add(slug, true);
    await pause();
  }
  const entries = [...byId.values()].sort((a, b) => Number(b.current) - Number(a.current) || b.id - a.id);
  console.log(`${entries.length} pages in all, ${entries.filter((e) => e.current).length} on today's ranking pages`);
  return { listedAt: new Date().toISOString(), entries };
}

/** The archive's newest copy of a page that still holds a value history. */
async function fromArchive(entry: Entry): Promise<KtcFile | null> {
  for (const slug of entry.slugs) {
    const cdx = await get(`${ARCHIVE}/cdx/search/cdx?url=keeptradecut.com${PAGE}${encodeURIComponent(slug)}&output=json&filter=statuscode:200&fl=timestamp&limit=-6`, false);
    await sleep(2_500);
    let stamps: string[] = [];
    try { stamps = (JSON.parse(cdx.text || "[]") as string[][]).slice(1).map((r) => r[0]).reverse(); } catch { stamps = []; }
    for (const stamp of stamps.slice(0, 3)) {
      const res = await get(`${ARCHIVE}/web/${stamp}id_/${SITE}${PAGE}${slug}`, false);
      await sleep(2_500);
      const parsed = res.text ? parsePage(res.text) : null;
      if (parsed?.sf.length) return toFile(entry, slug, parsed, "archive", stamp);
    }
  }
  return null;
}

async function main() {
  fs.mkdirSync(dir, { recursive: true });
  if (snapshotsOnly) return saveSnapshots();
  let index: Index;
  if (!relist && fs.existsSync(indexFile)) index = JSON.parse(fs.readFileSync(indexFile, "utf8")) as Index;
  else {
    const old: Index | null = fs.existsSync(indexFile) ? (JSON.parse(fs.readFileSync(indexFile, "utf8")) as Index) : null;
    index = await buildList();
    for (const e of index.entries) e.status = old?.entries.find((o) => o.id === e.id)?.status;
  }
  // An --archive-only pass can run beside the main one (another host): it leaves the shared list alone.
  const saveIndex = () => { if (!archiveOnly || !fs.existsSync(indexFile)) fs.writeFileSync(indexFile, JSON.stringify(index)); };
  saveIndex();

  const thisYear = new Date().getUTCFullYear();
  let saved = 0, skipped = 0, missing = 0, done = 0;
  try {
    for (const entry of index.entries) {
      if (done >= limit) break;
      const file = path.join(dir, `${entry.id}.json`);
      if (!force && (fs.existsSync(file) || entry.status === "missing" || entry.status === "empty")) { skipped++; continue; }
      // A drafted class's pick pages are gone from the site: straight to the archive.
      const season = pickSeason(entry.slugs[0]);
      const drafted = season != null && season <= thisYear;
      let out: KtcFile | null = null, sawPage = false;
      if (!drafted && !archiveOnly) {
        for (const slug of entry.slugs) {
          const res = await get(`${SITE}${PAGE}${slug}`, true);
          await pause();
          const parsed = res.text ? parsePage(res.text) : null;
          if (parsed) { sawPage = true; if (parsed.sf.length) { out = toFile(entry, slug, parsed, "live", null); break; } }
        }
      } else if (!drafted) continue;
      if (!out && (drafted || !sawPage)) out = await fromArchive(entry);
      done++;
      if (out) {
        fs.writeFileSync(file, JSON.stringify(out));
        entry.status = out.source;
        saved++;
      } else {
        entry.status = sawPage ? "empty" : "missing";
        missing++;
      }
      if (done % 20 === 0) { saveIndex(); console.log(`${done} read (${saved} saved, ${missing} without a history), last ${entry.slugs[0]}: ${out?.sf.length ?? 0} days`); }
    }
  } catch (err) {
    saveIndex();
    if (err instanceof Blocked) { console.error(`STOPPED: ${err.message}. Nothing more was asked for. Wait a day before running again.`); process.exit(2); }
    throw err;
  }
  saveIndex();
  console.log(`saved ${saved}, already on disk or known empty ${skipped}, without a history ${missing} → ${dir}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
