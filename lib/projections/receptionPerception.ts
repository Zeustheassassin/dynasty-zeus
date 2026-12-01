// ============================================================
// Reception Perception (stage 14 of the 2026-11-29 prediction-model plan):
// the user's seven "Full History" CSV exports (NFL wide receivers, one row
// per player-season, 2014 on) read into one record per player-season.
// Pure and client-safe: the Projections Hub's import and the offline fits
// (scripts/model/rpData.ts) parse the same way.
// ============================================================
// The files are a paid subscription's data: they stay outside the repo (the
// GitHub repo is public) and the rows live in Supabase (migration 119), never
// in committed JSON.
//
// What the files look like (2026-11-30):
//   Route Percentage         Total Routes + the share of his routes by type
//   Success Rate by Route    the same columns: success % on each route
//   Success Rate vs. Coverage  man / zone / double / press attempts and
//                            success %, and how often he saw each
//   Alignment Data           snaps, outside / slot / backfield %, on and off
//                            the line %
//   Target Data              target %, catch %, drop %
//   Contested Catch          contested targets and catch %
//   Tackle Breaking data     open-field attempts and broken-tackle %
// Their quirks, handled here:
//   - some names carry the profile link in front ("https://…||Name")
//   - "*" after a name = a partial season (few charted snaps)
//   - spellings drift between seasons (Jr / Jr., D.K. / DK, Gabe / Gabriel)
//   - a few player-seasons repeat one of his earlier seasons' numbers exactly
//     in some of the files (a copied row, mostly 2014 / 2015 numbers under
//     2016): each repeated table is flagged (copied) and left out of fits
//   - a few rows carry the wrong year in one file (Chris Hogan's coverage
//     row is dated 2016, his other six 2017): a stray one- or two-table
//     record next to a season of his that lacks exactly those tables is
//     folded into it (mergeStrayYears)
//   - no team and no X / Z column: the team comes from nflverse by player
//     and season, the role from the alignment numbers (rpRole)
// ============================================================

// ── CSV ──────────────────────────────────────────────────────

/** A CSV's rows (quoted fields, doubled quotes, commas and line breaks inside quotes; a leading BOM dropped). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length) {
    row.push(field);
    if (row.length > 1 || row[0] !== "") rows.push(row);
  }
  return rows;
}

// ── Names ────────────────────────────────────────────────────

/** First names that appear in two spellings (the short one is the key's). */
const FIRST_NAME_ALIASES: Readonly<Record<string, string>> = {
  gabriel: "gabe", joshua: "josh", michael: "mike", christopher: "chris", william: "will", matthew: "matt", kenneth: "kenny",
  robert: "robbie", nicholas: "nick", benjamin: "ben", zachary: "zach", zack: "zach", joseph: "joe", jonathan: "jon", jonathon: "jon",
  timothy: "tim", thomas: "tom", samuel: "sam", daniel: "dan", andrew: "andy", cameron: "cam", terrance: "terrence", mitchell: "mitch",
  devante: "davante", olabisi: "bisi", deandre: "deandre", equanimeous: "equanimeous",
};
const SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv", "v"]);

