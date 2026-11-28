// ============================================================
// The Sleeper link — pure, client-safe (migration 110).
// ============================================================
// Draft board sync stage 5 (the user's design, 2026-10-09: auto-match on
// name + position + college, a manual picker for misses, re-checked after the
// NFL draft) as stage 7 of the 2026-11-27 positional value plan (H-4: Sleeper
// keeps adding to its rookie list for months before the draft and days to
// weeks after it, so the link re-checks every time, not once).
//
// Each prospect of a class is matched against Sleeper's rookies of that class
// (lib/helpers/sleeperRookies.ts) by name (pairWhy, the same rules as the
// after-draft name check), school (schoolKey) and birthday:
//   sure      a rookie of his class with his name and his school or his
//             birthday; or a near name (a letter or two off, a nickname)
//             with both. On the 2026 class: 58 of the user's 61 Sleeper
//             lists, each the right player; 4 of them with another birthday
//             on Sleeper (name + school carried them).
//   linked    sure and nobody else's sure match → linked by itself ("auto").
//   pick      a rookie of his class looks like him but isn't sure, or two
//             look sure: the user picks on Scouting → Sleeper Links.
//   maybe     only a first-year player Sleeper gave no class looks like him
//             (often no college either): shown, never linked by itself.
//   broken    the user's link no longer points at him (Sleeper dropped the
//             id or renamed it) and nothing sure replaces it.
//   waiting   Sleeper lists nobody like him yet.
//
// A link stays while Sleeper lists the id with the name it had when linked,
// or a name that still fits his. Otherwise an automatic link is dropped and
// re-matched; a link the user picked is moved to a sure replacement if there
// is exactly one, else kept and shown broken. An id goes to one prospect at
// most, across all the user's classes, and the ids the user ruled out ("Not
// him") are never offered for him again.
// ============================================================

import { nameKey, pairWhyKeys, pairWhyText, type NameKey, type PairWhy } from "./draftNameCheck";
import { schoolKey } from "./fortyFill";
import type { SleeperRookie } from "../helpers/sleeperRookies";
import type { SleeperLinkMeta } from "../types";

export type { SleeperRookie };

export interface LinkableProspect {
  id: string;
  name: string;
  position: string;
  school: string | null;
  birthday: string | null;
  draft_class_year: number;
  sleeper_id?: string | null;
  sleeper_link?: SleeperLinkMeta | null;
  /** Shown and sorted by on the tab; the matcher doesn't read it. */
  overall_rank?: number | null;
}

export type LinkState = "linked" | "pick" | "broken" | "maybe" | "waiting";
export const LINK_STATES: readonly LinkState[] = ["broken", "pick", "maybe", "waiting", "linked"];

export interface LinkCandidate {
  rookie: SleeperRookie;
  why: PairWhy;
  /** Same school; null when either side has none. */
  school: boolean | null;
  /** Same birthday; null when either side has none. */
  birthday: boolean | null;
  sure: boolean;
}

export interface LinkRow {
  prospect: LinkableProspect;
  state: LinkState;
  /** Linked: the Sleeper player. Broken: the stored id's player if Sleeper still lists it (renamed), else null. */
  linked: SleeperRookie | null;
  /** Who set the link (linked / broken). */
  by: "auto" | "user" | null;
  /** Linked: how his name, school and birthday compare. */
  fit: Omit<LinkCandidate, "rookie" | "sure"> | null;
  /** Who might be him, best first (not linked rows). */
  candidates: LinkCandidate[];
}

export interface LinkWrite {
  id: string;
  sleeper_id: string | null;
  sleeper_link: SleeperLinkMeta | null;
}

export interface LinkPlan {
  classYear: number;
  rows: LinkRow[];
  /** What to save so the stored links match `rows`. */
  writes: LinkWrite[];
  /** Sleeper's rookies of the class (rookie_year = class). */
  listed: number;
  counts: Record<LinkState, number>;
  /** Linked by the matcher / by the user. */
  linkedBy: { auto: number; user: number };
}

