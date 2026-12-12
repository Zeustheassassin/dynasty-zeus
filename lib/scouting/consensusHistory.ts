// ============================================================
// Consensus big board: every upload kept (stage W1 of the 2026-12-12 plan,
// migration 139)
// ============================================================
// Until W1 an upload replaced the class's ranks in place, so a prospect's rise
// or fall between two uploads was gone once the second saved. Each upload is
// now kept (prospect_consensus_uploads): every skill prospect's rank that day
// (`ranks`, null = checked and not on the list) and the list's QB / RB / WR /
// TE rows as read (`rows`). From them:
//
//   a prospect's trail   his rank on each kept upload of his class, oldest
//                        first. On an upload he was part of, the rank it saved;
//                        on one from before he was on the board (or in the
//                        class), the rank the list gave his name at his
//                        position, marked byName; nothing where neither is
//                        known. The newest point is the rank on the board
//                        (prospects.consensus_rank), so a mark never disagrees
//                        with the P beside it.
//   a move               the newest point against the upload before it, or
//                        against the first kept. "Real" when the new rank is
//                        outside the picks the old rank was averaged over
//                        (dynastyScore.ts projectedPickWindow, within 25%:
//                        #40 → #29 is, #40 → #33 isn't) and the better of the
//                        two ranks reaches the draft (DRAFTABLE_RANK: past it
//                        every averaged pick is undrafted, so #401 → #1038
//                        changes nothing Dynasty+ reads). Onto or off the list
//                        is real on the same test of the one rank. Its size is
//                        the change in projected draft capital at his
//                        position, which is what the rank is to Dynasty+: on
//                        the real Nov 5 and Nov 27 2026 files, ordering by how
//                        much of his rank a player moved put #281 → #1057
//                        above #10 → #25.
//   not on your lists    the newest upload's skill rows that no prospect of
//                        the user's answers to, in any class.
//
// The upload migration 139 carried over (the one on the board the day it
// ran) has ranks and no rows: nothing by name can be read off it.
// Pure.
// ============================================================

import { normalizeRookieName } from "../helpers/formatting";
import { hashSeed } from "../projections/gameSim";
import { isFortyPos, sameSchool, schoolKey, type FortyPos } from "./fortyFill";
import { LAST_PICK, NOT_ON_CONSENSUS_CAPITAL, projectedCapital, projectedPickWindow } from "./dynastyScore";
import {
  classConsensusAt, consensusRankOf, lastName, skillPosition,
  type ConsensusProspect, type ConsensusReview, type ConsensusRow,
} from "./consensusBoard";

/** One of an upload's QB / RB / WR / TE rows, as the list had it. */
export interface ConsensusUploadRow extends ConsensusRow {
  /** The prospect the row's rank was saved to; absent when it was saved to no one. */
  id?: string;
}

export interface ConsensusUpload {
  id: string;
  classYear: number;
  /** When it was saved: the consensus_at it stamped on the class. */
  at: string;
  fileName: string | null;
  /** Every skill prospect in the class that day: his rank, or null (checked, not on the list). */
  ranks: ReadonlyMap<string, number | null>;
  /** The list's skill rows; null for the upload carried over from before uploads were kept. */
  rows: readonly ConsensusUploadRow[] | null;
}

const validRank = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1;
const sameTime = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && Date.parse(a) === Date.parse(b);