/** A raw Player cell → the name, the profile link when the cell carries one, and the partial-season mark. */
export function cleanRpName(raw: string): { name: string; url: string | null; partial: boolean } {
  let s = raw.trim();
  let url: string | null = null;
  const bar = s.indexOf("||");
  if (bar >= 0) {
    const head = s.slice(0, bar).trim();
    if (/^https?:\/\//i.test(head)) url = head;
    s = s.slice(bar + 2).trim();
  }
  const partial = s.includes("*");
  return { name: s.replace(/\*/g, "").replace(/\s+/g, " ").trim(), url, partial };
}

/** A name's key: lower case, no punctuation or accents, no Jr / III, the short first name ("gabe davis"). One player
 *  keeps one key through the files' spelling changes, and nflverse / Sleeper names reduce to the same key. */
export function rpNameKey(name: string): string {
  const parts = name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[.'’`]/g, "").replace(/[^a-z0-9 -]/g, " ").replace(/-/g, " ").split(/\s+/).filter(Boolean);
  while (parts.length > 1 && SUFFIXES.has(parts[parts.length - 1])) parts.pop();
  if (parts.length) parts[0] = FIRST_NAME_ALIASES[parts[0]] ?? parts[0];
  return parts.join(" ");
}

// ── The record ───────────────────────────────────────────────

export const RP_ROUTES = ["screen", "slant", "curl", "dig", "post", "nine", "corner", "out", "comeback", "flat", "other"] as const;
export type RpRoute = (typeof RP_ROUTES)[number];
export const RP_ROUTE_LABEL: Readonly<Record<RpRoute, string>> = {
  screen: "Screen", slant: "Slant", curl: "Curl", dig: "Dig", post: "Post", nine: "Nine", corner: "Corner", out: "Out", comeback: "Comeback", flat: "Flat", other: "Other",
};

export type RpRouteTable = Record<RpRoute, number | null>;

/** Every number as the files give it: percentages are 0–100. */
export interface RpData {
  /** Routes charted (the route files' Total Routes). */
  routes: number | null;
  /** Share of his routes by type (%). */
  routePct: RpRouteTable | null;
  /** Success rate by route (%). */
  routeSuccess: RpRouteTable | null;
  coverage: {
    manAtt: number | null; manSr: number | null; zoneAtt: number | null; zoneSr: number | null; dblAtt: number | null; dblSr: number | null;
    pressAtt: number | null; pressSr: number | null; routes: number | null; pressPct: number | null; manPct: number | null; zonePct: number | null; doublePct: number | null;
  } | null;
  alignment: {
    snaps: number | null; outside: number | null; lwide: number | null; rwide: number | null; slot: number | null; backfield: number | null;
    offLos: number | null; onLos: number | null;
  } | null;
  target: { routes: number | null; targetPct: number | null; recRate: number | null; catchPct: number | null; dropPct: number | null } | null;
  contested: { targets: number | null; contestedTargets: number | null; contestedPct: number | null; contestedCatchPct: number | null } | null;
  tackle: { openSpaceAtt: number | null; openSpacePct: number | null; brokenPct: number | null; onePct: number | null; twoPlusPct: number | null } | null;
}

export interface RpSeason extends RpData {
  /** rpNameKey of the name. */
  key: string;
  name: string;
  season: number;
  /** "*" in the files: a partial season. */
  partial: boolean;
  url: string | null;
  /** Tables that repeat one of his earlier seasons exactly (a copied row): table → that season. Empty = none. */
  copied: Partial<Record<RpFileKind, number>>;
}

export const RP_FILE_KINDS = ["routePct", "routeSuccess", "coverage", "alignment", "target", "contested", "tackle"] as const;
export type RpFileKind = (typeof RP_FILE_KINDS)[number];
export const RP_FILE_LABEL: Readonly<Record<RpFileKind, string>> = {
  routePct: "Route Percentage", routeSuccess: "Success Rate by Route", coverage: "Success Rate vs. Coverage", alignment: "Alignment Data",
  target: "Target Data", contested: "Contested Catch", tackle: "Tackle Breaking data",
};

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9%+]/g, "");

/**
 * Which of the seven files this is, from its header (and, for the two route files, whose headers are the same, the
 * file name, else the numbers: route shares add up to about 100 a row, success rates don't). Null = not one of them.
 */
export function rpFileKind(fileName: string, rows: readonly string[][]): RpFileKind | null {
  const header = (rows[0] ?? []).map(norm);
  const has = (h: string) => header.includes(norm(h));
  if (!has("Player") || !has("Year")) return null;
  if (has("Outside%") && has("On LOS%")) return "alignment";
  if (has("Contested Tar")) return "contested";
  if (has("SR v Man")) return "coverage";
  if (has("Open Space Att")) return "tackle";
  if (has("Target%")) return "target";
  if (has("Total Routes") && has("Slant")) {
    const n = fileName.toLowerCase();
    if (/success/.test(n)) return "routeSuccess";
    if (/percent|route\s*%|pct/.test(n)) return "routePct";
    const first = header.indexOf(norm("Screen"));
    const body = rows.slice(1, 60);
    const near100 = body.filter((r) => Math.abs(r.slice(first, first + RP_ROUTES.length).reduce((s, v) => s + (Number(v) || 0), 0) - 100) <= 4).length;
    return near100 >= body.length * 0.7 ? "routePct" : "routeSuccess";
  }
  return null;
}

