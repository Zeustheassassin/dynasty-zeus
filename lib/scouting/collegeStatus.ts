// ============================================================
// Declared / Returning / Transferred — pure, client-safe (migration 140).
// ============================================================
// Stage W2 of the 2026-12-12 plan (the user's ask: a status for each prospect
// so the mid-January declarations and the transfer portal are on the lists
// instead of in his head).
//
// A status is one of three, with the day it was announced and, for a
// transfer, the school he left and the one he is going to:
//   declared     he entered the draft of `cycle`
//   returning    he is back in college for the `cycle` season
//   transferred  he entered the portal for the `cycle` season; `to` is null
//                until he picks a school
// `cycle` is the offseason it belongs to (statusCycle): September through the
// next August. Only the current cycle's status shows on a chip or in a
// filter, so last winter's "Returning" doesn't read as this winter's; the
// saved value stays until a new one replaces it.
//
// By hand: any of the three, on Scouting → College status or on his page.
// By itself: transfers, from CollegeFootballData's portal list
// (/player/portal, one list a season, read through /api/scouting/portal and
// kept in cfd_transfer_portal). Each time Scouting opens the list is matched
// to the prospects (planPortal):
//   sure     his name, his position, and his school is the one the row left
//            (or the one it went to, when his school is already the new one):
//            saved by itself, and kept in step with the row (a school picked
//            later, a withdrawal).
//   pick     the name fits but something doesn't (another school, another
//            position, a letter or two off at his school), or two rows or two
//            prospects claim each other: the user says This is him or Not him.
//   differs  the user set a status by hand and the portal disagrees: shown,
//            never overwritten.
// A status set by hand is never changed by the portal. A row the user ruled
// out ("Not him") is never offered for him again.
//
// The follow-ups a status brings (statusChecks): a Declared prospect who
// isn't in that draft's class, a Returning or Transferred one who still is,
// and a transfer whose school on file is still the old one. Each is a button
// on the tab, never done by itself.
// ============================================================

import { nameKey, pairWhyKeys, type PairWhy } from "./draftNameCheck";
import { schoolKey } from "./fortyFill";
import { schoolByExactName } from "./opponentTier";
import { lookupConference } from "./schoolConferences";
import type { DueItem } from "./dueNow";

export const COLLEGE_STATUSES = ["declared", "returning", "transferred"] as const;
export type CollegeStatusKind = (typeof COLLEGE_STATUSES)[number];

export interface CollegeStatus {
  status: CollegeStatusKind;
  /** The offseason it belongs to: the draft he declared for, or the season he returns or transfers for. */
  cycle: number;
  /** The day it was announced (a transfer: the day he entered the portal), YYYY-MM-DD; null = not known. */
  on: string | null;
  /** Transferred: the school he is going to; null = in the portal, none yet. */
  to?: string | null;
  /** Transferred: the school he left. */
  from?: string | null;
  /** user = set by hand; portal = filled from the portal list. */
  by: "user" | "portal";
  /** The portal row it came from (PortalRow.key). */
  key?: string;
}

/** prospects.college_status (migration 140). */
export interface CollegeStatusSaved {
  status?: CollegeStatus | null;
  /** Portal rows the user said aren't him (PortalRow.key). */
  not?: string[];
}

/** One prospect, as the status rules read him. */
export interface StatusProspect {
  id: string;
  name: string;
  position: string;
  school: string | null;
  conference?: string | null;
  draft_class_year: number;
  eligible_thru_year?: number | null;
  draft_round?: number | null;
  overall_rank?: number | null;
  college_status?: CollegeStatusSaved | null;
}

const SKILL: ReadonlySet<string> = new Set(["QB", "RB", "WR", "TE"]);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const isKind = (v: unknown): v is CollegeStatusKind => (COLLEGE_STATUSES as readonly unknown[]).includes(v);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

// ── The cycle ───────────────────────────────────────────────

/**
 * The offseason in view at `now`: September on is next year's. CFD opens a
 * season's portal list in the September before it, declarations come in
 * December and January, and spring transfers run into the summer.
 */
export function statusCycle(now: Date): number {
  return now.getMonth() >= 8 ? now.getFullYear() + 1 : now.getFullYear();
}