// Accents go first: the name keys squash to a–z, which would make "Peña" "pea".
const deaccent = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "");
const squash = (s: string) => deaccent(s).toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, "").replace(/[^a-z]/g, "");

/** The position to compare: his when Sleeper lists the rookie there too (an RB as a fullback counts). */
function comparablePosition(p: LinkableProspect, r: SleeperRookie): string {
  if (r.position === p.position || r.fantasy_positions.includes(p.position)) return p.position;
  if (p.position === "RB" && r.position === "FB") return p.position;
  return r.position;
}

/** One first name is the other's start, or they share three letters (Nick / Nicholas, Cam / Cameron). */
function firstNamesRelated(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  if (a.startsWith(b) || b.startsWith(a)) return true;
  return a.length >= 3 && b.length >= 3 && a.slice(0, 3) === b.slice(0, 3);
}

// A name read once (a class is ~430 prospects against ~330 rookies).
interface Keyed { key: NameKey; squash: string; school: string | null }
const keyOf = (name: string, position: string, school: string | null): Keyed => ({
  key: nameKey(deaccent(name), position, school),
  squash: squash(name),
  school: school ? schoolKey(school) || null : null,
});

function compareKeyed(p: LinkableProspect, pk: Keyed, r: SleeperRookie, rk: Keyed, classYear: number): LinkCandidate | null {
  let why: PairWhy | null;
  if (pk.squash && pk.squash === rk.squash) why = "same_name";
  else {
    // pairWhy needs a spelling within 2 letters (so lengths within 2), or a shared first or last name.
    const a = pk.key, b = rk.key;
    if (Math.abs(a.norm.length - b.norm.length) > 2 && (!a.first || a.first !== b.first) && (!a.last || a.last !== b.last)) return null;
    why = pairWhyKeys({ ...b, position: comparablePosition(p, r) }, a);
  }
  if (!why) return null;
  const school = pk.school && rk.school ? pk.school === rk.school : null;
  const birthday = r.birth_date && p.birthday ? r.birth_date === p.birthday.slice(0, 10) : null;
  // Stricter than the after-draft check, whose pairs a whole draft class can sit behind: here
  // a teammate sharing a last name (Jayce / Barion Brown) or a first name (Max LeBlanc / Max
  // Klare), or a near name at another school (Cam / CJ Williams), isn't worth the user's look.
  if (birthday !== true) {
    if (why === "last_name") return null;
    if (why === "nickname" && !firstNamesRelated(pk.key.first, rk.key.first)) return null;
    if (why === "spelling" && school === false) return null;
  }
  const sure = r.rookie_year === classYear && (
    why === "same_name" ? school === true || birthday === true : school === true && birthday === true
  );
  return { rookie: r, why, school, birthday, sure };
}

const prospectKey = (p: LinkableProspect) => keyOf(p.name, p.position, p.school);
const rookieKey = (r: SleeperRookie) => keyOf(r.name, r.position, r.college);

/** How a rookie compares with a prospect, or null when the names don't fit. */
export function compareRookie(p: LinkableProspect, r: SleeperRookie, classYear: number): LinkCandidate | null {
  return compareKeyed(p, prospectKey(p), r, rookieKey(r), classYear);
}

const WHY_RANK: Record<PairWhy, number> = { same_name: 0, spelling: 1, nickname: 2, last_name: 3 };
const byBest = (a: LinkCandidate, b: LinkCandidate) =>
  Number(b.sure) - Number(a.sure)
  || Number(b.rookie.rookie_year != null) - Number(a.rookie.rookie_year != null)
  || WHY_RANK[a.why] - WHY_RANK[b.why]
  || Number(b.school === true) - Number(a.school === true)
  || Number(b.birthday === true) - Number(a.birthday === true)
  || a.rookie.name.localeCompare(b.rookie.name);

const notList = (p: LinkableProspect): string[] => (Array.isArray(p.sleeper_link?.not) ? p.sleeper_link!.not!.filter((x) => typeof x === "string") : []);