const num = (v: string | undefined): number | null => {
  if (v == null) return null;
  const s = v.trim().replace(/%$/, "");
  if (s === "" || s === "-" || s === "–" || /^n\/?a$/i.test(s)) return null;
  const x = Number(s);
  return Number.isFinite(x) ? x : null;
};

const emptyData = (): RpData => ({ routes: null, routePct: null, routeSuccess: null, coverage: null, alignment: null, target: null, contested: null, tackle: null });

export interface RpFileInput {
  name: string;
  text: string;
}

export interface RpParseResult {
  seasons: RpSeason[];
  /** The kinds read, and how many rows each gave. */
  files: Partial<Record<RpFileKind, { name: string; rows: number }>>;
  /** Kinds not among the files given. */
  missing: RpFileKind[];
  /** Files that aren't one of the seven, rows without a name or a year, a kind given twice. */
  issues: string[];
}

/** The seven files (any subset, any file names) → one record per player-season, copied rows flagged. */
export function parseRpFiles(inputs: readonly RpFileInput[]): RpParseResult {
  const byKey = new Map<string, RpSeason>();
  const files: RpParseResult["files"] = {};
  const issues: string[] = [];
  for (const input of inputs) {
    const rows = parseCsv(input.text);
    const kind = rpFileKind(input.name, rows);
    if (!kind) {
      issues.push(`${input.name}: not one of the seven Reception Perception files (header not recognized)`);
      continue;
    }
    if (files[kind]) {
      issues.push(`${input.name}: a second ${RP_FILE_LABEL[kind]} file (kept ${files[kind]!.name})`);
      continue;
    }
    const header = rows[0].map(norm);
    const col = (h: string) => header.indexOf(norm(h));
    const get = (r: readonly string[], h: string) => num(r[col(h)]);
    let count = 0;
    for (const r of rows.slice(1)) {
      const { name, url, partial } = cleanRpName(r[col("Player")] ?? "");
      const season = num(r[col("Year")]);
      if (!name || season == null || season < 2000 || season > 2100) {
        if (r.some((c) => c.trim() !== "")) issues.push(`${input.name}: a row without a player or a year (${r.slice(0, 2).join(", ")})`);
        continue;
      }
      const key = rpNameKey(name);
      const id = `${key}|${season}`;
      let s = byKey.get(id);
      if (!s) byKey.set(id, (s = { key, name, season, partial, url, copied: {}, ...emptyData() }));
      if (partial) s.partial = true;
      if (url && !s.url) s.url = url;
      const routeTable = (): RpRouteTable => Object.fromEntries(RP_ROUTES.map((k) => [k, get(r, RP_ROUTE_LABEL[k])])) as RpRouteTable;
      if (kind === "routePct") { s.routePct = routeTable(); s.routes = get(r, "Total Routes") ?? s.routes; }
      else if (kind === "routeSuccess") { s.routeSuccess = routeTable(); s.routes = s.routes ?? get(r, "Total Routes"); }
      else if (kind === "coverage") {
        s.coverage = {
          manAtt: get(r, "Man Att"), manSr: get(r, "SR v Man"), zoneAtt: get(r, "Zone Att"), zoneSr: get(r, "SR v Zone"), dblAtt: get(r, "Dbl Att"),
          dblSr: get(r, "SR v Dlbl") ?? get(r, "SR v Dbl") ?? get(r, "SR v Double"), pressAtt: get(r, "Press Att"), pressSr: get(r, "SR v Press"), routes: get(r, "Routes"),
          pressPct: get(r, "Press%"), manPct: get(r, "Man%"), zonePct: get(r, "Zone%"), doublePct: get(r, "Double%"),
        };
      } else if (kind === "alignment") {
        s.alignment = {
          snaps: get(r, "Snaps"), outside: get(r, "Outside%"), lwide: get(r, "LWide%"), rwide: get(r, "RWide%"), slot: get(r, "Slot%"),
          backfield: get(r, "Backfield%"), offLos: get(r, "Off LOS%"), onLos: get(r, "On LOS%"),
        };
      } else if (kind === "target") {
        s.target = { routes: get(r, "Tot Routes") ?? get(r, "Total Routes"), targetPct: get(r, "Target%"), recRate: get(r, "Rec Rate"), catchPct: get(r, "Catch%"), dropPct: get(r, "Drop%") };
      } else if (kind === "contested") {
        s.contested = { targets: get(r, "Tar"), contestedTargets: get(r, "Contested Tar"), contestedPct: get(r, "Contested Tar%"), contestedCatchPct: get(r, "Contested Catch%") };
      } else {
        s.tackle = {
          openSpaceAtt: get(r, "Open Space Att"), openSpacePct: get(r, "Open Space %"), brokenPct: get(r, "Broken Tackle %"),
          onePct: get(r, "1 Broken Tackle %"), twoPlusPct: get(r, "2+ Broken Tackle %"),
        };
      }
      count++;
    }
    files[kind] = { name: input.name, rows: count };
  }
  const seasons = mergeStrayYears([...byKey.values()], issues).sort((a, b) => a.key.localeCompare(b.key) || a.season - b.season);
  markCopies(seasons);
  return { seasons, files, missing: RP_FILE_KINDS.filter((k) => !files[k]), issues };
}