/** The cycle a day belongs to ("2026-12-20" → 2027); null for a day that isn't one. */
export function cycleOfDay(day: string | null | undefined): number | null {
  if (!day || !DAY_RE.test(day)) return null;
  const y = Number(day.slice(0, 4)), m = Number(day.slice(5, 7));
  return m >= 9 ? y + 1 : y;
}

/** A Date as the local day, YYYY-MM-DD. */
export function dayOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// ── Reading what is saved ───────────────────────────────────

/** The saved value, with anything malformed dropped. */
export function readCollegeStatus(raw: unknown): CollegeStatusSaved {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const o = raw as Record<string, unknown>;
  const out: CollegeStatusSaved = {};
  const s = o.status as Record<string, unknown> | null | undefined;
  if (s && typeof s === "object" && isKind(s.status) && typeof s.cycle === "number" && Number.isInteger(s.cycle)) {
    const on = text(s.on);
    out.status = {
      status: s.status, cycle: s.cycle, on: on && DAY_RE.test(on) ? on : null,
      by: s.by === "portal" ? "portal" : "user",
      ...(s.status === "transferred" ? { to: text(s.to), from: text(s.from) } : {}),
      ...(text(s.key) ? { key: text(s.key)! } : {}),
    };
  }
  if (Array.isArray(o.not)) {
    const not = [...new Set(o.not.filter((x): x is string => typeof x === "string" && x.length > 0))];
    if (not.length) out.not = not;
  }
  return out;
}

/** His status of this cycle, or null: an older cycle's no longer counts. */
export function currentStatus(p: Pick<StatusProspect, "college_status">, cycle: number): CollegeStatus | null {
  const s = readCollegeStatus(p.college_status).status;
  return s && s.cycle === cycle ? s : null;
}

/** The status a chip shows: this cycle's, until his draft result is in. */
export function shownStatus(p: Pick<StatusProspect, "college_status" | "draft_round">, cycle: number): CollegeStatus | null {
  return p.draft_round == null ? currentStatus(p, cycle) : null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12-05" → "Dec 5, 2026". */
export function dayLabel(day: string | null | undefined): string | null {
  if (!day || !DAY_RE.test(day)) return null;
  return `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}, ${day.slice(0, 4)}`;
}

export const STATUS_LABEL: Record<CollegeStatusKind, string> = { declared: "Declared", returning: "Returning", transferred: "Transferred" };

/** The chip: "Declared", "Returning", "→ Texas", "Portal". */
export function statusChipText(s: CollegeStatus): string {
  if (s.status === "transferred") return s.to ? `→ ${s.to}` : "Portal";
  return STATUS_LABEL[s.status];
}

/** One line: "Declared for the 2027 draft · Jan 10, 2027 · set by you". */
export function statusLine(s: CollegeStatus): string {
  const what = s.status === "declared" ? `Declared for the ${s.cycle} draft`
    : s.status === "returning" ? `Returning to school for the ${s.cycle} season`
    : s.to ? `Transferred to ${s.to}${s.from ? ` from ${s.from}` : ""} for the ${s.cycle} season`
    : `In the transfer portal${s.from ? ` from ${s.from}` : ""} for the ${s.cycle} season, no new school yet`;
  const when = dayLabel(s.on);
  return [what, when && (s.status === "transferred" ? `entered ${when}` : when), s.by === "portal" ? "from the portal list" : "set by you"].filter(Boolean).join(" · ");
}

export type StatusFilter = "all" | CollegeStatusKind | "none";
export const STATUS_FILTERS: readonly { id: StatusFilter; label: string }[] = [
  { id: "all", label: "Any status" },
  { id: "declared", label: "Declared" },
  { id: "returning", label: "Returning" },
  { id: "transferred", label: "Transferred" },
  { id: "none", label: "No status" },
];

/** Whether a prospect passes the lists' status filter. */
export function passesStatusFilter(p: Pick<StatusProspect, "college_status" | "draft_round">, filter: StatusFilter, cycle: number): boolean {
  if (filter === "all") return true;
  const s = shownStatus(p, cycle);
  return filter === "none" ? s == null : s?.status === filter;
}

// ── The portal list ─────────────────────────────────────────

/** One player of a season's portal list: `cfd_transfer_portal`. */
export interface PortalRow {
  season: number;
  /** Name, school left and position squashed: one row a player a season. */
  key: string;
  first_name: string;
  last_name: string;
  /** QB, RB, WR, TE or ATH (the other positions aren't kept). */
  position: string;
  origin: string | null;
  destination: string | null;
  /** The day he entered, ISO. */
  transfer_date: string | null;
  /** CFD's: Immediate, Withdrawn, TBD, PendingAppeal. */
  eligibility: string | null;
}

/** POST /api/scouting/portal's answer. */
export interface PortalResponse {
  season: number;
  rows: PortalRow[];
  /** When CollegeFootballData was last read for the season (ISO); null = never. */
  fetchedAt: string | null;
  /** It was read this time. */
  fetched: boolean;
  /** CFD's calls left this month, when it was read. */
  remaining: number | null;
}

export const PORTAL_POSITIONS: ReadonlySet<string> = new Set(["QB", "RB", "WR", "TE", "ATH"]);

// Accents go first: the name keys squash to a–z, which would make "Peña" "pea".
const deaccent = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
const squash = (s: string) => deaccent(s).toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, "").replace(/[^a-z]/g, "");