/** A prospect_consensus_uploads row as the database returns it; null when it isn't one. */
export function parseConsensusUpload(raw: unknown): ConsensusUpload | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const classYear = Number(r.class_year);
  if (typeof r.id !== "string" || !Number.isInteger(classYear) || typeof r.uploaded_at !== "string" || Number.isNaN(Date.parse(r.uploaded_at))) return null;
  if (!r.ranks || typeof r.ranks !== "object" || Array.isArray(r.ranks)) return null;
  const ranks = new Map<string, number | null>();
  for (const [id, v] of Object.entries(r.ranks as Record<string, unknown>)) ranks.set(id, validRank(v) ? v : null);
  let rows: ConsensusUploadRow[] | null = null;
  if (Array.isArray(r.rows)) {
    rows = [];
    for (const x of r.rows as unknown[]) {
      if (!x || typeof x !== "object") continue;
      const o = x as Record<string, unknown>;
      if (!validRank(o.rank) || typeof o.name !== "string" || !o.name) continue;
      rows.push({
        rank: o.rank, name: o.name,
        position: typeof o.position === "string" ? o.position : "",
        school: typeof o.school === "string" && o.school ? o.school : null,
        ...(typeof o.id === "string" && o.id ? { id: o.id } : {}),
      });
    }
  }
  return { id: r.id, classYear, at: r.uploaded_at, fileName: typeof r.file_name === "string" && r.file_name ? r.file_name : null, ranks, rows };
}

// ── Keeping an upload ───────────────────────────────────────────────────────

/** What save_prospect_consensus_upload keeps beside the ranks. */
export interface ConsensusKeep {
  /** The list's QB / RB / WR / TE rows, each with the prospect its rank is saved to. */
  rows: ConsensusUploadRow[];
  /** The list's other positions. */
  otherRows: ConsensusRow[];
  fileName: string;
  /** A fingerprint of the file's rows: the same file saved again replaces its earlier copy. */
  fileKey: string;
}

/** The same rows in the same order give the same key; any rank, name, position or school changed gives another. */
export function consensusFileKey(rows: readonly ConsensusRow[]): string {
  const text = rows.map((r) => `${r.rank}|${r.name}|${r.position}|${r.school ?? ""}`).join("\n");
  return `${rows.length}-${hashSeed(text).toString(36)}-${hashSeed(text, 0x9e3779b9).toString(36)}`;
}

/** The upload to keep: the file's rows split by skill position, the ticked matches' prospects on their rows. */
export function consensusKeep(
  fileName: string, rows: readonly ConsensusRow[], review: ConsensusReview, ticked: ReadonlySet<string>,
): ConsensusKeep {
  const savedTo = new Map<ConsensusRow, string>();
  for (const m of review.matches) if (ticked.has(m.prospectId)) savedTo.set(m.row, m.prospectId);
  const skill: ConsensusUploadRow[] = [];
  const otherRows: ConsensusRow[] = [];
  for (const r of rows) {
    const plain = { rank: r.rank, name: r.name, position: r.position, school: r.school };
    if (!skillPosition(r.position)) { otherRows.push(plain); continue; }
    const id = savedTo.get(r);
    skill.push(id ? { ...plain, id } : plain);
  }
  return { rows: skill, otherRows, fileName, fileKey: consensusFileKey(rows) };
}

/** The upload as the save leaves it (the RPC builds the same ranks on the server). */
export function keptUpload(
  id: string, year: number, at: string, keep: ConsensusKeep,
  prospects: readonly ConsensusProspect[], ranks: ReadonlyMap<string, number>,
): ConsensusUpload {
  const all = new Map<string, number | null>();
  for (const p of prospects) if (p.draft_class_year === year && isFortyPos(p.position)) all.set(p.id, ranks.get(p.id) ?? null);
  return { id, classYear: year, at, fileName: keep.fileName || null, ranks: all, rows: keep.rows };
}

// ── History ─────────────────────────────────────────────────────────────────

export interface TrailPoint {
  at: string;
  /** His rank that day; null = not on the list. */
  rank: number | null;
  /** Read off the list by his name: he wasn't on the board (or in the class) at that upload. */
  byName?: true;
}

export interface ConsensusHistory {
  /** Each class's upload times, oldest first: the kept uploads up to the one on the board, and the one on the board. */
  times: ReadonlyMap<number, readonly string[]>;
  /** Each skill prospect's known points in his class's times, oldest first. */
  trails: ReadonlyMap<string, readonly TrailPoint[]>;
  /** The kept uploads, oldest first. */
  uploads: readonly ConsensusUpload[];
}

const namePos = (position: string, name: string) => `${position}|${normalizeRookieName(name)}`;