const kindsOf = (s: RpData): RpFileKind[] => RP_FILE_KINDS.filter((k) => s[k] != null);

/** A stray record holds at most this many of the seven tables. */
const STRAY_MAX_TABLES = 2;

/**
 * A row dated a year off in one file shows up as a player-season with one or two tables, next to a season of his that
 * lacks exactly those: the stray tables are folded into that season (when one neighbor fits, a year either side) and
 * the stray record dropped. Anything else is left as it is (an incomplete season).
 */
export function mergeStrayYears(seasons: RpSeason[], issues: string[] = []): RpSeason[] {
  const byPlayer = new Map<string, RpSeason[]>();
  for (const s of seasons) (byPlayer.get(s.key) ?? byPlayer.set(s.key, []).get(s.key)!).push(s);
  const drop = new Set<RpSeason>();
  for (const list of byPlayer.values()) {
    for (const stray of list) {
      const kinds = kindsOf(stray);
      if (kinds.length === 0 || kinds.length > STRAY_MAX_TABLES) continue;
      const fits = list.filter((o) => o !== stray && !drop.has(o) && Math.abs(o.season - stray.season) === 1 && kindsOf(o).length > STRAY_MAX_TABLES && kinds.every((k) => o[k] == null));
      if (fits.length !== 1) continue;
      const into = fits[0];
      const data = into as unknown as Record<RpFileKind, unknown>;
      for (const k of kinds) data[k] = stray[k];
      into.routes = into.routes ?? stray.routes;
      into.partial = into.partial || stray.partial;
      into.url = into.url ?? stray.url;
      drop.add(stray);
      issues.push(`${stray.name}: the ${kinds.map((k) => RP_FILE_LABEL[k]).join(" and ")} row dated ${stray.season} read as ${into.season} (his other tables are)`);
    }
  }
  return seasons.filter((s) => !drop.has(s));
}

/** Flags each table of a player-season that repeats the same table of one of his earlier seasons exactly. Mutates. */
export function markCopies(seasons: RpSeason[]): void {
  const byPlayer = new Map<string, RpSeason[]>();
  for (const s of seasons) (byPlayer.get(s.key) ?? byPlayer.set(s.key, []).get(s.key)!).push(s);
  for (const list of byPlayer.values()) {
    list.sort((a, b) => a.season - b.season);
    const seen = new Map<string, number>();
    for (const s of list) {
      s.copied = {};
      for (const k of RP_FILE_KINDS) {
        if (s[k] == null) continue;
        const sig = `${k}|${JSON.stringify(s[k])}`;
        const earlier = seen.get(sig);
        if (earlier != null) s.copied[k] = earlier;
        else seen.set(sig, s.season);
      }
    }
  }
}