export const portalName = (r: Pick<PortalRow, "first_name" | "last_name">) => `${r.first_name} ${r.last_name}`.trim();
export const isWithdrawn = (r: Pick<PortalRow, "eligibility">) => /withdr/i.test(r.eligibility ?? "");

/**
 * CFD's /player/portal for a season → the rows kept: QB / RB / WR / TE / ATH
 * with a name, one a player (a second entry of the same player from the same
 * school replaces the first when it is later).
 */
export function toPortalRows(raw: unknown, season: number): PortalRow[] {
  if (!Array.isArray(raw)) return [];
  const byKey = new Map<string, PortalRow>();
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const first = text(o.firstName), last = text(o.lastName);
    const position = (text(o.position) ?? "").toUpperCase();
    if (!first || !last || !PORTAL_POSITIONS.has(position)) continue;
    if (typeof o.season === "number" && o.season !== season) continue;
    const origin = text(o.origin);
    const name = squash(`${first} ${last}`);
    if (!name) continue;
    const date = text(o.transferDate);
    const row: PortalRow = {
      season, key: `${name}|${origin ? schoolKey(deaccent(origin)) : ""}|${position.toLowerCase()}`,
      first_name: first, last_name: last, position, origin, destination: text(o.destination),
      transfer_date: date && Number.isFinite(Date.parse(date)) ? new Date(date).toISOString() : null,
      eligibility: text(o.eligibility),
    };
    const had = byKey.get(row.key);
    if (!had || (row.transfer_date ?? "") >= (had.transfer_date ?? "")) byKey.set(row.key, row);
  }
  return [...byKey.values()];
}

// ── Schools ─────────────────────────────────────────────────

interface SchoolId { exact: string | null; key: string }
// Accents dropped for the spelling ("San José State" is "San Jose State"); CFD's own name is tried as written first.
function schoolId(s: string | null | undefined): SchoolId | null {
  const plain = s ? deaccent(s).trim() : "";
  return plain ? { exact: schoolByExactName(s!) ?? schoolByExactName(plain), key: schoolKey(plain) } : null;
}
/** The same school: by CFD's own name when both are known to it ("Miami" isn't "Miami (OH)"), else by the squashed spelling. */
function sameSchoolId(a: SchoolId | null, b: SchoolId | null): boolean {
  if (!a || !b) return false;
  if (a.exact && b.exact) return a.exact === b.exact;
  return a.key !== "" && a.key === b.key;
}
/** Two school names are the same school. */
export function sameSchool(a: string | null | undefined, b: string | null | undefined): boolean {
  return sameSchoolId(schoolId(a), schoolId(b));
}

// ── Matching the list to the prospects ──────────────────────

export interface PortalCandidate {
  row: PortalRow;
  why: PairWhy;
  /** Which of the row's schools is his: the one it left, the one it went to, or neither. */
  school: "origin" | "destination" | null;
  samePosition: boolean;
  sure: boolean;
}

/** filled = his status is the portal's; pick = the user decides; differs = a status set by hand the portal disagrees with. */
export type PortalState = "filled" | "pick" | "differs";