/** An upload's rows no prospect still on the board holds, by position and name. */
function openRows(u: ConsensusUpload, live: ReadonlySet<string>): Map<string, ConsensusUploadRow[]> {
  const out = new Map<string, ConsensusUploadRow[]>();
  for (const r of u.rows ?? []) {
    if (r.id && live.has(r.id)) continue;
    const pos = skillPosition(r.position);
    if (!pos) continue;
    const k = namePos(pos, r.name);
    out.set(k, [...(out.get(k) ?? []), r]);
  }
  return out;
}

/** The one row of his name at his position; two are settled by school, else neither. */
function rowByName<R extends ConsensusRow>(cands: readonly R[] | undefined, school: string | null): R | null {
  if (!cands || cands.length === 0) return null;
  if (cands.length === 1) return cands[0];
  const mine = school ? cands.filter((r) => r.school && schoolKey(r.school) === schoolKey(school)) : [];
  return mine.length === 1 ? mine[0] : null;
}

/**
 * Every skill prospect's trail through his class's kept uploads. `uploads` in
 * any order; `prospects` is the whole board (the newest point reads their
 * saved rank, and a row held by a prospect since deleted is free again).
 */
export function consensusHistory(uploads: readonly ConsensusUpload[], prospects: readonly ConsensusProspect[]): ConsensusHistory {
  const sorted = [...uploads].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const boardAt = classConsensusAt(prospects);
  const live = new Set(prospects.map((p) => p.id));

  const byClass = new Map<number, ConsensusUpload[]>();
  for (const u of sorted) byClass.set(u.classYear, [...(byClass.get(u.classYear) ?? []), u]);

  // A class's times: its kept uploads no newer than the one on the board, then the one on the board.
  const times = new Map<number, string[]>();
  const steps = new Map<number, { at: string; upload: ConsensusUpload | null; open: Map<string, ConsensusUploadRow[]> | null }[]>();
  for (const year of new Set([...byClass.keys(), ...boardAt.keys()])) {
    const at = boardAt.get(year) ?? null;
    const kept = (byClass.get(year) ?? []).filter((u) => !at || Date.parse(u.at) <= Date.parse(at));
    const list = kept.map((u) => ({ at: u.at, upload: u as ConsensusUpload | null, open: u.rows ? openRows(u, live) : null }));
    if (at && !kept.some((u) => sameTime(u.at, at))) list.push({ at, upload: null, open: null });
    if (list.length === 0) continue;
    steps.set(year, list);
    times.set(year, list.map((s) => s.at));
  }

  const trails = new Map<string, TrailPoint[]>();
  for (const p of prospects) {
    const year = p.draft_class_year;
    if (year == null || !isFortyPos(p.position)) continue;
    const list = steps.get(year);
    if (!list) continue;
    const at = boardAt.get(year) ?? null;
    const stamped = p.consensus_class === year && sameTime(p.consensus_at, at);
    const trail: TrailPoint[] = [];
    for (const s of list) {
      // The upload on the board: his saved rank, the one Dynasty+ reads.
      if (stamped && sameTime(s.at, at)) { trail.push({ at: s.at, rank: consensusRankOf(p) }); continue; }
      const u = s.upload;
      if (!u) continue;
      if (u.ranks.has(p.id)) { trail.push({ at: s.at, rank: u.ranks.get(p.id) ?? null }); continue; }
      if (!s.open) continue; // not part of it, and its names weren't kept
      const row = rowByName(s.open.get(namePos(p.position, p.name)), p.school);
      trail.push({ at: s.at, rank: row ? row.rank : null, byName: true });
    }
    if (trail.length > 0) trails.set(p.id, trail);
  }
  return { times, trails, uploads: sorted };
}

// ── Moves ───────────────────────────────────────────────────────────────────

/** Against the upload before the newest, or against the first kept. */
export type ConsensusSince = "last" | "first";