// ── Role: X / Z / Slot from the alignment numbers ────────────
// The files give outside / slot / backfield and, separately, on / off the line. Measured on the 2014–2025 files: a
// receiver is on the line on about 81% of outside snaps and 3% of slot snaps, so "on the line" is the norm outside,
// not the mark of an X. What tells an X from a Z is how he compares with the other outside receivers: the X types are
// on the line nearly every outside snap, the Z types are off it far more than most (no player's numbers here: the
// files are paid data and this repo is public). So the role reads his on-the-line rate on outside snaps as a percentile among
// outside receivers (the user's 11/29 point: compare in percentiles), not as a raw share.

export const RP_ROLES = ["X", "Z", "Slot"] as const;
export type RpRole = (typeof RP_ROLES)[number];

const insideShare = (a: NonNullable<RpData["alignment"]>) => ((a.slot ?? 0) + (a.backfield ?? 0)) / 100;

/** A receiver counts among the outside receivers (the X / Z scale) at this share of snaps outside. */
export const RP_OUTSIDE_MIN = 0.5;
/** At or above this percentile of the outside receivers' on-the-line rate he is an X; at or below RP_Z_MAX_PCT a Z;
 *  between the two he plays both ("X / Z"). */
export const RP_X_MIN_PCT = 60;
export const RP_Z_MAX_PCT = 33;
/** A second role is named when it holds at least this share of his snaps (slot next to an outside role, or the reverse). */
export const RP_SECOND_ROLE_MIN = 0.3;

export interface RpRoleScale {
  /** The league's on-the-line rate on outside and on slot / backfield snaps (least squares over the player-seasons). */
  outsideOnLine: number;
  insideOnLine: number;
  /** The outside receivers' own on-the-line rates on outside snaps, sorted. */
  rates: number[];
}

/** His on-the-line rate on outside snaps, taking the league's rate for his slot snaps. Null without the numbers. */
export function rpOutsideOnLine(a: RpData["alignment"], insideOnLine: number): number | null {
  if (!a || a.outside == null || a.onLos == null || !(a.outside > 0)) return null;
  return Math.min(1, Math.max(0, (a.onLos / 100 - insideOnLine * insideShare(a)) / (a.outside / 100)));
}

/** The scale the roles are read on, from the given player-seasons (pass rpUsable's). */
export function rpRoleScale(seasons: readonly RpSeason[]): RpRoleScale {
  let soo = 0, sii = 0, soi = 0, soy = 0, siy = 0;
  const rows = seasons.filter((s) => s.alignment && s.alignment.outside != null && s.alignment.onLos != null);
  for (const s of rows) {
    const al = s.alignment!;
    const o = al.outside! / 100, i = insideShare(al), y = al.onLos! / 100;
    soo += o * o; sii += i * i; soi += o * i; soy += o * y; siy += i * y;
  }
  const det = soo * sii - soi * soi;
  const outsideOnLine = det > 1e-9 ? (soy * sii - siy * soi) / det : 0.8;
  const insideOnLine = det > 1e-9 ? Math.min(1, Math.max(0, (siy * soo - soy * soi) / det)) : 0;
  const rates: number[] = [];
  for (const s of rows) {
    const al = s.alignment!;
    if (al.outside! / 100 / (al.outside! / 100 + insideShare(al) || 1) < RP_OUTSIDE_MIN) continue;
    const r = rpOutsideOnLine(al, insideOnLine);
    if (r != null) rates.push(r);
  }
  return { outsideOnLine, insideOnLine, rates: rates.sort((x, y) => x - y) };
}

export interface RpRoleRead {
  role: RpRole;
  second: RpRole | null;
  /** Share of his snaps outside / in the slot or backfield (adding up to 1). */
  outside: number;
  slot: number;
  /** His on-the-line rate on outside snaps, and where it falls among outside receivers (0–100). */
  onLine: number | null;
  onLinePct: number | null;
}

/** His role: Slot when most of his snaps are inside, else X / Z by his on-the-line percentile among outside receivers;
 *  a second role when he plays it RP_SECOND_ROLE_MIN of the time (or sits between the X and Z cuts). */