export interface PortalMatchRow {
  prospect: StatusProspect;
  state: PortalState;
  /** filled / differs: the row. */
  row: PortalRow | null;
  /** pick: who might be him, best first. */
  candidates: PortalCandidate[];
}

export interface StatusWrite {
  id: string;
  college_status: CollegeStatusSaved | null;
}

export interface PortalPlan {
  cycle: number;
  rows: PortalMatchRow[];
  /** What to save so the stored statuses match the sure rows. */
  writes: StatusWrite[];
  counts: Record<PortalState, number>;
  /** The list's QB / RB / WR / TE / ATH rows, withdrawals left out. */
  listed: number;
}

/** The day of a row's entry, as the user's calendar reads it (UTC day: CFD stamps mid-day or later). */
const rowDay = (r: PortalRow): string | null => (r.transfer_date ? r.transfer_date.slice(0, 10) : null);

/** The status a portal row gives. */
export function portalStatus(r: PortalRow): CollegeStatus {
  return { status: "transferred", cycle: r.season, on: rowDay(r), to: r.destination, from: r.origin, by: "portal", key: r.key };
}

const sameStatus = (a: CollegeStatus, b: CollegeStatus) =>
  a.status === b.status && a.cycle === b.cycle && a.on === b.on && (a.to ?? null) === (b.to ?? null)
  && (a.from ?? null) === (b.from ?? null) && a.by === b.by && (a.key ?? null) === (b.key ?? null);

const saved = (status: CollegeStatus | null, not: readonly string[]): CollegeStatusSaved | null =>
  (status || not.length ? { ...(status ? { status } : {}), ...(not.length ? { not: [...not] } : {}) } : null);

const WHY_RANK: Record<PairWhy, number> = { same_name: 0, spelling: 1, nickname: 2, last_name: 3 };

/**
 * The season's portal list against the user's QB / RB / WR / TE: who is in
 * it, who needs a look, and what to save. `rows` is the list for `cycle`.
 */