export interface ConsensusMove {
  now: number | null;
  was: number | null;
  nowAt: string;
  wasAt: string;
  kind: "up" | "down" | "same" | "new" | "off";
  /** Places risen (+) or fallen (−); 0 onto or off the list. */
  places: number;
  /** Outside the picks his old rank was averaged over, with the better of the two ranks reaching the draft. */
  real: boolean;
  /** The change in his projected draft capital (dynastyScore.ts projectedCapital at his position, off the list = undrafted), before the Draft slider. */
  capital: number;
}

/** The last rank with a draftable pick among those it is averaged over (342 with a 257-pick draft): past it a rank reads as undrafted whatever it is. */
export const DRAFTABLE_RANK = (() => {
  let r = LAST_PICK;
  while (projectedPickWindow(r + 1).from <= LAST_PICK) r++;
  return r;
})();

/** The two times a class's moves are read between; null with fewer than two. */
export function consensusSpan(times: readonly string[] | undefined, since: ConsensusSince): { nowAt: string; wasAt: string } | null {
  if (!times || times.length < 2) return null;
  return { nowAt: times[times.length - 1], wasAt: since === "last" ? times[times.length - 2] : times[0] };
}

/** His move over the span; null when either end isn't known, or he was off the list at both. `pos` picks the capital curve. */
export function consensusMoveOf(
  trail: readonly TrailPoint[] | undefined, times: readonly string[] | undefined, since: ConsensusSince, pos?: string | null,
): ConsensusMove | null {
  const span = consensusSpan(times, since);
  if (!span || !trail) return null;
  const a = trail.find((t) => sameTime(t.at, span.wasAt));
  const b = trail.find((t) => sameTime(t.at, span.nowAt));
  if (!a || !b || (a.rank == null && b.rank == null)) return null;
  const cap = (rank: number | null) => (rank == null ? NOT_ON_CONSENSUS_CAPITAL : projectedCapital(rank, pos));
  const base = { now: b.rank, was: a.rank, ...span, capital: cap(b.rank) - cap(a.rank) };
  if (a.rank == null) return { ...base, kind: "new", places: 0, real: b.rank! <= DRAFTABLE_RANK };
  if (b.rank == null) return { ...base, kind: "off", places: 0, real: a.rank <= DRAFTABLE_RANK };
  const w = projectedPickWindow(a.rank);
  return {
    ...base,
    kind: b.rank < a.rank ? "up" : b.rank > a.rank ? "down" : "same",
    places: a.rank - b.rank,
    real: (b.rank < w.from || b.rank > w.to) && Math.min(a.rank, b.rank) <= DRAFTABLE_RANK,
  };
}

/** "Nov 27", with the year when it isn't `yearOf`'s (local time). */
export function consensusShortDay(at: string, yearOf?: string): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return "";
  const sameYear = yearOf ? new Date(yearOf).getFullYear() === d.getFullYear() : true;
  return d.toLocaleDateString("en-US", sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}

/** "▲11 since Nov 27 (was #40)", "new on the list since Nov 27", "off the list since Nov 27 (was #310)", "same as Nov 27". */
export function consensusMoveText(m: ConsensusMove): string {
  const day = consensusShortDay(m.wasAt, m.nowAt);
  if (m.kind === "new") return `new on the list since ${day}`;
  if (m.kind === "off") return `off the list since ${day} (was #${m.was})`;
  if (m.kind === "same") return `same as ${day}`;
  return `${m.kind === "up" ? "▲" : "▼"}${Math.abs(m.places)} since ${day} (was #${m.was})`;
}