export function rpRole(a: RpData["alignment"], scale: RpRoleScale): RpRoleRead | null {
  if (!a || a.outside == null) return null;
  const inside = insideShare(a);
  const total = a.outside / 100 + inside;
  if (!(total > 0)) return null;
  const outside = a.outside / 100 / total;
  const onLine = rpOutsideOnLine(a, scale.insideOnLine);
  const onLinePct = onLine == null ? null : percentileOf(scale.rates, onLine);
  const outsideRole: RpRole = onLinePct != null && onLinePct <= RP_Z_MAX_PCT ? "Z" : "X";
  const both = onLinePct != null && onLinePct > RP_Z_MAX_PCT && onLinePct < RP_X_MIN_PCT;
  if (outside < RP_OUTSIDE_MIN) return { role: "Slot", second: outside >= RP_SECOND_ROLE_MIN ? outsideRole : null, outside, slot: 1 - outside, onLine, onLinePct };
  const second: RpRole | null = both ? "Z" : 1 - outside >= RP_SECOND_ROLE_MIN ? "Slot" : null;
  return { role: outsideRole, second, outside, slot: 1 - outside, onLine, onLinePct };
}

export const rpRoleLabel = (r: { role: RpRole; second: RpRole | null } | null): string => (r ? (r.second ? `${r.role} / ${r.second}` : r.role) : "–");

// ── Matching to players ──────────────────────────────────────

/** A player a row may belong to. */
export interface RpCandidate {
  id: string;
  name: string;
  position: string | null;
  /** Seasons he was on an NFL roster (null = unknown: any season). */
  seasons?: ReadonlySet<number> | null;
  /** Season → his targets (two players with one name: the one the files chart is the one with the volume). */
  targets?: ReadonlyMap<number, number> | null;
}

/** Two players share the name: the busier one that season is taken when he has at least this many times the other's targets. */
export const RP_NAME_TIE_RATIO = 2;

const lastAndInitial = (key: string) => {
  const parts = key.split(" ");
  return parts.length >= 2 ? `${parts[0][0]}|${parts.slice(1).join(" ")}` : key;
};

/**
 * Each row's player id (`${key}|${season}` → id), by name: the same key among wide receivers on a roster that season,
 * else among any position (a receiver listed elsewhere), else the same last name and first initial when only one
 * receiver fits. A name that fits two players stays unmatched.
 */
export function matchRpPlayers(seasons: readonly RpSeason[], candidates: readonly RpCandidate[]): { ids: Map<string, string>; unmatched: RpSeason[] } {
  const byKey = new Map<string, RpCandidate[]>();
  const byInitial = new Map<string, RpCandidate[]>();
  for (const c of candidates) {
    const k = rpNameKey(c.name);
    (byKey.get(k) ?? byKey.set(k, []).get(k)!).push(c);
    if (c.position === "WR") (byInitial.get(lastAndInitial(k)) ?? byInitial.set(lastAndInitial(k), []).get(lastAndInitial(k))!).push(c);
  }
  const active = (c: RpCandidate, season: number) => !c.seasons || c.seasons.has(season);
  const one = (list: RpCandidate[] | undefined, season: number): RpCandidate | null => {
    if (!list?.length) return null;
    const pick = (pool: RpCandidate[]) => {
      const ids = new Set(pool.map((c) => c.id));
      if (ids.size === 1) return pool[0];
      if (ids.size === 0) return null;
      const ranked = [...pool].sort((a, b) => (b.targets?.get(season) ?? 0) - (a.targets?.get(season) ?? 0));
      const top = ranked[0].targets?.get(season) ?? 0, next = ranked[1].targets?.get(season) ?? 0;
      return top > 0 && top >= RP_NAME_TIE_RATIO * next ? ranked[0] : null;
    };
    const wr = list.filter((c) => c.position === "WR");
    return pick(wr.filter((c) => active(c, season))) ?? pick(list.filter((c) => active(c, season))) ?? pick(wr) ?? pick(list);
  };
  const ids = new Map<string, string>();
  const unmatched: RpSeason[] = [];
  for (const s of seasons) {
    const hit = one(byKey.get(s.key), s.season) ?? one(byInitial.get(lastAndInitial(s.key)), s.season);
    if (hit) ids.set(`${s.key}|${s.season}`, hit.id);
    else unmatched.push(s);
  }
  return { ids, unmatched };
}