export function planPortal(prospects: readonly StatusProspect[], rows: readonly PortalRow[], cycle: number): PortalPlan {
  const live = rows.filter((r) => r.season === cycle && !isWithdrawn(r));
  const liveByKey = new Map(live.map((r) => [r.key, r]));
  const withdrawn = new Set(rows.filter((r) => r.season === cycle && isWithdrawn(r)).map((r) => r.key));

  // Rows by exact name, and by each school they name.
  const byName = new Map<string, PortalRow[]>();
  const bySchool = new Map<string, PortalRow[]>();
  const rowIds = new Map<PortalRow, { origin: SchoolId | null; destination: SchoolId | null; squash: string }>();
  const add = (m: Map<string, PortalRow[]>, k: string, r: PortalRow) => { const l = m.get(k); if (l) l.push(r); else m.set(k, [r]); };
  for (const r of live) {
    const ids = { origin: schoolId(r.origin), destination: schoolId(r.destination), squash: squash(portalName(r)) };
    rowIds.set(r, ids);
    add(byName, ids.squash, r);
    for (const s of [ids.origin, ids.destination]) {
      if (!s) continue;
      if (s.exact) add(bySchool, `e:${s.exact}`, r);
      if (s.key) add(bySchool, `k:${s.key}`, r);
    }
  }

  const pool = prospects.filter((p) => SKILL.has(p.position) && p.draft_round == null);
  const candidatesOf = (p: StatusProspect): PortalCandidate[] => {
    const not = new Set(readCollegeStatus(p.college_status).not ?? []);
    const mine = schoolId(p.school);
    const name = squash(p.name);
    const seen = new Set<PortalRow>();
    const near = [
      ...(byName.get(name) ?? []),
      ...(mine?.exact ? bySchool.get(`e:${mine.exact}`) ?? [] : []),
      ...(mine?.key ? bySchool.get(`k:${mine.key}`) ?? [] : []),
    ];
    const pk = nameKey(deaccent(p.name), p.position, p.school);
    const out: PortalCandidate[] = [];
    for (const r of near) {
      if (seen.has(r) || not.has(r.key)) continue;
      seen.add(r);
      const ids = rowIds.get(r)!;
      const school = sameSchoolId(mine, ids.origin) ? "origin" as const : sameSchoolId(mine, ids.destination) ? "destination" as const : null;
      const samePosition = r.position === p.position;
      let why: PairWhy | null;
      if (name && name === ids.squash) why = "same_name";
      else {
        // A near name counts only at his school and his position: a teammate who shares a last
        // name, or a namesake a letter off at another school, isn't worth a look.
        if (!school || !samePosition) continue;
        const rk = nameKey(deaccent(portalName(r)), r.position, p.school);
        why = pairWhyKeys(rk, pk);
        if (why !== "spelling" && why !== "nickname") continue;
        if (why === "nickname" && !firstNamesRelated(pk.first, rk.first)) continue;
      }
      // The same name at another school and another position is somebody else.
      if (!school && !samePosition) continue;
      out.push({ row: r, why, school, samePosition, sure: why === "same_name" && samePosition && school != null });
    }
    return out.sort((a, b) => Number(b.sure) - Number(a.sure) || WHY_RANK[a.why] - WHY_RANK[b.why]
      || Number(b.school != null) - Number(a.school != null) || Number(b.samePosition) - Number(a.samePosition)
      || portalName(a.row).localeCompare(portalName(b.row)));
  };

  const cands = new Map(pool.map((p) => [p.id, candidatesOf(p)]));
  // A sure row is one prospect's alone, and a prospect has one sure row.
  const claims = new Map<PortalRow, number>();
  for (const list of cands.values()) for (const c of list) if (c.sure) claims.set(c.row, (claims.get(c.row) ?? 0) + 1);
  const sureOf = (p: StatusProspect): PortalRow | null => {
    const sure = cands.get(p.id)!.filter((c) => c.sure);
    return sure.length === 1 && claims.get(sure[0].row) === 1 ? sure[0].row : null;
  };

  const out: PortalMatchRow[] = [];
  const writes: StatusWrite[] = [];
  for (const p of pool) {
    const stored = readCollegeStatus(p.college_status);
    const not = stored.not ?? [];
    const cur = stored.status && stored.status.cycle === cycle ? stored.status : null;
    const list = cands.get(p.id)!;

    if (cur?.by === "user") {
      // Set by hand: the portal never changes it. Shown when the portal says otherwise.
      const row = sureOf(p);
      if (row && !(cur.status === "transferred" && (!row.destination || sameSchool(cur.to, row.destination)))) {
        out.push({ prospect: p, state: "differs", row, candidates: [] });
      }
      continue;
    }
    // The row his status came from (one the user picked needn't be a sure one), else his sure row.
    const row = (cur?.key ? liveByKey.get(cur.key) : null) ?? sureOf(p);
    if (row) {
      const next = portalStatus(row);
      if (!cur || !sameStatus(cur, next)) writes.push({ id: p.id, college_status: saved(next, not) });
      out.push({ prospect: p, state: "filled", row, candidates: [] });
      continue;
    }
    if (cur) {
      // His row withdrew: the status goes, and he is matched again. A row that is merely
      // missing (a short read) leaves the status as it is.
      if (!cur.key || !withdrawn.has(cur.key)) { out.push({ prospect: p, state: "filled", row: null, candidates: [] }); continue; }
      writes.push({ id: p.id, college_status: saved(null, not) });
    }
    if (list.length) out.push({ prospect: p, state: "pick", row: null, candidates: list });
  }

  const counts: Record<PortalState, number> = { filled: 0, pick: 0, differs: 0 };
  for (const r of out) counts[r.state]++;
  return { cycle, rows: out, writes, counts, listed: live.length };
}

/** One first name is the other's start, or they share three letters (Nick / Nicholas, Cam / Cameron). */
function firstNamesRelated(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  if (a.startsWith(b) || b.startsWith(a)) return true;
  return a.length >= 3 && b.length >= 3 && a.slice(0, 3) === b.slice(0, 3);
}

// ── The user's calls ────────────────────────────────────────

const notOf = (p: Pick<StatusProspect, "college_status">) => readCollegeStatus(p.college_status).not ?? [];