/** The stored link still points at him: Sleeper lists the id, by the name it had then or one that fits his. */
function stillHim(p: LinkableProspect, r: SleeperRookie | undefined, classYear: number): boolean {
  if (!r) return false;
  const was = p.sleeper_link?.name;
  if (was && squash(was) === squash(r.name)) return true;
  return compareRookie(p, r, classYear) != null;
}

const keepNot = (not: string[]): SleeperLinkMeta | null => (not.length ? { not } : null);

/**
 * The class's links: who each prospect is on Sleeper, and what to save. `all`
 * is every prospect of the user's (an id linked in another class isn't
 * offered here); `rookies` the list from /api/players/rookies.
 */
export function planSleeperLinks(
  all: readonly LinkableProspect[],
  classYear: number,
  rookies: readonly SleeperRookie[],
  nowIso: string,
): LinkPlan {
  const pool = rookies.filter((r) => r.rookie_year === classYear || r.rookie_year == null);
  const byId = new Map(pool.map((r) => [r.player_id, r]));
  const inClass = all.filter((p) => p.draft_class_year === classYear);

  // Ids already someone's: other classes' links, and this class's links that still hold.
  const reserved = new Set<string>();
  for (const p of all) if (p.draft_class_year !== classYear && p.sleeper_id) reserved.add(p.sleeper_id);
  const kept = new Map<string, SleeperRookie>();
  const brokenUser = new Set<string>();
  const dropped = new Set<string>();
  for (const p of inClass) {
    if (!p.sleeper_id) continue;
    const r = byId.get(p.sleeper_id);
    if (!reserved.has(p.sleeper_id) && stillHim(p, r, classYear)) { kept.set(p.id, r!); reserved.add(p.sleeper_id); continue; }
    if (p.sleeper_link?.by === "user") brokenUser.add(p.id); else dropped.add(p.id);
  }

  const open = inClass.filter((p) => !kept.has(p.id));
  const poolKeys = pool.map((r) => [r, rookieKey(r)] as const);
  const candidatesOf = (p: LinkableProspect): LinkCandidate[] => {
    const not = new Set(notList(p));
    const pk = prospectKey(p);
    const out: LinkCandidate[] = [];
    for (const [r, rk] of poolKeys) {
      if (reserved.has(r.player_id) || not.has(r.player_id)) continue;
      const c = compareKeyed(p, pk, r, rk, classYear);
      if (c) out.push(c);
    }
    return out.sort(byBest);
  };

  // Sure matches: one per prospect, claimed by no other prospect.
  const first = new Map(open.map((p) => [p.id, candidatesOf(p)]));
  const sureClaims = new Map<string, string[]>();
  for (const p of open) for (const c of first.get(p.id)!) if (c.sure) sureClaims.set(c.rookie.player_id, [...(sureClaims.get(c.rookie.player_id) ?? []), p.id]);
  const autoLinked = new Map<string, SleeperRookie>();
  for (const p of open) {
    const sure = first.get(p.id)!.filter((c) => c.sure);
    if (sure.length === 1 && sureClaims.get(sure[0].rookie.player_id)!.length === 1) {
      autoLinked.set(p.id, sure[0].rookie);
      reserved.add(sure[0].rookie.player_id);
    }
  }

  const writes: LinkWrite[] = [];
  const rows: LinkRow[] = [];
  for (const p of inClass) {
    const not = notList(p);
    const keptR = kept.get(p.id);
    if (keptR) {
      const c = compareRookie(p, keptR, classYear);
      rows.push({ prospect: p, state: "linked", linked: keptR, by: p.sleeper_link?.by === "user" ? "user" : "auto", fit: c && { why: c.why, school: c.school, birthday: c.birthday }, candidates: [] });
      continue;
    }
    const auto = autoLinked.get(p.id);
    if (auto) {
      const c = compareRookie(p, auto, classYear)!;
      writes.push({ id: p.id, sleeper_id: auto.player_id, sleeper_link: { by: "auto", at: nowIso, name: auto.name, ...(not.length ? { not } : {}) } });
      rows.push({ prospect: p, state: "linked", linked: auto, by: "auto", fit: { why: c.why, school: c.school, birthday: c.birthday }, candidates: [] });
      continue;
    }
    // The rest: candidates again, now that the sure ones are taken.
    const candidates = candidatesOf(p);
    if (brokenUser.has(p.id)) {
      rows.push({ prospect: p, state: "broken", linked: (p.sleeper_id && byId.get(p.sleeper_id)) || null, by: "user", fit: null, candidates });
      continue;
    }
    if (dropped.has(p.id)) writes.push({ id: p.id, sleeper_id: null, sleeper_link: keepNot(not) });
    const state: LinkState = candidates.some((c) => c.rookie.rookie_year === classYear) ? "pick" : candidates.length ? "maybe" : "waiting";
    rows.push({ prospect: p, state, linked: null, by: null, fit: null, candidates });
  }

  const counts = { linked: 0, pick: 0, broken: 0, maybe: 0, waiting: 0 } as Record<LinkState, number>;
  const linkedBy = { auto: 0, user: 0 };
  for (const r of rows) {
    counts[r.state]++;
    if (r.state === "linked") linkedBy[r.by === "user" ? "user" : "auto"]++;
  }
  return { classYear, rows, writes, listed: rookies.filter((r) => r.rookie_year === classYear).length, counts, linkedBy };
}