// ── Percentiles (the user's 11/29 point: compare in percentiles, not raw rates) ──

/** The sorted values of one number over the given player-seasons (nulls dropped). */
export function rpValues(seasons: readonly RpSeason[], pick: (s: RpSeason) => number | null | undefined): number[] {
  const out: number[] = [];
  for (const s of seasons) {
    const v = pick(s);
    if (v != null && Number.isFinite(v)) out.push(v);
  }
  return out.sort((a, b) => a - b);
}

/** Where `x` falls among sorted values, 0–100 (ties count half). Null with no values. */
export function percentileOf(sorted: readonly number[], x: number): number | null {
  if (sorted.length === 0) return null;
  let below = 0, same = 0;
  for (const v of sorted) {
    if (v < x) below++;
    else if (v === x) same++;
  }
  return (100 * (below + same / 2)) / sorted.length;
}

/** The rows a fit or a distribution reads: each season with its copied tables blanked (a season left with none is dropped). */
export function rpUsable(seasons: readonly RpSeason[]): RpSeason[] {
  const out: RpSeason[] = [];
  for (const s of seasons) {
    const copied = Object.keys(s.copied) as RpFileKind[];
    if (copied.length === 0) { out.push(s); continue; }
    const clean: RpSeason = { ...s };
    const data = clean as unknown as Record<RpFileKind, unknown>;
    for (const k of copied) data[k] = null;
    if (kindsOf(clean).length > 0) out.push(clean);
  }
  return out;
}

// ── The database row (migration 119) ─────────────────────────

export interface RpDbRow {
  player_key: string;
  season: number;
  player_name: string;
  partial: boolean;
  copied: Partial<Record<RpFileKind, number>>;
  source_url: string | null;
  gsis_id: string | null;
  sleeper_id: string | null;
  role: string | null;
  data: RpData;
}

export const rpDataOf = (s: RpData): RpData => ({
  routes: s.routes, routePct: s.routePct, routeSuccess: s.routeSuccess, coverage: s.coverage, alignment: s.alignment, target: s.target,
  contested: s.contested, tackle: s.tackle,
});

export function rpDbRow(s: RpSeason, ids: { gsis: string | null; sleeper: string | null }, scale: RpRoleScale): RpDbRow {
  const role = rpRole(s.alignment, scale);
  return {
    player_key: s.key, season: s.season, player_name: s.name, partial: s.partial, copied: s.copied, source_url: s.url,
    gsis_id: ids.gsis, sleeper_id: ids.sleeper, role: role ? rpRoleLabel(role) : null, data: rpDataOf(s),
  };
}

export const rpSeasonFromDb = (r: RpDbRow): RpSeason => ({
  key: r.player_key, name: r.player_name, season: r.season, partial: r.partial, url: r.source_url, copied: r.copied ?? {}, ...emptyData(), ...r.data,
});

/** JSON with every object's keys in order (a saved row comes back from jsonb with its keys reordered). */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

/** What an import would change against the saved rows: new player-seasons, changed ones, the same. */
export function rpImportDiff(saved: readonly RpDbRow[], next: readonly RpDbRow[]): { added: RpDbRow[]; changed: RpDbRow[]; same: number; notInFiles: number } {
  const old = new Map(saved.map((r) => [`${r.player_key}|${r.season}`, r]));
  const added: RpDbRow[] = [], changed: RpDbRow[] = [];
  let same = 0;
  const sig = (r: RpDbRow) => stableJson([r.player_name, r.partial, r.copied ?? {}, r.source_url, r.gsis_id, r.sleeper_id, r.role, rpDataOf(r.data)]);
  const seen = new Set<string>();
  for (const r of next) {
    const k = `${r.player_key}|${r.season}`;
    seen.add(k);
    const prev = old.get(k);
    if (!prev) added.push(r);
    else if (sig(prev) !== sig(r)) changed.push(r);
    else same++;
  }
  return { added, changed, same, notInFiles: saved.filter((r) => !seen.has(`${r.player_key}|${r.season}`)).length };
}