/** A status set by hand. `on` null = the day isn't known; the cycle is the day's, else `cycle`. */
export function setStatusWrite(
  p: Pick<StatusProspect, "id" | "college_status" | "school">,
  kind: CollegeStatusKind, on: string | null, cycle: number, to?: string | null,
): StatusWrite {
  const day = on && DAY_RE.test(on) ? on : null;
  const status: CollegeStatus = {
    status: kind, cycle: cycleOfDay(day) ?? cycle, on: day, by: "user",
    ...(kind === "transferred" ? { to: text(to), from: text(p.school) } : {}),
  };
  return { id: p.id, college_status: saved(status, notOf(p)) };
}

/** No status (the rows ruled out are kept). */
export function clearStatusWrite(p: Pick<StatusProspect, "id" | "college_status">): StatusWrite {
  return { id: p.id, college_status: saved(null, notOf(p)) };
}

/** "This is him": the portal row's status, kept in step with the row from then on. */
export function pickRowWrite(p: Pick<StatusProspect, "id" | "college_status">, row: PortalRow): StatusWrite {
  return { id: p.id, college_status: saved(portalStatus(row), notOf(p).filter((k) => k !== row.key)) };
}

/** "Not him": the row is never offered for him again, and a status that came from it goes. */
export function notHimWrite(p: Pick<StatusProspect, "id" | "college_status">, rowKey: string): StatusWrite {
  const stored = readCollegeStatus(p.college_status);
  const status = stored.status && !(stored.status.by === "portal" && stored.status.key === rowKey) ? stored.status : null;
  return { id: p.id, college_status: saved(status, [...new Set([...(stored.not ?? []), rowKey])]) };
}

/** A prospect with the write applied. */
export function applyStatusWrite<T extends Pick<StatusProspect, "id" | "college_status">>(p: T, w: StatusWrite): T {
  return { ...p, college_status: w.college_status };
}

// ── A pasted list of names ──────────────────────────────────
// Declarations come as lists (a site's early-entry tracker, the NFL's list of
// underclassmen): pasting one marks everyone on it at once.

export interface PastedNames {
  /** A line that is one prospect: his name alone, or the one of that name whose school or position the line gives. */
  matched: { line: string; prospect: StatusProspect }[];
  /** A line two or more of the user's prospects answer to. */
  ambiguous: { line: string; prospects: StatusProspect[] }[];
  /** Lines nobody on the lists answers to. */
  unmatched: string[];
}

const POS_WORD = /^(qb|rb|wr|te|hb|fb|ath)$/i;

/** The name on a pasted line: numbering, a leading or trailing position and anything after a comma, dash, tab or bracket dropped. */
export function pastedName(line: string): string {
  const head = line.replace(/^\s*(\d+[.)]?|[-•*])\s+/, "").split(/\t|,|\s[-–—|]\s|\s\(/)[0].trim();
  const words = head.split(/\s+/).filter(Boolean);
  if (words.length > 2 && POS_WORD.test(words[0])) words.shift();
  if (words.length > 2 && POS_WORD.test(words[words.length - 1])) words.pop();
  return words.join(" ");
}

/**
 * A pasted list against the prospects still to be drafted, by name (suffixes,
 * accents and punctuation dropped). Two prospects of one name: the one whose
 * school is on the line, else the one whose position is, else neither.
 */