// ── The user's calls on Scouting → Sleeper Links ─────────────

/** "This is him": linked by the user, keeping the rest of his "not" list. */
export function pickWrite(p: LinkableProspect, r: SleeperRookie, nowIso: string): LinkWrite {
  const not = notList(p).filter((id) => id !== r.player_id);
  return { id: p.id, sleeper_id: r.player_id, sleeper_link: { by: "user", at: nowIso, name: r.name, ...(not.length ? { not } : {}) } };
}

/** "Not him": never offered for him again; unlinks him when it's his link. */
export function notHimWrite(p: LinkableProspect, rookieId: string): LinkWrite {
  const not = [...new Set([...notList(p), rookieId])];
  if (p.sleeper_id && p.sleeper_id !== rookieId) return { id: p.id, sleeper_id: p.sleeper_id, sleeper_link: { ...p.sleeper_link, not } };
  return { id: p.id, sleeper_id: null, sleeper_link: { not } };
}

/** "Start over": no link and nobody ruled out, so the matcher looks again. */
export function resetWrite(p: LinkableProspect): LinkWrite {
  return { id: p.id, sleeper_id: null, sleeper_link: null };
}

/** A prospect with the write applied, as the next plan should read him. */
export function applyLinkWrite<T extends LinkableProspect>(p: T, w: LinkWrite): T {
  return { ...p, sleeper_id: w.sleeper_id, sleeper_link: w.sleeper_link };
}

/** Rookies whose name contains the text (the picker's search): his class's and the no-class ones, not someone else's. */
export function searchRookies(
  text: string,
  classYear: number,
  rookies: readonly SleeperRookie[],
  taken: ReadonlySet<string>,
  limit = 8,
): SleeperRookie[] {
  const q = squash(text);
  if (q.length < 2) return [];
  return rookies
    .filter((r) => (r.rookie_year === classYear || r.rookie_year == null) && !taken.has(r.player_id) && squash(r.name).includes(q))
    .sort((a, b) => Number(b.rookie_year != null) - Number(a.rookie_year != null) || a.name.localeCompare(b.name))
    .slice(0, limit);
}

/** "Same name · Indiana (his school) · born 2003-10-01 (his birthday)": how a candidate compares. */
export function candidateText(c: Pick<LinkCandidate, "why" | "school" | "birthday" | "rookie">): string {
  const r = c.rookie;
  const name = c.why === "same_name" ? "Same name" : pairWhyText(c.why).replace(/: two on your board share it$/, "");
  const school = r.college ? `${r.college}${c.school === true ? " (his school)" : c.school === false ? " (not his school)" : ""}` : "no college on Sleeper";
  const born = r.birth_date ? `born ${r.birth_date}${c.birthday === true ? " (his birthday)" : c.birthday === false ? " (not his birthday)" : ""}` : null;
  const cls = r.rookie_year == null ? "no class on Sleeper" : null;
  return [name, school, born, cls].filter(Boolean).join(" · ");
}