/** "#61 Nov 5 → #48 Nov 27 → #40 Dec 12" ("off" where the list left him out), the newest `max` points. */
export function consensusTrailText(trail: readonly TrailPoint[], max = 6): string {
  if (trail.length === 0) return "";
  const newest = trail[trail.length - 1].at;
  const shown = trail.slice(-max);
  return (trail.length > shown.length ? "… → " : "") +
    shown.map((t) => `${t.rank == null ? "off" : `#${t.rank}`} ${consensusShortDay(t.at, newest)}`).join(" → ");
}

export interface ConsensusMarks {
  trail: readonly TrailPoint[];
  /** Against the upload before the newest. */
  last: ConsensusMove | null;
  /** Against the first kept, when that is another upload than `last`'s. */
  first: ConsensusMove | null;
}

/**
 * His moves, for a mark beside the consensus rank a screen shows (`shown`:
 * the rank, or null for NC). Null when his trail's newest point isn't that
 * rank on his class's newest upload, so a mark never describes another number
 * than the one beside it.
 */
export function consensusMarks(history: ConsensusHistory, p: ConsensusProspect, shown: number | null): ConsensusMarks | null {
  const times = p.draft_class_year != null ? history.times.get(p.draft_class_year) : undefined;
  const trail = history.trails.get(p.id);
  if (!times || !trail || trail.length === 0) return null;
  const newest = trail[trail.length - 1];
  if (!sameTime(newest.at, times[times.length - 1]) || newest.byName || newest.rank !== shown) return null;
  return {
    trail,
    last: consensusMoveOf(trail, times, "last", p.position),
    first: times.length > 2 ? consensusMoveOf(trail, times, "first", p.position) : null,
  };
}

/** The lines a tooltip adds under a consensus rank: his trail, then each move. Empty with one point and no move. */
export function consensusMarkLines(marks: ConsensusMarks | null): string[] {
  if (!marks || marks.trail.length < 2) return [];
  return [
    `Consensus: ${consensusTrailText(marks.trail)}`,
    ...(marks.last ? [`Since the last upload: ${consensusMoveText(marks.last)}`] : []),
    ...(marks.first ? [`Since the first kept: ${consensusMoveText(marks.first)}`] : []),
  ];
}

// ── Rising / Falling ────────────────────────────────────────────────────────

export interface ConsensusMover {
  id: string;
  name: string;
  position: string;
  school: string | null;
  move: ConsensusMove;
}

export interface ConsensusMovers {
  nowAt: string;
  wasAt: string;
  /** Ranked at both ends, higher now: the most projected capital gained first. */
  rising: ConsensusMover[];
  /** Ranked at both ends, lower now: the most projected capital lost first. */
  falling: ConsensusMover[];
  /** Off the list then, on it now: by rank. */
  added: ConsensusMover[];
  /** On the list then, off it now: by the rank he had. */
  dropped: ConsensusMover[];
  /** Ranked at both ends, the same rank. */
  unchanged: number;
}

/** One class's moves over the span; null with fewer than two uploads to read between. */
export function consensusMovers(
  history: ConsensusHistory, prospects: readonly ConsensusProspect[], year: number, since: ConsensusSince,
): ConsensusMovers | null {
  const times = history.times.get(year);
  const span = consensusSpan(times, since);
  if (!span) return null;
  const out: ConsensusMovers = { ...span, rising: [], falling: [], added: [], dropped: [], unchanged: 0 };
  for (const p of prospects) {
    if (p.draft_class_year !== year || !isFortyPos(p.position)) continue;
    const move = consensusMoveOf(history.trails.get(p.id), times, since, p.position);
    if (!move) continue;
    const m: ConsensusMover = { id: p.id, name: p.name, position: p.position, school: p.school, move };
    if (move.kind === "up") out.rising.push(m);
    else if (move.kind === "down") out.falling.push(m);
    else if (move.kind === "new") out.added.push(m);
    else if (move.kind === "off") out.dropped.push(m);
    else out.unchanged++;
  }
  // Capital first; where it ties (both ranks past the draft) the share of his rank he moved, then his name.
  const share = (m: ConsensusMover) => Math.log((m.move.was ?? 1) / (m.move.now ?? 1));
  const byName = (a: ConsensusMover, b: ConsensusMover) => a.name.localeCompare(b.name);
  out.rising.sort((a, b) => b.move.capital - a.move.capital || share(b) - share(a) || byName(a, b));
  out.falling.sort((a, b) => a.move.capital - b.move.capital || share(a) - share(b) || byName(a, b));
  out.added.sort((a, b) => (a.move.now ?? 0) - (b.move.now ?? 0) || byName(a, b));
  out.dropped.sort((a, b) => (a.move.was ?? 0) - (b.move.was ?? 0) || byName(a, b));
  return out;
}

// ── On the consensus, not on your lists ─────────────────────────────────────

export interface UnlistedName {
  row: ConsensusUploadRow;
  position: FortyPos;
  /** His rank on the upload compared with, by name; null = not on it; undefined = that upload's names weren't kept (or there is none). */
  was?: number | null;
  /** A prospect of the user's it might be (another school, another skill position, another first name). */
  note?: string;
}

/** The newest kept upload of a class, and the one a span compares it with (null when there is none). */
export function consensusUploadPair(
  history: ConsensusHistory, year: number, since: ConsensusSince,
): { newest: ConsensusUpload; base: ConsensusUpload | null } | null {
  const mine = history.uploads.filter((u) => u.classYear === year);
  if (mine.length === 0) return null;
  const newest = mine[mine.length - 1];
  const base = mine.length < 2 ? null : since === "last" ? mine[mine.length - 2] : mine[0];
  return { newest, base };
}

/**
 * The newest kept upload's QB / RB / WR / TE rows that none of the user's
 * prospects answers to, in any class, by rank. A row is answered by the
 * prospect it was saved to, or by a prospect no row was saved to with the
 * row's name at its position (schools agreeing, or one blank). One who only
 * comes close (another school, another skill position at the same school,
 * another first name at the same school) leaves the row listed, with a note.
 * Null when the class has no kept upload with its rows.
 */
export function consensusUnlisted(
  history: ConsensusHistory, prospects: readonly ConsensusProspect[], year: number, since: ConsensusSince,
): UnlistedName[] | null {
  const pair = consensusUploadPair(history, year, since);
  if (!pair || !pair.newest.rows) return null;
  const { newest, base } = pair;
  const live = new Set(prospects.map((p) => p.id));
  const held = new Set<string>();
  for (const r of newest.rows!) if (r.id && live.has(r.id)) held.add(r.id);
  const free = prospects.filter((p) => isFortyPos(p.position) && !held.has(p.id));
  const byNamePos = new Map<string, ConsensusProspect[]>();
  const byName = new Map<string, ConsensusProspect[]>();
  for (const p of free) {
    const k = namePos(p.position, p.name);
    byNamePos.set(k, [...(byNamePos.get(k) ?? []), p]);
    const n = normalizeRookieName(p.name);
    byName.set(n, [...(byName.get(n) ?? []), p]);
  }
  // The upload compared with, every row of it by position and name (whoever held it then).
  const baseRows = base?.rows ? openRows(base, new Set()) : null;
  const sameKnownSchool = (a: string | null, b: string | null) => !!a && !!b && schoolKey(a) === schoolKey(b);

  const out: UnlistedName[] = [];
  for (const r of newest.rows!) {
    if (r.id && live.has(r.id)) continue;
    const pos = skillPosition(r.position);
    if (!pos) continue;
    const same = byNamePos.get(namePos(pos, r.name)) ?? [];
    if (same.some((p) => sameSchool(p.school, r.school))) continue; // on his lists
    let note: string | undefined;
    if (same.length > 0) {
      note = `your ${same[0].name} is at ${same[0].school}`;
    } else {
      const other = (byName.get(normalizeRookieName(r.name)) ?? []).find((p) => p.position !== pos && sameKnownSchool(p.school, r.school));
      const last = lastName(r.name);
      const near = last ? free.find((p) => p.position === pos && lastName(p.name) === last && sameKnownSchool(p.school, r.school)) : undefined;
      if (other) note = `may be your ${other.name} (${other.position})`;
      else if (near) note = `may be your ${near.name}`;
    }
    const before = baseRows ? rowByName(baseRows.get(namePos(pos, r.name)), r.school) : undefined;
    out.push({
      row: r, position: pos,
      ...(baseRows ? { was: before ? before.rank : null } : {}),
      ...(note ? { note } : {}),
    });
  }
  return out.sort((a, b) => a.row.rank - b.row.rank || a.row.name.localeCompare(b.row.name));
}