export function matchPastedNames(textIn: string, prospects: readonly StatusProspect[]): PastedNames {
  const pool = prospects.filter((p) => SKILL.has(p.position) && p.draft_round == null);
  const byName = new Map<string, StatusProspect[]>();
  for (const p of pool) { const k = squash(p.name); if (k) byName.set(k, [...(byName.get(k) ?? []), p]); }
  const out: PastedNames = { matched: [], ambiguous: [], unmatched: [] };
  const taken = new Set<string>();
  for (const raw of textIn.split(/\r?\n/)) {
    const line = raw.trim();
    const name = squash(pastedName(line));
    if (!line || name.length < 4) continue;
    let found = byName.get(name) ?? [];
    if (found.length > 1) {
      const flat = ` ${deaccent(line).toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
      const bySchool = found.filter((p) => p.school && flat.includes(` ${deaccent(p.school).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `));
      const byPos = found.filter((p) => flat.includes(` ${p.position.toLowerCase()} `));
      found = bySchool.length === 1 ? bySchool : byPos.length === 1 ? byPos : found;
    }
    if (found.length === 0) out.unmatched.push(line);
    else if (found.length > 1) out.ambiguous.push({ line, prospects: found });
    else if (!taken.has(found[0].id)) { taken.add(found[0].id); out.matched.push({ line, prospect: found[0] }); }
  }
  return out;
}

// ── What a status asks for next ─────────────────────────────

export interface ClassMove {
  prospect: StatusProspect;
  status: CollegeStatus;
  /** The class he belongs in. */
  toClass: number;
  /** His Eligible Thru year would be before that class: it is raised with the move. */
  raisesEligible: boolean;
}

export interface SchoolMove {
  prospect: StatusProspect;
  status: CollegeStatus;
  /** His new school, as the status names it. */
  school: string;
  /** Its conference when the app knows it; null = left as it is. */
  conference: string | null;
}

export interface StatusChecks {
  /** Declared but not in that draft's class; Returning or Transferred but still in it (or an earlier one). */
  classMoves: ClassMove[];
  /** A transfer with a new school whose school on file is still another. */
  schoolMoves: SchoolMove[];
  /** The draft class's underclassmen with no status yet: who the deadline is about. */
  undecided: StatusProspect[];
  /** Everyone with a status this cycle. */
  withStatus: { prospect: StatusProspect; status: CollegeStatus }[];
}

const byRank = (a: StatusProspect, b: StatusProspect) =>
  (a.overall_rank ?? Infinity) - (b.overall_rank ?? Infinity) || a.name.localeCompare(b.name);

/**
 * The follow-ups for `cycle`. An underclassman is anyone whose eligibility
 * runs past the draft (Eligible Thru after it, or unknown): a senior out of
 * eligibility has nothing to declare.
 */
export function statusChecks(prospects: readonly StatusProspect[], cycle: number): StatusChecks {
  const classMoves: ClassMove[] = [];
  const schoolMoves: SchoolMove[] = [];
  const undecided: StatusProspect[] = [];
  const withStatus: StatusChecks["withStatus"] = [];
  for (const p of prospects) {
    if (!SKILL.has(p.position) || p.draft_round != null) continue;
    const s = currentStatus(p, cycle);
    if (!s) {
      if (p.draft_class_year === cycle && (p.eligible_thru_year == null || p.eligible_thru_year > cycle)) undecided.push(p);
      continue;
    }
    withStatus.push({ prospect: p, status: s });
    const toClass = s.status === "declared" ? (p.draft_class_year !== cycle ? cycle : null)
      : p.draft_class_year <= cycle ? cycle + 1 : null;
    if (toClass != null) {
      classMoves.push({ prospect: p, status: s, toClass, raisesEligible: p.eligible_thru_year != null && p.eligible_thru_year < toClass });
    }
    if (s.status === "transferred" && s.to && !sameSchool(p.school, s.to)) {
      schoolMoves.push({ prospect: p, status: s, school: s.to, conference: lookupConference(s.to) });
    }
  }
  classMoves.sort((a, b) => byRank(a.prospect, b.prospect));
  schoolMoves.sort((a, b) => byRank(a.prospect, b.prospect));
  undecided.sort(byRank);
  withStatus.sort((a, b) => byRank(a.prospect, b.prospect));
  return { classMoves, schoolMoves, undecided, withStatus };
}

/** The prospect fields a class move writes. */
export function classMovePatch(m: ClassMove): { draft_class_year: number; eligible_thru_year?: number } {
  return { draft_class_year: m.toClass, ...(m.raisesEligible ? { eligible_thru_year: m.toClass } : {}) };
}

/** The prospect fields a school move writes. */
export function schoolMovePatch(m: SchoolMove): { school: string; conference?: string } {
  return { school: m.school, ...(m.conference ? { conference: m.conference } : {}) };
}

// ── Due now ─────────────────────────────────────────────────

/** The NFL's early-entry deadline falls about here (Jan 15, 2025; Jan 14, 2026). */
export function declarationDeadline(year: number): Date {
  return new Date(year, 0, 15);
}

export interface StatusDueInputs {
  cycle: number;
  /** Portal matches waiting on the user: to pick, and hand-set statuses the portal disagrees with. */
  toPick: number;
  differs: number;
  classMoves: number;
  schoolMoves: number;
  /** The draft class's underclassmen with no status. */
  undecided: number;
  /** Prospects with a status this cycle. */
  withStatus: number;
  /** The portal list: when CFD was read, how many skill players it lists; null before it loads. */
  portal: { fetchedAt: string | null; listed: number } | null;
  /** The save failed for want of migration 140. */
  missing: boolean;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Due now's college status rows: what needs the user (clears itself once settled) and the dated declarations check. */
export function collegeStatusItems(now: Date, inp: StatusDueInputs, marked: (key: string, cycle: string) => DueItem["done"]): DueItem[] {
  const where = "Scouting → College status";
  if (inp.missing) {
    return [{
      key: "college_status", cycle: "migration",
      title: "College status: apply migration 140",
      detail: "Run supabase/migrations/140_college_status.sql in the Supabase SQL editor. Until then a Declared / Returning / Transferred status can't be saved and the transfer portal isn't read.",
      when: "now", state: "due", at: null, mark: null,
    }];
  }
  const out: DueItem[] = [];
  const settle = inp.toPick + inp.differs + inp.classMoves;
  const read = inp.portal?.fetchedAt ? new Date(inp.portal.fetchedAt) : null;
  const readText = read && !Number.isNaN(read.getTime())
    ? `Portal list read ${MONTHS[read.getMonth()]} ${read.getDate()}: ${plural(inp.portal!.listed, "QB / RB / WR / TE", "QBs / RBs / WRs / TEs")} in it for ${inp.cycle}.`
    : null;
  const parts = [
    inp.toPick ? `${plural(inp.toPick, "portal match", "portal matches")} to pick` : null,
    inp.differs ? `${plural(inp.differs, "status", "statuses")} the portal disagrees with` : null,
    inp.classMoves ? plural(inp.classMoves, "prospect in the wrong class for his status", "prospects in the wrong class for their status") : null,
  ].filter(Boolean).join(", ");
  out.push({
    key: "college_status", cycle: `${inp.cycle}`,
    title: settle ? `College status: ${parts}` : `College status (${inp.cycle})`,
    detail: settle
      ? `${where}: a transfer the portal lists looks like one of yours but isn't sure, or a status and a draft class disagree. Sure portal matches fill themselves each time Scouting opens; this clears itself once these are settled.`
      : `Transfers fill themselves from CollegeFootballData's portal list each time Scouting opens; anything that isn't sure shows up here (${where}).`,
    when: "as the portal lists them", state: settle ? "due" : "waiting", at: null,
    note: [
      `${plural(inp.withStatus, "prospect has", "prospects have")} a status this cycle.`,
      inp.schoolMoves ? `${plural(inp.schoolMoves, "transfer's", "transfers'")} school on file is still the old one.` : null,
      readText,
    ].filter(Boolean).join(" "),
    mark: null,
  });

  // The declarations: dated, for the draft class of the cycle. Marked done by hand.
  const deadline = declarationDeadline(inp.cycle);
  const done = marked("declarations", `${inp.cycle}`) ?? null;
  const DAY = 86_400_000;
  out.push({
    key: "declarations", cycle: `${inp.cycle}`,
    title: `${inp.cycle} draft declarations`,
    detail: `The early-entry deadline is about ${MONTHS[deadline.getMonth()]} ${deadline.getDate()} (teams still in the playoff get a few days more). On ${where}, mark each ${inp.cycle} underclassman Declared or Returning, move the ones returning to the ${inp.cycle + 1} class, then re-upload the consensus board.`,
    when: `${MONTHS[deadline.getMonth()]} ${deadline.getDate()}, ${deadline.getFullYear()}`,
    state: done ? "done" : now.getTime() >= deadline.getTime() ? "due" : deadline.getTime() - now.getTime() <= 30 * DAY ? "soon" : "later",
    at: deadline.getTime(),
    note: inp.undecided
      ? `${plural(inp.undecided, "underclassman", "underclassmen")} in your ${inp.cycle} class ${inp.undecided === 1 ? "has" : "have"} no status yet.`
      : `Every underclassman in your ${inp.cycle} class has a status.`,
    mark: "done", done,
  });
  return out;
}
